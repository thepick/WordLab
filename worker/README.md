# WordLab vocabulary service

The Worker serves the existing static site. One SQLite-backed Durable Object stores approved packs, privately scoped drafts, class access, quota counters and in-flight reservations. The frontend keeps the learner's lists, practice history, mastery and assessments on the learner's device. Provider requests contain the target words and generation settings. Teacher-only context should contain textbook material with personal information removed.

## Local checks

From the repository root, run the Node 24 test suite. It uses a temporary SQLite database per test, with simulated provider responses.

~~~sh
node --test worker/service.test.mjs
~~~

From this directory, use Wrangler 4 to bundle or start the Worker locally. These commands use the checked-in SQLite configuration.

~~~sh
npx wrangler deploy --dry-run --outdir .wrangler/bundle
npx wrangler dev --local --ip 127.0.0.1
~~~

For local login testing, define distinct dummy values of at least 32 characters in the ignored .dev.vars file. Add the exact local website origin to ALLOWED_ORIGINS when testing browser requests. To test teacher generation with a dedicated development key, set the same flags described below once the development account's free tier is confirmed. The checked-in settings leave provider calls and student generation disabled.

## Production setup

### Terms and audio workspace

Teachers prepare terms, review compact recording rows, then explicitly create or update a student link. Vocabulary generation and pictures remain optional. Direct audio editing retains canonical spelling separately from pronunciation wording. The displayed recording state matches both the prompt key and exact current speech text.

Teacher `POST /generate` accepts optional `purpose: "spelling"`. These jobs use the existing authenticated queue, limits, idempotency, retry, and recovery rules, but request only a sentence per word and bypass vocabulary cache entries. Job details retain the purpose. Validated results carry `vocabulary: null` and `spelling`; the client fills only missing spelling sentences without replacing vocabulary, images, or teacher pronunciation edits. Omitting the purpose retains vocabulary generation. Students and regeneration requests cannot select a purpose.

Private saves continue preparing missing paid Marin recordings; unchanged exact recordings are reused. Browsing the workspace and listening to existing recordings do not request new synthesis. The interface never publishes private edits automatically.

### Invited teachers and personal provider keys

The WordLab deployment enables teacher vocabulary drafting (`AI_ENABLED=true`) and leaves student generation disabled. An owner can pause drafting in the operator settings. To stop all future provider calls at deployment, set both `AI_ENABLED` and `AUDIO_ENABLED` to false. Calls already accepted by a provider cannot be recalled.

Before teachers save keys, configure `TEACHER_KEY_ENCRYPTION_SECRET` as a Cloudflare Worker secret with at least 32 securely generated characters. Keep it distinct from `SESSION_SIGNING_SECRET` and `ADMIN_AUTH_SECRET`. Use the already installed Wrangler command with `--config wrangler.wordlab.jsonc` to set it; do not put its value in a command, source file, or shared log. Back up the encryption secret securely. Changing or losing it makes saved keys unreadable: profiles report `reconnect` and teachers must enter their keys again. There is no automatic migration across encryption secrets.

The existing owner password and operator bearer secret retain administrator access and ownership of legacy packs. The owner creates invitations in the teacher account panel and copies each link manually. Invitations expire after seven days, can be revoked, and can be redeemed once. Teachers choose a unique case-insensitive username and a password of at least 12 characters. Passwords are stored with a random salt and PBKDF2-SHA-256 (100,000 iterations). Teacher sessions last seven days; revoking a teacher invalidates their sessions, cancels pending text jobs, and stops future audio calls. Published student links remain readable after teacher revocation.

Provider keys are encrypted with AES-GCM and authenticated against the stable teacher ID and provider name. Keys are never included in profile responses, packs, jobs, exports, or student links. Ordinary teachers only use their own keys. The host can decrypt those keys for requests and remains responsible for hosting and storage costs. Key replacement, deletion, settings changes, revocation, and set changes are checked again before accepting an in-flight result.

The owner can also replace, remove, and test keys in the account panel. Until a provider is explicitly configured there, the owner's legacy environment key remains its default. Explicitly deleting an owner provider key disables it and does not restore the environment key. Encrypted owner configuration uses the same encryption secret as invited teachers.

Saved/decryptable key status does not prove provider authentication. OpenAI authentication is checked with unbilled `GET /v1/models`; legacy API clients may also receive Groq/OpenRouter connection statuses. The result is `connected`, `missing`, `invalid`, or `unavailable` without provider response details. It generates no text or audio and makes no paid validation requests.

Private saves automatically queue missing word, full-example, and blank-question WAVs. Cache entries are scoped to teacher and exact spoken text, prompt kind, provider, model, and voice; reordering a set reuses matching clips. Save requests use `{pack, expectedVersion}`: send 0 for a new set and the last server version for an edit. Changed content also requires an increased `pack.version`; identical same-version saves are idempotent. A stale `expectedVersion` returns 409 even if the proposed version jumps ahead. Failed recordings remain visible and can be retried. Invalid or missing keys pause the remaining recordings; replacing a key resumes recoverable failures while preserving successful clips and daily charges. Deleting a private set removes its queue and cannot resurrect an in-flight result; it preserves already published links and recordings.

New publications backed by private sets require every recording for the selected mode and carry `preparedAudio:true`. A spelling share excludes unapproved vocabulary. Existing packs without this flag retain their previous playback behavior. Publishing copies only recordings matching the saved snapshot; student playback never generates a provider request.

New sentences and vocabulary use direct OpenAI Responses with `gpt-6-luna`. New recordings use OpenAI Realtime `gpt-realtime-2.1-mini` with voice `marin`. Set `OPENAI_ENABLED=true` and provision the owner's `OPENAI_API_KEY` Worker secret. Invited teachers need their own encrypted OpenAI key. An explicit owner key deletion disables environment fallback. Word extraction from text files, screenshots, or pasted text also uses direct OpenAI and the same teacher-owned key and credits. The extraction source is sent to OpenAI for analysis, is not saved with the set, and each retry can incur another charge. Invited teachers never fall back to the owner's key. Legacy credentials remain encrypted and stored. Teachers can configure their own OpenRouter backup key without deleting existing keys. A verified direct OpenAI billing-exhaustion rejection permits automatic backup using OpenAI GPT-6 Luna for text/extraction and OpenAI Alloy for new audio; ordinary rate limits, authentication failures, timeouts, and ambiguous results do not switch providers. Backup is enabled by default but needs a key. Existing audio keeps its recorded provider and voice.

`AUDIO_ENABLED=true` enables new audio independently of the drafting pause. Existing recordings remain playable when it is disabled. New 24 kHz mono PCM output is checked for completion and a speech signal, bounded to 2 MiB including its WAV header, with a 35-second deadline. Existing ready private clips and published WAVs retain their original provider and voice. New cross-set cache reuse requires the exact teacher, prompt, OpenAI model, and Marin tuple. No bulk replacement runs on deployment.

Each dispatched speech request is counted in daily usage. WordLab imposes no application daily speech cap; provider billing and limits still apply. Missing keys fail before dispatch. Interrupted or unconfirmed paid requests require explicit **Retry failed recordings**; queue restarts and key replacement do not automatically replay them. Pre-dispatch throttling can retry automatically. Private version changes retain completed exact audio without another paid call. The test suite uses simulated providers; deployment verification exercises small synthetic requests separately.

Teacher preferences are private grade presets. `GET /teacher/preferences` returns `{presets:{"3":settings,...,"12":settings}}`; unsaved grades are computed with the grade as reading level, one practice sentence, one example sentence, original spelling dialect, ESL/distractors/explanations/reuse enabled, and empty context/sense. `PUT /teacher/preferences` accepts `{grade,settings}` for grades 3 through 12, merges supplied fields with the selected grade's latest preset or defaults, validates the result, and rejects nonempty context or sense. It writes only the selected preset into the current account record without changing credentials or their revision.

Private set saves optionally accept `generationSettings`, returned alongside the pack and audio status. Context and sense belong to this set metadata, not grade presets or the public pack format. Omitting metadata retains its previous value. Changing settings requires a higher pack version and matching `expectedVersion`; identical retries remain idempotent. These metadata edits preserve existing matching audio.

OpenAI interfaces: [Responses](https://platform.openai.com/docs/api-reference/responses), [Realtime WebSocket](https://platform.openai.com/docs/guides/realtime-websocket). The legacy setup below documents the earlier deployment; the current combined deployment uses `OPENAI_ENABLED=true` and `OPENAI_API_KEY` for text, speech, and extraction.

### Legacy operator setup

The `wrangler.wordlab.jsonc` configuration connects the WordLab website and API to the same custom domain. Use `node scripts/build.cjs --stage` from the repository root before deploying it. Run the deployment and secret commands below from `worker/` with `--config wrangler.wordlab.jsonc` for that combined deployment. The default Wrangler configuration runs the API separately.

1. Choose a Cloudflare Workers Free account and the approved Worker name. The SQLite migration in wrangler.jsonc creates the vocabulary coordinator. Keep its class name and singleton name stable to retain published packs and job data.
2. Create a dedicated Groq Free organization or project for WordLab. Use distinct development and production keys. Confirm the plan, keep it out of any organization with paid usage enabled, and enable Zero Data Retention where available. Groq uses the same inference endpoint across plans, so the operator's account confirmation is required before the project flag is enabled. [Groq rate limits](https://console.groq.com/docs/rate-limits), [Groq data controls](https://console.groq.com/docs/your-data), [Cloudflare Durable Object pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/)
3. Deploy the baseline Worker with AI_ENABLED, STUDENT_AI_ENABLED and both provider confirmation flags set to false. Set ADMIN_AUTH_SECRET and SESSION_SIGNING_SECRET to separate securely generated values of at least 32 characters using Worker secrets. Upload the dedicated GROQ_API_KEY as a Worker secret when the free account is verified. For example, from this directory:

   ~~~sh
   npx wrangler deploy
   npx wrangler secret put ADMIN_AUTH_SECRET
   npx wrangler secret put SESSION_SIGNING_SECRET
   npx wrangler secret put GROQ_API_KEY
   ~~~

4. Add only the exact frontend origins you control to ALLOWED_ORIGINS. The checked-in origins are the planned WordLab site and the original Spelling Coach site. Use the workers.dev URL during testing. Set the frontend's service origin to the verified Worker URL, or configure the approved API custom domain when ready. Confirm /api/health, /api/config, teacher sign-in, private pack access and a public pack preview before enabling generation.
5. Set GROQ_FREE_TIER_CONFIRMED and AI_ENABLED to true after confirmation. The initial Groq model order is GPT-OSS 120B, GPT-OSS 20B and Qwen 3.8 27B. Override it with the GROQ_MODELS environment variable or teacher settings using the supported model IDs only. Keep STUDENT_AI_ENABLED false until the school and provider explicitly approve student-initiated generation. [Groq service agreement](https://console.groq.com/docs/legal/services-agreement), [Groq structured outputs](https://console.groq.com/docs/structured-outputs), [OpenRouter terms](https://openrouter.ai/terms/)
6. If you decide to enable teacher-only OpenRouter fallback, verify a zero-cost endpoint and approved provider first. Configure OPENROUTER_API_KEY as a Worker secret, OPENROUTER_FREE_TIER_CONFIRMED as true, OPENROUTER_FREE_MODEL as an approved GPT-OSS :free variant and OPENROUTER_APPROVED_PROVIDER as the provider slug. The request enforces the provider allowlist and a zero-price ceiling. [OpenRouter provider selection](https://learn.openrouter.ai/courses/control-routing/provider-selection)
7. Run a teacher-only pilot with the actual vocabulary samples. Record validity, instructional quality, latency, token consumption and 429 behavior across the candidate models and available batch sizes. Verify a 200-word job and a repeated approved-cache request against the deployed service, and record any free-plan limit reached. Teacher approval is required before classroom sharing.

Set AUDIO_ENABLED to true and connect an OpenRouter key to enable teacher-only Paul preparation while leaving AI_ENABLED and STUDENT_AI_ENABLED false. For deploy-time shutdown of all provider calls, set both AI_ENABLED and AUDIO_ENABLED to false. An inference already accepted by a provider can finish. Local practice and saved pack audio operate independently.

Changing ADMIN_AUTH_SECRET blocks the old credential from creating new teacher sessions. Changing SESSION_SIGNING_SECRET immediately invalidates signed sessions and existing class codes. Rotate each class code afterward. Store both secrets outside the repository and use a password manager for the teacher credential.

## API

Every path below starts with /api. Send a JSON body where specified. Signed teacher and classroom sessions use Authorization: Bearer <token>. CLI automation can authenticate with the teacher secret as its bearer; browser tools exchange it for a seven-day site owner token. Classroom tokens remain limited to two hours or the classroom expiration, whichever comes first. An optional Idempotency-Key on generation and regeneration requests safely returns the same job when the request is repeated.

| Method and path | Purpose |
| --- | --- |
| GET /health | Basic availability and API version |
| GET /config | Read public feature flags, input limits and defaults |
| POST /admin/access | Exchange a teacher secret for a signed session |
| POST /teacher/login | Sign in an invited teacher with username and password |
| POST /teacher/accept | Redeem a single-use invitation and choose teacher credentials |
| GET /teacher/profile | Read stable identity, effective key presence, settings and feature availability |
| PUT /teacher/keys | Replace or explicitly remove encrypted OpenAI/direct and OpenRouter/backup keys; omitted credentials remain unchanged |
| GET or PUT /teacher/usage | Read own usage estimates/routing or save backup preference and optional manual Billing checkpoint |
| POST /teacher/usage/direct | Manually override the automatic direct-recheck schedule by clearing this teacher's exhaustion signal without a paid probe |
| GET or PUT /teacher/preferences | Read or update private grade 3-12 generation presets |
| POST /teacher/testkeys | Check effective keys using unbilled provider authentication endpoints |
| GET or POST /teacher/sets | List full owned private sets or save a versioned pack and queue missing recordings |
| GET or DELETE /teacher/sets/{id} | Load or delete an owned private set; published links are preserved |
| POST /teacher/sets/{id}/retry | Retry only recordings that are not ready |
| GET /teacher/sets/{id}/audio/{prompt} | Authenticated playback of a current owned manifest recording |
| GET or POST /admin/invitations | Owner-only invitation listing and issuance |
| POST /admin/revokeinvite | Owner-only invitation revocation |
| GET /admin/teachers | Owner-only account listing without credentials |
| POST /admin/revoketeacher | Owner-only teacher revocation |
| POST /access | Exchange a classroom code for a signed session. Supply the previousToken from the same class to reopen the session's private jobs after expiry. |
| POST /generate | Create a job with words and settings |
| POST /regenerate | Regenerate a word or selected definition, examples, distractors or cloze question |
| GET /jobs/{id} | Read completed words, failures and pending counts |
| POST /jobs/{id}/{step,pause,resume,cancel} | Work on one batch or change job state |
| GET /packs/{id} | Read the current pack, its published practice settings and the saved audio manifest if authorized |
| GET /packs/{id}/audio/{version}/{prompt} | Play a saved WAV with the same access as the pack |
| POST /admin/publish | Publish an approved pack with public, class or private visibility |
| GET /admin/packs | List pack summaries |
| GET or POST /admin/classes | List, create, revoke or rotate classroom codes |
| POST /admin/dictation | Generate a Marin WAV from a teacher-provided sentence using the exact target word |
| POST /admin/packaudio | Prepare and save a Marin WAV for a prompt from the published pack |
| GET /admin/usage | Read UTC-day usage, cache counts and recent jobs |
| PUT /admin/settings | Set generationEnabled or the ordered groqModels allowlist |
| DELETE /admin/cache?word={word} | Remove cached versions of a word |

### Version changes

Older clients can omit the generation target. Updated clients send it when the server advertises `generationTarget`. During a text dispatch the stored job carries a pause the older Worker recognizes. The current Worker reports processing while the matching lease is active. A confirmed result clears the temporary pause. An unknown result requires a conscious retry.

Picture submissions use `missingOnly` to distinguish ordinary requests from deliberate replacements. When replacing a pending or uncertain result, send the ID the teacher reviewed as `reviewJobId`. If a newer request was unconfirmed, use its `uncertainJobId` for the retry while leaving the earlier candidate available for approval. A mismatch requires a fresh review.

Before an image-bearing save or publication, a Worker instance checks that owner's prior generated images for missing study-only rules. Only affirmative restrictions are written to the existing rule table. This recovers an interrupted approval from the previous Worker. Those restrictions remain after reverting application code.

### Queue and review consistency

The alarm runs picture generation, recording queues and due image cleanup independently. `scheduleNextWork()` schedules the earliest due time and persists the next cleanup deadline. An uncertain private recording requires an explicit cost confirmation on the retry request (`?confirmCost=1`). A recording already in flight cannot be retried.

Set-scoped picture job lists include `reviews` alongside the 30 newest jobs. Each review contains a job ID and an entry with a status. Check the current review before offering approval. Expiration uses the job creation time plus 30 days. The independent seven-day minimum age applies to cleanup eligibility. Active imports, private sets, published sets and protected candidates keep their files. An interrupted deletion remains marked until object removal succeeds.

Generation jobs checkpoint each valid batch. The optional teacher generation field `target` binds the request to a set alongside its words and settings. An unsent claim can be reclaimed. Unconfirmed dispatches and incomplete transport responses put the job on hold for an explicit decision. A verified partial result can use smaller batches for missing items. Use resume after a pause and regenerate for a failed item after a job completes. Jobs remain available for seven days. Reservations limit free provider calls to two concurrent requests, 200 calls per UTC day and a 150,000-token budget. An ambiguous provider failure retains the conservative reservation for that day.

An approved pack can contain spelling-only words alongside approved vocabulary. Publishing a changed pack requires a higher version. A public pack can be reused by generation when the publish request includes cacheSettings matching its content and the teacher confirms the content is generic. Context-specific jobs and unapproved drafts stay out of the shared cache. Approved content is reused per word and context; a fully cached list consumes no provider calls. When regenerating a single cloze question, the service sends only the information needed to replace that question and preserves the prior question ID.

The local test suite exercises simulated inference, retry delays and a 200-word job. Live OpenAI output, physical devices, account billing settings and production Cloudflare CPU and storage usage require deployment and pilot checks. The Groq/OpenRouter operator instructions above are historical.
## Image storage

### Optional generated pictures

Teacher-only `/api/teacher/pictures/config` and `/api/teacher/pictures/jobs` use direct OpenAI first with OpenAI-only OpenRouter backup after confirmed credit exhaustion. The configured models are exported from `picture-provider.mjs`; the existing teacher-scoped exhaustion/recheck and backup preference also apply to pictures. Invited teachers use their own encrypted OpenAI key and optional OpenRouter backup. The owner can use the existing `OPENAI_API_KEY` and optional `OPENROUTER_API_KEY` Worker secrets unless an explicit personal-key override/removal is saved. `PICTURE_GENERATION_ENABLED=false` pauses new picture calls without removing stored images.

Start a picture job with `POST /api/teacher/pictures/jobs` and `{setId, expectedVersion}` to queue every word missing a picture. Include `replaceWords` to generate only those words and `feedback` to guide a replacement. WordLab does not impose a daily picture quota or require a per-job credit allowance. Older clients may still send `maxPictures` or `maxCostUsd`. The worker validates and honors either explicit limit, using an estimate for the credit allowance. Owner storage is checked against the bytes of each generated candidate. Set storage is checked when a picture is approved.

Picture jobs persist in the existing coordinator's SQLite storage and share its alarm scheduler. Each paid stage is recorded before dispatch. Interrupted stages become uncertain and are never automatically replayed. Cancel stops unsent calls; an already accepted provider request can still be charged. Reported usage receipts appear under `pictures_*` in the existing usage ledger; missing receipts remain unknown.

The saved primary vocabulary example anchors the scene by default. Without a vocabulary example, the planner creates an original scene from the intended definition and textbook context, without buying sentences or reusing a spelling sentence. Ambiguous meanings stop for clarification. Exact supported fractions, equivalent fractions, and count comparisons use controlled raster rendering; unsupported exact diagrams stop rather than guess. A separate vision model checks actual artwork, answer leakage, and sentence alignment. Teacher approval remains necessary.

Candidates are stored privately and cannot change a set until approved. Approval uses the saved entry revision and preserves concurrent job actions. Publishing stays explicit. Hidden picture references are omitted from the updated student snapshot; private backups retain teacher artwork. Previously downloaded/published copies cannot be recalled. Existing imported pictures remain supported. Generated PNGs are normalized server-side; unsupported or oversized JPEG output fails safely.

`node scripts/check-picture-generation.mjs --paid` is a deliberate paid pilot, requiring a process-local `OPENROUTER_API_KEY` and `WORDLAB_CHECK_OUTPUT`. It is never run by tests or deployment. `scripts/check-pictures.mjs` exercises the teacher workflow with a synthetic provider and isolated in-memory data.

The WordLab deployment uses a private R2 bucket named `wordlab-images`, bound as `WORDLAB_IMAGES` in `wrangler.wordlab.jsonc`. Provision the bucket in the existing Cloudflare account before deploying this configuration:

```sh
wrangler r2 bucket create wordlab-images
wrangler deploy --config worker/wrangler.wordlab.jsonc
```

Keep the bucket private. Browser requests pass through authenticated WordLab routes; no R2 browser keys or public bucket URL are needed. Public assignment images are shareable through their published pack; class images require the pack's class authorization. Responses use `no-store` and bearer tokens are never placed in image URLs.

`IMAGE_IMPORTS_ENABLED=false` prevents new image uploads while retaining access to existing images and compatible packs. `IMAGE_OWNER_QUOTA_MB` defaults to 250. The service exposes `packFormats: [1,2]` and `imagesEnabled` in `/api/config`. Version 1 packs stay readable; version 2 adds image references, entry IDs, prompt preferences, and image display settings. Image bytes are never put in pack JSON or localStorage.

Images use owner-scoped immutable objects. Upload sessions reserve quota, validate hashes, dimensions, format and decoded content, and expire after one day. Raw uploads are bounded separately from JSON requests. The existing Durable Object owns authorization, metadata and references; binary uploads are limited to 1 MB and processed one at a time by the client. A daily alarm cleans abandoned objects after seven days, with reference checks and a deletion state that prevents concurrent attachment. Cleanup rotates its scan so referenced older objects do not starve abandoned ones.

The decoder accepts the browser's normalized JPEG or noninterlaced 8-bit RGB/RGBA PNG output. PNG chunks/CRC, decompressed scanline bounds and filters are checked; JPEG pixels are decoded with explicit resolution/memory bounds. WebP originals are converted in the browser before upload. Neither SVG nor animated images are stored. Prepared speech supports the existing 300-character vocabulary text limit and bounded WAVs up to 2 MB; the manual dictation form retains its 200-character input limit.

Deploy the generated teacher, student and offline pages with the matching Worker. Do not roll back to a server that rejects v2 packs after image sets have been created. Disabling new imports is the safe first response to a media incident. No existing Durable Object binding, identity, migration or secret changes are needed.


### Teacher usage estimates and checkpoint

The additive usage ledger starts at enablement, without backfilling previous requests. `/teacher/usage` is authenticated and scoped to the requesting teacher; it returns UTC today/month/since-enabled estimates, feature/provider breakdowns, requests, reported token totals, unknown-cost attempts, pricing date, settings, and routing state. Integer nanodollars retain small costs; unknown or missing receipts are excluded from the known-cost sum and counted separately. Other applications and provider-organization users are outside its coverage.

`PUT /teacher/usage` accepts partial `{fallbackEnabled, manualBalanceUsd, expiresOn}` settings. `fallbackEnabled` defaults to true. `manualBalanceUsd` is optional, nonnegative USD, at most 1,000,000 with two decimal places; null clears it. Providing an amount intentionally records a new checkpoint, even if unchanged. `expiresOn` is an optional valid `YYYY-MM-DD`, cleared with null. Updating only the backup preference preserves the checkpoint. Remaining credit is explicitly an upper-bound estimate, never the actual provider/grant balance; unknown costs and external/shared usage can make actual balance lower. Expired checkpoints suppress the remaining estimate. No billing-admin key or grant-reading integration is used.


### Automatic direct-credit renewal checks

While direct credits are marked exhausted, the next requested, uncached generation may make a direct trial at most once per hour. No idle or separate background paid probes are scheduled; cached output and student playback do not trigger a trial. The schedule is scoped to the teacher and credential revision. Routing reports `nextDirectCheckAt` (epoch milliseconds or null) and `directRecheckDue`; the teacher panel shows the UTC schedule without a client timer or new setting. An explicit usage refresh also refreshes profile readiness if a direct check is due and this tab still considers generation unavailable. Without an enabled backup, an older blocked tab needs this refresh or a reload after eligibility; it does not refresh itself as time passes.

When available, OpenRouter remains the selected backup until a direct trial succeeds; unavailable routes are not labeled direct merely because a trial is due. Success restores direct routing for all features, with Marin for new direct audio; existing saved clips and published links remain unchanged. A verified renewed billing-exhaustion rejection can retry through Router once. Other failures, including ambiguous paid responses, do not replay that trial through another provider. The manual direct-reset endpoint remains an immediate schedule override with no paid probe, rather than a required step after credits renew.
