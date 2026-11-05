# @notou.ai/sdk

Notou AI SDK for browser-side human analytics and server-side AI crawler
analytics.

## Install

```bash
npm install @notou.ai/sdk@^0.2.0
```

Use the documented subpath imports to keep client bundles small:

- `@notou.ai/sdk/browser` for browser analytics.
- `@notou.ai/sdk/server` for framework-independent bot tracking.
- `@notou.ai/sdk/next` for Next.js bot tracking.

## Browser Tracking

```ts
import { identify, initNotou, trackEvent, trackGoal } from "@notou.ai/sdk/browser";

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
/>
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

### Adapter reporting

The browser client adds `sdk: { adapter: "browser", version }` to ingest
requests; the crawler tracker sends `x-notou-sdk: server/<version>;
runtime=<node|edge|unknown>` (`next/...` from the Next.js helpers). Notou AI uses
these to show the adapter, version and runtime per channel in installation
health. Servers that do not recognize them ignore them, and they never affect
whether an event is accepted.

See the installation guide for runtime coverage limits (browser-only, Next.js
on Node.js, Express/Node SSR, and edge isolates with provider logs).
