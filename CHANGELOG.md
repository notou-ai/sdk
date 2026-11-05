# Changelog

## 0.4.0 (prepared, not published)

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
