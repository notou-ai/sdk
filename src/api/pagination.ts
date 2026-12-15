/**
 * A page of a cursor list (plan section 2.7): the list keeps its named array
 * (`prompts`, `answers`, …) and adds `nextCursor`, a string or `null` at the end.
 */
export type NotouCursorPage = { nextCursor?: string | null };

type ArrayItem<Value> =
	NonNullable<Value> extends readonly (infer Item)[] ? Item : never;

export type NotouPaginateOptions = {
	/** Stop after this many pages. Default: no limit. */
	maxPages?: number;
};

/** Reads pages until `nextCursor` is empty, and yields each page. */
export async function* paginatePages<Page extends NotouCursorPage>(
	fetchPage: (cursor: string | undefined) => Promise<Page>,
	options: NotouPaginateOptions = {}
): AsyncGenerator<Page, void, undefined> {
	const seen = new Set<string>();
	let cursor: string | undefined;

	for (
		let pages = 0;
		options.maxPages === undefined || pages < options.maxPages;
		pages += 1
	) {
		const page = await fetchPage(cursor);
		yield page;

		const next = page.nextCursor;

		if (typeof next !== "string" || next === "") {
			return;
		}

		if (seen.has(next)) {
			throw new Error(
				`The API returned the cursor "${next}" twice; stopped to avoid a loop.`
			);
		}

		seen.add(next);
		cursor = next;
	}
}

const findItems = (page: NotouCursorPage): readonly unknown[] => {
	const arrays = Object.entries(page as Record<string, unknown>).filter(
		([, value]) => Array.isArray(value)
	);

	if (arrays.length !== 1) {
		throw new TypeError(
			`Cannot tell which list to read from a page with ${
				arrays.length === 0
					? "no array"
					: `the arrays ${arrays.map(([key]) => key).join(", ")}`
			}. Pass the items option.`
		);
	}

	return arrays[0]?.[1] as readonly unknown[];
};

/**
 * Yields every item of a cursor list, page after page:
 *
 * ```ts
 * for await (const prompt of notou.paginate(
 *   (cursor) => notou.prompts.list({ websiteId, cursor, limit: 100 }),
 *   { items: "prompts" }
 * )) { … }
 * ```
 *
 * `items` names the page's array, or reads it with a function. Without it, the
 * page must have exactly one array.
 */
// `Key` is not constrained to `keyof Page`: with an inline callback, TypeScript
// would fix `Page` to its constraint before reading the callback. A key that is
// not an array of the page types the items as `never`.
export function paginate<Page extends NotouCursorPage, Key extends string>(
	fetchPage: (cursor: string | undefined) => Promise<Page>,
	options: NotouPaginateOptions & { items: Key }
): AsyncGenerator<
	Key extends keyof Page ? ArrayItem<Page[Key]> : never,
	void,
	undefined
>;
export function paginate<Page extends NotouCursorPage, Item>(
	fetchPage: (cursor: string | undefined) => Promise<Page>,
	options: NotouPaginateOptions & { items: (page: Page) => readonly Item[] }
): AsyncGenerator<Item, void, undefined>;
export function paginate<Page extends NotouCursorPage>(
	fetchPage: (cursor: string | undefined) => Promise<Page>,
	options?: NotouPaginateOptions
): AsyncGenerator<unknown, void, undefined>;
export async function* paginate<Page extends NotouCursorPage>(
	fetchPage: (cursor: string | undefined) => Promise<Page>,
	options: NotouPaginateOptions & {
		items?: PropertyKey | ((page: Page) => readonly unknown[]);
	} = {}
): AsyncGenerator<unknown, void, undefined> {
	const { items } = options;

	for await (const page of paginatePages(fetchPage, options)) {
		const list =
			typeof items === "function"
				? items(page)
				: items === undefined
					? findItems(page)
					: ((page as Record<PropertyKey, unknown>)[items] as
							| readonly unknown[]
							| undefined);

		yield* list ?? [];
	}
}
