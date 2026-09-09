import type { ModelConfig, ModelProvider } from './types.ts';

// Fixed official endpoints: client input cannot override the destination of an API key.
export const MODEL_PROVIDERS = {
  deepseek: {
    label: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com',
    defaultModel: 'deepseek-v4-flash',
    keyLabel: 'DeepSeek API Key',
    keyUrl: 'https://platform.deepseek.com/api_keys',
    modelHint: '填写你有权限调用的 DeepSeek 模型名称。',
  },
  'volcengine-coding-plan': {
    label: '火山方舟 Coding Plan',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/coding/v3',
    defaultModel: 'ark-code-latest',
    keyLabel: '火山 Coding Plan API Key',
    keyUrl: 'https://console.volcengine.com/ark/region:ark+cn-beijing/apikey',
    modelHint:
      'ark-code-latest 跟随方舟控制台选择的模型；也可填写套餐支持的模型名称。使用 Coding Plan 专用 Key。',
  },
  custom: {
    label: '自定义（OpenAI 兼容）',
    baseUrl: '',
    defaultModel: '',
    keyLabel: '自定义 API Key',
    keyUrl: '',
    modelHint:
      '接口需兼容 OpenAI Chat Completions（/v1/chat/completions），填写你要调用的模型名称。',
  },
} as const;

export function getModelProvider(provider: ModelProvider = 'deepseek') {
  return MODEL_PROVIDERS[provider];
}
export function switchModelProvider(provider: ModelProvider): ModelConfig {
  const meta = MODEL_PROVIDERS[provider];
  return provider === 'custom'
    ? { provider, apiKey: '', model: meta.defaultModel, baseUrl: '' }
    : { provider, apiKey: '', model: meta.defaultModel };
}
