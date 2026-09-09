'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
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
import { linkAnswerCitations } from '@/lib/answer-markdown';
import type {
  ModelConfig,
  ModelProvider,
  Paper,
  PaperContent,
  SearchResult,
} from '@/lib/types';

const topics = [
  {
    name: '大语言模型 Agent',
    query: 'large language model agents',
    color: '#5d6bdd',
  },
  {
    name: '检索增强生成 RAG',
    query: 'retrieval augmented generation',
    color: '#258e86',
  },
  { name: '多模态学习', query: 'multimodal learning', color: '#c7833b' },
  { name: '具身智能', query: 'embodied intelligence', color: '#9c6eb9' },
];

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
    config.apiKey = typeof saved.apiKey === 'string' ? saved.apiKey : '';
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
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState('submittedDate');
  const [period, setPeriod] = useState('all');
  const [source, setSource] = useState<'arxiv' | 'doubao'>('arxiv');
  const [result, setResult] = useState<SearchResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<Paper | null>(null);
  const [settings, setSettings] = useState(false);
  // 初始都用默认配置渲染，保证服务端与客户端首帧 HTML 一致（避免水合不匹配）；
  // 挂载后再从浏览器本地存储恢复上次保存的密钥、模型与接口地址。
  const [config, setConfig] = useState<ModelConfig>(() =>
    switchModelProvider('deepseek'),
  );
  const [doubaoApiKey, setDoubaoApiKey] = useState('');
  const provider = getModelProvider(config.provider);
  const [history, setHistory] = useState<string[]>([]);
  const searchAbort = useRef<AbortController | null>(null);
  const latestSearch = useRef(0);

  // 首帧都用默认配置渲染以保证水合一致；挂载后从本地存储恢复。
  // setConfig 会触发的下一次渲染中，下一条持久化 effect 再把恢复后的配置写回本地存储。
  useEffect(() => {
    setConfig(loadStoredConfig());
    setDoubaoApiKey(localStorage.getItem(DOUBAO_KEY_STORAGE_KEY) || '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 配置每次变化（输入密钥、切换服务商、改模型/接口地址、清除密钥）都自动持久化。
  useEffect(() => {
    try {
      localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(config));
    } catch {
      /* 本地存储不可用时静默降级 */
    }
  }, [config]);

  useEffect(() => {
    try {
      localStorage.setItem(DOUBAO_KEY_STORAGE_KEY, doubaoApiKey);
    } catch {
      /* 本地存储不可用时静默降级 */
    }
  }, [doubaoApiKey]);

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
            doubaoApiKey: source === 'doubao' ? doubaoApiKey : undefined,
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
    [sort, period, config, source, doubaoApiKey],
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
          {config.apiKey && <span className="live-dot" />}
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
                  <p>
                    {
                      [
                        '规划、工具使用与长期记忆',
                        '检索、知识融合与可信生成',
                        '连接语言、图像与世界',
                        '从感知、决策到真实行动',
                      ][i]
                    }
                  </p>
                  <span className="discovery-query">{topic.query}</span>
                </button>
              ))}
            </div>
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
          <label className="field-label">
            {provider.keyLabel}
            <input
              type="password"
              autoComplete="off"
              value={config.apiKey}
              onChange={(e) => setConfig({ ...config, apiKey: e.target.value })}
              placeholder={`输入 ${provider.keyLabel}`}
            />
          </label>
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
            密钥仅保存在你本机的浏览器本地存储中，刷新或重新打开页面会自动加载，不会上传到任何服务器。模型功能会把相关文本通过本服务发送给
            {provider.label}，费用或额度由所选服务商计算。
          </p>
          <label className="field-label">
            豆包联网搜索 API Key
            <input
              type="password"
              autoComplete="off"
              value={doubaoApiKey}
              onChange={(e) => setDoubaoApiKey(e.target.value)}
              placeholder="输入豆包搜索 API Key"
              maxLength={500}
            />
            <span className="model-hint">
              独立用于“豆包联网”搜索模式，与上方阅读模型密钥互不影响。
            </span>
          </label>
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
              className="secondary-button"
              onClick={() => {
                setConfig({ ...config, apiKey: '' });
                setSettings(false);
              }}
            >
              清除密钥
            </button>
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
  type ChatMessage = { role: 'user' | 'assistant'; content: string };
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [asking, setAsking] = useState(false);
  const [askError, setAskError] = useState('');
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
    if (!config.apiKey) {
      openSettings();
      return;
    }
    if (!text.trim() || asking) return;
    const history = messages.map(({ role, content }) => ({ role, content }));
    setMessages((prev) => [
      ...prev,
      { role: 'user', content: text },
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
        <p className="original-text">{text}</p>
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
    <aside className="paper-reader" aria-label="论文阅读面板">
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
            {!config.apiKey && (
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
                              const citation =
                                href?.match(/^#citation-(A|S\d+)$/)?.[1];
                              return citation ? (
                                <button
                                  type="button"
                                  className="citation-link"
                                  onClick={() => openCitation(citation)}
                                >
                                  {children}
                                </button>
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
                  aria-label="向论文提问"
                  placeholder="继续提问…（Enter 发送，Shift+Enter 换行）"
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (
                      e.key === 'Enter' &&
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
        {config.apiKey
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
