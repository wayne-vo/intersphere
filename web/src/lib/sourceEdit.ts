/**
 * Edits to the pixels of the source picture that happen before geometry and look: a sharpened or enlarged
 * version, erased spots and a blurred or replaced background. Like everything in the editor they are kept as a
 * small state (canvases by reference) and put together on demand, so undo/redo stays cheap.
 */
import { canvasOf } from "./imageEdit";

/** A repaired spot, stretched to its place in source pixels; the canvas may be smaller than that. */
export interface Patch {
  x: number;
  y: number;
  w: number;
  h: number;
  canvas: HTMLCanvasElement;
}

/** The picture after sharpening/enlarging, mixed with the version before it. */
export interface Enhanced {
  canvas: HTMLCanvasElement;
  plain: HTMLCanvasElement;
  /** What `plain` was made of, to get back to it. */
  before: Pick<SourceEdit, "enhanced" | "patches">;
  /** How many times larger than `plain`. */
  factor: number;
  /** 0…100 */
  amount: number;
}

export interface Background {
  mode: "blur" | "color" | "image";
  /** Blur strength 0…100. */
  amount: number;
  color: string;
  image: HTMLCanvasElement | null;
  /** The subject as alpha channel, any size, stretched over the picture. */
  mask: HTMLCanvasElement;
}

export interface SourceEdit {
  enhanced: Enhanced | null;
  patches: Patch[];
  bg: Background | null;
}

export const hasSourceEdit = (s: SourceEdit) => !!s.enhanced || s.patches.length > 0 || !!s.bg;

/** Size of the picture all further coordinates (crop, mark-up, patches) refer to. */
export function sourceSize(original: HTMLCanvasElement, s: SourceEdit) {
  const c = s.enhanced?.canvas ?? original;
  return { w: c.width, h: c.height };
}

/** Smallest half-step size that is still at least as fine as `scale`. */
function levelFor(scale: number) {
  let l = 1;
  while (l / 2 >= scale) l /= 2;
  return l;
}

const BLUR_MAX_RADIUS = 0.035;

/** Keeps the last results, because dragging a slider changes only one layer. */
export class SourceComposer {
  private blur: MaskedBlur | null = null;
  private cache = new Map<string, { deps: unknown[]; canvas: HTMLCanvasElement }>();

  private memo(slot: string, deps: unknown[], make: () => HTMLCanvasElement) {
    const hit = this.cache.get(slot);
    if (hit && hit.deps.length === deps.length && hit.deps.every((d, i) => d === deps[i])) return hit.canvas;
    const canvas = make();
    this.cache.set(slot, { deps, canvas });
    return canvas;
  }

  /** The picture without its new background: what the subject is looked for in and what gets repaired. */
  base(original: HTMLCanvasElement, s: SourceEdit, scale = 1): HTMLCanvasElement {
    const { enhanced: e, patches } = s;
    if (!e && !patches.length) return original;
    const size = sourceSize(original, s);
    const l = levelFor(scale);
    return this.memo(l === 1 ? "base" : "base-preview", [original, e?.canvas, e?.amount, patches, l], () => {
      const c = canvasOf(size.w * l, size.h * l);
      const ctx = c.getContext("2d")!;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(e?.plain ?? original, 0, 0, c.width, c.height);
      if (e) {
        ctx.globalAlpha = e.amount / 100;
        ctx.drawImage(e.canvas, 0, 0, c.width, c.height);
        ctx.globalAlpha = 1;
      }
      for (const p of patches) ctx.drawImage(p.canvas, p.x * l, p.y * l, p.w * l, p.h * l);
      return c;
    });
  }

  /** Everything put together, at least as fine as `scale` (1 = full size). */
  render(original: HTMLCanvasElement, s: SourceEdit, scale = 1): HTMLCanvasElement {
    const { bg } = s;
    const l = levelFor(scale);
    const base = this.base(original, s, l);
    if (!bg || (bg.mode === "blur" && !bg.amount) || (bg.mode === "image" && !bg.image)) return base;
    const size = sourceSize(original, s);
    return this.memo(l === 1 ? "all" : "all-preview", [base, bg, l], () => {
      const c = canvasOf(size.w * l, size.h * l);
      const ctx = c.getContext("2d")!;
      ctx.imageSmoothingQuality = "high";
      const W = c.width;
      const H = c.height;
      const long = Math.max(size.w, size.h);
      const cut = (pic: HTMLCanvasElement, mask: HTMLCanvasElement) => {
        const f = canvasOf(W, H);
        const x = f.getContext("2d")!;
        x.imageSmoothingQuality = "high";
        x.drawImage(pic, 0, 0, W, H);
        x.globalCompositeOperation = "destination-in";
        x.drawImage(mask, 0, 0, W, H);
        ctx.drawImage(f, 0, 0);
        f.width = f.height = 1;
      };
      if (bg.mode === "blur") {
        const r = BLUR_MAX_RADIUS * (bg.amount / 100) ** 1.5;
        const src = this.base(original, s, Math.min(1, 1600 / long));
        ctx.drawImage(this.blurred("blur", src, bg.mask, r, false), 0, 0, W, H);
        cut(base, bg.mask);
        return c;
      }
      if (bg.mode === "color") {
        ctx.fillStyle = bg.color;
        ctx.fillRect(0, 0, W, H);
      } else {
        const i = bg.image!;
        const k = Math.max(W / i.width, H / i.height);
        ctx.drawImage(i, (W - i.width * k) / 2, (H - i.height * k) / 2, i.width * k, i.height * k);
      }
      // Soft edges (hair) still carry the old background: there the colour comes from the subject next to them,
      // the picture itself is used only where the subject covers it completely.
      const src = this.base(original, s, Math.min(1, 1600 / long));
      cut(this.blurred("edge", src, bg.mask, 0.008, true), bg.mask);
      cut(base, this.memo("core", [bg.mask], () => coreMask(bg.mask)));
      return c;
    });
  }

  private blurred(slot: string, src: HTMLCanvasElement, mask: HTMLCanvasElement, radius: number, subject: boolean) {
    return this.memo(slot, [src, mask, radius], () => {
      this.blur ??= new MaskedBlur();
      return this.blur.run(src, mask, radius, subject);
    });
  }

  /** Full-size pictures are only needed for a moment; on a phone they would fill the memory. */
  dropFull() {
    this.cache.delete("base");
    this.cache.delete("all");
  }

  free() {
    this.cache.clear();
    this.blur?.free();
    this.blur = null;
  }
}

/** Only what belongs to the subject almost completely. */
function coreMask(mask: HTMLCanvasElement) {
  const c = canvasOf(mask.width, mask.height);
  const ctx = c.getContext("2d")!;
  ctx.drawImage(mask, 0, 0);
  const img = ctx.getImageData(0, 0, c.width, c.height);
  for (let i = 3; i < img.data.length; i += 4) {
    const t = Math.max(0, Math.min(1, (img.data[i] / 255 - 0.8) / 0.2));
    img.data[i] = 255 * t * t * (3 - 2 * t);
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

const VERT = `
attribute vec2 p;
varying vec2 v;
void main() { v = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }`;

/*
 * Lens-like blur (a disc, in linear light) that only collects pixels of one side of the mask. Without that, the
 * subject would smear into a glowing outline around itself.
 */
const FRAG = `
precision highp float;
varying vec2 v;
uniform sampler2D img, mask;
uniform vec2 r;
uniform float subject;
void main() {
  vec3 sum = vec3(0.0);
  float ws = 0.0;
  for (int i = 0; i < 128; i++) {
    float f = float(i);
    float a = f * 2.399963;
    vec2 q = v + r * sqrt((f + 0.5) / 128.0) * vec2(cos(a), sin(a));
    vec3 c = pow(texture2D(img, q).rgb, vec3(2.2));
    float m = texture2D(mask, q).a;
    float w = subject > 0.5 ? m : 1.0 - m;
    w = w * w + 0.0001;
    // Bright spots stay visible as discs of light, as with a real lens.
    if (subject < 0.5) w *= 1.0 + 3.0 * pow(max(c.r, max(c.g, c.b)), 6.0);
    sum += c * w;
    ws += w;
  }
  gl_FragColor = vec4(pow(sum / ws, vec3(1.0 / 2.2)), 1.0);
}`;

/** Radius in output pixels the 128 samples still cover without a visible pattern. */
const MAX_RADIUS_PX = 22;

class MaskedBlur {
  private canvas = document.createElement("canvas");
  private gl = this.canvas.getContext("webgl", { preserveDrawingBuffer: true, premultipliedAlpha: false, antialias: false });
  private prog: WebGLProgram | null = null;
  private tex: WebGLTexture[] = [];

  constructor() {
    const gl = this.gl;
    if (!gl) return;
    const prog = gl.createProgram()!;
    for (const [type, src] of [
      [gl.VERTEX_SHADER, VERT],
      [gl.FRAGMENT_SHADER, FRAG],
    ] as const) {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.warn("sourceEdit shader:", gl.getShaderInfoLog(s));
      gl.attachShader(prog, s);
    }
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return;
    gl.useProgram(prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const p = gl.getAttribLocation(prog, "p");
    gl.enableVertexAttribArray(p);
    gl.vertexAttribPointer(p, 2, gl.FLOAT, false, 0, 0);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    for (let i = 0; i < 2; i++) {
      gl.activeTexture(gl.TEXTURE0 + i);
      this.tex[i] = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, this.tex[i]);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    }
    gl.uniform1i(gl.getUniformLocation(prog, "img"), 0);
    gl.uniform1i(gl.getUniformLocation(prog, "mask"), 1);
    this.prog = prog;
  }

  /** `radius` relative to the long side. The result may be smaller than the picture: it is blurred anyway. */
  run(src: HTMLCanvasElement, mask: HTMLCanvasElement, radius: number, subject: boolean): HTMLCanvasElement {
    const gl = this.gl;
    if (!gl || !this.prog) return src;
    const long = Math.min(1600, Math.max(src.width, src.height), MAX_RADIUS_PX / radius);
    const k = long / Math.max(src.width, src.height);
    const pic = shrink(src, src.width * k, src.height * k);
    const m = shrink(mask, pic.width, pic.height);
    const w = (this.canvas.width = pic.width);
    const h = (this.canvas.height = pic.height);
    gl.viewport(0, 0, w, h);
    [pic, m].forEach((c, i) => {
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, this.tex[i]);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c);
    });
    gl.uniform2f(gl.getUniformLocation(this.prog, "r"), (radius * long) / w, (radius * long) / h);
    gl.uniform1f(gl.getUniformLocation(this.prog, "subject"), subject ? 1 : 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    const out = canvasOf(w, h);
    out.getContext("2d")!.drawImage(this.canvas, 0, 0);
    return out;
  }

  free() {
    this.gl?.getExtension("WEBGL_lose_context")?.loseContext();
  }
}

export function halved(c: HTMLCanvasElement) {
  const n = canvasOf(c.width / 2, c.height / 2);
  n.getContext("2d")!.drawImage(c, 0, 0, n.width, n.height);
  return n;
}

/** Halves step by step: one big step would skip pixels in some browsers. */
export function shrink(src: HTMLCanvasElement, w: number, h: number): HTMLCanvasElement {
  let cur = src;
  while (cur.width / 2 > w && cur.height / 2 > h) cur = halved(cur);
  const out = canvasOf(w, h);
  const ctx = out.getContext("2d")!;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(cur, 0, 0, out.width, out.height);
  return out;
}
