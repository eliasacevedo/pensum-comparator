/*
 * UASD pensum browser extractor.
 *
 * Run inside a REAL browser (DevTools console or Playwright `page.evaluate`) on any page
 * of https://app.uasd.edu.do/ (same origin, so the popups pass Cloudflare with your
 * session). The pensum table is JS-rendered, so each program is opened in a window and
 * parsed once more than 10 <tr> exist.
 *
 * Usage (DevTools console):
 *   1. Paste this whole file, then:
 *   2. const raw = await extractUasdPensums(['P-LEMI', 'P-PSIC']);   // plan defaults to '000012'
 *      copy(JSON.stringify(raw));          // or: copy(JSON.stringify(JSON.stringify(raw)))
 *   3. Save the clipboard to a .json file and run: node scripts/normalize.mjs file.json
 *
 * To discover codes, open the planesgrado page and run:  listUasdPrograms()
 *
 * Output (array): { id, number, university, name, school, plan, sourceUrl, extractedAt,
 *   courses: [{ code, displayCode, name, ht, hp, credits, semester, prereqRaw, equivalents, kind }] }
 *   semester: 1..10 | 'thesis'.  kind: required | elective-slot | thesis | elective.
 *   Codes with a 'Z' in the numeric part are elective slots (credit buckets).
 */
(function (root) {
  'use strict';

  const BASE = 'https://app.uasd.edu.do/PensumGrado/';
  const ORDINALS = ['primer', 'segundo', 'tercer', 'cuarto', 'quinto', 'sexto', 'séptimo', 'septimo', 'octavo', 'noveno', 'décimo', 'decimo'];
  const ORDINAL_NUM = { primer: 1, segundo: 2, tercer: 3, cuarto: 4, quinto: 5, sexto: 6, 'séptimo': 7, septimo: 7, octavo: 8, noveno: 9, 'décimo': 10, decimo: 10 };
  const CLAVE_RE = /^[A-Z]{3}-[A-Z0-9]{4}$/;
  const PROGRAM_NAME_RE = /^(Licenciatura|Ingenier|Doctor|T[eé]cnic|Arquitect|Profesorado)/i;

  const clean = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  const text = (el) => clean(el && el.textContent);
  const num = (s) => { const n = Number(String(s).replace(',', '.')); return Number.isFinite(n) ? n : 0; };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  /** 'Primer Semestre' -> 1, 'Tesis de Grado' -> 'thesis', else null. */
  function semesterFromHeader(label) {
    const l = label.toLowerCase();
    if (/tesis/.test(l)) return 'thesis';
    const m = /^(\S+)\s+semestre/.exec(l);
    return m && ORDINAL_NUM[m[1]] ? ORDINAL_NUM[m[1]] : null;
  }

  function splitList(s) {
    return String(s || '').split(/[,\s/]+/).map((x) => x.replace(/-/g, '').trim()).filter(Boolean);
  }

  /**
   * Pure row parser. `cells` are the cell TEXTS of one table row (strings), so it can be
   * tested without a DOM. Returns a course, or null when the row is not a course row.
   */
  function parseCourseRow(cells, semester, tableKind) {
    if (!cells || cells.length < 7) return null;
    const clave = String(cells[0] == null ? '' : cells[0]).replace(/\s+/g, ' ').trim();
    if (!CLAVE_RE.test(clave)) return null;
    const code = clave.replace('-', '');
    const isSlot = /Z/.test(code.slice(3));
    let kind = tableKind === 'elective' ? 'elective' : semester === 'thesis' ? 'thesis' : 'required';
    if (isSlot) kind = 'elective-slot';
    return {
      code, displayCode: clave, name: clean(cells[1]), ht: num(clean(cells[2])), hp: num(clean(cells[3])), credits: num(clean(cells[4])),
      semester: semester, // electives are re-assigned in parseTables
      prereqRaw: clean(cells[5]), equivalents: splitList(clean(cells[6])), kind,
    };
  }

  /**
   * Pure table parser. `tables` = array of tables, each an array of rows, each an array of
   * cell texts. Table 0 is the pensum, table 1 "Asignaturas Optativas"; later tables are
   * ignored. A single-cell row is a semester header; rows with no cells are skipped.
   * Optional-table courses are placed in the semester of the program's elective slots.
   */
  function parseTables(tables) {
    const courses = [];
    let semester = null;
    tables.forEach((rows, ti) => {
      if (ti > 1) return;
      const tableKind = ti === 0 ? 'pensum' : 'elective';
      for (const cells of rows) {
        if (!cells || cells.length === 0) continue;
        if (cells.length === 1) {
          const s = semesterFromHeader(clean(cells[0]));
          if (s !== null) semester = s;
          continue;
        }
        const c = parseCourseRow(cells, semester, tableKind);
        if (c) courses.push(c);
      }
      if (ti === 0) semester = null;
    });
    const slot = courses.find((c) => c.kind === 'elective-slot' && typeof c.semester === 'number');
    const nums = courses.filter((c) => typeof c.semester === 'number').map((c) => c.semester);
    const electiveSemester = slot ? slot.semester : nums.length ? Math.max(...nums) : 1;
    for (const c of courses) if (c.kind === 'elective') c.semester = electiveSemester;
    return courses;
  }

  /**
   * Pure metadata picker from leaf texts / headings. The program number is the first 4-6 digit
   * leaf that is not the plan value (the plan, e.g. '000012', has the same shape).
   */
  function pickMeta(leaves, headings, plan) {
    const name = headings.find((h) => PROGRAM_NAME_RE.test(h)) || leaves.find((l) => PROGRAM_NAME_RE.test(l)) || null;
    const school = leaves.find((l) => /^Escuela/i.test(l)) || null;
    const number = leaves.find((l) => /^\d{4,6}$/.test(l) && l !== String(plan)) || null;
    return { name, school, number };
  }

  /** Parse a pensum document (already rendered). DOM in, pure parsing out. */
  function parsePensumDocument(doc, meta) {
    const tables = [...doc.querySelectorAll('table')].map((table) =>
      [...table.querySelectorAll('tr')].map((tr) => [...tr.querySelectorAll('td,th')].map(text)));
    const courses = parseTables(tables);
    // Leaf texts (elements without element children) for name/school/number.
    const leaves = [...doc.querySelectorAll('body *')].filter((e) => !e.children.length).map(text).filter(Boolean);
    const headings = [...doc.querySelectorAll('h1,h2,h3,h4,h5,h6')].map(text);
    const { name, school, number } = pickMeta(leaves, headings, meta.plan);
    return {
      id: meta.code, number, university: 'UASD', name, school, plan: meta.plan, sourceUrl: meta.url,
      extractedAt: new Date().toISOString().slice(0, 10), courses,
    };
  }

  function pensumUrl(code, plan) {
    return BASE + '?periodoV=999999&programa=' + encodeURIComponent(code) + '&plan=' + encodeURIComponent(plan) + '&nivel=GR';
  }

  async function extractOne(code, plan, timeoutMs) {
    const url = pensumUrl(code, plan);
    const w = root.open(url, '_blank', 'width=1000,height=800');
    if (!w) throw new Error('Ventana emergente bloqueada: permite las ventanas emergentes de app.uasd.edu.do');
    try {
      const start = Date.now();
      while (Date.now() - start < timeoutMs) {
        await sleep(500);
        try { if (w.document && w.document.querySelectorAll('tr').length > 10) break; } catch (_) { /* cross-origin while loading */ }
      }
      let ready = false;
      try { ready = w.document.querySelectorAll('tr').length > 10; } catch (_) { /* still cross-origin, or the window was closed */ }
      if (!ready) throw new Error('Se agotó el tiempo de espera de la tabla de ' + code);
      return parsePensumDocument(w.document, { code, plan, url });
    } finally {
      w.close();
    }
  }

  /**
   * @param codes   program codes, e.g. ['P-LEMI', 'P-PSIC']
   * @param options { plan = '000012', timeoutMs = 30000 }
   * @returns raw-extract array (feed it to `node scripts/normalize.mjs`)
   */
  async function extractUasdPensums(codes, options) {
    const plan = (options && options.plan) || '000012';
    const timeoutMs = (options && options.timeoutMs) || 30000;
    const out = [];
    for (const code of codes) out.push(await extractOne(code, plan, timeoutMs));
    return out;
  }

  /**
   * List programs from the planesgrado tree on the CURRENT page:
   * anchors whose href contains "PensumGrado/?" -> [{ code, plan, label }].
   */
  function listUasdPrograms(doc) {
    const d = doc || root.document;
    const seen = new Set();
    const out = [];
    for (const a of d.querySelectorAll('a[href*="PensumGrado/?"]')) {
      const q = new URL(a.getAttribute('href'), root.location ? root.location.href : BASE).searchParams;
      const code = q.get('programa');
      const plan = q.get('plan');
      if (!code || seen.has(code + '|' + plan)) continue;
      seen.add(code + '|' + plan);
      out.push({ code, plan, label: text(a) });
    }
    return out;
  }

  root.extractUasdPensums = extractUasdPensums;
  root.listUasdPrograms = listUasdPrograms;
  root.parseUasdPensumDocument = parsePensumDocument;
  if (typeof module !== 'undefined' && module.exports) module.exports = { extractUasdPensums, listUasdPrograms, parsePensumDocument, parseTables, parseCourseRow, pickMeta, semesterFromHeader };
})(typeof globalThis !== 'undefined' ? globalThis : window);
