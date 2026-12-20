/**
 * Error codes of the Notou AI API contract (plan section 2.5). The server owns
 * the closed list; the SDK accepts any string so a new code never breaks a
 * client that was built before it.
 */
export type NotouApiErrorCode =
	| "unauthorized"
	| "invalid_api_key"
	| "expired_api_key"
	| "revoked_grant"
	| "insufficient_scope"
	| "role_permission_denied"
	| "not_available_through_api"
	| "human_approval_required"
	| "human_confirmation_required"
	| "plan_required"
	| "not_found"
	| "validation_error"
	| "conflict"
	| "precondition_failed"
	| "idempotency_key_required"
	| "idempotency_key_reused"
	| "idempotency_in_progress"
	| "rate_limited"
	| "agent_allowance_reached"
	| "capacity_reached"
	| "cap_reached"
	| "credits_exhausted"
	| "credit_limit_reached"
	| "allowance_exhausted"
	| "seats_reached"
	| "website_required"
	| "integration_required"
	| "method_not_allowed"
	| "internal_error"
	| "service_unavailable"
	| (string & {});

/** A machine-readable next step (H-T17): an operation to call or a URL to open. */
export type NotouApiNextStep = {
	operation?: string;
	url?: string;
	when: string;
};

/** One invalid field of a `validation_error`. */
export type NotouApiFieldError = {
	path: string;
	message: string;
};

const knownBodyKeys = new Set([
	"code",
	"docs",
	"error",
	"fields",
	"hint",
	"next",
	"reason",
	"reasonCode",
	"requestId",
	"retryAfter",
	"status",
]);

/**
 * The code a response gets when its body names none, so every error has one.
 * The server's dispatcher fills `code` the same way (plan section 2.5).
 */
export const errorCodeForStatus = (status: number): NotouApiErrorCode => {
	switch (status) {
		case 400:
		case 422:
			return "validation_error";
		case 401:
			return "unauthorized";
		case 402:
			return "plan_required";
		case 403:
			return "role_permission_denied";
		case 404:
			return "not_found";
		case 405:
			return "method_not_allowed";
		case 409:
			return "conflict";
		case 412:
			return "precondition_failed";
		case 429:
			return "rate_limited";
		case 502:
		case 503:
		case 504:
			return "service_unavailable";
		default:
			return "internal_error";
	}
};

type NotouApiErrorInit = {
	status: number;
	message: string;
	code: NotouApiErrorCode;
	hint?: string;
	docs?: string;
	requestId?: string;
	next?: NotouApiNextStep[];
	fields?: NotouApiFieldError[];
	retryAfter?: number;
	details?: Record<string, unknown>;
	body?: unknown;
	headers?: Headers;
	method: string;
	url: string;
};

/**
 * The API answered with a status of 400 or more. Read `code` to decide what to
 * do, `hint` for the next step in one sentence, and `next` for that step in a
 * machine-readable form. `details` holds the typed extras of a code, such as
 * `requiredScope`, `approvalUrl`, `confirmUrl`, `connectUrl`, `limit`, `used`
 * or `resetsAt`.
 */
export class NotouApiError extends Error {
	override readonly name = "NotouApiError";
	readonly status: number;
	readonly code: NotouApiErrorCode;
	readonly hint: string | undefined;
	readonly docs: string | undefined;
	readonly requestId: string | undefined;
	readonly next: NotouApiNextStep[];
	readonly fields: NotouApiFieldError[];
	/** Seconds to wait, from the body's `retryAfter` or the `Retry-After` header. */
	readonly retryAfter: number | undefined;
	readonly details: Record<string, unknown>;
	/** The parsed response body (or its text when it is not JSON). */
	readonly body: unknown;
	readonly headers: Headers;
	readonly method: string;
	readonly url: string;

	constructor(init: NotouApiErrorInit) {
		super(init.message);
		this.status = init.status;
		this.code = init.code;
		this.hint = init.hint;
		this.docs = init.docs;
		this.requestId = init.requestId;
		this.next = init.next ?? [];
		this.fields = init.fields ?? [];
		this.retryAfter = init.retryAfter;
		this.details = init.details ?? {};
		this.body = init.body;
		this.headers = init.headers ?? new Headers();
		this.method = init.method;
		this.url = init.url;
	}
}

/**
 * No response came back: the request timed out, the network failed, or the
 * response could not be read. `kind` says which.
 */
export class NotouApiConnectionError extends Error {
	override readonly name = "NotouApiConnectionError";
	readonly kind: "timeout" | "network";
	readonly method: string;
	readonly url: string;

	constructor(init: {
		kind: "timeout" | "network";
		message: string;
		method: string;
		url: string;
		cause?: unknown;
	}) {
		super(init.message, { cause: init.cause });
		this.kind = init.kind;
		this.method = init.method;
		this.url = init.url;
	}
}

/** `instanceof` fails when two copies of the SDK are installed; this does not. */
export const isNotouApiError = (error: unknown): error is NotouApiError =>
	error instanceof NotouApiError ||
	(error instanceof Error &&
		error.name === "NotouApiError" &&
		typeof (error as { status?: unknown }).status === "number" &&
		typeof (error as { code?: unknown }).code === "string");

const asString = (value: unknown) =>
	typeof value === "string" && value.length > 0 ? value : undefined;

const asNextSteps = (value: unknown): NotouApiNextStep[] =>
	Array.isArray(value)
		? value.filter(
				(step): step is NotouApiNextStep =>
					typeof step === "object" &&
					step !== null &&
					typeof (step as NotouApiNextStep).when === "string" &&
					(typeof (step as NotouApiNextStep).operation === "string" ||
						typeof (step as NotouApiNextStep).url === "string")
			)
		: [];

const asFieldErrors = (value: unknown): NotouApiFieldError[] =>
	Array.isArray(value)
		? value.filter(
				(field): field is NotouApiFieldError =>
					typeof field === "object" &&
					field !== null &&
					typeof (field as NotouApiFieldError).path === "string" &&
					typeof (field as NotouApiFieldError).message === "string"
			)
		: [];

const asSeconds = (value: unknown) =>
	typeof value === "number" && Number.isFinite(value) && value >= 0
		? value
		: undefined;

/**
 * Builds the error from a parsed body. Today's routes answer `{ "error" }`,
 * sometimes with `reason` or `reasonCode`; the contract adds `code`, `hint`,
 * `docs`, `requestId` and `next` beside it (H-T3). Both shapes parse.
 */
export const createApiError = (input: {
	status: number;
	statusText?: string;
	body: unknown;
	headers: Headers;
	method: string;
	url: string;
	retryAfterHeader?: number;
}): NotouApiError => {
	const record =
		typeof input.body === "object" &&
		input.body !== null &&
		!Array.isArray(input.body)
			? (input.body as Record<string, unknown>)
			: {};
	const details = Object.fromEntries(
		Object.entries(record).filter(([key]) => !knownBodyKeys.has(key))
	);
	const fallbackMessage = `Request failed with status ${input.status}${
		input.statusText ? ` ${input.statusText}` : ""
	}.`;

	return new NotouApiError({
		body: input.body,
		code:
			asString(record.code) ??
			asString(record.reasonCode) ??
			asString(record.reason) ??
			errorCodeForStatus(input.status),
		details,
		docs: asString(record.docs),
		fields: asFieldErrors(record.fields),
		headers: input.headers,
		hint: asString(record.hint),
		message:
			asString(record.error) ?? asString(record.message) ?? fallbackMessage,
		method: input.method,
		next: asNextSteps(record.next),
		requestId:
			asString(record.requestId) ??
			input.headers.get("x-request-id") ??
			undefined,
		retryAfter: asSeconds(record.retryAfter) ?? input.retryAfterHeader,
		status: input.status,
		url: input.url,
	});
};
