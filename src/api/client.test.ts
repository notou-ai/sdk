import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	createNotouApi,
	NotouApiConnectionError,
	NotouApiError,
	paginate,
	parseRateLimit,
	waitFor,
} from "./index";

type Call = { url: string; init: RequestInit };

const json = (
	status: number,
	body: unknown,
	headers: Record<string, string> = {}
) =>
	new Response(JSON.stringify(body), {
		headers: { "content-type": "application/json", ...headers },
		status,
	});

const fakeFetch = (responses: (() => Response | Promise<Response>)[]) => {
	const calls: Call[] = [];
	const fetch = async (url: string, init: RequestInit) => {
		calls.push({ init, url });
		const next = responses.shift();
		assert.ok(next, `unexpected request ${init.method} ${url}`);
		return next();
	};
	return { calls, fetch };
};

const header = (call: Call | undefined, name: string) =>
	new Headers(call?.init.headers).get(name);

describe("transport", () => {
	it("retries a 429 after Retry-After and keeps the same Idempotency-Key", async () => {
		const { calls, fetch } = fakeFetch([
			() =>
				json(429, { code: "rate_limited", error: "Slow down.", retryAfter: 0 }),
			() => json(201, { id: "p_1" }, { "idempotent-replayed": "true" }),
		]);
		const notou = createNotouApi({
			apiKey: "vnt_sk_test",
			baseUrl: "http://x/",
			fetch,
		});

		const result = await notou.requestWithResponse<{ id: string }>({
			body: { text: "best crm" },
			method: "POST",
			path: "/v1/prompts",
		});

		assert.deepEqual(result.data, { id: "p_1" });
		assert.equal(result.idempotentReplayed, true);
		assert.equal(calls.length, 2);
		assert.equal(calls[0]?.url, "http://x/v1/prompts");
		const key = header(calls[0], "idempotency-key");
		assert.match(key ?? "", /^[\x21-\x7e]{16,128}$/u);
		assert.equal(header(calls[1], "idempotency-key"), key);
		assert.equal(header(calls[0], "authorization"), "Bearer vnt_sk_test");
		assert.match(
			header(calls[0], "user-agent") ?? "",
			/^notou-sdk\/\d+\.\d+\.\d+$/u
		);
	});

	it("does not retry a 5xx write sent without an Idempotency-Key, but retries a read", async () => {
		const unavailable = () =>
			json(503, { error: "Down." }, { "retry-after": "0" });
		const write = fakeFetch([unavailable]);
		const writer = createNotouApi({
			apiKey: "vnt_sk_test",
			fetch: write.fetch,
		});

		await assert.rejects(
			writer.request({ idempotencyKey: false, method: "POST", path: "/v1/x" }),
			(error: unknown) =>
				error instanceof NotouApiError &&
				error.status === 503 &&
				error.code === "service_unavailable"
		);
		assert.equal(write.calls.length, 1);
		assert.equal(header(write.calls[0], "idempotency-key"), null);

		const read = fakeFetch([unavailable, () => json(200, [])]);
		const reader = createNotouApi({ apiKey: "vnt_sk_test", fetch: read.fetch });
		assert.deepEqual(
			await reader.request({ method: "GET", path: "/v1/x" }),
			[]
		);
		assert.equal(read.calls.length, 2);
		assert.equal(header(read.calls[0], "idempotency-key"), null);
	});

	it("throws at once when Retry-After is longer than maxRetryDelayMs", async () => {
		const { calls, fetch } = fakeFetch([
			() => json(429, { error: "Too many." }, { "retry-after": "120" }),
		]);
		const notou = createNotouApi({
			apiKey: "vnt_sk_test",
			fetch,
			maxRetryDelayMs: 1000,
		});

		await assert.rejects(notou.request({ method: "GET", path: "/v1/x" }), {
			code: "rate_limited",
			retryAfter: 120,
		});
		assert.equal(calls.length, 1);
	});

	it("parses the contract error shape and today's { error } shape", async () => {
		const contract = {
			code: "insufficient_scope",
			docs: "https://notou.ai/docs/api/errors#insufficient_scope",
			error: "This key cannot write prompts.",
			hint: "Create a key with visibility:write.",
			next: [
				{ url: "https://notou.ai/settings/api-keys", when: "to create a key" },
			],
			requestId: "req_1",
			requiredScope: "visibility:write",
			status: 403,
		};
		const { fetch } = fakeFetch([
			() => json(403, contract),
			() =>
				json(
					402,
					{ error: "A paid read API entitlement is required." },
					{ "x-request-id": "req_2" }
				),
		]);
		const notou = createNotouApi({ apiKey: "vnt_sk_test", fetch });

		await assert.rejects(notou.request({ method: "GET", path: "/v1/x" }), {
			code: "insufficient_scope",
			details: { requiredScope: "visibility:write" },
			hint: "Create a key with visibility:write.",
			message: "This key cannot write prompts.",
			next: contract.next,
			requestId: "req_1",
			status: 403,
		});
		await assert.rejects(notou.request({ method: "GET", path: "/v1/x" }), {
			code: "plan_required",
			hint: undefined,
			message: "A paid read API entitlement is required.",
			requestId: "req_2",
			status: 402,
		});
	});

	it("returns a PDF answer as its exact bytes", async () => {
		// Bytes that are not UTF-8, as in every real PDF.
		const pdf = new Uint8Array([
			0x25, 0x50, 0x44, 0x46, 0x2d, 0xe2, 0xe3, 0xcf,
		]);
		const { fetch } = fakeFetch([
			() =>
				new Response(pdf, { headers: { "content-type": "application/pdf" } }),
		]);
		const notou = createNotouApi({
			apiKey: "vnt_sk_test",
			baseUrl: "http://x/",
			fetch,
		});

		const file = await notou.reports.pdf({ id: "rep_1", websiteId: "site_1" });

		assert.deepEqual(file, pdf);
	});

	it("abandons a slow attempt as a timeout", async () => {
		const fetch = (_url: string, init: RequestInit) =>
			new Promise<Response>((_resolve, reject) => {
				init.signal?.addEventListener("abort", () =>
					reject(new Error("aborted"))
				);
			});
		const notou = createNotouApi({
			apiKey: "vnt_sk_test",
			fetch,
			maxRetries: 0,
			timeoutMs: 20,
		});

		await assert.rejects(
			notou.request({ method: "GET", path: "/v1/x" }),
			(error: unknown) =>
				error instanceof NotouApiConnectionError && error.kind === "timeout"
		);
	});

	it("refuses an ingest key, which cannot call the API", () => {
		assert.throws(() => createNotouApi({ apiKey: "vha_sk_secret" }), TypeError);
	});
});

describe("rate limits", () => {
	it("reads the contract headers, today's IETF fields and the X- headers", () => {
		const now = Date.parse("2026-12-15T00:00:00Z");
		const contract = parseRateLimit(
			new Headers({
				"ratelimit-limit": "120",
				"ratelimit-remaining": "7",
				"ratelimit-reset": "30",
			}),
			now
		);
		assert.equal(contract?.limit, 120);
		assert.equal(contract?.remaining, 7);
		assert.equal(contract?.resetAt?.toISOString(), "2026-12-15T00:00:30.000Z");

		const ietf = parseRateLimit(
			new Headers({
				ratelimit: '"read";r=299;t=55',
				"ratelimit-policy": '"read";q=300;w=60',
			}),
			now
		);
		assert.deepEqual(
			[
				ietf?.policy,
				ietf?.limit,
				ietf?.remaining,
				ietf?.resetSeconds,
				ietf?.windowSeconds,
			],
			["read", 300, 299, 55, 60]
		);

		const legacy = parseRateLimit(
			new Headers({
				"x-ratelimit-limit": "240",
				"x-ratelimit-remaining": "0",
				"x-ratelimit-reset": "2026-12-15T00:01:00Z",
			}),
			now
		);
		assert.equal(legacy?.resetSeconds, 60);
		assert.equal(parseRateLimit(new Headers(), now), null);
	});
});

describe("lists and jobs", () => {
	it("follows nextCursor to the end and stops on a repeated cursor", async () => {
		const pages: Record<
			string,
			{ prompts: number[]; nextCursor: string | null }
		> = {
			"": { nextCursor: "a", prompts: [1, 2] },
			a: { nextCursor: "b", prompts: [3] },
			b: { nextCursor: null, prompts: [4] },
		};
		const seen: (string | undefined)[] = [];
		const items: number[] = [];

		for await (const item of paginate(
			async (cursor) => {
				seen.push(cursor);
				return pages[cursor ?? ""] ?? { nextCursor: null, prompts: [] };
			},
			{ items: "prompts" }
		)) {
			items.push(item);
		}

		assert.deepEqual(items, [1, 2, 3, 4]);
		assert.deepEqual(seen, [undefined, "a", "b"]);

		await assert.rejects(async () => {
			for await (const _ of paginate(async () => ({
				items: [1],
				nextCursor: "same",
			}))) {
				// drains the list
			}
		}, /twice/u);
	});

	it("polls a job until its status or state is done", async () => {
		const states = ["running", "waiting_budget", "succeeded"];
		const job = await waitFor(
			{ id: "job_1", state: "queued" },
			async (current) => ({ ...current, state: states.shift() ?? "failed" }),
			{ intervalMs: 1 }
		);

		assert.equal(job.state, "succeeded");
		assert.equal(states.length, 0);
	});

	it("reads the state inside job or run, and ends on capped", async () => {
		const contentJob = await waitFor(
			{ job: { id: "job_2", state: "running" } },
			async () => ({ job: { id: "job_2", state: "completed" } }),
			{ intervalMs: 1 }
		);
		assert.equal(contentJob.job.state, "completed");

		const auditRun = await waitFor(
			{ run: { id: "run_1", status: "crawling" } },
			async () => ({ run: { id: "run_1", status: "capped" } }),
			{ intervalMs: 1 }
		);
		assert.equal(auditRun.run.status, "capped");
	});
});
