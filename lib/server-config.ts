// Server-only configuration: never import this module into client components.
import { AppError } from './http.ts';
import { getModelProvider } from './model-providers.ts';
import type { ModelProvider } from './types.ts';

export function serverModelConfig(provider: ModelProvider) {
  const prefix = {
    deepseek: 'DEEPSEEK',
    'volcengine-coding-plan': 'VOLCENGINE_CODING_PLAN',
    custom: 'CUSTOM',
  }[provider];
  const apiKey = process.env[`${prefix}_API_KEY`]?.trim() || '';
  if (apiKey.length > 500 || /[\r\n]/.test(apiKey))
    throw new AppError('服务端模型密钥格式有误，请检查本地 .env。');
  return {
    apiKey,
    model:
      (provider === 'custom' ? process.env.CUSTOM_MODEL?.trim() : '') ||
      getModelProvider(provider).defaultModel,
    ...(provider === 'custom'
      ? { baseUrl: process.env.CUSTOM_BASE_URL?.trim() || '' }
      : {}),
  };
}

export function doubaoKey() {
  const key =
    process.env.DOUBAO_SEARCH_API_KEY?.trim() ||
    process.env.DOUBAO_API_KEY?.trim() ||
    '';
  if (key.length > 500 || /[\r\n]/.test(key))
    throw new AppError('服务端豆包搜索密钥格式有误，请检查本地 .env。');
  return key;
}

export function publicServerConfig() {
  const providers = Object.fromEntries(
    (['deepseek', 'volcengine-coding-plan', 'custom'] as const).map(
      (provider) => {
        const { apiKey, ...config } = serverModelConfig(provider);
        return [provider, { ...config, hasApiKey: Boolean(apiKey) }];
      },
    ),
  );
  return { providers, doubaoConfigured: Boolean(doubaoKey()) };
}
