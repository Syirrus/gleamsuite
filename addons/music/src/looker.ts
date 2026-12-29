import { readFile } from "node:fs/promises";
import { Covers, fits } from "./covers.ts";
import { NoMusic, look, order } from "./look.ts";
import { Shelf } from "./shelf.ts";

/* The process that looks through the folder. It is started for one look, tells how far it is, and ends. */

process.once("message", (o: { root: string; index: string; covers: string; bad: string[]; quick?: boolean; draw?: string }) => {
  const covers = new Covers({ folder: o.covers });
  if (o.draw) {
    // One picture that came from outside. If it breaks whatever opens it, only this process ends.
    readFile(o.draw)
      .then((bytes) => (fits(bytes) ? covers.make(bytes) : null))
      .then((made) => process.send?.({ made }), () => process.send?.({ made: null }))
      .finally(() => process.disconnect());
    return;
  }
  const shelf = new Shelf(o.index);
  const send = (m: object) => process.send?.(m);
  (o.quick ? order : look)({ root: o.root, shelf, covers, bad: o.bad, tell: (progress) => send({ progress }), reading: (path, on) => send({ path, on }) })
    .then((found) => send(found ? { found } : { ordered: true }), (err: unknown) => send(err instanceof NoMusic ? { no: err.why } : { failed: String((err as Error).stack ?? err) }))
    .finally(() => {
      shelf.close();
      process.disconnect();
      // A file that was given up on may still keep it busy.
      setTimeout(() => process.exit(0), 500).unref();
    });
});
process.on("disconnect", () => process.exit(0));
