export function linkAnswerCitations(
  markdown: string,
  availableIds: ReadonlySet<string>,
) {
  return markdown.replace(/\[(A|S\d+)\]/g, (citation, id: string) =>
    availableIds.has(id) ? `[${citation}](#citation-${id})` : citation,
  );
}
