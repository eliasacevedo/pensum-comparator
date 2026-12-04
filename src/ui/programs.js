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
    "    if (!w) throw new Error('Ventana emergente bloqueada: permite las ventanas emergentes de app.uasd.edu.do');",
    "    try {",
    "      const start = Date.now();",
    "      while (Date.now() - start < timeoutMs) {",
    "        await sleep(500);",
    "        try { if (w.document && w.document.querySelectorAll('tr').length > 10) break; } catch (_) { /* cross-origin while loading */ }",
    "      }",
    "      let ready = false;",
    "      try { ready = w.document.querySelectorAll('tr').length > 10; } catch (_) { /* still cross-origin, or the window was closed */ }",
    "      if (!ready) throw new Error('Se agotó el tiempo de espera de la tabla de ' + code);",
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
    "    const ans = prompt('Códigos de carrera que se van a extraer (separados por comas)', found.join(', '));",
    '    if (ans == null) return null;',
    "    codes = ans.split(',').map((s) => s.trim()).filter(Boolean);",
    '  }',
    "  if (!codes.length) { console.warn('No se indicó ningún código de carrera.'); return null; }",
    '  const raw = await extractUasdPensums(codes);',
    '  const json = JSON.stringify(raw);',
    "  if (typeof copy === 'function') copy(json);",
    '  else { try { await navigator.clipboard.writeText(json); } catch (e) { console.log(json); } }',
    "  console.log('Comparador de pensums: se copió al portapapeles ' + raw.length + (raw.length === 1 ? ' carrera' : ' carreras') + '. Pégalas en el diálogo de importación.');",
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
    if (!raw.ok) return { programs: [], problems: ['El almacenamiento del navegador no está disponible: no se pueden leer las carreras importadas.'], invalid: 0 };
    if (raw.text == null) return { programs: [], problems, invalid: 0 };
    const d = C.detectInput(raw.text);
    if (!d.ok) return { programs: [], problems: ['Las carreras importadas guardadas no eran válidas y se ignoraron: ' + d.error], invalid: 1 };
    const programs = [];
    let invalid = 0;
    for (const saved of d.programs) {
      const r = C.parseProgramsInput(JSON.stringify(saved));
      if (!r.ok) { invalid++; problems.push('Una carrera importada guardada no era válida y se ignoró: ' + r.errors.slice(0, 3).join('; ')); continue; }
      const p = r.programs[0];
      if (programs.some((x) => x.id === p.id)) { invalid++; problems.push('La carrera importada guardada "' + p.id + '" aparece dos veces; se ignoró la segunda copia.'); continue; }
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
      h('select', { 'aria-label': 'Carrera', onchange: (e) => ctx.update((s) => { s.store.current = e.target.value; s.message = null; }) },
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
  const KIND_LABEL = { required: 'obligatorias', 'elective-slot': 'cupos de electivas', thesis: 'tesis', elective: 'electivas' };

  function programCard(p, C) {
    const s = C.previewSummary(p);
    return h('div', {},
      h('strong', {}, p.name), ' ', h('span', { class: 'muted' }, '(' + p.id + ') ' + C.describeSource(p)),
      h('div', { class: 'muted' }, UI.plural(s.courses, 'materia') + ' (' + Object.entries(s.byKind).map(([k, n]) => n + ' ' + (KIND_LABEL[k] || k)).join(', ') + ')'
        + ' · ' + UI.plural(s.semesters, 'semestre') + (s.thesis ? ' + tesis' : '')
        + ' · créditos: ' + s.credits.required + ' obligatorios, ' + s.credits['elective-slot'] + ' en cupos de electivas, ' + s.credits.thesis + ' de tesis, ' + s.credits.elective + ' en electivas'),
      s.warnings.length ? h('details', {}, h('summary', { class: 'muted' }, UI.plural(s.warnings.length, 'aviso')), h('ul', {}, s.warnings.slice(0, 30).map((w) => h('li', {}, w)))) : null);
  }

  // ---- Import pensum ----
  function importDialog(ctx) {
    const P = UI.programs, C = ctx.C;
    const decisions = {};
    let parsed = null;
    const ta = h('textarea', { 'aria-label': 'JSON del pensum', placeholder: 'Pega aquí el JSON extraído (extracción sin procesar o una carrera normalizada)' });
    const preview = h('div', { 'aria-live': 'polite' });
    const confirmBtn = h('button', { class: 'btn primary', disabled: true, onclick: () => confirm() }, 'Importar');
    const snippetBox = h('textarea', { readonly: true, rows: 5, 'aria-label': 'Fragmento extractor', style: 'min-height:5rem' });
    snippetBox.value = UI.extractorSnippet;
    const copyNote = h('span', { class: 'muted', role: 'status', 'aria-live': 'polite' });
    const drop = h('div', { style: 'border:2px dashed var(--border);border-radius:8px;padding:.75rem;text-align:center', class: 'muted' }, 'Suelta un archivo .json aquí, o ',
      h('input', { type: 'file', accept: '.json,application/json,text/plain', 'aria-label': 'Archivo del pensum', onchange: (e) => { if (e.target.files[0]) load(e.target.files[0]); } }));
    drop.addEventListener('dragover', (e) => { e.preventDefault(); });
    drop.addEventListener('drop', (e) => { e.preventDefault(); const f = e.dataTransfer && e.dataTransfer.files[0]; if (f) load(f); });

    async function load(file) {
      try { ta.value = await UI.readFile(file); run(); }
      catch (e) { parsed = null; confirmBtn.disabled = true; preview.replaceChildren(UI.msgBox({ kind: 'bad', text: 'No se pudo leer el archivo: ' + (e && e.message ? e.message : e) })); }
    }

    function conflictBlock(p, existing) {
      const d = C.diffPrograms(existing, p);
      const orphans = C.orphanedCodes(ctx.state.store.docs[p.id], p);
      const name = 'conflict-' + p.id;
      const radio = (value, label) => h('label', { style: 'margin-right:1rem' }, h('input', { type: 'radio', name, value, checked: decisions[p.id] === value, onchange: () => { decisions[p.id] = value; } }), ' ' + label);
      return h('div', { class: 'msg' },
        'El id de carrera "' + p.id + '" ya existe' + (P.isBuiltinId(p.id) && !isImportedId(p.id) ? ' (incluida; al importar se reemplaza y puedes restaurarla después)' : '') + '. ',
        h('strong', {}, 'Cambios en las materias: +' + d.added.length + ' agregadas  −' + d.removed.length + ' eliminadas  ~' + d.changed.length + ' modificadas'), '.',
        d.added.length || d.removed.length || d.changed.length ? h('details', {}, h('summary', {}, 'Códigos de materias'), h('ul', {},
          d.added.length ? h('li', {}, 'Agregadas: ' + codeList(d.added)) : null,
          d.removed.length ? h('li', {}, 'Eliminadas: ' + codeList(d.removed)) : null,
          d.changed.length ? h('li', {}, 'Modificadas: ' + codeList(d.changed)) : null)) : null,
        h('div', {}, 'Se conserva el progreso guardado de este id.' + (orphans.length ? ' Huérfanas (ya no están en la carrera): ' + codeList(orphans) + '.' : '')),
        h('div', { role: 'radiogroup', 'aria-label': 'Resolución del conflicto de ' + p.id, style: 'margin-top:.3rem' },
          radio('replace', 'Reemplazar'), radio('keep-both', 'Conservar ambas (como ' + C.uniqueId(p.id, new Set([...ctx.core.programs.map((x) => x.id), ...Object.keys(ctx.state.store.docs)])) + ')'), radio('skip', 'Cancelar (omitir)')));
    }
    const isImportedId = (id) => P.loadImported().programs.some((p) => p.id === id);

    function run() {
      parsed = null; confirmBtn.disabled = true;
      if (!ta.value.trim()) { preview.replaceChildren(); return; }
      const r = C.parseProgramsInput(ta.value);
      if (!r.ok) { preview.replaceChildren(UI.msgBox({ kind: 'bad', text: 'No se puede importar esta entrada.', list: r.errors })); return; }
      parsed = r;
      for (const p of r.programs) if (!decisions[p.id]) decisions[p.id] = 'keep-both';
      preview.replaceChildren(
        h('p', { class: 'muted' }, 'Detectado: ' + (r.format === 'normalized' ? 'carrera normalizada' : 'extracción sin procesar') + (r.encoding === 'double' ? ' (doble codificación)' : '') + ', ' + UI.plural(r.programs.length, 'carrera') + '.'),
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
      if (!P.saveImported(r.imported)) { preview.replaceChildren(UI.msgBox({ kind: 'bad', text: 'No se pudo guardar en el almacenamiento del navegador (lleno o desactivado); no se importó nada.' })); return; }
      ctx.setPrograms(P.merged(r.imported));
      ctx.update((s) => {
        const first = r.applied[0].id;
        if (ctx.core.byId.has(first)) s.store.current = first;
        s.message = { kind: cur.invalid ? '' : 'ok', text: (r.applied.length === 1 ? 'Se importó ' : 'Se importaron ') + r.applied.map((a) => a.id + (a.mode === 'replace' ? ' (reemplazada)' : a.from !== a.id ? ' (se conservaron ambas, desde ' + a.from + ')' : '')).join(', ') + '.', list: cur.problems };
      });
      dlg.close();
    }

    const step = (...c) => h('li', {}, ...c);
    const dlg = openDialog(
      h('h3', {}, 'Importar pensum'),
      h('details', {}, h('summary', {}, 'Extraer un pensum de la UASD (3 pasos)'),
        h('p', { class: 'muted' }, 'La UASD publica los pensums solo en su propio sitio, así que la extracción se hace allí, en tu navegador: esta página no puede leerlos por ti.'),
        h('ol', {},
          step('Abre ', h('a', { href: 'https://app.uasd.edu.do/planesgrado/', target: '_blank', rel: 'noopener noreferrer' }, 'app.uasd.edu.do/planesgrado'), ' en una pestaña nueva e inicia sesión si te lo piden. Debes estar en ese sitio (cualquier página de app.uasd.edu.do) cuando ejecutes el fragmento: en cualquier otro lugar no hace nada útil.'),
          step('En esa pestaña abre las herramientas de desarrollo (F12, o Ctrl/Cmd+Shift+J) y ve a la Consola. Vuelve aquí, haz clic en "Copiar fragmento", pégalo en esa consola y presiona Enter. Si el navegador bloquea el pegado, escribe primero "allow pasting".'),
          step('El fragmento lista las carreras que encuentra en la página y te pregunta qué códigos extraer (por ejemplo, P-LEMI, P-PSIC). Espera a que la consola indique que se copió al portapapeles y luego pega el resultado en el cuadro de abajo.')),
        h('p', { class: 'muted' }, 'Para solo listar las carreras disponibles en la página, ejecuta listUasdPrograms() en esa consola (después de pegar el fragmento): devuelve el código, el plan y la etiqueta de cada carrera.'),
        snippetBox,
        h('div', { class: 'row', style: 'margin:.3rem 0' },
          h('button', { class: 'btn', onclick: async () => { copyNote.textContent = (await copyText(UI.extractorSnippet, snippetBox)) ? 'Fragmento copiado.' : 'Se seleccionó todo: presiona Ctrl/Cmd+C para copiar.'; } }, 'Copiar fragmento'), copyNote)),
      h('p', { class: 'muted' }, 'Acepta una extracción sin procesar (JSON simple o con doble codificación, una carrera o un arreglo) o un JSON de carrera normalizada exportado desde esta aplicación.'),
      drop, ta, preview,
      h('div', { class: 'row', style: 'margin-top:.75rem' }, confirmBtn, h('button', { class: 'btn', onclick: () => dlg.close() }, 'Cancelar')));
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
            h('button', { class: 'btn', onclick: () => UI.download(P.fileName(p), p) }, 'Exportar JSON'),
            overrides ? h('button', { class: 'btn', onclick: () => confirmRemove(p, true) }, 'Restaurar la incluida') : null,
            isImp && !overrides ? h('button', { class: 'btn danger', onclick: () => confirmRemove(p, false) }, 'Quitar') : null,
            !isImp ? h('span', { class: 'muted' }, 'Incluida (no se puede quitar)') : null));
      }));
    }
    function confirmRemove(p, restore) {
      const del = h('input', { type: 'checkbox' });
      const doIt = () => {
        const cur = P.loadImported();
        const next = P.removeImported(cur.programs, p.id);
        if (!P.saveImported(next)) { body.replaceChildren(UI.msgBox({ kind: 'bad', text: 'No se pudo guardar en el almacenamiento del navegador; no se modificó nada.' })); return; }
        ctx.setPrograms(P.merged(next));
        if (del.checked && !restore) ctx.update((s) => { delete s.store.docs[p.id]; });
        ctx.update((s) => { s.message = { kind: cur.invalid ? '' : 'ok', text: (restore ? 'Se restauró la carrera incluida ' + p.id + '.' : 'Se quitó ' + p.id + '.'), list: cur.problems }; });
        list();
      };
      body.replaceChildren(h('div', { class: 'msg' },
        restore ? '¿Restaurar la versión incluida de "' + p.id + '"? Se descarta la versión importada; tu progreso se conserva.'
          : '¿Quitar la carrera importada "' + p.id + '"? Su progreso guardado se conserva, salvo que marques la casilla.',
        restore ? null : h('div', {}, h('label', {}, del, ' Eliminar también mi progreso guardado de esta carrera')),
        h('div', { class: 'row', style: 'margin-top:.4rem' },
          h('button', { class: 'btn danger', onclick: doIt }, restore ? 'Restaurar la incluida' : 'Quitar'),
          h('button', { class: 'btn', onclick: list }, 'Cancelar'))));
    }
    list();
    const dlg = openDialog(h('h3', {}, 'Administrar carreras'), body, h('div', { class: 'row', style: 'margin-top:.75rem' }, h('button', { class: 'btn', onclick: () => dlg.close() }, 'Cerrar')));
    return dlg;
  }

  UI.registerDataAction({ id: 'import-pensum', label: 'Importar pensum', order: 5, run: importDialog });
  UI.registerDataAction({ id: 'manage-programs', label: 'Administrar carreras', order: 6, run: manageDialog });
  UI.programs.importDialog = importDialog;
  UI.programs.manageDialog = manageDialog;
})(globalThis);
