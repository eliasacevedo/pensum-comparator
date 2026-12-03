# Pensum Comparator

Offline, single-file tool for UASD students. (Full documentation is completed with the UI; this section covers data tooling.)

## Tests

`npm test` (or `node --test`). Note: `node --test tests/` fails on Node 25 (the directory is treated as a module); use one of the two forms above.

## Adding a new program

1. Open any page on `https://app.uasd.edu.do/` in your normal browser (needed for Cloudflare and JS rendering) and allow popups.
2. Open the DevTools console, paste the contents of `scripts/extractors/uasd-pensum.js`, then run:
   ```js
   const raw = await extractUasdPensums(['P-LEMI', 'P-PSIC'], { plan: '000012' });
   copy(JSON.stringify(raw));
   ```
   To discover program codes, open the planesgrado tree page and run `listUasdPrograms()`.
3. Save the clipboard to a file, e.g. `data/uasd/new.json` (plain or double-encoded JSON, one program or an array, both work).
4. Normalize and upsert: `node scripts/normalize.mjs data/uasd/new.json` (default output `data/uasd/programs.json`; options `--out FILE`, `--university UASD`). Existing programs are kept, programs are upserted by `id` and sorted; reruns produce no diff. It prints a per-program summary and exits non-zero (writing nothing) on invalid input.
5. Rebuild the page: `node scripts/build.mjs`.

## Adding a university adapter

University-specific parsing lives in `scripts/adapters/<name>.mjs` and is registered in `scripts/adapters/index.mjs`. An adapter default-exports:

| Member | Purpose |
| --- | --- |
| `id` | university id, matches the program's `university` field |
| `codeShape` | RegExp for a normalized course code |
| `normalizeCode(raw)` / `displayCode(code)` | code normalization / display form |
| `parsePrereq(raw)` | returns `{ groups: string[][], all: boolean, warnings: string[] }` (CNF: array of OR-groups) |
| `inferSlotType(name)` | slot type for `elective-slot` courses (`language`, `other-department`, `generic`) |

The UASD adapter reuses `PensumCore.parsePrereq` from `src/core.js` so the prerequisite grammar has a single source of truth. The generic `XXX0000` rule ("all required courses and elective slots") works for any 3-letter prefix.
