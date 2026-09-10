import { arxivFetch, dateFilter, parseFeed } from '@/lib/arxiv';
import { reply, failure } from '@/lib/http';
import { recommendTopics, type TopicRecommendations } from '@/lib/topics';

let cached: TopicRecommendations | undefined;
let pending: Promise<TopicRecommendations> | undefined;

export async function GET() {
  try {
    if (cached && Date.now() - Date.parse(cached.fetchedAt) < 3_600_000)
      return reply(cached);
    // Coalesce concurrent visitors; no API key or model call is required.
    if (!pending)
      pending = (async () => {
        const params = new URLSearchParams({
          search_query:
            '(cat:cs.AI OR cat:cs.CL OR cat:cs.CV OR cat:cs.LG OR cat:cs.RO)' +
            dateFilter('7'),
          start: '0',
          max_results: '100',
          sortBy: 'submittedDate',
          sortOrder: 'descending',
        });
        const { papers } = parseFeed(
          await arxivFetch(`https://export.arxiv.org/api/query?${params}`),
        );
        const value = {
          topics: recommendTopics(papers),
          sampleSize: papers.length,
          fetchedAt: new Date().toISOString(),
        };
        cached = value;
        return value;
      })().finally(() => {
        pending = undefined;
      });
    return reply(await pending);
  } catch (error) {
    return failure(error);
  }
}
