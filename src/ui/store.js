/*
 * Pensum Comparator UI / store: persistence (localStorage). No DOM.
 * Owner: T3u (v2 store + migration + corrupt-storage safety). Today: the v1 keys.
 *
 * PensumUI.store = {
 *   KEY, SECTIONS_KEY,
 *   load(core, firstProgramId) -> { store: {current, docs}, problems: string[] }  never throws; validates
 *   save(store) -> boolean                    false when storage is full/unavailable
 *   backupCorrupt(rawText)                    keeps a raw copy under KEY + '/corrupt-backup'
 *   loadSections() -> raw sections doc | null
 *   saveSections(raw) -> boolean              null removes the key
 *   clear()                                   removes progress and sections
 * }
 * A corrupted store is replaced by an empty one (never bricks the app); the shell shows a
 * banner with a reset option.
 */
(function (root) {
  'use strict';
  const UI = root.PensumUI = root.PensumUI || {};
  const KEY = 'pensum-comparator/progress@1';
  const SECTIONS_KEY = 'pensum-comparator/sections@1';

  function load(core, firstProgramId) {
    const C = root.PensumCore;
    const empty = () => ({ current: firstProgramId, docs: {} });
    let rawText = null;
    try { rawText = localStorage.getItem(KEY); } catch (_) { return { store: empty(), problems: ['Browser storage is unavailable: progress will not be saved.'] }; }
    if (rawText == null) return { store: empty(), problems: [] };
    let parsed;
    try { parsed = JSON.parse(rawText); } catch (_) { parsed = undefined; }
    const r = C.sanitizeStore(parsed, core, firstProgramId);
    if (r.problems.length) backupCorrupt(rawText);
    return r;
  }
  function save(store) { try { localStorage.setItem(KEY, JSON.stringify(store)); return true; } catch (_) { return false; } }
  function backupCorrupt(rawText) { try { localStorage.setItem(KEY + '/corrupt-backup', rawText); } catch (_) { /* ignore */ } }
  function loadSections() { try { return JSON.parse(localStorage.getItem(SECTIONS_KEY) || 'null'); } catch (_) { return null; } }
  function saveSections(raw) {
    try {
      if (raw == null) localStorage.removeItem(SECTIONS_KEY); else localStorage.setItem(SECTIONS_KEY, JSON.stringify(raw));
      return true;
    } catch (_) { return false; }
  }
  function clear() { for (const k of [KEY, SECTIONS_KEY]) { try { localStorage.removeItem(k); } catch (_) { /* ignore */ } } }

  UI.store = { KEY, SECTIONS_KEY, load, save, backupCorrupt, loadSections, saveSections, clear };
})(globalThis);
