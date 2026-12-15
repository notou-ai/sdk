/**
 * `@notou.ai/sdk/api`: the typed client of the Notou AI API, for servers,
 * scripts and agents. Apart from the tracking entry points; server-side only.
 *
 * ```ts
 * import { createNotouApi } from "@notou.ai/sdk/api";
 *
 * const notou = createNotouApi({ apiKey: process.env.NOTOU_API_KEY });
 * const pages = await notou.analytics.pages({ websiteId, startAt, endAt });
 * const prompts = await notou.prompts.list({ websiteId });
 * ```
 */
import {
	createNotouApiTransport,
	type NotouApiClientOptions,
	type NotouApiTransport,
} from "./client";
import { runJob, waitFor } from "./jobs";
import { createOperations, type NotouApiOperations } from "./operations";
import { paginate, paginatePages } from "./pagination";

export type NotouApi = NotouApiOperations &
	NotouApiTransport & {
		paginate: typeof paginate;
		paginatePages: typeof paginatePages;
		waitFor: typeof waitFor;
		runJob: typeof runJob;
	};

/** Creates the API client: the operation methods plus the runtime helpers. */
export const createNotouApi = (
	options: NotouApiClientOptions = {}
): NotouApi => {
	const transport = createNotouApiTransport(options);

	return {
		...createOperations(transport),
		baseUrl: transport.baseUrl,
		lastRateLimit: transport.lastRateLimit,
		paginate,
		paginatePages,
		request: transport.request,
		requestWithResponse: transport.requestWithResponse,
		runJob,
		waitFor,
	};
};

export {
	backoffDelayMs,
	createNotouApiTransport,
	defaultNotouApiBaseUrl,
	type HttpMethod,
	type NotouApiClientOptions,
	type NotouApiResponse,
	type NotouApiTransport,
	type NotouCredential,
	type NotouQuery,
	type NotouRequest,
	type NotouRequestOptions,
} from "./client";
export {
	errorCodeForStatus,
	isNotouApiError,
	NotouApiConnectionError,
	NotouApiError,
	type NotouApiErrorCode,
	type NotouApiFieldError,
	type NotouApiNextStep,
} from "./errors";
export {
	isNotouJobDone,
	type NotouJobLike,
	NotouJobTimeoutError,
	type NotouRunJobInput,
	type NotouRunJobResult,
	type NotouWaitForOptions,
	notouJobDoneStates,
	runJob,
	waitFor,
} from "./jobs";
// The schemas, and the input and output of every operation, generated.
export type * from "./operations";
export {
	type NotouCursorPage,
	type NotouPaginateOptions,
	paginate,
	paginatePages,
} from "./pagination";
export {
	type NotouRateLimit,
	parseRateLimit,
	parseRetryAfter,
} from "./rate-limit";
