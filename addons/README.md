# Addons

An addon adds something that not everyone needs. GleamSuite works the same without any.

| Addon | What it is for | What it needs |
| --- | --- | --- |
| [Sys:Admin](sys-admin/README.md) | Ask about your Linux servers, run commands after your yes, and get a notification when something is wrong | A container of its own, and servers it can reach with SSH |
| [Music](music/README.md) | Play your own music from a folder on your server, on your phone and your computer | A container of its own, and a folder with music that it may read |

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

## Music

**It can**

- play MP3, AAC, ALAC, FLAC, Ogg, Opus and WAV as they are, also while the phone is locked
- show your music by albums, artists, songs and genres, with covers, and search it
- keep playlists, and go on where you were on another device

**It cannot**

- change, move or delete a music file: the folder is connected read only
- reach the internet
- keep songs on the phone for when it is offline yet

[Set it up](music/README.md#installing-it)

## How addons work

- **Off until an admin says otherwise.** Install its container, then switch it on in **Settings > Addons** and choose who may use it. Nobody else sees a difference.
- **A container of its own.** It has no way to the database or to your files.
- **What it may do is agreed once.** If it brings tools for the assistant, an admin sees the list of them when switching it on. If an update brings other tools, it stands still until an admin agrees again.
- **Taking it away** is as simple: switch it off, and remove the container. Your files and chats stay.

Addons come with GleamSuite and are looked after with it. Addons by others cannot be installed yet. How they are built is in [the design](../docs/design/addons.md).
