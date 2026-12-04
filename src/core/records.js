/*
 * Pensum Comparator core / records: grade-record parsing, matching and merging.
 *
 * Owner: T2u (grade-record importer). Pure functions on PensumCore, no DOM. Docs: docs/records.md.
 * Load order: after base.js.
 *
 * Exports (on PensumCore):
 *   recordParsers                        array of { id, label, detect(text) -> 0..1, parse(text, opts) -> { rows, columns, skipped } }
 *   registerRecordParser(parser)         add / replace (by id) a parser
 *   detectRecordParser(text)             -> { parser, confidence } (highest detect() wins)
 *   parseRecord(text, { parserId?, columns? }) -> { parser, confidence, rows, columns, skipped }
 *   normalizeRecordName(s), nameSimilarity(a, b)
 *   analyzeRecord(rows, ctx, programId, { passingGrade?, fuzzyThreshold? })
 *        -> { buckets: { matched, fuzzy, unmatched, failed }, counts, retakes, passingGrade }
 *   defaultRecordSelection(analysis)     -> { fuzzy: {id: candidateIndex}, includeUnmatched, needsMapping: {id: true} }
 *   buildRecordEntries(analysis, selection) -> { entries, counts }
 *   applyRecordEntries(doc, entries, policy) -> { doc, stats }   policy: 'keepExisting' | 'overwrite'
 *   summarizeRecordImport(counts, stats) -> string
 */
(function (root) {
  'use strict';
  const Core = root.PensumCore = root.PensumCore || {};
  const { normCode, parsePassingGrade, mergeProgress, DEFAULT_PASSING_GRADE } = Core;

  const FUZZY_THRESHOLD = 0.78;
  const CANDIDATE_FLOOR = 0.6;
  const AUTO_ACCEPT = 0.9;

  // ---------------------------------------------------------------------
  // Text helpers
  // ---------------------------------------------------------------------

  const CODE_RE = /(?<![A-Za-z0-9])([A-Z]{3})(?:-\s?|\s)?(\d{4})(?!\d)/g;
  const TERM_NUM_RE = /(?<!\d)((?:19|20)\d{2})\s*[-\/.]\s*([1-3])(?!\d)/;
  const ORD = { primer: 1, primero: 1, '1er': 1, first: 1, '1st': 1, segundo: 2, '2do': 2, second: 2, '2nd': 2, tercer: 3, tercero: 3, '3er': 3, third: 3, '3rd': 3 };
  const TERM_WORD_RE = /\b(primer[o]?|segundo|tercer[o]?|1er|2do|3er|first|second|third|1st|2nd|3rd)\s+(?:semestre|cuatrimestre|trimestre|periodo|per[ií]odo|semester|term)\s*(?:de\s+|of\s+)?((?:19|20)\d{2})\b/i;
  const TERM_WORD2_RE = /\b((?:19|20)\d{2})\s*[,\-]?\s*(?:semestre|periodo|per[ií]odo|semester|term|sem)\.?\s*([1-3])\b/i;
  const TERM_SUMMER_RE = /\b(?:verano|summer)\s+((?:19|20)\d{2})\b/i;
  const NUM_TOKEN_RE = /^\d{1,3}(?:[.,]\d{1,2})?$/;
  const LETTER_RE = /^[A-F][+-]?$/;

  /** Find the first course code in `s` that is not the digits of a "2024-1" term. -> { code, index, length } | null */
  function findCode(s) {
    CODE_RE.lastIndex = 0;
    let m;
    while ((m = CODE_RE.exec(s))) {
      const digits = m[2];
      const after = s.slice(m.index + m[0].length);
      if (/^(19|20)\d{2}$/.test(digits) && /^[-\/]\d/.test(after)) continue; // looks like a term
      return { code: m[1] + digits, index: m.index, length: m[0].length };
    }
    return null;
  }

  /** Find a term in `s` -> { term: 'YYYY-N', index, length } | null. */
  function findTerm(s) {
    let m = TERM_NUM_RE.exec(s);
    if (m) return { term: m[1] + '-' + m[2], index: m.index, length: m[0].length };
    m = TERM_WORD_RE.exec(s);
    if (m) return { term: m[2] + '-' + ORD[m[1].toLowerCase()], index: m.index, length: m[0].length };
    m = TERM_WORD2_RE.exec(s);
    if (m) return { term: m[1] + '-' + m[2], index: m.index, length: m[0].length };
    m = TERM_SUMMER_RE.exec(s);
    if (m) return { term: m[1] + '-3', index: m.index, length: m[0].length };
    return null;
  }

  const cut = (s, span) => (span ? s.slice(0, span.index) + ' ' + s.slice(span.index + span.length) : s);

  /** Split a line into cells (tab, semicolon, CSV with 2+ commas, or 2+ spaces). null when not delimited. */
  function splitCells(line) {
    let cells = null;
    if (line.includes('\t')) cells = line.split('\t');
    else if (line.includes(';')) cells = line.split(';');
    else if ((line.match(/,/g) || []).length >= 2) {
      cells = []; let cur = ''; let q = false;
      for (const ch of line) {
        if (ch === '"') q = !q;
        else if (ch === ',' && !q) { cells.push(cur); cur = ''; } else cur += ch;
      }
      cells.push(cur);
    } else cells = line.split(/\s{2,}/);
    cells = cells.map((c) => c.trim().replace(/^"(.*)"$/, '$1').trim());
    return cells.filter(Boolean).length >= 3 ? cells : null;
  }

  const num = (t) => Number(String(t).replace(',', '.'));
  const cleanName = (s) => s.replace(/\s+/g, ' ').replace(/^[\s\-:|,;"']+|[\s\-:|,;"']+$/g, '').trim();

  const HEADER_ROLES = [
    ['code', /^(c[oó]d(igo)?|code|clave)\.?$/i],
    ['name', /^(asignatura|materia|nombre|curso|course|name|descripci[oó]n|subject)$/i],
    ['credits', /^(cr[eé]d(itos?)?|cr|uc|credits?)\.?$/i],
    ['term', /^(per[ií]odo|periodo|term|semestre|ciclo|a[nñ]o)$/i],
    ['grade', /^(nota|calif(icaci[oó]n)?|grade|final|puntuaci[oó]n|literal)\.?$/i],
  ];
  const headerRole = (cell) => { const c = cell.trim(); for (const [r, re] of HEADER_ROLES) if (re.test(c)) return r; return null; };

  /** A line is a header when it has no course code and names at least two known column roles. */
  function headerInfo(line) {
    if (findCode(line)) return null;
    const cells = splitCells(line) || line.trim().split(/\s+/);
    const roles = cells.map(headerRole);
    return new Set(roles.filter(Boolean)).size >= 2 ? { cells, roles } : null;
  }

  // ---------------------------------------------------------------------
  // Generic line parser
  // ---------------------------------------------------------------------

  /** Parse the tail of a token list (name ... [credits] [grade] [letter]). Returns the row fields. */
  function parseTokens(tokens, delimited) {
    tokens = tokens.slice();
    let letter = null;
    if (tokens.length > 1 && LETTER_RE.test(tokens[tokens.length - 1]) && (delimited || NUM_TOKEN_RE.test(tokens[tokens.length - 2]))) letter = tokens.pop();
    const tail = [];
    while (tokens.length && tail.length < 3 && NUM_TOKEN_RE.test(tokens[tokens.length - 1]) && num(tokens[tokens.length - 1]) <= 100) tail.unshift(tokens.pop());
    const nums = tail.map(num);
    let grade = null; let credits = null; let rawGrade = null; let ambiguous = false;
    const isCr = (n) => Number.isInteger(n) && n >= 1 && n <= 10;
    if (letter && nums.length === 1 && isCr(nums[0])) credits = nums[0]; // "4 B": the number is the credits
    else if (nums.length) {
      let gi = nums.length - 1;
      // Heuristic: a trailing integer <= 10 right after a bigger number is a credits column, not the grade.
      if (nums.length >= 2 && isCr(nums[gi]) && nums[gi - 1] > 10) { credits = nums[gi]; gi -= 1; ambiguous = true; }
      grade = nums[gi];
      rawGrade = tail[gi];
      if (credits == null && gi >= 1 && isCr(nums[gi - 1])) credits = nums[gi - 1];
    }
    if (letter && grade == null) rawGrade = letter;
    return { name: cleanName(tokens.join(' ')), credits, grade, letter: letter && grade == null ? letter : null, rawGrade, ambiguous };
  }

  function finishRow(row) {
    const hasGrade = row.grade != null || row.letter;
    row.needsMapping = !!row.letter;
    if (row.code && hasGrade) row.ok = true;
    else if (!row.code && hasGrade && /[A-Za-zÁÉÍÓÚáéíóúÑñ]{4}/.test(row.name || '')) row.ok = true; // name-only: fuzzy candidate
    else { row.ok = false; row.reason = !row.code ? 'No se encontró un código de materia' : 'No se encontró una nota'; }
    return row;
  }

  function parseLineHeuristic(line, n) {
    const row = { line: n, raw: line, code: null, name: '', credits: null, term: null, grade: null, letter: null, rawGrade: null, needsMapping: false, ok: false };
    const cells = splitCells(line);
    const strip = (s) => {
      const c = findCode(s); if (c && !row.code) row.code = c.code;
      let r = c ? cut(s, c) : s;
      const t = findTerm(r); if (t && !row.term) row.term = t.term;
      return t ? cut(r, t) : r;
    };
    let tokens;
    if (cells) tokens = cells.map(strip).map((c) => c.trim()).filter(Boolean);
    else tokens = strip(line).trim().split(/\s+/).filter(Boolean);
    Object.assign(row, parseTokens(tokens, !!cells));
    if (!row.code && !cells) { /* keep name as parsed */ }
    return finishRow(row);
  }

  /** Apply explicit column roles (array indexed by cell) to a delimited line. */
  function parseLineColumns(line, n, cells, roles) {
    const row = { line: n, raw: line, code: null, name: '', credits: null, term: null, grade: null, letter: null, rawGrade: null, needsMapping: false, ok: false };
    cells.forEach((cell, i) => {
      const role = roles[i];
      if (role === 'code') { const c = findCode(cell); if (c) row.code = c.code; }
      else if (role === 'name') row.name = cleanName(cell);
      else if (role === 'term') { const t = findTerm(cell); row.term = t ? t.term : (cell.trim() || null); }
      else if (role === 'credits') { if (NUM_TOKEN_RE.test(cell)) row.credits = num(cell); }
      else if (role === 'grade') {
        if (NUM_TOKEN_RE.test(cell) && num(cell) <= 100) { row.grade = num(cell); row.rawGrade = cell; }
        else if (LETTER_RE.test(cell)) { row.letter = cell; row.rawGrade = cell; }
      }
    });
    return finishRow(row);
  }

  /** Infer a consistent column layout from delimited code lines. -> [{ index, role, header, sample }] | null */
  function inferColumns(lines, header) {
    const delim = lines.filter((l) => findCode(l.text) && l.cells).map((l) => l.cells);
    if (delim.length < 1) return null;
    const counts = new Map();
    for (const c of delim) counts.set(c.length, (counts.get(c.length) || 0) + 1);
    const [n, freq] = [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0];
    const codeLines = lines.filter((l) => findCode(l.text)).length;
    if (n < 3 || freq / codeLines < 0.6) return null;
    const data = delim.filter((c) => c.length === n);
    const frac = (j, f) => data.filter((c) => f(c[j])).length / data.length;
    const roles = new Array(n).fill('ignore');
    const hdr = header && header.cells.length === n ? header.roles : null;
    const numeric = [];
    for (let j = 0; j < n; j++) {
      if (hdr && hdr[j]) { roles[j] = hdr[j]; continue; }
      if (frac(j, (c) => !!findCode(c)) >= 0.6) roles[j] = 'code';
      else if (frac(j, (c) => !!findTerm(c)) >= 0.6) roles[j] = 'term';
      else if (frac(j, (c) => NUM_TOKEN_RE.test(c) && num(c) <= 100) >= 0.6) numeric.push(j);
      else if (frac(j, (c) => LETTER_RE.test(c)) >= 0.6) roles[j] = 'grade';
    }
    if (numeric.length) {
      const gradeAssigned = roles.includes('grade');
      numeric.forEach((j, k) => {
        const last = k === numeric.length - 1;
        const small = data.every((c) => !NUM_TOKEN_RE.test(c[j]) || num(c[j]) <= 10);
        if (last && !gradeAssigned) roles[j] = 'grade';
        else if (small && !roles.includes('credits')) roles[j] = 'credits';
      });
    }
    if (!roles.includes('name')) {
      let best = -1; let bestLen = 0;
      for (let j = 0; j < n; j++) {
        if (roles[j] !== 'ignore') continue;
        const avg = data.reduce((s, c) => s + (c[j] || '').length, 0) / data.length;
        if (avg > bestLen) { best = j; bestLen = avg; }
      }
      if (best >= 0) roles[best] = 'name';
    }
    return roles.map((role, index) => ({ index, role, header: header && header.cells[index] ? header.cells[index] : '', sample: data.slice(0, 3).map((c) => c[index] || '') }));
  }

  /** parse(text, { columns?: [roles or {role}] }) -> { rows, columns, skipped } */
  function parseGeneric(text, opts) {
    const rawLines = String(text == null ? '' : text).replace(/\r\n?/g, '\n').split('\n');
    const lines = []; const skipped = []; let header = null;
    rawLines.forEach((raw, i) => {
      const t = raw.trim();
      if (!t) return;
      const h = headerInfo(t);
      if (h) { if (!header) header = h; skipped.push({ line: i + 1, raw: t, reason: 'header' }); return; }
      lines.push({ n: i + 1, text: t, cells: splitCells(t) });
    });
    const columns = inferColumns(lines, header);
    const override = opts && Array.isArray(opts.columns) ? opts.columns.map((c) => (c && typeof c === 'object' ? c.role : c)) : null;
    const roles = override || null;
    const rows = lines.map((l) => (roles && l.cells && l.cells.length === roles.length ? parseLineColumns(l.text, l.n, l.cells, roles) : parseLineHeuristic(l.text, l.n)));
    return { rows, columns: columns && override && override.length === columns.length ? columns.map((c, i) => ({ ...c, role: override[i] })) : columns, skipped };
  }

  function detectGeneric(text) {
    const lines = String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (!lines.length) return 0;
    const good = lines.filter((l) => !headerInfo(l) && parseLineHeuristic(l, 0).ok && findCode(l)).length;
    return good ? Math.min(0.9, 0.3 + 0.6 * (good / lines.length)) : 0.05;
  }

  // ---------------------------------------------------------------------
  // Parser registry
  // ---------------------------------------------------------------------

  const recordParsers = [];
  function registerRecordParser(p) {
    if (!p || typeof p.id !== 'string' || !p.id) throw new Error('registerRecordParser: "id" must be a non-empty string');
    if (typeof p.detect !== 'function' || typeof p.parse !== 'function') throw new Error('registerRecordParser "' + p.id + '": detect and parse must be functions');
    const i = recordParsers.findIndex((x) => x.id === p.id);
    const def = { label: p.id, ...p };
    if (i >= 0) recordParsers[i] = def; else recordParsers.push(def);
    return def;
  }
  registerRecordParser({ id: 'generic-lines', label: 'Líneas genéricas (tabuladores / CSV / texto alineado)', detect: detectGeneric, parse: parseGeneric });

  function detectRecordParser(text) {
    let best = null;
    for (const parser of recordParsers) {
      let c = 0;
      try { c = Number(parser.detect(text)) || 0; } catch (e) { c = 0; }
      if (!best || c > best.confidence) best = { parser, confidence: c };
    }
    return best;
  }

  function parseRecord(text, opts) {
    const o = opts || {};
    let parser = o.parserId ? recordParsers.find((p) => p.id === o.parserId) : null;
    let confidence = 1;
    if (!parser) { const d = detectRecordParser(text); parser = d.parser; confidence = d.confidence; }
    const r = parser.parse(String(text == null ? '' : text), o) || {};
    return { parser, confidence, rows: r.rows || [], columns: r.columns || null, skipped: r.skipped || [] };
  }

  // ---------------------------------------------------------------------
  // Name matching
  // ---------------------------------------------------------------------

  const ABBR = {
    int: 'introduccion', intro: 'introduccion', leng: 'lengua', len: 'lengua', mat: 'matematica', mate: 'matematica', matem: 'matematica',
    fis: 'fisica', quim: 'quimica', prog: 'programacion', anal: 'analisis', estad: 'estadistica', lab: 'laboratorio', bas: 'basica', esp: 'espanola',
    ing: 'ingles', comp: 'computadoras', sist: 'sistemas', dis: 'diseno', adm: 'administracion', econ: 'economia', cont: 'contabilidad', hist: 'historia',
  };
  const STOP = new Set(['de', 'del', 'la', 'las', 'el', 'los', 'y', 'e', 'a', 'en', 'para', 'al', 'the', 'of', 'and']);
  const ROMAN = { i: '1', ii: '2', iii: '3', iv: '4', v: '5', vi: '6', vii: '7', viii: '8', ix: '9', x: '10' };

  function nameTokens(s) {
    const t = String(s == null ? '' : s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
    return t.filter((w) => !STOP.has(w)).map((w) => ROMAN[w] || ABBR[w] || w);
  }
  const normalizeRecordName = (s) => nameTokens(s).join(' ');

  function levRatio(a, b) {
    if (a === b) return 1;
    if (!a.length || !b.length) return 0;
    let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const cur = [i];
      for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
    return 1 - prev[b.length] / Math.max(a.length, b.length);
  }

  /** 0..1 similarity of two course names. Courses that differ only in their numeral (Calculo I vs II) are capped at 0.6. */
  function nameSimilarity(a, b) {
    const ta = nameTokens(a), tb = nameTokens(b);
    if (!ta.length || !tb.length) return 0;
    const numsOf = (t) => t.filter((w) => /^\d+$/.test(w)).sort().join(',');
    const words = (t) => t.filter((w) => !/^\d+$/.test(w));
    const wa = words(ta), wb = words(tb);
    const inter = wa.filter((w) => wb.includes(w)).length;
    const dice = wa.length + wb.length ? (2 * inter) / (wa.length + wb.length) : 0;
    let score = Math.max(levRatio(ta.join(' '), tb.join(' ')), dice);
    if (numsOf(ta) !== numsOf(tb)) score = Math.min(score, CANDIDATE_FLOOR);
    return score;
  }

  // ---------------------------------------------------------------------
  // Matching
  // ---------------------------------------------------------------------

  const termKey = (r) => String(r.term || '');

  /** Pick the attempt to keep among rows for the same course. */
  function pickAttempt(rows, pg) {
    const passing = rows.filter((r) => r.grade != null && r.grade >= pg);
    const pool = passing.length ? passing : rows.filter((r) => r.grade != null);
    let kept;
    if (passing.length) kept = passing.slice().sort((a, b) => (termKey(b) < termKey(a) ? -1 : termKey(b) > termKey(a) ? 1 : 0) || b.grade - a.grade || b.line - a.line)[0];
    else if (pool.length) {
      kept = pool.slice().sort((a, b) => b.grade - a.grade || b.line - a.line)[0];
      // A later letter-graded attempt (not an F) supersedes a failing numeric one: keep it so the user can opt in.
      const later = (r) => (termKey(r) !== termKey(kept) ? termKey(r) > termKey(kept) : r.line > kept.line);
      const letters = rows.filter((r) => r.grade == null && r.letter && !/^F/i.test(r.letter) && later(r));
      if (letters.length) kept = letters.sort((a, b) => (termKey(b) < termKey(a) ? -1 : termKey(b) > termKey(a) ? 1 : 0) || b.line - a.line)[0];
    }
    else kept = rows.slice().sort((a, b) => b.line - a.line)[0]; // letter grades only: latest line
    return { kept, dropped: rows.filter((r) => r !== kept) };
  }

  function analyzeRecord(rows, ctx, programId, opts) {
    const o = opts || {};
    const pgv = parsePassingGrade(o.passingGrade);
    const pg = pgv === null ? DEFAULT_PASSING_GRADE : pgv;
    const threshold = o.fuzzyThreshold != null ? o.fuzzyThreshold : FUZZY_THRESHOLD;
    const prog = ctx.byId.get(programId);
    const courses = prog ? prog.courses.filter((c) => c.kind !== 'elective-slot') : [];
    const buckets = { matched: [], fuzzy: [], unmatched: [], failed: [] };
    const retakes = [];
    let seq = 0;
    const push = (bucket, row, extra) => { const it = { id: 'i' + (seq++), bucket, row, needsMapping: !!row.needsMapping, ...extra }; buckets[bucket].push(it); return it; };

    const groups = new Map();
    for (const row of rows) {
      if (!row.ok) { push('failed', row, { reason: row.reason || 'Línea ilegible' }); continue; }
      const key = row.code ? 'c:' + normCode(row.code) : 'n:' + normalizeRecordName(row.name);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(row);
    }
    for (const [key, list] of groups) {
      const { kept, dropped } = pickAttempt(list, pg);
      if (dropped.length) retakes.push({ key: key.slice(2), kept, dropped });
      const extra = dropped.length ? { dropped } : {};
      if (kept.grade != null && kept.grade < pg) { push('failed', kept, { reason: 'Por debajo de la nota mínima (' + kept.grade + ' < ' + pg + ')', failedAttempt: true, ...extra }); continue; }
      if (kept.code) {
        const hit = courses.find((c) => normCode(c.code) === normCode(kept.code)) || courses.find((c) => ctx.equivalent(c.code, kept.code));
        if (hit) { push('matched', kept, { course: hit, via: normCode(hit.code) === normCode(kept.code) ? 'code' : 'equivalent', ...extra }); continue; }
      }
      const candidates = kept.name ? courses.map((c) => ({ code: c.code, name: c.name, confidence: nameSimilarity(kept.name, c.name) })).filter((c) => c.confidence >= CANDIDATE_FLOOR).sort((a, b) => b.confidence - a.confidence || (a.code < b.code ? -1 : 1)).slice(0, 3) : [];
      if (candidates.length && candidates[0].confidence >= threshold) push('fuzzy', kept, { candidates, ...extra });
      else if (kept.code) push('unmatched', kept, extra);
      else push('failed', kept, { reason: 'Sin código de materia ni nombre de materia similar', ...extra });
    }
    for (const k of Object.keys(buckets)) buckets[k].sort((a, b) => a.row.line - b.row.line);
    const counts = Object.fromEntries(Object.entries(buckets).map(([k, v]) => [k, v.length]));
    return { buckets, counts, retakes, passingGrade: pg };
  }

  // ---------------------------------------------------------------------
  // Selection -> progress entries -> merge
  // ---------------------------------------------------------------------

  const AUTO = AUTO_ACCEPT;
  function defaultRecordSelection(analysis) {
    const fuzzy = {};
    for (const it of analysis.buckets.fuzzy) if (it.candidates[0].confidence >= AUTO) fuzzy[it.id] = 0;
    return { fuzzy, includeUnmatched: false, needsMapping: {} };
  }

  function entryOf(row, code) {
    const e = { code: normCode(code), via: 'passed', source: 'record' };
    if (row.grade != null) e.grade = row.grade;
    else if (row.letter) e.rawGrade = row.letter;
    if (row.term) e.term = row.term;
    return e;
  }

  /**
   * Turn the analysis + user selection into progress entries { code, grade?, term?, via: 'passed', source: 'record' }.
   * Letter-graded rows (needsMapping) are only included when selection.needsMapping[id]; they carry rawGrade, no grade.
   * Unmatched entries also carry `credits` when the record had them.
   */
  function buildRecordEntries(analysis, selection) {
    const sel = selection || defaultRecordSelection(analysis);
    const counts = { matched: 0, fuzzy: 0, unmatched: 0, needsMappingSkipped: 0 };
    const byCode = new Map();
    const add = (e) => {
      const prev = byCode.get(e.code);
      if (!prev || (e.grade != null && (prev.grade == null || e.grade > prev.grade))) byCode.set(e.code, e);
    };
    const allowed = (it) => { if (!it.needsMapping) return true; if (sel.needsMapping && sel.needsMapping[it.id]) return true; counts.needsMappingSkipped++; return false; };
    for (const it of analysis.buckets.matched) if (allowed(it)) { add(entryOf(it.row, it.row.code)); counts.matched++; }
    for (const it of analysis.buckets.fuzzy) {
      const idx = sel.fuzzy ? sel.fuzzy[it.id] : undefined;
      if (idx == null || idx < 0 || !it.candidates[idx] || !allowed(it)) continue;
      const e = entryOf(it.row, it.candidates[idx].code);
      if (it.row.code) e.recordCode = normCode(it.row.code);
      add(e); counts.fuzzy++;
    }
    if (sel.includeUnmatched) {
      for (const it of analysis.buckets.unmatched) if (allowed(it)) {
        const e = entryOf(it.row, it.row.code);
        if (it.row.credits != null) e.credits = it.row.credits;
        add(e); counts.unmatched++;
      }
    }
    return { entries: [...byCode.values()], counts };
  }

  /**
   * Merge record entries into a progress doc (pure; doc is not mutated).
   *  keepExisting: an existing entry for the same code wins; only a grade-less existing entry is
   *                filled with the record's grade/term.
   *  overwrite:    the record's entry replaces any existing entry for the same code.
   * Both finish through PensumCore.mergeProgress. Returns { doc, stats: { added, updated, kept } }.
   */
  function applyRecordEntries(doc, entries, policy) {
    const pol = policy === 'overwrite' ? 'overwrite' : 'keepExisting';
    const base = JSON.parse(JSON.stringify(doc));
    const existing = new Map(base.completed.map((e) => [e.code, e]));
    const stats = { added: 0, updated: 0, kept: 0 };
    const incoming = [];
    for (const e of entries) {
      const prev = existing.get(e.code);
      if (!prev) { incoming.push(e); stats.added++; continue; }
      if (pol === 'overwrite') {
        base.completed = base.completed.filter((x) => x.code !== e.code);
        incoming.push(e); stats.updated++;
      } else if (prev.grade == null && e.grade != null && !prev.invalid) {
        prev.grade = e.grade; if (e.term && !prev.term) prev.term = e.term; delete prev.rawGrade; stats.updated++;
      } else stats.kept++;
    }
    return { doc: mergeProgress(base, { completed: incoming }), stats };
  }

  function summarizeRecordImport(counts, stats) {
    const n = (counts.matched || 0) + (counts.fuzzy || 0) + (counts.unmatched || 0);
    const parts = [n === 1 ? 'Se importó 1 materia' : 'Se importaron ' + n + ' materias'];
    if (counts.fuzzy) parts.push(counts.fuzzy + (counts.fuzzy === 1 ? ' aproximada aceptada' : ' aproximadas aceptadas'));
    if (counts.unmatched) parts.push(counts.unmatched + ' sin coincidencia');
    if (stats && stats.kept) parts.push(stats.kept + (stats.kept === 1 ? ' se conservó como ya estaba guardada' : ' se conservaron como ya estaban guardadas'));
    return parts.join(', ');
  }

  Object.assign(Core, {
    recordParsers, registerRecordParser, detectRecordParser, parseRecord,
    normalizeRecordName, nameSimilarity, analyzeRecord,
    defaultRecordSelection, buildRecordEntries, applyRecordEntries, summarizeRecordImport,
    RECORD_FUZZY_THRESHOLD: FUZZY_THRESHOLD, RECORD_AUTO_ACCEPT: AUTO_ACCEPT,
  });
})(globalThis);
