/*
 * Pensum Comparator UI / backup: "Export everything" / "Import everything" (Data menu).
 * Owner: T10. Full notes: docs/backup.md. Tests: tests/backup.test.mjs.
 *
 * Moves ALL app data between browsers in one step: progress of every program, settings, imported pensums,
 * user exams, hidden official exams and saved sections. Built-in pensums and official exams ship in the HTML
 * and are not exported.
 *
 * File: { schema:'pensum-comparator/backup@1', app:'pensum-comparator', exportedAt, ...store.exportAll() }.
 * A raw store.exportAll() object is accepted too.
 *
 * Import = parse + validate -> preview (counts, per-program comparison, conflicts) -> Merge | Replace all.
 * Safety: the current state is first stored as `pc/v2/backup.pre-import-<ts>` (latest 2 kept, never exported); the
 * new state is staged in memory and then committed key by key; any storage error puts the snapshot back, so nothing
 * is applied partially. After a successful import the page does a controlled reload (the programs / exams
 * registries and every in-memory view are rebuilt from storage, and the per-program undo history starts clean);
 * `pc/v2/backup.notice` makes the next boot show "Imported backup from <date>. [Restore previous data]".
 *
 * Exports PensumUI.backup = { SCHEMA, build(), parse(input), plan(input, opts), apply(input, opts), restore(snapshotKey),
 *   snapshots(), attach(ctx), configure({reload}) }.
 */
(function (root) {
  'use strict';
  const UI = root.PensumUI = root.PensumUI || {};
  const SCHEMA = 'pensum-comparator/backup@1';
  const SNAP_SCHEMA = 'pensum-comparator/snapshot@1';
  const SNAP_PREFIX = 'pc/v2/backup.pre-import-';
  const NOTICE_KEY = 'pc/v2/backup.notice';
  const KEEP = 2;
  const KNOWN = ['schema', 'kind', 'app', 'exportedAt', 'settings', 'progress', 'programs', 'exams', 'examsHidden', 'sections'];
  const SECTIONS_KEY = 'pensum-comparator/sections@1';
  const EXAMS_SCHEMA = 'pensum-comparator/exams@1';

  const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
  const nowIso = () => new Date().toISOString();
  const S = () => UI.store;
  const C = () => root.PensumCore;
  const ls = () => root.localStorage;
  const rawGet = (k) => { try { return ls().getItem(k); } catch (_) { return null; } };
  const jget = (k) => { const t = rawGet(k); if (t == null) return null; try { return JSON.parse(t); } catch (_) { return null; } };
  const isQuota = (e) => !!e && (e.name === 'QuotaExceededError' || e.name === 'NS_ERROR_DOM_QUOTA_REACHED' || e.code === 22 || e.code === 1014 || /quota/i.test(String(e.message)));
  const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
  const dateOf = (iso) => (typeof iso === 'string' && /^\d{4}-\d{2}-\d{2}/.test(iso) ? iso.slice(0, 10) : 'an unknown date');

  let reloadFn = null; // test hook; default: location.reload()
  function configure(o) { if (o && 'reload' in o) reloadFn = o.reload; }
  function reload() {
    if (reloadFn) return reloadFn();
    if (root.location && typeof root.location.reload === 'function') root.location.reload();
  }

  // ---- export ------------------------------------------------------------------------------

  function build() {
    return { ...S().exportAll(), schema: SCHEMA, app: 'pensum-comparator', exportedAt: nowIso() };
  }

  // ---- parse / validate --------------------------------------------------------------------

  /** -> { ok:false, error } | { ok:true, backup, warnings }. Never touches storage. */
  function parse(input) {
    let src = input;
    if (typeof input === 'string') {
      try { src = JSON.parse(input); } catch (_) { return { ok: false, error: 'That is not a valid JSON file.' }; }
    }
    if (!isObj(src)) return { ok: false, error: 'That is not a Pensum Comparator backup (expected a JSON object).' };
    const isRaw = src.schema === 2 && src.kind === S().BACKUP_KIND;
    if (src.schema !== SCHEMA && !isRaw) {
      const s = typeof src.schema === 'string' ? src.schema : '';
      if (/^pensum-comparator\/backup@/.test(s)) return { ok: false, error: 'This backup was written by a different version of the app (' + s + ') and cannot be imported here.' };
      if (/^pensum-comparator\/progress@/.test(s) || (src.schema === 2 && Array.isArray(src.completed))) return { ok: false, error: 'This is a single progress file, not a full backup. Use Data > Import progress.' };
      if (/^pensum-comparator\/exams?@/.test(s)) return { ok: false, error: 'This is an exam definitions file, not a full backup. Use Data > Import exam definitions.' };
      return { ok: false, error: 'This is not a Pensum Comparator backup (missing schema "' + SCHEMA + '").' };
    }
    if (src.progress != null && !isObj(src.progress)) return { ok: false, error: 'The backup is damaged: "progress" must be an object.' };
    const warnings = [];
    const unknown = Object.keys(src).filter((k) => !KNOWN.includes(k));
    if (unknown.length) warnings.push('Unknown keys were ignored: ' + unknown.join(', ') + '.');
    const backup = { exportedAt: typeof src.exportedAt === 'string' ? src.exportedAt : null, progress: {}, rejected: [], settings: null, programs: null, exams: null, examsHidden: null, sections: null };
    for (const [id, raw] of Object.entries(src.progress || {})) {
      if (!S().isValidProgramId(id)) {
        backup.rejected.push(id);
        warnings.push('Progress for "' + (id.length > 40 ? id.slice(0, 40) + '...' : id) + '" was rejected: not a valid program id.');
        continue;
      }
      const r = S().sanitizeProgress(raw, id);
      if (!r) { warnings.push('Progress for ' + id + ' was unreadable or from a newer version and was skipped.'); continue; }
      for (const w of r.warnings) warnings.push(id + ': ' + w);
      backup.progress[id] = r.doc;
    }
    if (isObj(src.settings)) backup.settings = src.settings;
    else if (src.settings != null) warnings.push('Settings were not an object and were skipped.');
    if (Array.isArray(src.programs)) {
      backup.programs = src.programs.filter((p) => isObj(p) && typeof p.id === 'string' && p.id);
      if (backup.programs.length !== src.programs.length) warnings.push('Some imported pensums had no id and were skipped.');
    } else if (src.programs != null) warnings.push('Imported pensums were not a list and were skipped.');
    if (isObj(src.exams) && Array.isArray(src.exams.exams)) {
      const v = C().validateExams(src.exams.exams);
      backup.exams = v.exams;
      if (v.errors.length) warnings.push('Some exam definitions were invalid and skipped.', ...v.errors);
    } else if (src.exams != null) warnings.push('Exam definitions were unreadable and skipped.');
    if (isObj(src.examsHidden)) {
      backup.examsHidden = {};
      for (const [k, v] of Object.entries(src.examsHidden)) if (Array.isArray(v)) backup.examsHidden[k] = v.filter((x) => typeof x === 'string');
    } else if (src.examsHidden != null) warnings.push('Hidden exams were unreadable and skipped.');
    if (src.sections != null) backup.sections = src.sections;
    return { ok: true, backup, warnings };
  }

  // ---- reading the current state -----------------------------------------------------------

  function readCurrent() {
    const raw = {};
    const keys = S().managedKeys();
    for (const k of keys) raw[k] = rawGet(k);
    const progress = {}, locked = new Set();
    for (const id of S().listProgressIds()) { const d = S().loadProgress(id); if (d) progress[id] = d; else locked.add(id); }
    return { raw, keys, progress, locked, settings: jget(S().SETTINGS_KEY), programs: jget(S().PROGRAMS_KEY), exams: jget(S().EXAMS_KEY), hidden: jget(S().EXAMS_HIDDEN_KEY), sections: jget(SECTIONS_KEY) };
  }

  // ---- planning (pure: nothing is written) -------------------------------------------------

  const fingerprint = (d) => { const { updatedAt: _u, ...rest } = d; return JSON.stringify(rest); };
  function describeEntry(e) {
    if (!e) return 'not passed';
    if (e.grade != null) return 'grade ' + e.grade;
    return e.via && e.via !== 'passed' ? e.via : 'passed, no grade';
  }
  function mergeById(current, incoming, preferBackup, label, notes) {
    const out = current.slice();
    for (const item of incoming) {
      const i = out.findIndex((x) => isObj(x) && x.id === item.id);
      if (i < 0) { out.push(item); continue; }
      if (JSON.stringify(out[i]) === JSON.stringify(item)) continue;
      notes.push(label + ' "' + item.id + '" differs: kept ' + (preferBackup ? 'the backup version' : 'the current version') + '.');
      if (preferBackup) out[i] = item;
    }
    return out;
  }

  /**
   * plan(parsedBackup, { mode:'merge'|'replace', preferBackup }) -> { target: Map(key -> text), programs, conflicts, notes, removed }.
   * `target` is the complete desired state of the app's managed keys. Merge starts from the current state.
   */
  function buildPlan(bk, opts, cur) {
    const replace = !!(opts && opts.mode === 'replace');
    const prefer = !!(opts && opts.preferBackup);
    cur = cur || readCurrent();
    const target = new Map(replace ? [] : Object.entries(cur.raw));
    const put = (k, v) => target.set(k, typeof v === 'string' ? v : JSON.stringify(v));
    const plan = { replace, target, programs: [], conflicts: [], notes: [], removed: [], removedLocked: [], removedOther: [], rejected: bk.rejected || [], cur };
    const now = nowIso();

    for (const [id, b] of Object.entries(bk.progress)) {
      const key = S().PROGRESS_PREFIX + id;
      const c = cur.progress[id];
      const line = { id, current: c ? c.completed.length : null, backup: b.completed.length, result: b.completed.length, unchanged: false };
      if (!replace && !c && cur.locked.has(id)) {
        plan.notes.push('Progress for ' + id + ' in this browser was written by a newer version; it was left untouched.');
        line.result = null; line.unchanged = true; plan.programs.push(line); continue;
      }
      let doc = b;
      if (!replace && c) {
        doc = S().sanitizeProgress(C().mergeProgress(c, b), id).doc;
        const byCode = new Map(c.completed.map((e) => [e.code, e]));
        for (const e of b.completed) {
          const mine = byCode.get(e.code);
          if (!mine || (mine.grade === e.grade && mine.via === e.via)) continue;
          const kept = doc.completed.find((x) => x.code === e.code);
          plan.conflicts.push(id + ' ' + e.code + ': current ' + describeEntry(mine) + ', backup ' + describeEntry(e) + ' -> kept ' + describeEntry(kept));
        }
        if (fingerprint(doc) === fingerprint(c)) { line.unchanged = true; plan.programs.push({ ...line, result: c.completed.length }); continue; }
      }
      put(key, { ...doc, updatedAt: now });
      line.result = doc.completed.length;
      plan.programs.push(line);
    }
    if (replace) {
      plan.removed = Object.keys(cur.progress).filter((id) => !bk.progress[id]);
      plan.removedLocked = [...cur.locked]; // newer-schema docs: deleted too, but kept in the safety copy
    }

    if (bk.settings) {
      const cleaned = S().cleanSettings(bk.settings);
      if (replace || !cur.settings) put(S().SETTINGS_KEY, cleaned);
      else {
        const merged = S().cleanSettings({ ...cur.settings, ...bk.settings });
        if (JSON.stringify(merged) !== JSON.stringify(S().cleanSettings(cur.settings))) {
          if (prefer) put(S().SETTINGS_KEY, merged); else plan.notes.push('Settings differ: kept the current settings.');
        }
      }
    }
    if (bk.programs) {
      const curList = !replace && Array.isArray(cur.programs) ? cur.programs : [];
      put(S().PROGRAMS_KEY, replace ? bk.programs : mergeById(curList, bk.programs, prefer, 'Imported pensum', plan.notes));
    }
    if (bk.exams) {
      const curList = !replace && isObj(cur.exams) && Array.isArray(cur.exams.exams) ? cur.exams.exams : [];
      put(S().EXAMS_KEY, { schema: EXAMS_SCHEMA, exams: replace ? bk.exams : mergeById(curList, bk.exams, prefer, 'Exam', plan.notes) });
    }
    if (bk.examsHidden) {
      const out = replace || !isObj(cur.hidden) ? {} : { ...cur.hidden };
      for (const [k, v] of Object.entries(bk.examsHidden)) out[k] = [...new Set([...(Array.isArray(out[k]) ? out[k] : []), ...v])];
      put(S().EXAMS_HIDDEN_KEY, out);
    }
    if (bk.sections != null) {
      if (replace || cur.sections == null || prefer) put(SECTIONS_KEY, bk.sections);
      else if (JSON.stringify(cur.sections) !== JSON.stringify(bk.sections)) plan.notes.push('Saved sections differ: kept the current sections.');
    }
    if (replace) {
      const label = { [S().SETTINGS_KEY]: 'settings', [S().PROGRAMS_KEY]: 'imported pensums', [S().EXAMS_KEY]: 'your exams', [S().EXAMS_HIDDEN_KEY]: 'hidden official exams', [SECTIONS_KEY]: 'saved sections' };
      plan.removedOther = cur.keys.filter((k) => !target.has(k) && label[k]).map((k) => label[k]);
    }
    return plan;
  }

  /** One-line description of what a parsed backup holds. */
  function describe(bk) {
    const ids = Object.keys(bk.progress);
    const parts = [
      'Progress: ' + (ids.length ? ids.map((id) => id + ' (' + plural(bk.progress[id].completed.length, 'course') + ')').join(', ') : 'none'),
      'Imported pensums: ' + (bk.programs ? bk.programs.length : 0),
      'Your exams: ' + (bk.exams ? bk.exams.length : 0),
      'Sections: ' + (bk.sections != null ? 'yes' : 'no'),
      'Settings: ' + (bk.settings ? 'yes' : 'no'),
    ];
    return parts.join('; ');
  }

  // ---- snapshots ---------------------------------------------------------------------------

  function snapshotKeys() {
    const out = [];
    try { const s = ls(); for (let i = 0; i < s.length; i++) { const k = s.key(i); if (k && k.startsWith(SNAP_PREFIX)) out.push(k); } } catch (_) { /* ignore */ }
    return out.sort((a, b) => Number(a.slice(SNAP_PREFIX.length)) - Number(b.slice(SNAP_PREFIX.length)));
  }
  function pruneSnapshots(keep, protect) {
    const keys = snapshotKeys().filter((k) => k !== protect);
    for (const k of keys.slice(0, Math.max(0, keys.length - keep))) { try { ls().removeItem(k); } catch (_) { /* ignore */ } }
  }
  /** Stores the raw managed state. Room is made first (keeps KEEP-1 old ones) so the new one fits when possible. */
  function takeSnapshot(raw, protect) {
    pruneSnapshots(KEEP - 1, protect);
    const last = snapshotKeys().pop();
    const ts = Math.max(Date.now(), last ? Number(last.slice(SNAP_PREFIX.length)) + 1 : 0); // strictly newer than every kept copy
    const key = SNAP_PREFIX + ts;
    try { ls().setItem(key, JSON.stringify({ schema: SNAP_SCHEMA, at: nowIso(), keys: raw })); } catch (_) { return { ok: false }; }
    pruneSnapshots(KEEP, protect);
    return { ok: true, key };
  }
  const snapshots = () => snapshotKeys();

  const PROBE_KEY = 'pc/v2/backup.probe';
  const bytes = (v) => (typeof v === 'string' ? v.length : 0);

  /** Puts every touched key back from the in-memory `prior` map (removals first, to free room). Returns true when all went back. */
  function rollback(prior, touched) {
    let ok = true;
    const keys = [...new Set(touched)];
    for (const k of keys) if (prior[k] == null) { try { ls().removeItem(k); } catch (_) { ok = false; } }
    for (const k of keys) if (prior[k] != null) { try { if (ls().getItem(k) !== prior[k]) ls().setItem(k, prior[k]); } catch (_) { ok = false; } }
    return ok;
  }

  /**
   * Makes the managed keys equal `target` (Map key -> text), starting from `prior` (object key -> text|null, the state
   * held in memory). Pre-flight first: every value must be text and a probe write as large as the net growth must fit,
   * so a hopeless commit is refused before anything is removed. Then removals, then writes; any throw rolls every
   * touched key back from `prior`. -> { ok, quota?, rolledBack? }
   */
  function commit(target, prior) {
    const removeKeys = Object.keys(prior).filter((k) => prior[k] != null && !target.has(k));
    for (const v of target.values()) if (typeof v !== 'string') return { ok: false, rolledBack: true };
    let growth = 0;
    for (const [k, v] of target) if (prior[k] !== v) growth += bytes(v) + k.length - bytes(prior[k]);
    for (const k of removeKeys) growth -= bytes(prior[k]) + k.length;
    if (growth > 0) {
      try { ls().setItem(PROBE_KEY, 'x'.repeat(growth)); } catch (e) { try { ls().removeItem(PROBE_KEY); } catch (_) { /* ignore */ } return { ok: false, quota: isQuota(e), rolledBack: true }; }
      try { ls().removeItem(PROBE_KEY); } catch (_) { /* ignore */ }
    }
    const touched = [];
    try {
      for (const k of removeKeys) { touched.push(k); ls().removeItem(k); }
      for (const [k, v] of target) if (prior[k] !== v) { touched.push(k); ls().setItem(k, v); }
    } catch (e) {
      return { ok: false, quota: isQuota(e), rolledBack: rollback(prior, touched) };
    }
    return { ok: true };
  }

  // ---- apply / restore ---------------------------------------------------------------------

  /**
   * apply(input, { mode, preferBackup }) -> { ok, error?, snapshotKey?, plan? }. Does not reload (the caller does).
   * Nothing is applied partially: a failure at any point leaves the previous data in place.
   */
  function apply(input, opts) {
    const parsed = parse(input);
    if (!parsed.ok) return { ok: false, error: parsed.error };
    const cur = readCurrent();
    const plan = buildPlan(parsed.backup, opts, cur);
    const snap = takeSnapshot(cur.raw);
    if (!snap.ok) return { ok: false, error: 'Browser storage is full: a safety copy of your current data could not be saved, so nothing was imported. Use "Download current data first", then free some space.' };
    const res = commit(plan.target, cur.raw);
    if (!res.ok) {
      try { ls().removeItem(snap.key); } catch (_) { /* ignore */ }
      return { ok: false, error: (res.quota ? 'Browser storage is full: nothing was imported' : 'Could not write to browser storage: nothing was imported') + (res.rolledBack ? ' and your previous data is unchanged.' : '. Restoring your previous data also failed; download a backup from another tab if you can.') };
    }
    try { ls().setItem(NOTICE_KEY, JSON.stringify({ at: nowIso(), backupExportedAt: parsed.backup.exportedAt, snapshot: snap.key, mode: plan.replace ? 'replace' : 'merge' })); } catch (_) { /* the banner is a convenience */ }
    return { ok: true, snapshotKey: snap.key, plan, warnings: parsed.warnings };
  }

  /**
   * Puts a snapshot back (the data from before an import). The current state is snapshotted first and that copy is a
   * precondition: if it cannot be stored nothing is removed. The snapshot's own contents are held in memory, and any
   * write failure rolls back to the in-memory copy of the current state.
   */
  function restore(snapshotKey) {
    const text = rawGet(snapshotKey);
    let snap = null;
    try { snap = text == null ? null : JSON.parse(text); } catch (_) { snap = null; }
    if (!snap || snap.schema !== SNAP_SCHEMA || !isObj(snap.keys)) return { ok: false, error: 'The safety copy is missing or unreadable.' };
    const target = new Map(Object.entries(snap.keys).filter(([, v]) => typeof v === 'string'));
    const cur = readCurrent();
    const kept = takeSnapshot(cur.raw, snapshotKey);
    if (!kept.ok) return { ok: false, needsDownload: true, error: 'Not enough space to keep a safety copy of your current data, so nothing was restored. Download your current data first, then free some space.' };
    const res = commit(target, cur.raw);
    if (!res.ok) {
      try { ls().removeItem(kept.key); } catch (_) { /* ignore */ }
      return { ok: false, needsDownload: true, error: (res.quota ? 'Browser storage is full: nothing was restored' : 'Could not write to browser storage: nothing was restored') + (res.rolledBack ? ' and your current data is unchanged.' : '. Putting your current data back also failed; download a backup from another tab if you can.') };
    }
    try { ls().removeItem(NOTICE_KEY); } catch (_) { /* ignore */ }
    return { ok: true };
  }

  // ---- banner after the reload -------------------------------------------------------------

  function attach(ctx) {
    const n = jget(NOTICE_KEY);
    if (!isObj(n)) return;
    const canRestore = typeof n.snapshot === 'string' && rawGet(n.snapshot) != null;
    ctx.addBanner({
      id: 'backup-imported', kind: 'ok',
      text: 'Imported backup from ' + dateOf(n.backupExportedAt || n.at) + '.' + (canRestore ? '' : ' The safety copy of your previous data is no longer available.'),
      actions: canRestore ? [{ label: 'Restore previous data', run: () => {
        if (!confirm('Restore the data from before the import? Changes made since then will be lost.')) return;
        const r = restore(n.snapshot);
        if (r.ok) reload(); else { ctx.addBanner({ id: 'backup-restore', kind: 'bad', text: r.error, actions: [{ label: 'Download current data', run: () => UI.download(fileName(), build()) }] }); ctx.render(); }
      } }] : [],
      onDismiss: () => { try { ls().removeItem(NOTICE_KEY); } catch (_) { /* ignore */ } },
    });
  }

  // ---- UI ----------------------------------------------------------------------------------

  const fileName = () => 'pensum-comparator-backup-' + nowIso().slice(0, 10) + '.json';

  function importDialog(ctx) {
    const { h, msgBox, readFile } = UI;
    let parsed = null, mode = 'merge', prefer = false;
    const preview = h('div');
    const cmp = h('div');
    const status = h('div');
    const actions = h('div', { class: 'row', style: 'margin-top:.75rem' });
    const close = () => { dlg.close(); dlg.remove(); };
    const ta = h('textarea', { 'aria-label': 'Backup JSON (or paste it here)', placeholder: 'Paste the backup JSON here, or choose the file above.', oninput: () => { parsed = null; preview.replaceChildren(); } });
    const kids = (...xs) => xs.filter((x) => x != null);

    function updateCmp() {
      const plan = buildPlan(parsed.backup, { mode, preferBackup: prefer });
      const lines = plan.programs.map((p) => h('li', {}, p.id + ': current ' + (p.current == null ? 'none' : plural(p.current, 'course')) + ' → backup ' + plural(p.backup, 'course') + (plan.replace ? '' : p.unchanged ? ' (no change)' : ' (after merge: ' + (p.result == null ? 'unchanged' : plural(p.result, 'course')) + ')')));
      cmp.replaceChildren(...kids(
        h('p', {}, 'Compared with the data in this browser:'),
        lines.length ? h('ul', {}, lines) : h('p', { class: 'muted' }, 'The backup has no progress.'),
        plan.rejected.length ? msgBox({ kind: 'bad', text: 'Rejected (not a valid program id, not imported): ', list: plan.rejected.map((id) => JSON.stringify(id.length > 80 ? id.slice(0, 80) + '...' : id)) }) : null,
        plan.replace && plan.removed.length ? msgBox({ kind: '', text: 'Progress that is only in this browser and will be removed: ' + plan.removed.join(', ') + '.' }) : null,
        plan.replace && plan.removedLocked.length ? msgBox({ kind: '', text: 'Progress written by a newer version of the app will also be removed (kept in the safety copy): ' + plan.removedLocked.join(', ') + '.' }) : null,
        plan.replace && plan.removedOther.length ? msgBox({ kind: '', text: 'Also removed (the backup has none): ' + plan.removedOther.join(', ') + '.' }) : null,
        !plan.replace && plan.conflicts.length ? msgBox({ kind: '', text: plural(plan.conflicts.length, 'conflict') + ' (the better result is kept):', list: plan.conflicts }) : null,
        !plan.replace && plan.notes.length ? msgBox({ kind: '', text: 'Notes', list: plan.notes }) : null));
    }

    function showActions() {
      status.replaceChildren();
      actions.replaceChildren(
        h('button', { class: 'btn primary', onclick: () => (mode === 'replace' ? confirmReplace() : run()) }, 'Import'),
        h('button', { class: 'btn', onclick: () => UI.download(fileName(), build()) }, 'Download current data first'));
    }
    function confirmReplace() {
      const yes = h('button', { class: 'btn danger', onclick: run }, 'Yes, replace everything');
      status.replaceChildren(msgBox({ kind: 'bad', text: 'Replace all data? This deletes all progress, imported pensums, exams, sections and settings in this browser and puts the backup in their place. A safety copy is kept, so you can use "Restore previous data" afterwards.' }));
      actions.replaceChildren(yes, h('button', { class: 'btn', onclick: showActions }, 'Back'));
      yes.focus();
    }
    function run() {
      const r = apply(ta.value, { mode, preferBackup: prefer });
      if (!r.ok) { status.replaceChildren(msgBox({ kind: 'bad', text: r.error })); showActionsKeepStatus(); return; }
      close();
      reload();
    }
    function showActionsKeepStatus() {
      const msg = Array.from(status.children);
      showActions();
      status.replaceChildren(...msg);
    }

    function showPreview() {
      const text = ta.value.trim();
      if (!text) { preview.replaceChildren(msgBox({ kind: 'bad', text: 'Choose a backup file or paste its JSON first.' })); return; }
      const r = parse(text);
      if (!r.ok) { parsed = null; preview.replaceChildren(msgBox({ kind: 'bad', text: r.error })); return; }
      parsed = r; mode = 'merge'; prefer = false;
      const radio = (value, label, checked) => h('label', { style: 'display:block' }, h('input', { type: 'radio', name: 'pc-backup-mode', value, checked, onchange: () => { mode = value; preferBox.disabled = value === 'replace'; updateCmp(); showActions(); } }), ' ' + label);
      const preferBox = h('input', { type: 'checkbox', onchange: (e) => { prefer = !!e.target.checked; updateCmp(); } });
      updateCmp();
      showActions();
      preview.replaceChildren(...kids(
        msgBox({ kind: 'ok', text: 'Backup from ' + dateOf(parsed.backup.exportedAt) + '. ' + describe(parsed.backup) }),
        parsed.warnings.length ? msgBox({ kind: '', text: 'Warnings', list: parsed.warnings }) : null,
        cmp,
        h('fieldset', {}, h('legend', {}, 'Import mode'),
          radio('merge', 'Merge (default): keep what is here and add the backup; the higher grade wins', true),
          radio('replace', 'Replace all: delete everything here first (asks for confirmation)', false)),
        h('label', { class: 'muted', style: 'display:block;margin-top:.5rem' }, preferBox, ' When a pensum, exam, setting or the sections differ, prefer the backup (Merge only)'),
        status, actions));
    }

    const dlg = h('dialog', {},
      h('h3', {}, 'Import everything'),
      h('p', { class: 'muted' }, 'Choose a backup made with Data > Export everything. You will see what it contains before anything changes.'),
      h('input', { type: 'file', 'aria-label': 'Backup file', accept: '.json,application/json,text/plain', onchange: async (e) => {
        if (!e.target.files[0]) return;
        try { ta.value = await readFile(e.target.files[0]); showPreview(); } catch (err) { preview.replaceChildren(msgBox({ kind: 'bad', text: 'Could not read the file: ' + (err && err.message ? err.message : err) })); }
      } }),
      ta,
      h('div', { class: 'row', style: 'margin-top:.5rem' }, h('button', { class: 'btn', onclick: showPreview }, 'Preview')),
      preview,
      h('div', { class: 'row', style: 'margin-top:.75rem' }, h('button', { class: 'btn', onclick: close }, 'Cancel')));
    document.body.appendChild(dlg);
    UI.a11y.showModal(dlg, { focus: ta });
    return dlg;
  }

  UI.registerDataAction({ id: 'export-everything', label: 'Export everything', order: 21, run: () => UI.download(fileName(), build()) });
  UI.registerDataAction({ id: 'import-everything', label: 'Import everything', order: 22, run: importDialog });

  UI.backup = { SCHEMA, SNAP_PREFIX, NOTICE_KEY, build, parse, plan: (input, opts) => { const p = parse(input); return p.ok ? buildPlan(p.backup, opts) : null; }, apply, restore, snapshots, attach, configure, describe };
})(globalThis);
