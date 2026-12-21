# @notou.ai/sdk

Notou AI SDK for browser-side human analytics, server-side AI crawler
analytics, and a typed client for the Notou AI API.

## Install

```bash
npm install @notou.ai/sdk@^0.6.0
```

Use the documented subpath imports to keep client bundles small:

- `@notou.ai/sdk/browser` for browser analytics.
- `@notou.ai/sdk/server` for framework-independent bot tracking.
- `@notou.ai/sdk/next` for Next.js bot tracking.
- `@notou.ai/sdk/api` for the typed API client (server-side only).

## API Client

`@notou.ai/sdk/api` calls the Notou AI API from a server, a script or an agent.
It has no runtime dependency and needs a `fetch` (Node.js 18 and later have
one).

```ts
import { createNotouApi, isNotouApiError } from "@notou.ai/sdk/api";

const notou = createNotouApi({ apiKey: process.env.NOTOU_API_KEY });

try {
	const pages = await notou.analytics.pages({
		websiteId: "web_...",
		startAt: "2026-12-01T00:00:00Z",
		endAt: "2026-12-08T00:00:00Z",
	});
	console.log(pages, notou.lastRateLimit());
} catch (error) {
	if (isNotouApiError(error)) {
		// code: a stable code; hint: the next step in one sentence.
		console.error(error.status, error.code, error.hint, error.requestId);
	}
	throw error;
}
```

- **Credentials:** `apiKey` (a private API key, `vnt_sk_…`, from
  Settings › API keys; default `NOTOU_API_KEY`) or `accessToken` (an OAuth
  access token, or a function that returns a fresh one). `baseUrl` defaults to
  `NOTOU_API_URL`, then `https://notou.ai`.
- **Errors:** an error response throws `NotouApiError` with `status`, `code`,
  `message`, `hint`, `docs`, `requestId`, `next` (machine-readable next steps),
  `fields` (validation errors) and `details` (extras such as `requiredScope`).
  No response (a timeout or a network failure) throws
  `NotouApiConnectionError`.
- **Retries:** 429, and 500, 502, 503 and 504, are retried twice with backoff
  (`maxRetries`). `Retry-After` wins; a wait longer than `maxRetryDelayMs`
  (60 s) throws at once. A write is retried after a failure only when it
  carries an `Idempotency-Key`.
- **Idempotency:** every `POST`, `PUT`, `PATCH` and `DELETE` sends an
  `Idempotency-Key`, the same on each retry. Pass `{ idempotencyKey: "…" }` to
  choose it, or `false` to send none.
- **Lists:** `notou.paginate(fetchPage, { items: "prompts" })` yields every
  item of a cursor list (`nextCursor`).
- **Jobs:** `notou.waitFor(job, getJob)` polls until the job is done;
  `notou.runJob({ quote, approve, start, get })` quotes, starts with an
  idempotency key and waits.
- **Rate limits:** `notou.lastRateLimit()` returns the limit, the remaining
  requests and the reset time of the last response.
- **Any route:** `notou.request({ method, path, query, body })` and
  `notou.requestWithResponse(...)` (with the status, headers, rate limit and
  `idempotentReplayed`).

Every call takes a last `options` argument: `signal`, `timeoutMs` (default
30 s), `maxRetries`, `headers`, `idempotencyKey` and `requestId`.

### Methods

The client has one method for each public operation of the API, generated from
[`/openapi.json`](https://notou.ai/openapi.json):
`notou.<resource>.<action>(input, options?)`. The resource and the action are
the operation's `x-notou-resource` and `x-notou-action` in camelCase, the same
words as the CLI command `notou <resource> <action>`.

```ts
const prompts = await notou.prompts.list({ websiteId });
const topic = await notou.visibilityTopics.create({
	websiteId,
	name: "AI visibility tools",
	targetBrand: "Acme",
});
await notou.visibilityTopics.update({ id: topic.id, name: "AI tools" });

for await (const domain of notou.paginate(
	(cursor) => notou.visibility.citedDomains({ websiteId, cursor }),
	{ items: "rows" }
)) {
	console.log(domain);
}
```

- `input` is one object with the path, query, header and body fields together
  (a header such as `If-Match` is `ifMatch`). Date fields take a string or a
  `Date`.
- Every operation has its types: `<OperationId>Input` and
  `<OperationId>Output` (for example `ListPromptsInput`), and the shared
  schemas by name (for example `Prompt`). The doc comment of each method gives
  its summary, what it costs and does not do, its path, `operationId`, scope
  and write class.
- An approver operation (approve, publish, revert, the publishing
  destination; decision D-042) runs with an OAuth `accessToken` whose grant
  holds `approve`, when the member asked for it. An API key gets `403`
  `human_approval_required` with a link to the page where a person does it; a
  token without `approve` gets `insufficient_scope` with `requiredScope`
  `approve`. The doc comment of each such method has an "Approver (decision
  D-042)" note. A person-only operation (linking GitHub,
  billing) answers every key and token with that link.
- GitHub publishing: `notou.contentDestinations.list` returns each
  destination's `githubLink` (`state`, `reason`, `authorizationId`, who linked,
  the GitHub account, repository, branch and mode), and
  `notou.contentPublications.lifecycle` returns `sentBy` (`app`, `member`) for
  each publication.
- The ingest operations take a website key, not an API key: use
  `@notou.ai/sdk/server` and `@notou.ai/sdk/browser` for them.

## Browser Tracking

```ts
import {
	identify,
	initNotou,
	trackEvent,
	trackGoal,
} from "@notou.ai/sdk/browser";

initNotou({
	writeKey: "vha_pk_...",
});

trackEvent({
	name: "signup_form_started",
	properties: {
		plan: "business",
	},
});

identify({
	userId: "customer_user_123",
});

trackGoal({
	eventId: "checkout_123",
	name: "signup_completed",
});
```

## Next.js Bot Tracking

For an existing proxy, the unreleased workspace SDK also provides
`withNotouBotProxy(existingProxy, options)` from `@notou.ai/sdk/next`.
It returns the existing handler's response or promise unchanged, including
redirects and cookies, while registering tracking with `event.waitUntil`.
The observation occurs before rendering; the final response status is unknown.
Next.js 16 runs `proxy.ts` on Node.js; do not add a `runtime` option to that file.
Use the app's existing matcher to exclude private paths. This helper is not
yet part of the published 0.3.1 package.

```ts
import { createNotouBotProxy } from "@notou.ai/sdk/next";

export const proxy = createNotouBotProxy({
	siteId: process.env.NOTOU_SITE_ID,
	writeKey: process.env.NOTOU_INGEST_SECRET,
});
```

Since 0.2.0, the default sends eligible GET/HEAD page requests to Notou AI for
central classification. No `trackMode` or sanitization code is needed.
Assets and internal routes are skipped. Queries, URL credentials, fragments,
referrers, cookies, authorization headers, bodies, city and region are never sent.
Only allowlisted headers are sent. Paths and user agents remain necessary for
analytics; exclude private routes in your framework matcher if they contain
sensitive identifiers. Country is retained; IP hashing requires explicit proxy trust.
Non-AI requests are discarded by Notou AI before bot-log storage or billing.
The broader default increases ingestion traffic and is a behavioral change from
0.1.x. Explicit `"bots"` and `"ai-crawlers"` modes remain supported but filter
locally and may miss newly recognized agents. Privacy protections apply in every mode.
Use the endpoint supplied by your Notou AI installation guide when testing staging.

## First-Party Analytics (Next.js)

Privacy tools often block analytics scripts served from a third-party host,
which silently undercounts visits. Serve the browser script and its events from
your own domain with a catch-all route, for example `app/vt/[...path]/route.ts`:

```ts
import { createNotouAnalyticsProxy } from "@notou.ai/sdk/next";

export const { GET, POST } = createNotouAnalyticsProxy({
	trustedProxy: "vercel",
	writeKey: process.env.NOTOU_INGEST_SECRET,
});
```

Then load the script from that route:

```tsx
<Script
	data-api-url="/vt/event"
	data-write-key="vha_pk_..."
	src="/vt/script.js"
	strategy="afterInteractive"
/>;
```

Without a route handler, any reverse proxy can relay `/_vr/js/script.js` and
`/_vr/v1/*` to Notou AI instead; load the script with `data-api="/_vr"` and pass
`endpoint: "/_vr/v1/ingest/batch"` to `initNotou`. The relay must forward the
visitor network in `x-notou-forwarded-for` and `x-notou-forwarded-country`,
with the website's secret key in `x-notou-proxy-key`; without the key Notou AI
ignores the forwarded headers.
The install panel in Notou AI has Next.js, nginx and Cloudflare snippets.

The secret `writeKey` is the same key as bot tracking. It lets Notou AI trust the
visitor IP and country the route forwards; without it, geography reflects your
server's location. The key stays on your server and is never sent to browsers.
Pass `origin` to use a Notou AI environment other than production. If a
middleware or `proxy.ts` rewrites paths (for example locale redirects), exclude
`/vt/` from it so `POST /vt/event` reaches the route unchanged.

## Exports

- `@notou.ai/sdk/browser`: browser pageview, event, identify, and goal
  tracking.
- `@notou.ai/sdk/server`: framework-independent bot request tracking.
- `@notou.ai/sdk/next`: Next.js proxy helper for bot tracking and the
  first-party analytics route.
- `@notou.ai/sdk/api`: the typed Notou AI API client (server-side only).

## Support

For SDK support, email notou.ai@gmail.com.

## License

Apache-2.0

### Consent and repeated initialization

For an installation managed by a consent control, start the browser client with
pending consent. It does not read/write identifiers or send page views, custom
events, identity links, or goals until consent is granted:

```ts
const analytics = initNotou({
	writeKey: "YOUR_PUBLISHABLE_KEY",
	consent: "pending",
});

// Call from your consent manager after the visitor grants analytics consent.
// The automatic pageview held while pending is sent now; do not send it again.
analytics.setConsent("granted");

// Revocation stops subsequent tracking and discards anything still held.
analytics.setConsent("denied");
```

While consent is pending, up to five pageviews (the automatic one, explicit
`pageview()` calls, and their URL, title, referrer and time) are held in memory
and sent once on `setConsent("granted")`. `setConsent("denied")` discards them;
nothing is held across page loads. Custom events, identity links and goals are
never held. `pageview()` returns `queued: true` when it was held.

`pause()` temporarily stops subsequent tracking; `resume()` removes that pause
but does not override consent or Do Not Track. Requests already sent cannot be
recalled. These controls apply equally when `endpoint` uses your first-party
proxy. Omitting `consent` preserves the existing granted behavior; new recipes
should explicitly integrate the site's consent choice. Existing stored IDs are
preserved when pausing or revoking; the SDK does not delete historical data.

Do Not Track is opt-in: set `respectDoNotTrack: true` to stop collection when the
browser sends the DNT signal. Without it, existing installations keep their
current behavior. Storage access denied by the browser falls back to identifiers
held by that client in memory. Those identifiers do not persist across page loads.

Calling `initNotou` again with equivalent options reuses the active client and
does not emit another automatic pageview. Plain values (strings, numbers, arrays
and plain objects) compare by value, ignoring `undefined` keys; functions and
other objects such as `fetch`, storage or `location` compare by identity.
Different options replace the active client and log a console warning. Use
`resetNotou()` before deliberately creating a fresh initialization; this resets
the module singleton, not stored visitor/session IDs. Use the returned client's
consent controls instead of reinitializing for every consent change.

The hosted script supports `data-consent="pending"` and the commands below:

```js
window.notou("consent", "granted"); // Sends pageviews held while pending.
window.notou("pageview");
window.notou("pause");
window.notou("resume");
window.notou("consent", "denied");
```

The hosted script holds pending pageviews (initial, explicit and SPA
transitions, up to five) the same way and discards custom events. Pre-load
queued commands run before the automatic initial pageview, so a queued denial
can prevent it. Do Not Track is opt-in with `data-respect-do-not-track="true"`.
Existing installations without `data-consent` retain their granted default.
Consent management must be wired by the installing site; these APIs do not
infer consent.

### Server-only entry points

`@notou.ai/sdk/server` and `@notou.ai/sdk/next` are configured with the
site's secret ingest key. Their `browser` export condition resolves to a module
that throws on import, so a client bundle that imports them fails instead of
shipping the secret. Server isolates that also match `browser` (`workerd`,
`edge-light`) keep resolving the real module, although the crawler adapter is
only supported on Node.js. Import `@notou.ai/sdk/browser` in client code.

`@notou.ai/sdk/api` carries a private API key or an OAuth token, so its
`browser` condition resolves to a module that throws on import in the same way.

### Adapter reporting

The browser client adds `sdk: { adapter: "browser", version }` to ingest
requests; the crawler tracker sends `x-notou-sdk: server/<version>;
runtime=<node|edge|unknown>` (`next/...` from the Next.js helpers). Notou AI uses
these to show the adapter, version and runtime per channel in installation
health. Servers that do not recognize them ignore them, and they never affect
whether an event is accepted.

See the installation guide for runtime coverage limits (browser-only, Next.js
on Node.js, Express/Node SSR, and edge isolates with provider logs).
