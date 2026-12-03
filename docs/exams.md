# Convalidation exams (T9u)

Some careers let students pass an exam to skip courses. The app records which exams the student
passed and treats the exempted courses as passed for credits and prerequisites. Granted courses carry
no grade, so they never enter the grade average.

## No built-in exams, on purpose

Research (2026-12-03) found no official UASD source describing convalidation exams for P-LEMI,
P-LEMF or P-PSIC. The only verified related rule is the external convalidation process of UASD DVET
(<https://uasd.edu.do/revalida/proceso-de-revalida/>): minimum 15 credits, at most 49% of the pensum,
courses passed less than 5 years ago, index of at least 2.0. `BUILTIN_EXAMS` in `src/core/exams.js`
is therefore empty; definitions are user-defined and carry a `source` field. The 49% warning is
labelled "external convalidation rule - may not apply to internal exams".

## Data formats

Definition (`pensum-comparator/exam@1`):

```json
{
  "schema": "pensum-comparator/exam@1",
  "id": "english-placement",
  "university": "UASD",
  "programIds": ["P-LEMI"],
  "name": "English placement",
  "grants": [{ "code": "IDI0230" }],
  "levelRule": { "type": "score-bands", "bands": [
    { "min": 50, "max": 79, "grants": ["IDI0230"] },
    { "min": 80, "grants": ["IDI0230", "IDI0240"] } ] },
  "requirements": "free text",
  "maxAttempts": 2,
  "source": { "kind": "user", "url": "", "note": "", "verifiedAt": "" }
}
```

- `programIds`: program ids or `["*"]`. `grants` always apply; `levelRule` bands apply when a score is
  recorded (the highest matching band decides). At least one of the two is required.
- `source.kind`: `official`, `student-reported` or `user` (UI badges Official / Student-reported / Mine).
- Share file: `{ "schema": "pensum-comparator/exams@1", "exams": [...] }` (Data menu: Import / Export
  exam definitions). Imports replace same-id definitions; invalid ones are dropped with errors.
- Storage: `localStorage['pc/v2/exams']` holds the share-file shape. `UI.exams.save()` returns false when storage refuses the write; the view and the import action then show an `exams-save` banner (the definitions stay active for the session). Definitions dropped on load (bad JSON, invalid entries) are listed in `UI.exams.problems`, shown as an `exams-load` banner, and the raw text is kept under `pc/v2/exams.invalid-<ts>`. `setExamPassed`/`clearExamPassed` match records by trimmed `examId`, like the readers, and drop null entries.
- Passed exams live in the progress doc: `doc.exams = [{ examId, passedAt?, score? }]`.

## Core API (`PensumCore`)

`validateExam`, `validateExams`, `examAppliesTo`, `grantedCodes`, `examEntries`, `effectiveCompleted`,
`statusWithExams`, `examLimits`, `setExamPassed`, `clearExamPassed`, `serializeExams`,
`parseExamsFile`, `mergeExams`, `setExamDefs` / `getExamDefs` (active registry, filled by the UI).

`examEntries(program, doc, defs?, ctx?)` returns `{ code, via: 'exam', source: 'exam', examId }` using the
program's own course code. A real passed entry (or equivalent) wins, the first exam granting a course
wins, codes outside the program are skipped. `examLimits` reports unknown/not-applicable exams,
courses granted twice, missing scores for banded exams and credits against the 49% cap.

## Integrating with the progress computation

Anything computing the passed set should use `PensumCore.effectiveCompleted(program, doc)` instead of
`doc.completed`; it reads the registry set by `src/ui/exams.js`.
