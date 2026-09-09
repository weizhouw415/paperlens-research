export class AppError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}
export async function limitedText(response: Response, limit: number) {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let result = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        throw new AppError('内容超过读取上限，请打开论文原文。', 413);
      }
      result += decoder.decode(value, { stream: true });
    }
    return result + decoder.decode();
  } finally {
    reader.releaseLock();
  }
}
export async function body(request: Request): Promise<Record<string, unknown>> {
  if (
    request.headers.get('origin') &&
    request.headers.get('origin') !== new URL(request.url).origin
  )
    throw new AppError('不允许跨站请求。', 403);
  if (!request.headers.get('content-type')?.includes('application/json'))
    throw new AppError('请发送 JSON 请求。', 415);
  try {
    const data = JSON.parse(
      await limitedText(new Response(request.body), 240_000),
    );
    if (!data || typeof data !== 'object' || Array.isArray(data))
      throw new AppError('请求格式有误。');
    return data;
  } catch (e) {
    if (e instanceof AppError) throw e;
    throw new AppError('请求格式有误。');
  }
}
export function string(value: unknown, name: string, max: number) {
  if (typeof value !== 'string' || !value.trim() || value.length > max)
    throw new AppError(`${name}不能为空，且不能超过 ${max} 个字符。`);
  return value.trim();
}
export function reply(data: unknown, status = 200) {
  return Response.json(data, {
    status,
    headers: {
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
export function failure(error: unknown) {
  if (error instanceof AppError)
    return reply({ error: error.message }, error.status);
  if (
    error instanceof Error &&
    /abort|timeout/i.test(error.name + error.message)
  )
    return reply({ error: '服务响应超时，请稍后重试。' }, 504);
  return reply({ error: '暂时无法连接外部服务，请稍后重试。' }, 502);
}
export async function remote(url: string, init: RequestInit = {}, ms = 25_000) {
  const signal = init.signal
    ? AbortSignal.any([init.signal, AbortSignal.timeout(ms)])
    : AbortSignal.timeout(ms);
  return fetch(url, { ...init, signal });
}
