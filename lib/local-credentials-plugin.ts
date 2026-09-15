import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import type { Plugin } from 'vite';
import { parseCredentialUpdate, saveCredential } from './local-env-file.ts';

const ROUTE = '/api/local-credentials';
let pending = Promise.resolve();
const loopback = (address: string | undefined) =>
  address === '127.0.0.1' ||
  address === '::1' ||
  address === '::ffff:127.0.0.1';
function json(response: ServerResponse, status: number, value: unknown) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(JSON.stringify(value));
}
async function readJson(request: IncomingMessage) {
  let body = '';
  for await (const chunk of request) {
    body += chunk.toString();
    if (body.length > 4096) throw new Error('请求内容过长。');
  }
  try {
    return JSON.parse(body) as unknown;
  } catch {
    throw new Error('请求必须是 JSON。');
  }
}
export function localCredentialsPlugin(): Plugin {
  return {
    name: 'paperlens-local-credentials',
    apply: 'serve',
    configureServer(server) {
      const envPath = path.join(server.config.root, '.env');
      server.middlewares.use(async (request, response, next) => {
        if (request.url?.split('?')[0] !== ROUTE) return next();
        // A local file writer must never be reachable from another machine or origin.
        const hostname = request.headers.host;
        const allowedHost =
          hostname &&
          /^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(hostname);
        const origin = request.headers.origin;
        let originUrl: URL | undefined;
        try {
          if (origin) originUrl = new URL(origin);
        } catch {
          // Reject malformed origins below.
        }
        if (
          !loopback(request.socket.remoteAddress) ||
          !allowedHost ||
          !originUrl ||
          originUrl.origin !== `http://${hostname}` ||
          !['localhost', '127.0.0.1', '[::1]'].includes(originUrl.hostname)
        ) {
          return json(response, 403, { error: '仅允许本机页面修改密钥。' });
        }
        if (request.method !== 'POST')
          return json(response, 405, { error: '不支持的请求方法。' });
        if (!request.headers['content-type']?.includes('application/json'))
          return json(response, 415, { error: '请发送 JSON 请求。' });
        try {
          const update = parseCredentialUpdate(await readJson(request));
          const task = pending.then(() => saveCredential(envPath, update));
          pending = task.catch(() => {});
          await task;
          json(response, 200, { saved: true });
        } catch (error) {
          json(response, 400, {
            error: error instanceof Error ? error.message : '保存失败。',
          });
        }
      });
    },
  };
}
