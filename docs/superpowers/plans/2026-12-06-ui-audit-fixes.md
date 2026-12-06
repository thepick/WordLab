# WordLab UI audit fixes implementation plan

> Execute inline with the executing-plans workflow. The user authorized fixing, testing, and deploying all six findings.

**Goal:** Fix the six findings in this chat's December 6 UI audit without changing saved lesson data or publication rules.

**Architecture:** Reuse native dialogs and existing responsive CSS. Keep changes in page markup, app handlers, teacher rendering, and styles. Generate all distribution pages together.

**Tech stack:** Browser HTML/CSS/JavaScript, Node tests, existing Cloudflare Wrangler.

**Spec:** The six prioritized findings in the audit report delivered in this chat.

## Constraints

- Preserve accounts, lessons, public links, recordings, progress, explicit publication, Worker bindings, migration identity, and credentials.
- No dependencies or unrelated refactoring.
- Keep desktop Share aside; show the Share jump only when the workspace stacks.
- Keep every blocker action and its stale-state checks, including expanded overflow.

## Execution

- [x] Inspect current source, callers, tests, responsive/container conditions, and canonical branch.
- [x] Obtain DeepSeek plan review before implementation.
- [x] Add regressions and observe missing modal, mobile Share, and bounded blocker behavior fail.
- [x] Convert pause to native modal with consistent close/cancel handling.
- [x] Add field-border tokens with measured contrast and spacing above Import.
- [x] Add stacked-layout Share jump with heading focus.
- [x] Add blocker counts, five-word previews, expandable remaining links, and correct guidance.
- [x] Build; run targeted and full tests; inspect synthetic rendered behavior.
- [x] Obtain independent native and DeepSeek completed-code review; resolve confirmed findings.
- [ ] Commit/push tested canonical tree, stage clean checkout, deploy existing WordLab config, and verify live assets/API and changed UI.

## Review focus

Check pause state/focus and Escape; contrast in both themes; Share visibility under viewport and container breakpoints; overflow blocker stale-state guards; generated teacher/student/offline consistency.

## Evidence ledger

- Baseline HEAD and fetched canonical branch: 2a8265311c43e81f1d561e8b0b22f5a62a947b88, clean checkout.
- DeepSeek plan review: no findings; execution and rendered behavior still require primary checks.
- Red tests recorded in the chat workspace work/fixes-red.log.
- Native review found blocker disclosures collapsing on polling. A failing regression confirmed it; unchanged content now retains DOM, and changed groups preserve expansion and focused words.
- Rendered checks: Share visible at 390 and 768 CSS pixels and at the 1100-pixel container-driven stacked layout, hidden at the 1440-pixel desktop layout. Narrow 320-pixel Share jump focuses its heading below the sticky controls without horizontal overflow.
- Import gaps: 12 CSS pixels above and 16 below. Computed field borders have contrast 3.73:1 in light mode and 4.52:1 in dark mode (rounded to two decimals).
- Native dialog tests and browser checks cover forward/reverse Tab from boundary controls and from the dialog root, Escape resume, and saved-session reload. Explicit root/boundary wrapping was added after browser evidence.
- DeepSeek's small-group hidden-link claim was rejected: only links after index 4 enter overflow and the disclosure is attached only for more than five words. Browser inspection confirmed three visible links and no disclosure for a three-word group. Its root-focus concern was confirmed and fixed. Its hypothetical unhandled-close concern has no reachable close path in the inspected code; all current exits use the common close handler or prevented cancel/resume.
- Final release verification and deployment receipt will be recorded in this chat's outputs, leaving the tested source tree unchanged after commit.
