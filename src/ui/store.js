/*
 * Pensum Comparator UI / store: persistence (localStorage, schema v2). No DOM.
 * Owner: T3u. Full notes: docs/store.md.
 *
 * Keys: pc/v2/settings, pc/v2/progress/<programId>, pc/v2/programs (owned by the programs
 * module: only copied by exportAll/importAll), plus the untouched sections key.
 *
 * Shell-compatible API (unchanged signatures):
 *   load(core, firstProgramId) -> { store: {current, docs}, problems }   never throws; migrates v1 once
 *   save(store) -> boolean          false when storage is full/unavailable (never throws)
 *   backupCorrupt(rawText)  loadSections()  saveSections(raw)  clear()
 * v2 API:
 *   loadSettings() / saveSettings(patch) -> boolean
 *   loadProgress(programId) -> doc | null   saveProgress(doc) -> boolean   listProgressIds() -> string[]
 *   exportAll() -> object                   importAll(obj) -> { ok, imported, problems }
 *   managedKeys() / isValidProgramId(id) / sanitizeProgress(raw, id) / cleanSettings(raw)   used by ui/backup.js (docs/backup.md)
 *   setNotifier(fn)   fn(banner {id, kind, text}) is called on quota errors / corrupt data
 *   lastProblems      problems found by the latest load()
 */
(function (root) {
  'use strict';
  const UI = root.PensumUI = root.PensumUI || {};
  const OLD_KEY = 'pensum-comparator/progress@1';
  const SECTIONS_KEY = 'pensum-comparator/sections@1';
  const SETTINGS_KEY = 'pc/v2/settings';
  const PROGRESS_PREFIX = 'pc/v2/progress/';
  const PROGRAMS_KEY = 'pc/v2/programs';
  const EXAMS_KEY = 'pc/v2/exams';
  const EXAMS_HIDDEN_KEY = 'pc/v2/exams.hidden';
  const MIGRATION_PENDING_KEY = 'pc/v2/migration-pending';
  const BACKUP_KIND = 'pensum-comparator/backup';
  const SUFFIX_RE = /\.(corrupt|future)-\d+$/;
  const DEFAULT_SETTINGS = { schema: 2, passingGrade: 70, creditCap: 18, theme: 'auto', currentProgram: null, lastView: null, onboardingDone: false };
  const THEMES = ['auto', 'light', 'dark'];
  const FULL_BANNER = { id: 'storage-full', kind: 'bad', text: 'Almacenamiento lleno: exporta tu progreso' };

  let notifier = null;
  const lastWritten = new Map(); // key -> serialized (sans updatedAt) to skip no-op writes
  const examsSeen = new Map(); // programId -> serialized exams last loaded/written (detects shell-side exam edits)
  const state = { lastProblems: [] };
  const C = () => root.PensumCore;
  const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
  const nowIso = () => new Date().toISOString();
  const ls = () => root.localStorage;

  function notify(banner) { if (notifier) { try { notifier(banner); } catch (_) { /* ignore */ } } }
  function isQuota(e) { return !!e && (e.name === 'QuotaExceededError' || e.name === 'NS_ERROR_DOM_QUOTA_REACHED' || e.code === 22 || e.code === 1014 || /quota/i.test(String(e.message))); }
  function rawGet(key) { try { return ls().getItem(key); } catch (_) { return null; } }
  function rawRemove(key) { try { ls().removeItem(key); } catch (_) { /* ignore */ } }
  /** Never throws. Returns true on success; quota errors notify the "Storage full" banner. */
  function rawSet(key, text) {
    try { ls().setItem(key, text); return true; } catch (e) { if (isQuota(e)) notify(FULL_BANNER); return false; }
  }
  function keepCopy(key, text, tag) { return rawSet(key + '.' + tag + '-' + Date.now(), text); }
  const isFutureDoc = (v) => isObj(v) && typeof v.schema === 'number' && v.schema > 2;
  /**
   * Before overwriting `key`, keep a copy of whatever is there if it is a newer-schema doc (.future-<ts>)
   * or unreadable (.corrupt-<ts>). Decided from the stored bytes, not from what this session read, so
   * every write path (saveProgress, importAll, save, saveSettings) is covered. Returns false when the copy failed.
   */
  function backupBeforeOverwrite(key) {
    const old = rawGet(key);
    if (old == null) return true;
    const p = parse(old);
    if (p.ok && isObj(p.value) && !isFutureDoc(p.value)) return true;
    return keepCopy(key, old, p.ok && isFutureDoc(p.value) ? 'future' : 'corrupt');
  }
  function allKeys() {
    const out = [];
    try { const s = ls(); for (let i = 0; i < s.length; i++) out.push(s.key(i)); } catch (_) { /* ignore */ }
    return out;
  }
  function parse(text) { try { return { ok: true, value: JSON.parse(text) }; } catch (_) { return { ok: false }; } }

  // ---- sanitizing -----------------------------------------------------------------------

  function cleanSettings(raw) {
    const s = { ...DEFAULT_SETTINGS };
    if (!isObj(raw)) return s;
    const pg = C().parsePassingGrade(raw.passingGrade);
    if (pg !== null) s.passingGrade = pg;
    const cap = Number(raw.creditCap);
    if (Number.isInteger(cap) && cap >= 1 && cap <= 60) s.creditCap = cap;
    if (THEMES.includes(raw.theme)) s.theme = raw.theme;
    if (typeof raw.currentProgram === 'string' && raw.currentProgram) s.currentProgram = raw.currentProgram;
    if (typeof raw.lastView === 'string' && /^[\w-]{1,40}$/.test(raw.lastView)) s.lastView = raw.lastView;
    if (raw.onboardingDone === true) s.onboardingDone = true;
    if (typeof raw.migratedAt === 'string') s.migratedAt = raw.migratedAt;
    return s;
  }

  const cleanExams = (raw) => C().cleanExamRecords(raw);

  /**
   * parseProgress keeps the entry fields (via, source, credits, recordCode, examId, rawGrade, term,
   * invalid) and doc.exams; this fills the v2 defaults (`via`) and the persisted updatedAt.
   */
  function decorate(progress, rawDoc) {
    progress.completed = progress.completed.map((e) => C().migrateEntry(e));
    progress.exams = cleanExams(progress.exams !== undefined ? progress.exams : rawDoc.exams);
    if (typeof rawDoc.updatedAt === 'string') progress.updatedAt = rawDoc.updatedAt;
    return progress;
  }

  /** raw (v1 or v2) progress doc -> { progress, warnings } | null when unreadable/unsupported. */
  function sanitizeDoc(raw, programId) {
    const info = C().migrateInfo(raw);
    if (info.kind !== 'progress' && info.kind !== 'v2') return null;
    const r = C().parseProgress(info.doc, null);
    if (!r.ok) return null;
    if (programId) r.progress.programId = programId;
    return { progress: decorate(r.progress, info.doc), warnings: r.warnings.filter((w) => !/^Esquema inesperado/.test(w)) };
  }

  function toV2(doc, programId) {
    const out = { ...doc };
    out.schema = 2;
    out.programId = programId || doc.programId || null;
    out.completed = (doc.completed || []).map((e) => C().migrateEntry(e));
    out.plan = doc.plan || { term: null, sections: [] };
    out.interested = doc.interested || [];
    out.exams = cleanExams(doc.exams);
    return out;
  }

  // ---- progress docs --------------------------------------------------------------------

  function listProgressIds() {
    return allKeys().filter((k) => k && k.startsWith(PROGRESS_PREFIX) && !SUFFIX_RE.test(k)).map((k) => k.slice(PROGRESS_PREFIX.length));
  }

  /** Read one persisted doc. Returns { progress, problems, raw } (progress null when absent/unusable). */
  function readProgress(programId) {
    const key = PROGRESS_PREFIX + programId;
    const text = rawGet(key);
    if (text == null) return { progress: null, problems: [] };
    const p = parse(text);
    if (p.ok) {
      const info = C().migrateInfo(p.value);
      if (info.kind === 'unsupported' && isObj(p.value) && typeof p.value.schema === 'number') {
        return { progress: null, problems: ['El progreso guardado de ' + programId + ' fue escrito por una versión más reciente y no se modificó.'] };
      }
      const s = sanitizeDoc(p.value, programId);
      if (s) {
        const problems = s.warnings.map((w) => programId + ': ' + w);
        if (problems.length) keepCopy(key, text, 'corrupt');
        return { progress: s.progress, problems, repaired: problems.length > 0 };
      }
    }
    keepCopy(key, text, 'corrupt');
    rawRemove(key);
    return { progress: null, problems: ['No se pudo leer el progreso guardado de ' + programId + '; se conservó una copia sin procesar y se usaron valores predeterminados.'] };
  }

  function loadProgress(programId) {
    const p = readProgress(programId).progress;
    return p ? toV2(p, programId) : null;
  }

  /** Serialize + write one doc. Skips unchanged docs; stamps updatedAt when content changed. */
  function writeProgress(doc, programId) {
    const id = programId || doc.programId;
    if (!id) return false;
    const key = PROGRESS_PREFIX + id;
    const v2 = toV2(doc, id);
    const { updatedAt: _u, ...rest } = v2;
    const fingerprint = JSON.stringify(rest);
    if (lastWritten.get(key) === fingerprint && rawGet(key) != null) return true;
    v2.updatedAt = nowIso();
    if (!backupBeforeOverwrite(key)) return false;
    const ok = rawSet(key, JSON.stringify(v2));
    if (ok) { lastWritten.set(key, fingerprint); if (!doc.updatedAt || doc.updatedAt !== v2.updatedAt) doc.updatedAt = v2.updatedAt; }
    return ok;
  }
  function saveProgress(doc) { return isObj(doc) ? writeProgress(doc) : false; }

  // ---- settings -------------------------------------------------------------------------

  function readSettings() {
    const text = rawGet(SETTINGS_KEY);
    if (text == null) return { settings: cleanSettings(null), problems: [], present: false };
    const p = parse(text);
    if (p.ok && isObj(p.value)) {
      if (typeof p.value.schema === 'number' && p.value.schema > 2) { return { settings: cleanSettings(p.value), problems: ['La configuración guardada fue escrita por una versión más reciente y no se modificó.'], present: true }; }
      return { settings: cleanSettings(p.value), problems: [], present: true };
    }
    keepCopy(SETTINGS_KEY, text, 'corrupt');
    rawRemove(SETTINGS_KEY);
    return { settings: cleanSettings(null), problems: ['No se pudo leer la configuración guardada; se conservó una copia sin procesar y se usaron valores predeterminados.'], present: false };
  }
  function loadSettings() { return readSettings().settings; }
  function saveSettings(patch) {
    const next = cleanSettings({ ...readSettings().settings, ...(isObj(patch) ? patch : {}) });
    if (!backupBeforeOverwrite(SETTINGS_KEY)) return false;
    return rawSet(SETTINGS_KEY, JSON.stringify(next));
  }

  // ---- shell-facing load/save (+ one-time v1 migration) ---------------------------------

  /**
   * Migrate the v1 store key into v2 keys; the old key is kept as <key>.v1-backup. Returns problems.
   * Idempotent and retryable: while the old key exists the migration is unfinished (a successful run
   * renames it), so a partial run (quota error halfway) is completed on the next load. Docs already
   * present under a v2 key are never overwritten. A pre-existing v2 install (settings present and no
   * failed run recorded) leaves the v1 key alone.
   */
  function migrateV1() {
    const text = rawGet(OLD_KEY);
    if (text == null) return [];
    if (rawGet(SETTINGS_KEY) != null && rawGet(MIGRATION_PENDING_KEY) == null) return []; // v2 already authoritative
    const p = parse(text);
    const info = p.ok ? C().migrateInfo(p.value, { now: nowIso() }) : null;
    if (!info || info.kind !== 'store') {
      keepCopy(OLD_KEY, text, 'corrupt');
      rawRemove(OLD_KEY);
      rawRemove(MIGRATION_PENDING_KEY);
      return ['No se pudieron leer los datos guardados de una versión anterior; se conservó una copia sin procesar y se usaron valores predeterminados.'];
    }
    const problems = [];
    let ok = true;
    for (const id of Object.keys(p.value.docs || {})) {
      if (!(id in info.doc.progress)) problems.push('No se pudo leer el progreso guardado de ' + id + ' y se ignoró (se conserva en la copia de seguridad v1).');
    }
    for (const [id, d] of Object.entries(info.doc.progress)) {
      if (rawGet(PROGRESS_PREFIX + id) != null) continue; // already migrated (or newer v2 data): never overwrite
      const s = sanitizeDoc(d, id);
      if (!s) { problems.push('No se pudo leer el progreso guardado de ' + id + ' y se ignoró (se conserva en la copia de seguridad v1).'); continue; }
      for (const w of s.warnings) problems.push(id + ': ' + w);
      ok = writeProgress(s.progress, id) && ok;
    }
    const existing = rawGet(SETTINGS_KEY) != null ? readSettings().settings : cleanSettings(info.doc.settings);
    ok = rawSet(SETTINGS_KEY, JSON.stringify({ ...existing, migratedAt: nowIso() })) && ok;
    if (ok) {
      // keep the old key, renamed, for one release
      if (rawSet(OLD_KEY + '.v1-backup', text)) { rawRemove(OLD_KEY); rawRemove(MIGRATION_PENDING_KEY); }
    } else {
      rawSet(MIGRATION_PENDING_KEY, nowIso()); // best effort: lets the next load finish the job even if settings got written
      problems.push('No se pudo terminar de migrar los datos guardados (¿almacenamiento lleno?). Tus datos anteriores siguen guardados y la migración se reintentará.');
    }
    return problems;
  }

  function load(core, firstProgramId) {
    const problems = [];
    const first = firstProgramId || (core.programs[0] && core.programs[0].id);
    const store = { current: first, docs: {} };
    try { ls().getItem(SETTINGS_KEY); } catch (_) { return finish({ store, problems: ['El almacenamiento del navegador no está disponible: el progreso no se guardará.'] }); }

    problems.push(...migrateV1());
    const rs = readSettings();
    problems.push(...rs.problems);
    for (const id of listProgressIds()) {
      if (!core.byId.has(id)) continue; // e.g. an imported program not loaded yet: stays in storage, no banner
      const r = readProgress(id);
      problems.push(...r.problems);
      if (!r.progress) continue;
      // reuse the shared validator so a corrupted doc can never break rendering
      const sane = C().sanitizeStore({ current: id, docs: { [id]: r.progress } }, core, first);
      if (sane.store.docs[id]) {
        const doc = sane.store.docs[id];
        doc.exams = r.progress.exams;
        examsSeen.set(id, JSON.stringify(doc.exams));
        if (r.progress.updatedAt) doc.updatedAt = r.progress.updatedAt;
        doc.completed = doc.completed.map((e) => ({ ...(r.progress.completed.find((x) => x.code === e.code) || {}), ...e }));
        store.docs[id] = doc;
        if (r.repaired) writeProgress(doc, id);
      }
      problems.push(...sane.problems.filter((p) => !problems.includes(p)));
    }
    if (rs.settings.currentProgram && core.byId.has(rs.settings.currentProgram)) store.current = rs.settings.currentProgram;
    return finish({ store, problems });
  }
  function finish(r) { state.lastProblems = r.problems; return r; }

  function save(store) {
    if (!store || typeof store !== 'object') return false;
    let ok = true;
    for (const [id, doc] of Object.entries(store.docs || {})) {
      if (!isObj(doc)) continue; // never throw on a malformed entry
      // exams the shell has not touched since load/last save must not shadow exams another module persisted meanwhile
      if (doc.exams === undefined || JSON.stringify(doc.exams) === examsSeen.get(id)) {
        const prev = loadProgressExams(id);
        if (prev) doc.exams = prev;
      }
      const wrote = writeProgress(doc, id);
      if (wrote) examsSeen.set(id, JSON.stringify(doc.exams));
      ok = wrote && ok;
    }
    if (typeof store.current === 'string') {
      const s = readSettings().settings;
      if (s.currentProgram !== store.current) ok = saveSettings({ currentProgram: store.current }) && ok;
    }
    return ok;
  }
  // docs the shell holds without `exams` must not wipe exams persisted by another module
  function loadProgressExams(id) {
    const text = rawGet(PROGRESS_PREFIX + id);
    const p = text == null ? null : parse(text);
    return p && p.ok && isObj(p.value) ? cleanExams(p.value.exams) : null;
  }

  function backupCorrupt(rawText) { rawSet(OLD_KEY + '.corrupt-' + Date.now(), rawText); }
  function loadSections() { try { return JSON.parse(rawGet(SECTIONS_KEY) || 'null'); } catch (_) { return null; } }
  function saveSections(raw) {
    if (raw == null) { rawRemove(SECTIONS_KEY); return true; }
    return rawSet(SECTIONS_KEY, JSON.stringify(raw));
  }
  /** Removes settings, progress and sections (and v1 leftovers). Backups/corrupt copies are kept. */
  function clear() {
    for (const id of listProgressIds()) rawRemove(PROGRESS_PREFIX + id);
    for (const k of [SETTINGS_KEY, OLD_KEY, SECTIONS_KEY, MIGRATION_PENDING_KEY]) rawRemove(k);
    lastWritten.clear(); examsSeen.clear();
  }

  // ---- full backup ----------------------------------------------------------------------

  /** Parsed JSON stored under `key`, or null when absent/unreadable. */
  function readJson(key) { const t = rawGet(key); const p = t == null ? null : parse(t); return p && p.ok ? p.value : null; }

  /**
   * Every key that belongs to the app's data (settings, progress docs, imported programs, user exams, hidden
   * official exams, sections) and is present in storage. Safety copies (.corrupt/.future/.v1-backup, pc/v2/backup.*)
   * and the migration marker are NOT managed: they are never exported, snapshotted or wiped.
   */
  const PROGRESS_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._~-]{0,63}$/;
  const RESERVED_ID_RE = /\.(corrupt|future|invalid)-|\.v1-backup|backup\.pre-import-/;
  /** True when `id` is a program id that is safe to turn into a progress key (never collides with a safety copy). */
  function isValidProgramId(id) {
    return typeof id === 'string' && PROGRESS_ID_RE.test(id) && !RESERVED_ID_RE.test(id) && !SUFFIX_RE.test(PROGRESS_PREFIX + id);
  }

  function managedKeys() {
    const keys = listProgressIds().map((id) => PROGRESS_PREFIX + id);
    for (const k of [SETTINGS_KEY, PROGRAMS_KEY, EXAMS_KEY, EXAMS_HIDDEN_KEY, SECTIONS_KEY]) if (rawGet(k) != null) keys.push(k);
    return keys;
  }

  /** raw progress doc (v1 or v2) -> { doc (v2), warnings } | null when unreadable or from a newer schema. */
  function sanitizeProgress(raw, programId) {
    const s = sanitizeDoc(raw, programId);
    return s ? { doc: toV2(s.progress, programId), warnings: s.warnings } : null;
  }

  function exportAll() {
    const progress = {};
    for (const id of listProgressIds()) { const d = loadProgress(id); if (d) progress[id] = toV2(d, id); }
    return {
      schema: 2, kind: BACKUP_KIND, exportedAt: nowIso(),
      settings: loadSettings(), progress,
      programs: readJson(PROGRAMS_KEY),
      exams: readJson(EXAMS_KEY),
      examsHidden: readJson(EXAMS_HIDDEN_KEY),
      sections: loadSections(),
    };
  }

  function importAll(obj) {
    const problems = [];
    const imported = { progress: 0, settings: false, programs: false, exams: false, examsHidden: false, sections: false };
    let src = obj;
    if (typeof obj === 'string') { const p = parse(obj); src = p.ok ? p.value : null; }
    if (!isObj(src)) return { ok: false, imported, problems: ['La copia de seguridad no es un objeto JSON.'] };
    const info = C().migrateInfo(src);
    if (info.kind === 'unsupported') return { ok: false, imported, problems: [info.warning] };
    if (info.kind === 'store') src = info.doc; // a v1 store key dump
    else if (info.kind === 'progress') return { ok: false, imported, problems: ['Este es un archivo de progreso individual, no una copia de seguridad completa.'] };
    if (!isObj(src.progress)) return { ok: false, imported, problems: ['La copia de seguridad no tiene sección de progreso.'] };
    let ok = true;
    for (const [id, d] of Object.entries(src.progress)) {
      const s = sanitizeDoc(d, id);
      if (!s) { problems.push('No se pudo leer el progreso de ' + id + ' y se omitió.'); continue; }
      for (const w of s.warnings) problems.push(id + ': ' + w);
      if (writeProgress(s.progress, id)) imported.progress++; else ok = false;
    }
    if (isObj(src.settings)) { if (saveSettings(src.settings)) imported.settings = true; else ok = false; }
    if (src.programs != null) { if (rawSet(PROGRAMS_KEY, JSON.stringify(src.programs))) imported.programs = true; else ok = false; }
    if (src.exams != null) { if (rawSet(EXAMS_KEY, JSON.stringify(src.exams))) imported.exams = true; else ok = false; }
    if (src.examsHidden != null) { if (rawSet(EXAMS_HIDDEN_KEY, JSON.stringify(src.examsHidden))) imported.examsHidden = true; else ok = false; }
    if (src.sections != null) { if (saveSections(src.sections)) imported.sections = true; else ok = false; }
    return { ok, imported, problems };
  }

  UI.store = {
    KEY: OLD_KEY, SECTIONS_KEY, SETTINGS_KEY, PROGRESS_PREFIX, PROGRAMS_KEY, EXAMS_KEY, EXAMS_HIDDEN_KEY, BACKUP_KIND,
    managedKeys, isValidProgramId, sanitizeProgress, cleanSettings,
    load, save, backupCorrupt, loadSections, saveSections, clear,
    loadSettings, saveSettings, loadProgress, saveProgress, listProgressIds, exportAll, importAll,
    setNotifier(fn) { notifier = typeof fn === 'function' ? fn : null; },
    get lastProblems() { return state.lastProblems; },
  };
})(globalThis);
