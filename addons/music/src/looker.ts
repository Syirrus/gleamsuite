import { Covers } from "./covers.ts";
import { NoMusic, look } from "./look.ts";
import { Shelf } from "./shelf.ts";

/* The process that looks through the folder. It is started for one look, tells how far it is, and ends. */

process.once("message", (o: { root: string; index: string; covers: string; bad: string[] }) => {
  const shelf = new Shelf(o.index);
  const send = (m: object) => process.send?.(m);
  look({ root: o.root, shelf, covers: new Covers({ folder: o.covers }), bad: o.bad, tell: (progress) => send({ progress }), reading: (path, on) => send({ path, on }) })
    .then((found) => send({ found }), (err: unknown) => send(err instanceof NoMusic ? { no: err.why } : { failed: String((err as Error).stack ?? err) }))
    .finally(() => {
      shelf.close();
      process.disconnect();
      // A file that was given up on may still keep it busy.
      setTimeout(() => process.exit(0), 500).unref();
    });
});
process.on("disconnect", () => process.exit(0));
