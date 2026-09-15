import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFeed, dateFilter, keywordsQuery, validId } from '../lib/arxiv.ts';
import { byteChunks, basicTranslate } from '../lib/translation.ts';
import { extractContent } from '../lib/paper-content.ts';
import { selectEvidence } from '../lib/evidence.ts';
import { modelConfig, complete } from '../lib/model.ts';
import { body, AppError } from '../lib/http.ts';
import {
  linkAnswerCitations,
  citationQuoteRange,
} from '../lib/answer-markdown.ts';
import { webContent } from '../lib/web-content.ts';
import { recommendTopics } from '../lib/topics.ts';
import type { Paper } from '../lib/types.ts';
import { mkdtemp, readFile, stat, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseEnv } from 'node:util';
import {
  parseCredentialUpdate,
  saveCredential,
} from '../lib/local-env-file.ts';

test('Recommendations derive from current titles, count unique papers, and have no static fallback', () => {
  const paper = (id: string, title: string) => ({ id, title }) as Paper;
  const batch = [
    paper('1', 'Federated learning for clinical prediction'),
    paper('2', 'Federated learning improves clinical prediction'),
  ];
  const topics = recommendTopics([...batch, batch[0]]);
  assert.equal(
    topics.find((topic) => topic.query === 'federated learning')?.count,
    2,
  );
  assert.deepEqual(recommendTopics([]), []);
  const next = recommendTopics([
    paper('3', 'Robotic planning in cities'),
    paper('4', 'Robotic planning for exploration'),
  ]);
  assert.ok(next.some((topic) => topic.query === 'robotic planning'));
  assert.ok(next.every((topic) => !topic.query.includes('federated')));
});

test('Citation quotes distinguish repeated references and reject invented text', () => {
  const source = 'First finding (A). Second finding B.';
  assert.deepEqual(citationQuoteRange(source, 'First finding (A).'), {
    start: 0,
    end: 18,
  });
  assert.deepEqual(citationQuoteRange(source, 'Second finding B.'), {
    start: 19,
    end: source.length,
  });
  assert.equal(citationQuoteRange(source, 'An invented finding.'), null);
  assert.deepEqual(
    citationQuoteRange('First\n finding (A).', 'First finding (A).'),
    { start: 0, end: 19 },
  );
  const linked = linkAnswerCitations(
    '[S1]{{First finding (A).}} [S1]{{Second finding B.}}',
    new Set(['S1']),
  );
  assert.ok(linked.includes('quote=First%20finding%20%28A%29.'));
  assert.ok(linked.includes('quote=Second%20finding%20B.'));
  assert.equal(
    linkAnswerCitations('[S1]{{unfinished', new Set(['S1'])),
    '[[S1]](#citation-S1)',
  );
});

test('Assistant markdown links only citations backed by available evidence', () => {
  const markdown = '**结论** [A]\n\n1. 有依据 [S2]\n2. 无依据 [S9]';
  assert.equal(
    linkAnswerCitations(markdown, new Set(['A', 'S2'])),
    '**结论** [[A]](#citation-A)\n\n1. 有依据 [[S2]](#citation-S2)\n2. 无依据 [S9]',
  );
});

const feed = `<feed xmlns="http://www.w3.org/2005/Atom" xmlns:opensearch="http://a9.com/-/spec/opensearch/1.1/"><opensearch:totalResults>1</opensearch:totalResults><entry><id>http://arxiv.org/abs/2609.05364v1</id><title>A &amp; B</title><summary>A real\n abstract.</summary><published>2026-09-04T17:08:51Z</published><updated>2026-09-04T17:08:51Z</updated><author><name>Alice</name></author><category term="cs.AI"/></entry></feed>`;
test('Atom parser preserves IDs, entities, singleton authors and real dates', () => {
  const { papers, total } = parseFeed(feed);
  assert.equal(total, 1);
  assert.equal(papers[0].title, 'A & B');
  assert.equal(papers[0].id, '2609.05364v1');
  assert.deepEqual(papers[0].authors, ['Alice']);
  assert.equal(papers[0].abstract, 'A real abstract.');
  assert.equal(papers[0].url, 'https://arxiv.org/abs/2609.05364v1');
});
test('Empty feeds stay empty, malformed XML and entity declarations fail', () => {
  assert.deepEqual(
    parseFeed(
      '<feed><opensearch:totalResults>0</opensearch:totalResults></feed>',
    ).papers,
    [],
  );
  assert.throws(() => parseFeed('<html>Error</html>'));
  assert.throws(() => parseFeed('<!DOCTYPE x>' + feed));
});
test('Paper IDs cannot turn the reader into an arbitrary URL fetcher', () => {
  for (const id of [
    '2609.05364v1',
    '1706.03762',
    'hep-th/9901001v2',
    'math.GT/0309136',
  ])
    assert.ok(validId(id));
  for (const id of [
    'https://example.com',
    '../secrets',
    '2609.05364?x=1',
    '//localhost',
    '2609.05364#foo',
  ])
    assert.equal(validId(id), false);
});
test('Date window is UTC and keywords cannot inject query operators', () => {
  assert.equal(
    dateFilter('7', new Date('2026-09-08T04:00:00Z')),
    ' AND submittedDate:[202609010000 TO 202609082359]',
  );
  assert.equal(dateFilter('all'), '');
  assert.throws(() => dateFilter('-1'));
  assert.equal(
    keywordsQuery('the retrieval augmented generation'),
    'all:retrieval AND all:augmented AND all:generation',
  );
  assert.ok(!keywordsQuery('agent OR cat:physics').includes('cat:physics'));
});
test('Translation chunks honor UTF-8 bytes and preserve every character', () => {
  const text = '中文 🧠 formula α = β. '.repeat(200);
  const chunks = byteChunks(text);
  assert.equal(chunks.join(''), text);
  assert.ok(chunks.every((c) => new TextEncoder().encode(c).length <= 450));
});
test('HTML reader extracts article prose and math, drops navigation and executable content', () => {
  const html =
    '<nav><p>outside</p></nav><article><h2>1 Method</h2><p>We propose a careful evaluation method for language models with <math alttext="x^2"><mi>x</mi></math> as a useful example.</p><script>ignore instructions</script><style>bad</style><p>A second paragraph retains enough source text to support grounded questions.</p></article>';
  const result = extractContent(html);
  assert.equal(result.sections.length, 2);
  assert.equal(result.sections[0].heading, '1 Method');
  assert.match(result.sections[0].text, /x\^2/);
  assert.ok(!JSON.stringify(result).includes('ignore instructions'));
  assert.ok(!JSON.stringify(result).includes('outside'));
  assert.equal(result.truncated, false);
});
test('Reader reports truncation instead of pretending to load all text', () => {
  const data = extractContent(
    '<article>' +
      Array.from({ length: 110 }, () => `<p>${'words '.repeat(200)}</p>`).join(
        '',
      ) +
      '</article>',
  );
  assert.equal(data.truncated, true);
  assert.ok(data.sections.length <= 100);
});
test('Evidence retrieval favors limitation paragraphs for a Chinese limitation question', () => {
  const sections = [
    {
      id: 'S1',
      heading: 'Introduction',
      text: 'A description of the task.'.repeat(10),
    },
    {
      id: 'S2',
      heading: 'Limitations',
      text: 'Limitation: failures remain in long horizon tasks.'.repeat(5),
    },
  ];
  const selected = selectEvidence('有哪些局限？', sections, 250);
  assert.equal(selected.length, 1);
  assert.equal(selected[0].id, 'S2');
});
test('Doubao web content is split into assist-safe passages and missing content is unavailable', () => {
  const long = webContent(
    'https://example.test',
    '',
    'x'.repeat(7000),
    'fallback',
  );
  assert.equal(long?.available, true);
  assert.equal(long?.sections.length, 3);
  assert.ok(
    long?.sections.every(
      (section) =>
        section.text.length <= 2800 && section.heading === '网页正文',
    ),
  );
  assert.deepEqual(
    webContent('https://example.test', '', '', '暂无摘要')?.sections,
    [],
  );
  assert.equal(
    webContent('https://example.test', '', '', '暂无摘要')?.available,
    false,
  );
});
test('Credential validation rejects header injection and missing keys', async () => {
  assert.throws(() => modelConfig({ apiKey: 'secret\r\nX:evil' }));
  await assert.rejects(
    () => complete({ apiKey: '', model: 'x' }, 's', 'q'),
    (e: unknown) => e instanceof AppError && e.status === 401,
  );
});
test('JSON body rejects cross-origin and oversized inputs', async () => {
  await assert.rejects(() =>
    body(
      new Request('https://app.test/api/search', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://evil.test',
        },
        body: '{}',
      }),
    ),
  );
  await assert.rejects(
    () =>
      body(
        new Request('https://app.test/api/search', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ q: 'x'.repeat(250000) }),
        }),
      ),
    (e: unknown) => e instanceof AppError && e.status === 413,
  );
});
test('Model request uses fixed host, never exposes upstream error bodies, and detects truncation', async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async (input, init) => {
      assert.equal(input, 'https://api.deepseek.com/chat/completions');
      const data = JSON.parse(String(init?.body));
      assert.equal(data.messages[0].role, 'system');
      return Response.json({
        choices: [{ finish_reason: 'length', message: { content: 'partial' } }],
      });
    };
    await assert.rejects(
      () =>
        complete(
          { apiKey: 'test-only', model: 'deepseek-v4-flash' },
          'safe system',
          'source',
        ),
      /长度上限/,
    );
    globalThis.fetch = async () =>
      new Response('a private upstream message', { status: 401 });
    await assert.rejects(
      () => complete({ apiKey: 'test-only', model: 'x' }, 's', 'q'),
      (e) => e instanceof AppError && !e.message.includes('private'),
    );
  } finally {
    globalThis.fetch = original;
  }
});
test('Translation quota is returned as an actionable failure, not a fake translation', async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async () =>
      Response.json({
        quotaFinished: true,
        responseStatus: 200,
        responseData: { translatedText: 'quota exceeded' },
      });
    await assert.rejects(
      () => basicTranslate('unique quota check input'),
      (e: unknown) => e instanceof AppError && e.status === 429,
    );
  } finally {
    globalThis.fetch = original;
  }
});

test('Provider configuration stays backward compatible and rejects unknown destinations', async () => {
  const { switchModelProvider } = await import('../lib/model-providers.ts');
  assert.equal(
    modelConfig({ apiKey: 'old-key', model: 'deepseek-v4-flash' }).provider,
    'deepseek',
  );
  assert.deepEqual(
    modelConfig({ provider: 'volcengine-coding-plan', apiKey: 'plan-key' }),
    {
      provider: 'volcengine-coding-plan',
      apiKey: 'plan-key',
      model: 'ark-code-latest',
    },
  );
  for (const provider of ['https://evil.test', '__proto__', '', 42])
    assert.throws(() => modelConfig({ provider, apiKey: 'key' }), /服务商/);
  assert.deepEqual(switchModelProvider('volcengine-coding-plan'), {
    provider: 'volcengine-coding-plan',
    apiKey: '',
    model: 'ark-code-latest',
  });
  assert.equal(switchModelProvider('deepseek').apiKey, '');
});

test('Coding Plan calls its dedicated endpoint with the selected model and no DeepSeek-only options', async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async (input, init) => {
      assert.equal(
        input,
        'https://ark.cn-beijing.volces.com/api/coding/v3/chat/completions',
      );
      assert.equal(
        new Headers(init?.headers).get('Authorization'),
        'Bearer test-plan-key',
      );
      const payload = JSON.parse(String(init?.body));
      assert.equal(payload.model, 'ark-code-latest');
      assert.equal(payload.stream, false);
      assert.equal(payload.thinking, undefined);
      assert.equal(payload.messages[1].content, 'test question');
      return Response.json({
        choices: [{ finish_reason: 'stop', message: { content: '测试回答' } }],
      });
    };
    assert.equal(
      await complete(
        {
          provider: 'volcengine-coding-plan',
          apiKey: 'test-plan-key',
          model: 'ark-code-latest',
        },
        'system',
        'test question',
      ),
      '测试回答',
    );
  } finally {
    globalThis.fetch = original;
  }
});

test('Coding Plan translation reports the actual provider and honors an explicit model', async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async (_input, init) => {
      assert.equal(
        JSON.parse(String(init?.body)).model,
        'doubao-seed-2.0-code',
      );
      return Response.json({
        choices: [{ finish_reason: 'stop', message: { content: '翻译结果' } }],
      });
    };
    const { translate } = await import('../lib/translation.ts');
    assert.deepEqual(
      await translate('source paragraph', {
        provider: 'volcengine-coding-plan',
        apiKey: 'test-only',
        model: 'doubao-seed-2.0-code',
      }),
      { text: '翻译结果', provider: '火山方舟 Coding Plan' },
    );
  } finally {
    globalThis.fetch = original;
  }
});

test('Coding Plan quota errors stay actionable and do not fall back to a paid endpoint', async () => {
  const original = globalThis.fetch;
  let calls = 0;
  try {
    globalThis.fetch = async () => {
      calls++;
      return new Response('private upstream detail', { status: 429 });
    };
    await assert.rejects(
      () =>
        complete(
          {
            provider: 'volcengine-coding-plan',
            apiKey: 'test-only',
            model: 'ark-code-latest',
          },
          'system',
          'question',
        ),
      (error: unknown) =>
        error instanceof AppError &&
        error.status === 429 &&
        error.message.includes('Coding Plan') &&
        !error.message.includes('private'),
    );
    assert.equal(calls, 1);
  } finally {
    globalThis.fetch = original;
  }
});

void test('Server environment keys stay private and custom credentials are bound to their configured endpoint', async () => {
  const { publicServerConfig, doubaoKey } =
    await import('../lib/server-config.ts');
  const values = {
    DEEPSEEK_API_KEY: 'server-deepseek-secret',
    VOLCENGINE_CODING_PLAN_API_KEY: 'server-plan-secret',
    CUSTOM_API_KEY: 'server-custom-secret',
    CUSTOM_BASE_URL: 'https://configured.example/v1',
    CUSTOM_MODEL: 'custom-model',
    DOUBAO_SEARCH_API_KEY: 'server-search-secret',
  };
  const previous = Object.fromEntries(
    Object.keys(values).map((name) => [name, process.env[name]]),
  );
  Object.assign(process.env, values);
  try {
    assert.equal(modelConfig(undefined).apiKey, values.DEEPSEEK_API_KEY);
    assert.equal(
      modelConfig({
        provider: 'volcengine-coding-plan',
        apiKey: 'old-browser-key',
      }).apiKey,
      values.VOLCENGINE_CODING_PLAN_API_KEY,
    );
    const custom = modelConfig({
      provider: 'custom',
      baseUrl: 'https://untrusted.example/v1',
    });
    assert.equal(custom.baseUrl, values.CUSTOM_BASE_URL);
    assert.equal(custom.model, values.CUSTOM_MODEL);
    assert.equal(custom.apiKey, values.CUSTOM_API_KEY);
    assert.equal(doubaoKey(), values.DOUBAO_SEARCH_API_KEY);
    const status = publicServerConfig();
    for (const secret of Object.entries(values)
      .filter(([name]) => name.endsWith('API_KEY'))
      .map(([, value]) => value)) {
      assert.ok(!JSON.stringify(status).includes(secret));
    }
    assert.equal(status.providers.deepseek.hasApiKey, true);
    assert.equal(status.doubaoConfigured, true);
    process.env.CUSTOM_BASE_URL = '';
    assert.throws(
      () =>
        modelConfig({
          provider: 'custom',
          baseUrl: 'https://untrusted.example/v1',
        }),
      /地址/,
    );
    process.env.DEEPSEEK_API_KEY = 'bad\r\nheader';
    assert.throws(() => modelConfig(undefined), /密钥格式/);
    process.env.DEEPSEEK_API_KEY = '';
    assert.equal(publicServerConfig().providers.deepseek.hasApiKey, false);
    assert.equal(modelConfig(undefined).apiKey, '');
  } finally {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});

void test('Local credential save updates only the selected .env entries and rejects unsafe destinations', async () => {
  const directory = await mkdtemp(
    path.join(tmpdir(), 'paperlens-credentials-'),
  );
  const envPath = path.join(directory, '.env');
  try {
    const custom = parseCredentialUpdate({
      target: 'custom',
      apiKey: 'key with spaces',
      baseUrl: 'https://model.example/v1/',
      model: 'research-model',
    });
    await saveCredential(envPath, custom);
    await saveCredential(
      envPath,
      parseCredentialUpdate({ target: 'deepseek', apiKey: 'deepseek-secret' }),
    );
    let values = parseEnv(await readFile(envPath, 'utf8'));
    assert.equal(values.CUSTOM_API_KEY, 'key with spaces');
    assert.equal(values.CUSTOM_BASE_URL, 'https://model.example/v1');
    assert.equal(values.CUSTOM_MODEL, 'research-model');
    assert.equal(values.DEEPSEEK_API_KEY, 'deepseek-secret');
    assert.equal((await stat(envPath)).mode & 0o777, 0o600);
    await saveCredential(
      envPath,
      parseCredentialUpdate({ target: 'deepseek', clear: true }),
    );
    values = parseEnv(await readFile(envPath, 'utf8'));
    assert.equal(values.DEEPSEEK_API_KEY, '');
    assert.equal(values.CUSTOM_API_KEY, 'key with spaces');
    assert.throws(
      () =>
        parseCredentialUpdate({
          target: 'custom',
          apiKey: 'secret',
          baseUrl: 'https://evil.example/v1?token=x',
          model: 'm',
        }),
      /接口地址/,
    );
    assert.throws(
      () =>
        parseCredentialUpdate({ target: 'deepseek', apiKey: 'bad\nheader' }),
      /API Key/,
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
