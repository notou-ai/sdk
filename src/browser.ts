import { notouSdkVersion } from "./version";

type CryptoLike = Pick<Crypto, "getRandomValues"> &
	Partial<Pick<Crypto, "randomUUID">>;

export interface NotouBrowserEnvironment {
	crypto?: CryptoLike;
	document?: Pick<Document, "referrer" | "title">;
	fetch?: FetchLike;
	localStorage?: StorageLike;
	location?: Pick<Location, "href" | "hostname">;
	sessionStorage?: StorageLike;
}

export type NotouConsent = "pending" | "granted" | "denied";

export interface NotouBrowserOptions extends NotouBrowserEnvironment {
	autoPageviews?: boolean;
	/**
	 * Omitted preserves legacy behavior. Consent-managed installations start
	 * pending; pageviews requested while pending are held (at most five) and
	 * sent once consent is granted, or discarded when it is denied.
	 */
	consent?: NotouConsent;
	endpoint?: string;
	goalEndpoint?: string;
	identifyEndpoint?: string;
	/**
	 * Opt in to honoring the browser Do Not Track signal. Off by default so
	 * existing installations keep their current collection behavior.
	 */
	respectDoNotTrack?: boolean;
	sessionTimeoutMs?: number;
	writeKey?: string;
}

export type NotouJsonValue =
	| boolean
	| null
	| number
	| string
	| NotouJsonValue[]
	| { [key: string]: NotouJsonValue };

export type NotouEventProperties = Record<string, NotouJsonValue>;

export interface NotouPageviewInput {
	eventId?: string;
	path?: string;
	properties?: NotouEventProperties;
	referrer?: string | null;
	timestamp?: Date | string;
	title?: string | null;
	url?: string;
}

export interface NotouPageviewEvent {
	event_id: string;
	hostname: string;
	path: string;
	properties?: NotouEventProperties;
	referrer?: string;
	sessionId: string;
	timestamp: string;
	type: "pageview";
	url: string;
	visitorId: string;
}

export interface NotouCustomEventInput {
	contentId?: string;
	eventId?: string;
	idempotencyKey?: string;
	name: string;
	properties?: NotouEventProperties;
	referrer?: string | null;
	timestamp?: Date | string;
}

export interface NotouCustomEvent {
	contentId?: string;
	event_id: string;
	idempotencyKey?: string;
	name: string;
	properties?: NotouEventProperties;
	referrer?: string;
	sessionId: string;
	timestamp: string;
	type: "event";
	visitorId: string;
}

export interface NotouIdentifyInput {
	traits?: NotouEventProperties;
	userId: string;
	visitorId?: string;
	websiteId?: string;
}

export interface NotouIdentifyPayload {
	traits?: NotouEventProperties;
	userId: string;
	visitorId: string;
	websiteId?: string;
}

export interface NotouGoalInput {
	eventId?: string;
	idempotencyKey?: string;
	name: string;
	timestamp?: Date | string;
	visitorId?: string;
}

export interface NotouGoalPayload {
	eventId: string;
	idempotencyKey?: string;
	name: string;
	timestamp: string;
	visitorId: string;
}

export interface TrackPageviewResult {
	accepted: boolean;
	payload?: NotouPageviewEvent;
	/** True when the pageview is held until consent is granted. */
	queued?: boolean;
	reason?: string;
	status?: number;
}

export interface TrackCustomEventResult {
	accepted: boolean;
	payload?: NotouCustomEvent;
	reason?: string;
	status?: number;
}

export interface IdentifyResult {
	accepted: boolean;
	payload?: NotouIdentifyPayload;
	reason?: string;
	status?: number;
}

export interface TrackGoalResult {
	accepted: boolean;
	duplicate?: boolean;
	payload?: NotouGoalPayload;
	reason?: string;
	status?: number;
}

export interface NotouBrowserClient {
	identify: (input: NotouIdentifyInput) => Promise<IdentifyResult>;
	pageview: (input?: NotouPageviewInput) => Promise<TrackPageviewResult>;
	pause: () => void;
	resume: () => void;
	setConsent: (consent: NotouConsent) => void;
	trackEvent: (input: NotouCustomEventInput) => Promise<TrackCustomEventResult>;
	trackGoal: (input: NotouGoalInput) => Promise<TrackGoalResult>;
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

interface StorageLike {
	getItem: (key: string) => string | null;
	removeItem: (key: string) => void;
	setItem: (key: string, value: string) => void;
}

const defaultEndpoint = "https://notou.ai/v1/ingest/batch";
const localEndpoint = "http://localhost:3000/v1/ingest/batch";
const defaultSessionTimeoutMs = 30 * 60 * 1000;
const visitorStorageKey = "notou:visitor-id";
const sessionStorageKey = "notou:session-id";
const sessionLastSeenStorageKey = "notou:session-last-seen";
const randomIdByteLength = 16;
const idMaximumLength = 255;
const eventNameMaximumLength = 255;
const eventPropertiesMaximumBytes = 16 * 1024;
const eventPropertiesMaximumDepth = 8;
const eventPropertiesMaximumEntries = 100;
const pathMaximumLength = 1024;
const urlMaximumLength = 2048;
const contentIdMaximumLength = 255;
const idempotencyKeyMaximumLength = 255;
const attributionParameterNames = [
	"utm_source",
	"utm_medium",
	"utm_campaign",
	"utm_term",
	"utm_content",
	"gclid",
	"gbraid",
	"wbraid",
	"fbclid",
	"msclkid",
] as const;

let activeClient: NotouBrowserClient | null = null;
let activeOptions: NotouBrowserOptions | null = null;

const maxHeldPageviews = 5;

/** Freeze the page context so a replay after consent reports the original page. */
const captureHeldPageview = (
	input: NotouPageviewInput,
	environment: NotouBrowserEnvironment
): NotouPageviewInput => ({
	...input,
	referrer:
		input.referrer === undefined
			? (environment.document?.referrer ?? undefined)
			: input.referrer,
	timestamp: input.timestamp ?? new Date(),
	title:
		input.title === undefined
			? (environment.document?.title ?? undefined)
			: input.title,
	url: input.url ?? environment.location?.href,
});

const isPlainRecord = (value: unknown): value is Record<string, unknown> => {
	if (value === null || typeof value !== "object") {
		return false;
	}
	const prototype = Object.getPrototypeOf(value);
	return prototype === Object.prototype || prototype === null;
};

/**
 * Plain values (strings, numbers, arrays, plain objects) compare structurally,
 * ignoring `undefined` keys; functions and other objects (fetch, storage,
 * location) compare by identity.
 */
const equivalentOptionValues = (
	left: unknown,
	right: unknown,
	depth = 0
): boolean => {
	if (Object.is(left, right)) {
		return true;
	}
	if (depth > 8) {
		return false;
	}
	if (Array.isArray(left) && Array.isArray(right)) {
		return (
			left.length === right.length &&
			left.every((value, index) =>
				equivalentOptionValues(value, right[index], depth + 1)
			)
		);
	}
	if (isPlainRecord(left) && isPlainRecord(right)) {
		const keys = new Set(
			[...Object.keys(left), ...Object.keys(right)].filter(
				(key) => left[key] !== undefined || right[key] !== undefined
			)
		);
		return [...keys].every((key) =>
			equivalentOptionValues(left[key], right[key], depth + 1)
		);
	}
	return false;
};

const storageWithMemoryFallback = (
	resolve: () => StorageLike | undefined
): StorageLike => {
	const memory = new Map<string, string>();
	return {
		getItem(key) {
			try {
				const stored = resolve()?.getItem(key);
				if (stored) {
					memory.set(key, stored);
					return stored;
				}
			} catch {
				/* Storage access may be denied; keep this client in memory. */
			}
			return memory.get(key) ?? null;
		},
		removeItem(key) {
			memory.delete(key);
			try {
				resolve()?.removeItem(key);
			} catch {
				/* Storage access may be denied; keep this client in memory. */
			}
		},
		setItem(key, value) {
			memory.set(key, value);
			try {
				resolve()?.setItem(key, value);
			} catch {
				/* Storage access may be denied; keep this client in memory. */
			}
		},
	};
};

const getGlobalEnvironment = (): NotouBrowserEnvironment => {
	const globalScope = globalThis as typeof globalThis & {
		document?: Document;
		location?: Location;
		localStorage?: Storage;
		sessionStorage?: Storage;
	};

	return {
		crypto: globalScope.crypto,
		document: globalScope.document,
		fetch: globalScope.fetch?.bind(globalScope),
		localStorage: storageWithMemoryFallback(() => globalScope.localStorage),
		location: globalScope.location,
		sessionStorage: storageWithMemoryFallback(() => globalScope.sessionStorage),
	};
};

const isLocalHostname = (hostname: string | undefined) =>
	hostname === "localhost" ||
	hostname === "127.0.0.1" ||
	hostname === "::1" ||
	hostname?.endsWith(".local");

const getDefaultEndpoint = (location: NotouBrowserEnvironment["location"]) =>
	isLocalHostname(location?.hostname) ? localEndpoint : defaultEndpoint;

const ingestPathname = "/v1/ingest/batch";
const queryOrHashPattern = /[?#]/;

// A first-party endpoint such as https://example.com/_vr/v1/ingest/batch (or
// the relative /_vr/v1/ingest/batch) keeps its prefix for the related routes.
const getRelatedEndpoint = (ingestEndpoint: string, pathname: string) => {
	const [endpointPath = ""] = ingestEndpoint.split(queryOrHashPattern, 1);

	if (endpointPath.endsWith(ingestPathname)) {
		return `${endpointPath.slice(0, -ingestPathname.length)}${pathname}`;
	}

	try {
		const url = new URL(ingestEndpoint);
		url.pathname = pathname;
		url.search = "";
		url.hash = "";

		return url.toString();
	} catch {
		return pathname;
	}
};

const readStorage = (storage: StorageLike | undefined, key: string) => {
	try {
		return storage?.getItem(key) ?? null;
	} catch {
		return null;
	}
};

const writeStorage = (
	storage: StorageLike | undefined,
	key: string,
	value: string
) => {
	try {
		storage?.setItem(key, value);
	} catch {
		// Storage can be unavailable in strict privacy modes. The SDK keeps
		// tracking with in-memory identifiers for this page load.
	}
};

const createRandomId = (cryptoImpl: NotouBrowserEnvironment["crypto"]) => {
	if (typeof cryptoImpl?.randomUUID === "function") {
		return `vnt_${cryptoImpl.randomUUID()}`;
	}

	if (typeof cryptoImpl?.getRandomValues === "function") {
		const bytes = new Uint8Array(randomIdByteLength);
		cryptoImpl.getRandomValues(bytes);

		return `vnt_${Array.from(bytes, (byte) =>
			byte.toString(16).padStart(2, "0")
		).join("")}`;
	}

	return `vnt_${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
};

const getVisitorId = ({
	crypto,
	localStorage,
}: Pick<NotouBrowserEnvironment, "crypto" | "localStorage">) => {
	const existingVisitorId = readStorage(localStorage, visitorStorageKey);

	if (existingVisitorId) {
		return existingVisitorId;
	}

	const visitorId = createRandomId(crypto);
	writeStorage(localStorage, visitorStorageKey, visitorId);

	return visitorId;
};

const getSessionId = ({
	crypto,
	now,
	sessionStorage,
	sessionTimeoutMs,
}: {
	crypto: NotouBrowserEnvironment["crypto"];
	now: Date;
	sessionStorage: StorageLike | undefined;
	sessionTimeoutMs: number;
}) => {
	const previousSessionId = readStorage(sessionStorage, sessionStorageKey);
	const previousLastSeen = Number(
		readStorage(sessionStorage, sessionLastSeenStorageKey) ?? 0
	);
	const shouldReuseSession =
		previousSessionId &&
		Number.isFinite(previousLastSeen) &&
		now.getTime() - previousLastSeen <= sessionTimeoutMs;
	const sessionId = shouldReuseSession
		? previousSessionId
		: createRandomId(crypto);

	writeStorage(sessionStorage, sessionStorageKey, sessionId);
	writeStorage(
		sessionStorage,
		sessionLastSeenStorageKey,
		String(now.getTime())
	);

	return sessionId;
};

const normalizeTimestamp = (
	timestamp: Date | string | undefined,
	now: Date
) => {
	if (timestamp instanceof Date) {
		return timestamp.toISOString();
	}

	if (typeof timestamp === "string") {
		return timestamp;
	}

	return now.toISOString();
};

const getUrl = (
	inputUrl: string | undefined,
	location: NotouBrowserEnvironment["location"]
) => inputUrl ?? location?.href ?? null;

const getReferrer = (
	inputReferrer: string | null | undefined,
	documentReferrer: string | undefined
) => {
	if (inputReferrer === null) {
		return;
	}

	const referrer = inputReferrer ?? documentReferrer;

	return referrer?.trim() || undefined;
};

const getAttributionProperties = (url: URL) => {
	const attributionProperties: Record<string, string> = {};

	for (const parameterName of attributionParameterNames) {
		const value = url.searchParams.get(parameterName);

		if (value) {
			attributionProperties[parameterName] = value;
		}
	}

	return attributionProperties;
};

const getProperties = ({
	inputProperties,
	title,
	url,
}: {
	inputProperties: NotouEventProperties | undefined;
	title: string | null | undefined;
	url: URL;
}): NotouEventProperties | undefined => {
	const attributionProperties = getAttributionProperties(url);
	const properties: NotouEventProperties = {
		...attributionProperties,
		...(inputProperties ?? {}),
	};
	const trimmedTitle = title?.trim();

	if (trimmedTitle) {
		properties.title = trimmedTitle;
	}

	return Object.keys(properties).length > 0 ? properties : undefined;
};

const isPlainObject = (value: object) => {
	const prototype = Object.getPrototypeOf(value);

	return prototype === Object.prototype || prototype === null;
};

const isJsonValue = (value: unknown, depth = 0): value is NotouJsonValue => {
	if (depth > eventPropertiesMaximumDepth) {
		return false;
	}

	if (value === null) {
		return true;
	}

	if (typeof value === "string" || typeof value === "boolean") {
		return true;
	}

	if (typeof value === "number") {
		return Number.isFinite(value);
	}

	if (Array.isArray(value)) {
		return (
			value.length <= eventPropertiesMaximumEntries &&
			value.every((entry) => isJsonValue(entry, depth + 1))
		);
	}

	if (typeof value === "object" && value !== null && isPlainObject(value)) {
		const entries = Object.entries(value);

		return (
			entries.length <= eventPropertiesMaximumEntries &&
			entries.every(
				([key, entry]) =>
					key.trim().length > 0 &&
					key.length <= idMaximumLength &&
					isJsonValue(entry, depth + 1)
			)
		);
	}

	return false;
};

const validateProperties = (properties: NotouEventProperties | undefined) => {
	if (properties === undefined) {
		return null;
	}

	if (!isPlainObject(properties)) {
		return "invalid-properties";
	}

	if (!isJsonValue(properties)) {
		return "invalid-properties";
	}

	if (JSON.stringify(properties).length > eventPropertiesMaximumBytes) {
		return "properties-too-large";
	}

	return null;
};

const validatePageviewEvent = (event: NotouPageviewEvent) => {
	const occurredAt = new Date(event.timestamp);

	if (Number.isNaN(occurredAt.getTime())) {
		return "invalid-timestamp";
	}

	if (!event.path.trim() || event.path.length > pathMaximumLength) {
		return "invalid-path";
	}

	if (event.url.length > urlMaximumLength) {
		return "invalid-url";
	}

	if (
		!event.event_id.trim() ||
		event.event_id.length > idMaximumLength ||
		!event.visitorId.trim() ||
		event.visitorId.length > idMaximumLength ||
		!event.sessionId.trim() ||
		event.sessionId.length > idMaximumLength
	) {
		return "invalid-identifiers";
	}

	return validateProperties(event.properties);
};

const validateOptionalField = (
	value: string | undefined,
	maximumLength: number
) => {
	if (value === undefined) {
		return null;
	}

	return value.trim().length > 0 && value.length <= maximumLength
		? null
		: "invalid-event-metadata";
};

const validateCustomEvent = (event: NotouCustomEvent) => {
	const occurredAt = new Date(event.timestamp);

	if (Number.isNaN(occurredAt.getTime())) {
		return "invalid-timestamp";
	}

	if (!event.name.trim() || event.name.length > eventNameMaximumLength) {
		return "invalid-event-name";
	}

	if (
		!event.event_id.trim() ||
		event.event_id.length > idMaximumLength ||
		!event.visitorId.trim() ||
		event.visitorId.length > idMaximumLength ||
		!event.sessionId.trim() ||
		event.sessionId.length > idMaximumLength
	) {
		return "invalid-identifiers";
	}

	const invalidMetadata =
		validateOptionalField(event.contentId, contentIdMaximumLength) ??
		validateOptionalField(event.idempotencyKey, idempotencyKeyMaximumLength);

	if (invalidMetadata) {
		return invalidMetadata;
	}

	return validateProperties(event.properties);
};

const createPageviewEvent = (
	input: NotouPageviewInput,
	options: Required<Pick<NotouBrowserOptions, "sessionTimeoutMs">> &
		NotouBrowserEnvironment
):
	| { event: NotouPageviewEvent; error: null }
	| { event: null; error: string } => {
	const now = input.timestamp instanceof Date ? input.timestamp : new Date();
	const rawUrl = getUrl(input.url, options.location);

	if (!rawUrl) {
		return {
			error: "missing-url",
			event: null,
		};
	}

	let parsedUrl: URL;

	try {
		parsedUrl = new URL(rawUrl);
	} catch {
		return {
			error: "invalid-url",
			event: null,
		};
	}

	const event: NotouPageviewEvent = {
		event_id: input.eventId?.trim() || createRandomId(options.crypto),
		hostname: parsedUrl.hostname,
		path: input.path?.trim() || parsedUrl.pathname || "/",
		properties: getProperties({
			inputProperties: input.properties,
			title: input.title ?? options.document?.title,
			url: parsedUrl,
		}),
		referrer: getReferrer(input.referrer, options.document?.referrer),
		sessionId: getSessionId({
			crypto: options.crypto,
			now,
			sessionStorage: options.sessionStorage,
			sessionTimeoutMs: options.sessionTimeoutMs,
		}),
		timestamp: normalizeTimestamp(input.timestamp, now),
		type: "pageview",
		url: parsedUrl.toString(),
		visitorId: getVisitorId({
			crypto: options.crypto,
			localStorage: options.localStorage,
		}),
	};
	const validationError = validatePageviewEvent(event);

	if (validationError) {
		return {
			error: validationError,
			event: null,
		};
	}

	return {
		error: null,
		event,
	};
};

const createCustomEvent = (
	input: NotouCustomEventInput,
	options: Required<Pick<NotouBrowserOptions, "sessionTimeoutMs">> &
		NotouBrowserEnvironment
):
	| { event: NotouCustomEvent; error: null }
	| { event: null; error: string } => {
	const now = input.timestamp instanceof Date ? input.timestamp : new Date();
	const event: NotouCustomEvent = {
		contentId: input.contentId?.trim() || undefined,
		event_id:
			input.eventId?.trim() ||
			input.idempotencyKey?.trim() ||
			createRandomId(options.crypto),
		idempotencyKey: input.idempotencyKey?.trim() || undefined,
		name: input.name.trim(),
		properties: input.properties,
		referrer: getReferrer(input.referrer, options.document?.referrer),
		sessionId: getSessionId({
			crypto: options.crypto,
			now,
			sessionStorage: options.sessionStorage,
			sessionTimeoutMs: options.sessionTimeoutMs,
		}),
		timestamp: normalizeTimestamp(input.timestamp, now),
		type: "event",
		visitorId: getVisitorId({
			crypto: options.crypto,
			localStorage: options.localStorage,
		}),
	};
	const validationError = validateCustomEvent(event);

	if (validationError) {
		return {
			error: validationError,
			event: null,
		};
	}

	return {
		error: null,
		event,
	};
};

const createIdentifyPayload = (
	input: NotouIdentifyInput,
	options: Pick<NotouBrowserEnvironment, "crypto" | "localStorage">
):
	| { error: null; payload: NotouIdentifyPayload }
	| { error: string; payload: null } => {
	const visitorId =
		input.visitorId?.trim() ||
		getVisitorId({
			crypto: options.crypto,
			localStorage: options.localStorage,
		});
	const payload: NotouIdentifyPayload = {
		traits: input.traits,
		userId: input.userId.trim(),
		visitorId,
		websiteId: input.websiteId?.trim() || undefined,
	};

	if (
		!payload.userId ||
		payload.userId.length > idMaximumLength ||
		!payload.visitorId ||
		payload.visitorId.length > idMaximumLength
	) {
		return {
			error: "invalid-identifiers",
			payload: null,
		};
	}

	const traitsError = validateProperties(payload.traits);

	if (traitsError) {
		return {
			error: traitsError,
			payload: null,
		};
	}

	return {
		error: null,
		payload,
	};
};

const createGoalPayload = (
	input: NotouGoalInput,
	options: Pick<NotouBrowserEnvironment, "crypto" | "localStorage">
):
	| { error: null; payload: NotouGoalPayload }
	| { error: string; payload: null } => {
	const now = input.timestamp instanceof Date ? input.timestamp : new Date();
	const eventId =
		input.eventId?.trim() ||
		input.idempotencyKey?.trim() ||
		createRandomId(options.crypto);
	const visitorId =
		input.visitorId?.trim() ||
		getVisitorId({
			crypto: options.crypto,
			localStorage: options.localStorage,
		});
	const payload: NotouGoalPayload = {
		eventId,
		idempotencyKey: input.idempotencyKey?.trim() || undefined,
		name: input.name.trim(),
		timestamp: normalizeTimestamp(input.timestamp, now),
		visitorId,
	};
	const occurredAt = new Date(payload.timestamp);

	if (Number.isNaN(occurredAt.getTime())) {
		return {
			error: "invalid-timestamp",
			payload: null,
		};
	}

	if (!payload.name || payload.name.length > eventNameMaximumLength) {
		return {
			error: "invalid-goal-name",
			payload: null,
		};
	}

	if (
		!payload.eventId ||
		payload.eventId.length > idempotencyKeyMaximumLength ||
		!payload.visitorId ||
		payload.visitorId.length > idMaximumLength
	) {
		return {
			error: "invalid-identifiers",
			payload: null,
		};
	}

	const invalidMetadata = validateOptionalField(
		payload.idempotencyKey,
		idempotencyKeyMaximumLength
	);

	if (invalidMetadata) {
		return {
			error: invalidMetadata,
			payload: null,
		};
	}

	return {
		error: null,
		payload,
	};
};

const sendJsonPayload = async <TPayload>({
	endpoint,
	fetchImpl,
	payload,
	readAcceptedFlag,
	requestFailureReason,
	writeKey,
}: {
	endpoint: string;
	fetchImpl: FetchLike | undefined;
	payload: TPayload;
	readAcceptedFlag?: boolean;
	requestFailureReason: string;
	writeKey: string | undefined;
}): Promise<{
	accepted: boolean;
	duplicate?: boolean;
	payload?: TPayload;
	reason?: string;
	status?: number;
}> => {
	if (!writeKey?.trim()) {
		return {
			accepted: false,
			reason: "missing-write-key",
		};
	}

	if (!fetchImpl) {
		return {
			accepted: false,
			reason: "missing-fetch",
		};
	}

	try {
		const response = await fetchImpl(endpoint, {
			body: JSON.stringify(payload),
			headers: {
				"Content-Type": "application/json",
				"x-api-key": writeKey.trim(),
			},
			method: "POST",
		});

		if (!response.ok) {
			return {
				accepted: false,
				payload,
				reason: await response.text(),
				status: response.status,
			};
		}

		if (readAcceptedFlag) {
			const responsePayload: unknown = await response
				.clone()
				.json()
				.catch(() => null);

			if (
				typeof responsePayload === "object" &&
				responsePayload !== null &&
				"accepted" in responsePayload &&
				typeof responsePayload.accepted === "boolean"
			) {
				return {
					accepted: responsePayload.accepted,
					duplicate:
						"duplicate" in responsePayload &&
						typeof responsePayload.duplicate === "boolean"
							? responsePayload.duplicate
							: undefined,
					payload,
					status: response.status,
				};
			}
		}

		return {
			accepted: true,
			payload,
			status: response.status,
		};
	} catch (error) {
		return {
			accepted: false,
			payload,
			reason: error instanceof Error ? error.message : requestFailureReason,
		};
	}
};

const sendIngestEvent = async <
	TEvent extends NotouCustomEvent | NotouPageviewEvent,
>({
	endpoint,
	event,
	fetchImpl,
	writeKey,
}: {
	endpoint: string;
	event: TEvent;
	fetchImpl: FetchLike | undefined;
	writeKey: string | undefined;
}): Promise<{
	accepted: boolean;
	payload?: TEvent;
	reason?: string;
	status?: number;
}> => {
	const result = await sendJsonPayload({
		endpoint,
		fetchImpl,
		payload: {
			events: [event],
			// Adapter health only; ingest ignores it when absent.
			sdk: { adapter: "browser", version: notouSdkVersion },
		},
		requestFailureReason: "ingest-request-failed",
		writeKey,
	});

	return {
		accepted: result.accepted,
		payload: event,
		reason: result.reason,
		status: result.status,
	};
};

export const createNotouBrowserClient = (
	options: NotouBrowserOptions
): NotouBrowserClient => {
	const environment = {
		...getGlobalEnvironment(),
		...options,
	};
	const endpoint = options.endpoint ?? getDefaultEndpoint(environment.location);
	const identifyEndpoint =
		options.identifyEndpoint ?? getRelatedEndpoint(endpoint, "/v1/identify");
	const goalEndpoint =
		options.goalEndpoint ?? getRelatedEndpoint(endpoint, "/v1/track/goal");
	const fetchImpl = environment.fetch;
	const sessionTimeoutMs = options.sessionTimeoutMs ?? defaultSessionTimeoutMs;

	let consent = options.consent ?? "granted";
	let paused = false;
	const heldPageviews: NotouPageviewInput[] = [];
	const blocked = () => {
		if (consent !== "granted") {
			return { accepted: false, reason: "consent-required" };
		}
		if (paused) {
			return { accepted: false, reason: "paused" };
		}
		if (
			options.respectDoNotTrack === true &&
			(globalThis.navigator?.doNotTrack === "1" ||
				globalThis.navigator?.doNotTrack === "yes")
		) {
			return { accepted: false, reason: "do-not-track" };
		}
		return null;
	};
	const client: NotouBrowserClient = {
		async identify(input) {
			const disabled = blocked();
			if (disabled) {
				return disabled;
			}
			const identifyPayload = createIdentifyPayload(input, environment);

			if (!identifyPayload.payload) {
				return {
					accepted: false,
					reason: identifyPayload.error,
				};
			}

			return await sendJsonPayload({
				endpoint: identifyEndpoint,
				fetchImpl,
				payload: identifyPayload.payload,
				requestFailureReason: "identify-request-failed",
				writeKey: options.writeKey,
			});
		},
		async pageview(input = {}) {
			const disabled = blocked();
			if (disabled) {
				if (
					consent === "pending" &&
					!paused &&
					heldPageviews.length < maxHeldPageviews
				) {
					heldPageviews.push(captureHeldPageview(input, environment));
					return { ...disabled, queued: true };
				}
				return disabled;
			}
			const pageviewEvent = createPageviewEvent(input, {
				...environment,
				sessionTimeoutMs,
			});

			if (!pageviewEvent.event) {
				return {
					accepted: false,
					reason: pageviewEvent.error,
				};
			}

			return await sendIngestEvent({
				endpoint,
				event: pageviewEvent.event,
				fetchImpl,
				writeKey: options.writeKey,
			});
		},
		pause() {
			paused = true;
		},
		resume() {
			paused = false;
		},
		setConsent(value) {
			consent = value;
			if (value === "denied") {
				heldPageviews.length = 0;
			} else if (value === "granted") {
				for (const held of heldPageviews.splice(0)) {
					client.pageview(held).catch(() => undefined);
				}
			}
		},
		async trackEvent(input) {
			const disabled = blocked();
			if (disabled) {
				return disabled;
			}
			const customEvent = createCustomEvent(input, {
				...environment,
				sessionTimeoutMs,
			});

			if (!customEvent.event) {
				return {
					accepted: false,
					reason: customEvent.error,
				};
			}

			return await sendIngestEvent({
				endpoint,
				event: customEvent.event,
				fetchImpl,
				writeKey: options.writeKey,
			});
		},
		async trackGoal(input) {
			const disabled = blocked();
			if (disabled) {
				return disabled;
			}
			const goalPayload = createGoalPayload(input, environment);

			if (!goalPayload.payload) {
				return {
					accepted: false,
					reason: goalPayload.error,
				};
			}

			return await sendJsonPayload({
				endpoint: goalEndpoint,
				fetchImpl,
				payload: goalPayload.payload,
				readAcceptedFlag: true,
				requestFailureReason: "goal-request-failed",
				writeKey: options.writeKey,
			});
		},
	};
	return client;
};

export const initNotou = (options: NotouBrowserOptions): NotouBrowserClient => {
	if (activeClient && activeOptions) {
		if (equivalentOptionValues(activeOptions, options)) {
			return activeClient;
		}
		globalThis.console?.warn?.(
			"[notou] initNotou was called again with different options; the active client was replaced. Call resetNotou() first to replace it deliberately."
		);
	}
	activeOptions = { ...options };
	activeClient = createNotouBrowserClient(options);

	if (options.autoPageviews ?? true) {
		activeClient.pageview().catch(() => undefined);
	}

	return activeClient;
};

export const pageview = (input?: NotouPageviewInput) => {
	if (!activeClient) {
		return Promise.resolve({
			accepted: false,
			reason: "not-initialized",
		} satisfies TrackPageviewResult);
	}

	return activeClient.pageview(input);
};

export const identify = (input: NotouIdentifyInput) => {
	if (!activeClient) {
		return Promise.resolve({
			accepted: false,
			reason: "not-initialized",
		} satisfies IdentifyResult);
	}

	return activeClient.identify(input);
};

export const trackEvent = (input: NotouCustomEventInput) => {
	if (!activeClient) {
		return Promise.resolve({
			accepted: false,
			reason: "not-initialized",
		} satisfies TrackCustomEventResult);
	}

	return activeClient.trackEvent(input);
};

export const trackGoal = (input: NotouGoalInput) => {
	if (!activeClient) {
		return Promise.resolve({
			accepted: false,
			reason: "not-initialized",
		} satisfies TrackGoalResult);
	}

	return activeClient.trackGoal(input);
};

export const resetNotou = () => {
	activeClient = null;
	activeOptions = null;
};
