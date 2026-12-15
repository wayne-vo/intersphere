import { loadPdfjs } from "@/components/PdfView";

/**
 * Printing through the system dialog (AirPrint on iPhone/iPad).
 *
 * Printing a PDF inside an iframe is unreliable on iOS – especially in home-screen apps –
 * so PDFs are rendered to page images with pdf.js and printed from the page itself.
 */

export type PrintKind = "pdf" | "image" | "text";

const ROOT_ID = "intersphere-print";

function ensureStyle() {
  if (document.getElementById(`${ROOT_ID}-style`)) return;
  const style = document.createElement("style");
  style.id = `${ROOT_ID}-style`;
  style.textContent = `
#${ROOT_ID} { display: none; }
@media print {
  @page { margin: 0; }
  html.intersphere-printing, html.intersphere-printing body { background: #fff !important; height: auto !important; overflow: visible !important; }
  html.intersphere-printing body > *:not(#${ROOT_ID}) { display: none !important; }
  html.intersphere-printing #${ROOT_ID} { display: block !important; }
  #${ROOT_ID} .p { break-after: page; page-break-after: always; display: flex; align-items: center; justify-content: center; width: 100%; height: 100vh; overflow: hidden; }
  #${ROOT_ID} .p:last-child { break-after: auto; page-break-after: auto; }
  #${ROOT_ID} .p img { max-width: 100%; max-height: 100vh; object-fit: contain; }
  #${ROOT_ID} pre { margin: 12mm; font: 10pt/1.45 ui-monospace, Menlo, Consolas, monospace; white-space: pre-wrap; color: #000; }
}`;
  document.head.appendChild(style);
}

function loadImage(src: string) {
  return new Promise<void>((resolve) => {
    const img = new Image();
    img.onload = () => resolve();
    img.onerror = () => resolve();
    img.src = src;
  });
}

/** Renders `url` and opens the print dialog. `onProgress` gets (done, total) while PDF pages render. */
export async function printFile(url: string, kind: PrintKind, opts: { title?: string; onProgress?: (done: number, total: number) => void } = {}) {
  ensureStyle();
  document.getElementById(ROOT_ID)?.remove();
  const root = document.createElement("div");
  root.id = ROOT_ID;
  const urls: string[] = [];

  if (kind === "pdf") {
    const pdfjs = await loadPdfjs();
    const task = pdfjs.getDocument({ url, withCredentials: true });
    const doc = await task.promise;
    const total = Math.min(doc.numPages, 300);
    for (let i = 1; i <= total; i++) {
      const page = await doc.getPage(i);
      // About 170 dpi: sharp on paper, light enough for the iPhone's memory.
      const vp = page.getViewport({ scale: 170 / 72 });
      const canvas = document.createElement("canvas");
      canvas.width = Math.floor(vp.width);
      canvas.height = Math.floor(vp.height);
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvas, viewport: vp }).promise;
      const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.92));
      canvas.width = canvas.height = 0;
      if (blob) {
        const u = URL.createObjectURL(blob);
        urls.push(u);
        const div = document.createElement("div");
        div.className = "p";
        const img = document.createElement("img");
        img.src = u;
        div.appendChild(img);
        root.appendChild(div);
      }
      opts.onProgress?.(i, total);
    }
    await task.destroy();
  } else if (kind === "image") {
    const div = document.createElement("div");
    div.className = "p";
    const img = document.createElement("img");
    img.src = url;
    div.appendChild(img);
    root.appendChild(div);
    await loadImage(url);
  } else {
    const r = await fetch(url, { credentials: "same-origin" });
    if (!r.ok) throw new Error(String(r.status));
    const pre = document.createElement("pre");
    pre.textContent = await r.text();
    root.appendChild(pre);
  }

  document.body.appendChild(root);
  await Promise.all([...root.querySelectorAll("img")].map((i) => (i.complete ? Promise.resolve() : loadImage(i.src))));
  const prevTitle = document.title;
  if (opts.title) document.title = opts.title;
  document.documentElement.classList.add("intersphere-printing");

  const cleanup = () => {
    document.documentElement.classList.remove("intersphere-printing");
    document.title = prevTitle;
    root.remove();
    urls.forEach((u) => URL.revokeObjectURL(u));
    window.removeEventListener("afterprint", cleanup);
  };
  window.addEventListener("afterprint", cleanup);
  // Give Safari a frame to lay out the images before the dialog takes its snapshot.
  await new Promise((r) => setTimeout(r, 150));
  window.print();
  // iOS does not always fire afterprint; print() returns once the dialog closes there.
  setTimeout(() => document.documentElement.classList.contains("intersphere-printing") && cleanup(), 60_000);
}

export function printKindOf(kind: string): PrintKind | null {
  if (kind === "pdf") return "pdf";
  if (kind === "image") return "image";
  if (kind === "text" || kind === "markdown") return "text";
  return null;
}
