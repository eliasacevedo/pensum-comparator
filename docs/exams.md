# Convalidation exams (T9u)

Some careers let students pass an exam to skip courses. The app records which exams the student
passed and treats the exempted courses as passed for credits and prerequisites. Granted courses carry
no grade, so they never enter the grade average.

## Official built-in exams (UASD Escuela de Idiomas, October 2026)

`data/uasd/exams.json` ships six official placement exams for Lenguas Modernas (`P-LEMI`, `P-LEMF`):
English and French levels 1-2, 3-4 and 5-6 (`uasd-lm-en-1-2` ... `uasd-lm-fr-5-6`). Source: the signed and
stamped notice "Examenes de nivel de ingles y frances para estudiantes de Lenguas Modernas", stored as
`data/uasd/sources/2026-10-examenes-nivel-ingles-frances.png` (792 KB, so it is NOT inlined into
`index.html`; the UI shows the repo-relative path and the transcribed requirements, quoted verbatim in
Spanish under "Requirements (from the official notice)"). Verified 2026-12-03.

What the notice states (official): sessions at 10:00 in the Facultad de Humanidades (English 6-8 Oct,
French 13-15 Oct 2026), 200 DOP per exam, minimum 85 points to take the next exam, the next level needs the
previous one passed, payment authorization requested by Fri 2 Oct 2026, contact `escidiomas@uasd.edu.do`.

What is INFERRED (`mappingConfidence: "inferred"`, labelled in the UI "confirm with Escuela de Idiomas"):
which pensum courses a level pair exempts. Level N = Nth course of the language sequence:

| Exam | Courses granted |
| --- | --- |
| English 1-2 / 3-4 / 5-6 | IDI0230+IDI0240 / IDI1250+IDI1260 / IDI2230+IDI2240 |
| French 1-2 / 3-4 / 5-6 | IDI0510+IDI0520 / IDI1510+IDI1520 / IDI2510+IDI2520 |

In P-LEMI the French 5-6 courses (IDI2510/IDI2520) are electives, so they fill the language elective slot
through the normal rules (10 of its 12 credits).

The 2026-10 sessions are past relative to today; they stay as history. The exams remain valid definitions.
Note the 49% rule below belongs to EXTERNAL convalidation (UASD DVET, <https://uasd.edu.do/revalida/proceso-de-revalida/>:
min 15 credits, max 49% of the pensum, passed less than 5 years ago, index of at least 2.0).

**Product decision (2026-12-03): the 49% cap does not apply to official internal exams.** An exam is internal when
`source.kind === 'official'`, its `university` equals the program's `university` and its id is one of the built-in
official definitions (`PensumCore.isInternalExam`). The `source.kind` label alone is NOT trusted: the exam form and the
JSON import let a user label any definition `official`, so the UI registers only the built-in ids that no user
definition replaced (`PensumCore.setExamDefs(list, { trustedIds })`; `examLimits(..., ctx, { trustedIds })` can override
it). `examLimits` leaves those exams out of the cap and emits one info note naming the program's own university
(`internalExemptNote(university)`, e.g. "Internal UASD exams; the 49% external-convalidation cap does not apply."). User-defined, student-reported and other-university exams, and entries
flagged `convalidation`, still count toward the cap and keep the cap warning / usage note.

### How the built-ins reach the page

`scripts/build.mjs` inlines every `data/<university>/exams.json` (flattened, university folders in name
order) as `window.PENSUM_EXAMS` next to `window.PENSUM_DATA`. `src/ui/exams.js` validates them, marks them
read-only ("Official" badge) and merges them with the user's definitions by id, like the programs module:

- Built-ins cannot be deleted. "Hide for <program>" hides one per program (`localStorage['pc/v2/exams.hidden']`,
  `{ programId: [examId] }`); hidden exams stay in the registry, so recorded passes keep granting.
- "Edit a copy" saves a user definition with the same id (it overrides the official one, badge "Edited
  copy", source kind becomes `user`); "Restore official" removes that override.
- `BUILTIN_EXAMS` in `src/core/exams.js` stays empty on purpose: data lives in JSON, not in code.

### Adding next semester's convocatoria

Append a session to each exam's `sessions` in `data/uasd/exams.json` (and, if the notice changed them, the
`fee`, `deadlines` and the notice `source`: add the new image under `data/uasd/sources/`). Only
`data/<university>/exams.json` is read per university folder, so new exams go into that same file. Past sessions are labelled
"Past" at runtime using the real current date; no data change is needed when a date goes by.

## Data formats

Definition (`pensum-comparator/exam@2`; `exam@1` definitions are still accepted and normalized to @2 -
all @2 fields are optional additions, so nothing breaks):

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
- `exam@2` fields: `maxScore` (top of the score scale, default 100; recorded scores must be within `0..maxScore`, `minScore` cannot exceed it; `PensumCore.examMaxScore(exam)`); `minScore` (a recorded score below it = "attempted", grants nothing; a pass with no
  score still counts but warns "score not recorded"); `requiresExams: [examId]` (sequential chain: the
  listed exams must be passed first, transitively; otherwise nothing is granted and the exam shows
  "requires X first"); `eligibility: { notes?, blockedIfEnrolledIn?: [code] }` (ADVISORY: the app cannot see
  real enrollment, it only warns when the plan or interest list contains one of those courses);
  `sessions: [{ date: 'YYYY-MM-DD', time?: 'HH:MM', place?, note? }]`; `fee: { amount, currency?, per? }`;
  `deadlines: [{ kind, date, note? }]`; `contact: { email?, note? }`; `mappingConfidence`
  (`official` | `inferred`) and `mappingNote`; `source.file` (repo-relative path of the evidence).
  `validateExams` warns about unknown required exams and `requiresExams` cycles (they never grant).
- `source.kind`: `official`, `student-reported` or `user` (UI badges Official / Student-reported / Mine).
- Share file (`exams@1`, `exams@2` also read): `{ "schema": "pensum-comparator/exams@1", "exams": [...] }` (Data menu: Import / Export
  exam definitions). Imports replace same-id definitions; invalid ones are dropped with errors.
- Storage: `localStorage['pc/v2/exams']` holds the share-file shape. `UI.exams.save()` returns false when storage refuses the write; the view and the import action then show an `exams-save` banner (the definitions stay active for the session). Definitions dropped on load (bad JSON, invalid entries) are listed in `UI.exams.problems`, shown as an `exams-load` banner, and the raw text is kept under `pc/v2/exams.invalid-<ts>`. `setExamPassed`/`clearExamPassed` match records by trimmed `examId`, like the readers, and drop null entries.
- Passed exams live in the progress doc: `doc.exams = [{ examId, passedAt?, score? }]`.

## Core API (`PensumCore`)

`validateExam`, `validateExams`, `examAppliesTo`, `grantedCodes`, `examEntries`, `effectiveCompleted`,
`statusWithExams`, `examLimits`, `setExamPassed`, `clearExamPassed`, `serializeExams`,
`parseExamsFile`, `mergeExams`, `setExamDefs(list, { trustedIds? })` / `getExamDefs` (active registry, filled by the UI), `isInternalExam`, `internalExemptNote`,
`examState` / `examStates` (`none | passed | attempted | locked`, `scoreMissing`), `enrollmentConflicts`,
`upcomingSessions(defs, today?)` and `isPast(session, today?)` (day granularity; `today` is a `YYYY-MM-DD`
string or a `Date`, default now).

`examEntries(program, doc, defs?, ctx?)` returns `{ code, via: 'exam', source: 'exam', examId }` using the
program's own course code. A real passed entry (or equivalent) wins, the first exam granting a course
wins, codes outside the program are skipped. `examLimits` reports unknown/not-applicable exams,
courses granted twice, missing scores for banded exams, attempted / locked exams and credits against the 49% cap (external exams only, see above).

Exams view notes: clearing the score-bands box of an existing exam removes its `levelRule`; requirements are shown for every exam (headed "from the official notice" only for official ones); the score input is bounded by the exam's `maxScore`; the raw copy of invalid stored definitions is kept once per distinct text.

## Integrating with the progress computation

Anything computing the passed set should use `PensumCore.effectiveCompleted(program, doc)` instead of
`doc.completed`; it reads the registry set by `src/ui/exams.js`.
