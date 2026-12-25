import type { Easel, Pen } from "@gleamsuite/core/agent";

/** Pictures of files, drawn by this browser. */
export const browserEasel: Easel = {
  canvas: (width, height) => {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const pen = canvas.getContext("2d");
    if (!pen) return null;
    return {
      pen: pen as unknown as Pen,
      jpeg: (quality) => {
        try {
          return canvas.toDataURL("image/jpeg", quality);
        } catch {
          return null;
        }
      },
    };
  },
  path: (d) => new Path2D(d) as never,
  picture: (src) =>
    new Promise((resolve) => {
      const img = new Image();
      let sameOrigin = true;
      try {
        sameOrigin = new URL(src, location.href).origin === location.origin;
      } catch {
        /* a malformed address simply fails to load */
      }
      // Without this a picture from another site would make the canvas unreadable.
      if (!sameOrigin) img.crossOrigin = "anonymous";
      img.onload = () => resolve(img as never);
      img.onerror = () => resolve(null);
      img.src = src;
    }),
  fonts: async (families) => {
    await Promise.all(families.flatMap((f) => [`16px ${f}`, `700 16px ${f}`]).map((f) => document.fonts.load(f).catch(() => [])));
  },
};
