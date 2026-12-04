# Map view (`src/ui/map.js`, T5u)

View `map` (label "Map", order 20). Semester columns of course cards, prerequisite links drawn on demand,
critical path, credits-by-semester strip, legend, filter chips and an info panel.
Logic is DOM-free and exported on `PensumUI.map` (`buildModel`, `linkSets`, `criticalEdges`, `navigate`,
`filterMatch`, `panelInfo`, `creditsStrip`, `stateOf`, `linkPath`); tests in `tests/map.test.mjs`.

## Layout
- Columns: one per numeric semester, then **Electives** (open elective slots + electives the student has
  touched: passed, planned or failed; untouched electives are hidden, use Plan to browse them), **Other** (courses
  without a numeric semester) and **Thesis**.
- Card: code, importance badge (C/H/M/T), "Optativa" tag on electives, credits, name (2-line clamp, full name in `title`), state icon + text.
  State is never colour only: icon, label, and border pattern (dashed = convalidated, double = exam, hatched = blocked).
- Strip under the columns: passed vs total credits per column (slots count their filled credits).
- Mobile (<720px): columns scroll horizontally with scroll-snap, links hidden, the info panel becomes a bottom sheet.

## States
`passed`, `convalidated`, `exam` (granted by an exam), `available`, `blocked`, `in-plan`, `failed`.
Priority: done > failed (a graded attempt that did not pass) > in-plan > available > blocked.
In-plan = courses of `doc.plan.sections`; if the plan has none, `doc.interested`.
Pass state comes from `ctx.status()` / `ctx.completed()` (exam grants included), never from `doc.completed`.

## Links and highlight
Active course = hovered, else keyboard-focused, else selected. Its ancestors (transitive prerequisites) get a solid
ring and solid curves, descendants a dashed outline and dashed curves, everything else is dimmed. "Show critical
path" (`PensumCore.criticalPath`) rings the chain and draws it in the accent colour when no course is active.
Paths are measured in one read pass after layout and redrawn on resize (ResizeObserver, window resize).
The thesis (`all` rule) has no link; the panel says "All required courses and elective slots".

## Select vs toggle (decision)
Plain click only **selects** (sticky; Esc or click on the empty board clears). State changes need a deliberate action.
Emitted on `ctx.emit('course:activate', payload)`; the marker must act only on `intent === 'toggle'`:

| Gesture | intent |
| --- | --- |
| click | `select` |
| shift+click | `details` |
| double-click, Space, Enter, click on the state icon | `toggle` (keyboard adds `key`) |

Payload: `{ code, shiftKey, altKey, source: 'map', intent, key? }`. Elective-slot cards are selectable but never emit.
Column header button `[data-action="semester-menu"]` (numeric semesters only) emits
`ctx.emit('semester:menu', { semester, codes, anchor })`.

## Mobile bottom sheet (< 720px)
Same breakpoint as the CSS (`matchMedia('(max-width: 719px)')`). Tapping or clicking a card opens the info panel as a
bottom sheet: `role="dialog"` with `aria-modal="false"`, labelled by its heading (the heading id is unique per rebuild and per
map view; `aria-labelledby` is removed when the sheet closes, the `aria-label` still names the aside). It is NOT modal
and does not trap Tab: the map stays usable and Tab leaves the sheet naturally. It shows state, missing groups,
prerequisites, unlocks, and two buttons: **Mark passed** / **Unmark passed** (emits `course:activate` intent `toggle`)
and **Details** (intent `details`, anchored on the button). It closes with the close button, Esc (inside the sheet or on
a card) or a swipe down (>= 70px, only when the sheet is scrolled to the top); closing returns focus to the card.
Opening moves focus to the sheet; after Mark passed the sheet stays on the same course and focus stays on its button
(the deferred focus never steals focus that moved elsewhere and skips a button that was removed again). The card's own
state toggle is a quick action: it neither opens nor closes the sheet and does not move focus. Crossing the 720px
breakpoint (window resize) swaps the sheet and the side panel.
Keyboard selection (Space/arrows) never opens it. On larger screens the same content is the plain side panel.

## Accessibility
`[data-map-grid]` role=grid; columns `[data-semester]` role=row; cards role=gridcell with
`data-code`, `data-state`, `aria-label="CODE name, state, N credits"`, `aria-selected`. Roving tabindex: one card
has `tabindex=0`. Arrows move between visible cards (Left/Right across columns, Up/Down in a column, Home/End).
Space/Enter toggle, Esc clears. Filtered-out cards are dimmed (`opacity .3`), skipped and `aria-hidden` (so low contrast never reaches users); cards dimmed by hover/focus highlighting keep full-contrast text (no opacity). Focus and selection survive re-renders
(kept by code in `ctx.viewState('map')`). Styles are injected once as `<style data-module="map">`, using the shared
CSS variables (light/dark) and honouring `prefers-reduced-motion`.
