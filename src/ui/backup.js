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
  const plural = (n, w) => UI.plural(n, w);
  // es-DO date of an ISO timestamp, or null when the value is not a date
  const dateOf = (iso) => (typeof iso === 'string' && /^\d{4}-\d{2}-\d{2}/.test(iso) ? C().formatDate(iso.slice(0, 10)) : null);
  const backupLabel = (iso) => { const d = dateOf(iso); return d ? 'Copia de seguridad del ' + d : 'Copia de seguridad de fecha desconocida'; };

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
      try { src = JSON.parse(input); } catch (_) { return { ok: false, error: 'Ese no es un archivo JSON válido.' }; }
    }
    if (!isObj(src)) return { ok: false, error: 'Esa no es una copia de seguridad del Comparador de pensums (se esperaba un objeto JSON).' };
    const isRaw = src.schema === 2 && src.kind === S().BACKUP_KIND;
    if (src.schema !== SCHEMA && !isRaw) {
      const s = typeof src.schema === 'string' ? src.schema : '';
      if (/^pensum-comparator\/backup@/.test(s)) return { ok: false, error: 'Esta copia de seguridad fue escrita por otra versión de la aplicación (' + s + ') y no se puede importar aquí.' };
      if (/^pensum-comparator\/progress@/.test(s) || (src.schema === 2 && Array.isArray(src.completed))) return { ok: false, error: 'Este es un archivo de progreso individual, no una copia de seguridad completa. Usa Datos > Importar progreso.' };
      if (/^pensum-comparator\/exams?@/.test(s)) return { ok: false, error: 'Este es un archivo de definiciones de exámenes, no una copia de seguridad completa. Usa Datos > Importar definiciones de exámenes.' };
      return { ok: false, error: 'Esta no es una copia de seguridad del Comparador de pensums (falta el esquema "' + SCHEMA + '").' };
    }
    if (src.progress != null && !isObj(src.progress)) return { ok: false, error: 'La copia de seguridad está dañada: "progress" debe ser un objeto.' };
    const warnings = [];
    const unknown = Object.keys(src).filter((k) => !KNOWN.includes(k));
    if (unknown.length) warnings.push('Se ignoraron claves desconocidas: ' + unknown.join(', ') + '.');
    const backup = { exportedAt: typeof src.exportedAt === 'string' ? src.exportedAt : null, progress: {}, rejected: [], settings: null, programs: null, exams: null, examsHidden: null, sections: null };
    for (const [id, raw] of Object.entries(src.progress || {})) {
      if (!S().isValidProgramId(id)) {
        backup.rejected.push(id);
        warnings.push('Se rechazó el progreso de "' + (id.length > 40 ? id.slice(0, 40) + '...' : id) + '": no es un id de carrera válido.');
        continue;
      }
      const r = S().sanitizeProgress(raw, id);
      if (!r) { warnings.push('No se pudo leer el progreso de ' + id + ' o es de una versión más reciente, y se omitió.'); continue; }
      for (const w of r.warnings) warnings.push(id + ': ' + w);
      backup.progress[id] = r.doc;
    }
    if (isObj(src.settings)) backup.settings = src.settings;
    else if (src.settings != null) warnings.push('La configuración no era un objeto y se omitió.');
    if (Array.isArray(src.programs)) {
      backup.programs = src.programs.filter((p) => isObj(p) && typeof p.id === 'string' && p.id);
      if (backup.programs.length !== src.programs.length) warnings.push('Algunos pensums importados no tenían id y se omitieron.');
    } else if (src.programs != null) warnings.push('Los pensums importados no eran una lista y se omitieron.');
    if (isObj(src.exams) && Array.isArray(src.exams.exams)) {
      const v = C().validateExams(src.exams.exams);
      backup.exams = v.exams;
      if (v.errors.length) warnings.push('Algunas definiciones de exámenes no eran válidas y se omitieron.', ...v.errors);
    } else if (src.exams != null) warnings.push('No se pudieron leer las definiciones de exámenes y se omitieron.');
    if (isObj(src.examsHidden)) {
      backup.examsHidden = {};
      for (const [k, v] of Object.entries(src.examsHidden)) if (Array.isArray(v)) backup.examsHidden[k] = v.filter((x) => typeof x === 'string');
    } else if (src.examsHidden != null) warnings.push('No se pudieron leer los exámenes ocultos y se omitieron.');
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
    if (!e) return 'no aprobada';
    if (e.grade != null) return 'nota ' + e.grade;
    return e.via && e.via !== 'passed' ? ({ convalidated: 'convalidada', exam: 'por examen' }[e.via] || e.via) : 'aprobada, sin nota';
  }
  function mergeById(current, incoming, preferBackup, label, notes) {
    const out = current.slice();
    for (const item of incoming) {
      const i = out.findIndex((x) => isObj(x) && x.id === item.id);
      if (i < 0) { out.push(item); continue; }
      if (JSON.stringify(out[i]) === JSON.stringify(item)) continue;
      notes.push(label + ' "' + item.id + '" difiere: se conservó ' + (preferBackup ? 'la versión de la copia de seguridad' : 'la versión actual') + '.');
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
        plan.notes.push('El progreso de ' + id + ' en este navegador fue escrito por una versión más reciente; no se modificó.');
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
          plan.conflicts.push(id + ' ' + e.code + ': actual ' + describeEntry(mine) + ', copia ' + describeEntry(e) + ' -> se conservó ' + describeEntry(kept));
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
          if (prefer) put(S().SETTINGS_KEY, merged); else plan.notes.push('La configuración difiere: se conservó la configuración actual.');
        }
      }
    }
    if (bk.programs) {
      const curList = !replace && Array.isArray(cur.programs) ? cur.programs : [];
      put(S().PROGRAMS_KEY, replace ? bk.programs : mergeById(curList, bk.programs, prefer, 'Pensum importado', plan.notes));
    }
    if (bk.exams) {
      const curList = !replace && isObj(cur.exams) && Array.isArray(cur.exams.exams) ? cur.exams.exams : [];
      put(S().EXAMS_KEY, { schema: EXAMS_SCHEMA, exams: replace ? bk.exams : mergeById(curList, bk.exams, prefer, 'Examen', plan.notes) });
    }
    if (bk.examsHidden) {
      const out = replace || !isObj(cur.hidden) ? {} : { ...cur.hidden };
      for (const [k, v] of Object.entries(bk.examsHidden)) out[k] = [...new Set([...(Array.isArray(out[k]) ? out[k] : []), ...v])];
      put(S().EXAMS_HIDDEN_KEY, out);
    }
    if (bk.sections != null) {
      if (replace || cur.sections == null || prefer) put(SECTIONS_KEY, bk.sections);
      else if (JSON.stringify(cur.sections) !== JSON.stringify(bk.sections)) plan.notes.push('Las secciones guardadas difieren: se conservaron las secciones actuales.');
    }
    if (replace) {
      const label = { [S().SETTINGS_KEY]: 'la configuración', [S().PROGRAMS_KEY]: 'los pensums importados', [S().EXAMS_KEY]: 'tus exámenes', [S().EXAMS_HIDDEN_KEY]: 'los exámenes oficiales ocultos', [SECTIONS_KEY]: 'las secciones guardadas' };
      plan.removedOther = cur.keys.filter((k) => !target.has(k) && label[k]).map((k) => label[k]);
    }
    return plan;
  }

  /** One-line description of what a parsed backup holds. */
  function describe(bk) {
    const ids = Object.keys(bk.progress);
    const parts = [
      'Progreso: ' + (ids.length ? ids.map((id) => id + ' (' + plural(bk.progress[id].completed.length, 'materia') + ')').join(', ') : 'ninguno'),
      'Pensums importados: ' + (bk.programs ? bk.programs.length : 0),
      'Tus exámenes: ' + (bk.exams ? bk.exams.length : 0),
      'Secciones: ' + (bk.sections != null ? 'sí' : 'no'),
      'Configuración: ' + (bk.settings ? 'sí' : 'no'),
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
    if (!snap.ok) return { ok: false, error: 'El almacenamiento del navegador está lleno: no se pudo guardar una copia de resguardo de tus datos actuales, así que no se importó nada. Usa "Descargar los datos actuales primero" y luego libera espacio.' };
    const res = commit(plan.target, cur.raw);
    if (!res.ok) {
      try { ls().removeItem(snap.key); } catch (_) { /* ignore */ }
      return { ok: false, error: (res.quota ? 'El almacenamiento del navegador está lleno: no se importó nada' : 'No se pudo escribir en el almacenamiento del navegador: no se importó nada') + (res.rolledBack ? ' y tus datos anteriores no cambiaron.' : '. Tampoco se pudieron restaurar tus datos anteriores; descarga una copia de seguridad desde otra pestaña si puedes.') };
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
    if (!snap || snap.schema !== SNAP_SCHEMA || !isObj(snap.keys)) return { ok: false, error: 'La copia de resguardo no existe o no se puede leer.' };
    const target = new Map(Object.entries(snap.keys).filter(([, v]) => typeof v === 'string'));
    const cur = readCurrent();
    const kept = takeSnapshot(cur.raw, snapshotKey);
    if (!kept.ok) return { ok: false, needsDownload: true, error: 'No hay espacio suficiente para guardar una copia de resguardo de tus datos actuales, así que no se restauró nada. Descarga primero tus datos actuales y luego libera espacio.' };
    const res = commit(target, cur.raw);
    if (!res.ok) {
      try { ls().removeItem(kept.key); } catch (_) { /* ignore */ }
      return { ok: false, needsDownload: true, error: (res.quota ? 'El almacenamiento del navegador está lleno: no se restauró nada' : 'No se pudo escribir en el almacenamiento del navegador: no se restauró nada') + (res.rolledBack ? ' y tus datos actuales no cambiaron.' : '. Tampoco se pudieron devolver tus datos actuales; descarga una copia de seguridad desde otra pestaña si puedes.') };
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
      text: (dateOf(n.backupExportedAt || n.at) ? 'Se importó la copia de seguridad del ' + dateOf(n.backupExportedAt || n.at) + '.' : 'Se importó una copia de seguridad.') + (canRestore ? '' : ' La copia de resguardo de tus datos anteriores ya no está disponible.'),
      actions: canRestore ? [{ label: 'Restaurar datos anteriores', run: () => {
        if (!confirm('¿Restaurar los datos de antes de la importación? Se perderán los cambios hechos desde entonces.')) return;
        const r = restore(n.snapshot);
        if (r.ok) reload(); else { ctx.addBanner({ id: 'backup-restore', kind: 'bad', text: r.error, actions: [{ label: 'Descargar los datos actuales', run: () => UI.download(fileName(), build()) }] }); ctx.render(); }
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
    const ta = h('textarea', { 'aria-label': 'JSON de la copia de seguridad (o pégalo aquí)', placeholder: 'Pega aquí el JSON de la copia de seguridad, o elige el archivo de arriba.', oninput: () => { parsed = null; preview.replaceChildren(); } });
    const kids = (...xs) => xs.filter((x) => x != null);

    function updateCmp() {
      const plan = buildPlan(parsed.backup, { mode, preferBackup: prefer });
      const lines = plan.programs.map((p) => h('li', {}, p.id + ': actual ' + (p.current == null ? 'ninguna' : plural(p.current, 'materia')) + ' → copia ' + plural(p.backup, 'materia') + (plan.replace ? '' : p.unchanged ? ' (sin cambios)' : ' (después de combinar: ' + (p.result == null ? 'sin cambios' : plural(p.result, 'materia')) + ')')));
      cmp.replaceChildren(...kids(
        h('p', {}, 'En comparación con los datos de este navegador:'),
        lines.length ? h('ul', {}, lines) : h('p', { class: 'muted' }, 'La copia de seguridad no tiene progreso.'),
        plan.rejected.length ? msgBox({ kind: 'bad', text: 'Rechazados (no son ids de carrera válidos; no se importaron): ', list: plan.rejected.map((id) => JSON.stringify(id.length > 80 ? id.slice(0, 80) + '...' : id)) }) : null,
        plan.replace && plan.removed.length ? msgBox({ kind: '', text: 'Progreso que solo está en este navegador y se eliminará: ' + plan.removed.join(', ') + '.' }) : null,
        plan.replace && plan.removedLocked.length ? msgBox({ kind: '', text: 'También se eliminará el progreso escrito por una versión más reciente de la aplicación (se conserva en la copia de resguardo): ' + plan.removedLocked.join(', ') + '.' }) : null,
        plan.replace && plan.removedOther.length ? msgBox({ kind: '', text: 'También se eliminará (la copia de seguridad no lo incluye): ' + plan.removedOther.join(', ') + '.' }) : null,
        !plan.replace && plan.conflicts.length ? msgBox({ kind: '', text: plural(plan.conflicts.length, 'conflicto') + ' (se conserva el mejor resultado):', list: plan.conflicts }) : null,
        !plan.replace && plan.notes.length ? msgBox({ kind: '', text: 'Notas', list: plan.notes }) : null));
    }

    function showActions() {
      status.replaceChildren();
      actions.replaceChildren(
        h('button', { class: 'btn primary', onclick: () => (mode === 'replace' ? confirmReplace() : run()) }, 'Importar'),
        h('button', { class: 'btn', onclick: () => UI.download(fileName(), build()) }, 'Descargar los datos actuales primero'));
    }
    function confirmReplace() {
      const yes = h('button', { class: 'btn danger', onclick: run }, 'Sí, reemplazar todo');
      status.replaceChildren(msgBox({ kind: 'bad', text: '¿Reemplazar todos los datos? Esto elimina todo el progreso, los pensums importados, los exámenes, las secciones y la configuración de este navegador y pone la copia de seguridad en su lugar. Se conserva una copia de resguardo, así que después puedes usar "Restaurar datos anteriores".' }));
      actions.replaceChildren(yes, h('button', { class: 'btn', onclick: showActions }, 'Volver'));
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
      if (!text) { preview.replaceChildren(msgBox({ kind: 'bad', text: 'Primero elige un archivo de copia de seguridad o pega su JSON.' })); return; }
      const r = parse(text);
      if (!r.ok) { parsed = null; preview.replaceChildren(msgBox({ kind: 'bad', text: r.error })); return; }
      parsed = r; mode = 'merge'; prefer = false;
      const radio = (value, label, checked) => h('label', { style: 'display:block' }, h('input', { type: 'radio', name: 'pc-backup-mode', value, checked, onchange: () => { mode = value; preferBox.disabled = value === 'replace'; updateCmp(); showActions(); } }), ' ' + label);
      const preferBox = h('input', { type: 'checkbox', onchange: (e) => { prefer = !!e.target.checked; updateCmp(); } });
      updateCmp();
      showActions();
      preview.replaceChildren(...kids(
        msgBox({ kind: 'ok', text: backupLabel(parsed.backup.exportedAt) + '. ' + describe(parsed.backup) }),
        parsed.warnings.length ? msgBox({ kind: '', text: 'Avisos', list: parsed.warnings }) : null,
        cmp,
        h('fieldset', {}, h('legend', {}, 'Modo de importación'),
          radio('merge', 'Combinar (predeterminado): conserva lo que hay aquí y agrega la copia de seguridad; gana la nota más alta', true),
          radio('replace', 'Reemplazar todo: elimina primero todo lo que hay aquí (pide confirmación)', false)),
        h('label', { class: 'muted', style: 'display:block;margin-top:.5rem' }, preferBox, ' Cuando un pensum, un examen, la configuración o las secciones difieran, preferir la copia de seguridad (solo al combinar)'),
        status, actions));
    }

    const dlg = h('dialog', {},
      h('h3', {}, 'Importar todo'),
      h('p', { class: 'muted' }, 'Elige una copia de seguridad hecha con Datos > Exportar todo. Verás lo que contiene antes de que cambie algo.'),
      h('input', { type: 'file', 'aria-label': 'Archivo de copia de seguridad', accept: '.json,application/json,text/plain', onchange: async (e) => {
        if (!e.target.files[0]) return;
        try { ta.value = await readFile(e.target.files[0]); showPreview(); } catch (err) { preview.replaceChildren(msgBox({ kind: 'bad', text: 'No se pudo leer el archivo: ' + (err && err.message ? err.message : err) })); }
      } }),
      ta,
      h('div', { class: 'row', style: 'margin-top:.5rem' }, h('button', { class: 'btn', onclick: showPreview }, 'Vista previa')),
      preview,
      h('div', { class: 'row', style: 'margin-top:.75rem' }, h('button', { class: 'btn', onclick: close }, 'Cancelar')));
    document.body.appendChild(dlg);
    UI.a11y.showModal(dlg, { focus: ta });
    return dlg;
  }

  UI.registerDataAction({ id: 'export-everything', label: 'Exportar todo', order: 21, run: () => UI.download(fileName(), build()) });
  UI.registerDataAction({ id: 'import-everything', label: 'Importar todo', order: 22, run: importDialog });

  UI.backup = { SCHEMA, SNAP_PREFIX, NOTICE_KEY, build, parse, plan: (input, opts) => { const p = parse(input); return p.ok ? buildPlan(p.backup, opts) : null; }, apply, restore, snapshots, attach, configure, describe };
})(globalThis);
