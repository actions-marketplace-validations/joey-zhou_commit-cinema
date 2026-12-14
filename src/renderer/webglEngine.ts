import type { CinemaTheme } from "../types.js";
import type { CinemaSimulation, GraphNode } from "./layout.js";
import { CINEMA_THEMES, getFileExtensionColor, type CinemaPalette, type RGB } from "./themes.js";

const ZONE_STRIDE = 8; // x, y, worldRadius, r, g, b, fillAlpha, ringAlpha
const EDGE_STRIDE = 10; // x0, y0, x1, y1, r, g, b, alpha, widthPx, heat
const NODE_STRIDE = 9; // x, y, radiusPx, r, g, b, alpha, pulse, nodeType (0=file, 0.5=dir, 1.0=moduleHub)
const BEAM_STRIDE = 10; // x0, y0, x1, y1, r, g, b, alpha0, widthPx, alpha1
const BEAM_SEGMENTS = 8;

const FULLSCREEN_VERT = `#version 300 es
out vec2 vUv;
void main() {
  vec2 pos = vec2((gl_VertexID == 1) ? 3.0 : -1.0, (gl_VertexID == 2) ? 3.0 : -1.0);
  vUv = pos * 0.5 + 0.5;
  gl_Position = vec4(pos, 0.0, 1.0);
}
`;

const BG_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
uniform vec3 uBgOuter;
uniform vec3 uBgInner;
uniform vec2 uResolution;
uniform vec3 uCam; // x, y, halfExtentY
out vec4 fragColor;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

void main() {
  vec2 aspect = vec2(uResolution.x / max(uResolution.y, 1.0), 1.0);
  vec2 centered = (vUv - 0.5) * aspect;
  float dist = length(centered);

  // Deep obsidian cinematic radial falloff.
  float glow = exp(-dist * dist * 2.2);
  vec3 col = mix(uBgOuter, uBgInner, glow);

  // Subtle architectural blueprint polar grid anchored in world-space.
  vec2 world = uCam.xy + centered * (uCam.z * 2.0);
  float r = length(world);
  float ringStep = 4.0;
  float ringDist = abs(fract(r / ringStep + 0.5) - 0.5) * ringStep;
  float ringLine = smoothstep(0.035 * max(1.0, uCam.z * 0.11), 0.0, ringDist);

  float gridStep = 2.0;
  vec2 gv = abs(fract(world / gridStep + 0.5) - 0.5) * gridStep;
  float crossDot = smoothstep(0.045 * max(1.0, uCam.z * 0.12), 0.0, length(gv));

  col += vec3(0.20, 0.34, 0.54) * (ringLine * 0.042 + crossDot * 0.045) * exp(-dist * 0.95);

  // Subtle static film dither prevents 8-bit gradient banding.
  float grain = (hash21(gl_FragCoord.xy) - 0.5) * (1.1 / 255.0);
  fragColor = vec4(max(col + grain, 0.0), 1.0);
}
`;

const ZONE_VERT = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aQuad; // [-1, 1]
layout(location = 1) in vec3 aCenterRadius; // x, y, worldRadius
layout(location = 2) in vec4 aColorFill; // r, g, b, fillAlpha
layout(location = 3) in float aRingAlpha;

uniform vec2 uResolution;
uniform vec3 uCam; // x, y, halfExtentY

out vec2 vQuad;
out vec3 vColor;
out float vFillAlpha;
out float vRingAlpha;
out float vRadiusPx;

void main() {
  float aspect = uResolution.x / max(uResolution.y, 1.0);
  vec2 worldPos = aCenterRadius.xy + aQuad * (aCenterRadius.z * 1.15);
  vec2 ndc = (worldPos - uCam.xy) / vec2(uCam.z * aspect, uCam.z);

  gl_Position = vec4(ndc, 0.0, 1.0);
  vQuad = aQuad * 1.15;
  vColor = aColorFill.rgb;
  vFillAlpha = aColorFill.a;
  vRingAlpha = aRingAlpha;
  vRadiusPx = (aCenterRadius.z / max(uCam.z, 0.001)) * (uResolution.y * 0.5);
}
`;

const ZONE_FRAG = `#version 300 es
precision highp float;
in vec2 vQuad;
in vec3 vColor;
in float vFillAlpha;
in float vRingAlpha;
in float vRadiusPx;
out vec4 fragColor;

void main() {
  float d = length(vQuad);
  if (d > 1.14) discard;

  // Soft translucent constellation disk + crisp 1.5px architectural perimeter ring.
  float fill = smoothstep(1.0, 0.15, d) * vFillAlpha;
  float pxThickness = clamp(1.6 / max(vRadiusPx, 12.0), 0.006, 0.05);
  float ring = smoothstep(pxThickness * 1.6, 0.0, abs(d - 0.98)) * vRingAlpha;

  // Subtle dashed technical accent ticks on the outer perimeter.
  float angle = atan(vQuad.y, vQuad.x);
  float dash = smoothstep(0.15, 0.35, abs(sin(angle * 12.0)));
  float ringFinal = ring * (0.45 + 0.55 * dash);

  float outerHalo = exp(-pow((d - 0.98) * 7.5, 2.0)) * vRingAlpha * 0.24;
  float alpha = clamp(fill + ringFinal + outerHalo, 0.0, 0.85);
  vec3 col = vColor * (fill * 0.75 + ringFinal * 1.15 + outerHalo);
  fragColor = vec4(col, alpha);
}
`;

const SEGMENT_VERT = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aCorner; // x in [0,1], y in [-1,1]
layout(location = 1) in vec4 aEndpoints; // x0, y0, x1, y1
layout(location = 2) in vec4 aColorAlpha; // r, g, b, alpha0
layout(location = 3) in vec2 aExtra; // widthPx, alpha1OrHeat

uniform vec2 uResolution;
uniform vec3 uCam;
uniform float uMode; // 0.0 = edge, 1.0 = signal beam

out vec3 vColor;
out vec2 vLocal;
out float vAlpha0;
out float vAlpha1;
out float vMode;

vec2 worldToNdc(vec2 w) {
  float aspect = uResolution.x / max(uResolution.y, 1.0);
  return (w - uCam.xy) / vec2(uCam.z * aspect, uCam.z);
}

void main() {
  vec2 p0 = worldToNdc(aEndpoints.xy);
  vec2 p1 = worldToNdc(aEndpoints.zw);

  vec2 s0 = (p0 * 0.5 + 0.5) * uResolution;
  vec2 s1 = (p1 * 0.5 + 0.5) * uResolution;
  vec2 dir = s1 - s0;
  float len = length(dir);
  vec2 tangent = len > 0.001 ? dir / len : vec2(1.0, 0.0);
  vec2 normal = vec2(-tangent.y, tangent.x);

  float halfWidth = aExtra.x * 0.5;
  vec2 screenPos = mix(s0, s1, aCorner.x) + normal * (aCorner.y * halfWidth);
  vec2 ndc = (screenPos / uResolution) * 2.0 - 1.0;

  gl_Position = vec4(ndc, 0.0, 1.0);
  vColor = aColorAlpha.rgb;
  vLocal = aCorner;
  vAlpha0 = aColorAlpha.a;
  vAlpha1 = aExtra.y;
  vMode = uMode;
}
`;

const SEGMENT_FRAG = `#version 300 es
precision highp float;
in vec3 vColor;
in vec2 vLocal;
in float vAlpha0;
in float vAlpha1;
in float vMode;
out vec4 fragColor;

void main() {
  float cross = abs(vLocal.y);
  if (vMode < 0.5) {
    // Crisp architectural connection fiber (premultiplied alpha, never blows out to white).
    float profile = exp(-cross * cross * 5.2);
    float ends = smoothstep(0.0, 0.06, vLocal.x) * smoothstep(1.0, 0.94, vLocal.x);
    float alpha = clamp(vAlpha0 * profile * (0.4 + 0.6 * ends), 0.0, 0.95);
    vec3 col = vColor * (0.9 + vAlpha1 * 0.55);
    fragColor = vec4(col * alpha, alpha);
  } else {
    // Focused architectural signal beam with clean core and restrained glow.
    float core = exp(-cross * cross * 7.5);
    float halo = exp(-cross * cross * 1.9);
    float alphaAlong = mix(vAlpha0, vAlpha1, vLocal.x);
    float alpha = clamp(alphaAlong * (halo * 0.45 + core * 0.92), 0.0, 1.0);
    vec3 col = mix(vColor, vec3(1.0), core * 0.34);
    fragColor = vec4(col * alpha * 1.08, alpha);
  }
}
`;

const NODE_VERT = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aQuad;
layout(location = 1) in vec3 aPosRadius; // x, y, radiusPx
layout(location = 2) in vec4 aColorAlpha; // r, g, b, alpha
layout(location = 3) in vec2 aState; // pulse, nodeType (0=file, 0.5=dir, 1.0=moduleHub)

uniform vec2 uResolution;
uniform vec3 uCam;

out vec2 vQuad;
out vec3 vColor;
out float vAlpha;
out float vPulse;
out float vNodeType;

void main() {
  float aspect = uResolution.x / max(uResolution.y, 1.0);
  vec2 ndcCenter = (aPosRadius.xy - uCam.xy) / vec2(uCam.z * aspect, uCam.z);

  float quadRadiusPx = aPosRadius.z * (2.2 + aState.x * 1.5);
  vec2 offsetNdc = (aQuad * quadRadiusPx / uResolution) * 2.0;

  gl_Position = vec4(ndcCenter + offsetNdc, 0.0, 1.0);
  vQuad = aQuad;
  vColor = aColorAlpha.rgb;
  vAlpha = aColorAlpha.a;
  vPulse = aState.x;
  vNodeType = aState.y;
}
`;

const NODE_FRAG = `#version 300 es
precision highp float;
in vec2 vQuad;
in vec3 vColor;
in float vAlpha;
in float vPulse;
in float vNodeType;
out vec4 fragColor;

float sdHexagon(vec2 p, float r) {
  const vec3 k = vec3(-0.866025404, 0.5, 0.577350269);
  p = abs(p);
  p -= 2.0 * min(dot(k.xy, p), 0.0) * k.xy;
  p -= vec2(clamp(p.x, -k.z * r, k.z * r), r);
  return length(p) * sign(p.y);
}

void main() {
  float d = length(vQuad);
  if (d > 1.0) discard;

  // Fresh commit hit expands a crisp sonar ripple ring around the touched node.
  float rippleRadius = 0.34 + (1.0 - vPulse) * 0.62;
  float ripple = smoothstep(0.07, 0.0, abs(d - rippleRadius)) * vPulse * 0.72;

  if (vNodeType > 0.75) {
    // Module Hub: architectural hexagonal beacon with dark center ring for unmistakable hierarchy.
    float hex = sdHexagon(vQuad, 0.44);
    float outerBorder = smoothstep(0.075, 0.0, abs(hex));
    float innerFill = smoothstep(0.05, -0.05, hex) * 0.32;
    float centerDot = smoothstep(0.18, 0.08, d);
    float halo = exp(-d * d * 4.5) * (0.28 + vPulse * 0.45);
    float alpha = clamp((outerBorder * 0.95 + innerFill + centerDot * 0.95 + halo + ripple) * vAlpha, 0.0, 1.0);
    vec3 col = mix(vColor, vec3(1.0), centerDot * 0.5 + outerBorder * vPulse * 0.4);
    fragColor = vec4(col * alpha * (1.0 + vPulse * 0.35), alpha);
    return;
  }

  // Crisp blueprint star dot (premultiplied alpha keeps dense modules legible without whiteout).
  float isSubDir = step(0.25, vNodeType);
  float coreRadius = mix(0.32, 0.36, isSubDir);
  float core = smoothstep(coreRadius, coreRadius * 0.45, d);
  float ring = isSubDir * smoothstep(0.07, 0.0, abs(d - 0.54)) * 0.48;
  float halo = exp(-d * d * (7.2 - vPulse * 2.4)) * (0.22 + vPulse * 0.52);

  float alpha = clamp((core * 0.92 + ring + halo + ripple) * vAlpha, 0.0, 1.0);
  vec3 col = mix(vColor, vec3(1.0), core * (0.18 + vPulse * 0.52));
  fragColor = vec4(col * alpha * (0.95 + vPulse * 0.42), alpha);
}
`;

const BLOOM_EXTRACT_DOWN_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uTex;
uniform vec2 uTexelSize;
uniform float uThreshold;
out vec4 fragColor;

vec3 extractBright(vec3 c) {
  float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float soft = smoothstep(uThreshold, uThreshold + 0.38, luma);
  return c * soft;
}

void main() {
  vec2 o = uTexelSize * 1.25;
  vec3 sum = extractBright(texture(uTex, vUv + vec2(-o.x, -o.y)).rgb);
  sum += extractBright(texture(uTex, vUv + vec2(o.x, -o.y)).rgb);
  sum += extractBright(texture(uTex, vUv + vec2(-o.x, o.y)).rgb);
  sum += extractBright(texture(uTex, vUv + vec2(o.x, o.y)).rgb);
  fragColor = vec4(sum * 0.25, 1.0);
}
`;

const KAWASE_DOWN_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uTex;
uniform vec2 uTexelSize;
out vec4 fragColor;

void main() {
  vec2 o = uTexelSize * 1.5;
  vec3 sum = texture(uTex, vUv).rgb * 4.0;
  sum += texture(uTex, vUv + vec2(-o.x, -o.y)).rgb;
  sum += texture(uTex, vUv + vec2(o.x, -o.y)).rgb;
  sum += texture(uTex, vUv + vec2(-o.x, o.y)).rgb;
  sum += texture(uTex, vUv + vec2(o.x, o.y)).rgb;
  fragColor = vec4(sum * 0.125, 1.0);
}
`;

const KAWASE_UP_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uTex;
uniform vec2 uTexelSize;
out vec4 fragColor;

void main() {
  vec2 o = uTexelSize * 1.35;
  vec3 sum = texture(uTex, vUv + vec2(-o.x * 2.0, 0.0)).rgb;
  sum += texture(uTex, vUv + vec2(o.x * 2.0, 0.0)).rgb;
  sum += texture(uTex, vUv + vec2(0.0, -o.y * 2.0)).rgb;
  sum += texture(uTex, vUv + vec2(0.0, o.y * 2.0)).rgb;
  sum += texture(uTex, vUv + vec2(-o.x, -o.y)).rgb * 2.0;
  sum += texture(uTex, vUv + vec2(o.x, -o.y)).rgb * 2.0;
  sum += texture(uTex, vUv + vec2(-o.x, o.y)).rgb * 2.0;
  sum += texture(uTex, vUv + vec2(o.x, o.y)).rgb * 2.0;
  fragColor = vec4(sum / 12.0, 1.0);
}
`;

const COMPOSITE_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uScene;
uniform sampler2D uBloom;
uniform float uBloomStrength;
uniform float uVignetteStrength;
uniform vec2 uResolution;
out vec4 fragColor;

vec3 acesToneMap(vec3 x) {
  const float a = 2.51;
  const float b = 0.03;
  const float c = 2.43;
  const float d = 0.59;
  const float e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}

void main() {
  vec3 scene = texture(uScene, vUv).rgb;
  vec3 bloom = texture(uBloom, vUv).rgb;
  vec3 col = scene + bloom * uBloomStrength;
  col = mix(col, acesToneMap(col * 1.08), 0.45);

  vec2 centered = (vUv - 0.5) * 2.0;
  float aspect = uResolution.x / max(uResolution.y, 1.0);
  centered.x *= mix(1.0, aspect * 0.65, 0.35);
  float vig = 1.0 - smoothstep(0.72, 1.58, length(centered)) * uVignetteStrength;
  col *= vig;

  fragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

interface FboTarget {
  fbo: WebGLFramebuffer;
  tex: WebGLTexture;
  width: number;
  height: number;
}

function compileShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error("Failed to create WebGL shader");
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(shader) ?? "Unknown shader error";
    gl.deleteShader(shader);
    throw new Error(`WebGL shader compilation failed: ${info}`);
  }
  return shader;
}

function createProgram(gl: WebGL2RenderingContext, vertSrc: string, fragSrc: string): WebGLProgram {
  const vert = compileShader(gl, gl.VERTEX_SHADER, vertSrc);
  const frag = compileShader(gl, gl.FRAGMENT_SHADER, fragSrc);
  const prog = gl.createProgram();
  if (!prog) throw new Error("Failed to create WebGL program");
  gl.attachShader(prog, vert);
  gl.attachShader(prog, frag);
  gl.linkProgram(prog);
  gl.deleteShader(vert);
  gl.deleteShader(frag);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const info = gl.getProgramInfoLog(prog) ?? "Unknown link error";
    gl.deleteProgram(prog);
    throw new Error(`WebGL program link failed: ${info}`);
  }
  return prog;
}

function createFboTarget(gl: WebGL2RenderingContext, width: number, height: number): FboTarget {
  const safeW = Math.max(2, Math.floor(width));
  const safeH = Math.max(2, Math.floor(height));

  const tex = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, safeW, safeH, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);

  const fbo = gl.createFramebuffer()!;
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.bindTexture(gl.TEXTURE_2D, null);

  return { fbo, tex, width: safeW, height: safeH };
}

function destroyFboTarget(gl: WebGL2RenderingContext, target: FboTarget | null): void {
  if (!target) return;
  gl.deleteFramebuffer(target.fbo);
  gl.deleteTexture(target.tex);
}

function mixRgb(a: RGB, b: RGB, t: number): [number, number, number] {
  const k = Math.max(0, Math.min(1, t));
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
}

function beamPaletteForKind(
  kind: "human" | "ai-assisted" | "ai-autonomous",
  palette: CinemaPalette,
): { main: RGB; core: RGB } {
  if (kind === "ai-autonomous") {
    return { main: palette.aiAutoBeam, core: palette.aiAutoCore };
  }
  if (kind === "ai-assisted") {
    return { main: palette.aiAssistedBeam, core: palette.aiAssistedCore };
  }
  return { main: palette.humanBeam, core: palette.humanCore };
}

/**
 * WebGL2 Dark-Cinema Blueprint Renderer:
 * Instanced Module Zones + Edges + Crisp Non-Overexposed Nodes + Surgical Signal Beams
 * + Restrained Dual Kawase Bloom + Cinematic Vignette.
 */
export class WebGLCinemaEngine {
  private readonly gl: WebGL2RenderingContext;
  private readonly canvas: HTMLCanvasElement;

  private readonly emptyVao: WebGLVertexArrayObject;
  private readonly bgProgram: WebGLProgram;
  private readonly zoneProgram: WebGLProgram;
  private readonly segmentProgram: WebGLProgram;
  private readonly nodeProgram: WebGLProgram;
  private readonly bloomExtractProgram: WebGLProgram;
  private readonly kawaseDownProgram: WebGLProgram;
  private readonly kawaseUpProgram: WebGLProgram;
  private readonly compositeProgram: WebGLProgram;

  private readonly bgUniforms: {
    uBgOuter: WebGLUniformLocation | null;
    uBgInner: WebGLUniformLocation | null;
    uResolution: WebGLUniformLocation | null;
    uCam: WebGLUniformLocation | null;
  };
  private readonly zoneUniforms: {
    uResolution: WebGLUniformLocation | null;
    uCam: WebGLUniformLocation | null;
  };
  private readonly segUniforms: {
    uResolution: WebGLUniformLocation | null;
    uCam: WebGLUniformLocation | null;
    uMode: WebGLUniformLocation | null;
  };
  private readonly nodeUniforms: {
    uResolution: WebGLUniformLocation | null;
    uCam: WebGLUniformLocation | null;
  };
  private readonly bloomExtractUniforms: {
    uTex: WebGLUniformLocation | null;
    uTexelSize: WebGLUniformLocation | null;
    uThreshold: WebGLUniformLocation | null;
  };
  private readonly kawaseDownUniforms: {
    uTex: WebGLUniformLocation | null;
    uTexelSize: WebGLUniformLocation | null;
  };
  private readonly kawaseUpUniforms: {
    uTex: WebGLUniformLocation | null;
    uTexelSize: WebGLUniformLocation | null;
  };
  private readonly compositeUniforms: {
    uScene: WebGLUniformLocation | null;
    uBloom: WebGLUniformLocation | null;
    uBloomStrength: WebGLUniformLocation | null;
    uVignetteStrength: WebGLUniformLocation | null;
    uResolution: WebGLUniformLocation | null;
  };

  private readonly segmentQuadVbo: WebGLBuffer;
  private readonly edgeVao: WebGLVertexArrayObject;
  private readonly edgeInstanceVbo: WebGLBuffer;
  private readonly beamVao: WebGLVertexArrayObject;
  private readonly beamInstanceVbo: WebGLBuffer;

  private readonly nodeQuadVbo: WebGLBuffer;
  private readonly zoneVao: WebGLVertexArrayObject;
  private readonly zoneInstanceVbo: WebGLBuffer;
  private readonly nodeVao: WebGLVertexArrayObject;
  private readonly nodeInstanceVbo: WebGLBuffer;

  private sceneFbo: FboTarget | null = null;
  private bloomHalfFbo: FboTarget | null = null;
  private bloomQuarterFbo: FboTarget | null = null;

  private width = 0;
  private height = 0;
  private palette: CinemaPalette;

  private zoneData = new Float32Array(256 * ZONE_STRIDE);
  private edgeData = new Float32Array(2048 * EDGE_STRIDE);
  private nodeData = new Float32Array(2048 * NODE_STRIDE);
  private beamData = new Float32Array(1024 * BEAM_STRIDE);
  private zoneGpuCap = 0;
  private edgeGpuCap = 0;
  private nodeGpuCap = 0;
  private beamGpuCap = 0;

  private readonly nodeColorCache = new Map<number, RGB>();

  constructor(canvas: HTMLCanvasElement, theme: CinemaTheme = "obsidian") {
    this.canvas = canvas;
    this.palette = CINEMA_THEMES[theme];

    const gl = canvas.getContext("webgl2", {
      antialias: false,
      alpha: false,
      depth: false,
      stencil: false,
      powerPreference: "high-performance",
      preserveDrawingBuffer: true,
    });
    if (!gl) {
      throw new Error("WebGL2 is required to run commit-cinema.");
    }
    this.gl = gl;

    this.emptyVao = gl.createVertexArray()!;
    this.bgProgram = createProgram(gl, FULLSCREEN_VERT, BG_FRAG);
    this.zoneProgram = createProgram(gl, ZONE_VERT, ZONE_FRAG);
    this.segmentProgram = createProgram(gl, SEGMENT_VERT, SEGMENT_FRAG);
    this.nodeProgram = createProgram(gl, NODE_VERT, NODE_FRAG);
    this.bloomExtractProgram = createProgram(gl, FULLSCREEN_VERT, BLOOM_EXTRACT_DOWN_FRAG);
    this.kawaseDownProgram = createProgram(gl, FULLSCREEN_VERT, KAWASE_DOWN_FRAG);
    this.kawaseUpProgram = createProgram(gl, FULLSCREEN_VERT, KAWASE_UP_FRAG);
    this.compositeProgram = createProgram(gl, FULLSCREEN_VERT, COMPOSITE_FRAG);

    this.bgUniforms = {
      uBgOuter: gl.getUniformLocation(this.bgProgram, "uBgOuter"),
      uBgInner: gl.getUniformLocation(this.bgProgram, "uBgInner"),
      uResolution: gl.getUniformLocation(this.bgProgram, "uResolution"),
      uCam: gl.getUniformLocation(this.bgProgram, "uCam"),
    };
    this.zoneUniforms = {
      uResolution: gl.getUniformLocation(this.zoneProgram, "uResolution"),
      uCam: gl.getUniformLocation(this.zoneProgram, "uCam"),
    };
    this.segUniforms = {
      uResolution: gl.getUniformLocation(this.segmentProgram, "uResolution"),
      uCam: gl.getUniformLocation(this.segmentProgram, "uCam"),
      uMode: gl.getUniformLocation(this.segmentProgram, "uMode"),
    };
    this.nodeUniforms = {
      uResolution: gl.getUniformLocation(this.nodeProgram, "uResolution"),
      uCam: gl.getUniformLocation(this.nodeProgram, "uCam"),
    };
    this.bloomExtractUniforms = {
      uTex: gl.getUniformLocation(this.bloomExtractProgram, "uTex"),
      uTexelSize: gl.getUniformLocation(this.bloomExtractProgram, "uTexelSize"),
      uThreshold: gl.getUniformLocation(this.bloomExtractProgram, "uThreshold"),
    };
    this.kawaseDownUniforms = {
      uTex: gl.getUniformLocation(this.kawaseDownProgram, "uTex"),
      uTexelSize: gl.getUniformLocation(this.kawaseDownProgram, "uTexelSize"),
    };
    this.kawaseUpUniforms = {
      uTex: gl.getUniformLocation(this.kawaseUpProgram, "uTex"),
      uTexelSize: gl.getUniformLocation(this.kawaseUpProgram, "uTexelSize"),
    };
    this.compositeUniforms = {
      uScene: gl.getUniformLocation(this.compositeProgram, "uScene"),
      uBloom: gl.getUniformLocation(this.compositeProgram, "uBloom"),
      uBloomStrength: gl.getUniformLocation(this.compositeProgram, "uBloomStrength"),
      uVignetteStrength: gl.getUniformLocation(this.compositeProgram, "uVignetteStrength"),
      uResolution: gl.getUniformLocation(this.compositeProgram, "uResolution"),
    };

    const segVerts = new Float32Array([0, -1, 1, -1, 0, 1, 1, 1]);
    this.segmentQuadVbo = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.segmentQuadVbo);
    gl.bufferData(gl.ARRAY_BUFFER, segVerts, gl.STATIC_DRAW);

    this.edgeInstanceVbo = gl.createBuffer()!;
    this.edgeVao = this.setupSegmentVao(this.edgeInstanceVbo);

    this.beamInstanceVbo = gl.createBuffer()!;
    this.beamVao = this.setupSegmentVao(this.beamInstanceVbo);

    const nodeVerts = new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]);
    this.nodeQuadVbo = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.nodeQuadVbo);
    gl.bufferData(gl.ARRAY_BUFFER, nodeVerts, gl.STATIC_DRAW);

    this.zoneInstanceVbo = gl.createBuffer()!;
    this.zoneVao = this.setupZoneVao(this.zoneInstanceVbo);

    this.nodeInstanceVbo = gl.createBuffer()!;
    this.nodeVao = this.setupNodeVao(this.nodeInstanceVbo);

    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);

    this.resize(canvas.width || 1280, canvas.height || 720);
  }

  setTheme(theme: CinemaTheme): void {
    this.palette = CINEMA_THEMES[theme];
    this.nodeColorCache.clear();
  }

  resize(width: number, height: number): void {
    const w = Math.max(64, Math.floor(width));
    const h = Math.max(64, Math.floor(height));
    if (w === this.width && h === this.height) return;

    this.width = w;
    this.height = h;
    if (this.canvas.width !== w) this.canvas.width = w;
    if (this.canvas.height !== h) this.canvas.height = h;

    const gl = this.gl;
    destroyFboTarget(gl, this.sceneFbo);
    destroyFboTarget(gl, this.bloomHalfFbo);
    destroyFboTarget(gl, this.bloomQuarterFbo);

    this.sceneFbo = createFboTarget(gl, w, h);
    this.bloomHalfFbo = createFboTarget(gl, Math.max(2, w >> 1), Math.max(2, h >> 1));
    this.bloomQuarterFbo = createFboTarget(gl, Math.max(2, w >> 2), Math.max(2, h >> 2));
  }

  render(sim: CinemaSimulation): void {
    const gl = this.gl;
    if (!this.sceneFbo || !this.bloomHalfFbo || !this.bloomQuarterFbo) return;

    const snap = sim.getSnapshot();
    const cam = snap.camera;
    const palette = this.palette;

    const zoneCount = this.packZones(sim, palette);
    const edgeCount = this.packEdges(sim, palette);
    const nodeCount = this.packNodes(sim, palette);
    const beamCount = this.packBeams(sim, palette);

    // 1. Render scene into full-res FBO.
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.sceneFbo.fbo);
    gl.viewport(0, 0, this.width, this.height);
    gl.disable(gl.BLEND);

    // Pass 0: Obsidian architectural blueprint background.
    gl.useProgram(this.bgProgram);
    gl.bindVertexArray(this.emptyVao);
    gl.uniform3fv(this.bgUniforms.uBgOuter, palette.bgOuter);
    gl.uniform3fv(this.bgUniforms.uBgInner, palette.bgInner);
    gl.uniform2f(this.bgUniforms.uResolution, this.width, this.height);
    gl.uniform3f(this.bgUniforms.uCam, cam.x, cam.y, cam.halfExtentY);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // Premultiplied alpha blending for zones, edges, and nodes keeps dense modules razor sharp.
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    // Instanced Draw Call 1: Module constellation orbit halos.
    if (zoneCount > 0) {
      this.uploadInstanceBuffer(this.zoneInstanceVbo, this.zoneData, zoneCount * ZONE_STRIDE, "zone");
      gl.useProgram(this.zoneProgram);
      gl.bindVertexArray(this.zoneVao);
      gl.uniform2f(this.zoneUniforms.uResolution, this.width, this.height);
      gl.uniform3f(this.zoneUniforms.uCam, cam.x, cam.y, cam.halfExtentY);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, zoneCount);
    }

    // Instanced Draw Call 2: Directory & module skeleton fibers.
    if (edgeCount > 0) {
      this.uploadInstanceBuffer(this.edgeInstanceVbo, this.edgeData, edgeCount * EDGE_STRIDE, "edge");
      gl.useProgram(this.segmentProgram);
      gl.bindVertexArray(this.edgeVao);
      gl.uniform2f(this.segUniforms.uResolution, this.width, this.height);
      gl.uniform3f(this.segUniforms.uCam, cam.x, cam.y, cam.halfExtentY);
      gl.uniform1f(this.segUniforms.uMode, 0.0);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, edgeCount);
    }

    // Instanced Draw Call 3: File & hexagonal module hub nodes.
    if (nodeCount > 0) {
      this.uploadInstanceBuffer(this.nodeInstanceVbo, this.nodeData, nodeCount * NODE_STRIDE, "node");
      gl.useProgram(this.nodeProgram);
      gl.bindVertexArray(this.nodeVao);
      gl.uniform2f(this.nodeUniforms.uResolution, this.width, this.height);
      gl.uniform3f(this.nodeUniforms.uCam, cam.x, cam.y, cam.halfExtentY);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, nodeCount);
    }

    // Switch to additive blending solely for restrained high-energy signal arcs.
    if (beamCount > 0) {
      gl.blendFunc(gl.ONE, gl.ONE);
      this.uploadInstanceBuffer(this.beamInstanceVbo, this.beamData, beamCount * BEAM_STRIDE, "beam");
      gl.useProgram(this.segmentProgram);
      gl.bindVertexArray(this.beamVao);
      gl.uniform2f(this.segUniforms.uResolution, this.width, this.height);
      gl.uniform3f(this.segUniforms.uCam, cam.x, cam.y, cam.halfExtentY);
      gl.uniform1f(this.segUniforms.uMode, 1.0);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, beamCount);
    }

    // 2. Restrained Dual Kawase Bloom post-processing.
    gl.disable(gl.BLEND);
    gl.bindVertexArray(this.emptyVao);

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.bloomHalfFbo.fbo);
    gl.viewport(0, 0, this.bloomHalfFbo.width, this.bloomHalfFbo.height);
    gl.useProgram(this.bloomExtractProgram);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.sceneFbo.tex);
    gl.uniform1i(this.bloomExtractUniforms.uTex, 0);
    gl.uniform2f(this.bloomExtractUniforms.uTexelSize, 1 / this.width, 1 / this.height);
    gl.uniform1f(this.bloomExtractUniforms.uThreshold, 0.44);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.bloomQuarterFbo.fbo);
    gl.viewport(0, 0, this.bloomQuarterFbo.width, this.bloomQuarterFbo.height);
    gl.useProgram(this.kawaseDownProgram);
    gl.bindTexture(gl.TEXTURE_2D, this.bloomHalfFbo.tex);
    gl.uniform1i(this.kawaseDownUniforms.uTex, 0);
    gl.uniform2f(
      this.kawaseDownUniforms.uTexelSize,
      1 / this.bloomHalfFbo.width,
      1 / this.bloomHalfFbo.height,
    );
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.bloomHalfFbo.fbo);
    gl.viewport(0, 0, this.bloomHalfFbo.width, this.bloomHalfFbo.height);
    gl.useProgram(this.kawaseUpProgram);
    gl.bindTexture(gl.TEXTURE_2D, this.bloomQuarterFbo.tex);
    gl.uniform1i(this.kawaseUpUniforms.uTex, 0);
    gl.uniform2f(
      this.kawaseUpUniforms.uTexelSize,
      1 / this.bloomQuarterFbo.width,
      1 / this.bloomQuarterFbo.height,
    );
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // 3. Final screen composite.
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.width, this.height);
    gl.useProgram(this.compositeProgram);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.sceneFbo.tex);
    gl.uniform1i(this.compositeUniforms.uScene, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.bloomHalfFbo.tex);
    gl.uniform1i(this.compositeUniforms.uBloom, 1);
    gl.uniform1f(this.compositeUniforms.uBloomStrength, palette.bloomStrength);
    gl.uniform1f(this.compositeUniforms.uVignetteStrength, palette.vignetteStrength);
    gl.uniform2f(this.compositeUniforms.uResolution, this.width, this.height);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.bindVertexArray(null);
  }

  dispose(): void {
    const gl = this.gl;
    destroyFboTarget(gl, this.sceneFbo);
    destroyFboTarget(gl, this.bloomHalfFbo);
    destroyFboTarget(gl, this.bloomQuarterFbo);
    gl.deleteBuffer(this.segmentQuadVbo);
    gl.deleteBuffer(this.edgeInstanceVbo);
    gl.deleteBuffer(this.beamInstanceVbo);
    gl.deleteBuffer(this.nodeQuadVbo);
    gl.deleteBuffer(this.zoneInstanceVbo);
    gl.deleteBuffer(this.nodeInstanceVbo);
    gl.deleteVertexArray(this.emptyVao);
    gl.deleteVertexArray(this.zoneVao);
    gl.deleteVertexArray(this.edgeVao);
    gl.deleteVertexArray(this.beamVao);
    gl.deleteVertexArray(this.nodeVao);
    gl.deleteProgram(this.bgProgram);
    gl.deleteProgram(this.zoneProgram);
    gl.deleteProgram(this.segmentProgram);
    gl.deleteProgram(this.nodeProgram);
    gl.deleteProgram(this.bloomExtractProgram);
    gl.deleteProgram(this.kawaseDownProgram);
    gl.deleteProgram(this.kawaseUpProgram);
    gl.deleteProgram(this.compositeProgram);
  }

  private setupZoneVao(instanceVbo: WebGLBuffer): WebGLVertexArrayObject {
    const gl = this.gl;
    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.nodeQuadVbo);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    const strideBytes = ZONE_STRIDE * 4;
    gl.bindBuffer(gl.ARRAY_BUFFER, instanceVbo);

    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, strideBytes, 0);
    gl.vertexAttribDivisor(1, 1);

    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, strideBytes, 12);
    gl.vertexAttribDivisor(2, 1);

    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 1, gl.FLOAT, false, strideBytes, 28);
    gl.vertexAttribDivisor(3, 1);

    return vao;
  }

  private setupSegmentVao(instanceVbo: WebGLBuffer): WebGLVertexArrayObject {
    const gl = this.gl;
    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.segmentQuadVbo);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    const strideBytes = EDGE_STRIDE * 4;
    gl.bindBuffer(gl.ARRAY_BUFFER, instanceVbo);

    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, strideBytes, 0);
    gl.vertexAttribDivisor(1, 1);

    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, strideBytes, 16);
    gl.vertexAttribDivisor(2, 1);

    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 2, gl.FLOAT, false, strideBytes, 32);
    gl.vertexAttribDivisor(3, 1);

    return vao;
  }

  private setupNodeVao(instanceVbo: WebGLBuffer): WebGLVertexArrayObject {
    const gl = this.gl;
    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.nodeQuadVbo);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    const strideBytes = NODE_STRIDE * 4;
    gl.bindBuffer(gl.ARRAY_BUFFER, instanceVbo);

    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, strideBytes, 0);
    gl.vertexAttribDivisor(1, 1);

    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, strideBytes, 12);
    gl.vertexAttribDivisor(2, 1);

    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 2, gl.FLOAT, false, strideBytes, 28);
    gl.vertexAttribDivisor(3, 1);

    return vao;
  }

  private uploadInstanceBuffer(
    vbo: WebGLBuffer,
    data: Float32Array,
    floatCount: number,
    kind: "zone" | "edge" | "node" | "beam",
  ): void {
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    const currentCap =
      kind === "zone"
        ? this.zoneGpuCap
        : kind === "edge"
          ? this.edgeGpuCap
          : kind === "node"
            ? this.nodeGpuCap
            : this.beamGpuCap;

    if (floatCount > currentCap) {
      const nextCap = Math.max(floatCount, currentCap * 2, 2048);
      gl.bufferData(gl.ARRAY_BUFFER, nextCap * 4, gl.DYNAMIC_DRAW);
      if (kind === "zone") this.zoneGpuCap = nextCap;
      else if (kind === "edge") this.edgeGpuCap = nextCap;
      else if (kind === "node") this.nodeGpuCap = nextCap;
      else this.beamGpuCap = nextCap;
    }

    gl.bufferSubData(gl.ARRAY_BUFFER, 0, data.subarray(0, floatCount));
  }

  private getNodeBaseColor(node: GraphNode): RGB {
    let cached = this.nodeColorCache.get(node.id);
    if (!cached) {
      cached = getFileExtensionColor(node.path, node.isDir, this.palette);
      this.nodeColorCache.set(node.id, cached);
    }
    return cached;
  }

  private packZones(sim: CinemaSimulation, palette: CinemaPalette): number {
    const clusters = sim.moduleClusters;
    const needed = clusters.length * ZONE_STRIDE;
    if (needed > this.zoneData.length) {
      this.zoneData = new Float32Array(Math.max(needed, this.zoneData.length * 2));
    }

    const spotlightMod = sim.getSnapshot().activeMilestone?.modulePath;
    const out = this.zoneData;
    let count = 0;

    for (let i = 0; i < clusters.length; i++) {
      const m = clusters[i];
      if (m.activeFiles <= 0) continue;
      const hub = sim.nodes[m.hubNodeId];
      if (!hub || !hub.alive) continue;

      const isSpotlight = spotlightMod === m.key;
      const aiBlend = Math.min(1, m.aiGlow * 0.9 + (m.aiTouches > 0 ? 0.25 : 0));
      const aiAccent = m.lastKind === "ai-autonomous" ? palette.aiAutoBeam : palette.aiAssistedBeam;
      const baseRingCol = mixRgb(palette.humanBeam, aiAccent, aiBlend);
      const col = isSpotlight ? mixRgb(baseRingCol, palette.aiAssistedCore, 0.35) : baseRingCol;

      const fillAlpha = (0.045 + m.heat * 0.055 + (isSpotlight ? 0.06 : 0)) * hub.alpha;
      const ringAlpha = (0.18 + m.heat * 0.32 + m.aiGlow * 0.3 + (isSpotlight ? 0.42 : 0)) * hub.alpha;

      const off = count * ZONE_STRIDE;
      out[off] = m.x;
      out[off + 1] = m.y;
      out[off + 2] = m.radius * 1.12;
      out[off + 3] = col[0];
      out[off + 4] = col[1];
      out[off + 5] = col[2];
      out[off + 6] = fillAlpha;
      out[off + 7] = Math.min(0.85, ringAlpha);
      count++;
    }
    return count;
  }

  private packEdges(sim: CinemaSimulation, palette: CinemaPalette): number {
    const activeIds = sim.activeNodeIds;
    const needed = activeIds.length * EDGE_STRIDE;
    if (needed > this.edgeData.length) {
      this.edgeData = new Float32Array(Math.max(needed, this.edgeData.length * 2));
    }

    const out = this.edgeData;
    const scaleFactor = Math.min(1.5, Math.max(0.75, this.height / 720));
    let count = 0;

    for (let i = 0; i < activeIds.length; i++) {
      const node = sim.nodes[activeIds[i]];
      if (node.parentId < 0) continue;
      const parent = sim.nodes[node.parentId];
      if (!parent.alive) continue;

      const heat = node.edgeHeat;
      const beamCol = beamPaletteForKind(node.lastKind, palette).main;
      const activeCol = mixRgb(palette.edgeActive, beamCol, node.lastKind === "human" ? 0.5 : 0.9);
      const col = mixRgb(palette.edgeBase, activeCol, heat);

      const baseAlpha = node.isModuleHub ? 0.42 : node.isDir ? 0.24 : 0.11;
      const alpha = Math.min(0.9, (baseAlpha + heat * 0.46) * node.alpha * parent.alpha);
      const widthPx =
        (node.isModuleHub ? 2.2 + heat * 1.2 : node.isDir ? 1.45 + heat * 0.7 : 0.95 + heat * 0.5) *
        scaleFactor;

      const off = count * EDGE_STRIDE;
      out[off] = parent.x;
      out[off + 1] = parent.y;
      out[off + 2] = node.x;
      out[off + 3] = node.y;
      out[off + 4] = col[0];
      out[off + 5] = col[1];
      out[off + 6] = col[2];
      out[off + 7] = alpha;
      out[off + 8] = widthPx;
      out[off + 9] = heat;
      count++;
    }
    return count;
  }

  private packNodes(sim: CinemaSimulation, palette: CinemaPalette): number {
    const activeIds = sim.activeNodeIds;
    const needed = activeIds.length * NODE_STRIDE;
    if (needed > this.nodeData.length) {
      this.nodeData = new Float32Array(Math.max(needed, this.nodeData.length * 2));
    }

    const out = this.nodeData;
    const densityScale = Math.max(0.55, Math.min(1.15, 17 / Math.sqrt(activeIds.length + 140)));
    const resolutionScale = Math.min(1.5, Math.max(0.75, this.height / 720));
    let count = 0;

    for (let i = 0; i < activeIds.length; i++) {
      const node = sim.nodes[activeIds[i]];
      const baseCol = this.getNodeBaseColor(node);
      const hitCol = beamPaletteForKind(node.lastKind, palette).main;
      const col = mixRgb(baseCol, hitCol, node.pulse * (node.lastKind === "human" ? 0.65 : 0.95));

      let baseRadius: number;
      let nodeType: number;
      if (node.id === 0 || node.isModuleHub) {
        baseRadius = node.id === 0 ? 8.2 : 6.4;
        nodeType = 1.0;
      } else if (node.isDir) {
        baseRadius = 3.8;
        nodeType = 0.5;
      } else {
        baseRadius = 2.3 + Math.min(1.3, Math.log1p(node.touchCount) * 0.34);
        nodeType = 0.0;
      }

      const radiusPx = baseRadius * densityScale * resolutionScale * node.scale;
      const alpha = node.alpha * (node.isModuleHub ? 0.95 : node.isDir ? 0.78 : 0.68 + node.pulse * 0.32);

      const off = count * NODE_STRIDE;
      out[off] = node.x;
      out[off + 1] = node.y;
      out[off + 2] = radiusPx;
      out[off + 3] = col[0];
      out[off + 4] = col[1];
      out[off + 5] = col[2];
      out[off + 6] = alpha;
      out[off + 7] = node.pulse;
      out[off + 8] = nodeType;
      count++;
    }
    return count;
  }

  private packBeams(sim: CinemaSimulation, palette: CinemaPalette): number {
    const beams = sim.beams;
    const maxSegs = beams.length * BEAM_SEGMENTS;
    const needed = maxSegs * BEAM_STRIDE;
    if (needed > this.beamData.length) {
      this.beamData = new Float32Array(Math.max(needed, this.beamData.length * 2));
    }

    const out = this.beamData;
    const resolutionScale = Math.min(1.5, Math.max(0.75, this.height / 720));
    let count = 0;

    for (let i = 0; i < beams.length; i++) {
      const b = beams[i];
      const progress = Math.min(1, b.age / b.duration);
      const headU = 1 - Math.pow(1 - progress, 2.05);
      const trailSpan = b.kind === "human" ? 0.28 : 0.42;
      const tailU = Math.max(0, headU - trailSpan);
      const envelope = Math.sin(progress * Math.PI) * b.intensity;
      if (envelope <= 0.01 || headU - tailU < 0.004) continue;

      const { main, core } = beamPaletteForKind(b.kind, palette);
      const baseWidth = (b.kind === "human" ? 2.8 : 4.8) * resolutionScale;

      let prevX = 0;
      let prevY = 0;
      for (let s = 0; s <= BEAM_SEGMENTS; s++) {
        const frac = s / BEAM_SEGMENTS;
        const u = tailU + (headU - tailU) * frac;
        const inv = 1 - u;
        const px = inv * inv * b.startX + 2 * inv * u * b.ctrlX + u * u * b.endX;
        const py = inv * inv * b.startY + 2 * inv * u * b.ctrlY + u * u * b.endY;

        if (s > 0) {
          const prevFrac = (s - 1) / BEAM_SEGMENTS;
          const a0 = Math.pow(prevFrac, 1.9) * envelope;
          const a1 = Math.pow(frac, 1.9) * envelope;
          const segCol = mixRgb(main, core, frac * 0.55);

          const off = count * BEAM_STRIDE;
          out[off] = prevX;
          out[off + 1] = prevY;
          out[off + 2] = px;
          out[off + 3] = py;
          out[off + 4] = segCol[0];
          out[off + 5] = segCol[1];
          out[off + 6] = segCol[2];
          out[off + 7] = a0;
          // SEGMENT_VERT: aExtra.x = widthPx, aExtra.y = alpha1.
          out[off + 8] = baseWidth * (0.4 + frac * 0.72);
          out[off + 9] = a1;
          count++;
        }

        prevX = px;
        prevY = py;
      }
    }

    return count;
  }
}
