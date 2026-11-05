/**
 * Resolved instead of `@notou.ai/sdk/server` and `@notou.ai/sdk/next` when
 * a bundler builds for the browser (the `browser` export condition). Those
 * entry points are configured with the site's secret ingest key, which must
 * never ship to visitors. Use `@notou.ai/sdk/browser` in client code.
 */
export {};

throw new Error(
	"@notou.ai/sdk/server and @notou.ai/sdk/next are server-only and cannot be bundled for the browser. Import @notou.ai/sdk/browser in client code."
);
