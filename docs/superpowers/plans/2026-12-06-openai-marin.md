# OpenAI and Marin implementation plan

**Goal:** Use direct OpenAI for new WordLab vocabulary/sentences and Marin recordings, then deploy the tested release.

**Architecture:** GPT-6 Luna supplies strict structured vocabulary through Responses. GPT-Realtime-2.1 mini supplies Marin PCM audio through a server-side WebSocket. Existing teacher isolation, approved-content reuse, explicit publishing, and stored audio remain intact.

**Constraints:** Preserve Durable Object/R2 identities, secrets, existing sets and links. Do not regenerate existing ready recordings on deployment. Never expose keys or route invited teachers through the owner's key. No new dependencies. Audio limit 2 MiB including WAV header, 35-second total deadline, 1,000 output tokens; accept only response.done/completed with the requested model/voice and a speech signal.

**Review:** DeepSeek reviewed the proposal. Confirmed checks added below. Its UI inspection concern is resolved by inspecting configured status only, never the credential value. Existing approved text remains reusable without being relabeled as newly generated OpenAI output.

- [x] Implement and test direct OpenAI adapters. Exercise structured output, auth/credit errors, bounded WebSocket messages/audio, wrong model/voice, incomplete/quiet audio, and connection closure. Classify post-response.create interruption as dictation_uncertain; no automatic paid replay.
- [x] Add encrypted openai teacher credentials and owner OPENAI_API_KEY fallback. Test that invited teachers without keys cannot dispatch using owner/other-teacher credentials. Preserve explicit deletion and revision checks. Legacy stored credentials remain untouched; OpenRouter still funds Gemini extraction only.
- [x] Wire new audio identity into cache/queues. Preserve unchanged ready clips in existing sets and imported audio. Newly generated clips and cross-set reuse use the exact OpenAI/model/Marin tuple. Test explicit retry and queue non-replay of uncertain/silent failures.
- [x] Replace teacher key controls with OpenAI setup and Marin copy. Explain that each invited teacher needs their own OpenAI key. Preserve labels on existing Paul clips. Update tests and documentation.
- [x] Build/check/test and bundle using installed Wrangler. Independently review actual final code, correct confirmed findings, and recheck affected tests.
- [x] Privately set the owner's OpenAI Worker secret through stdin using the existing local credential. Record CLI version and nonsecret success only.
- [x] Commit/push the tested canonical release, stage that clean tree, deploy with worker/wrangler.wordlab.jsonc, and run verify-live. Exercise a small synthetic private generation and speech request, without publishing or regenerating student sets.

Baseline: origin/feature/vocabulary-engine 55fa258, isolated branch feat/openai-marin. Production has newer interface changes than the older spelling worktree; this work starts from the latest canonical release.

Review resolution: native review identified the concurrent version/cache edge; fixed and regression-tested. DeepSeek identified loose saved cache-key validation; the cache tuple now must match the exact prompt skill/text, with a failing-then-passing regression. Its claimed owner-key leak is disproved by the explicit object-property override and missing-tenant-key test. Conservative pre-dispatch crash markers, post-dispatch throttling, and close-before-response.done remain manual-retry cases by design; they prevent uncertain paid replay and reject unconfirmed output.

Verification: Wrangler 4.125.0 bundle passed. The final merged suite passes 489 tests, including the newer Import Set layout fix at 78990ca. Owner OPENAI_API_KEY was privately provisioned through CLI stdin; no credential is committed. Deployment and live pilot follow below.

Released 2026-12-06 (Asia/Bangkok): commit 224f7b3 pushed to the canonical branch; Cloudflare version 06363b24-6cb7-4dde-a1d9-f8d297ac4911 deployed. Live verification confirms teacher/student/offline assets match build 42ae5003072f and API health passes. Authenticated browser pilot created only the private synthetic set “OpenAI Marin verification — private” with fragile. Direct OpenAI generated “The fragile glass cup broke when it fell.”; its word–sentence–word recording became ready, and Listen was exercised without a UI error. No student link was created. The test set remains available for Michael to listen to; no bulk recordings were regenerated. This verifies generation and playback controls, not every word's future pronunciation.
