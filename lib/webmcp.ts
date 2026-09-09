// Optional imperative WebMCP integration; unsupported browsers use the same visible UI.
export type WebTool = {
  name: string;
  description: string;
  inputSchema: object;
  annotations: { readOnlyHint: boolean; untrustedContentHint: boolean };
  execute(input: unknown): Promise<unknown>;
};
export function registerResearchTools(
  search: (query: string) => Promise<unknown>,
  open: (id: string) => unknown,
) {
  const context = (
    document as Document & {
      modelContext?: {
        registerTool(
          tool: WebTool,
          options: { signal: AbortSignal },
        ): void | Promise<void>;
      };
    }
  ).modelContext;
  if (!context?.registerTool) return;
  const controller = new AbortController();
  const tools: WebTool[] = [
    {
      name: 'search_and_display_papers',
      description:
        'Search public arXiv papers using current page filters and display results. Chinese input may use the translation service; a connected model may be used for query planning.',
      inputSchema: {
        type: 'object',
        properties: { query: { type: 'string', minLength: 1, maxLength: 300 } },
        required: ['query'],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, untrustedContentHint: true },
      async execute(input) {
        const query = (input as { query?: unknown } | null)?.query;
        if (typeof query !== 'string' || !query.trim() || query.length > 300)
          throw new Error('A query between 1 and 300 characters is required.');
        const result = await search(query);
        if (!result) throw new Error('Search failed; see the page error.');
        await new Promise(requestAnimationFrame);
        return result;
      },
    },
    {
      name: 'open_paper_from_results',
      description:
        'Open a paper already in visible search results in the reading panel; does not translate or make a model call.',
      inputSchema: {
        type: 'object',
        properties: { id: { type: 'string' } },
        required: ['id'],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, untrustedContentHint: true },
      async execute(input) {
        const id = (input as { id?: unknown } | null)?.id;
        if (typeof id !== 'string') throw new Error('A paper ID is required.');
        const result = open(id);
        await new Promise(requestAnimationFrame);
        return result;
      },
    },
  ];
  for (const tool of tools) {
    try {
      void Promise.resolve(
        context.registerTool(tool, { signal: controller.signal }),
      ).catch(() => {});
    } catch {
      /* The normal UI remains available. */
    }
  }
  return () => controller.abort();
}
