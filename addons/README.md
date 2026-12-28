# Addons

An addon gives GleamSuite's assistant something more to work with than files. GleamSuite works the same without any.

| Addon | What it is for | What it needs |
| --- | --- | --- |
| [Sys:Admin](sys-admin/README.md) | Ask about your Linux servers, run commands after your yes, and get a notification when something is wrong | A container of its own, and servers it can reach with SSH |

## Sys:Admin

**It can**

- look at logs, services, disks, storage pools, memory, updates, containers and settings files, on up to 8 servers with one question
- run any shell command, also as administrator, after your yes to exactly that command
- take back what a command did to files, and bring back your way in when a command cut it off
- count a web server's log and make a spreadsheet with charts of it
- go by your own notes and the official documentation, and keep what worked as a skill
- check a server hourly, every 6 hours or daily, and tell you when a disk fills up, a service fails or it does not answer

**It cannot**

- run a command of its own without your yes
- get your passwords or keys: they stay in the addon's container
- look after Windows or macOS yet

[Set it up](sys-admin/README.md#installing-it)

## How addons work

- **Off until an admin says otherwise.** Install its container, then switch it on in **Settings > Addons** and choose who may use it. Nobody else sees a difference.
- **A container of its own.** It has no way to the database or to your files.
- **What it may do is agreed once.** An admin sees the list of its tools when switching it on. If an update brings other tools, it stands still until an admin agrees again.
- **Taking it away** is as simple: switch it off, and remove the container. Your files and chats stay.

Addons come with GleamSuite and are looked after with it. Addons by others cannot be installed yet. How they are built is in [the design](../docs/design/addons.md).
