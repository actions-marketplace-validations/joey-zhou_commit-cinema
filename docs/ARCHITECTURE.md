# commit-cinema Architecture

## 1. Design Principles

1. **Zero External Native Dependencies**: No local `ffmpeg`, `imagemagick`, or system OpenGL drivers required. Everything runs via standard Node.js (Git CLI) + Chromium WebGL2 + WebCodecs.
2. **100% Local-First Privacy**: Local `.git` metadata is streamed exclusively over loopback (`127.0.0.1`) to the local renderer page and never transmitted to any external API.
3. **Sustained 60fps on Large Repositories**: Support repositories from 50 commits up to 50,000+ commits via instanced WebGL2 rendering, spatial bucketing, and deterministic activity-compressed timelines.
4. **Human + AI Native Narrative**: Treat AI co-authorship as a first-class visualization channel rather than an afterthought.

---

## 2. System Pipeline

```mermaid
flowchart TD
    subgraph CLI ["CLI Process (Node.js / TypeScript)"]
        P1["Git Log Streamer\n(spawn git log --numstat --raw)"]
        P2["Attribution Classifier\n(Human vs AI Co-Author Heuristics)"]
        P3["Timeline Compressor\n(Log-time gap compression + Tag Anchors)"]
        P4["Local Asset & Data Server\n(127.0.0.1 ephemeral port)"]
        P1 --> P2 --> P3 --> P4
    end

    subgraph Browser ["Renderer Engine (Vite + WebGL2 + WebCodecs)"]
        R1["Directory Tree & Force Layout\n(Fixed-timestep simulation)"]
        R2["Instanced WebGL2 Pass\n(Nodes, Edges, Dual-Beam Particles)"]
        R3["Post-Processing Pass\n(Dual Kawase Bloom + Vignette)"]
        R4["2D Canvas HUD Overlay\n(Commit Ticker, AI Ratio Bar, Release Cards)"]
        R5["WebCodecs Frame Capture\n(VideoEncoder -> mp4-muxer / webm-muxer)"]
        R1 --> R2 --> R3 --> R4 --> R5
    end

    P4 -->|"GET /api/timeline.json"| R1
    R5 -->|"Download or POST /api/export"| OUT["Final 16:9 / 9:16 Video"]
```

---

## 3. Core Subsystems

### 3.1 Streaming Git Parser (`src/git/`)
- Spawns `git log --reverse --numstat --date=unix` with an unambiguous ASCII record separator to handle arbitrary commit messages safely.
- Extracts: commit hash, timestamp, author hash/name, commit trailers (`Co-Authored-By`, `Generated-By`), changed file paths, insertions/deletions, and tag annotations.
- **Human vs. AI Attribution Rules**:
  - Inspects `Co-Authored-By` trailers, author email domains, and configurable regex rules (e.g., Claude, Anthropic, Copilot, Cursor, Codex, OpenCode, Gemini, Devin, Aider).
  - Classifies each commit as `human`, `ai-assisted`, or `ai-autonomous`, allowing two distinct beam palettes (e.g., cool cyan-silver for human commits, electric amber-violet for AI-assisted bursts).

### 3.2 Activity-Compressed Timeline (`src/timeline/`)
- Real repositories have bursty activity separated by months of silence.
- Uses piecewise non-linear time compression so idle weeks shrink to smooth transitions while high-velocity sprints remain visually legible within a user-selected target duration (e.g., 15s, 30s, 60s).
- Automatically caps simultaneous leaf nodes for giant monorepos via directory folding above configurable depth thresholds.

### 3.3 WebGL2 Dark-Cinema Renderer (`src/renderer/`)
- **Layout Engine**: Fixed-timestep deterministic tree/force layout so live preview and exported video frames are frame-for-frame identical.
- **Instanced Geometry**: Draws up to 20,000+ file nodes, directory spines, and glowing commit beams in <5 WebGL draw calls per frame.
- **Cinematic Post-Processing**: Half-resolution bloom pass, subtle radial vignette, exponential trail decay, and smooth spring-damped auto-camera framing that keeps active hotspots centered in both `16:9` and `9:16` viewports.

### 3.4 Zero-FFmpeg WebCodecs Exporter (`src/export/`)
- Uses `VideoEncoder` (WebCodecs API) consuming offscreen `VideoFrame` snapshots directly from the composited WebGL2 + HUD canvas at a deterministic fixed step (`1/60s` per frame — never drops frames even on slow GPUs!).
- Muxes encoded H.264/VP9 chunks in memory using `mp4-muxer` / `webm-muxer`.
- Supports interactive one-click browser download as well as CLI headless export via local Chrome/Edge detection when `--export <file>` is supplied.

---

## 4. Planned Directory Structure

```text
commit-cinema/
├── src/
│   ├── cli.ts              # CLI entrypoint & option parsing
│   ├── git/                # Streaming git log parser & Human/AI classifier
│   ├── timeline/           # Time compression, tag milestones, node folding
│   ├── server/             # Ephemeral loopback HTTP server
│   ├── renderer/           # WebGL2 shaders, force layout, HUD compositor
│   └── export/             # WebCodecs encoder & MP4/WebM muxing bridge
├── docs/
│   └── ARCHITECTURE.md
├── package.json
├── tsconfig.json
└── LICENSE
```
