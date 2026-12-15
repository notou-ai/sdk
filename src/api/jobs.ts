import { randomId, sleep } from "./internal";

/**
 * Work that takes time is a job (plan section 2.10): **quote** (what it will
 * cost, free), **start** (needs an `Idempotency-Key`, returns the job), and
 * **get** (poll). The job runs on the server; the client only polls.
 */

type NotouJobState = { status?: string; state?: string };

/**
 * A job as the API returns it: the state at the top (`status`, or `state` for
 * Content jobs), or inside `job` (`getContentJob`) or `run` (site audit runs).
 */
export type NotouJobLike = NotouJobState & {
	job?: NotouJobState;
	run?: NotouJobState;
};

/**
 * States after which a job no longer changes by itself. `attention` means a
 * person must act; `capped` means a plan cap stopped it; `available` and
 * `unavailable` end an editorial review. Anything else (`pending`, `queued`, `running`,
 * `waiting_budget`, …) is polled again.
 */
export const notouJobDoneStates: ReadonlySet<string> = new Set([
	"attention",
	"available",
	"cancelled",
	"canceled",
	"capped",
	"completed",
	"expired",
	"failed",
	"rejected",
	"succeeded",
	"unavailable",
]);

export const isNotouJobDone = (job: NotouJobLike) => {
	const state =
		job.status ??
		job.state ??
		job.job?.status ??
		job.job?.state ??
		job.run?.status ??
		job.run?.state;
	return state !== undefined && notouJobDoneStates.has(state);
};

export type NotouWaitForOptions<Job> = {
	/** When the job is done. Default: its `status` or `state` (at the top, or in `job` or `run`) is in `notouJobDoneStates`. */
	isDone?: (job: Job) => boolean;
	/** The first wait between polls, in milliseconds. Default 2000. */
	intervalMs?: number;
	/** The longest wait between polls; each wait is 1.5 times the last. Default 15 000. */
	maxIntervalMs?: number;
	/** Give up after this many milliseconds. Default 600 000 (10 minutes). */
	timeoutMs?: number;
	signal?: AbortSignal;
	/** Called with each job read, the first one included. */
	onPoll?: (job: Job) => void;
};

/** `waitFor` gave up; the job may still finish on the server. */
export class NotouJobTimeoutError<Job = unknown> extends Error {
	override readonly name = "NotouJobTimeoutError";
	readonly job: Job;

	constructor(job: Job, timeoutMs: number) {
		super(
			`The job was not done after ${timeoutMs} ms. It still runs on the server; read it again later.`
		);
		this.job = job;
	}
}

/**
 * Polls a job until it is done and returns its last state. A failed job is
 * returned, not thrown: read its `status`.
 *
 * ```ts
 * const done = await notou.waitFor(job, (job) => notou.content.jobs.get({ jobId: job.id }));
 * ```
 */
export const waitFor = async <Job>(
	job: Job,
	get: (job: Job) => Promise<Job>,
	options: NotouWaitForOptions<Job> = {}
): Promise<Job> => {
	const isDone =
		options.isDone ?? ((value: Job) => isNotouJobDone(value as NotouJobLike));
	const timeoutMs = options.timeoutMs ?? 600_000;
	const maxIntervalMs = options.maxIntervalMs ?? 15_000;
	const deadline = Date.now() + timeoutMs;
	let interval = options.intervalMs ?? 2000;
	let current = job;

	options.onPoll?.(current);

	while (!isDone(current)) {
		const left = deadline - Date.now();

		if (left <= 0) {
			throw new NotouJobTimeoutError(current, timeoutMs);
		}

		await sleep(Math.min(interval, left), options.signal);
		current = await get(current);
		options.onPoll?.(current);
		interval = Math.min(maxIntervalMs, Math.round(interval * 1.5));
	}

	return current;
};

export type NotouRunJobInput<Quote, Job> = NotouWaitForOptions<Job> & {
	/** Reads what the job will cost. Free. */
	quote: () => Promise<Quote>;
	/**
	 * Decides from the quote whether to start. Return `false` to stop before
	 * anything is spent. Default: start.
	 */
	approve?: (quote: Quote) => boolean | Promise<boolean>;
	/**
	 * Starts the job. Pass `idempotencyKey` in the request options (or as the
	 * operation's own key, such as `operationKey`), so a retry cannot start it
	 * twice.
	 */
	start: (quote: Quote, context: { idempotencyKey: string }) => Promise<Job>;
	/** Reads the job again. */
	get: (job: Job) => Promise<Job>;
	/** Default: a new random key. */
	idempotencyKey?: string;
};

export type NotouRunJobResult<Quote, Job> =
	| { started: false; quote: Quote }
	| { started: true; quote: Quote; job: Job };

/** Quote, then start (if `approve` agrees), then poll until done. */
export const runJob = async <Quote, Job>(
	input: NotouRunJobInput<Quote, Job>
): Promise<NotouRunJobResult<Quote, Job>> => {
	const quote = await input.quote();

	if (input.approve && !(await input.approve(quote))) {
		return { quote, started: false };
	}

	const started = await input.start(quote, {
		idempotencyKey: input.idempotencyKey ?? randomId(),
	});
	const job = await waitFor(started, input.get, input);

	return { job, quote, started: true };
};
