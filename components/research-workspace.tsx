'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  ChevronRight,
  CircleHelp,
  Compass,
  ExternalLink,
  FileText,
  Languages,
  Loader2,
  Search,
  Send,
  Settings2,
  Sparkles,
  Telescope,
  X,
} from 'lucide-react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  HoverCard,
  HoverCardTrigger,
  HoverCardContent,
} from '@/components/ui/hover-card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { Sidebar, SidebarProvider } from '@/components/ui/sidebar';
import {
  Sheet,
  SheetContent,
  SheetTitle,
  SheetDescription,
} from '@/components/ui/sheet';
import { useIsMobile } from '@/hooks/use-mobile';
import { registerResearchTools } from '@/lib/webmcp';
import { getModelProvider, switchModelProvider } from '@/lib/model-providers';
import { linkAnswerCitations, citationQuoteRange } from '@/lib/answer-markdown';
import type {
  ModelConfig,
  ModelProvider,
  Paper,
  PaperContent,
  SearchResult,
} from '@/lib/types';

import type { TopicRecommendations } from '@/lib/topics';

const CONFIG_STORAGE_KEY = 'paperlens.model-config';
const DOUBAO_KEY_STORAGE_KEY = 'paperlens.doubao-search-key';

// 从浏览器本地存储读取上次保存的模型配置；解析失败时回退到默认配置。
function loadStoredConfig(): ModelConfig {
  if (typeof window === 'undefined') return switchModelProvider('deepseek');
  try {
    const saved = JSON.parse(localStorage.getItem(CONFIG_STORAGE_KEY) || '');
    if (!saved || typeof saved !== 'object')
      return switchModelProvider('deepseek');
    const provider =
      saved.provider === 'volcengine-coding-plan' || saved.provider === 'custom'
        ? saved.provider
        : 'deepseek';
    const config = switchModelProvider(provider);

    const model = typeof saved.model === 'string' ? saved.model.trim() : '';
    if (model) config.model = model;
    if (
      provider === 'custom' &&
      typeof saved.baseUrl === 'string' &&
      saved.baseUrl
    )
      config.baseUrl = saved.baseUrl;
    return config;
  } catch {
    return switchModelProvider('deepseek');
  }
}

async function request<T>(
  url: string,
  body: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });
  const data = (await res.json()) as T & { error?: string };
  if (!res.ok) throw new Error(data.error || '暂时无法完成请求，请重试。');
  return data;
}

function Choice({
  value,
  onChange,
  label,
  options,
}: {
  value: string;
  onChange: (v: string) => void;
  label: string;
  options: [string, string][];
}) {
  return (
    <Select value={value} onValueChange={(v) => v && onChange(v)}>
      <SelectTrigger aria-label={label} className="choice">
        <SelectValue>{options.find((o) => o[0] === value)?.[1]}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {options.map(([v, text]) => (
          <SelectItem key={v} value={v}>
            {text}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export default function ResearchWorkspace() {
  const [recommendations, setRecommendations] =
    useState<TopicRecommendations | null>(null);
  const [topicsLoading, setTopicsLoading] = useState(true);
  const [topicsError, setTopicsError] = useState('');
  const [topicsRefresh, setTopicsRefresh] = useState(0);
  const topics = recommendations?.topics || [];
  useEffect(() => {
    const controller = new AbortController();
    async function loadTopics() {
      setTopicsLoading(true);
      setTopicsError('');
      try {
        const response = await fetch('/api/topics', {
          signal: controller.signal,
        });
        const data = (await response.json()) as TopicRecommendations & {
          error?: string;
        };
        if (!response.ok) throw new Error(data.error || '推荐暂不可用');
        setRecommendations(data);
      } catch (error) {
        if (!controller.signal.aborted)
          setTopicsError(
            error instanceof Error ? error.message : '推荐暂不可用',
          );
      } finally {
        if (!controller.signal.aborted) setTopicsLoading(false);
      }
    }
    void loadTopics();
    const timer = window.setInterval(() => void loadTopics(), 3_600_000);
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [topicsRefresh]);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState('submittedDate');
  const [period, setPeriod] = useState('all');
  const [source, setSource] = useState<'arxiv' | 'doubao'>('arxiv');
  const [result, setResult] = useState<SearchResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<Paper | null>(null);
  const [settings, setSettings] = useState(false);
  // 浏览器仅保存服务商、模型名称等非敏感偏好。
  const [preferences, setConfig] = useState<ModelConfig>(() =>
    switchModelProvider('deepseek'),
  );
  const [configLoaded, setConfigLoaded] = useState(false);
  const [serverSettings, setServerSettings] = useState<{
    providers: Record<
      ModelProvider,
      { model: string; baseUrl?: string; hasApiKey: boolean }
    >;
    doubaoConfigured: boolean;
  } | null>(null);
  const [settingsError, setSettingsError] = useState('');
  const [modelKeyDraft, setModelKeyDraft] = useState('');
  const [doubaoKeyDraft, setDoubaoKeyDraft] = useState('');
  const [savingKey, setSavingKey] = useState(false);
  const [keyMessage, setKeyMessage] = useState('');

  const config = useMemo(() => {
    const stored =
      serverSettings?.providers[preferences.provider || 'deepseek'];
    return {
      ...preferences,
      model: preferences.model || stored?.model || '',
      ...(preferences.provider === 'custom' && stored?.hasApiKey
        ? { baseUrl: preferences.baseUrl || stored.baseUrl || '' }
        : {}),
      hasApiKey: stored?.hasApiKey || false,
    };
  }, [preferences, serverSettings]);
  const provider = getModelProvider(config.provider);
  const [history, setHistory] = useState<string[]>([]);
  const searchAbort = useRef<AbortController | null>(null);
  const latestSearch = useRef(0);

  useEffect(() => {
    setConfig(loadStoredConfig());
    try {
      localStorage.removeItem(DOUBAO_KEY_STORAGE_KEY);
    } catch {
      /* 浏览器存储可能不可用 */
    }
    setConfigLoaded(true);
  }, []);

  useEffect(() => {
    if (!configLoaded) return;
    try {
      const { provider, model, baseUrl } = preferences;
      localStorage.setItem(
        CONFIG_STORAGE_KEY,
        JSON.stringify({ provider, model, baseUrl }),
      );
    } catch {
      /* 浏览器存储可能不可用 */
    }
  }, [preferences, configLoaded]);

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/settings', { cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        const data = (await response.json()) as NonNullable<
          typeof serverSettings
        > & { error?: string };
        if (!response.ok) throw new Error(data.error || '无法读取服务端配置。');
        setServerSettings(data);
        setSettingsError('');
      })
      .catch((error) => {
        if (!controller.signal.aborted) setSettingsError(error.message);
      });
    return () => controller.abort();
  }, [settings]);

  async function saveKey(target: ModelProvider | 'doubao', clear = false) {
    setSavingKey(true);
    setKeyMessage('');
    try {
      const response = await fetch('/api/local-credentials', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          target,
          clear,
          apiKey: clear
            ? undefined
            : target === 'doubao'
              ? doubaoKeyDraft
              : modelKeyDraft,
          ...(target === 'custom' && !clear
            ? { baseUrl: config.baseUrl, model: config.model }
            : {}),
        }),
      });
      const data = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(data.error || '保存失败。');
      if (target === 'doubao') setDoubaoKeyDraft('');
      else setModelKeyDraft('');
      setKeyMessage(clear ? '密钥已清除。' : '密钥已保存到本地 .env。');
      // Vite restarts its Worker after .env changes. Refresh public status once it is ready.
      for (let attempt = 0; attempt < 6; attempt++) {
        await new Promise((resolve) => window.setTimeout(resolve, 500));
        try {
          const statusResponse = await fetch('/api/settings', {
            cache: 'no-store',
          });
          if (!statusResponse.ok) continue;
          const status = (await statusResponse.json()) as NonNullable<
            typeof serverSettings
          >;
          const configured =
            target === 'doubao'
              ? status.doubaoConfigured
              : status.providers[target].hasApiKey;
          if (configured === !clear) {
            setServerSettings(status);
            break;
          }
        } catch {
          /* Worker is restarting */
        }
      }
    } catch (error) {
      setKeyMessage(error instanceof Error ? error.message : '保存失败。');
    } finally {
      setSavingKey(false);
    }
  }

  const search = useCallback(
    async (text: string, start = 0) => {
      if (!text.trim()) {
        setError('请输入一个研究方向或英文关键词。');
        return;
      }
      searchAbort.current?.abort();
      const ctrl = new AbortController();
      searchAbort.current = ctrl;
      const id = ++latestSearch.current;
      setQuery(text);
      setLoading(true);
      setError('');
      setSelected(null);
      try {
        const data = await request<SearchResult>(
          '/api/search',
          {
            query: text,
            sort,
            period,
            start,
            config,
            source,
          },
          ctrl.signal,
        );
        if (id !== latestSearch.current) return;
        setResult(data);
        setHistory((prev) =>
          [text, ...prev.filter((q) => q !== text)].slice(0, 5),
        );
        return {
          papers: data.papers.map((p) => ({
            id: p.id,
            title: p.title,
            published: p.published,
          })),
          total: data.total,
        };
      } catch (e) {
        if (!ctrl.signal.aborted) {
          setError(e instanceof Error ? e.message : '检索失败，请重试。');
          setResult(null);
        }
      } finally {
        if (id === latestSearch.current) setLoading(false);
      }
    },
    [sort, period, config, source],
  );

  useEffect(() => () => searchAbort.current?.abort(), []);
  const actions = useRef({ search, result });
  actions.current = { search, result };
  useEffect(
    () =>
      registerResearchTools(
        (q) => actions.current.search(q),
        (id) => {
          const paper = actions.current.result?.papers.find((p) => p.id === id);
          if (!paper) throw new Error('该论文不在当前检索结果中。');
          setSelected(paper);
          return { id: paper.id, title: paper.title, opened: true };
        },
      ),
    [],
  );

  return (
    <div className="app-shell">
      <header className="app-header">
        <a className="brand" href="/" aria-label="PaperLens 首页">
          <span className="brand-icon">
            <Telescope size={23} />
          </span>
          <span>
            Paper<span className="brand-light">Lens</span>
            <small>RESEARCH WORKSPACE</small>
          </span>
        </a>
        <div className="header-center">
          <span className="live-dot" /> 让研究，从一个好问题开始
        </div>
        <button className="settings-button" onClick={() => setSettings(true)}>
          <Settings2 size={17} />
          <span>模型设置</span>
          {config.hasApiKey && <span className="live-dot" />}
        </button>
      </header>
      <SidebarProvider className="workspace">
        <Sidebar
          collapsible="none"
          className="research-sidebar"
          aria-label="研究方向"
        >
          <div className="sidebar-heading">
            <Compass size={17} />
            <span>发现论文</span>
            <span className="tiny-label">WORKSPACE</span>
          </div>
          <div className="sidebar-group">
            <p className="eyebrow">研究方向</p>
            {topicsLoading && !topics.length && (
              <p className="topics-status">正在读取近期论文…</p>
            )}
            {!topicsLoading && !topics.length && (
              <p className="topics-status">
                {topicsError
                  ? '推荐暂不可用，可直接搜索'
                  : '近期暂无足够的推荐样本'}
              </p>
            )}
            {topics.map((topic) => (
              <button
                key={topic.query}
                className={`topic-button ${query === topic.query ? 'active' : ''}`}
                onClick={() => void search(topic.query)}
                disabled={loading}
              >
                <span
                  className="topic-dot"
                  style={{ background: topic.color }}
                />
                {topic.name}
                <ChevronRight size={14} />
              </button>
            ))}
          </div>
          {history.length > 0 && (
            <div className="sidebar-group">
              <p className="eyebrow">本次检索</p>
              {history.map((text) => (
                <button
                  className="history-button"
                  key={text}
                  onClick={() => void search(text)}
                  disabled={loading}
                >
                  <Search size={14} />
                  <span>{text}</span>
                </button>
              ))}
            </div>
          )}
          <div className="source-card">
            <span className="source-symbol">
              a<span>r</span>Xiv
            </span>
            <p>
              <span className="live-dot" /> 实时论文来源
            </p>
            <small>
              直接检索 arXiv 公开论文
              <br />
              按发表时间发现新研究
            </small>
            <a href="https://arxiv.org" target="_blank" rel="noreferrer">
              访问数据源 <ExternalLink size={12} />
            </a>
          </div>
          <div className="sidebar-bottom">
            <BookOpen size={16} />
            <p>
              保持好奇，深入一层。<small>你的下一篇重要论文，就在这里。</small>
            </p>
          </div>
        </Sidebar>
        <main className={`main-workspace ${selected ? 'reading' : ''}`}>
          <div className="page-intro">
            <div>
              <div className="breadcrumb">
                我的研究空间 <ChevronRight size={13} /> 论文发现
              </div>
              <h1>
                探索你的下一个研究问题<span>。</span>
              </h1>
              <p>输入研究方向，找到新论文，也读懂新想法。</p>
            </div>
            <span className="edition">PAPERLENS / 01</span>
          </div>
          <form
            className="search-panel"
            onSubmit={(e) => {
              e.preventDefault();
              void search(query);
            }}
          >
            <div className="search-field">
              <Search size={22} />
              <input
                aria-label="研究方向"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="你想研究什么？例如：Agent 的长期记忆"
                maxLength={300}
              />
              {query && (
                <button
                  className="icon-button"
                  type="button"
                  aria-label="清空研究方向"
                  onClick={() => setQuery('')}
                >
                  <X size={16} />
                </button>
              )}
              <button
                className="primary-button search-submit"
                type="submit"
                disabled={loading}
              >
                {loading ? (
                  <Loader2 size={17} className="spin" />
                ) : (
                  <Sparkles size={17} />
                )}
                <span>{loading ? '正在检索' : '开始调研'}</span>
                {!loading && <ArrowRight size={16} />}
              </button>
            </div>
            <div className="search-options">
              <Choice
                value={source}
                onChange={(v) => setSource(v as 'arxiv' | 'doubao')}
                label="搜索来源"
                options={[
                  ['arxiv', 'arXiv 论文'],
                  ['doubao', '豆包联网'],
                ]}
              />
              <span className="option-divider" />
              {source === 'arxiv' && (
                <Choice
                  value={period}
                  onChange={setPeriod}
                  label="发表时间范围"
                  options={[
                    ['all', '全部时间'],
                    ['7', '最近 7 天'],
                    ['30', '最近 30 天'],
                    ['90', '最近 3 个月'],
                    ['365', '最近 1 年'],
                  ]}
                />
              )}
              {source === 'arxiv' && (
                <Choice
                  value={sort}
                  onChange={setSort}
                  label="排序方式"
                  options={[
                    ['submittedDate', '最新发表优先'],
                    ['relevance', '相关性优先'],
                  ]}
                />
              )}
              <span className="search-hint">更改筛选后重新检索</span>
            </div>
          </form>
          {error && (
            <div className="notice error" role="alert">
              <CircleHelp size={18} />
              <span>{error}</span>
              <button onClick={() => void search(query)}>重试</button>
            </div>
          )}
          {result?.warning && (
            <div className="notice" role="status">
              <CircleHelp size={17} />
              {result.warning}
            </div>
          )}
          <div className="results-heading">
            <div>
              <h2>{result ? '检索结果' : '从这里开始探索'}</h2>
              {result && (
                <span className="count">
                  {result.total.toLocaleString()}{' '}
                  {result.source === 'doubao' ? '条' : '篇'}
                </span>
              )}
            </div>
            <span>
              {loading
                ? '正在连接论文库…'
                : result
                  ? `检索于 ${new Date(result.fetchedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`
                  : '选择一个方向，开启本次调研'}
            </span>
          </div>
          {result && (
            <p className="query-label">
              检索式 <code>{result.expandedQuery}</code>
            </p>
          )}
          {loading ? (
            <div
              className="paper-list"
              aria-label="正在加载论文"
              aria-busy="true"
            >
              {[0, 1, 2].map((n) => (
                <div className="paper-card" key={n}>
                  <Skeleton className="h-4 w-28 mb-5" />
                  <Skeleton className="h-6 w-5/6 mb-3" />
                  <Skeleton className="h-4 w-full mb-2" />
                  <Skeleton className="h-4 w-2/3" />
                </div>
              ))}
            </div>
          ) : result ? (
            result.papers.length ? (
              <>
                <div className="paper-list">
                  {result.papers.map((paper, index) => (
                    <article
                      className={`paper-card ${selected?.id === paper.id ? 'selected' : ''}`}
                      key={paper.id}
                    >
                      <div className="paper-meta">
                        <span className="paper-number">
                          {String(result.start + index + 1).padStart(2, '0')}
                        </span>
                        <span className="category-tag">
                          {paper.source === 'web'
                            ? '网页'
                            : paper.categories[0]}
                        </span>
                        <span className="meta-date">
                          {paper.published.slice(0, 10)}
                        </span>
                        <span className="preprint">
                          {paper.source === 'web' ? paper.authors[0] : '预印本'}
                        </span>
                      </div>
                      <button
                        className="paper-title"
                        onClick={() => setSelected(paper)}
                      >
                        {paper.title}
                        <ArrowRight size={18} />
                      </button>
                      <p className="authors">
                        {paper.authors.slice(0, 4).join(' · ')}
                        {paper.authors.length > 4
                          ? ` 等 ${paper.authors.length} 位作者`
                          : ''}
                      </p>
                      <p className="paper-abstract">{paper.abstract}</p>
                      <div className="paper-footer">
                        <span>
                          {paper.source === 'web'
                            ? '豆包联网'
                            : `arXiv:${paper.id}`}
                        </span>
                        <div>
                          <a
                            href={paper.pdfUrl}
                            target="_blank"
                            rel="noreferrer"
                          >
                            <FileText size={14} />
                            PDF
                            <ExternalLink size={12} />
                          </a>
                          <button onClick={() => setSelected(paper)}>
                            <BookOpen size={15} />
                            阅读与翻译
                            <ArrowRight size={14} />
                          </button>
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
                <div className="pagination-row">
                  <button
                    className="secondary-button"
                    disabled={result.start === 0}
                    onClick={() =>
                      void search(result.query, Math.max(0, result.start - 10))
                    }
                  >
                    <ArrowLeft size={15} />
                    上一页
                  </button>
                  <span>第 {Math.floor(result.start / 10) + 1} 页</span>
                  <button
                    className="secondary-button"
                    disabled={!result.hasMore}
                    onClick={() => void search(result.query, result.start + 10)}
                  >
                    下一页
                    <ArrowRight size={15} />
                  </button>
                </div>
              </>
            ) : (
              <div className="empty-result">
                <Search size={35} />
                <h3>
                  {result.source === 'doubao'
                    ? '没有找到网页结果'
                    : '这个方向还没有找到论文'}
                </h3>
                <p>
                  {result.source === 'doubao'
                    ? '试试换一种说法或补充关键词。'
                    : '试试更简短的英文关键词，或扩大发表时间范围。'}
                </p>
              </div>
            )
          ) : (
            <>
              <div className="topics-status">
                <span>
                  {topicsLoading
                    ? '正在根据近期论文更新方向…'
                    : '近期论文中的活跃方向'}
                </span>
                <button
                  className="secondary-button"
                  disabled={topicsLoading}
                  onClick={() => setTopicsRefresh((value) => value + 1)}
                >
                  刷新推荐
                </button>
                <p>
                  arXiv · AI / 语言 / 视觉 / 机器学习 / 机器人 · 近 7 天，最多
                  100 篇 · 每小时更新
                </p>
                {recommendations && (
                  <p>
                    本次样本 {recommendations.sampleSize} 篇 · 更新于{' '}
                    {new Date(recommendations.fetchedAt).toLocaleString(
                      'zh-CN',
                    )}
                  </p>
                )}
                {topicsError && (
                  <p role="alert">
                    {topicsError}
                    {topics.length
                      ? '（仍显示上次推荐）'
                      : '，你仍可输入方向搜索。'}
                  </p>
                )}
                {!topicsLoading && !topicsError && !topics.length && (
                  <p>近期样本尚未形成重复话题，请直接搜索感兴趣的方向。</p>
                )}
              </div>
              <div className="discovery-grid">
                {topics.map((topic, i) => (
                  <button
                    className="discovery-card"
                    key={topic.query}
                    onClick={() => void search(topic.query)}
                  >
                    <div className="discovery-top">
                      <span className="discovery-number">0{i + 1}</span>
                      <ArrowRight size={18} />
                    </div>
                    <h3>{topic.name}</h3>
                    <p>近期样本中 {topic.count} 篇论文涉及</p>
                    <span className="discovery-query">
                      例如：{topic.example}
                    </span>
                  </button>
                ))}
              </div>
            </>
          )}
          <footer className="workspace-footer">
            <span>追溯原文，让每一个结论有据可依。</span>
            <a
              href="https://info.arxiv.org/help/api/index.html"
              target="_blank"
              rel="noreferrer"
            >
              数据来源与说明 <ExternalLink size={12} />
            </a>
          </footer>
        </main>
        {selected ? (
          <Reader
            key={selected.id}
            paper={selected}
            config={config}
            openSettings={() => setSettings(true)}
            close={() => setSelected(null)}
          />
        ) : (
          <aside className="assistant-welcome">
            <div className="assistant-heading">
              <span className="assistant-logo">
                <Sparkles size={17} />
              </span>
              <h2>阅读助手</h2>
              <span className="beta">BETA</span>
            </div>
            <div className="reader-illustration">
              <BookOpen size={40} strokeWidth={1} />
            </div>
            <h3>找到论文，只是开始。</h3>
            <p>
              打开一篇论文，
              <br />
              把新的知识变成自己的理解。
            </p>
            <div className="assistant-features">
              <div>
                <span>
                  <Languages size={18} />
                </span>
                <p>
                  中英对照阅读<small>按段翻译，保留原文上下文</small>
                </p>
              </div>
              <div>
                <span>
                  <FileText size={18} />
                </span>
                <p>
                  走进论文正文<small>提取可用正文，随时打开 PDF</small>
                </p>
              </div>
              <div>
                <span>
                  <Sparkles size={18} />
                </span>
                <p>
                  带着问题阅读<small>连接模型，追问方法与贡献</small>
                </p>
              </div>
            </div>
            <div className="reading-tip">
              <span className="eyebrow">READING TIP</span>
              <p>
                先读摘要里的研究问题，
                <br />
                再带着疑问进入方法和实验。
              </p>
            </div>
          </aside>
        )}
      </SidebarProvider>
      <Dialog open={settings} onOpenChange={setSettings}>
        <DialogContent className="settings-dialog">
          <DialogTitle>连接阅读模型</DialogTitle>
          <DialogDescription>
            选择模型服务商，用于研究方向解析、学术翻译与论文问答。未连接时仍可使用基础搜索、阅读和翻译。
          </DialogDescription>
          <div className="field-label">
            模型服务商
            <Select
              value={config.provider || 'deepseek'}
              onValueChange={(value) => {
                if (value && value !== (config.provider || 'deepseek'))
                  setConfig(switchModelProvider(value as ModelProvider));
                setModelKeyDraft('');
                setKeyMessage('');
              }}
            >
              <SelectTrigger
                aria-label="模型服务商"
                className="provider-select"
              >
                <SelectValue>{provider.label}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="deepseek">DeepSeek</SelectItem>
                <SelectItem value="volcengine-coding-plan">
                  火山方舟 Coding Plan
                </SelectItem>
                <SelectItem value="custom">自定义（OpenAI 兼容）</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <output className="config-note">
            {provider.keyLabel}：
            {config.hasApiKey ? '已在服务端配置' : '未配置'}
          </output>
          {settingsError && <p role="alert">{settingsError}</p>}
          <label className="field-label">
            {provider.keyLabel}
            <input
              type="password"
              autoComplete="new-password"
              value={modelKeyDraft}
              onChange={(event) => setModelKeyDraft(event.target.value)}
              placeholder={
                config.hasApiKey
                  ? '输入新 Key 以替换当前密钥'
                  : `输入 ${provider.keyLabel}`
              }
              maxLength={500}
            />
          </label>
          <div className="dialog-actions">
            {config.hasApiKey && (
              <button
                className="secondary-button"
                disabled={savingKey}
                onClick={() =>
                  void saveKey(config.provider || 'deepseek', true)
                }
              >
                清除当前 Key
              </button>
            )}
            <button
              className="secondary-button"
              disabled={savingKey || !modelKeyDraft.trim()}
              onClick={() => void saveKey(config.provider || 'deepseek')}
            >
              保存模型 Key 到 .env
            </button>
          </div>

          <label className="field-label">
            模型名称
            <input
              value={config.model}
              onChange={(e) => setConfig({ ...config, model: e.target.value })}
              placeholder={provider.defaultModel}
              maxLength={100}
            />
            <span className="model-hint">{provider.modelHint}</span>
          </label>
          {config.provider === 'custom' ? (
            <label className="field-label">
              接口地址
              <input
                value={config.baseUrl || ''}
                onChange={(e) =>
                  setConfig({ ...config, baseUrl: e.target.value.trim() })
                }
                placeholder="https://api.example.com/v1"
                maxLength={500}
              />
              <span className="model-hint">
                填写兼容 OpenAI Chat Completions
                接口的基础地址，请求会发送到该地址的 /chat/completions。
              </span>
            </label>
          ) : (
            <label className="field-label">
              接口地址（自动配置）
              <input
                value={provider.baseUrl}
                readOnly
                aria-label="模型接口地址"
                className="provider-endpoint"
              />
            </label>
          )}
          <p className="config-note">
            页面填写的密钥会保存到运行服务的本机 .env；浏览器不会持久保存密钥。
            模型功能会把相关文本发送给{provider.label}，费用或额度由服务商计算。
          </p>
          <output className="config-note">
            豆包联网搜索：
            {serverSettings?.doubaoConfigured ? '已在服务端配置' : '未配置'}。
            使用 .env 中的 DOUBAO_SEARCH_API_KEY，与阅读模型密钥独立。
          </output>
          <label className="field-label">
            豆包搜索 API Key
            <input
              type="password"
              autoComplete="new-password"
              value={doubaoKeyDraft}
              onChange={(event) => setDoubaoKeyDraft(event.target.value)}
              placeholder={
                serverSettings?.doubaoConfigured
                  ? '输入新 Key 以替换当前密钥'
                  : '输入豆包搜索 API Key'
              }
              maxLength={500}
            />
          </label>
          <div className="dialog-actions">
            {serverSettings?.doubaoConfigured && (
              <button
                className="secondary-button"
                disabled={savingKey}
                onClick={() => void saveKey('doubao', true)}
              >
                清除豆包 Key
              </button>
            )}
            <button
              className="secondary-button"
              disabled={savingKey || !doubaoKeyDraft.trim()}
              onClick={() => void saveKey('doubao')}
            >
              保存豆包 Key 到 .env
            </button>
          </div>
          {keyMessage && (
            <p className="config-note" role="alert">
              {keyMessage}
            </p>
          )}

          <a
            className="inline-link"
            href="https://console.volcengine.com/search-infinity/api-key"
            target="_blank"
            rel="noreferrer"
          >
            前往火山引擎获取搜索密钥 <ExternalLink size={14} />
          </a>
          {provider.keyUrl && (
            <a
              className="inline-link"
              href={provider.keyUrl}
              target="_blank"
              rel="noreferrer"
            >
              前往{provider.label}获取密钥 <ExternalLink size={14} />
            </a>
          )}
          <div className="dialog-actions">
            <button
              className="primary-button"
              onClick={() => setSettings(false)}
            >
              <Check size={16} />
              完成
            </button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Reader({
  paper,
  config,
  close,
  openSettings,
}: {
  paper: Paper;
  config: ModelConfig;
  close: () => void;
  openSettings: () => void;
}) {
  const isMobile = useIsMobile();
  const [tab, setTab] = useState('abstract');
  const [content, setContent] = useState<PaperContent | null>(null);
  const [contentLoading, setContentLoading] = useState(false);
  const [contentError, setContentError] = useState('');
  const [translations, setTranslations] = useState<
    Record<string, { text: string; provider: string }>
  >({});
  const [translating, setTranslating] = useState('');
  const [translationError, setTranslationError] = useState('');
  type ChatMessage = {
    role: 'user' | 'assistant';
    content: string;
    selectedText?: string;
  };
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [asking, setAsking] = useState(false);
  const [askError, setAskError] = useState('');
  const [selectedText, setSelectedText] = useState('');
  const [questionQuote, setQuestionQuote] = useState('');
  const readerRef = useRef<HTMLElement | null>(null);
  const selectionRangeRef = useRef<Range | null>(null);
  const selectionPopupRef = useRef<HTMLDivElement | null>(null);
  const [selectionPosition, setSelectionPosition] = useState({
    top: 0,
    left: 0,
    visible: false,
  });
  const questionRef = useRef<HTMLTextAreaElement | null>(null);
  useEffect(() => {
    function captureSelection() {
      const selection = window.getSelection();
      if (!selection || selection.isCollapsed || !selection.rangeCount) return;
      const range = selection.getRangeAt(0);
      const root = readerRef.current;
      const passageAt = (node: Node) =>
        (node instanceof Element ? node : node.parentElement)?.closest(
          '[data-selectable-passage]',
        );
      if (
        !root?.contains(range.startContainer) ||
        !root.contains(range.endContainer)
      )
        return;
      if (!passageAt(range.startContainer) || !passageAt(range.endContainer))
        return;
      // Extract only paper text, excluding paragraph controls and headings.
      const fragments = Array.from(
        root.querySelectorAll('[data-selectable-passage]'),
      ).flatMap((element) => {
        if (!range.intersectsNode(element)) return [];
        const part = document.createRange();
        part.selectNodeContents(element);
        if (element.contains(range.startContainer))
          part.setStart(range.startContainer, range.startOffset);
        if (element.contains(range.endContainer))
          part.setEnd(range.endContainer, range.endOffset);
        return [part.toString()];
      });
      const text = fragments.join('\n\n').trim();
      if (text) {
        selectionRangeRef.current = range.cloneRange();
        setSelectedText(text);
        setSelectionPosition((position) => ({ ...position, visible: false }));
      }
    }
    document.addEventListener('selectionchange', captureSelection);
    return () =>
      document.removeEventListener('selectionchange', captureSelection);
  }, []);
  useEffect(() => {
    const root = readerRef.current;
    const popup = selectionPopupRef.current;
    if (!root || !popup || !selectedText || tab === 'assistant') return;
    function positionPopup() {
      const range = selectionRangeRef.current;
      if (!range || !root || !popup) return;
      const anchor = range.getBoundingClientRect();
      const bounds = root.getBoundingClientRect();
      const topEdge = Math.max(0, bounds.top) + 8;
      const bottomEdge = Math.min(window.innerHeight, bounds.bottom) - 8;
      const width = popup.offsetWidth;
      const height = popup.offsetHeight;
      const left = Math.max(
        bounds.left + 12,
        Math.min(
          anchor.left + anchor.width / 2 - width / 2,
          bounds.right - width - 12,
        ),
      );
      const above = anchor.top - height - 10;
      const top =
        above >= topEdge
          ? above
          : Math.max(
              topEdge,
              Math.min(anchor.bottom + 10, bottomEdge - height),
            );
      setSelectionPosition({
        top: top - bounds.top + root.scrollTop,
        left: left - bounds.left + root.scrollLeft,
        visible: anchor.bottom > topEdge && anchor.top < bottomEdge,
      });
    }
    positionPopup();
    const observer = new ResizeObserver(positionPopup);
    observer.observe(popup);
    observer.observe(root);
    window.addEventListener('resize', positionPopup);
    document.addEventListener('scroll', positionPopup, true);
    function dismiss(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setSelectedText('');
      }
    }
    document.addEventListener('keydown', dismiss, true);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', positionPopup);
      document.removeEventListener('scroll', positionPopup, true);
      document.removeEventListener('keydown', dismiss, true);
    };
  }, [selectedText, tab, selectionPosition.visible]);
  useEffect(() => {
    if (tab === 'assistant' && questionQuote) questionRef.current?.focus();
  }, [tab, questionQuote]);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const lifecycle = useRef<AbortController | null>(null);
  useEffect(() => {
    lifecycle.current = new AbortController();
    if (paper.content) setContent(paper.content);
    void loadContent();
    return () => lifecycle.current?.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function loadContent() {
    if (content || contentLoading || paper.source === 'web') return;
    setContentLoading(true);
    setContentError('');
    try {
      setContent(
        await request<PaperContent>(
          '/api/paper',
          { id: paper.id },
          lifecycle.current?.signal,
        ),
      );
    } catch (e) {
      if (!lifecycle.current?.signal.aborted)
        setContentError(e instanceof Error ? e.message : '正文加载失败');
    } finally {
      setContentLoading(false);
    }
  }
  async function translate(id: string, text: string) {
    if (translating) return;
    setTranslating(id);
    setTranslationError('');
    try {
      const data = await request<{ text: string; provider: string }>(
        '/api/translate',
        { text, config },
        lifecycle.current?.signal,
      );
      setTranslations((prev) => ({ ...prev, [id]: data }));
    } catch (e) {
      if (!lifecycle.current?.signal.aborted)
        setTranslationError(e instanceof Error ? e.message : '翻译失败');
    } finally {
      setTranslating('');
    }
  }
  async function ask(text: string) {
    if (!config.hasApiKey) {
      openSettings();
      return;
    }
    if (!text.trim() || asking) return;
    const history = messages
      .filter((message) => message.content)
      .slice(-30)
      .map(({ role, content, selectedText }) => ({
        role,
        content,
        selectedText,
      }));
    setMessages((prev) => [
      ...prev,
      { role: 'user', content: text, selectedText: questionQuote || undefined },
      { role: 'assistant', content: '' },
    ]);
    setDraft('');
    setAskError('');
    setAsking(true);
    try {
      const response = await fetch('/api/assist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: text,
          selectedText: questionQuote || undefined,
          messages: history,
          paper,
          sections: content?.sections || [],
          config,
        }),
        signal: lifecycle.current?.signal,
      });
      if (!response.ok) {
        const data = (await response.json()) as { error?: string };
        throw new Error(data.error || '问答失败');
      }
      if (!response.body) throw new Error('浏览器未收到模型响应');
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let completeText = '';
      for (;;) {
        const { value, done } = await reader.read();
        buffer += decoder.decode(value, { stream: !done });
        const lines = buffer.split(/\r?\n/);
        buffer = done ? '' : lines.pop() || '';
        for (const line of lines) {
          if (!line.trim()) continue;
          const event = JSON.parse(line) as {
            type: 'delta' | 'done' | 'error';
            text?: string;
            error?: string;
          };
          if (event.type === 'error')
            throw new Error(event.error || '模型流式响应中断');
          if (event.type === 'delta' && event.text) {
            completeText += event.text;
            setMessages((prev) =>
              prev.map((message, index) =>
                index === prev.length - 1
                  ? { ...message, content: completeText }
                  : message,
              ),
            );
          }
        }
        if (done) break;
      }
    } catch (e) {
      if (!lifecycle.current?.signal.aborted) {
        setMessages((prev) =>
          prev.at(-1)?.role === 'assistant' && !prev.at(-1)?.content
            ? prev.slice(0, -1)
            : prev,
        );
        setAskError(e instanceof Error ? e.message : '问答失败');
      }
    } finally {
      setAsking(false);
    }
  }
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, asking]);
  function passage(id: string, heading: string, text: string) {
    return (
      <section className="reading-passage" id={`passage-${id}`} key={id}>
        <div className="passage-heading">
          <h3>{heading}</h3>
          <button
            disabled={!!translating}
            onClick={() => void translate(id, text)}
          >
            {translating === id ? (
              <Loader2 size={14} className="spin" />
            ) : (
              <Languages size={14} />
            )}{' '}
            {translations[id] ? '重新翻译' : '译成中文'}
          </button>
        </div>
        <p className="original-text" data-selectable-passage>
          {text}
        </p>
        {translations[id] && (
          <div className="translation">
            <span>中文译文 · {translations[id].provider}</span>
            <p>{translations[id].text}</p>
          </div>
        )}
      </section>
    );
  }
  const validCitationIds = new Set([
    'A',
    ...(content?.sections.map((section) => section.id) || []),
  ]);
  function openCitation(id: string) {
    setTab(id === 'A' ? 'abstract' : 'full');
    setTimeout(
      () =>
        document
          .getElementById(`passage-${id === 'A' ? 'abstract' : id}`)
          ?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
      80,
    );
  }
  const reader = (
    <aside ref={readerRef} className="paper-reader" aria-label="论文阅读面板">
      <div className="reader-top">
        <span>
          <BookOpen size={17} />
          论文阅读
        </span>
        <button
          className="icon-button"
          aria-label="关闭论文阅读"
          onClick={close}
        >
          <X size={20} />
        </button>
      </div>
      <div className="reader-paper-heading">
        <span className="category-tag">arXiv · {paper.id}</span>
        <h2>{paper.title}</h2>
        <p>
          {paper.published.slice(0, 10)} · {paper.authors[0]}
          {paper.authors.length > 1 ? ' 等' : ''}
        </p>
        <div className="reader-links">
          <a href={paper.pdfUrl} target="_blank" rel="noreferrer">
            <FileText size={14} />
            PDF 原文
            <ExternalLink size={12} />
          </a>
          <a href={paper.url} target="_blank" rel="noreferrer">
            论文主页
            <ExternalLink size={12} />
          </a>
        </div>
      </div>
      <Tabs
        value={tab}
        onValueChange={(v) => {
          setSelectedText('');
          setTab(v as string);
          if (v === 'full') void loadContent();
        }}
      >
        <TabsList variant="line" className="reader-tabs">
          <TabsTrigger value="abstract">摘要与翻译</TabsTrigger>
          <TabsTrigger value="full">论文正文</TabsTrigger>
          <TabsTrigger value="assistant">
            <Sparkles size={14} />
            问论文
          </TabsTrigger>
        </TabsList>
        {tab !== 'assistant' && selectedText && (
          <div
            ref={selectionPopupRef}
            className="selection-tools selection-popup"
            role="region"
            aria-label="选中文字操作"
            style={{
              top: selectionPosition.top,
              left: selectionPosition.left,
              visibility: selectionPosition.visible ? 'visible' : 'hidden',
            }}
          >
            {selectedText ? (
              <>
                <div className="selection-tools-heading">
                  <span>已选 {selectedText.length} 字符</span>
                  <button
                    className="icon-button"
                    aria-label="清除选中文字"
                    onClick={() => {
                      setSelectedText('');
                      window.getSelection()?.removeAllRanges();
                    }}
                  >
                    <X size={16} />
                  </button>
                </div>
                <blockquote>{selectedText}</blockquote>
                <div className="selection-actions">
                  <button
                    className="secondary-button"
                    disabled={!!translating || selectedText.length > 8000}
                    onClick={() =>
                      void translate(`selection:${selectedText}`, selectedText)
                    }
                  >
                    {translating === `selection:${selectedText}` ? (
                      <Loader2 size={15} className="spin" />
                    ) : (
                      <Languages size={15} />
                    )}
                    翻译选中内容
                  </button>
                  <button
                    className="secondary-button"
                    disabled={selectedText.length > 8000}
                    onClick={() => {
                      setQuestionQuote(selectedText);
                      setTab('assistant');
                    }}
                  >
                    <CircleHelp size={15} />
                    针对选区提问
                  </button>
                </div>
                {selectedText.length > 8000 && (
                  <p role="alert">选区过长，请缩小至 8000 字符以内。</p>
                )}
                {translations[`selection:${selectedText}`] && (
                  <div className="translation" aria-live="polite">
                    <span>
                      选区译文 ·{' '}
                      {translations[`selection:${selectedText}`].provider}
                    </span>
                    <p>{translations[`selection:${selectedText}`].text}</p>
                  </div>
                )}
                {translationError && (
                  <p className="inline-error" role="alert">
                    {translationError}
                  </p>
                )}
              </>
            ) : (
              <span>划选原文中的词句，即可翻译或针对选区提问。</span>
            )}
          </div>
        )}
        <TabsContent value="abstract">
          {passage('abstract', 'Abstract / 摘要', paper.abstract)}
        </TabsContent>
        <TabsContent value="full">
          {contentLoading ? (
            <div className="reader-loading">
              <Loader2 className="spin" size={22} />
              <p>正在提取可用正文…</p>
            </div>
          ) : contentError ? (
            <div className="reader-notice" role="alert">
              {contentError}
              <button
                className="secondary-button"
                onClick={() => void loadContent()}
              >
                重新加载
              </button>
            </div>
          ) : content?.available ? (
            <>
              <div className="content-source">
                正文来源：
                {paper.source === 'web' ? '豆包联网网页' : 'arXiv HTML'} ·{' '}
                {content.sections.length} 个文本段（图表请参阅 PDF）
                {content.truncated && (
                  <p>正文较长，目前载入部分内容；完整内容请查看 PDF。</p>
                )}
              </div>
              {content.sections.map((s) =>
                passage(s.id, `${s.id} · ${s.heading}`, s.text),
              )}
            </>
          ) : (
            content && (
              <div className="reader-notice">
                <FileText size={28} />
                <h3>这篇论文暂未提供可读取的 HTML 正文</h3>
                <p>可以打开 PDF 阅读全文，并在“摘要与翻译”中翻译摘要。</p>
                <a
                  className="primary-button"
                  href={paper.pdfUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  打开 PDF 原文
                  <ExternalLink size={14} />
                </a>
              </div>
            )
          )}
        </TabsContent>
        <TabsContent value="assistant">
          <div className="qa-panel">
            <div className="evidence-label">
              <span className="live-dot" />
              当前依据：
              {content?.available
                ? '摘要 + 已加载正文（按问题选段）'
                : '论文摘要'}
            </div>
            {!config.hasApiKey && (
              <button className="connect-model" onClick={openSettings}>
                <Settings2 size={18} />
                <span>
                  连接模型，开始深入阅读
                  <small>支持 DeepSeek / 火山 Coding Plan</small>
                </span>
                <ArrowRight size={16} />
              </button>
            )}
            {messages.length === 0 && (
              <>
                <p className="qa-intro">
                  带着一个问题开始，可以多轮追问，越问越深入。
                </p>
                <div className="suggested-questions">
                  {[
                    '用中文概括这篇论文的研究问题和主要贡献',
                    '解释作者的方法，并指出理解它需要的前置知识',
                    '这篇论文有哪些局限？哪些结论还需要实验验证？',
                  ].map((q) => (
                    <button
                      key={q}
                      disabled={asking}
                      onClick={() => void ask(q)}
                    >
                      {q}
                      <ArrowRight size={14} />
                    </button>
                  ))}
                </div>
              </>
            )}
            <div className="qa-messages">
              {messages.map((m, index) =>
                m.role === 'user' ? (
                  <div className="qa-message user" key={index}>
                    {m.selectedText && (
                      <blockquote className="message-quote">
                        {m.selectedText}
                      </blockquote>
                    )}
                    {m.content}
                  </div>
                ) : (
                  <div
                    className="assistant-answer"
                    key={index}
                    aria-live="polite"
                  >
                    <span>
                      <Sparkles size={15} />
                      阅读助手
                    </span>
                    <div className="answer-markdown">
                      {!m.content && asking && index === messages.length - 1 ? (
                        <span className="stream-start">
                          <Loader2 size={14} className="spin" />
                          正在结合论文内容整理回答…
                        </span>
                      ) : (
                        <ReactMarkdown
                          remarkPlugins={[remarkGfm]}
                          components={{
                            a: ({ href, children }) => {
                              const citationMatch = href?.match(
                                /^#citation-(A|S\d+)(?:\?quote=(.*))?$/,
                              );
                              const citation = citationMatch?.[1];
                              let quote = '';
                              try {
                                quote = decodeURIComponent(
                                  citationMatch?.[2] || '',
                                );
                              } catch {
                                /* Invalid metadata falls back to the paragraph. */
                              }
                              const source =
                                citation === 'A'
                                  ? {
                                      heading: 'Abstract / 摘要',
                                      text: paper.abstract,
                                    }
                                  : content?.sections.find(
                                      (section) => section.id === citation,
                                    );
                              const highlight = source
                                ? citationQuoteRange(source.text, quote)
                                : null;
                              return citation ? (
                                <HoverCard>
                                  <HoverCardTrigger
                                    render={<button type="button" />}
                                    className="citation-link"
                                    delay={200}
                                    closeDelay={200}
                                    aria-label={`查看引用 ${citation} 的原文`}
                                    onClick={() => openCitation(citation)}
                                  >
                                    {children}
                                  </HoverCardTrigger>
                                  <HoverCardContent
                                    side="top"
                                    align="center"
                                    sideOffset={8}
                                    className="citation-preview"
                                  >
                                    <div className="citation-preview-heading">
                                      <span>[{citation}] · 引用原文</span>
                                      <h4>
                                        {source?.heading || '原文暂不可用'}
                                      </h4>
                                      <small>
                                        {highlight
                                          ? '黄色为本处引用的原文句子'
                                          : '此引用未提供可核对的具体句子，展示段落原文'}
                                      </small>
                                    </div>
                                    <div
                                      className="citation-preview-text"
                                      tabIndex={0}
                                      aria-label={`引用 ${citation} 原文，可滚动阅读`}
                                      ref={(element) => {
                                        if (!element) return;
                                        const mark =
                                          element.querySelector('mark');
                                        if (mark)
                                          element.scrollTop = Math.max(
                                            0,
                                            mark.getBoundingClientRect().top -
                                              element.getBoundingClientRect()
                                                .top +
                                              element.scrollTop -
                                              40,
                                          );
                                      }}
                                    >
                                      {source && highlight ? (
                                        <>
                                          <span className="citation-context">
                                            {source.text.slice(
                                              0,
                                              highlight.start,
                                            )}
                                          </span>
                                          <mark className="citation-highlight">
                                            {source.text.slice(
                                              highlight.start,
                                              highlight.end,
                                            )}
                                          </mark>
                                          <span className="citation-context">
                                            {source.text.slice(highlight.end)}
                                          </span>
                                        </>
                                      ) : (
                                        source?.text ||
                                        '此段原文尚未加载，请到论文正文查看。'
                                      )}
                                    </div>
                                    <button
                                      type="button"
                                      className="citation-preview-jump"
                                      onClick={() => openCitation(citation)}
                                    >
                                      跳转到原文 <ArrowRight size={14} />
                                    </button>
                                  </HoverCardContent>
                                </HoverCard>
                              ) : (
                                <a href={href} target="_blank" rel="noreferrer">
                                  {children}
                                </a>
                              );
                            },
                          }}
                        >
                          {linkAnswerCitations(m.content, validCitationIds)}
                        </ReactMarkdown>
                      )}
                    </div>
                  </div>
                ),
              )}
              <div ref={chatEndRef} className="qa-chat-end" />
            </div>
            <div className="qa-footer">
              {questionQuote && (
                <div className="selection-tools question-quote">
                  <div className="selection-tools-heading">
                    <span>针对以下选区提问 · 可继续追问</span>
                    <button
                      className="icon-button"
                      aria-label="移除提问引用"
                      onClick={() => setQuestionQuote('')}
                    >
                      <X size={16} />
                    </button>
                  </div>
                  <blockquote>{questionQuote}</blockquote>
                </div>
              )}
              {askError && (
                <p className="inline-error" role="alert">
                  {askError}
                </p>
              )}
              <form
                className="question-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  void ask(draft);
                }}
              >
                <textarea
                  ref={questionRef}
                  aria-label="向论文提问"
                  placeholder={
                    questionQuote
                      ? '这段话哪里不明白？输入问题…'
                      : '继续提问…（Enter 发送，Shift+Enter 换行）'
                  }
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (
                      e.key === 'Enter' &&
                      !e.nativeEvent.isComposing &&
                      !e.shiftKey &&
                      draft.trim() &&
                      !asking
                    ) {
                      e.preventDefault();
                      void ask(draft);
                    }
                  }}
                  maxLength={2000}
                />
                <button
                  className="primary-button"
                  disabled={asking || !draft.trim()}
                  type="submit"
                >
                  {asking ? (
                    <Loader2 size={16} className="spin" />
                  ) : (
                    <Send size={16} />
                  )}
                  发送
                </button>
              </form>
            </div>
          </div>
        </TabsContent>
      </Tabs>
      {translationError && (
        <div className="reader-notice inline-error" role="alert">
          {translationError}
        </div>
      )}
      <div className="reader-footnote">
        <Languages size={14} />
        {config.hasApiKey
          ? `学术翻译服务：${getModelProvider(config.provider).label}`
          : '基础翻译由 MyMemory 提供，有每日额度；论文文本会发送至该服务。'}
        <span>机器翻译，请结合原文阅读。</span>
      </div>
    </aside>
  );
  return isMobile ? (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <SheetContent className="reader-sheet" showCloseButton={false}>
        <SheetTitle className="sr-only">论文阅读：{paper.title}</SheetTitle>
        <SheetDescription className="sr-only">
          阅读摘要与正文、翻译和提问。
        </SheetDescription>
        {reader}
      </SheetContent>
    </Sheet>
  ) : (
    reader
  );
}
