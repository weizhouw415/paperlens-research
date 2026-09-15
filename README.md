# PaperLens · 论文调研与辅助阅读 Agent

一个可运行的中文论文研究工作台：输入研究方向，检索 arXiv 新论文，点击查看摘要与可用正文，按段翻译，并基于论文证据提问。

## 快速启动

需要 Node.js 22.13+（直接运行 TypeScript 测试建议 22.18+）。

```bash
npm install
cp .env.example .env
npm run dev
```

打开终端输出的本地地址。基本搜索、阅读、翻译无需模型密钥。在本地开发页面点击右上角「模型设置」，选择服务商、输入 API Key 并点击保存。开发服务会将 Key 写入项目根目录的 `.env` 并自动重新加载；页面只显示是否已配置，不回显已保存的密钥。也可以手动编辑 `.env`。浏览器只保存服务商、模型和接口地址等偏好；旧版本浏览器中保存的密钥会在打开新版页面后清除。

- DeepSeek：`DEEPSEEK_API_KEY`
- 火山方舟 Coding Plan：`VOLCENGINE_CODING_PLAN_API_KEY`
- 自定义 OpenAI 兼容服务：`CUSTOM_API_KEY`、`CUSTOM_BASE_URL`、`CUSTOM_MODEL`。服务端密钥始终绑定这里的地址。
- 豆包联网搜索：`DOUBAO_SEARCH_API_KEY`

`.env` 已被 Git 忽略，请勿使用 `VITE_` 或 `NEXT_PUBLIC_` 前缀存储密钥。现有 `.env.local` 仍由运行工具兼容加载，同名配置会覆盖 `.env`；建议统一在 `.env` 中管理。页面写入 `.env` 的功能只在本机 `npm run dev` 中提供；构建后的本地启动使用 `npm start`，此时需手动编辑 `.env`。
```bash
npm run typecheck
npm test
npm run build
```

## 用户流程

1. 输入中文方向或英文关键词，也可点击推荐研究方向；搜索框下方可切换「arXiv 论文」或「豆包联网」。豆包模式适合新闻、产品、生活等非学术主题。
2. 选择时间范围和排序，点击「开始调研」。默认按首次提交日期降序排列。
3. 检查实际检索式、论文发表日期与数据获取时间。结果支持分页。
4. 点击论文，查看英文摘要。点击「译成中文」保留原文并展示中文对照。
5. 「论文正文」读取 arXiv HTML 中的段落。没有 HTML 或读取失败时提供 PDF/论文主页入口。
6. 「问论文」支持研究问题、贡献、方法及局限解释。回答引用 [A]（摘要）和 [S数字]（正文），点击引用回到原段落。

## Agent 系统设计

采用可替换工具与轻量任务编排，各职责模块按需执行：

```mermaid
flowchart LR
  U[研究方向] --> P[Research Planner\n模型关键词规划 / 术语映射与翻译]
  P --> S[Search Tool\narXiv 查询 / 时间筛选 / 分页]
  S --> F[前端论文列表]
  F --> R[Reader Tool\nHTML 解析 / PDF 入口]
  R --> T[Translation Agent\n按段学术翻译 / 基础翻译]
  R --> E[Evidence Retriever\n段落切分与词法检索]
  E --> A[Reading Agent\n依据来源回答并给出段落编号]
  A --> C[引用跳转到原文]
```

| 模块     | 实现                           | 职责                                                                           |
| -------- | ------------------------------ | ------------------------------------------------------------------------------ |
| 前端     | React、TypeScript、Shadcn      | 三栏研究工作台、移动端阅读抽屉、加载/失败/空结果状态                           |
| 服务端   | Vinext 路由、Cloudflare Worker | 同源 API、大小限制、超时、输入验证、外部服务调用                               |
| 检索规划 | `lib/arxiv.ts`                 | 有模型时提取概念；无模型时中文术语映射、必要时英译                             |
| 论文搜索 | arXiv Atom API                 | 真实元数据，按时间/相关性查询，3 秒请求间隔和短时缓存                          |
| 正文提取 | `lib/paper-content.ts`         | 仅允许合法 arXiv ID，提取正文文本，保留可用公式替代文本                        |
| 翻译     | `lib/translation.ts`           | DeepSeek / 火山 Coding Plan 学术翻译；无需密钥的 MyMemory 基础翻译、UTF-8 分段 |
| 证据检索 | `lib/evidence.ts`              | 中英文概念扩展、段落相关性排序、上下文预算控制                                 |
| 论文问答 | `app/api/assist/route.ts`      | 明确证据范围，要求出处，不足时提示；论文文本视作数据                           |

## API

四个接口均为同源 JSON POST，请求和响应不缓存到 HTTP 中间层：

- `/api/search`：`{query, source?, sort, period, start, config?, doubaoApiKey?}`。`source` 为 `arxiv`（默认）或 `doubao`；豆包密钥由服务器环境变量 `DOUBAO_SEARCH_API_KEY` 提供，网页结果会复用阅读、翻译、问答面板。
- `/api/paper`：`{id}`。返回文本段落、来源、是否有 HTML 以及是否截断。
- `/api/translate`：`{text, config?}`。返回译文和服务提供方。
- `/api/assist`：`{question, paper, sections, config}`。返回中文回答和发送给模型的段落编号。

`GET /api/settings` 仅返回各服务商的配置状态、模型与自定义地址，不返回密钥。本地开发服务额外提供仅限回环地址、同源请求的 `POST /api/local-credentials`，用于从页面更新 `.env`。

`config` 格式为 `{provider?, model?, baseUrl?}`。默认服务商 `deepseek`、模型 `deepseek-v4-flash`；选择 `volcengine-coding-plan` 时默认模型为 `ark-code-latest`，调用固定的 `https://ark.cn-beijing.volces.com/api/coding/v3/chat/completions`。旧请求省略 `provider` 时仍使用 DeepSeek。服务端优先使用 `.env` 密钥；兼容旧 API 客户端临时传入 `apiKey` / `doubaoApiKey`（仅在服务端未配置时使用，不持久化）。浏览器不再发送密钥；上游报错不会原样返回，以免泄露内部内容。

## 当前边界

- 初版数据源为 arXiv，覆盖其收录的预印本，不代表全部学科或所有最新出版物；新提交的可见时间取决于 arXiv 更新周期。
- 正文阅读是 HTML 文本提取，图、表和复杂公式应对照原始 PDF；不做 PDF OCR。没有 HTML 的论文仍可阅读 PDF 和翻译摘要。
- 为控制资源，正文最多约 10 万字符，较长内容会标明截断；问答按问题选取约 2 万字符的正文证据。并不宣称模型已读完整论文。
- MyMemory 有服务额度及网络延迟，基础翻译质量不等同于学术模型翻译。超时、额度用完及模型余额不足会明确提示。
- 连接模型会把当前问题和相关论文文本发送至当前选择的 DeepSeek 或火山方舟；基础翻译发送至 MyMemory。第三方服务按其条款处理请求。
- 检索记录与阅读状态为当前页面会话，模型偏好保存在浏览器，密钥保存在服务端本地 `.env`；没有跨设备同步、订阅、自动定时调研或长期记忆。
- arXiv 请求串行化和缓存在单个 Worker 实例内，多实例全局限流可在扩展时用队列/Durable Object 实现。初版面向个人私有使用。
- 当前问答是单次问题调用，支持在同一论文上反复提问；不会把上一次问答自动作为新问题上下文。

## 验证

`tests/core.test.ts` 覆盖 Atom 元数据解析、异常与实体声明拒绝、论文 ID 验证、UTC 时间窗、UTF-8 分段、HTML 清洗、截断标识、证据选择、请求大小和同源限制、模型失败及翻译额度处理。

本次验证详情见 [docs/validation.md](docs/validation.md)。无真实模型密钥时，模型分支只进行请求契约与失败路径测试，不宣称完成真实模型调用。

可选 WebMCP 在浏览器支持时注册 `search_and_display_papers` 和 `open_paper_from_results`，复用可见界面操作。普通浏览器不受影响。

## 接口依据

- [arXiv API 用户手册](https://info.arxiv.org/help/api/user-manual.html)
- [arXiv HTML 可访问性说明](https://info.arxiv.org/html/index.html)
- [火山 Coding Plan 接口配置说明](https://developer.volcengine.com/articles/7616625541761597476)
- [DeepSeek 官方 API](https://api-docs.deepseek.com/)
- [MyMemory API](https://mymemory.translated.net/doc/spec.php)

## 火山方舟 Coding Plan

在「模型设置 → 模型服务商」选择「火山方舟 Coding Plan」，在 `.env` 的 `VOLCENGINE_CODING_PLAN_API_KEY` 中配置该套餐密钥并重启服务。默认 `ark-code-latest` 跟随方舟控制台所选模型，也可填写套餐支持的模型名称。接口地址自动配置且只读，始终使用 `/api/coding/v3`，不会自动回退到按量计费的 `/api/v3`。套餐额度及适用范围请以火山方舟官方规则为准。

切换服务商会使用该服务商的服务端密钥并恢复默认模型。研究方向解析、学术翻译和论文问答共用所选服务商。翻译结果会保留实际服务商标记，之后切换服务商不会修改已有译文的来源。
