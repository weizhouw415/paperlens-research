import { body, string, reply, failure } from '@/lib/http';
import { getPaperContent } from '@/lib/paper-content';
export async function POST(request: Request) {
  try {
    const input = await body(request);
    return reply(
      await getPaperContent(string(input.id, '论文编号', 40), request.signal),
    );
  } catch (e) {
    return failure(e);
  }
}
