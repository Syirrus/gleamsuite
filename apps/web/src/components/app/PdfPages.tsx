"use client";
import * as React from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";

/** A phone has little memory for pictures: pages are drawn at most this sharp, and let go of when they are far away. */
const SHARPEST = 2.5;
const AHEAD = "900px 0px";

/** A PDF, page below page. Only those near the screen are drawn. */
export default function PdfPages({ src, onFail }: { src: string; onFail: () => void }) {
  const [pdf, setPdf] = React.useState<{ doc: PDFDocumentProxy; shape: number } | null>(null);
  const fail = React.useRef(onFail);
  React.useEffect(() => {
    fail.current = onFail;
  });
  React.useEffect(() => {
    let here = true;
    let stop: (() => void) | null = null;
    (async () => {
      const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
      pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url).toString();
      if (!here) return;
      const task = pdfjs.getDocument({ url: src });
      stop = () => void task.destroy();
      const doc = (await task.promise) as unknown as PDFDocumentProxy;
      const { width, height } = (await doc.getPage(1)).getViewport({ scale: 1 });
      if (here) setPdf({ doc, shape: width / height });
    })().catch(() => here && fail.current());
    return () => {
      here = false;
      stop?.();
    };
  }, [src]);
  if (!pdf) {
    return (
      <div className="app-pdf" role="status" aria-label="Loading the pages">
        <div className="app-ghost" style={{ aspectRatio: "1 / 1.414" }} />
      </div>
    );
  }
  return (
    <div className="app-pdf">
      {Array.from({ length: pdf.doc.numPages }, (_, i) => (
        <Page key={i} doc={pdf.doc} n={i + 1} shape={pdf.shape} />
      ))}
    </div>
  );
}

const Page = React.memo(function Page({ doc, n, shape: first }: { doc: PDFDocumentProxy; n: number; shape: number }) {
  const box = React.useRef<HTMLDivElement>(null);
  // Pages usually have the shape of the first one, so nothing moves when they are drawn.
  const [shape, setShape] = React.useState(first);
  React.useEffect(() => {
    const el = box.current!;
    let turn = 0;
    let stop: (() => void) | null = null;
    const draw = async () => {
      const mine = ++turn;
      const page = await doc.getPage(n);
      const plain = page.getViewport({ scale: 1 });
      if (mine !== turn) return;
      setShape(plain.width / plain.height);
      const canvas = document.createElement("canvas");
      const viewport = page.getViewport({ scale: (el.clientWidth * Math.min(window.devicePixelRatio, SHARPEST)) / plain.width });
      [canvas.width, canvas.height] = [Math.round(viewport.width), Math.round(viewport.height)];
      const work = page.render({ canvas, viewport });
      stop = () => work.cancel();
      await work.promise;
      if (mine === turn) el.replaceChildren(canvas);
    };
    const drop = () => {
      turn++;
      stop?.();
      stop = null;
      const old = el.querySelector("canvas");
      // An iPhone gives the memory back only then.
      if (old) old.width = old.height = 0;
      el.replaceChildren();
    };
    const watch = new IntersectionObserver(([seen]) => (seen!.isIntersecting ? void draw().catch(() => {}) : drop()), { root: el.closest(".app-scroll"), rootMargin: AHEAD });
    watch.observe(el);
    return () => {
      watch.disconnect();
      drop();
    };
  }, [doc, n]);
  return <div ref={box} role="img" aria-label={`Page ${n}`} style={{ aspectRatio: shape }} />;
});
