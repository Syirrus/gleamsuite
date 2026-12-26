import { openDoor } from "./door.ts";
import { Servers } from "./servers.ts";
import { Vault } from "./vault.ts";

const secret = process.env.SYSADMIN_SECRET?.trim() ?? "";
if (secret.length < 24) {
  console.error("Sys:Admin does not start without SYSADMIN_SECRET. Set a long random text, the same as for GleamSuite: openssl rand -hex 32");
  process.exit(1);
}
const servers = new Servers(new Vault(process.env.SYSADMIN_FILE ?? "/data/servers.json", secret));
const port = Number(process.env.PORT ?? 8080);
const door = openDoor(servers, secret, (line) => console.error(line));
door.listen(port, () => console.log(`Sys:Admin is ready on port ${port}`));

// One lost connection to a server must not take the others with it.
process.on("uncaughtException", (err) => console.error(err));
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, () => {
    servers.close();
    door.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3_000).unref();
  });
}
