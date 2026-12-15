/** Waits `ms` milliseconds; rejects with the signal's reason when it aborts. */
export const sleep = (ms: number, signal: AbortSignal | undefined) =>
	new Promise<void>((resolve, reject) => {
		if (signal?.aborted) {
			reject(signal.reason);
			return;
		}

		const onAbort = () => {
			clearTimeout(timer);
			reject(signal?.reason);
		};
		const timer = setTimeout(() => {
			signal?.removeEventListener("abort", onAbort);
			resolve();
		}, ms);

		signal?.addEventListener("abort", onAbort, { once: true });
	});

/** A random id usable as an `Idempotency-Key` (a UUID where the runtime has one). */
export const randomId = () => {
	const crypto = (globalThis as { crypto?: Crypto }).crypto;

	return crypto?.randomUUID
		? crypto.randomUUID()
		: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
};
