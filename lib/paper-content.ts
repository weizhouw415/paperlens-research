import { Parser } from 'htmlparser2';
import { AppError, limitedText, remote } from './http.ts';
import { validId } from './arxiv.ts';
import type { PaperContent, Section } from './types.ts';

export function extractContent(html: string): {
  sections: Section[];
  truncated: boolean;
} {
  const sections: Section[] = [];
  const stack: { tag: string; skip: boolean; article: boolean }[] = [];
  let current: {
    tag: string;
    depth: number;
    text: string;
    heading: boolean;
  } | null = null;
  let heading = '正文';
  let total = 0;
  let truncated = false;
  const parser = new Parser(
    {
      onopentag(tag, attrs) {
        const parent = stack.at(-1);
        const skip =
          !!parent?.skip ||
          [
            'script',
            'style',
            'nav',
            'footer',
            'header',
            'annotation',
            'annotation-xml',
          ].includes(tag);
        const article = !!parent?.article || tag === 'article';
        stack.push({ tag, skip, article });
        if (skip || !article) return;
        if (!current && (tag === 'p' || /^h[2-4]$/.test(tag)))
          current = {
            tag,
            depth: stack.length,
            text: '',
            heading: tag !== 'p',
          };
        if (current && tag === 'math' && attrs.alttext)
          current.text += ` ${attrs.alttext} `;
        if (tag === 'math' && attrs.alttext)
          stack[stack.length - 1].skip = true;
        if (current && ['br', 'td'].includes(tag)) current.text += ' ';
      },
      ontext(text) {
        if (current && !stack.at(-1)?.skip) current.text += text;
      },
      onclosetag() {
        if (current && current.depth === stack.length) {
          const text = current.text.replace(/\s+/g, ' ').trim();
          if (current.heading && text) heading = text.slice(0, 180);
          else if (text.length > 35) {
            if (total + text.length > 100_000 || sections.length >= 100)
              truncated = true;
            else {
              for (let i = 0; i < text.length; i += 2400)
                sections.push({
                  id: `S${sections.length + 1}`,
                  heading,
                  text: text.slice(i, i + 2400),
                });
              total += text.length;
            }
          }
          current = null;
        }
        stack.pop();
      },
    },
    { decodeEntities: true },
  );
  parser.write(html);
  parser.end();
  return { sections, truncated };
}
const cache = new Map<string, { value: PaperContent; expires: number }>();
export async function getPaperContent(
  id: string,
  signal?: AbortSignal,
): Promise<PaperContent> {
  if (!validId(id)) throw new AppError('arXiv 论文编号无效。');
  const cached = cache.get(id);
  if (cached && cached.expires > Date.now()) return cached.value;
  const sourceUrl = `https://arxiv.org/html/${id}`;
  let target = sourceUrl;
  let response: Response | undefined;
  for (let n = 0; n < 4; n++) {
    response = await remote(target, { signal, redirect: 'manual' }, 40_000);
    if (![301, 302, 303, 307, 308].includes(response.status)) break;
    const location = response.headers.get('location');
    await response.body?.cancel();
    if (!location) throw new AppError('论文正文跳转异常。', 502);
    const next = new URL(location, target);
    if (
      next.origin !== 'https://arxiv.org' ||
      !next.pathname.startsWith('/html/')
    )
      throw new AppError('论文正文暂不可读取，请打开 PDF。', 502);
    target = next.href;
  }
  if (!response) throw new AppError('论文正文暂不可用。', 502);
  if (response.status === 404 || response.status === 400) {
    await response.body?.cancel();
    return { sections: [], sourceUrl, available: false, truncated: false };
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new AppError('arXiv 正文服务暂时不可用，请稍后重试或打开 PDF。', 502);
  }
  const html = await limitedText(response, 6_000_000);
  const parsed = extractContent(html);
  const result = {
    ...parsed,
    sourceUrl: target,
    available: parsed.sections.length > 0,
  };
  if (cache.size >= 15) cache.delete(cache.keys().next().value!);
  cache.set(id, { value: result, expires: Date.now() + 3_600_000 });
  return result;
}
