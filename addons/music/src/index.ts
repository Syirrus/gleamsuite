import { mkdirSync } from "node:fs";
import path from "node:path";
import { Covers } from "./covers.ts";
import { openDoor } from "./door.ts";
import { Ears } from "./ears.ts";
import { Keeper } from "./keeper.ts";
import { Shelf } from "./shelf.ts";

const secret = process.env.MUSIC_SECRET?.trim() ?? "";
if (secret.length < 24) {
  console.error("Music does not start without MUSIC_SECRET. Set a long random text, the same as for GleamSuite: openssl rand -hex 32");
  process.exit(1);
}
const root = process.env.MUSIC_FOLDER ?? "/music";
const data = process.env.MUSIC_DATA ?? "/data";
const at = { root, index: path.join(data, "library.db"), covers: path.join(data, "covers") };
mkdirSync(at.covers, { recursive: true });
const shelf = new Shelf(at.index);
const log = (line: string) => console.error(line);
const keeper = new Keeper(shelf, at, log);
const ears = new Ears(path.join(data, "heard"), log);
const port = Number(process.env.PORT ?? 8080);
const door = openDoor({ shelf, covers: new Covers({ folder: at.covers }), keeper, ears, root, secret, log });
door.listen(port, () => {
  console.log(`Music is ready on port ${port}`);
  keeper.start();
});

for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, () => {
    keeper.close();
    ears.close();
    door.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 2_000).unref();
  });
}
