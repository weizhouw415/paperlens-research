export function linkAnswerCitations(
  markdown: string,
  availableIds: ReadonlySet<string>,
) {
  // Keep unfinished quote metadata out of the streamed answer.
  const complete = markdown.replace(
    /(\[(?:A|S\d+)\])\{\{(?:(?!\}\})[\s\S])*$/,
    '$1',
  );
  return complete.replace(
    /\[(A|S\d+)\](?:\{\{([\s\S]*?)\}\})?/g,
    (_, id: string, quote?: string) =>
      availableIds.has(id)
        ? `[[${id}]](#citation-${id}${quote ? `?quote=${encodeURIComponent(quote).replace(/\(/g, '%28').replace(/\)/g, '%29')}` : ''})`
        : `[${id}]`,
  );
}

// Only highlight text actually present in the source; never infer a sentence
// from a translated answer. Whitespace differences are harmless.
export function citationQuoteRange(source: string, quote: string) {
  const words = quote.trim().split(/\s+/).filter(Boolean);
  if (!words.length || quote.trim().length < 8 || quote.length > 3000)
    return null;
  const pattern = words
    .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('\\s+');
  const match = new RegExp(pattern, 'u').exec(source);
  return match
    ? { start: match.index, end: match.index + match[0].length }
    : null;
}
