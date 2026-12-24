# Changelog

## 0.7.0 (2026-12-24)

Safer paid drafts, crawler days in your time zone, and fuller types. There is
no new method. Some types changed, so type-check your code after the update.

Changes that can need an edit:

- `notou.contentArticles.generate` is refused (409, `error`:
  `article_draft_exists`, with the `jobId`) when the saved version already has
  a full draft that is being written, paused, or finished and not applied.
  Send `confirmAnotherDraft: true` to pay for another one.
- A content gap has one opportunity, over the answers of all its engines, where
  it had one for each engine. `notou.contentOpportunities.list` gives each item
  its `engines` and the list its `total`; `engine` is `null` when an opportunity
  has several. Older ids still read, and `get` splits each engine's `answers`
  into `brandAnswers` and `competitorAnswers`.
- `notou.feed.get` (`FeedNote`) has the kind `content_reverted_by_app`: an app
  opened a revert pull request. A `switch` over `kind` that checks it is
  exhaustive needs the new case.
- `notou.prompts.getVisibility` (`PromptVisibility`) has real types where it had
  `Record<string, unknown>`: `google` is a `GooglePromptCheck`, and
  `recommendations` and `runs` name their fields.
- `controlScope` on `ActionMeasurement` is `none`, `site` or `topic`, and the
  plan's `provider` in the credit balance is `manual`, `partner` or `stripe`.
  Both were `string`. The values are the same.
- Types now name fields that the API already returned: `aiSessions` and
  `searchSessions` on `AnalyticsTimeseriesRow`, `aiVisitors` on
  `AnalyticsPageRow`, and one fixed `source` for each channel of
  `OnboardingInstallationStatus`. Code that builds these types by hand must
  add them.

New in the answers:

- Crawler reads take `timezone`: an IANA time zone for their day buckets.
  Without it the days are UTC, as before.
- `notou.agencyClients.list` gives each client `planAvailable`, and its score
  `available`. `false` means the value could not be read this time: a `null`
  plan or score then does not mean "none". One unread client no longer fails
  the whole list.
- `notou.promptRuns.get` returns `diff.changes` (codes with counts, type
  `PromptRunComparison`) and `diffUnavailableCode`. The English sentences stay.
- `notou.contentJobs.list` and `get` say what a job is for: `kind` and
  `subject` (the article or the opportunity, with its title).
- `notou.googleSearches.list` and `get` have `newestCheck`: the day of the
  newest check and whether it completed, failed or still runs. When it is not
  `completed`, the position and the AI Overview are from an older check. Each
  row of `list` also has `measuredOn`, the day its figures are from.
- `githubLink.githubLogin` of `notou.contentDestinations.list` and `get` is the
  login GitHub gave when the link was made or last checked. It is `null` on an
  older link until its next `notou.contentGithub.checkAccess`.
- `notou.googleConnection.connect` returns to the brand's Integrations settings
  when you send no `returnTo`. It returned to `/`.

## 0.6.0 (2026-12-21)

Approving and publishing through the API (decision D-042) and GitHub
publishing with no browser step. Nothing is published without approval: by a
person, or by an AI agent that person allowed to approve and publish.

- Approver operations run with an OAuth `accessToken` whose grant holds
  `approve`, when the member asked for it. An `apiKey` still gets
  `human_approval_required`; a token without `approve` gets
  `insufficient_scope` with `details.requiredScope` `approve`. These were
  person-only before. The 14 operations: `notou.contentArticles.approve`,
  `notou.contentGithub.checkAccess`, `notou.contentDestinations.change`,
  `notou.brandProfileReviews.apply`, and `notou.contentPublications`
  `createPreview`, `approve`, `revoke`, `send`, `cancelSend`, `recover`,
  `previewRevert`, `approveRevert`, `checkRevert` and `revert`. Their doc
  comments carry an "Approver (decision D-042)" note, generated from the
  operation's `x-notou-approver`, in place of "Person only".
- GitHub steps use the destination's GitHub link, made once by a person in
  Settings › Publishing, not a member's 8-hour authorization.
  `notou.contentDestinations.list` and `get` return `githubLink`
  (`PublishingGitHubLink`: `state` `linked` or `needs_link`, `reason`,
  `linkedBy`, `linkedAt`, `githubUserId`, `githubLogin`, `repository`,
  `branch`, `mode`, `authorizationId`). Send `authorizationId` to
  `notou.contentGithub.checkAccess`.
- `notou.contentPublications.lifecycle` returns `sentBy` (`app` with its
  `name`, or `null` for a person's own send, and `member`) on each
  publication.
- `notou.feed.get` (`FeedNote`) has the kind `content_published_by_app`: an app
  sent a publication. A `switch` over `kind` that checks it is exhaustive needs
  the new case: that is why this is a minor release.
- Operation descriptions say the new rules (no 8-hour authorization, who may
  approve). The number of methods does not change (328).
- Operation descriptions are more specific: each says what it reads or
  changes, what it costs, and which error hints to expect.
- Requests send `User-Agent: notou-sdk/0.6.0`.

## 0.5.1 (2026-12-19)

- `NotouApiError.code` can be `agent_allowance_reached` (429): the workspace
  used its monthly agent calls (D-041). The client does not retry it, since the
  allowance resets next month; other 429s are still retried.
- Regenerated operations (328, from 323): `notou.agentActivity.get`
  (`GetAgentActivityOutput`) returns `agentCalls` (`limit`, `used`,
  `resetsAt`), and the usage kinds include `agent_call`. New methods:
  `notou.competitors.getReview`, `startReview` and `check`, and
  `notou.researchPrompts.refreshIdeas` and `dismissIdea`.
- Requests send `User-Agent: notou-sdk/0.5.1`.

## 0.5.0 (2026-12-15)

Adds `@notou.ai/sdk/api`, a typed client for the Notou AI API, apart from the
tracking entry points. The tracking bundles (`browser`, `server`, `next`) do
not change.

- `createNotouApi({ apiKey | accessToken, baseUrl, fetch, timeoutMs,
  maxRetries, maxRetryDelayMs, userAgent, headers })`. `apiKey` defaults to
  `NOTOU_API_KEY` and `baseUrl` to `NOTOU_API_URL`, then `https://notou.ai`.
  Requests send `User-Agent: notou-sdk/0.5.0`.
- `NotouApiError` (`status`, `code`, `message`, `hint`, `docs`, `requestId`,
  `next`, `fields`, `retryAfter`, `details`) for error responses, with a code
  from the status when the server sends none; `NotouApiConnectionError` for
  timeouts and network failures.
- Retries on 429, 500, 502, 503 and 504 with backoff and `Retry-After`; writes
  are retried after a failure only with an `Idempotency-Key`, which every write
  sends by default (overridable per call).
- `paginate` and `paginatePages` for cursor lists, `waitFor` and `runJob` for
  jobs, `lastRateLimit()` and `parseRateLimit` for rate-limit headers.
- One method for each public operation of the API, generated from
  `/openapi.json`: `notou.<resource>.<action>(input, options?)`, with one input
  object (path, query, header and body fields) and the types
  `<OperationId>Input` and `<OperationId>Output`. The six analytics reads keep
  their names (`notou.analytics.overview`, `timeseries`, `traffic`, `pages`,
  `referrers`, `visitors`). The number of methods grows with the API: the
  release notes give it when the package is published.
- A file answer comes back as its bytes: `notou.reports.pdf(…)` returns a
  `Uint8Array` with the PDF exactly as sent (`DownloadReportPdfOutput`), so
  `writeFile("report.pdf", pdf)` saves a working file.
- Server-side only: under the `browser` export condition
  `@notou.ai/sdk/api` resolves to a module that throws on import.
- `waitFor` and `runJob` read the state where each job answer keeps it
  (`status` or `state`, also inside `job` or `run`) and end on `available`,
  `unavailable` and `capped` too, so a content job, a site audit run or an
  editorial review no longer waits until the timeout.
- A write whose body has an `operationKey` (the Content operations) sends it
  as the `Idempotency-Key`; an `idempotencyKey` that differs from it throws a
  `TypeError` before the request.

Release order: publish after the Notou AI API contract (errors with `code`,
`Idempotency-Key` on writes, `RateLimit-*` headers) is on `main`. The client
also works against today's API, whose errors carry only `error`.

## 0.4.0 (2026-11-05)

Virent is now Notou AI. This is the first release as `@notou.ai/sdk`
(previously `@virent.app/sdk`), with no compatibility aliases:

- Exports drop `Virent` for `Notou`: `initVirent` → `initNotou`,
  `resetVirent` → `resetNotou`, `createVirentBotProxy` →
  `createNotouBotProxy`, `VirentBrowserOptions` → `NotouBrowserOptions`, and so
  on.
- The default endpoint is `https://notou.ai`. Environment variables are
  `NOTOU_*` (`NOTOU_INGEST_SECRET`, `NOTOU_SITE_ID`, …).
- Proxy headers are `notou-proxy-key`, `notou-forwarded-for` and
  `notou-forwarded-country`; the hosted script uses `window.notou`.
- Browser storage keys are `notou:visitor-id`, `notou:session-id` and
  `notou:session-last-seen`, so returning visitors get a new ID once.

Behavior changes for browser collection, all opt-in or additive:

- Do Not Track is honored only with `respectDoNotTrack: true` (hosted script:
  `data-respect-do-not-track="true"`). Installations that relied on the
  previous default-on behavior must set it explicitly.
- Pageviews requested while consent is `pending` (at most five) are sent once
  consent becomes `granted` and discarded on `denied`. `pageview()` returns
  `queued: true` when held.
- `initVirent` compares options by value for plain values and by identity for
  functions and objects; equivalent re-initialization reuses the client and
  different options log a warning.
- `@virent.app/sdk/server` and `@virent.app/sdk/next` resolve to a throwing
  module under the `browser` export condition, so client bundles cannot include
  the server secret.
- Ingest requests report the adapter and version (`sdk` body field for the
  browser client, `x-virent-sdk` header for the crawler tracker). Older Virent
  servers ignore both.
- The built-in taxonomy classifies `PetalBot` and `Applebot` as search
  indexers (`isAiCrawler: false`), so `trackMode: "ai-crawlers"` no longer
  sends them. `BotCrawlerType` adds `seo_tool`, `scraper` and `monitoring`.
- With a first-party ingest endpoint such as `/_vr/v1/ingest/batch`, the
  derived identify and goal endpoints keep the `/_vr` prefix instead of
  dropping it.

## 0.3.1 (prepared, not published)

`createVirentBotTracker` (and `createVirentBotProxy`, which uses it) gives up
on the ingest request after 5 seconds instead of waiting for the platform's
fetch limit. In Next.js proxies tracking runs in `waitUntil`, so a stalled
request kept the invocation open. Set `timeoutMs` to change the limit.

## 0.3.0 (prepared, not published)

Adds `createVirentAnalyticsProxy` to `@virent.app/sdk/next`: a catch-all route
handler that serves the browser script and relays its events from the site's
own domain, so privacy tools that block third-party analytics hosts no longer
drop visits. With the site's secret `writeKey`, it forwards the visitor IP and
country, which Virent trusts only for that website. Requires the matching
Virent ingest release (`x-virent-proxy-key` support) to be deployed first.

Release order:

1. Deploy Virent with first-party proxy support.
2. Build/test and publish SDK 0.3.0 through the public SDK release process.
3. Add the route and script change to the consumer and compare visit counts
   against a reference (for Quantum, Vercel Web Analytics).

## 0.2.0 (prepared, not published)

Behavior change: omitting `trackMode` forwards eligible GET/HEAD page requests
for Virent's central classification. The previous default filtered bots locally.
Explicit `bots` and `ai-crawlers` remain available, but can miss new identifiers.

Privacy protections now apply in every mode: strip query strings, URL fragments
and credentials, referrers, city/region and non-allowlisted headers. Never collect
request bodies, cookies or authorization. Assets and internal paths are excluded.
Country and page pathname remain; configure your framework matcher to exclude
private paths whose names contain sensitive information.

Existing applications should upgrade the SDK and remove their custom telemetry
sanitizer and explicit `trackMode`. Preserve locale routing and background
execution. For Quantum retain the stage endpoint configuration.

Release order:

1. Deploy Virent's central classifier and inbound sanitization.
2. Build/test and publish SDK 0.2.0 through the public SDK release process.
3. Upgrade the consumer's package and lockfile to 0.2.0.
4. Remove the workaround only after the installed version is verified.
5. Verify an accepted ingest receipt, not just the website HTTP status.

No registry/token npm publication is performed by building or packing this source.
