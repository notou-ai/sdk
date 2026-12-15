/**
 * Resolved instead of `@notou.ai/sdk/api` when a bundler builds for the
 * browser (the `browser` export condition). The API client carries a private
 * API key or an OAuth token, which must never ship to visitors. Call the API
 * from a server, a route handler or a script.
 */
export {};

throw new Error(
	"@notou.ai/sdk/api is server-only and cannot be bundled for the browser: it carries a private API key. Call the Notou AI API from server code."
);
