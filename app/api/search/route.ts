import { body, string, reply, failure, AppError } from '@/lib/http';
import { modelConfig } from '@/lib/model';
import { searchPapers } from '@/lib/arxiv';
import { searchDoubao } from '@/lib/doubao';
export async function POST(request: Request) {
  try {
    const input = await body(request);
    const query = string(input.query, '研究方向', 300);
    const sort = input.sort ?? 'submittedDate',
      period = input.period ?? 'all',
      start = input.start ?? 0;
    if (
      !['submittedDate', 'relevance'].includes(String(sort)) ||
      !['all', '7', '30', '90', '365'].includes(String(period)) ||
      typeof start !== 'number' ||
      !Number.isInteger(start) ||
      start < 0 ||
      start > 10000 ||
      start % 10 !== 0
    )
      throw new AppError('筛选或分页参数无效。');
    const source = input.source === 'doubao' ? 'doubao' : 'arxiv';
    const doubaoApiKey =
      input.doubaoApiKey === undefined
        ? undefined
        : string(input.doubaoApiKey, '豆包搜索 API Key', 500);
    if (doubaoApiKey && /[\r\n]/.test(doubaoApiKey))
      throw new AppError('豆包搜索 API Key 格式无效。');
    if (source === 'doubao')
      return reply(
        await searchDoubao(query, start, request.signal, doubaoApiKey),
      );
    return reply(
      await searchPapers(
        query,
        String(sort),
        String(period),
        start,
        modelConfig(input.config),
        request.signal,
      ),
    );
  } catch (e) {
    return failure(e);
  }
}
