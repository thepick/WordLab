# Automatic return to direct OpenAI

**Goal:** WordLab resumes direct OpenAI automatically after credits renew, without a manual reset button.

**Architecture:** A single direct trial uses the next actual uncached generation after an hourly cooldown. It is not an additional or background API request. A durable per-teacher/current-OpenAI-revision claim advances the next check before awaiting the provider. Other concurrent work stays on the current backup. Only a confirmed successful direct result clears the exhaustion state and its credit-related audio block.

**Constraints:** No idle polling, scheduled automation, credit-balance API, new credentials/dependencies, data regeneration, or publication changes. Preserve usage receipts, tenant isolation and exact audio cache identities. A known preacceptance credit rejection may use the existing one-time Router fallback; an ambiguous outcome never causes automatic paid replay. Direct Marin resumes for new recordings, existing clips retain their voice.

**Cadence:** One hour after confirmed exhaustion or the last claim, using backend milliseconds (3,600,000 ms). Legacy exhaustion flags use their at timestamp plus one hour. A crash after claiming waits until the next cooldown; it does not immediately repeat the trial. Do not infer grant renewal from a manually entered expiry date. Manual Try direct remains an immediate override.

**Review:** DeepSeek reviewed this plan before implementation and found no material plan issues. Added explicit crash-before-dispatch behavior and claim-token/revision guarding so late success cannot erase newer exhaustion or key changes. Actual grant renewal timing cannot be verified through the existing inference key; the feature detects availability through requested work instead.

- [x] Backend and tests: read-only route status reports nextDirectCheckAt/directRecheckDue. Atomic claim at actual dispatch, never on config/usage reads or cached playback. Confirm success before restoring direct routing; preserve failed/uncertain behavior. Allow eligible direct work when no backup key or backup is disabled, with no readiness-side claim. Test clock boundary, legacy state, concurrency, restart, success/credit/other failure, current-key guard and cache reuse.
- [x] UI/docs and tests: explain automatic next-new-generation return checks, show next check or due status, keep manual button as an override and preserve saved audio. No independent browser timer or account-balance claim.
- [x] Native independent review and DeepSeek completed-code review; correct confirmed findings. Build/check/full suite and Wrangler bundle. Fetch canonical branch, reconcile newer work, commit/push, stage clean tree and deploy correct config. Verify live assets/API and visible status copy; never exhaust actual credits to test a clock boundary.

Baseline 74a10fb, existing isolated worktree; integrated canonical 7625609 before final checks. No external provider or secret change is needed.

Completed-code review: native independent review found and confirmed the legacy public-audio retry gap; it was fixed alongside private preflight and whole-job text pauses. Final native pass found no remaining material issues. DeepSeek review 3c69ceb7-cfed-476b-b631-d298b60624c3 was reconciled against actual code: its chat-completions concern is unreachable for direct OpenAI (requestVocabulary always selects Responses for provider=openai); generatedRecords explicitly handles spelling and only applies regeneration rules when regeneration.previous exists; failed claim tokens stay function-local and no later caller can confirm them; hourly claims cannot overlap within provider deadlines; defer defaults retryAt=0 and reserveBatch stops manualPause. The suggested replay test already passes for whole jobs. No confirmed additional defect from that bounded static review.

Validation: build/check and diff check passed; node --test passed 547/547. Wrangler 4.125.0 bundle dry run passed. No actual credit exhaustion or paid provider probe was performed.

Release: 4e7601b pushed to canonical and deployed as Worker version 31e7a816-accb-4165-b2fc-6682a16388e3. verify-live confirmed teacher/student/offline hashes for build 988228fba485 and API health. Fresh Zen page loaded Teacher sign-in. Authenticated panel visual inspection was limited by locked autofill and detected user input; no existing unsaved tab was reloaded, no credentials changed, no production exhaustion flag was fabricated. Renewal/concurrency/error behavior was verified with controlled clock/provider tests rather than actual credit renewal.
