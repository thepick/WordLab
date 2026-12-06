# OpenAI word and image extraction implementation plan

**Goal:** All active WordLab AI generation and extraction use Michael's OpenAI credits.

**Architecture:** Keep the existing /teacher/wordlist reviewed-draft endpoint and image validation. Replace OpenRouter Responses with direct OpenAI Responses using gpt-6-luna, inline image/text input and the existing strict extraction schema. The same decrypted per-identity OpenAI credential already funds sentences and Marin. No other paid extraction endpoint exists in the server URL inventory.

**Constraints:** Preserve all sets, published links, ready audio, private review-before-save, tenant isolation, explicit paid consent and existing source bounds. No new dependencies, automatic retries, credential deletion, storage/binding changes or bulk generation. Keep existing owner-only environment fallback and explicit key deletion.

**Source verification:** Official GPT-6 Luna model documentation confirms text/image input and structured outputs. Images/vision Responses documentation confirms inline base64 input_image. Existing live sentence generation has already verified this model/key. Cloudflare guidance requires bounded body reads and keeping credentials in Worker secrets.

**Plan review:** DeepSeek reviewed the plan before implementation. Added explicit direct endpoint, 30-second whole-response timeout, bounded success/error reads, model identity and failure tests. Its encrypted-key concern is resolved by existing accounts.authenticate, which decrypts into identity.credentials and isolates invited teachers. Existing extraction uses Responses already; only provider/model/credential and response hardening change.

- [x] Worker: switch worker/word-list.mjs to https://api.openai.com/v1/responses, gpt-6-luna, store:false, reasoning effort none, max_output_tokens 6000. Retain 20000-character text, image/base64 bounds, ten attempts per fifteen minutes, per-owner single flight, stale revision guards and draft-only output. Bound responses and classify missing/auth/billing/rate/timeout/malformed/refusal/incomplete errors. Test text/image request contract, tenant keys, missing OpenAI despite legacy key, no paid retries and no persistence.
- [x] UI/docs: src/page.html and src/teacher.js use OpenAI-only key controls and setup; remove active OpenRouter fields without deleting stored credentials. Update extraction consent/copy and README guidance; regress payload and removed controls. Keep source processing and editable extraction preview unchanged.
- [x] Build/check/full suite and installed Wrangler bundle. Independently review final diff and verify material findings.
- [x] Fetch canonical branch, incorporate newer work if present, commit/push, stage clean checkout and deploy worker/wrangler.wordlab.jsonc. Verify all live asset hashes/API health and a tiny synthetic text/image extraction. No student content or publication.

Baseline: a00fc59 on feat/openai-marin, clean isolated worktree retained from the preceding provider migration. Existing Worker OpenAI secret needs no change.

Independent checks: native final reviewer found no material issues. DeepSeek also reviewed the final source diff. Its single-flight cleanup and empty-body entries explicitly reported no established bug; the existing finally and safe optional error parsing cover them. Its proposed unhandled abort-promise issue was checked independently with pre-aborted, during-read and after-completion signals; the exact module produced no unhandled rejection and released every single-flight entry. Promise.race installs a rejection handler even if another input wins, and synchronous decode/parse cannot interleave an abort event. No speculative fallback or extra retry was added.

Worker focused tests: 11 pass, including screenshot bytes, per-tenant OpenAI keys/metering, missing OpenAI despite legacy OpenRouter, oversized/malformed/refusal output, error classification, one attempt and body deadline. Frontend focused tests: 109 pass; legacy profile metadata remains intact and key saves submit OpenAI only. Full suite and live pilot are recorded after release.

Released 2026-12-06 (Asia/Bangkok): code commit 3277de0 pushed to canonical branch and deployed as Cloudflare version f1fc1d30-c03a-4766-b948-1305c584dc10. Full final suite: 492 passed, zero failed. Installed Wrangler 4.125.0 bundle passed. verify-live confirms teacher, student and offline assets match build b9e96f5f262a and API health passes.

Live authenticated browser pilot: pasted numbered text and a locally created PNG with the heading “Vocabulary words” and the terms fragile, bookmobile, photosynthesis. Both calls returned exactly those terms in order as editable review drafts. Screenshot preview matched the synthetic fixture. No words were added, no set was created, and no link was published; the test dialog was canceled. The existing OpenAI secret was reused without rotation. This was a small clear-source integration check, not a benchmark of handwriting or difficult scans.
