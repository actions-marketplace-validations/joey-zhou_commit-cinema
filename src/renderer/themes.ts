import type { CinemaTheme } from "../types.js";

export type RGB = readonly [number, number, number];

export interface CinemaPalette {
  id: CinemaTheme;
  label: string;
  bgOuterHex: string;
  bgInnerHex: string;
  bgOuter: RGB;
  bgInner: RGB;
  edgeBase: RGB;
  edgeActive: RGB;
  dirNode: RGB;
  humanBeam: RGB;
  humanCore: RGB;
  humanHex: string;
  aiAssistedBeam: RGB;
  aiAssistedCore: RGB;
  aiAssistedHex: string;
  aiAutoBeam: RGB;
  aiAutoCore: RGB;
  aiAutoHex: string;
  hudText: string;
  hudMuted: string;
  hudBorder: string;
  hudPanelBg: string;
  bloomStrength: number;
  vignetteStrength: number;
}

function hexToRgb(hex: string): RGB {
  const clean = hex.replace("#", "");
  const num = Number.parseInt(clean, 16);
  return [((num >> 16) & 255) / 255, ((num >> 8) & 255) / 255, (num & 255) / 255];
}

export const CINEMA_THEMES: Record<CinemaTheme, CinemaPalette> = {
  obsidian: {
    id: "obsidian",
    label: "Obsidian",
    bgOuterHex: "#07090F",
    bgInnerHex: "#0D111C",
    bgOuter: hexToRgb("#07090F"),
    bgInner: hexToRgb("#0D111C"),
    edgeBase: hexToRgb("#263B59"),
    edgeActive: hexToRgb("#5DA9E9"),
    dirNode: hexToRgb("#9BB8DF"),
    humanBeam: hexToRgb("#38BDF8"),
    humanCore: hexToRgb("#E0F2FE"),
    humanHex: "#38BDF8",
    aiAssistedBeam: hexToRgb("#F59E0B"),
    aiAssistedCore: hexToRgb("#FEF3C7"),
    aiAssistedHex: "#F59E0B",
    aiAutoBeam: hexToRgb("#A855F7"),
    aiAutoCore: hexToRgb("#F3E8FF"),
    aiAutoHex: "#A855F7",
    hudText: "#EEF4FF",
    hudMuted: "rgba(184, 204, 232, 0.72)",
    hudBorder: "rgba(125, 166, 219, 0.22)",
    hudPanelBg: "rgba(9, 13, 24, 0.68)",
    bloomStrength: 0.42,
    vignetteStrength: 0.42,
  },
  "cyber-amber": {
    id: "cyber-amber",
    label: "Cyber Amber",
    bgOuterHex: "#08070B",
    bgInnerHex: "#14101B",
    bgOuter: hexToRgb("#08070B"),
    bgInner: hexToRgb("#14101B"),
    edgeBase: hexToRgb("#35304A"),
    edgeActive: hexToRgb("#67E8F9"),
    dirNode: hexToRgb("#C4B5FD"),
    humanBeam: hexToRgb("#22D3EE"),
    humanCore: hexToRgb("#ECFEFF"),
    humanHex: "#22D3EE",
    aiAssistedBeam: hexToRgb("#FB923C"),
    aiAssistedCore: hexToRgb("#FFEDD5"),
    aiAssistedHex: "#FB923C",
    aiAutoBeam: hexToRgb("#C084FC"),
    aiAutoCore: hexToRgb("#FAF5FF"),
    aiAutoHex: "#C084FC",
    hudText: "#FAF6FF",
    hudMuted: "rgba(214, 200, 235, 0.74)",
    hudBorder: "rgba(251, 146, 60, 0.24)",
    hudPanelBg: "rgba(14, 10, 22, 0.72)",
    bloomStrength: 0.48,
    vignetteStrength: 0.46,
  },
  "nord-frost": {
    id: "nord-frost",
    label: "Nord Frost",
    bgOuterHex: "#070B12",
    bgInnerHex: "#101B2B",
    bgOuter: hexToRgb("#070B12"),
    bgInner: hexToRgb("#101B2B"),
    edgeBase: hexToRgb("#2B445E"),
    edgeActive: hexToRgb("#7DD3FC"),
    dirNode: hexToRgb("#BAE6FD"),
    humanBeam: hexToRgb("#7DD3FC"),
    humanCore: hexToRgb("#F0F9FF"),
    humanHex: "#7DD3FC",
    aiAssistedBeam: hexToRgb("#FBBF24"),
    aiAssistedCore: hexToRgb("#FEF9C3"),
    aiAssistedHex: "#FBBF24",
    aiAutoBeam: hexToRgb("#C084FC"),
    aiAutoCore: hexToRgb("#F5D0FE"),
    aiAutoHex: "#C084FC",
    hudText: "#F0F7FF",
    hudMuted: "rgba(186, 218, 245, 0.74)",
    hudBorder: "rgba(125, 211, 252, 0.24)",
    hudPanelBg: "rgba(8, 15, 26, 0.7)",
    bloomStrength: 0.38,
    vignetteStrength: 0.38,
  },
};

const EXT_COLOR_TS_JS: RGB = hexToRgb("#5CC8FF");
const EXT_COLOR_SYSTEMS: RGB = hexToRgb("#7EB2FF");
const EXT_COLOR_UI: RGB = hexToRgb("#9D9EFF");
const EXT_COLOR_DATA: RGB = hexToRgb("#8BA5C4");
const EXT_COLOR_MEDIA: RGB = hexToRgb("#5DD3C6");
const EXT_COLOR_DEFAULT: RGB = hexToRgb("#789CC4");

const EXTENSION_PALETTE: Record<string, RGB> = {
  ts: EXT_COLOR_TS_JS,
  tsx: EXT_COLOR_TS_JS,
  js: EXT_COLOR_TS_JS,
  jsx: EXT_COLOR_TS_JS,
  mjs: EXT_COLOR_TS_JS,
  cjs: EXT_COLOR_TS_JS,
  py: EXT_COLOR_SYSTEMS,
  rs: EXT_COLOR_SYSTEMS,
  go: EXT_COLOR_SYSTEMS,
  c: EXT_COLOR_SYSTEMS,
  cc: EXT_COLOR_SYSTEMS,
  cpp: EXT_COLOR_SYSTEMS,
  h: EXT_COLOR_SYSTEMS,
  hpp: EXT_COLOR_SYSTEMS,
  java: EXT_COLOR_SYSTEMS,
  kt: EXT_COLOR_SYSTEMS,
  swift: EXT_COLOR_SYSTEMS,
  cs: EXT_COLOR_SYSTEMS,
  html: EXT_COLOR_UI,
  css: EXT_COLOR_UI,
  scss: EXT_COLOR_UI,
  vue: EXT_COLOR_UI,
  svelte: EXT_COLOR_UI,
  glsl: EXT_COLOR_UI,
  wgsl: EXT_COLOR_UI,
  json: EXT_COLOR_DATA,
  yaml: EXT_COLOR_DATA,
  yml: EXT_COLOR_DATA,
  toml: EXT_COLOR_DATA,
  xml: EXT_COLOR_DATA,
  md: EXT_COLOR_DATA,
  txt: EXT_COLOR_DATA,
  cmake: EXT_COLOR_DATA,
  sql: EXT_COLOR_DATA,
  png: EXT_COLOR_MEDIA,
  jpg: EXT_COLOR_MEDIA,
  jpeg: EXT_COLOR_MEDIA,
  svg: EXT_COLOR_MEDIA,
  webp: EXT_COLOR_MEDIA,
  gif: EXT_COLOR_MEDIA,
  mp3: EXT_COLOR_MEDIA,
  wav: EXT_COLOR_MEDIA,
  ogg: EXT_COLOR_MEDIA,
};

/**
 * Map a file path to a restrained cool-toned base color so commits pop cleanly on dark obsidian.
 */
export function getFileExtensionColor(path: string, isDir: boolean, palette: CinemaPalette): RGB {
  if (isDir) return palette.dirNode;
  const slash = path.lastIndexOf("/");
  const name = slash >= 0 ? path.slice(slash + 1) : path;
  const dot = name.lastIndexOf(".");
  if (dot <= 0 || dot === name.length - 1) return EXT_COLOR_DEFAULT;
  const ext = name.slice(dot + 1).toLowerCase();
  return EXTENSION_PALETTE[ext] ?? EXT_COLOR_DEFAULT;
}
