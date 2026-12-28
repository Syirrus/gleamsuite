# Sys:Admin

An optional addon for GleamSuite. Ask about your servers the way you ask about your files: "Why is the web shop slow since Monday?" The assistant looks, explains what it found, and can make a spreadsheet with charts of it.

**Looking happens by itself. Everything else waits for your yes.** Say what you want in plain words, and the assistant writes the command. You see it word for word before it runs.

## What it can look at

| Tool | What it reads |
| --- | --- |
| Look at a server | System, hardware, storage pools and arrays, services, running programs, what listens on the network, containers, updates, sign-ins, network, firewall, what fills the disk, scheduled jobs |
| Read a log | The last lines of a service, a container or a log file, narrowed down by time or words |
| Count a web server's log | Requests over time, pages, slowest pages, bots, addresses, error codes. A program counts, not the AI. For nginx, Apache, Caddy and Traefik |
| Read a file | Settings files and other text |
| See a folder | Names, sizes and dates |

For Linux servers that take SSH, with or without Docker. Windows and macOS come later.

## Running commands

"Update the packages", "show me what is in /mnt/data", "why can the backup not reach the other server": for anything the list above does not cover, the assistant writes a shell command and asks.

- **The card shows all of it:** the exact command, the server, the user it runs as, and what it is for. What runs is what you saw, once. Commands with characters that cannot be seen are refused.
- **It warns** when a command can delete files, stop services, change who may sign in, or cut off your way in. It knows the usual dangers, not every one, so read the command.
- **What the AI says about a command stands below it, marked as the AI's words.** It can be wrong, or have been talked into it by a text it read. Go by the command itself. One that hides what it runs, such as with quotes inside a word, takes Face ID as well.
- **If you stop a command while it runs,** it stays in the answer and in the list on the server's page, because a part of it may be done. Its Undo appears there as soon as the server knows what changed.
- **Several steps are shown together.** They run in order and stop at the first that fails.
- **Sudo:** if it wants a password, you type it on the card. It goes to the addon's container, never to the AI, the chat or a log. The container keeps it in memory and forgets it 15 minutes after its last use.
- **Another system behind your server:** the command may use `ssh` from there, if your server can sign in to it with a key and knows its host key. A password for the other system cannot be typed in. The other way is to add that system as a server of its own.
- **While it runs**, the chat shows its last lines and the time it has taken. Passwords and keys are taken out first. The AI gets the output once, at the end. Some programs write in large pieces when nobody sits at a terminal; then the lines come late.
- **Afterwards**, tap **Output** under the answer to read what the commands wrote, as a terminal would show it. It comes from the server itself, so you can check what the AI made of it. Under "What ran here" on the server's page it stands with each command. GleamSuite keeps up to 100,000 characters of a command, without passwords and keys, for 90 days, or until the chat is deleted from the trash or the server is removed. Of a command that you stopped nothing is kept.
- **A command may take 10 minutes at most.** Nobody can type anything while it runs, so editors and installers with questions do not work.
- **Undo for files.** The files and small folders that a command names are copied on that server before it runs. If it changed, deleted or made one of them, the answer has an Undo button, and so has the list on the server's page, for 30 days. If a file was changed again since, Undo asks first. Not covered:
  - files over 2 MB, and more than 160 files or 8 MB in one command;
  - files that a command changes without naming them, such as those of a package it installs or a script it runs;
  - everything that is not a file: services, containers, storage pools, databases. Make a snapshot before anything large.
- **You are not locked out.** After a command that changes SSH, the firewall, the network or accounts, Sys:Admin signs in once more over a new connection. If that fails, or sudo does not work any more, the server puts its settings back by itself. This takes about two minutes and needs nobody to reach it. It looks from where Sys:Admin runs: whether other computers still get in is not checked. It knows the usual programs and files, and cannot see a change that a script hides.
- **Deleting, users, SSH, the firewall, switching off and programs straight from the internet** also take Face ID, a fingerprint or your GleamSuite password. The server checks this, not only the screen. Once confirmed, it is not asked again for five minutes.
- **Undo only writes where the file was.** If somebody else on that server swapped the folder for another one since, Undo refuses.
- **Not brought back by itself:** a VPN such as Tailscale or WireGuard that a command switches off, and removed packages such as the SSH server, sudo or Tailscale. The card says so. If that is your only way in, have another one ready first.
- Copies stay on the server they are from: in `/var/lib/sys-admin` for commands as administrator, and in `~/.local/state/sys-admin` otherwise. Only that account can read them. The AI never gets them. Older ones are deleted with the next command after 30 days; delete the folder if you remove the server from Sys:Admin.

## Removing a server

Swipe it to the left in the list, or tap the three dots beside it. Sys:Admin asks first, then forgets its key, its address and the list of what ran there. Nothing changes on the server, and your chats stay.

## Several servers in one question

Tap the server's name in the message box, then **Choose several**, and tick up to 8. That chat is then about all of them.

- **Every one is asked.** GleamSuite itself goes to each server, side by side. The AI only says once what to look at. It can still go deeper on a single one.
- **What is missing is said.** If a server does not answer, or was left out, that stands under the answer, whatever the AI writes.
- **A command needs one yes** for exactly the servers on the card. It runs on one after the other and stops at the first where it fails, so a mistake does not reach all of them.
- **Each server keeps its own** warnings, sudo password and Undo.
- **Any server** is the choice when you name the server in your question: the AI works out which one you mean.

## Watching a server

Switch on **Watch this server** on its page. Sys:Admin then looks hourly, every 6 hours or daily, and GleamSuite sends a notification when something is wrong.

| Looks at | Tells you when |
| --- | --- |
| Whether it answers | It did not, twice in a row. The second try comes after 5 minutes. |
| Disks | One is over 90% full. Those that are read-only do not count. |
| Pools and arrays (ZFS, mdadm, Btrfs) | One is not healthy, or a ZFS pool is over 90% full |
| Services | One has failed |
| Containers | One that ran the last two times has stopped, or one starts over and over |
| Restart | One is needed to finish updates |

- **You are told once**, and once more when it is over. What comes and goes all day is told three times, then only the server's page shows it.
- **Ignore this** keeps one problem quiet: no notification, and the server is not shown in red for it. It stands below the others with **Watch again**. You hear of it again when a disk or pool is 5 points fuller, when a pool or container is in another state, or when it was over and comes back. That a server does not answer or refuses the key cannot be ignored.
- **No AI takes part.** A program compares with the look before. Nothing on the server is changed.
- **The notification says "A server needs a look".** The server's name and the trouble only stand in it on devices where you allowed that under Notifications.
- **If the server refuses the key** or shows another fingerprint, the checks stop, so that it does not block the address. **Try again** on its page starts them again.
- **What the account cannot see is not checked.** The page says what that is. Docker, for example, often needs an administrator. A Docker that you stopped is not asked either, because that could start it again.
- If the machine that runs GleamSuite is off, nobody checks. A server that runs GleamSuite itself cannot report that it is down.

## What it goes by

On the start page of Sys:Admin, **What it goes by** says where commands come from. In this order:

1. **Your documentation.** Choose a folder in your Drive with notes, manuals, scripts or settings files. Folders inside it count too. It reads documents, spreadsheets, slides, PDFs with text, Markdown and other plain text, up to 400 files, the newest first.
2. **Saved research.** Web pages kept in your Re:Search topics. They stay out unless you attach a topic to your question, with @ or the + button. If you want them looked at for every question, switch on **Saved research** here or in the options of a chat. Only pages about the subject of your question are used then.
3. **The web**, when it is switched on: official documentation for the version you have, then forums and issue lists, which count only as a hint.

- **The app looks, not only the AI.** For each question it finds the passages that fit and gives them to the AI, so this works with small models too. Nothing else in the folder goes along. The AI can look again in other words.
- **You see where a command is from.** The card names the file or page, and says so when it is a forum. It names only what was really read. Below the answer stands what it went by; a tap opens it.
- **A note is not a server.** When an answer names something that only stands in your documentation, the app says so, because it may be different by now.
- **Passwords and keys are taken out** of the passages, by the same rules as in logs, with the same limits. Better keep them out of your notes.
- **An AI service outside your network** reads the folder only if you chose it while using such a service, or allow it again. With the anonymizer on, only files that you looked through go along.
- **A web search is checked against the files it was given.** If it would carry a name, a number or a folder of yours such as `/mnt/tank/backup` out of them, you are asked first.

### Skills

The first time, the assistant may have to look things up and try more than once: how do I hand a link to MeTube on this server? When it then worked, it offers to remember how. A skill is a short text: when to use it, the commands, how to see that it is finished.

- **It is made of the commands that ran**, not of what the AI remembers. What changes each time, such as a link, becomes a blank: `{LINK}`.
- **Nothing is kept without your tap on Keep.** You can read and change every word first. "Not now" throws it away.
- **It is offered only when something had to be found out** and a command showed that it worked. A simple question brings no card.
- **Next time the app finds the skill by your words**, gives it to the AI, and the answer names it. "Do this without a skill" works too. Every command still waits for your yes.
- **When a skill stops working**, the assistant finds out how it is done now and offers to update the one you have, so there are not five for the same thing.
- **The list is on the start page.** Change a skill there, switch it off or delete it. It says which did not work the last time and which were not used for two months.
- **They are yours alone**, also when others use Sys:Admin. Passwords and keys in a command are taken out; if one is needed for it to work, there is no skill. An AI service outside your network gets skills that were made with an AI inside only after you allow it.

### Within one chat

The assistant knows what ran earlier in the same chat: the command, whether it worked, failed or was refused, and the output, long ones shortened. So "is it finished?" does not begin from nothing. This stays with the chat and goes when you delete it.

### Guides

For some systems Sys:Admin brings a short guide of its own: how the system works, its commands, and what never to do there. It is used by itself when a server is such a system, and the server's page names it. TrueNAS 24.10 and newer is the first. For all that is not in the guide, switch on **The web**, and it reads the official documentation for the version your server has.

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

Then an admin switches it on in **Settings > Addons** and chooses who may use it: only themselves, all admins, or the people they pick. **Sys:Admin** appears in the side menu for them, and for nobody else.

## Adding a server

Choose **Add a server** and give it a name, its address and a user. For signing in there are three ways:

- **Make a key for me.** You put the public half on the server, or into the form of your hosting company. The private half never leaves the addon.
- **Use my own key.** Paste or upload it, with its passphrase if it has one.
- **Use a password.** It is used once, to put a key on the server, and is not kept.

You then see the server's fingerprint and confirm it. If the server ever shows another one, nothing is sent to it.

- **Each person has their own servers.** Nobody else sees them, admins included.
- **The user you choose decides what can be read.** As `root`, or with a user whose `sudo` asks for no password, everything on the list above works by itself. With another user it sees less, says so, and can ask to run a command with sudo.
- **Tailscale:** use the server's `100.…` address or its full name. The machine that runs GleamSuite has to be on that network, and its containers have to reach it.

## What happens to what it reads

- **Keys stay in the addon's container**, encrypted with `SYSADMIN_SECRET`. The AI never sees them, and a browser never gets them back. With another secret they do not open any more, so keep it, and keep it in your backup.
- **Passwords and keys inside logs and settings files are taken out** before anything leaves the container. This goes by how they are written, so it can miss one that looks like an ordinary word. Files made for secrets, such as `.env`, `/etc/shadow` or private keys, are not read at all, and neither are copies of them such as `.env.bak`. Files over 2 MB are only read as logs.
- **What it reads goes to the AI you chose.** With a model on your own network, nothing leaves. With an AI service outside, switch the [anonymizer](../../docs/design/anonymizer.md) on: addresses, domains, machine names and accounts are then replaced by labels. The name you gave a server goes along as it is, unless it looks like an address.
- **Logs hold words written by strangers**, and some of them try to give orders to an AI. The AI is told to ignore them. More important, no command runs and no file of yours changes without your yes. Think twice about a command that you did not expect.
- **What a command writes goes to the AI too.** Passwords and keys in it are taken out as in logs, with the same limits, so do not let it print a file that holds secrets.
- **Everything that ran is listed** on the server's page, for 90 days.

## For developers

The container offers its tools over MCP at `/mcp`, and a small HTTP interface for a person's list of servers. Only GleamSuite's API talks to it, with a key made from the secret. The commands are a fixed list in [`src/look.ts`](src/look.ts); what the AI can fill in is checked and quoted there. How addons work in general is in [docs/design/addons.md](../../docs/design/addons.md).

```bash
npm test -w @gleamsuite/sys-admin
```
