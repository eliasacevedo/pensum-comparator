# Grade-record importer (T2u)

Files: `src/core/records.js` (pure logic), `src/ui/importers.js` (dialog), `tests/records.test.mjs`.
The real UASD record format is not known yet (sample pending); everything below is built for the
generic case and the parser list is pluggable so a dedicated parser can be added later.

## Pipeline

`parseRecord(text, {parserId?, columns?})` -> rows -> `analyzeRecord(rows, ctx, programId, {passingGrade})`
-> buckets -> `buildRecordEntries(analysis, selection)` -> `applyRecordEntries(doc, entries, policy)`.

## Parsers

```js
PensumCore.registerRecordParser({ id, label, detect(text) -> 0..1, parse(text, opts) -> { rows, columns, skipped } })
```

`detectRecordParser` picks the highest `detect` confidence (first registered wins ties); the UI
lets the user override. A row is `{ line, raw, ok, reason?, code, name, credits, term, grade, letter,
rawGrade, needsMapping }`. `columns` is `null` or `[{ index, role, header, sample }]`
(roles: code, name, credits, term, grade, ignore); passing role overrides as `opts.columns` re-parses
delimited lines with that layout.

### Generic line parser (`generic-lines`)

- Delimiters per line: tab, `;`, CSV (2+ commas, quotes honoured) or 2+ spaces; otherwise whitespace.
- Header lines (no course code and at least two header keywords such as Código/Asignatura/Créditos/Nota) are skipped and used to name columns.
- Code: `[A-Z]{3}-?\s?\d{4}` (uppercase, not preceded by a letter/digit). Digits that look like a term (`2024-1`) are not a code.
- Term (normalized to `YYYY-N`): `2024-1`, `2024/2`, "Primer Semestre 2024", "2024 Semestre 1", "Verano 2024" (-3).
- Grade heuristic: after removing code and term, the trailing run of numeric tokens (each <= 100, up to 3) is read as `[.. credits] grade`. The grade is the last number, except when the last is an integer 1-10 and the number before it is larger than 10: then the last is credits ("85 4" -> grade 85, credits 4). Otherwise the number before the grade is credits when it is an integer 1-10. A single number is always the grade (a record with credits but no grade yields a wrong grade; use the column override then). Everything left of the tail is the course name.
- Letter grades (`A`-`F`, optional `+`/`-`) are kept raw (`letter`, `rawGrade`) and flagged `needsMapping`. The UASD scale is unverified, so no conversion is made; such rows are not imported unless the user ticks "include without a numeric grade" (entry gets `rawGrade`, no `grade`). A trailing single letter after whitespace is only a grade when the token before it is a number (so "Física B" stays a name).
- Rows without a code but with a name and a grade are kept as name-only rows (fuzzy candidates). Rows with a code and no grade, or neither, are `ok: false`.
- Confidence: 0.3 + 0.6 x (fraction of non-blank lines that parse with a code and grade), max 0.9; 0.05 when none parse.

## Matching (`analyzeRecord`)

1. Not `ok` -> **Failed** (raw kept, reason shown).
2. Rows are grouped by code (or normalized name). Retakes: keep the latest-term passing attempt, else the best grade; if no numeric attempt passed, a later letter-graded attempt (not an F) supersedes the failing numeric one so the user can opt in to it; the others are returned in `item.dropped` and `analysis.retakes`.
3. Kept grade below the passing grade (`parsePassingGrade`; default 70) -> **Failed** (`failedAttempt`).
4. Code equal to, or equivalent (core `ctx.equivalent`) to, a non-slot course of the program -> **Matched** (`via: code|equivalent`).
5. Otherwise name similarity against program courses -> **Fuzzy** when the best >= 0.78 (candidates >= 0.6, top 3, with confidence). Names are lowercased, accent-stripped, stop-words removed, abbreviations expanded (Int -> Introduccion, Leng -> Lengua, ...), roman numerals turned into digits; score = max(Levenshtein ratio, token Dice); names whose numerals differ (Lengua I vs II) are capped at 0.6.
6. Valid code with no match -> **Unmatched**; name-only row with no match -> **Failed**.

Fuzzy rows with confidence >= 0.9 start accepted; the rest start rejected. The preview always lists every fuzzy row (accepted ones are ticked and can be unticked); the other groups show the first 200 rows and say how many more there are. HTML tables are flattened by innermost row, so nested tables do not repeat text. Confirming works even when the current program has no saved progress yet (`ctx.doc()` creates it).

## Entries and merge

Entries are `{ code, grade?, term?, via: 'passed', source: 'record' }`. Fuzzy entries use the program course code and keep the original in `recordCode`. Unmatched entries (only when "count unmatched as other-department credit" is on) carry `credits` when the record had them; core status then treats them as other-department credit. Matched-by-equivalent entries keep the record's own code (core equivalence handles them).

`applyRecordEntries(doc, entries, 'keepExisting' | 'overwrite')` is pure and finishes through `mergeProgress`:

- `keepExisting`: an existing entry for the same code wins; only a grade-less existing entry is filled with the record's grade/term.
- `overwrite`: the record's entry replaces the existing one.

## UI

Data menu -> "Import grade record" (order 15). Paste or load .txt/.csv/.tsv/.html (HTML tables become tab-separated text via `DOMParser`). Live preview in four groups with counts, parser selector, per-column role selects, fuzzy accept/reject with candidate chooser, unmatched toggle, merge-policy radios. Progress is touched only on Import, via `ctx.update`; a summary message is shown afterwards ("Imported 23 courses, 2 fuzzy accepted, 3 unmatched.").
