/**
 * Image editing engine: geometry (crop, rotate, flip, straighten), adjustments and filters
 * (WebGL shader), mark-up objects and export.
 *
 * Everything is non-destructive: an edit is a small `EditState` that is rendered from the
 * loaded source picture, so undo/redo only stores these states.
 * Mark-up objects are stored in source pixel coordinates and mapped through the current
 * geometry when drawn – cropping or rotating afterwards keeps them in place.
 */

import { hasSourceEdit, type SourceComposer, type SourceEdit } from "./sourceEdit";

export type Pt = { x: number; y: number };
export type Rect = { x: number; y: number; w: number; h: number };

// ---- Geometry ------------------------------------------------------------------------

export interface Geo {
  /** Quarter turns applied in the matrix (see rotateLeft). */
  rot: number;
  flip: boolean;
  /** Straighten, degrees (matrix sign; use visualAngle for the slider). */
  angle: number;
  /** In frame coordinates (rotated, unscaled source pixels). null = whole frame. */
  crop: Rect | null;
}

export const NO_GEO: Geo = { rot: 0, flip: false, angle: 0, crop: null };

export function frameSize(w: number, h: number, rot: number) {
  return ((rot % 4) + 4) % 2 ? { w: h, h: w } : { w, h };
}

/** Zoom needed so a straightened picture still fills its frame (no empty corners). */
function coverScale(W: number, H: number, deg: number) {
  const a = Math.abs((deg * Math.PI) / 180);
  const c = Math.cos(a);
  const s = Math.sin(a);
  return Math.max((W * c + H * s) / W, (W * s + H * c) / H);
}

/** Source pixel → output pixel. withCrop=false gives the whole frame (crop mode). */
export function geoMatrix(srcW: number, srcH: number, geo: Geo, withCrop: boolean, scale = 1) {
  const f = frameSize(srcW, srcH, geo.rot);
  let m = new DOMMatrix().scale(scale);
  if (withCrop && geo.crop) m = m.translate(-geo.crop.x, -geo.crop.y);
  m = m.translate(f.w / 2, f.h / 2);
  if (geo.flip) m = m.scale(-1, 1);
  m = m.rotate(geo.rot * 90 + geo.angle);
  m = m.scale(coverScale(f.w, f.h, geo.angle));
  return m.translate(-srcW / 2, -srcH / 2);
}

export function outSize(srcW: number, srcH: number, geo: Geo, withCrop: boolean) {
  if (withCrop && geo.crop) return { w: geo.crop.w, h: geo.crop.h };
  return frameSize(srcW, srcH, geo.rot);
}

/** Rotates the picture 90° counter-clockwise as seen on screen. */
export function rotateLeft(geo: Geo): Geo {
  return { ...geo, rot: (geo.rot + (geo.flip ? 1 : 3)) % 4, crop: null };
}

export function flipH(geo: Geo, srcW: number, srcH: number): Geo {
  const f = frameSize(srcW, srcH, geo.rot);
  const crop = geo.crop ? { ...geo.crop, x: f.w - geo.crop.x - geo.crop.w } : null;
  return { ...geo, flip: !geo.flip, angle: -geo.angle, crop };
}

/** The straighten angle as the user sees it (flipping mirrors the direction). */
export const visualAngle = (geo: Geo) => (geo.flip ? -geo.angle : geo.angle);
export const withVisualAngle = (geo: Geo, deg: number): Geo => ({ ...geo, angle: geo.flip ? -deg : deg });

export function transformPt(m: DOMMatrix, p: Pt): Pt {
  const r = m.transformPoint(new DOMPoint(p.x, p.y));
  return { x: r.x, y: r.y };
}

// ---- Adjustments -----------------------------------------------------------------------

export const ADJUST_KEYS = [
  "exposure",
  "brilliance",
  "highlights",
  "shadows",
  "brightness",
  "contrast",
  "blackpoint",
  "saturation",
  "vibrance",
  "warmth",
  "tint",
  "sharpness",
  "definition",
  "vignette",
] as const;
export type AdjustKey = (typeof ADJUST_KEYS)[number];
/** Values -100…100 (sharpness 0…100). */
export type Adjust = Record<AdjustKey, number>;

export const ADJUST_GROUPS: { id: "light" | "color" | "details"; keys: AdjustKey[] }[] = [
  { id: "light", keys: ["exposure", "brilliance", "highlights", "shadows", "brightness", "contrast", "blackpoint"] },
  { id: "color", keys: ["saturation", "vibrance", "warmth", "tint"] },
  { id: "details", keys: ["sharpness", "definition", "vignette"] },
];

export const adjustMin = (k: AdjustKey) => (k === "sharpness" ? 0 : -100);

export const NO_ADJUST: Adjust = Object.fromEntries(ADJUST_KEYS.map((k) => [k, 0])) as Adjust;

export const FILTER_IDS = ["none", "vivid", "vividWarm", "vividCool", "dramatic", "dramaticWarm", "dramaticCool", "mono", "silvertone", "noir"] as const;
export type FilterId = (typeof FILTER_IDS)[number];

interface FilterSpec {
  adj: Partial<Adjust>;
  mono?: number;
  tone?: [number, number, number];
}

const FILTERS: Record<FilterId, FilterSpec> = {
  none: { adj: {} },
  vivid: { adj: { saturation: 22, vibrance: 25, contrast: 12, shadows: 8 } },
  vividWarm: { adj: { saturation: 20, vibrance: 22, contrast: 12, shadows: 8, warmth: 35 } },
  vividCool: { adj: { saturation: 20, vibrance: 22, contrast: 12, shadows: 8, warmth: -35 } },
  dramatic: { adj: { contrast: 38, highlights: -30, shadows: -12, saturation: -12, vignette: 22, definition: 25 } },
  dramaticWarm: { adj: { contrast: 36, highlights: -28, shadows: -10, saturation: -5, warmth: 35, vignette: 22, definition: 25 } },
  dramaticCool: { adj: { contrast: 36, highlights: -28, shadows: -10, saturation: -5, warmth: -40, vignette: 22, definition: 25 } },
  mono: { adj: { contrast: 8 }, mono: 1 },
  silvertone: { adj: { contrast: 18, brightness: 6, highlights: -10 }, mono: 1, tone: [0.96, 1.0, 1.06] },
  noir: { adj: { contrast: 55, blackpoint: 22, shadows: -15, vignette: 30, definition: 20 }, mono: 1 },
};

export interface Look {
  adjust: Adjust;
  filter: FilterId;
  /** 0…100 */
  filterAmount: number;
}

export const NO_LOOK: Look = { adjust: NO_ADJUST, filter: "none", filterAmount: 100 };

export function isNeutral(l: Look) {
  return l.filter === "none" && ADJUST_KEYS.every((k) => !l.adjust[k]);
}

/** Final shader parameters: user adjustments plus the filter scaled by its strength. */
function shaderParams(l: Look) {
  const f = FILTERS[l.filter];
  const s = l.filterAmount / 100;
  const out = {} as Record<AdjustKey, number>;
  for (const k of ADJUST_KEYS) out[k] = (l.adjust[k] + (f.adj[k] ?? 0) * s) / 100;
  return { ...out, mono: (f.mono ?? 0) * s, tone: f.tone ?? [1, 1, 1] };
}

const VERT = `
attribute vec2 p;
varying vec2 v;
void main() { v = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }`;

/*
 * Pipeline (all in float, only input and output are 8 bit):
 *  1. Detail (sharpness, definition) on the luminance of the encoded picture, radii relative to
 *     the full-size picture so the preview matches the saved result.
 *  2. Decode sRGB → linear light. Exposure and white balance act on linear light like a camera,
 *     white balance keeps the brightness (gains normalised to luminance).
 *  3. Tone (brilliance, highlights, shadows, brightness, contrast, black point) as one curve on
 *     perceptual lightness; the colour is scaled with the lightness, so hues stay put. Every
 *     curve keeps 0 and 1 in place: nothing is pushed past black or white by the curve itself.
 *  4. Colour (saturation, vibrance, mono) keeps the luminance.
 *  5. Values above white roll off smoothly (exposure/brightening), out-of-gamut colours are
 *     pulled towards their own grey instead of clipping per channel (no hue shifts, no
 *     posterised skies), then encode to sRGB with a little dither against banding.
 */
const FRAG = `
precision highp float;
varying vec2 v;
uniform sampler2D img;
uniform vec2 px;
uniform vec4 uRect;
uniform float uAspect;
uniform float sharpR, sharpK, defR;
uniform float uExp, uBril, uHigh, uShad, uBright, uCon, uBlack, uSat, uVib, uWarm, uTint, uSharp, uDef, uVig, uMono;
uniform vec3 uTone;
const vec3 LW = vec3(0.2126, 0.7152, 0.0722);
float luma(vec3 c) { return dot(c, LW); }
vec3 tap(vec2 o) { return texture2D(img, v + o).rgb; }
vec3 toLin(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
vec3 toSrgb(vec3 c) { c = max(c, 0.0); return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
float lToL(float y) { return y > 0.008856 ? 1.16 * pow(y, 1.0 / 3.0) - 0.16 : y * 9.033; }
float lFromL(float l) { return l > 0.08 ? pow((l + 0.16) / 1.16, 3.0) : l / 9.033; }
float ring(vec2 r) {
  vec2 d = r * 0.7071;
  return luma(tap(vec2(r.x, 0.0)) + tap(vec2(-r.x, 0.0)) + tap(vec2(0.0, r.y)) + tap(vec2(0.0, -r.y))
    + tap(d) + tap(-d) + tap(vec2(d.x, -d.y)) + tap(vec2(-d.x, d.y))) * 0.125;
}
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void main() {
  vec4 src = texture2D(img, v);
  vec3 c = src.rgb;

  // 1. Detail on the encoded luminance.
  float l0 = luma(c);
  float dl = 0.0;
  if (uSharp > 0.0) {
    float d = l0 - ring(px * sharpR);
    // Soft threshold against noise, limited swing against halos.
    d = sign(d) * max(abs(d) - 0.004, 0.0);
    dl += clamp(d * uSharp * sharpK * 2.4, -0.18, 0.18);
  }
  if (uDef != 0.0) {
    float d = l0 - ring(px * defR);
    float mid = 1.0 - pow(abs(l0 - 0.5) * 2.0, 2.0);
    dl += clamp(d * uDef * 1.3, -0.25, 0.25) * mid;
  }
  c = clamp(c + dl, 0.0, 1.0);

  // 2. Linear light: exposure (±2 EV) and white balance.
  vec3 lin = toLin(c) * exp2(uExp * 2.0);
  vec3 wb = vec3(1.0 + uWarm * 0.22, 1.0 - uTint * 0.16, 1.0 - uWarm * 0.28);
  lin *= wb / luma(wb);

  // 3. Tone curve on perceptual lightness.
  float y = max(luma(lin), 0.0);
  float L = lToL(y);
  float over = max(L - 1.0, 0.0);
  float t = min(L, 1.0);
  float sh = 1.0 - smoothstep(0.0, 0.6, t);
  float hi = smoothstep(0.4, 1.0, t);
  t += uShad * 0.5 * sh * (uShad > 0.0 ? (1.0 - t) * t * 2.2 : t);
  t += uHigh * hi * (uHigh > 0.0 ? 0.5 * (1.0 - t) : 0.36 * t);
  // Pulling highlights also brings back what exposure pushed past white.
  over *= uHigh < 0.0 ? 1.0 + uHigh * 0.8 : 1.0;
  t += uBril * (0.3 * sh * (1.0 - t) * t * 2.0 - 0.22 * hi * t * (1.0 - t) * 2.0) + uBril * 0.04 * t * (1.0 - t) * 4.0;
  t = clamp(t, 0.0, 1.0);
  t = pow(t, exp2(-uBright * 0.8));
  if (uCon > 0.0) {
    float g = 1.0 + uCon * 1.1;
    float s = t < 0.5 ? 0.5 * pow(2.0 * t, g) : 1.0 - 0.5 * pow(2.0 * (1.0 - t), g);
    t = mix(t, s, 0.8);
  } else {
    t = 0.5 + (t - 0.5) * (1.0 + uCon * 0.55);
  }
  float bp = uBlack * 0.2;
  t = bp > 0.0 ? max(t - bp, 0.0) / (1.0 - bp) : t * (1.0 + bp) - bp;
  float y2 = lFromL(clamp(t, 0.0, 1.0) + over);
  lin = y > 1e-5 ? lin * (y2 / y) : vec3(y2);

  // 4. Colour on the perceptual (encoded) values like other editors, gamut mapped below.
  float yc = luma(lin);
  vec3 e = toSrgb(lin);
  float ye = luma(e);
  float sat0 = max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b));
  // More contrast and a deeper black point also give more colour, as on a per-channel curve.
  float k = (1.0 + uSat) * (1.0 + max(uCon, 0.0) * 0.3 + max(uBlack, 0.0) * 0.25 + min(uCon, 0.0) * 0.25);
  if (uVib > 0.0) k *= 1.0 + uVib * 1.4 * (1.0 - smoothstep(0.0, 0.7, sat0));
  else k *= 1.0 + uVib;
  if (k != 1.0) {
    e = ye + (e - ye) * max(k, 0.0);
    lin = sign(e) * toLin(abs(e));
    // Keep the brightness the tone curve chose.
    float y3 = luma(lin);
    if (y3 > 1e-5) lin *= yc / y3;
  }
  if (uMono > 0.0) lin = mix(lin, vec3(yc) * uTone, uMono);

  // Vignette, round on the picture, in light (like a lens).
  vec2 q = (uRect.xy + v * uRect.zw - 0.5) * vec2(uAspect, 1.0) / max(uAspect, 1.0);
  float dist = length(q) * 1.4142;
  lin *= uVig > 0.0 ? 1.0 - uVig * 0.85 * smoothstep(0.25, 1.1, dist) : 1.0 - uVig * 0.6 * smoothstep(0.25, 1.1, dist);

  // 5. Soft white and gamut mapping.
  float Y = luma(lin);
  float m = max(lin.r, max(lin.g, lin.b));
  if (Y > 0.75) {
    // Lightness above white rolls off towards white instead of a hard edge.
    float Lw = lToL(Y);
    float knee = 0.9;
    float Ln = Lw > knee ? knee + (1.0 - knee) * (1.0 - exp(-(Lw - knee) / (1.0 - knee))) : Lw;
    float Yn = lFromL(Ln);
    lin *= Yn / Y;
    Y = Yn;
    m = max(lin.r, max(lin.g, lin.b));
  }
  if (m > 1.0) lin = Y + (lin - Y) * (1.0 - Y) / max(m - Y, 1e-5);
  float n = min(lin.r, min(lin.g, lin.b));
  if (n < 0.0) lin = Y + (lin - Y) * Y / max(Y - n, 1e-5);
  vec3 o = toSrgb(clamp(lin, 0.0, 1.0));
  o += (hash(gl_FragCoord.xy + uRect.xy * 4096.0) - 0.5) / 255.0;
  gl_FragColor = vec4(clamp(o, 0.0, 1.0), src.a);
}`;

const UNIFORMS: [AdjustKey, string][] = [
  ["exposure", "uExp"],
  ["brilliance", "uBril"],
  ["highlights", "uHigh"],
  ["shadows", "uShad"],
  ["brightness", "uBright"],
  ["contrast", "uCon"],
  ["blackpoint", "uBlack"],
  ["saturation", "uSat"],
  ["vibrance", "uVib"],
  ["warmth", "uWarm"],
  ["tint", "uTint"],
  ["sharpness", "uSharp"],
  ["definition", "uDef"],
  ["vignette", "uVig"],
];

/** Largest tile drawn in one pass; bigger pictures are rendered in tiles. */
const TILE = 4096;

export interface RenderOpts {
  /** Size of `source` relative to the full-size picture (preview < 1); detail radii follow it. */
  scale?: number;
}

/** Renders adjustments on the GPU. Without WebGL the picture passes through unchanged. */
export class Adjuster {
  readonly canvas = document.createElement("canvas");
  readonly gl: WebGLRenderingContext | null;
  readonly maxSize: number;
  private prog: WebGLProgram | null = null;
  private tex: WebGLTexture | null = null;
  private loaded: TexImageSource | null = null;
  private loadedSize = "";
  private loc: Record<string, WebGLUniformLocation | null> = {};
  private tile = TILE;

  constructor() {
    const gl = this.canvas.getContext("webgl", { preserveDrawingBuffer: true, premultipliedAlpha: false, antialias: false });
    this.gl = gl;
    this.maxSize = gl ? (gl.getParameter(gl.MAX_TEXTURE_SIZE) as number) : 4096;
    if (!gl) return;
    const dims = gl.getParameter(gl.MAX_VIEWPORT_DIMS) as Int32Array;
    this.tile = Math.max(512, Math.min(TILE, this.maxSize, dims[0], dims[1]));
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.warn("imageEdit shader:", gl.getShaderInfoLog(s));
      return s;
    };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return;
    gl.useProgram(prog);
    this.prog = prog;
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const p = gl.getAttribLocation(prog, "p");
    gl.enableVertexAttribArray(p);
    gl.vertexAttribPointer(p, 2, gl.FLOAT, false, 0, 0);
    this.tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    for (const [k, v] of [
      [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
      [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
      [gl.TEXTURE_MIN_FILTER, gl.LINEAR],
      [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
    ])
      gl.texParameteri(gl.TEXTURE_2D, k, v);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    for (const n of ["px", "uRect", "uAspect", "sharpR", "sharpK", "defR", "uMono", "uTone", ...UNIFORMS.map((u) => u[1])]) this.loc[n] = gl.getUniformLocation(prog, n);
  }

  get ok() {
    return !!this.prog;
  }

  /** Sets the canvas size; false when the browser hands out a smaller drawing buffer. */
  private size(w: number, h: number) {
    const gl = this.gl!;
    if (this.canvas.width !== w) this.canvas.width = w;
    if (this.canvas.height !== h) this.canvas.height = h;
    return gl.drawingBufferWidth === w && gl.drawingBufferHeight === h;
  }

  /** `version` changes when the same canvas was redrawn. */
  render(source: HTMLCanvasElement, look: Look, version = "", opts: RenderOpts = {}): HTMLCanvasElement {
    const gl = this.gl;
    const w = source.width;
    const h = source.height;
    if (!gl || !this.prog) return source;
    const scale = opts.scale ?? 1;
    const p = shaderParams(look);
    // Radii in pixels of the full-size picture, mapped to this render.
    const fullLong = Math.max(w, h) / scale;
    let sharpR = Math.max(1, fullLong / 2400) * scale;
    let sharpK = 1;
    if (sharpR < 1) {
      // The preview cannot sample below one pixel: show the weaker effect a fine radius has.
      sharpK = sharpR;
      sharpR = 1;
    }
    const defR = Math.max(1, (fullLong / 220) * scale);
    gl.useProgram(this.prog);
    gl.uniform1f(this.loc.sharpR, sharpR);
    gl.uniform1f(this.loc.sharpK, sharpK);
    gl.uniform1f(this.loc.defR, defR);
    gl.uniform1f(this.loc.uAspect, w / h);
    for (const [k, u] of UNIFORMS) gl.uniform1f(this.loc[u], p[k]);
    gl.uniform1f(this.loc.uMono, p.mono);
    gl.uniform3f(this.loc.uTone, p.tone[0], p.tone[1], p.tone[2]);

    if (w <= this.tile && h <= this.tile && this.size(w, h)) {
      gl.viewport(0, 0, w, h);
      const key = `${w}x${h}:${version}`;
      gl.bindTexture(gl.TEXTURE_2D, this.tex);
      if (this.loaded !== source || this.loadedSize !== key) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
        this.loaded = source;
        this.loadedSize = key;
      }
      gl.uniform2f(this.loc.px, 1 / w, 1 / h);
      gl.uniform4f(this.loc.uRect, 0, 0, 1, 1);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      return this.canvas;
    }

    // Large picture: tiles with a margin for the detail filters, stitched in a 2D canvas.
    this.loaded = null;
    const out = canvasOf(w, h);
    const octx = out.getContext("2d")!;
    const margin = Math.ceil(Math.max(sharpR, defR)) + 2;
    let tile = this.tile;
    const tc = document.createElement("canvas");
    const tctx = tc.getContext("2d")!;
    for (;;) {
      const inner = tile - margin * 2;
      let failed = false;
      for (let y0 = 0; y0 < h && !failed; y0 += inner)
        for (let x0 = 0; x0 < w; x0 += inner) {
          const x1 = Math.max(0, x0 - margin);
          const y1 = Math.max(0, y0 - margin);
          const tw = Math.min(w, x0 + inner + margin) - x1;
          const th = Math.min(h, y0 + inner + margin) - y1;
          if (!this.size(tw, th)) {
            failed = true;
            break;
          }
          tc.width = tw;
          tc.height = th;
          tctx.drawImage(source, x1, y1, tw, th, 0, 0, tw, th);
          gl.viewport(0, 0, tw, th);
          gl.bindTexture(gl.TEXTURE_2D, this.tex);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, tc);
          gl.uniform2f(this.loc.px, 1 / tw, 1 / th);
          // v runs bottom-up in the shader, the picture top-down.
          gl.uniform4f(this.loc.uRect, x1 / w, (h - y1 - th) / h, tw / w, th / h);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
          const cw = Math.min(w, x0 + inner) - x0;
          const chh = Math.min(h, y0 + inner) - y0;
          octx.drawImage(this.canvas, x0 - x1, y0 - y1, cw, chh, x0, y0, cw, chh);
        }
      if (!failed) break;
      if (tile <= 512) return source;
      tile = Math.floor(tile / 2);
      this.tile = tile;
    }
    tc.width = tc.height = 1;
    return out;
  }
}

const toLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);

/**
 * "Auto": light, contrast, colour and white balance from the picture itself. Careful on purpose: dark or bright
 * moods stay recognisable, highlights are not pushed out of range, and warm evening light is only softened.
 */
export function autoAdjust(source: HTMLCanvasElement): Adjust {
  const s = Math.min(1, 256 / Math.max(source.width, source.height));
  const c = canvasOf(source.width * s, source.height * s);
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, 0, 0, c.width, c.height);
  const d = ctx.getImageData(0, 0, c.width, c.height).data;
  const hist = new Array<number>(256).fill(0);
  let n = 0;
  let satSum = 0;
  // Nearly grey mid-tones (linear light): what should be neutral shows the colour of the light.
  const grey = [0, 0, 0];
  let greyN = 0;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] < 128) continue;
    const r = d[i] / 255;
    const g = d[i + 1] / 255;
    const b = d[i + 2] / 255;
    const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const hi = Math.max(r, g, b);
    const lo = Math.min(r, g, b);
    hist[Math.round(y * 255)]++;
    satSum += hi - lo;
    n++;
    if (hi < 0.96 && y > 0.15 && (hi - lo) / hi < 0.3) {
      const w = 1 - (hi - lo) / hi / 0.3;
      grey[0] += toLinear(r) * w;
      grey[1] += toLinear(g) * w;
      grey[2] += toLinear(b) * w;
      greyN += w;
    }
  }
  if (!n) return NO_ADJUST;
  const pct = (q: number) => {
    let acc = 0;
    for (let i = 0; i < 256; i++) if ((acc += hist[i]) >= q * n) return i / 255;
    return 1;
  };
  const p1 = pct(0.01);
  const p10 = pct(0.1);
  const p50 = pct(0.5);
  const p98 = pct(0.98);
  const p99 = pct(0.99);
  const clamp = (v: number, lo: number, hi: number) => Math.round(Math.max(lo, Math.min(hi, v)));

  // Exposure in EV towards a mid-grey median, part of the way and never far past white (slider 100 = 2 EV).
  const wanted = Math.log2(toLinear(0.45) / toLinear(Math.max(p50, 0.03))) * 0.6;
  const room = Math.log2(1 / toLinear(Math.max(p98, 0.05))) + 0.35;
  // Bright pictures (snow, white walls) are meant to be bright: hardly darken them.
  const ev = wanted < 0 ? wanted * 0.35 : Math.min(wanted, Math.max(room, 0));

  // White balance: slider values whose gains (see the shader) make the grey mid-tones neutral.
  let warmth = 0;
  let tint = 0;
  const trust = Math.min(1, greyN / n / 0.12);
  if (trust > 0.15) {
    const [r, g, b] = grey;
    const q = b / r;
    const w = Math.max(-1, Math.min(1, (q - 1) / (0.22 + 0.28 * q)));
    const tn = (1 - Math.sqrt(r * (1 + 0.22 * w) * b * (1 - 0.28 * w)) / g) / 0.16;
    // Taking warmth away costs more mood than adding it.
    warmth = w * 100 * (w < 0 ? 0.35 : 0.5) * trust;
    tint = tn * 100 * 0.45 * trust;
  }
  const range = p99 - p1;
  const sat = satSum / n;
  return {
    ...NO_ADJUST,
    exposure: clamp(ev * 50, -12, 60),
    brilliance: 12,
    highlights: p99 > 0.96 || ev > room - 0.35 ? -30 : -8,
    shadows: clamp((0.2 - p10) * 130, 0, 24),
    contrast: clamp((0.88 - range) * 60, -5, 28),
    blackpoint: clamp(p1 * 130, 0, 28),
    // Little colour gets more, a picture that already glows stays as it is.
    vibrance: clamp((0.38 - sat) * 80, 0, 24),
    warmth: clamp(warmth, -25, 35),
    tint: clamp(tint, -20, 20),
    definition: 6,
  };
}

/** The automatic values at a strength of 0…100 %. */
export function scaleAdjust(a: Adjust, amount: number): Adjust {
  return Object.fromEntries(ADJUST_KEYS.map((k) => [k, Math.round((a[k] * amount) / 100)])) as Adjust;
}

// ---- Mark-up ---------------------------------------------------------------------------

export type Obj =
  | { id: number; t: "pen" | "marker"; pts: Pt[]; color: string; w: number }
  | { id: number; t: "arrow" | "rect" | "ellipse" | "pixel"; a: Pt; b: Pt; color: string; w: number }
  | { id: number; t: "text"; p: Pt; text: string; color: string; size: number };
type Shape = Extract<Obj, { a: Pt }>;

export const norm = (a: Pt, b: Pt): Rect => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) });
const font = (size: number) => `600 ${size}px -apple-system, "SF Pro Text", system-ui, sans-serif`;

/** Maps an object through a matrix; widths scale with it (k = scale factor). */
export function mapObj(o: Obj, m: DOMMatrix, k: number): Obj {
  const f = (p: Pt) => transformPt(m, p);
  if ("pts" in o) return { ...o, pts: o.pts.map(f), w: o.w * k };
  if (o.t === "text") return { ...o, p: f(o.p), size: o.size * k };
  return { ...o, a: f(o.a), b: f(o.b), w: o.w * k };
}

export const matScale = (m: DOMMatrix) => Math.sqrt(Math.abs(m.a * m.d - m.b * m.c));

export function drawObj(ctx: CanvasRenderingContext2D, o: Obj, pixelSource: CanvasImageSource, outW: number, outH: number) {
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  if ("pts" in o) {
    ctx.strokeStyle = o.color;
    ctx.lineWidth = o.t === "marker" ? o.w * 3.2 : o.w;
    if (o.t === "marker") {
      ctx.globalAlpha = 0.4;
      ctx.lineCap = "butt";
    }
    ctx.beginPath();
    o.pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    if (o.pts.length === 1) ctx.lineTo(o.pts[0].x + 0.1, o.pts[0].y);
    ctx.stroke();
  } else if (o.t === "arrow") {
    ctx.strokeStyle = o.color;
    ctx.lineWidth = o.w;
    const ang = Math.atan2(o.b.y - o.a.y, o.b.x - o.a.x);
    const len = o.w * 4 + 8;
    ctx.beginPath();
    ctx.moveTo(o.a.x, o.a.y);
    ctx.lineTo(o.b.x, o.b.y);
    ctx.moveTo(o.b.x - len * Math.cos(ang - 0.5), o.b.y - len * Math.sin(ang - 0.5));
    ctx.lineTo(o.b.x, o.b.y);
    ctx.lineTo(o.b.x - len * Math.cos(ang + 0.5), o.b.y - len * Math.sin(ang + 0.5));
    ctx.stroke();
  } else if (o.t === "rect" || o.t === "ellipse") {
    const r = norm(o.a, o.b);
    ctx.strokeStyle = o.color;
    ctx.lineWidth = o.w;
    ctx.beginPath();
    if (o.t === "rect") ctx.roundRect(r.x, r.y, r.w, r.h, Math.max(0, Math.min(o.w * 1.5, r.w / 2, r.h / 2)));
    else ctx.ellipse(r.x + r.w / 2, r.y + r.h / 2, r.w / 2, r.h / 2, 0, 0, Math.PI * 2);
    ctx.stroke();
  } else if (o.t === "pixel") {
    const r = norm(o.a, o.b);
    const x = Math.max(0, r.x);
    const y = Math.max(0, r.y);
    const w = Math.min(outW, r.x + r.w) - x;
    const h = Math.min(outH, r.y + r.h) - y;
    if (w >= 2 && h >= 2) {
      const blk = Math.max(4, Math.max(outW, outH) / 70);
      const small = canvasOf(Math.max(1, w / blk), Math.max(1, h / blk));
      small.getContext("2d")!.drawImage(pixelSource, x, y, w, h, 0, 0, small.width, small.height);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(small, 0, 0, small.width, small.height, x, y, w, h);
    }
  } else if (o.t === "text") {
    ctx.font = font(o.size);
    ctx.textBaseline = "top";
    ctx.fillStyle = o.color;
    ctx.shadowColor = o.color === "#111111" ? "rgba(255,255,255,.7)" : "rgba(0,0,0,.55)";
    ctx.shadowBlur = o.size / 6;
    o.text.split("\n").forEach((line, i) => ctx.fillText(line, o.p.x, o.p.y + i * o.size * 1.2));
  }
  ctx.restore();
}

export function objBounds(o: Obj, ctx: CanvasRenderingContext2D): Rect {
  if ("pts" in o) {
    const xs = o.pts.map((p) => p.x);
    const ys = o.pts.map((p) => p.y);
    const pad = o.t === "marker" ? o.w * 1.6 : o.w / 2;
    return { x: Math.min(...xs) - pad, y: Math.min(...ys) - pad, w: Math.max(...xs) - Math.min(...xs) + pad * 2, h: Math.max(...ys) - Math.min(...ys) + pad * 2 };
  }
  if (o.t === "text") {
    ctx.save();
    ctx.font = font(o.size);
    const lines = o.text.split("\n");
    const w = Math.max(...lines.map((l) => ctx.measureText(l).width));
    ctx.restore();
    return { x: o.p.x, y: o.p.y, w, h: lines.length * o.size * 1.2 };
  }
  const r = norm(o.a, o.b);
  const pad = o.w / 2;
  return { x: r.x - pad, y: r.y - pad, w: r.w + pad * 2, h: r.h + pad * 2 };
}

function distSeg(p: Pt, a: Pt, b: Pt) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l)) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

export function hitObj(o: Obj, p: Pt, tol: number, ctx: CanvasRenderingContext2D) {
  if ("pts" in o) {
    const w = (o.t === "marker" ? o.w * 1.6 : o.w / 2) + tol;
    for (let i = 0; i < o.pts.length; i++) if (distSeg(p, o.pts[i], o.pts[Math.min(i + 1, o.pts.length - 1)]) < w) return true;
    return false;
  }
  if (o.t === "arrow") return distSeg(p, o.a, o.b) < o.w / 2 + tol;
  const r = objBounds(o, ctx);
  return p.x > r.x - tol && p.x < r.x + r.w + tol && p.y > r.y - tol && p.y < r.y + r.h + tol;
}

/** Moves a source-space object by a screen-space delta. */
export function moveObj(o: Obj, d: Pt, m: DOMMatrix, inv: DOMMatrix): Obj {
  const f = (p: Pt) => {
    const s = transformPt(m, p);
    return transformPt(inv, { x: s.x + d.x, y: s.y + d.y });
  };
  if ("pts" in o) return { ...o, pts: o.pts.map(f) };
  if (o.t === "text") return { ...o, p: f(o.p) };
  const sh = o as Shape;
  return { ...sh, a: f(sh.a), b: f(sh.b) };
}

// ---- Edit state, rendering, export ----------------------------------------------------------

export interface EditState {
  /** Changed pixels underneath everything else (erased, sharpened, new background). */
  src: SourceEdit;
  geo: Geo;
  look: Look;
  objs: Obj[];
}

export const EMPTY_EDIT: EditState = { src: { enhanced: null, patches: [], bg: null }, geo: NO_GEO, look: NO_LOOK, objs: [] };

export function isUnchanged(s: EditState) {
  return !hasSourceEdit(s.src) && !s.objs.length && isNeutral(s.look) && !s.geo.rot && !s.geo.flip && !s.geo.angle && !s.geo.crop;
}

export function canvasOf(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

/**
 * Draws the source through the geometry into `target` (resized to fit). `size` is the full source size the
 * geometry refers to when `src` is a smaller version of it.
 */
export function drawGeometry(
  target: HTMLCanvasElement,
  src: CanvasImageSource & { width: number; height: number },
  geo: Geo,
  withCrop: boolean,
  scale: number,
  size: { w: number; h: number } = { w: src.width, h: src.height },
) {
  const o = outSize(size.w, size.h, geo, withCrop);
  const w = Math.max(1, Math.round(o.w * scale));
  const h = Math.max(1, Math.round(o.h * scale));
  if (target.width !== w) target.width = w;
  if (target.height !== h) target.height = h;
  const ctx = target.getContext("2d")!;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, w, h);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.setTransform(geoMatrix(size.w, size.h, geo, withCrop, scale));
  ctx.drawImage(src, 0, 0, size.w, size.h);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  return target;
}

/** The finished picture at full resolution. */
export function renderFinal(original: HTMLCanvasElement, s: EditState, adjuster: Adjuster, composer: SourceComposer) {
  const src = composer.render(original, s.src);
  const geoC = drawGeometry(canvasOf(1, 1), src, s.geo, true, 1);
  const adjusted = isNeutral(s.look) ? geoC : adjuster.render(geoC, s.look, "final");
  const out = canvasOf(geoC.width, geoC.height);
  const ctx = out.getContext("2d")!;
  ctx.drawImage(adjusted, 0, 0);
  const m = geoMatrix(src.width, src.height, s.geo, true, 1);
  const k = matScale(m);
  // Pixelation samples the adjusted picture without other mark-up on it.
  const pixelSource = s.objs.some((o) => o.t === "pixel") ? cloneCanvas(out) : out;
  for (const o of s.objs) drawObj(ctx, mapObj(o, m, k), pixelSource, out.width, out.height);
  return out;
}

function cloneCanvas(c: HTMLCanvasElement) {
  const n = canvasOf(c.width, c.height);
  n.getContext("2d")!.drawImage(c, 0, 0);
  return n;
}

/**
 * Largest picture we edit and save, in pixels. iOS refuses canvases above ~16.7 MP, phones get a
 * little headroom, computers keep the full resolution of today's cameras. The GPU size no longer
 * limits it: big pictures are adjusted in tiles.
 */
export function pixelBudget() {
  const ua = navigator.userAgent;
  if (/iP(hone|ad|od)/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 16_000_000;
  if (/Android|Mobile/.test(ua)) return 24_000_000;
  return 50_000_000;
}

export function workingScale(w: number, h: number) {
  return Math.min(1, 16384 / Math.max(w, h), Math.sqrt(pixelBudget() / (w * h)));
}

export function canvasToBlob(c: HTMLCanvasElement, type: string, quality = 0.92): Promise<Blob> {
  return new Promise((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error("encode"))), type, quality));
}

// ---- EXIF: keep camera data, date and place when saving a JPEG again --------------------------

/**
 * Copies the EXIF block of the original JPEG into the edited one. Orientation is set to "normal"
 * (the pixels are already upright), the pixel size is updated and the embedded thumbnail dropped.
 */
export function transplantExif(original: ArrayBuffer, edited: ArrayBuffer, width: number, height: number): Uint8Array | null {
  const src = new Uint8Array(original);
  const dst = new Uint8Array(edited);
  if (src[0] !== 0xff || src[1] !== 0xd8 || dst[0] !== 0xff || dst[1] !== 0xd8) return null;
  // Find APP1 "Exif".
  let i = 2;
  let exif: Uint8Array | null = null;
  while (i + 4 < src.length && src[i] === 0xff) {
    const marker = src[i + 1];
    const len = (src[i + 2] << 8) | src[i + 3];
    if (marker === 0xda || marker === 0xd9) break;
    if (marker === 0xe1 && src[i + 4] === 0x45 && src[i + 5] === 0x78 && src[i + 6] === 0x69 && src[i + 7] === 0x66) {
      exif = src.slice(i, i + 2 + len);
      break;
    }
    i += 2 + len;
  }
  if (!exif) return null;
  try {
    patchTiff(exif, 10, width, height);
  } catch {
    return null;
  }
  // Skip the encoder's own APP0/APP1 at the start of the edited file.
  let j = 2;
  while (j + 4 < dst.length && dst[j] === 0xff && (dst[j + 1] === 0xe0 || dst[j + 1] === 0xe1)) j += 2 + ((dst[j + 2] << 8) | dst[j + 3]);
  const out = new Uint8Array(2 + exif.length + dst.length - j);
  out.set([0xff, 0xd8], 0);
  out.set(exif, 2);
  out.set(dst.subarray(j), 2 + exif.length);
  return out;
}

function patchTiff(b: Uint8Array, base: number, width: number, height: number) {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const le = view.getUint16(base) === 0x4949;
  const u16 = (o: number) => view.getUint16(base + o, le);
  const u32 = (o: number) => view.getUint32(base + o, le);
  const setVal = (entry: number, v: number) => {
    const type = u16(entry + 2);
    if (type === 3) view.setUint16(base + entry + 8, v, le);
    else if (type === 4) view.setUint32(base + entry + 8, v, le);
  };
  const walk = (ifd: number, onEntry: (tag: number, entry: number) => void) => {
    const n = u16(ifd);
    for (let k = 0; k < n; k++) {
      const e = ifd + 2 + k * 12;
      onEntry(u16(e), e);
    }
    return ifd + 2 + n * 12;
  };
  const ifd0 = u32(4);
  let exifIfd = 0;
  const next = walk(ifd0, (tag, e) => {
    if (tag === 0x0112) setVal(e, 1);
    else if (tag === 0x0100) setVal(e, width);
    else if (tag === 0x0101) setVal(e, height);
    else if (tag === 0x8769) exifIfd = u32(e + 8);
  });
  // No IFD1 (thumbnail of the unedited picture).
  view.setUint32(base + next, 0, le);
  if (exifIfd)
    walk(exifIfd, (tag, e) => {
      if (tag === 0xa002) setVal(e, width);
      else if (tag === 0xa003) setVal(e, height);
    });
}
