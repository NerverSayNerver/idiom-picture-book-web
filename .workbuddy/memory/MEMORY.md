# 成语绘本工坊 - 项目长期记忆

## 项目概况
- 路径：/Users/mk/work/child/idiom-picture-book-web
- 技术栈：Next.js 16 (App Router, Turbopack) + Tailwind + Zustand + better-sqlite3 + SWR + react-pageflip + jsPDF
- 定位：亲子互动多品类绘本生成平台（成语/诗歌/儿歌/谚语/童话），AI 分镜+生图+翻页阅读+PDF/视频导出
- 架构：Next.js API Route 创建 Job → SQLite 持久化 → 独立 worker.ts 进程串行执行 → 前端 SWR 轮询

## 工作流约定（用户决策）
- **main 直推工作流**：直接提交到 main 并推送，功能分支用完即删（不长期保留 feature 分支）
- **public/generated 已 gitignore**：只提交源码，不提交生成图片（约531MB PNG + index.json 可重新生成）
- feature/multi-category-expansion 分支已删除，本地有 archive tag `archive/feature-multi-category-expansion`（未推送）可恢复

## UI 动效体系（2026-11-16 建立）
- **无动画库**：纯 CSS + Tailwind 实现，所有 token 在 tailwind.config.ts（13 keyframes / 14 animation / duration-* / ease-*），状态色/缓动/时长 CSS 变量在 globals.css :root
- **单一主角原则**：阅读器 3D 翻页是唯一仪式感动效（前进 560/后退 480/收尾 600ms），其余反馈 ≤240ms；弹性过冲 ≤4%、最多一次回弹
- **翻页实现**：BookViewer 用 isFlipping/flipFrom/flipDir + ref 状态机，连点丢弃+300ms 冷却+animationend 幂等+700ms 兜底，leaf 用旧页快照；TTS 逐字高亮为逐字持久 span + active 类名（非 slice 重建）
- **减少动效三态**：Header 开关 + localStorage['pb-motion-reduced']，优先级 用户选择 > 系统偏好；off→html.motion-full 覆盖系统 @media，on→html.motion-reduced，auto→跟随系统
- **状态色通道**：6 组 var(--status-*)，必须"颜色 + 图标 + 文字"三通道，静态字面量映射（忌动态拼接，Tailwind JIT 扫不到）
- 改动 20 文件约 +1650 行，**未提交**（留在工作区待用户确认）；详见 .workbuddy/memory/2026-11-16.md

## 待办/已知项
- **middleware.ts → proxy.ts 迁移**：✅ 已完成（2026-07-17）。git mv 重命名 + 函数名改为 proxy，鉴权逻辑不变，build 警告消失。
- **ESLint 迁移与类型收紧**：✅ 已完成（2026-11-24）。eslint-config-next 16 flat config；存量 20 处 any 清零（commit 57061d8），no-explicit-any 已提升为 error 防回流。剩余 35 处 warn 全是 react-hooks v6 降级规则（set-state-in-effect/refs/immutability），重构需专门轮次
- /library 占位页已下线（重定向移除），书架导航已加进 Header（2026-11-24）；远端 trae/agent 分支已删除
- 仍遗留：e2e 关键路径测试覆盖浅

## 环境配置
- .env.example 提供完整模板；.env.local 为本地实际配置（已 gitignore）
- 关键变量：LLM_API_KEY/LLM_API_BASE/LLM_MODEL、AGNES_API_KEY、IMAGE_PROVIDER/VIDEO_PROVIDER、ALLOWED_IMAGE_DOMAINS（SSRF白名单）、INTERNAL_API_KEY+NEXT_PUBLIC_INTERNAL_API_KEY（API鉴权，部署公网必设）、DEBUG_LLM
- next.config.js 含完整 CSP/安全头 + turbopack.root 配置

## 图片与字体约定（2026-11-23 第三轮建立）
- **图片 URL 单一产地**：`lib/image-tiers.ts`。任何组件不得手拼 `/generated/...` 或 `.w{n}.webp`；预取与渲染必须算出同一 URL（否则双倍下载 + 清晰度跳变）。档位 320/480/768/1024 WebP q76
- 派生档位不进 git（public/generated 整体 gitignore），由 `npm run tiers[:all|:report]` 生成；新书经 `lib/save-book.ts` → `ensureImageTiers()` 自动出档，失败只警告不阻断
- **缩略图墙按视口选档**：用 `<picture media="(min-width:640px)">`，不要用 `srcSet/sizes` —— 浏览器会按 DPR3 把 157px 格子升档，抹掉最大收益且无可测回归
- 阅读页档位：桌面 1024 / 移动 768 / 弱网 768；PDF 显式 768 + onerror 回退原图
- **字体走系统中文栈**（tailwind.config.ts 的 fontFamily.sans），禁止回退 next/font/google 全量 Noto Sans SC：实测 36 个 woff2 / 1880KB。要统一字形只能自托管按本站文案子集化的字体
- 本地插画统一在 `components/Illustration.tsx`，禁止再引 `trae-api-cn` 外链（已 404 且返回英文占位图）

## 验收约定（2026-11-24 建立）
- `npm run verify` = `scripts/verify-loading.mjs`，机械核对 M-01–M-21；`verify:quick` 跑核心回归。P0 失败退出码 1
- 验收前先起生产服务（`npx next start -p 3211`），可用 `VERIFY_BASE` 改地址、`VERIFY_JSON` 导出报告
- **一轮只注入一个 observer**：全局 MutationObserver 在 CPU4× 下会饿死首屏 30s 并让播报计数虚高
- 2026-11-24 基线：28 个 P0 检查点全绿；M-04a 177KB / M-04b 447KB / M-02 2051ms / CLS 0。详细坑位见 `.workbuddy/memory/2026-11-24.md`

## 类型约定（2026-11-24 建立）
- **no-explicit-any = error**：JSON.parse 结果统一标 `unknown` 再收窄（类型守卫或 as 具体类型）；better-sqlite3 绑定参数用 `unknown[]`（Statement<unknown[]> 兼容展开）
- **index.json 结构类型在 lib/save-book.ts 导出**：BookIndex / BookIndexCategory / BookIndexEntry，API route 复用
- **卡片展示函数走结构化参数**：lib/book-display.ts 的 BookCardSource（category/sourceText/author/dynasty），BookCardBook 等宽松来源直接满足，禁止 as any
- saveRecommendedItems 的 category 参数已收紧为 ContentCategory

## 构建环境注意
- `next build` 会被 WorkBuddy 的安全删除护栏拦在 `.next/trace`（50 项阈值）。解决：构建前 `mv .next /tmp/pb-next-bak/next-$(date +%s)`，不要强删

## 模型配置（2026-11-30 核实升级）
- **旧 id 全部下线**（接口 500 get_channel_failed）：agnes-2.0-flash / agnes-image-2.1-flash / agnes-video-v2.0
- 现默认：LLM `agnes-3.0-flash`（可用 3.0-pro）、生图 `agnes-image-2.5-flash`、视频 `agnes-video-2.5-flash`（720P 限免）
- 2.5 生图传 512x512 实际出 1024x1024，单张 17-27s
- **Video 2.5 接口变了**：mode=text|keyframe|reference；时长用 `seconds`(4-12)；keyframe 禁传 aspect_ratio/size，改用 first_frame/last_frame；查询要带 model_name，结果在 `url`。详见 .workbuddy/memory/2026-11-30.md
- 3.0 有 reasoning token，chat 超时已从 60s 提到 120s（lib/agnes-api.ts）

## 补库脚本（2026-11-30 新增）
- `npx tsx scripts/seed-books.ts [--category=] [--items=] [--force-decompose]`：幂等补书，分镜缓存在书目录 decompose.json，图片在就跳过，图不齐不写 book.json
- 补库已到 61 本（idiom19/poetry9/nursery13/proverb11/fairy9）
- 诗词/儿歌要先把 fullText 写进 lib/content-info.ts，否则 decompose 拿不到诗句做场景标题对齐

## 文档位置
- 设计文档在 docs/superpowers/{plans,specs}/ 下（非 docs/plans）
- `docs/superpowers/specs/2026-11-23-loading-ux-spec.md`：21 条机械可核对加载指标 M-01–M-21
