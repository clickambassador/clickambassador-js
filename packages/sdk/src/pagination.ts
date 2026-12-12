type PageBody = { data?: unknown; pagination?: { limit?: number; offset?: number; total?: number; hasMore?: boolean } };

/**
 * The answer of a list operation. Await it for the one page you asked for; `for await` it for every item of every
 * page from there on; or call `pages()` / `all()`.
 */
export class Page<Body, Item> implements PromiseLike<Body>, AsyncIterable<Item> {
  #first?: Promise<Body>;

  constructor(
    private readonly fetchPage: (position: { offset?: number; page?: number }) => Promise<Body>,
    private readonly style: "offset" | "page" | undefined,
    private readonly start: { offset?: number; page?: number } = {},
  ) {}

  // A Page is awaitable on purpose.
  then<A = Body, B = never>(
    onfulfilled?: ((value: Body) => A | PromiseLike<A>) | null,
    onrejected?: ((reason: unknown) => B | PromiseLike<B>) | null,
  ): Promise<A | B> {
    this.#first ??= this.fetchPage({});
    return this.#first.then(onfulfilled, onrejected);
  }

  /** Every page, in order, each as the API answered it. */
  async *pages(): AsyncGenerator<Body, void, undefined> {
    let offset = this.start.offset ?? 0;
    let page = this.start.page ?? 1;
    for (;;) {
      const body = await this.fetchPage(this.style === "offset" ? { offset } : this.style === "page" ? { page } : {});
      yield body;
      const { data, pagination = {} } = body as PageBody;
      const count = Array.isArray(data) ? data.length : 0;
      if (!this.style || count === 0) return;
      offset = (pagination.offset ?? offset) + count;
      page += 1;
      // The API has three page shapes: a total, a hasMore flag, or neither (then a short page is the last one).
      if (
        pagination.total !== undefined
          ? offset >= pagination.total
          : pagination.hasMore !== undefined
            ? !pagination.hasMore
            : this.style === "offset" && count < (pagination.limit ?? Number.POSITIVE_INFINITY)
      )
        return;
    }
  }

  async *[Symbol.asyncIterator](): AsyncGenerator<Item, void, undefined> {
    for await (const body of this.pages()) yield* ((body as PageBody).data as Item[] | undefined) ?? [];
  }

  /** Every item of every page, in one array. */
  async all(): Promise<Item[]> {
    const items: Item[] = [];
    for await (const item of this) items.push(item);
    return items;
  }
}
