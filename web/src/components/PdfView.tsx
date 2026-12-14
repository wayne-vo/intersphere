import { useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { Spinner } from "./ui";

let pdfjsPromise: Promise<typeof import("pdfjs-dist")> | null = null;
export function loadPdfjs() {
  pdfjsPromise ??= Promise.all([import("pdfjs-dist"), import("pdfjs-dist/build/pdf.worker.min.mjs?url")]).then(([lib, worker]) => {
    lib.GlobalWorkerOptions.workerSrc = worker.default;
    return lib;
  });
  return pdfjsPromise;
}

/** Scrollable, lazily rendered PDF (pdf.js), so it works the same in iOS home-screen apps. */
export function PdfView({ url, className }: { url: string; className?: string }) {
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [sizes, setSizes] = useState<{ w: number; h: number }[]>([]);
  const [error, setError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let task: { destroy: () => Promise<void> } | null = null;
    setDoc(null);
    setError(false);
    (async () => {
      try {
        const pdfjs = await loadPdfjs();
        const loading = pdfjs.getDocument({ url, withCredentials: true });
        task = loading;
        const loaded = await loading.promise;
        if (cancelled) return;
        const s: { w: number; h: number }[] = [];
        for (let i = 1; i <= loaded.numPages; i++) {
          const page = await loaded.getPage(i);
          const vp = page.getViewport({ scale: 1 });
          s.push({ w: vp.width, h: vp.height });
        }
        if (cancelled) return;
        setSizes(s);
        setDoc(loaded);
      } catch {
        if (!cancelled) setError(true);
      }
    })();
    return () => {
      cancelled = true;
      void task?.destroy();
    };
  }, [url]);

  if (error) return <div className="p-8 text-center text-muted">PDF konnte nicht geladen werden.</div>;
  if (!doc)
    return (
      <div className="flex h-full items-center justify-center p-8">
        <Spinner className="text-white/70" />
      </div>
    );

  return (
    <div className={className}>
      <div className="mx-auto flex max-w-4xl flex-col items-center gap-3 px-2 py-4">
        {sizes.map((s, i) => (
          <PdfPage key={i} doc={doc} index={i + 1} ratio={s.h / s.w} />
        ))}
      </div>
    </div>
  );
}

function PdfPage({ doc, index, ratio }: { doc: PDFDocumentProxy; index: number; ratio: number }) {
  const holder = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const el = holder.current;
    if (!el) return;
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setVisible(true), { rootMargin: "800px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    let task: { cancel: () => void; promise: Promise<void> } | null = null;
    (async () => {
      const page = await doc.getPage(index);
      if (cancelled || !canvas.current || !holder.current) return;
      const width = holder.current.clientWidth;
      const base = page.getViewport({ scale: 1 });
      const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
      const vp = page.getViewport({ scale: (width / base.width) * dpr });
      const c = canvas.current;
      c.width = Math.floor(vp.width);
      c.height = Math.floor(vp.height);
      task = page.render({ canvas: c, viewport: vp });
      await task.promise.catch(() => undefined);
    })();
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [visible, doc, index]);

  return (
    <div ref={holder} className="w-full overflow-hidden rounded-lg bg-white shadow-lg" style={{ aspectRatio: `1 / ${ratio}` }}>
      <canvas ref={canvas} className="block size-full" />
    </div>
  );
}
