import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  ArrowUpRight,
  Blend,
  Circle,
  CircleDot,
  CloudSun,
  Contrast,
  Crop,
  Droplet,
  Eraser,
  Eye,
  FlipHorizontal2,
  Focus,
  Grid3x3,
  Highlighter,
  Image as ImageIcon,
  Lightbulb,
  Moon,
  MousePointer2,
  Palette,
  Pen,
  Pipette,
  Redo2,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Square,
  SquarePen,
  Sun,
  Thermometer,
  Trash2,
  Triangle,
  Type,
  Undo2,
  UserRound,
  WandSparkles,
} from "lucide-react";
import { useT, type MessageKey } from "@/lib/i18n";
import { download, needsShareSheet, shareFiles } from "@/lib/download";
import { Spinner, cn } from "@/components/ui";
import { useIsDesktop } from "@/components/files/FileCollection";
import { Cancelled, enhance } from "@/lib/ai/enhance";
import { erase, isLoop, type Stroke } from "@/lib/ai/erase";
import { releaseModel } from "@/lib/ai/runtime";
import { subjectAlpha } from "@/lib/ai/subject";
import { SourceComposer, hasSourceEdit, sourceSize, type Background } from "@/lib/sourceEdit";
import { editedName, editedType, editorOpened, type SaveOption } from "@/lib/editSave";
import {
  ADJUST_GROUPS,
  ADJUST_KEYS,
  Adjuster,
  EMPTY_EDIT,
  FILTER_IDS,
  NO_ADJUST,
  adjustMin,
  autoAdjust,
  canvasOf,
  canvasToBlob,
  drawGeometry,
  drawObj,
  flipH,
  frameSize,
  geoMatrix,
  hitObj,
  isNeutral,
  isUnchanged,
  mapObj,
  matScale,
  moveObj,
  objBounds,
  outSize,
  pixelBudget,
  renderFinal,
  rotateLeft,
  scaleAdjust,
  transformPt,
  transplantExif,
  visualAngle,
  withVisualAngle,
  workingScale,
  type Adjust,
  type AdjustKey,
  type EditState,
  type FilterId,
  type Obj,
  type Pt,
  type Rect,
} from "@/lib/imageEdit";

type Mode = "adjust" | "filters" | "crop" | "markup" | "ai";
type AiTool = "erase" | "bg" | "enhance";
type Tool = "pen" | "marker" | "arrow" | "rect" | "ellipse" | "text" | "pixel" | "select";

const COLORS = ["#ffffff", "#111111", "#ff3b30", "#ff9500", "#ffcc00", "#34c759", "#007aff", "#af52de"];
const BACKDROPS = ["#ffffff", "#e9e6e1", "#8e8e93", "#111111", "#bfe3f5", "#cfe8cf", "#f7d9d0", "#ffd60a", "#34c759", "#007aff"];
const TOOLS: { id: Tool; icon: ReactNode }[] = [
  { id: "pen", icon: <Pen /> },
  { id: "marker", icon: <Highlighter /> },
  { id: "arrow", icon: <ArrowUpRight /> },
  { id: "rect", icon: <Square /> },
  { id: "ellipse", icon: <Circle /> },
  { id: "text", icon: <Type /> },
  { id: "pixel", icon: <Grid3x3 /> },
  { id: "select", icon: <MousePointer2 /> },
];
const ADJUST_ICONS: Record<AdjustKey, ReactNode> = {
  exposure: <Sun />,
  brilliance: <Sparkles />,
  highlights: <CloudSun />,
  shadows: <Moon />,
  brightness: <Lightbulb />,
  contrast: <Contrast />,
  blackpoint: <CircleDot />,
  saturation: <Droplet />,
  vibrance: <Palette />,
  warmth: <Thermometer />,
  tint: <Pipette />,
  sharpness: <Triangle />,
  definition: <Focus />,
  vignette: <Circle />,
};
const RATIOS: { id: string; r: number | "orig" | null }[] = [
  { id: "free", r: null },
  { id: "orig", r: "orig" },
  { id: "1:1", r: 1 },
  { id: "4:3", r: 4 / 3 },
  { id: "3:4", r: 3 / 4 },
  { id: "16:9", r: 16 / 9 },
  { id: "9:16", r: 9 / 16 },
];
let nextId = 1;


interface Loaded {
  src: HTMLCanvasElement;
  bytes: ArrayBuffer | null;
  mime: string;
  natural: { w: number; h: number };
}

async function loadPicture(urls: string[], mime: string): Promise<Loaded> {
  let lastErr: unknown = null;
  for (const url of urls) {
    try {
      const res = await fetch(url, { credentials: "same-origin" });
      if (!res.ok) throw new Error(String(res.status));
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      try {
        const img = new Image();
        img.decoding = "async";
        img.src = objUrl;
        await img.decode();
        const w = img.naturalWidth;
        const h = img.naturalHeight;
        if (!w || !h) throw new Error("empty");
        const s = workingScale(w, h);
        const c = canvasOf(w * s, h * s);
        const ctx = c.getContext("2d")!;
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(img, 0, 0, c.width, c.height);
        const type = blob.type || mime;
        // Only the real original carries the camera data worth keeping.
        const bytes = url === urls[0] && /jpe?g/.test(type) ? await blob.arrayBuffer() : null;
        return { src: c, bytes, mime: url === urls[0] ? mime : type, natural: { w, h } };
      } finally {
        URL.revokeObjectURL(objUrl);
      }
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr ?? new Error("load");
}

export default function ImageEditor({
  urls,
  name,
  mime,
  options,
  onSave,
  onClose,
}: {
  /** The original first, then fallbacks (e.g. a server-side JPEG for HEIC). */
  urls: string[];
  name: string;
  mime: string;
  options: SaveOption[];
  /** Must throw on failure; the editor closes when it resolves. */
  onSave: (key: string, file: File) => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useT();
  const desktop = useIsDesktop();
  const adjuster = useMemo(() => new Adjuster(), []);
  const composer = useMemo(() => new SourceComposer(), []);
  const [pic, setPic] = useState<Loaded | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [st, setSt] = useState<EditState>(EMPTY_EDIT);
  const [past, setPast] = useState<EditState[]>([]);
  const [future, setFuture] = useState<EditState[]>([]);
  const [mode, setMode] = useState<Mode>("adjust");
  const [tool, setTool] = useState<Tool>("pen");
  const [color, setColor] = useState("#ff3b30");
  const [size, setSize] = useState(4);
  const [draft, setDraft] = useState<Obj | null>(null);
  const [sel, setSel] = useState<number | null>(null);
  const [drag, setDrag] = useState<Pt | null>(null);
  const [ratio, setRatio] = useState<string>("free");
  const [textIn, setTextIn] = useState<{ disp: Pt; screen: Pt; value: string; editId?: number } | null>(null);
  const [aiTool, setAiTool] = useState<AiTool>("erase");
  const [brush, setBrush] = useState(6);
  /** Size preview: in the middle while the slider moves, otherwise a ring under the mouse. */
  const [sizing, setSizing] = useState(false);
  const sizingTimer = useRef(0);
  const ring = useRef<HTMLDivElement>(null);
  const [stroke, setStroke] = useState<Stroke | null>(null);
  /** Running AI work: `load` while the model is fetched, then `done` (both 0…1, null = unknown). */
  const [busy, setBusy] = useState<{ text: MessageKey; load: number | null; done: number | null; cancel?: () => void } | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [compare, setCompare] = useState(false);
  const [focusKey, setFocusKey] = useState<AdjustKey>("exposure");
  const [autoPicked, setAutoPicked] = useState(false);
  const [saving, setSaving] = useState<string | null>(null);
  const [saveMenu, setSaveMenu] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  const stage = useRef<HTMLDivElement>(null);
  const view = useRef<HTMLCanvasElement>(null);
  const geoC = useRef<HTMLCanvasElement>(canvasOf(1, 1));
  const geoKey = useRef<unknown[]>([]);
  const originalC = useRef<HTMLCanvasElement | null>(null);
  const alive = useRef(true);
  const imageInput = useRef<HTMLInputElement>(null);
  const geoVersion = useRef(0);
  const ptr = useRef<{ start: Pt; id?: number } | null>(null);

  // History: `base` is the last committed state; live changes (sliders, dragging) only touch `st`.
  const stRef = useRef(st);
  stRef.current = st;
  const base = useRef<EditState>(EMPTY_EDIT);
  const live = (next: EditState) => {
    stRef.current = next;
    setSt(next);
  };
  const commit = (next: EditState = stRef.current) => {
    live(next);
    if (next === base.current) return;
    const prev = base.current;
    base.current = next;
    setPast((p) => [...p.slice(-49), prev]);
    setFuture([]);
  };
  const undo = () => {
    if (!past.length) return;
    const prev = past[past.length - 1];
    setFuture((f) => [base.current, ...f]);
    setPast((p) => p.slice(0, -1));
    base.current = prev;
    live(prev);
    setSel(null);
  };
  const redo = () => {
    if (!future.length) return;
    const next = future[0];
    setPast((p) => [...p, base.current]);
    setFuture((f) => f.slice(1));
    base.current = next;
    live(next);
    setSel(null);
  };

  useEffect(() => {
    let alive = true;
    loadPicture(urls, mime)
      .then((p) => alive && setPic(p))
      .catch(() => alive && setLoadError(true));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    editorOpened(1);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      editorOpened(-1);
      document.body.style.overflow = prev;
    };
  }, []);

  // Free the models (up to several hundred MB while running) and pictures when the editor closes.
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      composer.free();
      void releaseModel("lama");
      void releaseModel("realesrgan");
    };
  }, [composer]);

  // Free the GPU context when the editor closes.
  useEffect(() => () => void adjuster.gl?.getExtension("WEBGL_lose_context")?.loseContext(), [adjuster]);

  useLayoutEffect(() => {
    const el = stage.current;
    if (!el) return;
    const fit = () => setBox({ w: el.clientWidth, h: el.clientHeight });
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [pic]);

  // ---- Layout of the picture on screen ----
  const { w: srcW, h: srcH } = pic ? sourceSize(pic.src, st.src) : { w: 1, h: 1 };
  /** The picture with its source edits, at least as fine as `scale`; draw it with `srcSize`. */
  const composed = (scale: number) => composer.render(pic!.src, stRef.current.src, scale);
  const srcSize = { w: srcW, h: srcH };
  const cropping = mode === "crop";
  const withCrop = !cropping;
  const out = outSize(srcW, srcH, st.geo, withCrop);
  const pad = cropping ? 36 : 12;
  const cssScale = Math.max(0.01, Math.min((box.w - pad * 2) / out.w, (box.h - pad * 2) / out.h));
  const dpr = typeof window !== "undefined" ? Math.min(window.devicePixelRatio || 1, 3) : 1;
  const pv = Math.min(1, cssScale * dpr);
  const M = useMemo(() => geoMatrix(srcW, srcH, st.geo, withCrop, pv), [srcW, srcH, st.geo, withCrop, pv]);
  const Minv = useMemo(() => M.inverse(), [M]);
  const k = matScale(M);
  const dispW = Math.max(1, Math.round(out.w * pv));
  const dispH = Math.max(1, Math.round(out.h * pv));
  const unit = Math.max(dispW, dispH) / 500;
  const strokeW = size * unit * 1.3;
  const fontSize = size * unit * 5 + unit * 8;
  const eraserW = brush * unit * 6;
  const painting = mode === "ai" && aiTool === "erase" ? "erase" : mode === "markup" && tool !== "pixel" && tool !== "select" ? tool : null;
  /** The current brush as it will appear on screen, in CSS pixels. */
  const brushCss = ((painting === "erase" ? eraserW : painting === "marker" ? strokeW * 3.2 : painting === "text" ? fontSize : strokeW) * cssScale) / pv;
  const showSizing = () => {
    setSizing(true);
    window.clearTimeout(sizingTimer.current);
    sizingTimer.current = window.setTimeout(() => setSizing(false), 900);
  };
  useEffect(() => () => window.clearTimeout(sizingTimer.current), []);
  const moveRing = (e: React.PointerEvent | null) => {
    const el = ring.current;
    if (!el) return;
    const r = stage.current!.getBoundingClientRect();
    // Touch has no pointer that hovers; there the finger would cover the ring anyway.
    el.style.opacity = e && e.pointerType !== "touch" ? "1" : "0";
    if (e) el.style.translate = `${e.clientX - r.left}px ${e.clientY - r.top}px`;
  };

  // ---- Drawing ----
  useEffect(() => {
    const c = view.current;
    if (!c || !pic || !box.w) return;
    const key = [st.src, st.geo, withCrop, pv, pic];
    if (key.some((v, i) => v !== geoKey.current[i])) {
      drawGeometry(geoC.current, composer.render(pic.src, st.src, pv), st.geo, withCrop, pv, srcSize);
      geoKey.current = key;
      geoVersion.current++;
      originalC.current = null;
    }
    if (compare && hasSourceEdit(st.src)) originalC.current ??= drawGeometry(canvasOf(1, 1), pic.src, st.geo, withCrop, pv, srcSize);
    const g = (compare && originalC.current) || geoC.current;
    const adjusted = compare || isNeutral(st.look) ? g : adjuster.render(g, st.look, String(geoVersion.current), { scale: pv });
    if (c.width !== g.width) c.width = g.width;
    if (c.height !== g.height) c.height = g.height;
    const ctx = c.getContext("2d")!;
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.drawImage(adjusted, 0, 0);
    if (compare) return;
    const objs = st.objs.map((o) => (drag && o.id === sel ? moveObj(o, drag, M, Minv) : o));
    for (const o of objs) if (o.id !== textIn?.editId) drawObj(ctx, mapObj(o, M, k), adjusted, c.width, c.height);
    if (draft) drawObj(ctx, mapObj(draft, M, k), adjusted, c.width, c.height);
    if (stroke) {
      const own = canvasOf(c.width, c.height);
      const x = own.getContext("2d")!;
      x.setTransform(M);
      x.lineCap = x.lineJoin = "round";
      x.lineWidth = stroke.w;
      x.strokeStyle = x.fillStyle = "#ff2d78";
      x.beginPath();
      stroke.pts.forEach((p, i) => (i ? x.lineTo(p.x, p.y) : x.moveTo(p.x, p.y)));
      if (stroke.pts.length === 1) x.lineTo(stroke.pts[0].x + 0.1, stroke.pts[0].y);
      x.stroke();
      if (isLoop(stroke)) x.fill();
      ctx.globalAlpha = 0.55;
      ctx.drawImage(own, 0, 0);
      ctx.globalAlpha = 1;
    }
    const s = objs.find((o) => o.id === sel);
    if (s && mode === "markup" && tool === "select") {
      const r = objBounds(mapObj(s, M, k), ctx);
      const p = unit * 4;
      ctx.save();
      ctx.setLineDash([unit * 5, unit * 4]);
      ctx.lineWidth = Math.max(1, unit * 1.2);
      ctx.strokeStyle = "#fff";
      ctx.shadowColor = "rgba(0,0,0,.6)";
      ctx.shadowBlur = unit * 2;
      ctx.strokeRect(r.x - p, r.y - p, r.w + p * 2, r.h + p * 2);
      ctx.restore();
    }
  });

  // ---- Pointer helpers ----
  const toDisp = (e: { clientX: number; clientY: number }): Pt => {
    const r = view.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * dispW, y: ((e.clientY - r.top) / r.height) * dispH };
  };
  const toSrc = (p: Pt) => transformPt(Minv, p);
  const dispObjs = () => {
    const ctx = view.current!.getContext("2d")!;
    return { ctx, list: st.objs.map((o) => ({ o, d: mapObj(o, M, k) })) };
  };

  const textRef = useRef(textIn);
  textRef.current = textIn;
  const openText = (disp: Pt, e: { clientX: number; clientY: number }, existing?: Obj & { t: "text" }) => {
    const sr = stage.current!.getBoundingClientRect();
    setTextIn({ disp, screen: { x: e.clientX - sr.left, y: e.clientY - sr.top }, value: existing?.text ?? "", editId: existing?.id });
    if (existing) setColor(existing.color);
  };
  const closeText = () => {
    const ti = textRef.current;
    if (!ti) return;
    textRef.current = null;
    setTextIn(null);
    const s = stRef.current;
    const v = ti.value.trim();
    const old = s.objs.find((o) => o.id === ti.editId) as (Obj & { t: "text" }) | undefined;
    if (old) commit({ ...s, objs: v ? s.objs.map((o) => (o.id === old.id ? { ...old, text: v, color } : o)) : s.objs.filter((o) => o.id !== old.id) });
    else if (v) commit({ ...s, objs: [...s.objs, { id: nextId++, t: "text", p: toSrc(ti.disp), text: v, color, size: fontSize / k }] });
  };

  const down = (e: React.PointerEvent) => {
    if (!pic || busy) return;
    if (mode === "ai" && aiTool === "erase") {
      (e.target as Element).setPointerCapture(e.pointerId);
      setAiError(null);
      setStroke({ pts: [toSrc(toDisp(e))], w: eraserW / k });
      return;
    }
    if (mode === "adjust" || mode === "filters" || mode === "ai") {
      // Hold on the picture to compare with the original.
      if (!isNeutral(st.look) || hasSourceEdit(st.src)) setCompare(true);
      return;
    }
    if (mode !== "markup") return;
    if (textIn) {
      e.preventDefault();
      closeText();
      return;
    }
    const p = toDisp(e);
    if (tool !== "text") (e.target as Element).setPointerCapture(e.pointerId);
    ptr.current = { start: p };
    if (tool === "select") {
      const { ctx, list } = dispObjs();
      const hit = [...list].reverse().find((x) => hitObj(x.d, p, unit * 8, ctx));
      setSel(hit?.o.id ?? null);
      if (hit) {
        ptr.current.id = hit.o.id;
        setDrag({ x: 0, y: 0 });
      }
      return;
    }
    if (tool === "text") {
      e.preventDefault();
      const { ctx, list } = dispObjs();
      const hit = [...list].reverse().find((x) => x.o.t === "text" && hitObj(x.d, p, unit * 4, ctx));
      if (hit && hit.d.t === "text") openText(hit.d.p, e, hit.o as Obj & { t: "text" });
      else openText(p, e);
      ptr.current = null;
      return;
    }
    const sp = toSrc(p);
    const w = strokeW / k;
    if (tool === "pen" || tool === "marker") setDraft({ id: nextId++, t: tool, pts: [sp], color, w });
    else setDraft({ id: nextId++, t: tool, a: sp, b: sp, color, w });
  };
  const moveP = (e: React.PointerEvent) => {
    if (stroke && !busy) {
      const p = toDisp(e);
      setStroke((s) => {
        if (!s) return s;
        const last = transformPt(M, s.pts[s.pts.length - 1]);
        return Math.hypot(p.x - last.x, p.y - last.y) < unit * 0.8 ? s : { ...s, pts: [...s.pts, toSrc(p)] };
      });
      return;
    }
    const s = ptr.current;
    if (!s || mode !== "markup") return;
    const p = toDisp(e);
    if (tool === "select") {
      if (s.id != null) setDrag({ x: p.x - s.start.x, y: p.y - s.start.y });
      return;
    }
    setDraft((d) => {
      if (!d) return d;
      const sp = toSrc(p);
      if ("pts" in d) {
        const last = transformPt(M, d.pts[d.pts.length - 1]);
        return Math.hypot(p.x - last.x, p.y - last.y) < unit * 0.8 ? d : { ...d, pts: [...d.pts, sp] };
      }
      if (d.t === "text") return d;
      let b = sp;
      if (e.shiftKey && (d.t === "rect" || d.t === "ellipse")) {
        const a = transformPt(M, d.a);
        const q = Math.max(Math.abs(p.x - a.x), Math.abs(p.y - a.y));
        b = toSrc({ x: a.x + Math.sign(p.x - a.x) * q, y: a.y + Math.sign(p.y - a.y) * q });
      }
      return { ...d, b };
    });
  };
  const up = () => {
    setCompare(false);
    if (stroke && !busy) {
      void runErase(stroke);
      return;
    }
    const s = ptr.current;
    ptr.current = null;
    if (!s || mode !== "markup") return;
    const cur = stRef.current;
    if (tool === "select") {
      if (s.id != null && drag && (Math.abs(drag.x) > 0.5 || Math.abs(drag.y) > 0.5))
        commit({ ...cur, objs: cur.objs.map((o) => (o.id === s.id ? moveObj(o, drag, M, Minv) : o)) });
      setDrag(null);
      return;
    }
    if (draft) {
      let tiny = false;
      if ("a" in draft) {
        const a = transformPt(M, draft.a);
        const b = transformPt(M, draft.b);
        tiny = Math.hypot(b.x - a.x, b.y - a.y) < unit * 4;
      }
      if (!tiny) commit({ ...cur, objs: [...cur.objs, draft] });
      setDraft(null);
    }
  };

  const pickColor = (c: string) => {
    setColor(c);
    if (tool === "select" && sel != null) commit({ ...st, objs: st.objs.map((o) => (o.id === sel && o.t !== "pixel" ? { ...o, color: c } : o)) });
  };
  const delSel = () => {
    if (sel == null) return;
    commit({ ...st, objs: st.objs.filter((o) => o.id !== sel) });
    setSel(null);
  };

  // ---- AI tools (all on this device) ----
  const aiRun = async (text: MessageKey, work: (h: { load: (p: number) => void; done: (p: number) => void }) => Promise<EditState | null>, cancel?: () => void) => {
    setAiError(null);
    setBusy({ text, load: null, done: null, cancel });
    // Let the message appear before the pictures are prepared.
    await new Promise((r) => setTimeout(r, 30));
    try {
      const next = await work({
        load: (p) => alive.current && setBusy((b) => b && { ...b, load: p }),
        done: (p) => alive.current && setBusy((b) => b && { ...b, done: p }),
      });
      if (alive.current && next) commit(next);
    } catch (err) {
      if (err instanceof Cancelled || !alive.current) return;
      console.warn("editor ai:", err);
      setAiError(err instanceof Error && err.message === "no_subject" ? t("editor.ai.noSubject") : t("editor.ai.failed"));
    } finally {
      composer.dropFull();
      if (alive.current) {
        setBusy(null);
        setStroke(null);
      }
    }
  };
  const findSubject = async (s: EditState["src"], load: (p: number) => void) => subjectAlpha(composer.base(pic!.src, s), load);
  const runErase = (stroke: Stroke) =>
    aiRun("editor.ai.erasing", async ({ load }) => {
      const cur = stRef.current;
      const patch = await erase(composer.base(pic!.src, cur.src), stroke, load);
      if (!patch) return null;
      const src = { ...cur.src, patches: [...cur.src.patches, patch] };
      // What was erased may have been part of the subject.
      if (src.bg) src.bg = { ...src.bg, mask: await findSubject(src, load) };
      return { ...cur, src };
    });
  const setBg = (change: Partial<Background> & { mode: Background["mode"] }) => {
    const cur = stRef.current;
    const old = cur.src.bg;
    if (old) return commit({ ...cur, src: { ...cur.src, bg: { ...old, ...change } } });
    void aiRun("editor.ai.subject", async ({ load }) => ({
      ...cur,
      src: { ...cur.src, bg: { amount: 45, color: BACKDROPS[0], image: null, ...change, mask: await findSubject(cur.src, load) } },
    }));
  };
  const pickBgImage = async (file: File | undefined) => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    try {
      const { src } = await loadPicture([url], file.type);
      setBg({ mode: "image", image: src });
    } catch {
      setAiError(t("editor.loadFailed"));
    } finally {
      URL.revokeObjectURL(url);
    }
  };
  const runEnhance = (factor: 1 | 2 | 4) => {
    const stop = new AbortController();
    void aiRun(
      "editor.ai.enhancing",
      async ({ load, done }) => {
        const cur = stRef.current;
        // Choosing another size starts again from the picture before, not from the result.
        const again = cur.src.patches.length ? null : cur.src.enhanced;
        const plain = again?.plain ?? composer.base(pic!.src, cur.src);
        const before = again?.before ?? { enhanced: cur.src.enhanced, patches: cur.src.patches };
        const canvas = await enhance(plain, factor, { onLoad: load, onProgress: done, signal: stop.signal });
        return resized(cur, canvas.width / sourceSize(pic!.src, cur.src).w, { ...cur.src, patches: [], enhanced: { canvas, plain, before, factor, amount: cur.src.enhanced?.amount ?? 80 } });
      },
      () => stop.abort(),
    );
  };
  /** Back to the picture before; what was erased (before and after) stays erased. */
  const dropEnhanced = () => {
    const e = st.src.enhanced;
    if (!e) return;
    const by = 1 / e.factor;
    const patches = [...e.before.patches, ...st.src.patches.map((p) => ({ ...p, x: p.x * by, y: p.y * by, w: p.w * by, h: p.h * by }))];
    commit(resized(st, by, { ...st.src, enhanced: e.before.enhanced, patches }));
  };
  /** Crop and mark-up move along when the picture gets another size. */
  const resized = (s: EditState, by: number, src: EditState["src"]): EditState => {
    const c = s.geo.crop;
    const m = new DOMMatrix().scale(by);
    return {
      ...s,
      src,
      geo: { ...s.geo, crop: c && { x: c.x * by, y: c.y * by, w: c.w * by, h: c.h * by } },
      objs: by === 1 ? s.objs : s.objs.map((o) => mapObj(o, m, by)),
    };
  };

  // ---- Crop ----
  const frame = frameSize(srcW, srcH, st.geo.rot);
  const cropRect: Rect = st.geo.crop ?? { x: 0, y: 0, w: frame.w, h: frame.h };
  const ratioValue = (id: string) => {
    const r = RATIOS.find((x) => x.id === id)?.r ?? null;
    return r === "orig" ? srcW / srcH : r;
  };
  const fitRatio = (r: number | null): Rect | null => {
    if (!r) return null;
    let w = frame.w;
    let h = w / r;
    if (h > frame.h) {
      h = frame.h;
      w = h * r;
    }
    return { x: (frame.w - w) / 2, y: (frame.h - h) / 2, w, h };
  };
  const setCrop = (c: Rect | null, done = false) => {
    const full = !c || (c.x < 1 && c.y < 1 && c.w > frame.w - 2 && c.h > frame.h - 2);
    const next = { ...stRef.current, geo: { ...stRef.current.geo, crop: full ? null : c } };
    if (done) commit(next);
    else live(next);
  };
  const cropDrag = (m: "move" | "nw" | "ne" | "sw" | "se") => (e: React.PointerEvent) => {
    e.stopPropagation();
    e.preventDefault();
    const r = view.current!.getBoundingClientRect();
    const toFrame = (ev: { clientX: number; clientY: number }) => ({ x: ((ev.clientX - r.left) / r.width) * frame.w, y: ((ev.clientY - r.top) / r.height) * frame.h });
    const start = toFrame(e);
    const c0 = { ...cropRect };
    const min = Math.max(frame.w, frame.h) * 0.06;
    const rv = ratioValue(ratio);
    const W = frame.w;
    const H = frame.h;
    const onMove = (ev: PointerEvent) => {
      const p = toFrame(ev);
      const dx = p.x - start.x;
      const dy = p.y - start.y;
      if (m === "move") return setCrop({ ...c0, x: Math.max(0, Math.min(W - c0.w, c0.x + dx)), y: Math.max(0, Math.min(H - c0.h, c0.y + dy)) });
      let x1 = c0.x;
      let y1 = c0.y;
      let x2 = c0.x + c0.w;
      let y2 = c0.y + c0.h;
      if (m.includes("w")) x1 = Math.min(x2 - min, Math.max(0, c0.x + dx));
      else x2 = Math.max(x1 + min, Math.min(W, c0.x + c0.w + dx));
      if (m.includes("n")) y1 = Math.min(y2 - min, Math.max(0, c0.y + dy));
      else y2 = Math.max(y1 + min, Math.min(H, c0.y + c0.h + dy));
      if (rv) {
        let w = x2 - x1;
        let h = w / rv;
        const maxH = m.includes("n") ? c0.y + c0.h : H - c0.y;
        if (h > maxH) {
          h = maxH;
          w = h * rv;
        }
        if (m.includes("w")) x1 = x2 - w;
        else x2 = x1 + w;
        if (m.includes("n")) y1 = y2 - h;
        else y2 = y1 + h;
      }
      setCrop({ x: x1, y: y1, w: x2 - x1, h: y2 - y1 });
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      commit();
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  const chooseMode = (m: Mode) => {
    if (busy) return;
    if (textIn) closeText();
    setSel(null);
    setMode(m);
  };

  // ---- Adjustments ----
  const setAdjust = (key: AdjustKey, v: number) => live({ ...stRef.current, look: { ...stRef.current.look, adjust: { ...stRef.current.look.adjust, [key]: v } } });
  // "Auto" is on while the sliders hold the automatic values at some strength (read back, so undo keeps it in step).
  const [auto, setAuto] = useState<{ vals: Adjust; amount: number } | null>(null);
  const autoAmount = useMemo(() => {
    if (!auto) return null;
    const holds = (n: number) => {
      const a = scaleAdjust(auto.vals, n);
      return ADJUST_KEYS.every((key) => st.look.adjust[key] === a[key]);
    };
    if (holds(auto.amount)) return auto.amount;
    for (let n = 100; n > 0; n--) if (holds(n)) return n;
    return null;
  }, [auto, st.look.adjust]);
  const autoOn = auto !== null && autoAmount !== null;
  const applyAuto = (vals: Adjust, amount: number, done: boolean) => {
    setAuto({ vals, amount });
    const next = { ...stRef.current, look: { ...stRef.current.look, adjust: scaleAdjust(vals, amount) } };
    if (done) commit(next);
    else live(next);
  };
  const autoSource = () => {
    const s = Math.min(1, 400 / Math.max(srcW, srcH));
    return drawGeometry(canvasOf(1, 1), composed(s), st.geo, true, s, srcSize);
  };
  const toggleAuto = () => {
    if (!pic) return;
    if (autoOn) {
      setAuto(null);
      commit({ ...st, look: { ...st.look, adjust: NO_ADJUST } });
    } else applyAuto(autoAdjust(autoSource()), 100, true);
  };
  const autoFocus = autoOn && autoPicked;
  const autoSlider = autoOn && (
    <EditSlider
      value={autoAmount}
      min={0}
      max={100}
      origin={0}
      label={t("editor.strength")}
      onChange={(v) => applyAuto(auto.vals, v, false)}
      onCommit={() => commit()}
      onReset={() => applyAuto(auto.vals, 100, true)}
    />
  );

  // Filter previews: small renders of the current picture with each look.
  const thumbs = useMemo(() => {
    if (mode !== "filters" || !pic) return null;
    const thumbScale = Math.min(1, 160 / Math.max(out.w, out.h));
    const small = drawGeometry(canvasOf(1, 1), composed(thumbScale), st.geo, true, thumbScale, srcSize);
    const a = new Adjuster();
    const res = Object.fromEntries(
      FILTER_IDS.map((f) => [f, a.ok ? a.render(small, { adjust: st.look.adjust, filter: f, filterAmount: 100 }, f, { scale: thumbScale }).toDataURL("image/jpeg", 0.8) : small.toDataURL()]),
    ) as Record<FilterId, string>;
    a.gl?.getExtension("WEBGL_lose_context")?.loseContext();
    return res;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, pic, st.src, st.geo, st.look.adjust]);

  // ---- Finish ----
  const changed = !isUnchanged(st);
  const buildFile = async (): Promise<File> => {
    if (!pic) throw new Error("not loaded");
    const exporter = new Adjuster();
    try {
      const canvas = renderFinal(pic.src, stRef.current, exporter, composer);
      const type = editedType(pic.mime);
      let blob = await canvasToBlob(canvas, type);
      if (type === "image/jpeg" && pic.bytes) {
        const withExif = transplantExif(pic.bytes, await blob.arrayBuffer(), canvas.width, canvas.height);
        if (withExif) blob = new Blob([withExif as BlobPart], { type });
      }
      return new File([blob], editedName(name, type), { type, lastModified: Date.now() });
    } finally {
      composer.dropFull();
      exporter.gl?.getExtension("WEBGL_lose_context")?.loseContext();
    }
  };
  const save = async (key: string) => {
    if (textIn) closeText();
    setSaving(key);
    setError(null);
    try {
      const file = await buildFile();
      if (key === "device") {
        if (needsShareSheet() && navigator.canShare?.({ files: [file] })) await shareFiles([file], "save");
        else {
          const url = URL.createObjectURL(file);
          download({ url, name: file.name });
          setTimeout(() => URL.revokeObjectURL(url), 60_000);
        }
        setSaveMenu(false);
      } else {
        await onSave(key, file);
        onClose();
      }
    } catch (err) {
      setError((err as Error)?.message && (err as Error).message !== "encode" ? (err as Error).message : t("editor.saveFailed"));
    } finally {
      setSaving(null);
    }
  };
  const cancel = () => {
    if (!changed || confirm(t("editor.discard"))) onClose();
  };

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (textIn || (e.target as HTMLElement)?.tagName === "INPUT") return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (busy) return;
        if (e.shiftKey) redo();
        else undo();
      } else if ((e.key === "Backspace" || e.key === "Delete") && sel != null) delSel();
      else if (e.key === "Escape") {
        if (saveMenu) setSaveMenu(false);
        else cancel();
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });

  const scaledDown = pic && (pic.natural.w > pic.src.width + 1 && !st.src.enhanced);
  const finalSize = pic ? outSize(srcW, srcH, st.geo, true) : null;
  const pct = (v: number, of: number) => `${(v / of) * 100}%`;
  const selObj = st.objs.find((o) => o.id === sel);
  const MODES: { id: Mode; icon: ReactNode; label: string }[] = [
    { id: "adjust", icon: <SlidersHorizontal />, label: t("editor.adjust") },
    { id: "filters", icon: <Blend />, label: t("editor.filters") },
    { id: "crop", icon: <Crop />, label: t("editor.crop") },
    { id: "markup", icon: <SquarePen />, label: t("editor.markup") },
    { id: "ai", icon: <Sparkles />, label: t("editor.ai") },
  ];

  // ---- Panels ----
  const adjustLabel = (key: AdjustKey) => t(`editor.adj.${key}` as MessageKey);
  const slider = (key: AdjustKey) => (
    <EditSlider
      value={st.look.adjust[key]}
      min={adjustMin(key)}
      max={100}
      onChange={(v) => setAdjust(key, v)}
      onCommit={() => commit()}
      onReset={() => commit({ ...stRef.current, look: { ...stRef.current.look, adjust: { ...stRef.current.look.adjust, [key]: 0 } } })}
      label={adjustLabel(key)}
    />
  );

  const adjustPanel = desktop ? (
    <div className="space-y-5">
      <div className="space-y-3">
        <AutoButton on={autoOn} onClick={toggleAuto} label={t("editor.auto")} />
        {autoOn && (
          <div>
            <div className="mb-1 flex items-center text-[13px]">
              <span className="flex-1">{t("editor.strength")}</span>
              <span className="text-[12px] tabular-nums text-[#ffcc00]">{autoAmount}</span>
            </div>
            {autoSlider}
          </div>
        )}
      </div>
      {ADJUST_GROUPS.map((g) => (
        <div key={g.id}>
          <div className="mb-2 text-[11px] font-semibold tracking-wider text-white/45 uppercase">{t(`editor.group.${g.id}` as MessageKey)}</div>
          <div className="space-y-3">
            {g.keys.map((key) => (
              <div key={key}>
                <div className="mb-1 flex items-center gap-2 text-[13px]">
                  <span className="text-white/60 [&>svg]:size-4">{ADJUST_ICONS[key]}</span>
                  <span className="flex-1">{adjustLabel(key)}</span>
                  <span className={cn("tabular-nums text-[12px]", st.look.adjust[key] ? "text-[#ffcc00]" : "text-white/40")}>{st.look.adjust[key]}</span>
                </div>
                {slider(key)}
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  ) : (
    <div className="space-y-3">
      <div className="flex items-center gap-3 px-1">
        <span className="w-24 shrink-0 truncate text-[13px] font-medium">{autoFocus ? t("editor.auto") : adjustLabel(focusKey)}</span>
        <div className="flex-1">{autoFocus ? autoSlider : slider(focusKey)}</div>
        <span className="w-8 text-right text-[12px] tabular-nums text-white/60">{autoFocus ? autoAmount : st.look.adjust[focusKey]}</span>
      </div>
      <div className="-mx-3 flex gap-2 overflow-x-auto px-3 pb-1 [scrollbar-width:none]">
        <button
          onClick={() => {
            // Coming back from another slider only shows the strength again, a second tap switches it off.
            if (!autoOn || autoFocus) toggleAuto();
            setAutoPicked(true);
          }}
          className={cn("flex size-12 shrink-0 items-center justify-center rounded-full border [&>svg]:size-5", autoOn ? "border-[#ffcc00] text-[#ffcc00]" : "border-white/20", autoFocus && "bg-white/10")}
          aria-label={t("editor.auto")}
        >
          <WandSparkles />
        </button>
        {ADJUST_KEYS.map((key) => (
          <button
            key={key}
            onClick={() => (setFocusKey(key), setAutoPicked(false))}
            aria-label={adjustLabel(key)}
            className={cn(
              "flex size-12 shrink-0 items-center justify-center rounded-full border [&>svg]:size-5",
              focusKey === key && !autoFocus ? "border-white bg-white/10" : "border-white/20",
              st.look.adjust[key] ? "text-[#ffcc00]" : "text-white",
            )}
          >
            {ADJUST_ICONS[key]}
          </button>
        ))}
      </div>
    </div>
  );

  const filterPanel = (
    <div className="space-y-3">
      <div className={cn(desktop ? "grid grid-cols-2 gap-2" : "-mx-3 flex gap-2 overflow-x-auto px-3 pb-1 [scrollbar-width:none]")}>
        {FILTER_IDS.map((f) => (
          <button
            key={f}
            onClick={() => commit({ ...st, look: { ...st.look, filter: f, filterAmount: st.look.filter === f ? st.look.filterAmount : 100 } })}
            className={cn("shrink-0 text-center", !desktop && "w-[72px]")}
          >
            <div className={cn("overflow-hidden rounded-lg border-2 bg-white/5", st.look.filter === f ? "border-[#ffcc00]" : "border-transparent")}>
              {thumbs ? <img src={thumbs[f]} alt="" className="aspect-square w-full object-cover" draggable={false} /> : <div className="aspect-square" />}
            </div>
            <div className={cn("mt-1 truncate text-[11.5px]", st.look.filter === f ? "text-[#ffcc00]" : "text-white/70")}>{t(`editor.filter.${f}` as MessageKey)}</div>
          </button>
        ))}
      </div>
      {st.look.filter !== "none" && (
        <div className="flex items-center gap-3 px-1">
          <span className="text-[13px] text-white/70">{t("editor.strength")}</span>
          <div className="flex-1">
            <EditSlider
              value={st.look.filterAmount}
              min={0}
              max={100}
              origin={100}
              label={t("editor.strength")}
              onChange={(v) => live({ ...stRef.current, look: { ...stRef.current.look, filterAmount: v } })}
              onCommit={() => commit()}
              onReset={() => commit({ ...stRef.current, look: { ...stRef.current.look, filterAmount: 100 } })}
            />
          </div>
          <span className="w-8 text-right text-[12px] tabular-nums text-white/60">{st.look.filterAmount}</span>
        </div>
      )}
    </div>
  );

  const cropPanel = (
    <div className="space-y-4">
      <div className="flex items-center gap-3 px-1">
        <span className="text-[13px] text-white/70">{t("editor.straighten")}</span>
        <div className="flex-1">
          <EditSlider
            value={Math.round(visualAngle(st.geo) * 10) / 10}
            min={-45}
            max={45}
            step={0.5}
            label={t("editor.straighten")}
            onChange={(v) => live({ ...stRef.current, geo: withVisualAngle(stRef.current.geo, v) })}
            onCommit={() => commit()}
            onReset={() => commit({ ...stRef.current, geo: withVisualAngle(stRef.current.geo, 0) })}
          />
        </div>
        <span className="w-10 text-right text-[12px] tabular-nums text-white/60">{Math.round(visualAngle(st.geo))}°</span>
      </div>
      <div className={cn("flex gap-1.5", desktop ? "flex-wrap" : "-mx-3 overflow-x-auto px-3 [scrollbar-width:none]")}>
        {RATIOS.map((r) => (
          <button
            key={r.id}
            onClick={() => {
              setRatio(r.id);
              if (r.r) setCrop(fitRatio(ratioValue(r.id)), true);
            }}
            className={cn("h-8 shrink-0 rounded-full px-3 text-[12.5px] font-medium", ratio === r.id ? "bg-white text-black" : "bg-white/10 text-white/85")}
          >
            {r.id === "free" ? t("editor.ratio.free") : r.id === "orig" ? t("editor.ratio.original") : r.id === "1:1" ? t("editor.ratio.square") : r.id}
          </button>
        ))}
      </div>
      <div className="flex gap-2">
        <PanelButton icon={<RotateCcw />} label={t("editor.rotate")} onClick={() => commit({ ...st, geo: rotateLeft(st.geo) })} />
        <PanelButton icon={<FlipHorizontal2 />} label={t("editor.flip")} onClick={() => commit({ ...st, geo: flipH(st.geo, srcW, srcH) })} />
        <PanelButton
          icon={<Undo2 />}
          label={t("editor.resetCrop")}
          disabled={!st.geo.rot && !st.geo.flip && !st.geo.angle && !st.geo.crop}
          onClick={() => (setRatio("free"), commit({ ...st, geo: EMPTY_EDIT.geo }))}
        />
      </div>
    </div>
  );

  const showColors = tool !== "pixel" && !(tool === "select" && (!selObj || selObj.t === "pixel"));
  const showSize = ["pen", "marker", "arrow", "rect", "ellipse", "text"].includes(tool);
  const markupPanel = (
    <div className="space-y-3">
      <div className={cn("flex gap-1", desktop ? "flex-wrap" : "-mx-3 overflow-x-auto px-3 [scrollbar-width:none]")}>
        {TOOLS.map((x) => (
          <button
            key={x.id}
            onClick={() => {
              if (textIn) closeText();
              if (x.id !== "select") setSel(null);
              setTool(x.id);
            }}
            className={cn("flex w-[62px] shrink-0 flex-col items-center gap-1 rounded-xl py-2 text-[10.5px] [&>svg]:size-5", tool === x.id ? "bg-white/15 text-white" : "text-white/65 hover:bg-white/5")}
          >
            {x.icon}
            <span className="truncate">{t(`editor.tool.${x.id}` as MessageKey)}</span>
          </button>
        ))}
      </div>
      <div className="flex min-h-9 flex-wrap items-center gap-2 px-1">
        {showColors &&
          COLORS.map((c) => (
            <button
              key={c}
              onClick={() => pickColor(c)}
              aria-label={c}
              className={cn("size-7 rounded-full border-2", color === c ? "border-white ring-2 ring-white/40" : "border-white/25")}
              style={{ background: c }}
            />
          ))}
        {showSize && (
          <input type="range" min={1} max={12} value={size} onPointerDown={showSizing} onChange={(e) => (setSize(Number(e.target.value)), showSizing())} aria-label={t("editor.size")} className="ed-range min-w-24 flex-1" />
        )}
        {tool === "pixel" && <span className="text-[12.5px] text-white/60">{t("editor.pixelHint")}</span>}
        {tool === "select" && !selObj && <span className="text-[12.5px] text-white/60">{t("editor.selectHint")}</span>}
        {tool === "select" && selObj && (
          <button onClick={delSel} className="ml-auto inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 text-[12.5px] text-[#ff6369]">
            <Trash2 className="size-4" /> {t("common.delete")}
          </button>
        )}
      </div>
    </div>
  );

  const { bg, enhanced } = st.src;
  const plainSize = enhanced && !st.src.patches.length ? { w: enhanced.plain.width, h: enhanced.plain.height } : srcSize;
  const fits = (f: number) => plainSize.w * plainSize.h * f * f <= pixelBudget() && Math.max(plainSize.w, plainSize.h) * f <= 16384;
  const AI_TOOLS: { id: AiTool; icon: ReactNode; label: string }[] = [
    { id: "erase", icon: <Eraser />, label: t("editor.ai.erase") },
    { id: "bg", icon: <UserRound />, label: t("editor.ai.bg") },
    { id: "enhance", icon: <Focus />, label: t("editor.ai.enhance") },
  ];
  const chip = (on: boolean) => cn("flex h-9 items-center justify-center gap-1.5 rounded-full px-3 text-[12.5px] font-medium disabled:opacity-35 [&>svg]:size-4", on ? "bg-white text-black" : "bg-white/10 text-white/85");
  const aiPanel = (
    <div className={cn("space-y-4", busy && "pointer-events-none opacity-50")}>
      <div className="grid grid-cols-3 gap-1.5">
        {AI_TOOLS.map((x) => (
          <button
            key={x.id}
            onClick={() => (setAiTool(x.id), setAiError(null))}
            className={cn("flex min-w-0 flex-col items-center gap-1 rounded-xl px-1 py-2 text-[11px] [&>svg]:size-5", aiTool === x.id ? "bg-white/15 text-white" : "text-white/65 hover:bg-white/5")}
          >
            {x.icon}
            <span className="w-full truncate text-center">{x.label}</span>
          </button>
        ))}
      </div>
      {aiTool === "erase" && (
        <div className="space-y-2 px-1">
          <div className="flex items-center gap-3">
            <span className="text-[13px] text-white/70">{t("editor.ai.brush")}</span>
            <input type="range" min={1} max={16} value={brush} onPointerDown={showSizing} onChange={(e) => (setBrush(Number(e.target.value)), showSizing())} aria-label={t("editor.ai.brush")} className="ed-range min-w-0 flex-1" />
          </div>
          <p className="text-[12.5px] text-white/60">{t("editor.ai.eraseHint")}</p>
        </div>
      )}
      {aiTool === "bg" && (
        <div className="space-y-3 px-1">
          <div className="grid grid-cols-4 gap-1.5">
            <button className={chip(!bg)} onClick={() => bg && commit({ ...st, src: { ...st.src, bg: null } })}>
              {t("editor.original")}
            </button>
            <button className={chip(bg?.mode === "blur")} onClick={() => setBg({ mode: "blur" })}>
              {t("editor.ai.blur")}
            </button>
            <button className={chip(bg?.mode === "color")} onClick={() => setBg({ mode: "color" })}>
              {t("editor.ai.color")}
            </button>
            <button className={chip(bg?.mode === "image")} onClick={() => imageInput.current?.click()}>
              <ImageIcon /> {t("editor.ai.image")}
            </button>
          </div>
          <input
            ref={imageInput}
            type="file"
            accept="image/*"
            hidden
            onChange={(e) => {
              void pickBgImage(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
          {bg?.mode === "blur" && (
            <div className="flex items-center gap-3">
              <span className="text-[13px] text-white/70">{t("editor.strength")}</span>
              <div className="flex-1">
                <EditSlider
                  value={bg.amount}
                  min={0}
                  max={100}
                  label={t("editor.strength")}
                  onChange={(amount) => live({ ...stRef.current, src: { ...stRef.current.src, bg: { ...bg, amount } } })}
                  onCommit={() => commit()}
                  onReset={() => setBg({ mode: "blur", amount: 45 })}
                />
              </div>
              <span className="w-8 text-right text-[12px] tabular-nums text-white/60">{bg.amount}</span>
            </div>
          )}
          {bg?.mode === "color" && (
            <div className="flex flex-wrap items-center gap-2">
              {BACKDROPS.map((c) => (
                <button
                  key={c}
                  onClick={() => setBg({ mode: "color", color: c })}
                  aria-label={c}
                  className={cn("size-7 rounded-full border-2", bg.color === c ? "border-white ring-2 ring-white/40" : "border-white/25")}
                  style={{ background: c }}
                />
              ))}
            </div>
          )}
          {!bg && <p className="text-[12.5px] text-white/60">{t("editor.ai.bgHint")}</p>}
        </div>
      )}
      {aiTool === "enhance" && (
        <div className="space-y-3 px-1">
          <div className="grid grid-cols-4 gap-1.5">
            <button className={chip(!enhanced)} onClick={dropEnhanced}>
              {t("editor.original")}
            </button>
            {([1, 2, 4] as const).map((f) => (
              <button key={f} className={chip(enhanced?.factor === f)} disabled={!fits(f)} onClick={() => enhanced?.factor !== f && runEnhance(f)}>
                {f === 1 ? t("editor.ai.sharpen") : `${f}×`}
              </button>
            ))}
          </div>
          {enhanced && (
            <div className="flex items-center gap-3">
              <span className="text-[13px] text-white/70">{t("editor.strength")}</span>
              <div className="flex-1">
                <EditSlider
                  value={enhanced.amount}
                  min={0}
                  max={100}
                  label={t("editor.strength")}
                  onChange={(amount) => live({ ...stRef.current, src: { ...stRef.current.src, enhanced: { ...enhanced, amount } } })}
                  onCommit={() => commit()}
                  onReset={() => commit({ ...stRef.current, src: { ...stRef.current.src, enhanced: { ...enhanced, amount: 80 } } })}
                />
              </div>
              <span className="w-8 text-right text-[12px] tabular-nums text-white/60">{enhanced.amount}</span>
            </div>
          )}
          <p className="text-[12.5px] text-white/60">
            {enhanced ? `${srcW} × ${srcH} px` : t("editor.ai.enhanceHint")}
            {!enhanced && !fits(4) && ` ${t("editor.ai.tooBig")}`}
          </p>
        </div>
      )}
      {aiError && <p className="px-1 text-[12.5px] text-[#ff6369]">{aiError}</p>}
    </div>
  );

  const panel = mode === "ai" ? aiPanel : mode === "adjust" ? adjustPanel : mode === "filters" ? filterPanel : mode === "crop" ? cropPanel : markupPanel;
  const tabs = (
    <div className={cn("flex", desktop ? "gap-1 rounded-xl bg-white/5 p-1" : "justify-around")}>
      {MODES.map((m) => (
        <button
          key={m.id}
          onClick={() => chooseMode(m.id)}
          className={cn(
            "flex flex-1 flex-col items-center gap-1 rounded-lg py-1.5 text-[11px] font-medium [&>svg]:size-5",
            mode === m.id ? "text-[#ffcc00]" : "text-white/65 hover:text-white",
            desktop && mode === m.id && "bg-white/10",
          )}
        >
          {m.icon}
          {m.label}
        </button>
      ))}
    </div>
  );

  return createPortal(
    <div
      className="fixed inset-0 z-[80] flex flex-col bg-black text-white select-none"
      role="dialog"
      aria-modal="true"
      aria-label={t("editor.title")}
      // Rendered inside viewers: their swipe gestures must not see the editor's touches.
      onTouchStart={(e) => e.stopPropagation()}
      onTouchEnd={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      <header className="flex items-center gap-2 px-3 pt-[max(0.6rem,env(safe-area-inset-top))] pb-2">
        <button onClick={cancel} className="rounded-full px-3 py-1.5 text-[15px] font-medium hover:bg-white/10">
          {t("common.cancel")}
        </button>
        <div className="flex flex-1 items-center justify-center gap-1">
          <IconBtn label={t("editor.undo")} onClick={undo} disabled={!past.length || !!busy}>
            <Undo2 />
          </IconBtn>
          <IconBtn label={t("editor.redo")} onClick={redo} disabled={!future.length || !!busy}>
            <Redo2 />
          </IconBtn>
          <IconBtn
            label={t("editor.compare")}
            disabled={!changed || cropping}
            active={compare}
            onPointerDown={() => setCompare(true)}
            onPointerUp={() => setCompare(false)}
            onPointerLeave={() => setCompare(false)}
          >
            <Eye />
          </IconBtn>
        </div>
        <button
          onClick={() => (changed ? setSaveMenu(true) : onClose())}
          disabled={!pic || !!busy}
          className="rounded-full bg-[#ffcc00] px-4 py-1.5 text-[15px] font-semibold text-black disabled:opacity-50"
        >
          {t("editor.done")}
        </button>
      </header>

      <div className="flex min-h-0 flex-1">
        <div ref={stage} className="relative flex min-w-0 flex-1 items-center justify-center overflow-hidden">
          {loadError ? (
            <p className="px-6 text-center text-[14px] text-white/70">{t("editor.loadFailed")}</p>
          ) : !pic ? (
            <Spinner className="text-white/60" />
          ) : (
            <div className="relative" style={{ width: out.w * cssScale, height: out.h * cssScale }}>
              <canvas
                ref={view}
                className={cn("absolute inset-0 size-full touch-none", mode === "ai" && aiTool === "erase" && "cursor-crosshair", mode === "markup" && (tool === "text" ? "cursor-text" : tool === "select" ? "cursor-default" : "cursor-crosshair"))}
                onPointerDown={down}
                onPointerMove={(e) => (moveRing(e), moveP(e))}
                onPointerUp={up}
                onPointerCancel={up}
                onPointerLeave={() => (setCompare(false), moveRing(null))}
              />
              {cropping && (
                <>
                  {/* Darken everything outside the crop. */}
                  <div
                    className="pointer-events-none absolute"
                    style={{
                      left: pct(cropRect.x, frame.w),
                      top: pct(cropRect.y, frame.h),
                      width: pct(cropRect.w, frame.w),
                      height: pct(cropRect.h, frame.h),
                      boxShadow: "0 0 0 9999px rgba(0,0,0,0.55)",
                    }}
                  />
                  <div
                    className="absolute cursor-move touch-none border border-white/90"
                    style={{ left: pct(cropRect.x, frame.w), top: pct(cropRect.y, frame.h), width: pct(cropRect.w, frame.w), height: pct(cropRect.h, frame.h) }}
                    onPointerDown={cropDrag("move")}
                  >
                    <i className="pointer-events-none absolute inset-y-0 left-1/3 border-l border-white/40" />
                    <i className="pointer-events-none absolute inset-y-0 left-2/3 border-l border-white/40" />
                    <i className="pointer-events-none absolute inset-x-0 top-1/3 border-t border-white/40" />
                    <i className="pointer-events-none absolute inset-x-0 top-2/3 border-t border-white/40" />
                    {(["nw", "ne", "sw", "se"] as const).map((h) => (
                      <b
                        key={h}
                        onPointerDown={cropDrag(h)}
                        className={cn(
                          "absolute size-7 touch-none border-white",
                          h === "nw" && "-top-1 -left-1 cursor-nwse-resize border-t-4 border-l-4",
                          h === "ne" && "-top-1 -right-1 cursor-nesw-resize border-t-4 border-r-4",
                          h === "sw" && "-bottom-1 -left-1 cursor-nesw-resize border-b-4 border-l-4",
                          h === "se" && "-right-1 -bottom-1 cursor-nwse-resize border-r-4 border-b-4",
                        )}
                      />
                    ))}
                  </div>
                </>
              )}
            </div>
          )}
          {painting && painting !== "text" && !busy && (
            <div ref={ring} className="pointer-events-none absolute top-0 left-0 z-10 opacity-0" aria-hidden="true">
              <BrushRing size={brushCss} />
            </div>
          )}
          {sizing && painting && (
            <div className="pointer-events-none absolute top-1/2 left-1/2 z-10" aria-hidden="true" data-testid="brush-size">
              {painting === "text" ? (
                <span className="absolute -translate-1/2 font-semibold [text-shadow:0_0_6px_rgba(0,0,0,.7)]" style={{ fontSize: brushCss, lineHeight: 1, color }}>
                  Aa
                </span>
              ) : (
                <BrushRing size={brushCss} fill={painting === "erase" ? "#ff2d78" : color} />
              )}
            </div>
          )}
          {busy && (
            <div className="absolute bottom-4 z-10 flex max-w-[calc(100%-2rem)] items-center gap-3 rounded-full bg-black/75 py-2 pr-4 pl-3 text-[13px]" role="status">
              <Spinner className="size-4 shrink-0 text-white" />
              <span className="min-w-0 truncate">
                {busy.done === null && busy.load !== null && busy.load < 1 ? `${t("editor.ai.loading")} ${Math.round(busy.load * 100)} %` : `${t(busy.text)}${busy.done !== null ? ` ${Math.round(busy.done * 100)} %` : ""}`}
              </span>
              {busy.cancel && (
                <button onClick={busy.cancel} className="shrink-0 font-semibold text-[#ffcc00]">
                  {t("common.cancel")}
                </button>
              )}
            </div>
          )}
          {compare && <div className="pointer-events-none absolute top-3 rounded-full bg-black/60 px-3 py-1 text-[12px] font-semibold tracking-wide uppercase">{t("editor.original")}</div>}
          {textIn && (
            <textarea
              ref={(el) => {
                if (el && document.activeElement !== el) setTimeout(() => el.focus(), 0);
              }}
              value={textIn.value}
              rows={1}
              placeholder={t("editor.tool.text")}
              className="absolute z-10 min-w-[200px] resize-none rounded-md border border-dashed border-white/70 bg-black/40 px-2 py-1 font-semibold outline-none"
              style={{
                left: Math.min(textIn.screen.x, (stage.current?.clientWidth ?? 300) - 220),
                top: textIn.screen.y,
                color,
                fontSize: Math.max(16, (fontSize * cssScale) / pv),
              }}
              onChange={(e) => setTextIn({ ...textIn, value: e.target.value })}
              onBlur={closeText}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  closeText();
                }
                if (e.key === "Escape") {
                  textRef.current = null;
                  setTextIn(null);
                }
              }}
            />
          )}
        </div>

        {desktop && pic && (
          <aside className="flex w-[344px] shrink-0 flex-col border-l border-white/10 bg-[#111318]">
            <div className="p-3">{tabs}</div>
            <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-6">{panel}</div>
          </aside>
        )}
      </div>

      {!desktop && pic && (
        <footer className="space-y-3 border-t border-white/10 bg-[#0c0d10] px-3 pt-3 pb-[max(0.6rem,env(safe-area-inset-bottom))]">
          {panel}
          {tabs}
        </footer>
      )}

      {saveMenu && (
        <div className="absolute inset-0 z-20 flex items-end justify-center bg-black/50 sm:items-center" onClick={() => !saving && setSaveMenu(false)}>
          <div
            className="w-full max-w-sm rounded-t-[24px] bg-[#1a1c22] p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:rounded-[24px] sm:pb-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-1 px-1 text-[16px] font-semibold">{t("editor.saveTitle")}</div>
            {finalSize && (
              <div className="mb-3 px-1 text-[12.5px] text-white/55">
                {Math.round(finalSize.w)} × {Math.round(finalSize.h)} px
                {scaledDown && pic && ` · ${t("editor.scaledDown", { w: pic.natural.w, h: pic.natural.h })}`}
              </div>
            )}
            <div className="space-y-2">
              {[...options, { key: "device", label: t("editor.saveDevice") } as SaveOption].map((o, i) => (
                <button
                  key={o.key}
                  disabled={!!saving}
                  onClick={() => void save(o.key)}
                  className={cn(
                    "flex w-full items-center gap-3 rounded-2xl px-4 py-3 text-left disabled:opacity-60",
                    i === 0 ? "bg-[#ffcc00] text-black" : "bg-white/8 hover:bg-white/12",
                  )}
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-[15px] font-semibold">{o.label}</div>
                    {o.hint && <div className={cn("text-[12.5px]", i === 0 ? "text-black/65" : "text-white/55")}>{o.hint}</div>}
                  </div>
                  {saving === o.key && <Spinner className={i === 0 ? "text-black" : "text-white"} />}
                </button>
              ))}
            </div>
            {error && <p className="mt-3 px-1 text-[13px] text-[#ff6369]">{error}</p>}
            <button onClick={() => setSaveMenu(false)} disabled={!!saving} className="mt-3 w-full rounded-2xl py-2.5 text-[15px] text-white/70 hover:bg-white/5">
              {t("common.cancel")}
            </button>
          </div>
        </div>
      )}
    </div>,
    document.body,
  );
}

/** Circle in the size of the brush around its position; white with a dark rim, so it shows on every picture. */
function BrushRing({ size, fill }: { size: number; fill?: string }) {
  return (
    <div className="absolute -translate-1/2 rounded-full border-[1.5px] border-white shadow-[0_0_0_1px_rgba(0,0,0,.6),inset_0_0_0_1px_rgba(0,0,0,.35)]" style={{ width: size + 3, height: size + 3 }}>
      {fill && <div className="size-full rounded-full opacity-55" style={{ background: fill }} />}
    </div>
  );
}

function IconBtn({
  children,
  label,
  active,
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { label: string; active?: boolean }) {
  return (
    <button
      {...rest}
      aria-label={label}
      title={label}
      className={cn("rounded-full p-2 hover:bg-white/10 disabled:opacity-30 [&>svg]:size-5", active && "bg-white/15")}
    >
      {children}
    </button>
  );
}

function PanelButton({ icon, label, onClick, disabled }: { icon: ReactNode; label: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className="flex flex-1 flex-col items-center gap-1 rounded-xl bg-white/8 py-2.5 text-[11.5px] text-white/85 hover:bg-white/12 disabled:opacity-40 [&>svg]:size-5"
    >
      {icon}
      {label}
    </button>
  );
}

function AutoButton({ on, onClick, label }: { on: boolean; onClick: () => void; label: string }) {
  return (
    <button
      onClick={onClick}
      className={cn(
        "flex w-full items-center justify-center gap-2 rounded-xl border py-2.5 text-[14px] font-semibold",
        on ? "border-[#ffcc00] text-[#ffcc00]" : "border-white/20 text-white hover:bg-white/5",
      )}
    >
      <WandSparkles className="size-4" /> {label}
    </button>
  );
}

/** Range slider with a centre mark. Double-tap / double-click on the slider resets it; commits when released. */
function EditSlider({
  value,
  min,
  max,
  step = 1,
  origin = 0,
  label,
  onChange,
  onCommit,
  onReset,
}: {
  value: number;
  min: number;
  max: number;
  step?: number;
  origin?: number;
  label: string;
  onChange: (v: number) => void;
  onCommit: () => void;
  onReset: () => void;
}) {
  const span = max - min;
  const o = ((Math.max(min, Math.min(max, origin)) - min) / span) * 100;
  const v = ((value - min) / span) * 100;
  // Own double-tap detection: "dblclick" never fires for touch on iOS, and with a mouse the
  // second click would move the thumb to the pointer right after the reset.
  const lastDown = useRef({ t: 0, x: 0, y: 0 });
  const resetting = useRef(false);
  return (
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      aria-label={label}
      onPointerDown={(e) => {
        const now = performance.now();
        const l = lastDown.current;
        if (now - l.t < 350 && Math.hypot(e.clientX - l.x, e.clientY - l.y) < 40) {
          e.preventDefault();
          lastDown.current = { t: 0, x: 0, y: 0 };
          resetting.current = true;
          onReset();
        } else {
          lastDown.current = { t: now, x: e.clientX, y: e.clientY };
        }
      }}
      onChange={(e) => !resetting.current && onChange(Number(e.target.value))}
      onPointerUp={() => (resetting.current ? (resetting.current = false) : onCommit())}
      onPointerCancel={() => (resetting.current = false)}
      onKeyUp={onCommit}
      onTouchEnd={() => !resetting.current && onCommit()}
      className="ed-range w-full"
      style={{
        background: `linear-gradient(to right, rgba(255,255,255,.18) ${Math.min(o, v)}%, #ffcc00 ${Math.min(o, v)}%, #ffcc00 ${Math.max(o, v)}%, rgba(255,255,255,.18) ${Math.max(o, v)}%)`,
      }}
    />
  );
}
