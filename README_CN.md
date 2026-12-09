<div align="center">

# commit-cinema

**零 FFmpeg、100% 本地离线、60fps 暗黑电影级 Git 仓库生长动画 CLI —— 专为人类 + AI 协作编程时代打造。**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-20%2B-339933.svg)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-3178C6.svg)](https://www.typescriptlang.org/)
[![Status](https://img.shields.io/badge/Status-Active%20Development-orange.svg)](#路线图)

[English](./README.md) | 简体中文

</div>

---

## 为什么需要 `commit-cinema`？

想把一整年的代码仓库演进做成震撼的动态视频，但现有工具各有硬伤：

| 工具类型 | 支持本地私有仓库 | 零 FFmpeg 依赖 | 60fps 电影级 WebGL | 人类 vs AI 协作双光束 | 16:9 & 9:16 一键直出 |
|---|:---:|:---:|:---:|:---:|:---:|
| 传统 `Gource` | 支持 | 不支持 *（强依赖 FFmpeg + X11）* | 不支持 *（老旧 OpenGL 观感）* | 不支持 | 不支持 |
| 终端回放工具（`gitlogue` 等） | 支持 | 支持 | 不支持 *（仅终端打字机）* | 不支持 | 不支持 |
| 在线 GitHub Wrapped / 3D 网页 | 不支持 *（仅公开仓库 API）* | 支持 | 部分支持 *（视平台而定）* | 不支持 | 部分支持 |
| **`commit-cinema`** | **100% 本地离线** | **WebCodecs 原生编码** | **暗黑电影级 WebGL2** | **双色粒子光束** | **横竖屏直出** |

**`commit-cinema`** 直接在本地读取 `.git` 提交历史——私有代码永不离开本机——通过 WebGL2 渲染 60fps 暗黑电影级有机目录星云，并用截然不同的双色粒子光束呈现 **人类提交** 与 **AI 协作提交**（自动识别 `Co-Authored-By`、Claude Code、Codex、Cursor、OpenCode、Copilot 等标记）。

---

## 快速开始

> **当前状态**：项目正处于 v0.1 早期架构与核心引擎开发中，欢迎 Star / Watch 追踪首个 npm 正式版本。

```bash
# 规划中的零配置 CLI 体验（v0.1.0 发布后）
npx commit-cinema .

# 一键导出 15 秒 60fps 竖屏（9:16）年度代码复盘视频
npx commit-cinema . --since 2026-01-01 --aspect 9:16 --duration 15 --export ./2026-recap.mp4

# 导出 16:9 宽屏暗黑电影预告片并开启人类/AI 双光束统计叠层
npx commit-cinema /path/to/repo --aspect 16:9 --theme obsidian --ai-beams --export ./trailer.mp4
```

---

## 规划核心特性

- **零 FFmpeg 原生直出**：基于浏览器端硬件加速 **WebCodecs** + 轻量 MP4/WebM 封装器直接出片，告别繁琐的 FFmpeg 本地安装与编解码踩坑。
- **100% 离线，私有仓无忧**：仅在 `127.0.0.1` 随机端口流式解析本地 `git log`，零遥测、无需任何 GitHub Token。
- **人类 vs AI 协作双色光束**：自动解析 `Co-Authored-By`、Commit Trailer 及可配置规则，直观呈现 AI 时代人机协作的代码演进脉络。
- **现代暗黑电影级 WebGL2 引擎**：力导向有机目录拓扑、泛光粒子轨迹、丝滑镜头运镜追踪、版本里程碑卡片与极简 HUD 仪表盘。
- **原生 16:9 / 9:16 双画幅自适应**：同时适配宽屏展示（GitHub README / B站 / YouTube / X）与竖屏短视频（小红书 / 抖音 / Shorts），HUD 自动避让安全区。
- **活动密度自适应压缩**：自动平滑长时间静默期，确保任意规模仓库（几十到上万次提交）都能在 15~60 秒内节奏紧凑地播完。

---

## 架构概览

```mermaid
flowchart LR
    A["本地 .git 仓库"] -->|"流式 git log --numstat"| B["Node.js CLI 解析器\n(src/git/*)"]
    B -->|"紧凑时间线 JSON\n(提交 + 人类/AI 归因 + Tags)"| C["本地临时服务\n(127.0.0.1 随机端口)"]
    C -->|"WebSocket / HTTP"| D["WebGL2 电影渲染器\n(Vite + Instanced Shaders)"]
    D -->|"60fps 帧流"| E["WebCodecs 编码器\n(H.264 / VP9)"]
    E -->|"浏览器端封装\n(mp4-muxer / webm-muxer)"| F["MP4 / WebM / GIF\n(16:9 或 9:16)"]
```

详细架构、渲染管线与零 FFmpeg 编码方案请参阅 [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md)。

---

## 路线图

- [x] **M0**：项目骨架、架构设计规范与 CLI 契约
- [ ] **M1**：高速流式 Git 日志解析器 + 人类/AI 归因引擎 + 紧凑时间线数据结构
- [ ] **M2**：WebGL2 暗黑电影级力导向拓扑渲染器 + 双色泛光粒子光束 + 16:9/9:16 自适应 HUD
- [ ] **M3**：零 FFmpeg WebCodecs MP4/WebM 导出器 + 无头 CLI 自动导出模式（`--export`）
- [ ] **M4**：多套电影主题（`obsidian` / `cyber-amber` / `nord-frost`）、版本里程碑卡片与 `npx` v0.1.0 首发

---

## 开源协议

[MIT](./LICENSE) © 2026 JoeyZhou
