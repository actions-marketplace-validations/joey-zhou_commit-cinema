<div align="center">

# commit-cinema

**零 FFmpeg、100% 本地离线、60fps 暗黑电影级 Git 架构演进与里程碑可视化 CLI —— 专为人类 + AI 协作编程时代打造。**

[![CI](https://github.com/joey-zhou/commit-cinema/actions/workflows/ci.yml/badge.svg)](https://github.com/joey-zhou/commit-cinema/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-20%2B-339933.svg)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-3178C6.svg)](https://www.typescriptlang.org/)
[![Live Demo](https://img.shields.io/badge/在线体验-GitHub%20Pages-38BDF8.svg)](https://joey-zhou.github.io/commit-cinema/)
[![GitHub Marketplace](https://img.shields.io/badge/Marketplace-GitHub%20Action-2088FF.svg)](https://github.com/marketplace/actions/commit-cinema-git-evolution-poster-video)

[English](./README.md) | 简体中文 | [在线交互体验](https://joey-zhou.github.io/commit-cinema/) | [GitHub Action 市场](https://github.com/marketplace/actions/commit-cinema-git-evolution-poster-video)

<br />

![commit-cinema 实机导出演示](./docs/assets/demo.gif)

*对公开仓库 `78/xiaozhi-esp32`（1,233 commits、72 个 Tag、56 条真实 Claude / Cursor / Copilot / Codex 协作提交）零 FFmpeg 直出的 15 秒循环动画。*

</div>

---

## 为什么需要 `commit-cinema`？

想把一整年的代码仓库演进做成有故事、有架构信息量的动态视频，但现有工具各有硬伤：

| 工具类型 | 支持本地私有仓库 | 零 FFmpeg 依赖 | 可读架构与里程碑叙事 | 人类 vs AI 归因 | 16:9 & 9:16 MP4 / WebM / GIF / PNG |
|---|:---:|:---:|:---:|:---:|:---:|
| 传统 `Gource` | 支持 | 不支持 *（强依赖 FFmpeg + X11）* | 较弱 *（匿名粒子云）* | 不支持 | 不支持 |
| 终端回放工具（`gitlogue` 等） | 支持 | 支持 | 不支持 *（仅终端打字机）* | 不支持 | 不支持 |
| 在线 GitHub Wrapped / 3D 网页 | 不支持 *（仅公开仓库 API）* | 支持 | 部分支持 | 不支持 | 部分支持 |
| **`commit-cinema`** | **100% 本地离线** | **WebCodecs 原生编码** | **分星区模块星图 + 波形里程碑轨** | **Claude / Codex / Cursor / Copilot 等** | **一键下载 + 无头 CLI 直出** |

**`commit-cinema`** 直接在本地流式读取 `.git` 提交历史——私有代码永不离开本机——通过 WebGL2 渲染 60fps **暗黑电影级模块化架构星图**：
- **看得懂架构**：自动识别业务模块根并划分为清晰分离的星区星盘，画布内直接投影防重叠模块标签与左侧实时 Top 6 核心模块榜；
- **看得见故事**：自动融合 Git Tags 与关键历史节点，提炼 `GENESIS`、`MODULE BORN`、`RELEASE`、`AI ERA BEGINS`、`MAJOR SURGE` 等章节聚光卡片（带目标模块激光引线）与底部实时演进波形轨；
- **零 FFmpeg 直出**：浏览器端与无头 CLI 均通过 WebCodecs + 纯 JS 封装器直出 1080p60 MP4 / WebM、循环 GIF，以及一键导出年度代码复盘 PNG 海报。

---

## 快速开始

### 本地实时交互预览

```bash
# 直接在任意本地 Git 仓库根目录启动 127.0.0.1 预览（零配置直跑）
npx github:joey-zhou/commit-cinema .

# 或克隆源码本地运行
git clone https://github.com/joey-zhou/commit-cinema.git
cd commit-cinema && npm install && npm run build
node dist/cli.js /path/to/your/repo
```

### 零 FFmpeg 无头自动导出视频 / GIF / 年度海报

```bash
# 导出 15 秒 1080p60 横屏 MP4（H.264 Fast Start）
npx github:joey-zhou/commit-cinema . --duration 15 --aspect 16:9 --export ./recap-16x9.mp4

# 导出 9:16 竖屏 1080x1920@60fps 视频（HUD 自动避让安全区）
npx github:joey-zhou/commit-cinema . --since 2026-01-01 --aspect 9:16 --duration 15 --export ./recap-9x16.mp4

# 纯 JS 零 FFmpeg 直出 README 首屏循环 GIF
npx github:joey-zhou/commit-cinema . --duration 15 --aspect 16:9 --export ./demo.gif

# 一键导出暗黑电影风「年度代码复盘 PNG 海报」（支持 16:9 与 9:16）
npx github:joey-zhou/commit-cinema . --since 2026-01-01 --aspect 16:9 --export ./recap-poster.png

# 在团队大仓中按作者或指定分支生成个人年度战报
npx github:joey-zhou/commit-cinema . --since 2026-01-01 --author "your-name" --branch main --export ./my-2026.png

# 导出 VP9 WebM 或自定义 AI 归因正则
npx github:joey-zhou/commit-cinema /path/to/repo --theme cyber-amber --ai-pattern "my-ai-bot" --export ./reel.webm
```

### GitHub Action（自动更新仓库 README 海报 / 动图）

在任意仓库添加下方 Workflow，即可每周或发版时自动刷新 README 中的年度复盘海报或演进 GIF（零 FFmpeg，原生兼容 `ubuntu-latest`）：

```yaml
name: Update Evolution Poster
on:
  schedule:
    - cron: "0 0 * * 0"
  workflow_dispatch:

permissions:
  contents: write

jobs:
  poster:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0

      - uses: joey-zhou/commit-cinema@v0.2.0
        with:
          output: docs/assets/evolution-poster.png
          since: 2026-01-01
          aspect: "16:9"
          theme: obsidian

      - name: Commit updated poster
        run: |
          git config user.name "github-actions[bot]"
          git config user.email "github-actions[bot]@users.noreply.github.com"
          git add docs/assets/evolution-poster.png
          git diff --staged --quiet || (git commit -m "docs: refresh commit-cinema poster" && git push)
```

### 常用 CLI 参数

| 参数 | 说明 |
|---|---|
| `--since <date>` / `--until <date>` | 按时间区间过滤提交历史 |
| `--author <pattern>` | 按作者名或邮箱过滤提交（忽略大小写正则，适合个人复盘） |
| `--branch <ref>` | 指定分支或引用进行可视化（默认 `HEAD`） |
| `--max-commits <n>` | 仅可视化最新 `N` 条提交 |
| `--ai-pattern <regex>` | 自定义 AI 归因正则（可重复传入） |
| `--aspect <16:9 \| 9:16>` | 横屏或竖屏安全区画幅（默认 `16:9`） |
| `--duration <sec>` | 目标播放时长，范围 `10–120` 秒（默认 `20`） |
| `--theme <name>` | 暗黑主题：`obsidian` \| `cyber-amber` \| `nord-frost` |
| `--export <file>` | 自动调用本机 Chrome/Edge 无头直出 `.mp4` / `.webm` / `.gif` / `.png` |
| `--no-headless` | 使用可见浏览器而非无头模式执行 `--export` |
| `--no-watermark` | 隐藏右下角极简 `commit-cinema` 水印 |
| `--json <file>` | 仅导出紧凑 `TimelinePayload` JSON 并退出 |

---

## 年度代码复盘 PNG 海报

除了动态视频，也支持直接点击控制条的 **PNG** 按钮或传入 `--export ./poster.png`，100% 本地离线生成高清暗黑年度战报海报（16:9 `1600×900` 或 9:16 `1080×1920`，涵盖核心 KPI、人类 vs AI 协作占比、Top 6 模块与里程碑波形轨）：

![commit-cinema 年度代码复盘海报](./docs/assets/poster.png)

---

## 核心特性

- **零 FFmpeg 原生直出**：固定步长（`dt = 1/60s`）离屏步进合成，通过 **WebCodecs**（H.264 / VP9）+ `mp4-muxer` / `webm-muxer` 封装出片，并内置纯 JS 帧间透明差分 GIF 编码器，慢速 GPU 也绝不丢帧。
- **100% 离线，私有仓无忧**：仅在 `127.0.0.1` 随机空闲端口流式解析本地 `git log -z`，零遥测、零外网字体 CDN、无需任何 GitHub Token。
- **分星区模块星图与里程碑叙事**：自动展开主要业务模块星区、投影防重叠空间标签、高亮首个 AI 协作转折点与发版里程碑，并在画面底部内嵌 120 桶演进波形图。
- **精准 Human vs AI 归因**：支持 `Co-Authored-By`、`Made-with`、`Generated-By`、AI 自主作者与显式生成声明，覆盖 Claude、Codex、Cursor、Copilot、OpenCode、Gemini/Jules、Devin、Aider、Windsurf/Codeium 及自定义正则。
- **原生 16:9 / 9:16 双画幅与多主题**：自动弹簧阻尼镜头追踪与 HUD 安全区自适应，内置 `obsidian`、`cyber-amber`、`nord-frost` 三套暗黑电影主题。

---

## 架构概览

```mermaid
flowchart LR
    A["本地 .git 仓库"] -->|"流式 git log -z"| B["Node.js CLI 解析器\n(src/git/* + src/timeline/*)"]
    B -->|"紧凑时间线 JSON\n(提交 + 人类/AI + 故事里程碑)"| C["本地回环服务\n(127.0.0.1 随机端口)"]
    C -->|"GET /api/timeline"| D["WebGL2 架构星图渲染器\n(Instanced 星区/节点/信号 + HUD)"]
    D -->|"确定性 60fps 帧流"| E["WebCodecs / 纯 JS 编码器\n(H.264 / VP9 / GIF89a)"]
    E -->|"下载或 POST /api/export"| F["MP4 / WebM / GIF\n(16:9 或 9:16)"]
```

详细架构、渲染管线与零 FFmpeg 编码方案请参阅 [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md)。

---

## 路线图

- [x] **M0**：项目骨架、架构设计规范与 CLI 契约
- [x] **M1**：高速流式 Git 日志解析器 + 人类/AI 归因引擎 + 非线性时间压缩与大仓目录折叠
- [x] **M2**：WebGL2 暗黑分星区架构渲染器 + Kawase Bloom + 演进波形轨与 16:9/9:16 自适应 HUD
- [x] **M3**：零 FFmpeg WebCodecs MP4/WebM 与纯 JS GIF 导出引擎 + 无头 CLI 自动导出（`--export`）+ GitHub Pages 静态体验页
- [x] **v0.1.0 GitHub 首发**：公开仓库、在线体验页与零配置 `npx github:joey-zhou/commit-cinema`
- [x] **v0.2.0 GitHub Action、年度海报与个人过滤**：新增可复用 `action.yml`、16:9 / 9:16 年度总结 PNG 海报导出、`--author` / `--branch` 过滤与在线页面拖入 `--json` 本地回放
- [ ] **社区生态拓展**：可选 npm 镜像同步与更多顶流开源仓案例库

---

## 开源协议

[MIT](./LICENSE) © 2026 JoeyZhou
