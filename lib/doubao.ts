import { AppError, remote } from './http';
import type { Paper, SearchResult } from './types';
import { webContent } from './web-content';

const ENDPOINT = 'https://open.feedcoopapi.com/search_api/web_search';
const key = (requestKey?: string) =>
  requestKey?.trim() ||
  process.env.DOUBAO_SEARCH_API_KEY?.trim() ||
  process.env.DOUBAO_API_KEY?.trim() ||
  '';
const text = (v: unknown) =>
  typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '';
const idFor = (url: string, i: number) =>
  `web-${i}-${encodeURIComponent(url).slice(0, 80)}`;
export async function searchDoubao(
  query: string,
  start = 0,
  signal?: AbortSignal,
  requestKey?: string,
): Promise<SearchResult> {
  const apiKey = key(requestKey);
  if (!apiKey)
    throw new AppError('请先在模型设置中填写豆包搜索 API Key。', 401);
  const response = await remote(
    ENDPOINT,
    {
      method: 'POST',
      signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
        Accept: 'application/json',
      },
      body: JSON.stringify({
        Query: query,
        SearchType: 'web',
        Count: 10,
        Filter: { NeedContent: true, NeedUrl: true },
        ContentFormats: 'markdown',
        QueryControl: { QueryRewrite: true },
      }),
    },
    40_000,
  );
  if (!response.ok) {
    await response.body?.cancel();
    throw new AppError(
      response.status === 429
        ? '豆包搜索请求频率受限，请稍后重试。'
        : '豆包搜索暂时不可用，请稍后重试。',
      response.status === 429 ? 429 : 502,
    );
  }
  const data = (await response.json()) as Record<string, any>;
  const error = data.ResponseMetadata?.Error;
  if (error)
    throw new AppError(
      `豆包搜索失败：${text(error.Message) || '请检查 API Key 和额度。'}`,
      502,
    );
  const items = Array.isArray(data.Result?.WebResults)
    ? data.Result.WebResults
    : [];
  const papers: Paper[] = items.map((item: any, i: number) => {
    const url =
      text(item.Url) ||
      `https://www.doubao.com/search?q=${encodeURIComponent(query)}`;
    const abstract =
      text(item.Summary) ||
      text(item.Snippet) ||
      text(item.Content) ||
      '暂无摘要';
    const published = text(item.PublishTime) || new Date().toISOString();
    return {
      id: idFor(url, start + i),
      title: text(item.Title) || '无标题',
      authors: [text(item.SiteName) || '网页来源'],
      abstract,
      published,
      updated: published,
      categories: ['网页'],
      url,
      pdfUrl: url,
      source: 'web',
      content: webContent(url, item.SiteName, item.Content, abstract),
    };
  });
  const total = Number(data.Result?.ResultCount) || papers.length;
  return {
    papers,
    total,
    query,
    expandedQuery: query,
    fetchedAt: new Date().toISOString(),
    start,
    hasMore: false,
    source: 'doubao',
  };
}
