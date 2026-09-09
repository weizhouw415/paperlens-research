import { body, string, reply, failure } from '@/lib/http';
import { modelConfig } from '@/lib/model';
import { translate } from '@/lib/translation';
export async function POST(request: Request) {
  try {
    const input = await body(request);
    return reply(
      await translate(
        string(input.text, '待翻译文本', 8000),
        modelConfig(input.config),
        request.signal,
      ),
    );
  } catch (e) {
    return failure(e);
  }
}
