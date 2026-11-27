<div align="center">

# 轻练 · get-fit

> *「你只管在微信和 AI 对话里带会员，全景看板、热量台账和每周一页纸 PDF 自动长出来。」*

[![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6.svg)](package.json)
[![Cloudflare Workers + D1](https://img.shields.io/badge/Cloudflare-Workers%20%2B%20D1-F38020.svg)](wrangler.deploy.jsonc)
[![MCP Streamable HTTP](https://img.shields.io/badge/MCP-Streamable%20HTTP%20%2B%20OAuth%202.0-6E40C9.svg)](server/workbench/mcp.ts)
[![Tests](https://img.shields.io/badge/tests-78%20passing-4F9D6E.svg)](tests/)

**面向健身私教的全景会员工作台与 Remote MCP Server——把零散的训练 PPT、餐食照片估算与对话复盘，沉淀为结构化面板与每周一页纸 PDF 报告。**

[长什么样](#长什么样) · [它解决什么问题](#它解决什么问题) · [架构](#架构) · [快速开始](#快速开始) · [MCP 与 API 参考](#mcp-与-api-参考) · [安全边界](#安全边界) · [For AI Agents](#for-ai-agents)

</div>

---

<p align="center"><img src="docs/screenshots/hero-coach-desktop.png" alt="轻练私教全景看板桌面端视图，左侧会员列表与折叠动态，右侧训练计划与周报导出入口" width="920"></p>
<p align="center"><sub>教练全景看板（桌面端）：左侧一眼扫清所有会员今日训练与热量，右侧直接导出每周一页纸 PDF 或查看独立会员页。</sub></p>

```text
in  MCP tool calls (对话建档 / PPT 课表 / 饭菜热量估算 / 周复盘) | Gemini Skill JSON 粘贴 | 教练后台手动微调
out 教练全景看板 (/coach，桌面+手机适配) + 每周一页纸 A4 周报 PDF (/coach/report/:id) + 可选会员独立 H5 (/m/:token)

fail 未携带有效 Bearer Key 或 OAuth Token 调用 /mcp    → 返回 HTTP 401 + RFC 9728 OAuth 元数据指引
fail 粘贴无法识别或为空的 Skill/Agent JSON            → 阻断提交并给出中文格式提示，不写入空记录
fail 会员专属链接随机码无效、已删除或已归档            → 返回 HTTP 404 与明确错误页，不暴露任何健康数据
fail 账号未开通 Cloudflare R2 桶                      → 餐食图片自动回退至 D1 持久化表，读写不中断
```

Adapters: `mcp-streamable-http` (OAuth 2.0 PKCE + Bearer), `gemini-skill-json` (camelCase + snake_case), `cli` (`npm run qinglian`), `cloudflare-d1-r2`, `wechat-miniprogram` (legacy pilot)

---

## 它解决什么问题

带 5 位以上一对一私教会员时，你每天大概都在重复同一件事：会员在微信发来午饭照片，你打开 AI 算完热量回他一句建议；他的训练计划躺在一份 PPT 里；上周的体能变化埋在几百条聊天记录里。

想用传统健身 SaaS 或让会员自己去小程序打卡，往往会撞上两堵墙：第一，绝大多数会员根本不会坚持打开外部链接自己填三餐；第二，把「发图 → 聊体感 → 给建议」外包给冷冰冰的表单，反而稀释了私教最值钱的一对一信任关系。

轻练换了一条路：**把人和人的沟通留在微信，把高频录入交给你的 MCP Agent（在日常对话里直接写入），把网页收敛成教练自己的全景驾驶舱 + 每周一页纸 PDF 打印机。** 平时你几乎不需要点进后台填表单；想看全局时打开看板一眼扫完，周末点一下导出 1 页 A4 周报 PDF 直接微信发给会员。

---

## 长什么样

以下截图全部由仓库自带的可复现脚本 [`scripts/capture-readme-screenshots.mjs`](scripts/capture-readme-screenshots.mjs) 对本地演示数据（`小满`、`林夕`）实采生成，不含任何真实会员隐私或生产密钥。

### 01 · 私教全景看板与 Remote MCP 接入（输入 `in`）

| | |
|---|---|
| ![饮食与三大营养素台账](docs/screenshots/01-coach-diet-desktop.png) | ![Remote MCP 接入弹窗](docs/screenshots/02-mcp-connect-modal.png) |
| 每餐按中文展示热量与「蛋白 / 碳水 / 脂肪」及教练点评，清晰区分 Agent 与教练来源。 | 点「MCP 接入」即可复制 `/mcp` 地址，支持 OAuth 2.0 授权或 Bearer Header 直连。 |

### 02 · 每周一页纸私教周报 PDF（主输出 `out`）

<p align="center"><img src="docs/screenshots/03-weekly-report-pdf.png" alt="轻练每周一页纸 A4 私教周报 PDF 预览" width="820"></p>
<p align="center"><sub>进入任意会员的 <code>/coach/report/:memberId</code>，可切换任意周次，点击「导出 / 打印一页纸 PDF」按 A4 单页排版保存发给会员。</sub></p>

### 03 · 手机端教练工作台（主从分流适配）

| | |
|---|---|
| ![手机端会员列表与胶囊导航](docs/screenshots/04-coach-mobile-list.png) | ![手机端会员详情与快速切人](docs/screenshots/05-coach-mobile-detail.png) |
| `< 900px` 自动切换为主从视图：首页只留清爽会员列表，底部悬浮胶囊切换「会员 / 待办 / 动态」。 | 点进会员后吸顶栏提供「返回 / 快速切人 ▾ / 周报 PDF」，不再上下乱堆。 |

### 04 · 可选会员独立 H5 主页与异常兜底态（失败契约 `fail`）

| | |
|---|---|
| ![会员独立 H5 主页](docs/screenshots/06-member-h5-today.png) | ![无效链接兜底错误页](docs/screenshots/07-error-invalid-token.png) |
| 每位会员仍保留独立视觉主页 `/m/:token`（命中内置 49 动作库自动挂载手绘角色动画），发不发由教练决定。 | 链接随机码无效、拼错或会员已删除时给出明确提示，不渲染半残界面、不泄露数据。 |

<details><summary>内置原创插画资产：49 个标准动作角色 + 60 种 USDA 食物角色</summary>

| 动作角色库（[49 个动作 / 19 种模式](packages/catalogs/src/exercises.ts)） | 食物角色库（[60 种 USDA 食物](packages/catalogs/src/foods.ts)） |
|---|---|
| ![动作角色全览](docs/evidence/catalog/exercise-characters.png) | ![食物角色全览](docs/evidence/catalog/food-characters.png) |

</details>

**真实 MCP 调用返回示例（`POST /mcp` → `tools/call: log_meal`）：**

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "result": {
    "content": [
      {
        "type": "text",
        "text": "{\n  \"mealId\": \"meal_9a3f8c1d4b2e01\",\n  \"member\": \"小满\",\n  \"localDate\": \"2026-11-26\",\n  \"mealType\": \"lunch\",\n  \"totalKcal\": 500,\n  \"proteinG\": 56.6,\n  \"carbsG\": 44.6,\n  \"fatG\": 9.1,\n  \"dayAccumulatedKcal\": 915,\n  \"dayTargetKcal\": 1650\n}"
      }
    ],
    "isError": false
  }
}
```

全部演示截图存放在 [`docs/screenshots/`](docs/screenshots/)。

---

## 架构

```text
┌──────────────────────────────┐        ┌────────────────────────────────────────┐
│   MCP Agents / CLI / Skill   │        │          教练浏览器 (PC / 手机)        │
│ Gemini · Claude · Antigravity│        │  /coach 全景看板 · /coach/report PDF   │
│ Cursor · OpenClaw · CLI      │        │  /m/:token 独立会员页 (可选)            │
└──────────────┬───────────────┘        └───────────────────┬────────────────────┘
               │ Streamable HTTP /mcp                       │ HTTPS /api/v2/*
               │ (OAuth 2.0 PKCE | Bearer)                  │ (Coach Session)
               ▼                                            ▼
┌────────────────────────────────────────────────────────────────────────────────┐
│                      Cloudflare Worker (worker/index.ts)                       │
│  ┌─────────────────────┐  ┌──────────────────────┐  ┌───────────────────────┐  │
│  │  server/workbench/  │  │  server/workbench/   │  │   packages/catalogs   │  │
│  │  mcp.ts (8 工具 +   │  │  handlers.ts +       │  │   49 动作 · 60 食物   │  │
│  │  OAuth 2.0 / PKCE)  │  │  import-normalizer   │  │   packages/illustr.   │  │
│  └──────────┬──────────┘  └──────────┬───────────┘  └───────────────────────┘  │
└─────────────┼────────────────────────┼─────────────────────────────────────────┘
              ▼                        ▼
   ┌─────────────────────┐   ┌───────────────────────┐
   │   Cloudflare D1     │   │ Cloudflare R2 (可选)  │
   │ 7 张关系表 (wb_*)   │   │ 餐食实拍图对象存储     │
   │ 含 D1 图片回退表     │   │ 未开通时自动回退 D1   │
   └─────────────────────┘   └───────────────────────┘
```

---

## 快速开始

### 1. 本地跑起来（自带 Miniflare D1 + R2，零外部 Key）

```bash
# 1. 克隆仓库并安装依赖（需要 Node.js >= 22.13）
git clone https://github.com/zinan92/get-fit.git
cd get-fit
npm install

# 2. 启动本地开发服务（默认 http://localhost:3000）
npm run dev

# 3. 另开一个终端，注入演示会员「小满」（本地默认 Agent Key 为 dev-agent）
npm run qinglian -- seed-demo
```

浏览器打开 `http://localhost:3000/coach`，输入本地默认教练口令 `dev-coach` 即可进入全景看板。

### 2. 部署到自己的 Cloudflare Workers + D1

```bash
# 1. 登录 Cloudflare 并创建 D1 数据库
npx wrangler login
npx wrangler d1 create qinglian-db
# 将返回的 database_id 填入 wrangler.deploy.jsonc（可按需配置 custom_domain）

# 2. 设置生产密钥（切勿写入仓库）
npx wrangler secret put COACH_TOKEN -c wrangler.deploy.jsonc
npx wrangler secret put AGENT_API_KEY -c wrangler.deploy.jsonc
npx wrangler secret put DATA_ENCRYPTION_KEY -c wrangler.deploy.jsonc

# 3. 构建并一键部署
npm run deploy:cf
```

### 3. 接入任意 MCP Agent 后，第一句话直接这样说

把 `https://你的域名/mcp` 填入支持 Streamable HTTP 的 MCP 客户端（OAuth 网页授权输入 `COACH_TOKEN`，或 Header 带 `Authorization: Bearer <AGENT_API_KEY>`），然后对 Agent 说：

```text
帮我新建会员「林夕」，身高 165、体重 58kg，目标温和减脂，每日热量目标 1600 kcal。
再把这份训练计划排进她下周一到周五的课表，写入轻练。
```

---

## 功能一览与对比

### 核心能力与可查证资产

| 模块 | 说明 | 代码入口 |
|---|---|---|
| Remote MCP Server | Streamable HTTP + OAuth 2.0/PKCE + Bearer，开放 **8 个工具**，支持直接传会员昵称 | [`server/workbench/mcp.ts`](server/workbench/mcp.ts) |
| 教练全景看板 | 桌面双栏 + 手机端主从分流、快速切人、默认折叠动态、会员增改删与悬浮 Toast 反馈 | [`app/coach/page.tsx`](app/coach/page.tsx) |
| 一页纸周报 PDF | 按周汇总训练、7 天热量柱状图、蛋白/碳水/脂肪均值与复盘，A4 单页 `@media print` 排版 | [`app/coach/report/[memberId]/`](app/coach/report/%5BmemberId%5D/report-client.tsx) |
| Skill JSON 兼容导入 | 自动剥离代码块并兼容 `camelCase` 与 `snake_case`（如 `diet_records` / `food_name` / `calories_kcal`） | [`server/workbench/import-normalizer.ts`](server/workbench/import-normalizer.ts) |
| 开放式 PPT 课表 | 任意自定义动作/重量/RPE/备注直接入库；命中 **49 个动作库** 自动挂载角色与步骤 | [`server/workbench/catalog-match.ts`](server/workbench/catalog-match.ts) · [`packages/catalogs/`](packages/catalogs/src/exercises.ts) |
| 会员独立 H5 主页 | 不可猜专属链接 + 可选 4 位 PIN 口令、打卡、体感反馈与「拍一餐」上传 | [`app/m/[token]/`](app/m/%5Btoken%5D/member-profile-client.tsx) |
| 自动化测试 | **29 + 49 = 78 项**测试覆盖渲染、云函数、工作台 API、Skill 导入、级联删除与 MCP/OAuth | [`tests/workbench.test.ts`](tests/workbench.test.ts) · [`tests/mcp.test.ts`](tests/mcp.test.ts) |

### 与常见做法有什么不同

| 维度 | 传统健身打卡小程序 | 纯聊天窗口（Gemini / ChatGPT） | 轻练（get-fit） |
|---|---|---|---|
| 会员负担 | 要求会员注册登录、每日手动点选 | 无负担（微信发图给教练） | 无负担（沟通留在微信，每周收 1 页 PDF） |
| 教练录入成本 | 后台逐条手填 30 天动作和食物 | 聊天算完热量，无法沉淀台账 | 对话直接走 MCP 写入结构化数据库 |
| 多会员全景与周报 | 报表固定、改课繁琐 | 跨对话隔离，难以汇总 7 天热量 | 一屏总览全员 + 一键导出 A4 一页纸 PDF |
| 静态文件管理 | 封闭在平台内 | 散落在聊天记录 | 原始 PPT / 体态照交回 Google Drive，轻练只管高频结构化流水 |

---

## MCP 与 API 参考

### Remote MCP 工具（`POST /mcp`）

| 工具名 | 说明 | 关键参数 |
|---|---|---|
| `list_members` | 列出所有会员及今日训练/热量概览与周报链接 | 无 |
| `get_member_context` | 拉取某会员档案、近 N 天训练、每日热量汇总与历史复盘 | `memberId` 或 `memberName`, `days` |
| `upsert_member` | 新建或更新会员档案与营养目标 | `displayName`, `goal`, `targetKcal`, ... |
| `upsert_training_plan` | 批量写入/更新 1~N 天训练计划（开放动作结构） | `memberName`, `sourceRef`, `days[]` |
| `log_meal` | 记录一餐饮食明细、热量、三大营养素与教练点评 | `memberName`, `mealType`, `items[]` |
| `write_weekly_review` | 写入周/阶段复盘与下周调整建议（同步渲染到 PDF） | `memberName`, `title`, `summary`, `highlights[]` |
| `get_weekly_report_url` | 返回指定周次的一页纸 PDF 页面直达链接 | `memberName`, `endDate` |
| `delete_member` | 级联删除会员及其计划、餐食、照片与复盘 | `memberId` 或 `memberName` |

### 主要 HTTP 接口（`/api/v2/*` 与 OAuth）

| 方法 | 路径 | 说明 |
|---|---|---|
| `GET` | `/api/v2/health` | 检查服务状态、D1 与媒体存储后端（`r2` / `d1` / `memory`） |
| `POST` | `/api/v2/coach/session` | 用 `COACH_TOKEN` 换取 7 天有效期签名 Session |
| `GET` | `/api/v2/coach/overview` | 获取全部会员今日汇总、待算餐食与最近动态 |
| `POST` | `/api/v2/coach/import-bundle` | 一次性导入 Skill/Agent JSON（会员 + 计划 + 饮食 + 复盘） |
| `DELETE` | `/api/v2/coach/members/:id` | 级联删除会员及关联记录 |
| `GET` | `/.well-known/oauth-protected-resource` | RFC 9728 MCP OAuth 资源发现元数据 |
| `POST` | `/mcp` | MCP Streamable HTTP JSON-RPC 2.0 入口 |

完整 CLI 与工作流示例见 [`docs/agent-workbench-guide.md`](docs/agent-workbench-guide.md) 与 [`docs/gemini-gem-prompt.md`](docs/gemini-gem-prompt.md)。

---

## 安全边界

- **不触碰外部社交账号**：系统不会登录或代操作教练与会员的微信账号；所有会员沟通与周报发送均由教练主动完成。
- **默认鉴权保护**：`/mcp`、`/api/v2/agent/*`、`/api/v2/coach/*` 在生产环境强制校验强口令或签名 OAuth/Session Token；本地 `dev-coach` / `dev-agent` 仅在 `localhost` 未配置生产密钥时生效。
- **高风险操作显式确认**：教练后台删除会员必须经过明确二次确认弹窗，级联清除计划、餐食、图片与专属链接。
- **仓库零凭据**：`.env*` 已被 `.gitignore` 屏蔽，生产密钥仅通过 `wrangler secret` 注入 Cloudflare Worker 运行时。

---

## 技术栈与项目结构

| 层级 | 技术 | 用途 |
|---|---|---|
| 框架与运行 | Next.js App Router + [vinext](https://github.com/cloudflare/vinext) + React 19 | SSR / CSR H5 界面与边缘构建 |
| 边缘部署 | Cloudflare Workers + D1 (SQLite) + R2 (可选) | 全球 HTTPS 服务、关系型存储与图片持久化 |
| 数据层 | Drizzle ORM (`db/schema.ts`) | Schema 定义与迁移管理 |
| 协议层 | MCP Streamable HTTP (`2025-03-26`) + OAuth 2.0 PKCE | 跨 Agent 运行时无缝接入 |
| 校验与测试 | TypeScript 5.9 · ESLint · `node:test` | 类型安全与 78 项端到端回归测试 |

```text
get-fit/
├── app/
│   ├── coach/                    # 教练全景看板（桌面双栏 + 手机主从分流）
│   │   └── report/[memberId]/    # 每周一页纸 A4 周报 PDF 页面
│   └── m/[token]/                # 可选会员独立 H5 主页（含 PIN 门禁与角色动画）
├── server/
│   ├── workbench/                # V2 工作台核心：handlers / storage / mcp / import-normalizer / catalog-match
│   └── api/                      # V1 兼容 API 与微信云函数适配层
├── packages/
│   ├── catalogs/                 # 49 个动作库 + 60 种 USDA 食物库（含禁忌与过敏标签）
│   └── illustrations/            # 原创分层动画角色与食物拟人 SVG
├── scripts/
│   ├── qinglian-cli.ts           # Agent / 终端直连 CLI（npm run qinglian）
│   └── capture-readme-screenshots.mjs # 可复现 README 截图采集脚本
├── db/ & drizzle/                # D1 关系表 Schema 与 SQL 迁移
├── tests/                        # 78 项自动化测试（含 workbench.test.ts 与 mcp.test.ts）
├── apps/miniprogram/             # 早期微信小程序试点客户端（保留兼容）
└── wrangler.deploy.jsonc         # Cloudflare Workers + D1 部署配置
```

### 环境变量

| 变量 | 说明 | 必填 | 默认值 |
|---|---|---|---|
| `COACH_TOKEN` | 教练登录 `/coach` 与 OAuth 授权确认口令 | 生产必填 | 本地 `dev-coach` |
| `AGENT_API_KEY` | Agent / CLI 调用 `/api/v2/agent/*` 与 `/mcp` 的 Bearer 密钥 | 生产必填 | 本地 `dev-agent` |
| `DATA_ENCRYPTION_KEY` | 用于签名教练 Session、OAuth Token 与会员 PIN Cookie | 生产必填 | 本地回退密钥 |
| `QINGLIAN_API_URL` | CLI 指向的服务端地址 | CLI 可选 | `http://localhost:3000` |
| `QINGLIAN_AGENT_KEY` | CLI 使用的 Bearer 密钥 | CLI 可选 | `dev-agent` |

---

## 验证与测试

```bash
# 类型检查 + 代码规范检查 + 构建 + 全部 78 项自动化测试
npx tsc --noEmit && npm run lint && npm test

# 重新生成全部 README 演示截图（需本地已运行 npm run dev）
BASE_URL=http://localhost:3000 node scripts/capture-readme-screenshots.mjs
```

---

## For AI Agents

本节面向需要将轻练作为远端工具或私教记忆底座集成的 AI Agent。

### Capability Contract

```yaml
name: qinglian-get-fit
version: 0.1.0
capability:
  summary: Remote MCP server and panoramic coaching dashboard that persists client profiles, PPT training plans, meal calorie logs, and generates printable 1-page weekly PDF reports.
  in: MCP tool calls (member profiles, training plans, meal logs, weekly reviews) | Skill JSON bundles | Coach UI edits
  out: Structured D1 database state + panoramic dashboard (/coach) + printable A4 1-page weekly report (/coach/report/:memberId) + optional member H5 (/m/:token)
  fail:
    - "missing/invalid auth on /mcp → HTTP 401 with RFC 9728 oauth-protected-resource header"
    - "empty or unrecognized Skill JSON bundle → HTTP 400 EMPTY_IMPORT without partial writes"
    - "unknown memberName or memberId → structured MCP isError=true response prompting list_members or upsert_member"
    - "missing R2 binding → transparent fallback to D1 wb_media table"
  adapters:
    - mcp-streamable-http
    - oauth2-pkce
    - gemini-skill-json
    - cli
api_base_url: http://localhost:3000
mcp_endpoint: /mcp
endpoints:
  - path: /api/v2/health
    method: GET
    description: Returns service status, storage backend (d1/memory), media backend (r2/d1/memory), and Beijing local date.
  - path: /mcp
    method: POST
    description: MCP Streamable HTTP JSON-RPC 2.0 endpoint exposing 8 coaching tools.
  - path: /api/v2/coach/import-bundle
    method: POST
    description: Accepts flexible camelCase or snake_case JSON bundle to upsert member, training days, meal logs, and weekly review in one request.
install_command: npm install
start_command: npm run dev
health_check: GET /api/v2/health
```

### MCP 接入配置示例（Bearer 直连）

```json
{
  "mcpServers": {
    "qinglian": {
      "url": "https://your-domain.example/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_AGENT_API_KEY"
      }
    }
  }
}
```

### Agent 调用示例（Python / HTTP JSON-RPC）

```python
import httpx

async def log_client_lunch(base_url: str, token: str):
    payload = {
        "jsonrpc": "2.0",
        "id": 1,
        "method": "tools/call",
        "params": {
            "name": "log_meal",
            "arguments": {
                "memberName": "小满",
                "mealType": "lunch",
                "items": [
                    {"name": "香煎鸡胸肉", "portion": "160g", "kcal": 256, "proteinG": 48, "carbsG": 0, "fatG": 5.6},
                    {"name": "糙米饭", "portion": "140g", "kcal": 162, "proteinG": 3.6, "carbsG": 33.6, "fatG": 1.3}
                ],
                "coachFeedback": "蛋白质充足，晚餐可增加深色绿叶菜。"
            }
        }
    }
    async with httpx.AsyncClient() as client:
        resp = await client.post(
            f"{base_url}/mcp",
            headers={"Authorization": f"Bearer {token}"},
            json=payload,
        )
        return resp.json()
```

---

## License

Private / MIT (catalog dataset attributions documented in [`packages/catalogs/NOTICE.md`](packages/catalogs/NOTICE.md)).

---

<div align="center">

*轻练 · 把沟通留给人，把台账和周报交给工具*

</div>
