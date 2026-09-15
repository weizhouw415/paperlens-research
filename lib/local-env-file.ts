import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';

const NAMES = {
  deepseek: 'DEEPSEEK_API_KEY',
  'volcengine-coding-plan': 'VOLCENGINE_CODING_PLAN_API_KEY',
  custom: 'CUSTOM_API_KEY',
  doubao: 'DOUBAO_SEARCH_API_KEY',
} as const;
export type CredentialTarget = keyof typeof NAMES;
export type CredentialUpdate = {
  target: CredentialTarget;
  apiKey?: string;
  clear?: boolean;
  baseUrl?: string;
  model?: string;
};

export function parseCredentialUpdate(raw: unknown): CredentialUpdate {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw))
    throw new Error('请求格式无效。');
  const input = raw as Record<string, unknown>;
  if (typeof input.target !== 'string' || !Object.hasOwn(NAMES, input.target))
    throw new Error('不支持的服务商。');
  const target = input.target as CredentialTarget;
  const clear = input.clear === true;
  if (input.clear !== undefined && typeof input.clear !== 'boolean')
    throw new Error('清除选项无效。');
  if (
    input.apiKey !== undefined &&
    (typeof input.apiKey !== 'string' ||
      input.apiKey.length > 500 ||
      /[\r\n]/.test(input.apiKey))
  )
    throw new Error('API Key 格式无效。');
  const apiKey =
    typeof input.apiKey === 'string' ? input.apiKey.trim() : undefined;
  if (clear && apiKey) throw new Error('不能同时保存和清除密钥。');
  if (!clear && !apiKey) throw new Error('请输入 API Key。');
  if (target === 'custom' && !clear) {
    if (
      typeof input.baseUrl !== 'string' ||
      input.baseUrl.length > 500 ||
      /[\r\n]/.test(input.baseUrl)
    )
      throw new Error('请输入有效的接口地址。');
    let url: URL;
    try {
      url = new URL(input.baseUrl);
    } catch {
      throw new Error('请输入有效的接口地址。');
    }
    if (
      !['http:', 'https:'].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      throw new Error(
        '接口地址必须是 http(s) 网址，且不能包含账号或查询参数。',
      );
    if (
      typeof input.model !== 'string' ||
      !/^[a-zA-Z0-9_.:/-]{1,100}$/.test(input.model.trim())
    )
      throw new Error('请输入有效的模型名称。');
  }
  return {
    target,
    clear,
    apiKey,
    ...(target === 'custom' && !clear
      ? {
          baseUrl: (input.baseUrl as string).trim().replace(/\/+$/, ''),
          model: (input.model as string).trim(),
        }
      : {}),
  };
}

export function updateEnvContent(content: string, update: CredentialUpdate) {
  const changes: Record<string, string> = {
    [NAMES[update.target]]: update.clear ? '' : update.apiKey || '',
  };
  if (update.target === 'custom' && !update.clear) {
    changes.CUSTOM_BASE_URL = update.baseUrl || '';
    changes.CUSTOM_MODEL = update.model || '';
  }
  const lines = content.split(/\r?\n/);
  const seen = new Set<string>();
  const result = lines.map((line) => {
    const match = /^\s*([A-Z][A-Z0-9_]*)\s*=/.exec(line);
    const name = match?.[1];
    if (!name || !Object.hasOwn(changes, name)) return line;
    seen.add(name);
    return `${name}=${JSON.stringify(changes[name])}`;
  });
  for (const [name, value] of Object.entries(changes)) {
    if (!seen.has(name)) result.push(`${name}=${JSON.stringify(value)}`);
  }
  return result.join('\n').replace(/\n*$/, '\n');
}

export async function saveCredential(
  envPath: string,
  update: CredentialUpdate,
) {
  let content = '';
  try {
    content = await fs.readFile(envPath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  const next = updateEnvContent(content, update);
  const temporary = path.join(
    path.dirname(envPath),
    `.env-${randomUUID()}.tmp`,
  );
  try {
    await fs.writeFile(temporary, next, { mode: 0o600, flag: 'wx' });
    await fs.rename(temporary, envPath);
  } finally {
    await fs.rm(temporary, { force: true });
  }
}
