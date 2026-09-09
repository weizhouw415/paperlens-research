import type { PaperContent } from './types.ts';

const SECTION_LIMIT = 2800;
const clean = (value: unknown) =>
  typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';

// Search providers may return an entire page in one Content field, while the
// assist endpoint deliberately limits each evidence passage to 3,000 characters.
export function webContent(
  sourceUrl: string,
  siteName: unknown,
  content: unknown,
  fallback: unknown,
): PaperContent {
  const raw = clean(content) || clean(fallback);
  if (!raw || raw === '暂无摘要') {
    return {
      sourceUrl,
      available: false,
      truncated: false,
      sections: [],
      message: '该网页未返回可读取的正文。',
    };
  }
  const sections = [];
  for (
    let offset = 0;
    offset < raw.length && sections.length < 100;
    offset += SECTION_LIMIT
  ) {
    sections.push({
      id: `S${sections.length + 1}`,
      heading: clean(siteName) || '网页正文',
      text: raw.slice(offset, offset + SECTION_LIMIT),
    });
  }
  return {
    sourceUrl,
    available: sections.length > 0,
    truncated: raw.length > sections.length * SECTION_LIMIT,
    sections,
  };
}
