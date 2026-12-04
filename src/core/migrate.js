/*
 * Pensum Comparator core / migrate: persisted-document migration. Pure, no DOM, no storage.
 * Owner: T3u.
 *
 * PensumCore.migrate(doc, opts?) -> doc          v1 -> v2; idempotent on v2; anything else is
 *                                                returned untouched (same object).
 * PensumCore.migrateInfo(doc, opts?) -> { doc, kind, migrated, warning }
 *     kind: 'progress' (v1 progress doc -> v2 progress doc)
 *           'store'    (v1 store {current, docs} -> v2 bundle {schema:2, settings, progress:{id: doc}})
 *           'v2'       (already v2, returned as-is)
 *           'unsupported' (future/unknown schema or not an object: returned as-is, `warning` set)
 *     opts.now  ISO string used for updatedAt when a v1 doc has none (default null: stays pure).
 * Also: SCHEMA_V1, SCHEMA_V2, ENTRY_VIA, ENTRY_SOURCE, migrateEntry(e).
 */
(function (root) {
  'use strict';
  const SCHEMA_V1 = 'pensum-comparator/progress@1';
  const SCHEMA_V2 = 2;
  const ENTRY_VIA = ['passed', 'convalidated', 'exam'];
  const ENTRY_SOURCE = ['manual', 'record', 'exam'];
  const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);

  /** Entry -> v2 entry. Missing/unknown `via` becomes 'passed'; unknown `source` is dropped. */
  function migrateEntry(e) {
    const src = isObj(e) ? e : { code: e };
    const out = { ...src };
    out.via = ENTRY_VIA.includes(src.via) ? src.via : 'passed';
    if ('source' in out && !ENTRY_SOURCE.includes(out.source)) delete out.source;
    return out;
  }

  function progressV1toV2(doc, opts) {
    const out = { ...doc };
    out.schema = SCHEMA_V2;
    out.programId = typeof doc.programId === 'string' && doc.programId ? doc.programId : null;
    out.completed = (Array.isArray(doc.completed) ? doc.completed : []).map(migrateEntry);
    out.plan = doc.plan && typeof doc.plan === 'object' ? doc.plan : { term: null, sections: [] };
    out.interested = Array.isArray(doc.interested) ? doc.interested.slice() : [];
    out.exams = Array.isArray(doc.exams) ? doc.exams.slice() : [];
    out.updatedAt = typeof doc.updatedAt === 'string' ? doc.updatedAt : ((opts && opts.now) || null);
    return out;
  }

  function migrateInfo(doc, opts) {
    const unsupported = (warning) => ({ doc, kind: 'unsupported', migrated: false, warning });
    if (!isObj(doc)) return unsupported('No es un objeto de documento; no se modificó.');
    const s = doc.schema;
    if (s === SCHEMA_V2) return { doc, kind: 'v2', migrated: false, warning: null };
    if (typeof s === 'number') return unsupported('El esquema del documento (' + s + ') es más reciente de lo que esta aplicación entiende; no se modificó.');
    if (s === SCHEMA_V1 || (s === undefined && Array.isArray(doc.completed))) {
      return { doc: progressV1toV2(doc, opts), kind: 'progress', migrated: true, warning: null };
    }
    if ((s === undefined || s === null) && isObj(doc.docs)) {
      // v1 store: { current, docs: { programId: progressDoc } }
      const progress = {};
      for (const [id, d] of Object.entries(doc.docs)) {
        if (isObj(d)) progress[id] = progressV1toV2({ ...d, programId: id }, opts);
      }
      const current = typeof doc.current === 'string' ? doc.current : null;
      const cur = current && progress[current];
      const settings = { schema: SCHEMA_V2, passingGrade: cur && cur.passingGrade != null ? cur.passingGrade : 70, creditCap: 18, theme: 'auto', currentProgram: current };
      return { doc: { schema: SCHEMA_V2, settings, progress }, kind: 'store', migrated: true, warning: null };
    }
    return unsupported('Esquema de documento no reconocido (' + JSON.stringify(s) + '); no se modificó.');
  }

  function migrate(doc, opts) { return migrateInfo(doc, opts).doc; }

  Object.assign(root.PensumCore = root.PensumCore || {}, { SCHEMA_V1, SCHEMA_V2, ENTRY_VIA, ENTRY_SOURCE, migrateEntry, migrate, migrateInfo });
})(globalThis);
