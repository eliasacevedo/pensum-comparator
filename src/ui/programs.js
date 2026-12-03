/*
 * Pensum Comparator UI / programs: program picker + pensum import/export in the app.
 * Owner: T1u (pensum import/export in-app, manage programs). Docs: docs/programs.md.
 *
 * Exports on PensumUI:
 *   programPicker(ctx)        header element: select + "UASD · plan X · extracted DATE · imported"
 *   extractorSnippet          browser snippet (scripts/extractors/uasd-pensum.js + clipboard tail)
 *   copyText(text, fallbackEl) -> Promise<boolean>   clipboard with select-all fallback
 *   programs = {              persistence + pure operations (no DOM; the dialogs are below)
 *     KEY, configure({builtins, storage}), builtins(), loadImported() -> {programs, problems},
 *     saveImported(list) -> boolean, merged(imported?) -> programs (imported overrides built-in),
 *     isBuiltinId(id), applyImport(imported, incoming, decisions, extraTaken?) -> {imported, applied},
 *     removeImported(imported, id), fileName(program)
 *   }
 * Registers Data actions "Import pensum" and "Manage programs".
 *
 * Imported programs live in localStorage under KEY (own key; the progress store is separate).
 * Loading this file also publishes built-ins + imported programs to window.PENSUM_DATA so the
 * shell (which reads PENSUM_DATA at boot) starts with them; built-ins stay available through
 * programs.builtins().
 */
(function (root) {
  'use strict';
  const UI = root.PensumUI = root.PensumUI || {};
  const { h } = UI;
  const KEY = 'pc/v2/programs';

  // ---- extractor snippet (kept in sync with scripts/extractors/uasd-pensum.js; tests assert it) ----
  const EXTRACTOR_LINES = [
    "/*",
    " * UASD pensum browser extractor.",
    " *",
    " * Run inside a REAL browser (DevTools console or Playwright `page.evaluate`) on any page",
    " * of https://app.uasd.edu.do/ (same origin, so the popups pass Cloudflare with your",
    " * session). The pensum table is JS-rendered, so each program is opened in a window and",
    " * parsed once more than 10 <tr> exist.",
    " *",
    " * Usage (DevTools console):",
    " *   1. Paste this whole file, then:",
    " *   2. const raw = await extractUasdPensums(['P-LEMI', 'P-PSIC']);   // plan defaults to '000012'",
    " *      copy(JSON.stringify(raw));          // or: copy(JSON.stringify(JSON.stringify(raw)))",
    " *   3. Save the clipboard to a .json file and run: node scripts/normalize.mjs file.json",
    " *",
    " * To discover codes, open the planesgrado page and run:  listUasdPrograms()",
    " *",
    " * Output (array): { id, number, university, name, school, plan, sourceUrl, extractedAt,",
    " *   courses: [{ code, displayCode, name, ht, hp, credits, semester, prereqRaw, equivalents, kind }] }",
    " *   semester: 1..10 | 'thesis'.  kind: required | elective-slot | thesis | elective.",
    " *   Codes with a 'Z' in the numeric part are elective slots (credit buckets).",
    " */",
    "(function (root) {",
    "  'use strict';",
    "",
    "  const BASE = 'https://app.uasd.edu.do/PensumGrado/';",
    "  const ORDINALS = ['primer', 'segundo', 'tercer', 'cuarto', 'quinto', 'sexto', 'séptimo', 'septimo', 'octavo', 'noveno', 'décimo', 'decimo'];",
    "  const ORDINAL_NUM = { primer: 1, segundo: 2, tercer: 3, cuarto: 4, quinto: 5, sexto: 6, 'séptimo': 7, septimo: 7, octavo: 8, noveno: 9, 'décimo': 10, decimo: 10 };",
    "  const CLAVE_RE = /^[A-Z]{3}-[A-Z0-9]{4}$/;",
    "  const PROGRAM_NAME_RE = /^(Licenciatura|Ingenier|Doctor|T[eé]cnic|Arquitect|Profesorado)/i;",
    "",
    "  const clean = (s) => String(s == null ? '' : s).replace(/\\s+/g, ' ').trim();",
    "  const text = (el) => clean(el && el.textContent);",
    "  const num = (s) => { const n = Number(String(s).replace(',', '.')); return Number.isFinite(n) ? n : 0; };",
    "  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));",
    "",
    "  /** 'Primer Semestre' -> 1, 'Tesis de Grado' -> 'thesis', else null. */",
    "  function semesterFromHeader(label) {",
    "    const l = label.toLowerCase();",
    "    if (/tesis/.test(l)) return 'thesis';",
    "    const m = /^(\\S+)\\s+semestre/.exec(l);",
    "    return m && ORDINAL_NUM[m[1]] ? ORDINAL_NUM[m[1]] : null;",
    "  }",
    "",
    "  function splitList(s) {",
    "    return String(s || '').split(/[,\\s/]+/).map((x) => x.replace(/-/g, '').trim()).filter(Boolean);",
    "  }",
    "",
    "  /**",
    "   * Pure row parser. `cells` are the cell TEXTS of one table row (strings), so it can be",
    "   * tested without a DOM. Returns a course, or null when the row is not a course row.",
    "   */",
    "  function parseCourseRow(cells, semester, tableKind) {",
    "    if (!cells || cells.length < 7) return null;",
    "    const clave = String(cells[0] == null ? '' : cells[0]).replace(/\\s+/g, ' ').trim();",
    "    if (!CLAVE_RE.test(clave)) return null;",
    "    const code = clave.replace('-', '');",
    "    const isSlot = /Z/.test(code.slice(3));",
    "    let kind = tableKind === 'elective' ? 'elective' : semester === 'thesis' ? 'thesis' : 'required';",
    "    if (isSlot) kind = 'elective-slot';",
    "    return {",
    "      code, displayCode: clave, name: clean(cells[1]), ht: num(clean(cells[2])), hp: num(clean(cells[3])), credits: num(clean(cells[4])),",
    "      semester: semester, // electives are re-assigned in parseTables",
    "      prereqRaw: clean(cells[5]), equivalents: splitList(clean(cells[6])), kind,",
    "    };",
    "  }",
    "",
    "  /**",
    "   * Pure table parser. `tables` = array of tables, each an array of rows, each an array of",
    "   * cell texts. Table 0 is the pensum, table 1 \"Asignaturas Optativas\"; later tables are",
    "   * ignored. A single-cell row is a semester header; rows with no cells are skipped.",
    "   * Optional-table courses are placed in the semester of the program's elective slots.",
    "   */",
    "  function parseTables(tables) {",
    "    const courses = [];",
    "    let semester = null;",
    "    tables.forEach((rows, ti) => {",
    "      if (ti > 1) return;",
    "      const tableKind = ti === 0 ? 'pensum' : 'elective';",
    "      for (const cells of rows) {",
    "        if (!cells || cells.length === 0) continue;",
    "        if (cells.length === 1) {",
    "          const s = semesterFromHeader(clean(cells[0]));",
    "          if (s !== null) semester = s;",
    "          continue;",
    "        }",
    "        const c = parseCourseRow(cells, semester, tableKind);",
    "        if (c) courses.push(c);",
    "      }",
    "      if (ti === 0) semester = null;",
    "    });",
    "    const slot = courses.find((c) => c.kind === 'elective-slot' && typeof c.semester === 'number');",
    "    const nums = courses.filter((c) => typeof c.semester === 'number').map((c) => c.semester);",
    "    const electiveSemester = slot ? slot.semester : nums.length ? Math.max(...nums) : 1;",
    "    for (const c of courses) if (c.kind === 'elective') c.semester = electiveSemester;",
    "    return courses;",
    "  }",
    "",
    "  /**",
    "   * Pure metadata picker from leaf texts / headings. The program number is the first 4-6 digit",
    "   * leaf that is not the plan value (the plan, e.g. '000012', has the same shape).",
    "   */",
    "  function pickMeta(leaves, headings, plan) {",
    "    const name = headings.find((h) => PROGRAM_NAME_RE.test(h)) || leaves.find((l) => PROGRAM_NAME_RE.test(l)) || null;",
    "    const school = leaves.find((l) => /^Escuela/i.test(l)) || null;",
    "    const number = leaves.find((l) => /^\\d{4,6}$/.test(l) && l !== String(plan)) || null;",
    "    return { name, school, number };",
    "  }",
    "",
    "  /** Parse a pensum document (already rendered). DOM in, pure parsing out. */",
    "  function parsePensumDocument(doc, meta) {",
    "    const tables = [...doc.querySelectorAll('table')].map((table) =>",
    "      [...table.querySelectorAll('tr')].map((tr) => [...tr.querySelectorAll('td,th')].map(text)));",
    "    const courses = parseTables(tables);",
    "    // Leaf texts (elements without element children) for name/school/number.",
    "    const leaves = [...doc.querySelectorAll('body *')].filter((e) => !e.children.length).map(text).filter(Boolean);",
    "    const headings = [...doc.querySelectorAll('h1,h2,h3,h4,h5,h6')].map(text);",
    "    const { name, school, number } = pickMeta(leaves, headings, meta.plan);",
    "    return {",
    "      id: meta.code, number, university: 'UASD', name, school, plan: meta.plan, sourceUrl: meta.url,",
    "      extractedAt: new Date().toISOString().slice(0, 10), courses,",
    "    };",
    "  }",
    "",
    "  function pensumUrl(code, plan) {",
    "    return BASE + '?periodoV=999999&programa=' + encodeURIComponent(code) + '&plan=' + encodeURIComponent(plan) + '&nivel=GR';",
    "  }",
    "",
    "  async function extractOne(code, plan, timeoutMs) {",
    "    const url = pensumUrl(code, plan);",
    "    const w = root.open(url, '_blank', 'width=1000,height=800');",
    "    if (!w) throw new Error('Popup blocked: allow popups for app.uasd.edu.do');",
    "    try {",
    "      const start = Date.now();",
    "      while (Date.now() - start < timeoutMs) {",
    "        await sleep(500);",
    "        try { if (w.document && w.document.querySelectorAll('tr').length > 10) break; } catch (_) { /* cross-origin while loading */ }",
    "      }",
    "      let ready = false;",
    "      try { ready = w.document.querySelectorAll('tr').length > 10; } catch (_) { /* still cross-origin, or the window was closed */ }",
    "      if (!ready) throw new Error('Timed out waiting for table of ' + code);",
    "      return parsePensumDocument(w.document, { code, plan, url });",
    "    } finally {",
    "      w.close();",
    "    }",
    "  }",
    "",
    "  /**",
    "   * @param codes   program codes, e.g. ['P-LEMI', 'P-PSIC']",
    "   * @param options { plan = '000012', timeoutMs = 30000 }",
    "   * @returns raw-extract array (feed it to `node scripts/normalize.mjs`)",
    "   */",
    "  async function extractUasdPensums(codes, options) {",
    "    const plan = (options && options.plan) || '000012';",
    "    const timeoutMs = (options && options.timeoutMs) || 30000;",
    "    const out = [];",
    "    for (const code of codes) out.push(await extractOne(code, plan, timeoutMs));",
    "    return out;",
    "  }",
    "",
    "  /**",
    "   * List programs from the planesgrado tree on the CURRENT page:",
    "   * anchors whose href contains \"PensumGrado/?\" -> [{ code, plan, label }].",
    "   */",
    "  function listUasdPrograms(doc) {",
    "    const d = doc || root.document;",
    "    const seen = new Set();",
    "    const out = [];",
    "    for (const a of d.querySelectorAll('a[href*=\"PensumGrado/?\"]')) {",
    "      const q = new URL(a.getAttribute('href'), root.location ? root.location.href : BASE).searchParams;",
    "      const code = q.get('programa');",
    "      const plan = q.get('plan');",
    "      if (!code || seen.has(code + '|' + plan)) continue;",
    "      seen.add(code + '|' + plan);",
    "      out.push({ code, plan, label: text(a) });",
    "    }",
    "    return out;",
    "  }",
    "",
    "  root.extractUasdPensums = extractUasdPensums;",
    "  root.listUasdPrograms = listUasdPrograms;",
    "  root.parseUasdPensumDocument = parsePensumDocument;",
    "  if (typeof module !== 'undefined' && module.exports) module.exports = { extractUasdPensums, listUasdPrograms, parsePensumDocument, parseTables, parseCourseRow, pickMeta, semesterFromHeader };",
    "})(typeof globalThis !== 'undefined' ? globalThis : window);",
  ];
  const SNIPPET_TAIL = [
    '// --- Pensum Comparator: extract and copy the result to the clipboard ---',
    'async function copyUasdPensums(codes) {',
    '  if (!codes) {',
    '    const found = listUasdPrograms().map((p) => p.code);',
    "    const ans = prompt('Program codes to extract (comma-separated)', found.join(', '));",
    '    if (ans == null) return null;',
    "    codes = ans.split(',').map((s) => s.trim()).filter(Boolean);",
    '  }',
    "  if (!codes.length) { console.warn('No program codes given.'); return null; }",
    '  const raw = await extractUasdPensums(codes);',
    '  const json = JSON.stringify(raw);',
    "  if (typeof copy === 'function') copy(json);",
    '  else { try { await navigator.clipboard.writeText(json); } catch (e) { console.log(json); } }',
    "  console.log('Pensum Comparator: copied ' + raw.length + ' program(s) to the clipboard. Paste them into the import dialog.');",
    '  return raw;',
    '}',
    'copyUasdPensums();',
  ];
  UI.extractorSnippet = EXTRACTOR_LINES.join('\n') + '\n\n' + SNIPPET_TAIL.join('\n') + '\n';

  // ---- storage of imported programs ----
  let builtinList = Array.isArray(root.PENSUM_DATA) ? root.PENSUM_DATA.slice() : [];
  let store = null; // test hook; default: localStorage
  const ls = () => { if (store) return store; try { return root.localStorage || null; } catch (_) { return null; } };

  function configure(opts) {
    if (opts && opts.builtins) builtinList = opts.builtins.slice();
    if (opts && 'storage' in opts) store = opts.storage;
  }
  const builtins = () => builtinList;
  const isBuiltinId = (id) => builtinList.some((p) => p.id === id);

  function readRaw() {
    try { const s = ls(); return { ok: true, text: s ? s.getItem(KEY) : null }; } catch (_) { return { ok: false, text: null }; }
  }
  /**
   * Imported programs, each re-validated on its own through the shared normalizer, so one entry that
   * no longer validates is reported (problems) without taking the others down. Never throws.
   * `invalid` counts the saved entries that were left out; saveImported keeps a raw copy of the stored
   * text before overwriting it whenever that count is not zero.
   */
  function loadImported() {
    const C = root.PensumCore;
    const problems = [];
    const raw = readRaw();
    if (!raw.ok) return { programs: [], problems: ['Browser storage is unavailable: imported programs cannot be read.'], invalid: 0 };
    if (raw.text == null) return { programs: [], problems, invalid: 0 };
    const d = C.detectInput(raw.text);
    if (!d.ok) return { programs: [], problems: ['Saved imported programs were invalid and ignored: ' + d.error], invalid: 1 };
    const programs = [];
    let invalid = 0;
    for (const saved of d.programs) {
      const r = C.parseProgramsInput(JSON.stringify(saved));
      if (!r.ok) { invalid++; problems.push('A saved imported program was invalid and ignored: ' + r.errors.slice(0, 3).join('; ')); continue; }
      const p = r.programs[0];
      if (programs.some((x) => x.id === p.id)) { invalid++; problems.push('Saved imported program "' + p.id + '" appears twice; the later copy was ignored.'); continue; }
      // Keep the saved source metadata (extractedAt etc.) rather than restamping; matched per program, not by position.
      programs.push(saved.source ? { ...p, source: { ...p.source, ...saved.source, kind: 'imported' } } : p);
    }
    return { programs, problems, invalid };
  }
  /** Persist the imported list. Keeps a raw copy (<KEY>.invalid-<ts>) of stored entries that would be lost. */
  function saveImported(list) {
    try {
      const s = ls();
      if (!s) return false;
      const raw = readRaw();
      if (raw.ok && raw.text != null && loadImported().invalid) s.setItem(KEY + '.invalid-' + Date.now(), raw.text);
      if (!list.length) s.removeItem(KEY); else s.setItem(KEY, JSON.stringify(list));
      return true;
    } catch (_) { return false; }
  }

  /** Built-ins with imported programs overriding by id, then the extra imported ones. */
  function merged(imported) {
    const imp = imported || loadImported().programs;
    const byId = new Map(imp.map((p) => [p.id, p]));
    const out = builtinList.map((p) => byId.get(p.id) || p);
    for (const p of imp) if (!isBuiltinId(p.id)) out.push(p);
    return out;
  }

  /**
   * Apply an import. decisions: { [incomingId]: 'replace' | 'keep-both' | 'skip' } for ids that
   * already exist (anything else is added). `extraTaken`: more ids to avoid for keep-both
   * (e.g. ids that still have saved progress). Pure.
   */
  function applyImport(imported, incoming, decisions, extraTaken) {
    const C = root.PensumCore;
    let list = imported.slice();
    const taken = new Set([...merged(list).map((p) => p.id), ...(extraTaken || [])]);
    const applied = [];
    for (const p of incoming) {
      const exists = taken.has(p.id) && merged(list).some((x) => x.id === p.id);
      const mode = exists ? (decisions && decisions[p.id]) || 'keep-both' : 'add';
      if (mode === 'skip') continue;
      if (mode === 'replace') {
        list = list.filter((x) => x.id !== p.id).concat(C.withSource(p, 'imported'));
        applied.push({ from: p.id, id: p.id, mode });
      } else if (mode === 'keep-both') {
        const id = C.uniqueId(p.id, taken);
        taken.add(id);
        list.push(C.withSource({ ...p, id }, 'imported'));
        applied.push({ from: p.id, id, mode });
      } else {
        taken.add(p.id);
        list.push(C.withSource(p, 'imported'));
        applied.push({ from: p.id, id: p.id, mode });
      }
    }
    return { imported: list, applied };
  }
  const removeImported = (imported, id) => imported.filter((p) => p.id !== id);
  const fileName = (p) => p.id + (p.plan != null && p.plan !== '' ? '-plan' + p.plan : '') + '.json';

  UI.programs = { KEY, configure, builtins, isBuiltinId, loadImported, saveImported, merged, applyImport, removeImported, fileName };

  // Boot: let the shell start with the imported programs (it reads PENSUM_DATA once).
  if (Array.isArray(root.PENSUM_DATA) && root.PensumCore && root.PensumCore.parseProgramsInput) {
    const boot = loadImported();
    if (boot.programs.length) root.PENSUM_DATA = merged(boot.programs);
    root.PENSUM_PROGRAM_PROBLEMS = boot.problems;
  }

  // ---- everything below needs the DOM ----
  if (typeof h !== 'function') return;

  async function copyText(text, fallbackEl) {
    try {
      if (root.navigator && navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(text); return true; }
    } catch (_) { /* fall through */ }
    try {
      const el = fallbackEl || h('textarea', { style: 'position:fixed;left:-9999px' }, text);
      if (!el.isConnected) { el.value = text; document.body.appendChild(el); }
      el.focus(); el.select();
      const ok = document.execCommand && document.execCommand('copy');
      if (!fallbackEl) el.remove();
      return !!ok;
    } catch (_) { return false; }
  }
  UI.copyText = copyText;

  UI.programPicker = function programPicker(ctx) {
    const cur = ctx.state.store.current;
    const C = ctx.C;
    const p = ctx.core.byId.get(cur);
    return h('span', { class: 'row', style: 'gap:.5rem' },
      h('select', { 'aria-label': 'Program', onchange: (e) => ctx.update((s) => { s.store.current = e.target.value; s.message = null; }) },
        ctx.core.programs.map((x) => h('option', { value: x.id, selected: x.id === cur }, x.name + ' (' + x.id + ')'))),
      p ? h('span', { class: 'muted', 'data-program-source': '' }, C.describeSource(p)) : null);
  };

  const box = 'border:1px solid var(--border);border-radius:8px;padding:.5rem .75rem;margin:.5rem 0';
  function openDialog(...children) {
    const dlg = h('dialog', {}, ...children);
    dlg.addEventListener('close', () => dlg.remove());
    document.body.appendChild(dlg);
    UI.a11y.showModal(dlg);
    return dlg;
  }
  const codeList = (codes) => (codes.length > 12 ? codes.slice(0, 12).join(', ') + ', ... (+' + (codes.length - 12) + ')' : codes.join(', '));
  const KIND_LABEL = { required: 'required', 'elective-slot': 'elective slots', thesis: 'thesis', elective: 'electives' };

  function programCard(p, C) {
    const s = C.previewSummary(p);
    return h('div', {},
      h('strong', {}, p.name), ' ', h('span', { class: 'muted' }, '(' + p.id + ') ' + C.describeSource(p)),
      h('div', { class: 'muted' }, s.courses + ' courses (' + Object.entries(s.byKind).map(([k, n]) => n + ' ' + (KIND_LABEL[k] || k)).join(', ') + ')'
        + ' · ' + s.semesters + ' semesters' + (s.thesis ? ' + thesis' : '')
        + ' · credits: ' + s.credits.required + ' required, ' + s.credits['elective-slot'] + ' elective slots, ' + s.credits.thesis + ' thesis, ' + s.credits.elective + ' electives'),
      s.warnings.length ? h('details', {}, h('summary', { class: 'muted' }, s.warnings.length + ' warning' + (s.warnings.length === 1 ? '' : 's')), h('ul', {}, s.warnings.slice(0, 30).map((w) => h('li', {}, w)))) : null);
  }

  // ---- Import pensum ----
  function importDialog(ctx) {
    const P = UI.programs, C = ctx.C;
    const decisions = {};
    let parsed = null;
    const ta = h('textarea', { 'aria-label': 'Pensum JSON', placeholder: 'Paste the extracted JSON (raw extract or a normalized program) here' });
    const preview = h('div', { 'aria-live': 'polite' });
    const confirmBtn = h('button', { class: 'btn primary', disabled: true, onclick: () => confirm() }, 'Import');
    const snippetBox = h('textarea', { readonly: true, rows: 5, 'aria-label': 'Extractor snippet', style: 'min-height:5rem' });
    snippetBox.value = UI.extractorSnippet;
    const copyNote = h('span', { class: 'muted', role: 'status', 'aria-live': 'polite' });
    const drop = h('div', { style: 'border:2px dashed var(--border);border-radius:8px;padding:.75rem;text-align:center', class: 'muted' }, 'Drop a .json file here, or ',
      h('input', { type: 'file', accept: '.json,application/json,text/plain', 'aria-label': 'Pensum file', onchange: (e) => { if (e.target.files[0]) load(e.target.files[0]); } }));
    drop.addEventListener('dragover', (e) => { e.preventDefault(); });
    drop.addEventListener('drop', (e) => { e.preventDefault(); const f = e.dataTransfer && e.dataTransfer.files[0]; if (f) load(f); });

    async function load(file) {
      try { ta.value = await UI.readFile(file); run(); }
      catch (e) { parsed = null; confirmBtn.disabled = true; preview.replaceChildren(UI.msgBox({ kind: 'bad', text: 'Could not read the file: ' + (e && e.message ? e.message : e) })); }
    }

    function conflictBlock(p, existing) {
      const d = C.diffPrograms(existing, p);
      const orphans = C.orphanedCodes(ctx.state.store.docs[p.id], p);
      const name = 'conflict-' + p.id;
      const radio = (value, label) => h('label', { style: 'margin-right:1rem' }, h('input', { type: 'radio', name, value, checked: decisions[p.id] === value, onchange: () => { decisions[p.id] = value; } }), ' ' + label);
      return h('div', { class: 'msg' },
        'Program id "' + p.id + '" already exists' + (P.isBuiltinId(p.id) && !isImportedId(p.id) ? ' (built-in; importing overrides it and you can restore it later)' : '') + '. ',
        h('strong', {}, '+' + d.added.length + ' added  −' + d.removed.length + ' removed  ~' + d.changed.length + ' changed'), ' courses.',
        d.added.length || d.removed.length || d.changed.length ? h('details', {}, h('summary', {}, 'Course codes'), h('ul', {},
          d.added.length ? h('li', {}, 'Added: ' + codeList(d.added)) : null,
          d.removed.length ? h('li', {}, 'Removed: ' + codeList(d.removed)) : null,
          d.changed.length ? h('li', {}, 'Changed: ' + codeList(d.changed)) : null)) : null,
        h('div', {}, 'Saved progress for this id is kept.' + (orphans.length ? ' Orphaned (no longer in the program): ' + codeList(orphans) + '.' : '')),
        h('div', { role: 'radiogroup', 'aria-label': 'Conflict resolution for ' + p.id, style: 'margin-top:.3rem' },
          radio('replace', 'Replace'), radio('keep-both', 'Keep both (as ' + C.uniqueId(p.id, new Set([...ctx.core.programs.map((x) => x.id), ...Object.keys(ctx.state.store.docs)])) + ')'), radio('skip', 'Cancel (skip)')));
    }
    const isImportedId = (id) => P.loadImported().programs.some((p) => p.id === id);

    function run() {
      parsed = null; confirmBtn.disabled = true;
      if (!ta.value.trim()) { preview.replaceChildren(); return; }
      const r = C.parseProgramsInput(ta.value);
      if (!r.ok) { preview.replaceChildren(UI.msgBox({ kind: 'bad', text: 'Cannot import this input.', list: r.errors })); return; }
      parsed = r;
      for (const p of r.programs) if (!decisions[p.id]) decisions[p.id] = 'keep-both';
      preview.replaceChildren(
        h('p', { class: 'muted' }, 'Detected: ' + r.format + (r.encoding === 'double' ? ' (double-encoded)' : '') + ', ' + r.programs.length + ' program' + (r.programs.length === 1 ? '' : 's') + '.'),
        ...r.programs.map((p) => {
          const existing = ctx.core.byId.get(p.id);
          return h('div', { style: box }, programCard(p, C), existing ? conflictBlock(p, existing) : null);
        }));
      confirmBtn.disabled = false;
    }
    ta.addEventListener('input', run);

    function confirm() {
      if (!parsed) return;
      const taken = Object.keys(ctx.state.store.docs);
      const cur = P.loadImported();
      const r = P.applyImport(cur.programs, parsed.programs, decisions, taken);
      if (!r.applied.length) { dlg.close(); return; }
      if (!P.saveImported(r.imported)) { preview.replaceChildren(UI.msgBox({ kind: 'bad', text: 'Could not save to browser storage (full or disabled); nothing was imported.' })); return; }
      ctx.setPrograms(P.merged(r.imported));
      ctx.update((s) => {
        const first = r.applied[0].id;
        if (ctx.core.byId.has(first)) s.store.current = first;
        s.message = { kind: cur.invalid ? '' : 'ok', text: 'Imported ' + r.applied.map((a) => a.id + (a.mode === 'replace' ? ' (replaced)' : a.from !== a.id ? ' (kept both, from ' + a.from + ')' : '')).join(', ') + '.', list: cur.problems };
      });
      dlg.close();
    }

    const step = (...c) => h('li', {}, ...c);
    const dlg = openDialog(
      h('h3', {}, 'Import pensum'),
      h('details', {}, h('summary', {}, 'Extract a pensum from UASD (3 steps)'),
        h('p', { class: 'muted' }, 'UASD publishes pensums only on its own site, so the extraction runs there, in your browser: this page cannot read it for you.'),
        h('ol', {},
          step('Open ', h('a', { href: 'https://app.uasd.edu.do/planesgrado/', target: '_blank', rel: 'noopener noreferrer' }, 'app.uasd.edu.do/planesgrado'), ' in a new tab and sign in if asked. You must be on that site (any page of app.uasd.edu.do) when you run the snippet: it does nothing useful anywhere else.'),
          step('In that tab open DevTools (F12, or Ctrl/Cmd+Shift+J) and go to the Console. Come back here, click "Copy snippet", paste it into that console and press Enter. If the browser blocks pasting, type "allow pasting" first.'),
          step('The snippet lists the programs it finds on the page and asks which codes to extract (for example P-LEMI, P-PSIC). Wait for "copied to the clipboard" in the console, then paste the result in the box below.')),
        h('p', { class: 'muted' }, 'To only list the programs available on the page, run listUasdPrograms() in that console (after pasting the snippet): it returns each program code, plan and label.'),
        snippetBox,
        h('div', { class: 'row', style: 'margin:.3rem 0' },
          h('button', { class: 'btn', onclick: async () => { copyNote.textContent = (await copyText(UI.extractorSnippet, snippetBox)) ? 'Snippet copied.' : 'Select-all done: press Ctrl/Cmd+C to copy.'; } }, 'Copy snippet'), copyNote)),
      h('p', { class: 'muted' }, 'Accepts a raw extract (plain or double-encoded JSON, one program or an array) or a normalized program JSON exported from this app.'),
      drop, ta, preview,
      h('div', { class: 'row', style: 'margin-top:.75rem' }, confirmBtn, h('button', { class: 'btn', onclick: () => dlg.close() }, 'Cancel')));
    return dlg;
  }

  // ---- Manage programs ----
  function manageDialog(ctx) {
    const P = UI.programs, C = ctx.C;
    const body = h('div');
    function list() {
      const imported = P.loadImported().programs;
      const importedIds = new Set(imported.map((p) => p.id));
      body.replaceChildren(...ctx.core.programs.map((p) => {
        const isImp = importedIds.has(p.id);
        const overrides = isImp && P.isBuiltinId(p.id);
        return h('div', { style: box, 'data-program': p.id },
          h('strong', {}, p.name), ' ', h('span', { class: 'muted' }, '(' + p.id + ') ' + C.describeSource(p)),
          h('div', { class: 'row', style: 'margin-top:.3rem' },
            h('button', { class: 'btn', onclick: () => UI.download(P.fileName(p), p) }, 'Export JSON'),
            overrides ? h('button', { class: 'btn', onclick: () => confirmRemove(p, true) }, 'Restore built-in') : null,
            isImp && !overrides ? h('button', { class: 'btn danger', onclick: () => confirmRemove(p, false) }, 'Remove') : null,
            !isImp ? h('span', { class: 'muted' }, 'Built-in (cannot be removed)') : null));
      }));
    }
    function confirmRemove(p, restore) {
      const del = h('input', { type: 'checkbox' });
      const doIt = () => {
        const cur = P.loadImported();
        const next = P.removeImported(cur.programs, p.id);
        if (!P.saveImported(next)) { body.replaceChildren(UI.msgBox({ kind: 'bad', text: 'Could not save to browser storage; nothing was changed.' })); return; }
        ctx.setPrograms(P.merged(next));
        if (del.checked && !restore) ctx.update((s) => { delete s.store.docs[p.id]; });
        ctx.update((s) => { s.message = { kind: cur.invalid ? '' : 'ok', text: (restore ? 'Restored the built-in ' + p.id + '.' : 'Removed ' + p.id + '.'), list: cur.problems }; });
        list();
      };
      body.replaceChildren(h('div', { class: 'msg' },
        restore ? 'Restore the built-in version of "' + p.id + '"? The imported version is discarded; your progress is kept.'
          : 'Remove the imported program "' + p.id + '"? Its saved progress is kept unless you tick the box.',
        restore ? null : h('div', {}, h('label', {}, del, ' Also delete my saved progress for this program')),
        h('div', { class: 'row', style: 'margin-top:.4rem' },
          h('button', { class: 'btn danger', onclick: doIt }, restore ? 'Restore built-in' : 'Remove'),
          h('button', { class: 'btn', onclick: list }, 'Cancel'))));
    }
    list();
    const dlg = openDialog(h('h3', {}, 'Manage programs'), body, h('div', { class: 'row', style: 'margin-top:.75rem' }, h('button', { class: 'btn', onclick: () => dlg.close() }, 'Close')));
    return dlg;
  }

  UI.registerDataAction({ id: 'import-pensum', label: 'Import pensum', order: 5, run: importDialog });
  UI.registerDataAction({ id: 'manage-programs', label: 'Manage programs', order: 6, run: manageDialog });
  UI.programs.importDialog = importDialog;
  UI.programs.manageDialog = manageDialog;
})(globalThis);
