<div align="center">

# commit-cinema

**Zero-FFmpeg, 100% local, 60fps dark-cinema Git architecture & milestone visualizer — built for the Human + AI coding era.**

[![CI](https://github.com/joey-zhou/commit-cinema/actions/workflows/ci.yml/badge.svg)](https://github.com/joey-zhou/commit-cinema/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-20%2B-339933.svg)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-3178C6.svg)](https://www.typescriptlang.org/)
[![Live Demo](https://img.shields.io/badge/Live%20Demo-GitHub%20Pages-38BDF8.svg)](https://joey-zhou.github.io/commit-cinema/)
[![GitHub Marketplace](https://img.shields.io/badge/Marketplace-GitHub%20Action-2088FF.svg)](https://github.com/marketplace/actions/commit-cinema-git-evolution-poster-video)

English | [简体中文](./README_CN.md) | [Try Live Demo](https://joey-zhou.github.io/commit-cinema/) | [GitHub Action](https://github.com/marketplace/actions/commit-cinema-git-evolution-poster-video)

<br />

![commit-cinema showcase](./docs/assets/demo.gif)

*15-second zero-FFmpeg export of `78/xiaozhi-esp32` (1,233 commits, 72 tags, 56 real Human + AI co-authored commits across Claude, Cursor, Copilot, and Codex).*

</div>

---

## Why `commit-cinema`?

Every year developers want to visualize how their codebase evolved — yet existing tools force painful trade-offs:

| Tool | Local Private Repos | Zero FFmpeg | Legible Module Architecture | Human vs AI Attribution | 16:9 & 9:16 MP4 / WebM / GIF / PNG |
|---|:---:|:---:|:---:|:---:|:---:|
| Classic `Gource` | Yes | No *(requires FFmpeg + X11)* | Limited *(anonymous dot cloud)* | No | No |
| Terminal Replayers (`gitlogue`, etc.) | Yes | Yes | No *(TUI typing only)* | No | No |
| Cloud GitHub Wrapped / 3D Web Apps | No *(public API only)* | Yes | Partial *(varies)* | No | Partial |
| **`commit-cinema`** | **100% Offline** | **WebCodecs Native** | **Modular Constellation + Storyline HUD** | **Claude / Codex / Cursor / Copilot / etc.** | **One-Click & Headless CLI** |

**`commit-cinema`** reads your local `.git` history directly — private repositories never leave your machine — and renders a dark-cinema, 60fps **modular architecture constellation** with:
- Clear **spatial module zones & live labels** (auto-promoting key submodules under wrappers like `src/` or `main/`),
- Curated **story milestones** (`GENESIS`, `MODULE BORN`, `RELEASE`, `AI ERA BEGINS`, `MAJOR SURGE`) with focus leader lines,
- An embedded **history activity waveform & milestone track**, and
- Hardware-accelerated **zero-FFmpeg 1080p60 MP4 / WebM / GIF video** plus **Year-in-Code PNG summary poster** export via WebCodecs & Canvas.

---

## Quick Start

### Interactive Browser Preview

```bash
# Run directly on any local Git repository (opens 127.0.0.1 preview, no npm publish needed)
npx github:joey-zhou/commit-cinema .

# Or run from a local clone
git clone https://github.com/joey-zhou/commit-cinema.git
cd commit-cinema && npm install && npm run build
node dist/cli.js /path/to/your/repo
```

### Zero-FFmpeg Headless Video, GIF & Poster Export

```bash
# Export a 15-second 1080p60 widescreen MP4 (H.264, Fast Start)
npx github:joey-zhou/commit-cinema . --duration 15 --aspect 16:9 --export ./recap-16x9.mp4

# Export a 9:16 vertical reel (1080x1920 @ 60fps) with portrait safe-zone HUD
npx github:joey-zhou/commit-cinema . --since 2026-01-01 --aspect 9:16 --duration 15 --export ./recap-9x16.mp4

# Export a looping README showcase GIF (pure JS, zero FFmpeg)
npx github:joey-zhou/commit-cinema . --duration 15 --aspect 16:9 --export ./demo.gif

# Export a crisp Year-in-Code summary poster PNG (16:9 or 9:16)
npx github:joey-zhou/commit-cinema . --since 2026-01-01 --aspect 16:9 --export ./recap-poster.png

# Generate a personal recap inside a team repository by author or branch
npx github:joey-zhou/commit-cinema . --since 2026-01-01 --author "your-name" --branch main --export ./my-2026.png

# Export VP9 WebM or use custom AI attribution regexes
npx github:joey-zhou/commit-cinema /path/to/repo --theme cyber-amber --ai-pattern "my-ai-bot" --export ./reel.webm
```

### GitHub Action (Auto-Update README Poster / GIF)

Drop `commit-cinema` into any repository workflow to automatically refresh your README's Year-in-Code poster or evolution GIF on releases or a weekly schedule (zero FFmpeg, runs natively on `ubuntu-latest`):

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

### CLI Options

| Flag | Description |
|---|---|
| `--since <date>` / `--until <date>` | Filter commit history date range |
| `--author <pattern>` | Filter commits by author name or email (case-insensitive regex) |
| `--branch <ref>` | Git branch or ref to visualize (default `HEAD`) |
| `--max-commits <n>` | Limit visualization to the latest `N` commits |
| `--ai-pattern <regex>` | Custom AI attribution regex (repeatable) |
| `--aspect <16:9 \| 9:16>` | Landscape or vertical portrait safe-zone framing (default `16:9`) |
| `--duration <sec>` | Target compressed duration in seconds, `10–120` (default `20`) |
| `--theme <name>` | `obsidian` \| `cyber-amber` \| `nord-frost` |
| `--export <file>` | Auto-export `.mp4`, `.webm`, `.gif`, or `.png` via headless Chrome/Edge |
| `--no-headless` | Open visible browser instead of headless mode for `--export` |
| `--no-watermark` | Hide the minimal bottom-right `commit-cinema` watermark |
| `--json <file>` | Export compact `TimelinePayload` JSON and exit |

---

## Year-in-Code Summary Poster

Prefer a single high-resolution recap image for release notes, year-end reviews, or social posts? Click **PNG** in the preview bar or pass `--export ./poster.png` to generate a dark-cinema codebase report (16:9 `1600x900` or 9:16 `1080x1920`) completely offline:

![commit-cinema Year-in-Code summary poster](./docs/assets/poster.png)

---

## Key Features

- **Zero-FFmpeg Native Export**: Deterministic fixed-timestep (`dt = 1/60s`) offscreen rendering piped directly to Chromium **WebCodecs** (`VideoEncoder` H.264 / VP9) + `mp4-muxer` / `webm-muxer`, plus pure-JS frame-delta GIF encoding — zero frames dropped even on slow GPUs.
- **100% Offline & Private-Repo Safe**: Streams local `git log -z` exclusively over loopback (`127.0.0.1` ephemeral port); zero telemetry, zero external fonts/CDNs, zero GitHub tokens.
- **Modular Constellation + Storyline Narrative**: Automatically separates major architecture modules into clean labeled clusters, curates pivotal milestones (including the first AI commit turning point), and embeds an activity waveform with milestone flags directly in exported video frames.
- **Human vs. AI Attribution Engine**: Detects `Co-Authored-By`, `Made-with`, `Generated-By`, autonomous agent authors, and explicit signatures across Claude, Codex, Cursor, Copilot, OpenCode, Gemini/Jules, Devin, Aider, Windsurf/Codeium, and custom patterns.
- **Dual Aspect Ratios & Themes**: Native **16:9** and **9:16** framing with automatic camera & HUD safe-zone adaptation across `obsidian`, `cyber-amber`, and `nord-frost`.

---

## Architecture

```mermaid
flowchart LR
    A["Local .git Repository"] -->|"streaming git log -z"| B["Node.js CLI Parser\n(src/git/* + src/timeline/*)"]
    B -->|"Compact Timeline JSON\n(Commits + Human/AI + Story Events)"| C["Loopback Server\n(127.0.0.1 ephemeral port)"]
    C -->|"GET /api/timeline"| D["WebGL2 Blueprint Renderer\n(Instanced Zones, Nodes, Signals + HUD)"]
    D -->|"Deterministic 60fps Frames"| E["WebCodecs / Pure-JS Encoder\n(H.264 / VP9 / GIF89a)"]
    E -->|"Download or POST /api/export"| F["MP4 / WebM / GIF\n(16:9 or 9:16)"]
```

See [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) for the full rendering pipeline, attribution heuristics, and zero-FFmpeg encoding design.

---

## Roadmap

- [x] **M0**: Repository scaffold, architecture specification, CLI contract
- [x] **M1**: High-speed streaming Git log parser + Human/AI attribution + non-linear timeline compressor & directory folding
- [x] **M2**: WebGL2 dark-cinema modular constellation renderer + Kawase bloom + storyline waveform & 16:9/9:16 adaptive HUD
- [x] **M3**: Zero-FFmpeg WebCodecs MP4/WebM & pure-JS GIF exporter + headless CLI auto-export (`--export`) + static GitHub Pages showcase
- [x] **v0.1.0 GitHub Launch**: Public release with live GitHub Pages demo and zero-config `npx github:joey-zhou/commit-cinema`
- [x] **v0.2.0 GitHub Action, Poster & Personal Filters**: Reusable composite `action.yml`, 16:9 / 9:16 Year-in-Code PNG poster export, `--author` / `--branch` filters, and browser drag-and-drop `--json` replay
- [ ] **Community Expansion**: Optional npm registry mirror & expanded showcase gallery

---

## License

[MIT](./LICENSE) © 2026 JoeyZhou
