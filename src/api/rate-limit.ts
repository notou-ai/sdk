/** The rate limit a response reported. A field is `null` when no header gave it. */
export type NotouRateLimit = {
	/** Requests allowed in the window. */
	limit: number | null;
	/** Requests left in the window. */
	remaining: number | null;
	/** Seconds until the window resets. */
	resetSeconds: number | null;
	/** When the window resets, from `resetSeconds` and the time of the response. */
	resetAt: Date | null;
	/** The window length in seconds, when the policy header gives it. */
	windowSeconds: number | null;
	/** The policy name, for example `read`, when the header gives it. */
	policy: string | null;
};

const toNumber = (value: string | null | undefined) => {
	if (value === null || value === undefined || value.trim() === "") {
		return null;
	}

	const number = Number(value.trim());
	return Number.isFinite(number) ? number : null;
};

/**
 * Seconds from now until a reset value. Accepts seconds until the reset (the
 * IETF drafts), a Unix time in seconds, or an HTTP or ISO date.
 */
const toResetSeconds = (value: string | null, now: number) => {
	if (value === null || value.trim() === "") {
		return null;
	}

	const number = toNumber(value);

	if (number !== null) {
		// A value larger than a year in seconds is a Unix time, not a delay.
		return number > 31_536_000
			? Math.max(0, Math.ceil(number - now / 1000))
			: Math.max(0, number);
	}

	const date = Date.parse(value);
	return Number.isNaN(date)
		? null
		: Math.max(0, Math.ceil((date - now) / 1000));
};

/**
 * Reads the first item of an IETF structured field such as
 * `"read";r=299;t=55` (draft-ietf-httpapi-ratelimit-headers-11).
 */
const parseStructuredItem = (value: string | null) => {
	if (!value) {
		return null;
	}

	const [first = ""] = value.split(",");
	const [rawName = "", ...parameters] = first.split(";");
	const params = new Map<string, string>();

	for (const parameter of parameters) {
		const [key, rawValue] = parameter.split("=");

		if (key && rawValue !== undefined) {
			params.set(key.trim(), rawValue.trim());
		}
	}

	return {
		name: rawName.trim().replace(/^"|"$/gu, "") || null,
		params,
	};
};

/**
 * Reads the rate limit from response headers. Three forms are read, first
 * match wins for each field:
 *
 * 1. `RateLimit-Limit`, `RateLimit-Remaining`, `RateLimit-Reset` (the
 *    contract, plan section 2.8);
 * 2. `RateLimit: "<policy>";r=<remaining>;t=<seconds>` with
 *    `RateLimit-Policy: "<policy>";q=<limit>;w=<window>` (today's read API);
 * 3. `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`.
 *
 * Returns `null` when no header is present (a cache outage serves requests
 * without them).
 */
export const parseRateLimit = (
	headers: Headers,
	now: number = Date.now()
): NotouRateLimit | null => {
	const structured = parseStructuredItem(headers.get("ratelimit"));
	const policy = parseStructuredItem(headers.get("ratelimit-policy"));

	const limit =
		toNumber(headers.get("ratelimit-limit")) ??
		toNumber(policy?.params.get("q")) ??
		toNumber(headers.get("x-ratelimit-limit"));
	const remaining =
		toNumber(headers.get("ratelimit-remaining")) ??
		toNumber(structured?.params.get("r")) ??
		toNumber(headers.get("x-ratelimit-remaining"));
	const resetSeconds =
		toResetSeconds(headers.get("ratelimit-reset"), now) ??
		toResetSeconds(structured?.params.get("t") ?? null, now) ??
		toResetSeconds(headers.get("x-ratelimit-reset"), now);

	if (limit === null && remaining === null && resetSeconds === null) {
		return null;
	}

	return {
		limit,
		policy: structured?.name ?? policy?.name ?? null,
		remaining,
		resetAt: resetSeconds === null ? null : new Date(now + resetSeconds * 1000),
		resetSeconds,
		windowSeconds: toNumber(policy?.params.get("w")),
	};
};

/** Reads `Retry-After` (seconds or an HTTP date) as seconds from now. */
export const parseRetryAfter = (
	value: string | null,
	now: number = Date.now()
): number | undefined => {
	if (value === null || value.trim() === "") {
		return undefined;
	}

	const seconds = toNumber(value);

	if (seconds !== null) {
		return seconds >= 0 ? seconds : undefined;
	}

	const date = Date.parse(value);
	return Number.isNaN(date)
		? undefined
		: Math.max(0, Math.ceil((date - now) / 1000));
};
