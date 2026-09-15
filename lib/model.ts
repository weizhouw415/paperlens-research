import { AppError, limitedText, remote } from './http.ts';
import type { ModelConfig, ModelProvider } from './types.ts';
import { serverModelConfig } from './server-config.ts';
import { getModelProvider } from './model-providers.ts';

const PROVIDERS = ['deepseek', 'volcengine-coding-plan', 'custom'] as const;
const BASE_URL_RE = /^https?:\/\/[a-zA-Z0-9._~:/?#@!$&'()*+,\-;=%[\]]{1,500}$/i;

export function modelConfig(raw: unknown): ModelConfig {
  const c = (raw && typeof raw === 'object' ? raw : {}) as Record<
    string,
    unknown
  >;
  if (
    c.apiKey !== undefined &&
    (typeof c.apiKey !== 'string' ||
      c.apiKey.length > 500 ||
      /[\r\n]/.test(c.apiKey))
  )
    throw new AppError('模型密钥格式有误。');
  const rawProvider = (c.provider ?? 'deepseek') as ModelProvider;
  if (!(PROVIDERS as readonly string[]).includes(rawProvider))
    throw new AppError('不支持的模型服务商。');
  const provider = rawProvider;
  const stored = serverModelConfig(provider);
  const baseUrl =
    provider === 'custom'
      ? stored.apiKey
        ? stored.baseUrl || ''
        : typeof c.baseUrl === 'string'
          ? c.baseUrl.trim()
          : stored.baseUrl || ''
      : getModelProvider(provider).baseUrl;
  if (provider === 'custom' && !BASE_URL_RE.test(baseUrl))
    throw new AppError('自定义接口地址格式有误，需为 http(s) 网址。');
  const model =
    typeof c.model === 'string' && c.model.trim()
      ? c.model.trim()
      : stored.model;
  if (typeof model !== 'string' || !/^[a-zA-Z0-9_.:/-]{1,100}$/.test(model))
    throw new AppError('模型名称格式有误。');
  return {
    provider,
    apiKey: stored.apiKey || String(c.apiKey || '').trim(),
    model,
    ...(provider === 'custom' ? { baseUrl } : {}),
  };
}
export type ChatMessage = { role: 'user' | 'assistant'; content: string };
function modelPayload(
  config: ModelConfig,
  system: string,
  user: string,
  history: ChatMessage[],
  stream: boolean,
) {
  return JSON.stringify({
    model: config.model,
    messages: [
      { role: 'system', content: system },
      ...history.map((h) => ({ role: h.role, content: h.content })),
      { role: 'user', content: user },
    ],
    stream,
    max_tokens: 4096,
    ...(config.provider === 'deepseek'
      ? { thinking: { type: 'disabled' } }
      : {}),
  });
}

async function checkModelResponse(response: Response, config: ModelConfig) {
  if (response.ok) return;
  await response.body?.cancel();
  if (response.status === 401 || response.status === 403)
    throw new AppError('模型密钥无效或无权限，请检查模型设置。', 401);
  if (response.status === 402)
    throw new AppError(
      config.provider === 'volcengine-coding-plan'
        ? 'Coding Plan 套餐不可用或额度不足，请在火山控制台检查订阅。'
        : '模型账户余额不足，请前往服务商检查。',
      402,
    );
  if (response.status === 429)
    throw new AppError(
      config.provider === 'volcengine-coding-plan'
        ? 'Coding Plan 请求受限或当前额度已用完，请稍后重试或查看套餐额度。'
        : '模型请求过于频繁，请稍后重试。',
      429,
    );
  throw new AppError('模型调用失败，请检查模型名称或稍后重试。', 502);
}
export async function complete(
  config: ModelConfig,
  system: string,
  user: string,
  signal?: AbortSignal,
  history: ChatMessage[] = [],
) {
  config = modelConfig(config);
  const provider = getModelProvider(config.provider);
  if (!config.apiKey)
    throw new AppError(
      `请先在本地 .env 中配置 ${provider.keyLabel} 并重启服务。`,
      401,
    );
  const baseUrl = config.baseUrl || provider.baseUrl;
  if (!/^https?:\/\/.+/.test(baseUrl))
    throw new AppError('自定义接口地址格式有误，需为 http(s) 网址。', 400);
  const response = await remote(
    `${baseUrl}/chat/completions`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: modelPayload(config, system, user, history, false),
      signal,
    },
    90_000,
  );
  await checkModelResponse(response, config);
  const data = JSON.parse(await limitedText(response, 300_000));
  const choice = data.choices?.[0];
  const text = choice?.message?.content;
  if (choice?.finish_reason === 'length')
    throw new AppError(
      '模型回答超出长度上限，请缩短文本或细化问题后重试。',
      422,
    );
  if (typeof text !== 'string' || !text.trim())
    throw new AppError('模型未返回有效文本，请重试。', 502);
  return text.trim();
}

export async function streamComplete(
  config: ModelConfig,
  system: string,
  user: string,
  signal?: AbortSignal,
  history: ChatMessage[] = [],
) {
  config = modelConfig(config);
  const provider = getModelProvider(config.provider);
  if (!config.apiKey)
    throw new AppError(
      `请先在本地 .env 中配置 ${provider.keyLabel} 并重启服务。`,
      401,
    );
  const baseUrl = config.baseUrl || provider.baseUrl;
  if (!/^https?:\/\/.+/.test(baseUrl))
    throw new AppError('自定义接口地址格式有误，需为 http(s) 网址。', 400);
  const response = await remote(
    `${baseUrl}/chat/completions`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: modelPayload(config, system, user, history, true),
      signal,
    },
    90_000,
  );
  await checkModelResponse(response, config);
  if (!response.body) throw new AppError('模型未返回有效文本，请重试。', 502);
  return response.body;
}
