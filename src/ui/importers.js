/*
 * Pensum Comparator UI / importers: grade-record importer.
 *
 * Owner: T2u. Registers the Data action "Import grade record": paste or load a record
 * (.txt/.csv/.tsv/.html), pick a parser (auto-detected by default), review a live preview grouped
 * into Matched / Fuzzy / Unmatched / Failed, then Confirm. Progress changes only on Confirm, through
 * ctx.update. All parsing/matching/merging lives in src/core/records.js (docs/records.md).
 * Exports: PensumUI.importers = { htmlToText, openRecordImport }.
 */
(function (root) {
  'use strict';
  const UI = root.PensumUI = root.PensumUI || {};
  const { h, readFile } = UI;

  /** Extract text from an HTML record: table rows become tab-separated lines. */
  function htmlToText(html) {
    const doc = new DOMParser().parseFromString(String(html), 'text/html');
    doc.querySelectorAll('script,style').forEach((n) => n.remove());
    const rows = [...doc.querySelectorAll('tr')].filter((tr) => !tr.querySelector('tr')); // innermost rows only: nested tables must not repeat their text
    if (rows.length) {
      return rows.map((tr) => [...tr.children].map((c) => c.textContent.replace(/\s+/g, ' ').trim()).join('\t')).filter((l) => l.replace(/\t/g, '').trim()).join('\n');
    }
    return (doc.body ? doc.body.innerText || doc.body.textContent : '').replace(/\r/g, '').split('\n').map((l) => l.trim()).filter(Boolean).join('\n');
  }

  const ROLES = ['code', 'name', 'credits', 'term', 'grade', 'ignore'];
  const ROLE_LABEL = { code: 'código', name: 'nombre', credits: 'créditos', term: 'periodo', grade: 'nota', ignore: 'ignorar' };
  const BUCKETS = [
    ['matched', 'Coinciden', 'Se encontraron en esta carrera por código o por equivalente.'],
    ['fuzzy', 'Aproximadas', 'Coinciden por un nombre de materia parecido. Acepta las que sean correctas.'],
    ['unmatched', 'Sin coincidencia', 'Código válido, pero no está en esta carrera. Puede contar como crédito de otro departamento.'],
    ['failed', 'Fallidas', 'No se pudieron leer, están por debajo de la nota mínima o no tienen coincidencia. Nunca se importan.'],
  ];

  function openRecordImport(ctx) {
    const C = ctx.C;
    const passing = (ctx.doc() && ctx.doc().passingGrade != null) ? ctx.doc().passingGrade : C.DEFAULT_PASSING_GRADE;
    const st = { text: '', parserId: '', columns: null, parsed: null, analysis: null, sel: null, policy: 'keepExisting', unmatched: false };

    const ta = h('textarea', { rows: 6, 'aria-label': 'Texto del récord de notas', placeholder: 'Pega aquí tu récord de notas (copiado de la tabla del portal o de un PDF), o carga un archivo.', style: 'width:100%;font-family:monospace' });
    const fileIn = h('input', { type: 'file', 'aria-label': 'Archivo del récord de notas', accept: '.txt,.csv,.tsv,.html,.htm,text/plain,text/csv,text/html' });
    const parserSel = h('select', { 'aria-label': 'Analizador' });
    const colsBox = h('div', { class: 'muted' });
    const preview = h('div', { 'aria-live': 'polite' });
    const err = h('div');
    const confirmBtn = h('button', { class: 'btn primary', disabled: true }, 'Importar');

    const fillParserSel = () => {
      parserSel.replaceChildren(h('option', { value: '' }, 'Detectar automáticamente'), ...C.recordParsers.map((p) => h('option', { value: p.id }, p.label)));
      parserSel.value = st.parserId;
    };

    function recompute(keepColumns) {
      if (!keepColumns) st.columns = null;
      st.parsed = C.parseRecord(st.text, { parserId: st.parserId || undefined, columns: st.columns || undefined });
      st.analysis = C.analyzeRecord(st.parsed.rows, ctx.core, ctx.state.store.current, { passingGrade: passing });
      st.sel = C.defaultRecordSelection(st.analysis);
      st.sel.includeUnmatched = st.unmatched;
      renderColumns();
      renderPreview();
    }

    function renderColumns() {
      const cols = st.parsed && st.parsed.columns;
      if (!cols) { colsBox.replaceChildren(); return; }
      colsBox.replaceChildren(
        h('strong', {}, 'Asignación de columnas'),
        h('div', { style: 'display:flex;gap:.5rem;flex-wrap:wrap;margin-top:.25rem' }, cols.map((c, i) => h('label', { style: 'display:block' },
          h('div', {}, c.header || c.sample[0] || 'Columna ' + (i + 1)),
          h('select', { 'aria-label': 'Función de la columna ' + (i + 1), onchange: (e) => {
            const roles = cols.map((x) => x.role); roles[i] = e.target.value;
            st.columns = roles; recompute(true);
          } }, ROLES.map((r) => h('option', { value: r, selected: r === c.role }, ROLE_LABEL[r])))))));
    }

    const badge = (conf) => h('span', { class: 'muted', style: 'margin-left:.4rem' }, Math.round(conf * 100) + '% de coincidencia');
    const rowLabel = (it) => [it.row.code || '(sin código)', it.row.name, it.row.grade != null ? 'nota ' + it.row.grade : it.row.letter ? 'letra ' + it.row.letter + ' (requiere asignación)' : '', it.row.term || ''].filter(Boolean).join(' · ');

    function itemView(bucket, it) {
      const parts = [];
      if (bucket === 'fuzzy') {
        const c0 = it.candidates;
        const chosen = st.sel.fuzzy[it.id];
        parts.push(h('input', { type: 'checkbox', 'aria-label': 'Aceptar coincidencia aproximada', checked: chosen != null, onchange: (e) => { if (e.target.checked) st.sel.fuzzy[it.id] = Number(sel.value); else delete st.sel.fuzzy[it.id]; update(); } }));
        var sel = h('select', { 'aria-label': 'Materia candidata', onchange: (e) => { if (st.sel.fuzzy[it.id] != null) st.sel.fuzzy[it.id] = Number(e.target.value); } },
          c0.map((c, i) => h('option', { value: i, selected: i === (chosen == null ? 0 : chosen) }, c.code + ' ' + c.name + ' (' + Math.round(c.confidence * 100) + '%)')));
        parts.push(' ', rowLabel(it), ' → ', sel);
      } else if (bucket === 'failed') {
        parts.push(h('code', {}, it.row.raw), h('span', { class: 'muted' }, ' — ' + it.reason));
      } else {
        parts.push(rowLabel(it));
        if (bucket === 'matched' && it.via === 'equivalent') parts.push(h('span', { class: 'muted' }, ' (equivalente de ' + it.course.code + ')'));
      }
      if (it.needsMapping && bucket !== 'failed') {
        parts.push(' ', h('label', { class: 'muted' }, h('input', { type: 'checkbox', checked: !!st.sel.needsMapping[it.id], onchange: (e) => { st.sel.needsMapping[it.id] = e.target.checked; update(); } }), ' incluir sin nota numérica'));
      }
      if (it.dropped && it.dropped.length) parts.push(h('span', { class: 'muted' }, ' · repetida: se descartó ' + it.dropped.map((d) => (d.term || 'línea ' + d.line) + ' ' + (d.grade != null ? d.grade : d.letter)).join(', ')));
      return h('li', {}, parts);
    }

    function renderPreview() {
      const a = st.analysis;
      if (!st.text.trim()) { preview.replaceChildren(h('p', { class: 'muted' }, 'Aún no hay nada que mostrar.')); confirmBtn.disabled = true; return; }
      const info = h('p', { class: 'muted' }, 'Analizador: ' + st.parsed.parser.label + (st.parserId ? '' : ' (detectado, ' + Math.round(st.parsed.confidence * 100) + '% de confianza)') + ' · nota mínima de aprobación ' + a.passingGrade + (st.parsed.skipped.length ? ' · ' + UI.plural(st.parsed.skipped.length, 'línea de encabezado omitida', 'líneas de encabezado omitidas') : ''));
      const groups = BUCKETS.map(([k, label, hint]) => h('details', { open: k !== 'failed' && a.counts[k] > 0 },
        h('summary', {}, h('strong', {}, label), ' (' + a.counts[k] + ') ', h('span', { class: 'muted' }, hint + (k === 'fuzzy' && a.counts[k] ? ' Las coincidencias de ' + Math.round(C.RECORD_AUTO_ACCEPT * 100) + '% o más vienen aceptadas de antemano: desmarca las que estén mal.' : ''))),
        // every fuzzy row stays visible and toggleable (auto-accepted ones are imported); other buckets are capped for speed
        a.counts[k] ? h('ul', {}, (k === 'fuzzy' ? a.buckets[k] : a.buckets[k].slice(0, 200)).map((it) => itemView(k, it))) : null,
        k !== 'fuzzy' && a.counts[k] > 200 ? h('p', { class: 'muted' }, 'Se muestran las primeras 200 de ' + a.counts[k] + '; el resto recibe el mismo tratamiento.') : null));
      preview.replaceChildren(info, ...groups);
      update();
    }

    function update() {
      const r = C.buildRecordEntries(st.analysis, st.sel);
      st.entries = r;
      confirmBtn.disabled = !r.entries.length;
      confirmBtn.textContent = r.entries.length ? 'Importar ' + UI.plural(r.entries.length, 'materia') : 'Importar';
    }

    const close = () => { dlg.close(); dlg.remove(); };
    // TODO(T7u): register this import with the marker's undo/redo history (one undo step per confirmed import).
    function confirmImport() {
      const { entries, counts } = st.entries;
      if (!entries.length) return;
      let stats = null;
      ctx.update((s) => {
        const id = s.store.current;
        const res = C.applyRecordEntries(ctx.doc(id), entries, st.policy); // ctx.doc hydrates/creates a missing doc
        s.store.docs[id] = res.doc; stats = res.stats;
        const list = [];
        if (counts.needsMappingSkipped) list.push(UI.plural(counts.needsMappingSkipped, 'materia con nota en letra omitida', 'materias con nota en letra omitidas') + ' (requiere asignación).');
        if (st.analysis.counts.failed) list.push(UI.plural(st.analysis.counts.failed, 'línea no importada', 'líneas no importadas') + ' (fallidas).');
        if (st.analysis.retakes.length) list.push(UI.plural(st.analysis.retakes.length, 'materia repetida', 'materias repetidas') + ': se conservó un intento de cada una.');
        s.message = { kind: 'ok', text: C.summarizeRecordImport(counts, stats) + '.', list };
      });
      close();
    }

    const setText = (t) => { st.text = t; ta.value = t; recompute(false); };
    ta.addEventListener('input', () => { st.text = ta.value; recompute(false); });
    parserSel.addEventListener('change', () => { st.parserId = parserSel.value; recompute(false); });
    fileIn.addEventListener('change', async () => {
      const f = fileIn.files[0]; if (!f) return;
      try {
        const raw = await readFile(f);
        setText(/\.html?$/i.test(f.name) || f.type === 'text/html' ? htmlToText(raw) : raw);
        err.replaceChildren();
      } catch (e) { err.replaceChildren(h('div', { class: 'msg bad' }, 'No se pudo leer el archivo: ' + (e && e.message ? e.message : e))); }
    });

    const radio = (value, label) => h('label', { style: 'margin-right:1rem' }, h('input', { type: 'radio', name: 'rec-policy', value, checked: st.policy === value, onchange: () => { st.policy = value; } }), ' ' + label);
    const dlg = h('dialog', { style: 'max-width:820px' },
      h('h3', {}, 'Importar récord de notas'),
      h('p', { class: 'muted' }, 'Pega el récord o carga un archivo (.txt, .csv, .html). No se guarda nada hasta que confirmes.'),
      fileIn, ta,
      h('div', { class: 'row', style: 'margin-top:.5rem' }, h('label', {}, 'Analizador ', parserSel)),
      colsBox, err, preview,
      h('div', { style: 'margin-top:.5rem' },
        h('label', {}, h('input', { type: 'checkbox', checked: st.unmatched, onchange: (e) => { st.unmatched = e.target.checked; st.sel.includeUnmatched = e.target.checked; update(); } }), ' Contar las materias sin coincidencia como crédito de otro departamento')),
      h('div', { style: 'margin-top:.5rem' }, h('span', { class: 'muted' }, 'Si una materia ya tiene progreso: '), radio('keepExisting', 'Conservar las notas existentes'), radio('overwrite', 'Sobrescribir con el récord')),
      h('div', { class: 'row', style: 'margin-top:.75rem' }, confirmBtn, h('button', { class: 'btn', onclick: close }, 'Cancelar')));
    confirmBtn.addEventListener('click', confirmImport);
    fillParserSel();
    st.sel = { fuzzy: {}, needsMapping: {}, includeUnmatched: false };
    recompute(false);
    document.body.appendChild(dlg);
    UI.a11y.showModal(dlg, { focus: ta });
  }

  UI.registerDataAction({ id: 'import-grade-record', label: 'Importar récord de notas', order: 15, run: openRecordImport });
  UI.importers = Object.assign(UI.importers || {}, { htmlToText, openRecordImport });
})(globalThis);
