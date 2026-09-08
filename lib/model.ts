import { AppError, limitedText, remote } from './http.ts';
import type { ModelConfig } from './types.ts';

export function modelConfig(raw: unknown): ModelConfig {
  if (!raw || typeof raw !== 'object') return { apiKey: '', model: 'deepseek-v4-flash' };
  const c = raw as Record<string, unknown>;
  if (c.apiKey !== undefined && (typeof c.apiKey !== 'string' || c.apiKey.length > 500 || /[\r\n]/.test(c.apiKey))) throw new AppError('模型密钥格式有误。');
  const model = c.model || 'deepseek-v4-flash';
  if (typeof model !== 'string' || !/^[a-zA-Z0-9_.:/-]{1,100}$/.test(model)) throw new AppError('模型名称格式有误。');
  return { apiKey: String(c.apiKey || '').trim(), model };
}
export async function complete(config: ModelConfig, system: string, user: string, signal?: AbortSignal) {
  if (!config.apiKey) throw new AppError('请先在模型设置中输入 DeepSeek API Key。', 401);
  const response = await remote('https://api.deepseek.com/chat/completions', { method: 'POST', headers: { Authorization: `Bearer ${config.apiKey}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ model: config.model, messages: [{ role: 'system', content: system }, { role: 'user', content: user }], stream: false, max_tokens: 4096, thinking: { type: 'disabled' } }), signal }, 90_000);
  if (!response.ok) {
    await response.body?.cancel();
    if (response.status === 401 || response.status === 403) throw new AppError('模型密钥无效或无权限，请检查模型设置。', 401);
    if (response.status === 402) throw new AppError('模型账户余额不足，请前往服务商检查。', 402);
    if (response.status === 429) throw new AppError('模型请求过于频繁，请稍后重试。', 429);
    throw new AppError('模型调用失败，请检查模型名称或稍后重试。', 502);
  }
  const data = JSON.parse(await limitedText(response, 300_000));
  const choice = data.choices?.[0]; const text = choice?.message?.content;
  if (choice?.finish_reason === 'length') throw new AppError('模型回答超出长度上限，请缩短文本或细化问题后重试。', 422);
  if (typeof text !== 'string' || !text.trim()) throw new AppError('模型未返回有效文本，请重试。', 502);
  return text.trim();
}
