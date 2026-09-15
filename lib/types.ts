export type Paper = {
  id: string;
  title: string;
  authors: string[];
  abstract: string;
  published: string;
  updated: string;
  categories: string[];
  url: string;
  pdfUrl: string;
  source?: 'arxiv' | 'web';
  content?: PaperContent;
};
export type Section = { id: string; heading: string; text: string };
export type PaperContent = {
  sections: Section[];
  sourceUrl: string;
  truncated: boolean;
  available: boolean;
  message?: string;
};
export type SearchResult = {
  papers: Paper[];
  total: number;
  query: string;
  expandedQuery: string;
  fetchedAt: string;
  start: number;
  hasMore: boolean;
  warning?: string;
  source?: 'arxiv' | 'doubao';
};
export type ModelProvider = 'deepseek' | 'volcengine-coding-plan' | 'custom';
export type ModelConfig = {
  provider?: ModelProvider;
  apiKey: string;
  hasApiKey?: boolean;
  model: string;
  baseUrl?: string;
};
