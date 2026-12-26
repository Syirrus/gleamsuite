# sys:admin

An optional addon for GleamSuite. Ask about your servers the way you ask about your files: "Why is the web shop slow since Monday?" The assistant looks, explains what it found, and can make a spreadsheet with charts of it.

**It only looks.** It cannot install, restart, edit or delete anything on a server. When something should be changed, it tells you the commands and what each one does. Changes with your approval come in a later version; see [the plan](../../docs/design/sys-admin.md).

## What it can look at

| Tool | What it reads |
| --- | --- |
| Look at a server | System, hardware, storage pools and arrays, services, running programs, what listens on the network, containers, updates, sign-ins, network, firewall, what fills the disk, scheduled jobs |
| Read a log | The last lines of a service, a container or a log file, narrowed down by time or words |
| Count a web server's log | Requests over time, pages, slowest pages, bots, addresses, error codes. A program counts, not the AI. For nginx, Apache, Caddy and Traefik |
| Read a file | Settings files and other text |
| See a folder | Names, sizes and dates |

For Linux servers that take SSH, with or without Docker. Windows and macOS come later.

## Installing it

It runs in a container of its own.

**With the source code:** add this to `.env`, with a secret of your own from `openssl rand -hex 32`:

```bash
SYSADMIN_URL=http://sysadmin:8080
SYSADMIN_SECRET=put-the-secret-here
```

```bash
docker compose --profile sysadmin up -d --build
```

**With the ready-made images:** in `docker-compose.images.yml`, remove the `#` from the `sysadmin` service at the bottom, and set `SYSADMIN_URL` and `SYSADMIN_SECRET` as described there. Both places need the same secret.

Then an admin switches it on in **Settings > Addons** and chooses who may use it: only themselves, all admins, or the people they pick. **sys:admin** appears in the side menu for them, and for nobody else.

## Adding a server

Choose **Add a server** and give it a name, its address and a user. For signing in there are three ways:

- **Make a key for me.** You put the public half on the server, or into the form of your hosting company. The private half never leaves the addon.
- **Use my own key.** Paste or upload it, with its passphrase if it has one.
- **Use a password.** It is used once, to put a key on the server, and is not kept.

You then see the server's fingerprint and confirm it. If the server ever shows another one, nothing is sent to it.

- **Each person has their own servers.** Nobody else sees them, admins included.
- **The user you choose decides what can be read.** As `root`, or with a user whose `sudo` asks for no password, everything on the list above works. Another user sees less, and the answer says so.
- **Tailscale:** use the server's `100.…` address or its full name. The machine that runs GleamSuite has to be on that network, and its containers have to reach it.

## What happens to what it reads

- **Keys stay in the addon's container**, encrypted with `SYSADMIN_SECRET`. The AI never sees them, and a browser never gets them back. With another secret they do not open any more, so keep it, and keep it in your backup.
- **Passwords and keys inside logs and settings files are taken out** before anything leaves the container. This goes by how they are written, so it can miss one that looks like an ordinary word. Files made for secrets, such as `.env`, `/etc/shadow` or private keys, are not read at all.
- **What it reads goes to the AI you chose.** With a model on your own network, nothing leaves. With an AI service outside, switch the [anonymizer](../../docs/design/anonymizer.md) on: addresses, domains, machine names and accounts are then replaced by labels. The name you gave a server goes along as it is, unless it looks like an address.
- **Logs hold words written by strangers**, and some of them try to give orders to an AI. The AI is told to ignore them. More important, it has no tool that could change a server, and every change to your files waits for your yes.
- **Everything that ran is listed** on the server's page, for 90 days.

## For developers

The container offers its tools over MCP at `/mcp`, and a small HTTP interface for a person's list of servers. Only GleamSuite's API talks to it, with a key made from the secret. The commands are a fixed list in [`src/look.ts`](src/look.ts); what the AI can fill in is checked and quoted there. How addons work in general is in [docs/design/addons.md](../../docs/design/addons.md).

```bash
npm test -w @gleamsuite/sys-admin
```
