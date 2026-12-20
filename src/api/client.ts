import { notouSdkVersion } from "../version";
import {
	createApiError,
	NotouApiConnectionError,
	type NotouApiError,
} from "./errors";
import { randomId, sleep } from "./internal";
import {
	type NotouRateLimit,
	parseRateLimit,
	parseRetryAfter,
} from "./rate-limit";

export const defaultNotouApiBaseUrl = "https://notou.ai";

type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

/** A credential, or a function that returns one (to refresh an OAuth token). */
export type NotouCredential = string | (() => string | Promise<string>);

export type NotouApiClientOptions = {
	/**
	 * A private API key (`vnt_sk_…`) from Settings › API keys. Defaults to the
	 * `NOTOU_API_KEY` environment variable. Give this or `accessToken`.
	 */
	apiKey?: string;
	/** An OAuth access token, or a function that returns a fresh one. */
	accessToken?: NotouCredential;
	/** The API origin. Defaults to `NOTOU_API_URL`, then `https://notou.ai`. */
	baseUrl?: string;
	/** A `fetch` to use instead of the global one (tests, proxies, tracing). */
	fetch?: FetchLike;
	/** Milliseconds before one attempt is abandoned. Default 30 000. */
	timeoutMs?: number;
	/** Retries after the first attempt. Default 2. */
	maxRetries?: number;
	/**
	 * The longest wait the client accepts before a retry, in milliseconds.
	 * A `Retry-After` longer than this throws at once instead. Default 60 000.
	 */
	maxRetryDelayMs?: number;
	/** Added after `notou-sdk/<version>` in `User-Agent`, to name your app. */
	userAgent?: string;
	/** Headers sent on every request. */
	headers?: Record<string, string>;
};

export type HttpMethod = "GET" | "HEAD" | "POST" | "PUT" | "PATCH" | "DELETE";

type QueryValue = string | number | boolean | Date | null | undefined;

export type NotouQuery = Record<string, QueryValue | readonly QueryValue[]>;

/** Options every operation method accepts as its last argument. */
export type NotouRequestOptions = {
	signal?: AbortSignal;
	timeoutMs?: number;
	maxRetries?: number;
	headers?: Record<string, string>;
	/**
	 * Writes send an `Idempotency-Key` by default, the same on every retry.
	 * Give your own key (16 to 128 visible ASCII characters) to make a retry of
	 * your own safe, or `false` to send none. Ignored on `GET` and `HEAD`.
	 */
	idempotencyKey?: string | false;
	/** Sent as `X-Request-Id`; the server makes one when it is missing. */
	requestId?: string;
};

export type NotouRequest = NotouRequestOptions & {
	method: HttpMethod;
	/** The path under the base URL, starting with `/`, for example `/v1/analytics/pages`. */
	path: string;
	query?: NotouQuery;
	body?: unknown;
};

export type NotouApiResponse<Data> = {
	data: Data;
	status: number;
	headers: Headers;
	requestId: string | undefined;
	rateLimit: NotouRateLimit | null;
	/** The `Idempotency-Key` sent, if any. */
	idempotencyKey: string | undefined;
	/** `true` when the server returned the stored response of an earlier call. */
	idempotentReplayed: boolean;
};

/** What operation methods are built on. H14b's generated methods use only this. */
export type NotouApiTransport = {
	readonly baseUrl: string;
	request<Data>(request: NotouRequest): Promise<Data>;
	requestWithResponse<Data>(
		request: NotouRequest
	): Promise<NotouApiResponse<Data>>;
	/** The rate limit of the last response that reported one. */
	lastRateLimit(): NotouRateLimit | null;
};

const writeMethods = new Set<HttpMethod>(["POST", "PUT", "PATCH", "DELETE"]);
const retryableServerStatuses = new Set([500, 502, 503, 504]);
const idempotencyKeyPattern = /^[\x21-\x7e]{16,128}$/u;

const bodyOperationKey = (body: unknown) =>
	typeof body === "object" &&
	body !== null &&
	"operationKey" in body &&
	typeof body.operationKey === "string"
		? body.operationKey
		: undefined;
const backoffBaseMs = 500;
const backoffMaxMs = 8000;

const readEnv = (name: string): string | undefined => {
	const env = (
		globalThis as { process?: { env?: Record<string, string | undefined> } }
	).process?.env;
	const value = env?.[name]?.trim();
	return value ? value : undefined;
};

const serializeQuery = (query: NotouQuery | undefined) => {
	const params = new URLSearchParams();

	for (const [key, raw] of Object.entries(query ?? {})) {
		const values = Array.isArray(raw) ? raw : [raw];

		for (const value of values as QueryValue[]) {
			if (value === undefined || value === null) {
				continue;
			}

			params.append(
				key,
				value instanceof Date ? value.toISOString() : String(value)
			);
		}
	}

	const text = params.toString();
	return text ? `?${text}` : "";
};

/** Exponential backoff with jitter: 250–500 ms, 500–1000 ms, … up to 8 s. */
export const backoffDelayMs = (attempt: number, random = Math.random) => {
	const ceiling = Math.min(backoffMaxMs, backoffBaseMs * 2 ** attempt);
	return Math.round(ceiling / 2 + (random() * ceiling) / 2);
};

/** Content types read as text; any other answer is a file, kept as bytes. */
const textContentType = /json|^text\/|xml|javascript|x-www-form-urlencoded/iu;

const readBody = async (response: Response): Promise<unknown> => {
	if (response.status === 204 || response.status === 205) {
		return undefined;
	}

	const contentType = response.headers.get("content-type") ?? "";

	if (contentType && !textContentType.test(contentType)) {
		// A file answer (a report's PDF): text decoding would corrupt it.
		return new Uint8Array(await response.arrayBuffer());
	}

	const text = await response.text();

	if (!text) {
		return undefined;
	}

	if (contentType.includes("json")) {
		try {
			return JSON.parse(text) as unknown;
		} catch {
			return text;
		}
	}

	return text;
};

const resolveCredential = async (credential: NotouCredential) => {
	const value =
		typeof credential === "function" ? await credential() : credential;

	if (!value) {
		throw new TypeError(
			"The Notou AI access token function returned no token."
		);
	}

	return value;
};

const createCredential = (options: NotouApiClientOptions): NotouCredential => {
	if (options.apiKey && options.accessToken) {
		throw new TypeError(
			"Give the Notou AI client an apiKey or an accessToken, not both."
		);
	}

	const credential =
		options.accessToken ?? options.apiKey ?? readEnv("NOTOU_API_KEY");

	if (!credential) {
		throw new TypeError(
			"The Notou AI API client needs a credential. Pass apiKey (a private API key, vnt_sk_…, from Settings › API keys) or accessToken, or set NOTOU_API_KEY."
		);
	}

	if (typeof credential === "string" && credential.startsWith("vha_")) {
		throw new TypeError(
			"This is a website ingest key (vha_…), which only sends events. The API client needs a private API key (vnt_sk_…) from Settings › API keys."
		);
	}

	return credential;
};

/**
 * Creates the transport that every operation method uses: authentication,
 * timeouts, retries, idempotency keys, error parsing and rate-limit reading.
 */
export const createNotouApiTransport = (
	options: NotouApiClientOptions = {}
): NotouApiTransport => {
	const credential = createCredential(options);
	const baseUrl = (
		options.baseUrl ??
		readEnv("NOTOU_API_URL") ??
		defaultNotouApiBaseUrl
	).replace(/\/+$/u, "");
	const fetchImpl: FetchLike =
		options.fetch ?? ((input, init) => globalThis.fetch(input, init));
	const userAgent = [`notou-sdk/${notouSdkVersion}`, options.userAgent]
		.filter(Boolean)
		.join(" ");
	let lastRateLimit: NotouRateLimit | null = null;

	if (!/^https?:\/\//u.test(baseUrl)) {
		throw new TypeError(
			`The Notou AI baseUrl must start with http:// or https:// (got "${baseUrl}").`
		);
	}

	const requestWithResponse = async <Data>(
		request: NotouRequest
	): Promise<NotouApiResponse<Data>> => {
		if (!request.path.startsWith("/")) {
			throw new TypeError(
				`A Notou AI API path starts with "/" (got "${request.path}").`
			);
		}

		const method = request.method;
		const url = `${baseUrl}${request.path}${serializeQuery(request.query)}`;
		const isWrite = writeMethods.has(method);
		const timeoutMs = request.timeoutMs ?? options.timeoutMs ?? 30_000;
		const maxRetries = Math.max(
			0,
			request.maxRetries ?? options.maxRetries ?? 2
		);
		const maxRetryDelayMs = options.maxRetryDelayMs ?? 60_000;
		let idempotencyKey: string | undefined;

		if (isWrite && request.idempotencyKey !== false) {
			// Content operations fold the header into the body's `operationKey`
			// and refuse the request when the two differ, so that field is the key.
			const operationKey = bodyOperationKey(request.body);
			if (
				operationKey !== undefined &&
				request.idempotencyKey !== undefined &&
				request.idempotencyKey !== operationKey
			) {
				throw new TypeError(
					"The body's operationKey and idempotencyKey differ: send one, or the same value in both."
				);
			}
			idempotencyKey = request.idempotencyKey ?? operationKey ?? randomId();

			if (!idempotencyKeyPattern.test(idempotencyKey)) {
				throw new TypeError(
					"An Idempotency-Key has 16 to 128 visible ASCII characters."
				);
			}
		}

		// A write without a key may have run when it fails, so only a rate limit
		// (refused before any work) or a key-protected write is retried.
		const canRetryAfterFailure = !isWrite || idempotencyKey !== undefined;

		const headers: Record<string, string> = {
			accept: "application/json",
			"user-agent": userAgent,
			...options.headers,
			...request.headers,
		};

		if (request.body !== undefined) {
			headers["content-type"] = "application/json";
		}

		if (idempotencyKey) {
			headers["idempotency-key"] = idempotencyKey;
		}

		if (request.requestId) {
			headers["x-request-id"] = request.requestId;
		}

		const body =
			request.body === undefined ? undefined : JSON.stringify(request.body);

		for (let attempt = 0; ; attempt += 1) {
			headers.authorization = `Bearer ${await resolveCredential(credential)}`;

			const controller = new AbortController();
			const onAbort = () => controller.abort(request.signal?.reason);
			let timedOut = false;
			const timer = setTimeout(() => {
				timedOut = true;
				controller.abort();
			}, timeoutMs);

			if (request.signal?.aborted) {
				clearTimeout(timer);
				throw request.signal.reason;
			}

			request.signal?.addEventListener("abort", onAbort, { once: true });

			let response: Response;
			let parsed: unknown;

			try {
				response = await fetchImpl(url, {
					body,
					headers,
					method,
					signal: controller.signal,
				});
				parsed = await readBody(response);
			} catch (error) {
				if (request.signal?.aborted) {
					throw request.signal.reason ?? error;
				}

				const connectionError = new NotouApiConnectionError({
					cause: error,
					kind: timedOut ? "timeout" : "network",
					message: timedOut
						? `${method} ${request.path} timed out after ${timeoutMs} ms.`
						: `${method} ${request.path} failed before a response: ${
								error instanceof Error ? error.message : String(error)
							}`,
					method,
					url,
				});

				if (canRetryAfterFailure && attempt < maxRetries) {
					await sleep(backoffDelayMs(attempt), request.signal);
					continue;
				}

				throw connectionError;
			} finally {
				clearTimeout(timer);
				request.signal?.removeEventListener("abort", onAbort);
			}

			const rateLimit = parseRateLimit(response.headers);

			if (rateLimit) {
				lastRateLimit = rateLimit;
			}

			if (response.ok) {
				return {
					data: parsed as Data,
					headers: response.headers,
					idempotencyKey,
					idempotentReplayed:
						response.headers.get("idempotent-replayed") === "true",
					rateLimit,
					requestId: response.headers.get("x-request-id") ?? undefined,
					status: response.status,
				};
			}

			const error = createApiError({
				body: parsed,
				headers: response.headers,
				method,
				retryAfterHeader: parseRetryAfter(response.headers.get("retry-after")),
				status: response.status,
				statusText: response.statusText,
				url,
			});
			const delay = retryDelayMs(error, attempt, canRetryAfterFailure);

			if (delay !== null && attempt < maxRetries && delay <= maxRetryDelayMs) {
				await sleep(delay, request.signal);
				continue;
			}

			throw error;
		}
	};

	return {
		baseUrl,
		lastRateLimit: () => lastRateLimit,
		request: async <Data>(request: NotouRequest) =>
			(await requestWithResponse<Data>(request)).data,
		requestWithResponse,
	};
};

/**
 * How long to wait before retrying an error, or `null` when it is not
 * retried. 429 (except `agent_allowance_reached`) and `idempotency_in_progress` (the first call with the same key
 * still runs) are always retried; 500, 502, 503 and 504 only when the request
 * is a read or carries an `Idempotency-Key`. `Retry-After` wins over backoff.
 */
const retryDelayMs = (
	error: NotouApiError,
	attempt: number,
	canRetryAfterFailure: boolean
): number | null => {
	const alwaysRetryable =
		// The monthly agent-call allowance (D-041) resets next month: no retry.
		(error.status === 429 && error.code !== "agent_allowance_reached") ||
		(error.status === 409 && error.code === "idempotency_in_progress");
	const retryable =
		alwaysRetryable ||
		(retryableServerStatuses.has(error.status) && canRetryAfterFailure);

	if (!retryable) {
		return null;
	}

	return error.retryAfter === undefined
		? backoffDelayMs(attempt)
		: error.retryAfter * 1000;
};
