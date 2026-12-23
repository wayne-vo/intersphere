/// <reference lib="webworker" />
import { prepareZXingModule, readBarcodes } from "zxing-wasm/reader";
import wasmUrl from "zxing-wasm/reader/zxing_reader.wasm?url";
import type { FoundCode } from "./codes";

// By default the library would fetch its WebAssembly from a CDN.
prepareZXingModule({ overrides: { locateFile: (path: string, prefix: string) => (path.endsWith(".wasm") ? wasmUrl : prefix + path) } });

self.onmessage = async (e: MessageEvent<{ id: number; image: ImageData }>) => {
  const { id, image } = e.data;
  let codes: FoundCode[] = [];
  try {
    const found = await readBarcodes(image, {
      // Without the kinds that lines and patterns in ordinary photos are easily mistaken for (ITF, Codabar, Code 39 …).
      formats: ["QRCode", "MicroQRCode", "rMQRCode", "DataMatrix", "Aztec", "PDF417", "EAN13", "EAN8", "UPCA", "Code128"],
      tryHarder: true,
      maxNumberOfSymbols: 8,
    });
    codes = found
      .filter((c) => c.isValid && c.text.trim())
      .map((c) => {
        const { topLeft: a, topRight: b, bottomRight: d, bottomLeft: f } = c.position;
        const box = [a, b, d, f].flatMap((p) => [p.x / image.width, p.y / image.height]) as FoundCode["box"];
        return { text: c.text, box };
      });
  } catch (err) {
    console.warn("[codes]", err);
  }
  (self as unknown as DedicatedWorkerGlobalScope).postMessage({ id, codes });
};
