<div align="center">

# 🎬 commit-cinema

**Zero-FFmpeg, 100% local, 60fps dark-cinema Git repository growth visualizer — built for the Human + AI coding era.**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-20%2B-339933.svg)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-3178C6.svg)](https://www.typescriptlang.org/)
[![Status](https://img.shields.io/badge/Status-Active%20Development-orange.svg)](#roadmap)

English | [简体中文](./README_CN.md)

</div>

---

## ✨ Why `commit-cinema`?

Every year developers want to visualize how their codebase evolved — yet existing tools force painful trade-offs:

| Tool | Local Private Repos | Zero FFmpeg | 60fps Cinematic WebGL | Human vs AI Co-Author Beams | 16:9 & 9:16 Direct MP4/WebM |
|---|:---:|:---:|:---:|:---:|:---:|
| Classic `Gource` | ✅ | ❌ *(requires FFmpeg + X11)* | ❌ *(legacy OpenGL look)* | ❌ | ❌ |
| Terminal Replayers (`gitlogue`, etc.) | ✅ | ✅ | ❌ *(TUI typing only)* | ❌ | ❌ |
| Cloud GitHub Wrapped / 3D Web Apps | ❌ *(public API only)* | ✅ | ⚠️ *(varies)* | ❌ | ⚠️ |
| **`commit-cinema`** | **✅ 100% Offline** | **✅ WebCodecs** | **✅ Dark-Cinema WebGL2** | **✅ Dual-Color Particle Beams** | **✅ One-Click Export** |

**`commit-cinema`** reads your local `.git` history directly — private repos never leave your machine — and renders a dark-cinema, 60fps organic module galaxy where **human commits** and **AI-assisted commits** (`Co-Authored-By`, Claude Code, Codex, Cursor, OpenCode, Copilot, Gemini, etc.) illuminate your codebase in distinct particle beams.

---

## 🚀 Quick Start

> **Note:** `commit-cinema` is currently in active initial development (v0.1 scaffold). Run locally from source or watch this repo for the first npm release.

```bash
# Planned zero-config CLI experience (once v0.1.0 is published)
npx commit-cinema .

# Export a 15-second 60fps vertical reel (9:16) for year-end showcase
npx commit-cinema . --since 2026-01-01 --aspect 9:16 --duration 15 --export ./2026-recap.mp4

# Export a widescreen 16:9 trailer with custom theme & AI attribution overlay
npx commit-cinema /path/to/repo --aspect 16:9 --theme obsidian --ai-beams --export ./trailer.mp4
```

---

## 🎯 Planned Features

- **Zero-FFmpeg Native Export**: Client-side hardware-accelerated encoding via Chromium **WebCodecs** + lightweight MP4/WebM muxing — no local FFmpeg binary needed.
- **100% Offline & Private-Repo Safe**: Parses local `git log` streams on localhost only; zero telemetry, zero GitHub token required.
- **Human vs. AI Dual-Beam Attribution**: Automatically detects AI co-authorship (`Co-Authored-By`, commit trailers, configurable regex patterns) and visualizes Human vs. AI contribution waves in real time.
- **Modern Dark-Cinema WebGL2 Engine**: Force-directed organic directory topology, bloom glow shaders, smooth camera tracking, milestone release cards, and crisp HUD tickers.
- **Dual Aspect Ratios Out of the Box**: Native **16:9** (landscape showcase / YouTube / X / GitHub README) and **9:16** (vertical reel / Shorts) framing with auto-safe-zone HUD layout.
- **Deterministic Replay & Fast Scrubbing**: Smooth timeline scrubber, chapter markers for Git tags/releases, and configurable speed curves (linear or activity-compressed).

---

## 🏗️ Architecture

```mermaid
flowchart LR
    A["Local .git Repository"] -->|"streaming git log --numstat"| B["Node.js CLI Parser\n(src/git/*)"]
    B -->|"Compact Timeline JSON\n(Commits + Human/AI Tags + Tags)"| C["Local Ephemeral Server\n(127.0.0.1 random port)"]
    C -->|"WebSocket / HTTP"| D["WebGL2 Cinema Renderer\n(Vite + Instanced Shaders)"]
    D -->|"60fps Canvas Frames"| E["WebCodecs Encoder\n(H.264 / VP9)"]
    E -->|"In-Browser Muxer\n(mp4-muxer / webm-muxer)"| F["MP4 / WebM / GIF\n(16:9 or 9:16)"]
```

See [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) for the full rendering pipeline, attribution heuristics, and zero-FFmpeg encoding design.

---

## 🗺️ Roadmap

- [x] **M0**: Repository scaffold, architecture specification, CLI contract
- [ ] **M1**: High-speed streaming Git log parser + Human/AI commit attribution + compact timeline schema
- [ ] **M2**: WebGL2 dark-cinema force-directed renderer + bloom particle beams + 16:9 / 9:16 adaptive HUD
- [ ] **M3**: Zero-FFmpeg WebCodecs MP4/WebM exporter + automated headless export mode (`--export`)
- [ ] **M4**: Multi-theme presets (`obsidian`, `cyber-amber`, `nord-frost`), release milestone cards, and `npx` v0.1.0 release

---

## 🤝 Contributing

Issues, feature proposals, and pull requests are welcome once M1 lands. If you are excited about local-first developer storytelling tools, feel free to star and watch the repository!

## 📄 License

[MIT](./LICENSE) © 2026 JoeyZhou
