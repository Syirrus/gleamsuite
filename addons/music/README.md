# Music

An optional addon for GleamSuite. It plays your own music from a folder on your server, on your phone and your computer, with a library, covers and playlists.

**It only reads.** Your folder is connected read only, so nothing in it is ever changed, moved or deleted. It sends nothing to the internet.

## What it does

- **A library from the tags in your files:** albums, artists, songs, genres and a search that finds "Björk" by "bjork". Songs without tags are listed by their file names.
- **Covers** from the files, or from a picture in the album's folder: `cover`, `front`, `folder` or `album`, as JPG, PNG or WebP.
- **MP3, AAC and ALAC (M4A), FLAC, Ogg, Opus, WAV and AIFF.** Each file is sent as it is, in full quality. Nothing is converted.
- **An album that is there twice shows once.** Say you have it as FLAC and as MP3, in one folder or in two: you hear the copy that sounds best, and can choose the other on the album's page. Each person chooses for themselves. The rest of the library, such as Songs and the search, always goes by the best one. No file is changed or deleted.
- **It goes on while the phone is locked** and while you do something else in GleamSuite. Pause, next, previous and the place in the song are on the lock screen.
- **It goes on where you were.** The queue and the place in it are kept, so you can pause on the computer and play on the phone.
- **Playlists**, kept in GleamSuite and never in your music folder. They and the queue are each person's own; the library is the same for everyone who may use Music.
- **While you dictate** the music pauses, and goes on afterwards.

What it does not do yet: keep songs on the phone for when it is offline, look up missing covers, or play without the short gap between two songs. WMA, APE, WavPack, DSD and files with copy protection cannot be played, because browsers do not know them. Settings in Music says how many of those there are.

## Installing it

It runs in a container of its own. Both it and GleamSuite need the same secret, a long random text of your own: `openssl rand -hex 32`.

**With the source code:** add this to `.env`:

```bash
MUSIC_URL=http://music:8080
MUSIC_SECRET=put-the-secret-here
MUSIC_FOLDER=/path/to/your/music
# The number of the group that may read the folder: stat -c %g /path/to/your/music
MUSIC_GROUP=1000
```

```bash
docker compose --profile music up -d --build
```

**With the ready-made images:** in `docker-compose.images.yml`, remove the `#` from the `music` service at the bottom, put your folder there in front of `:/music:ro`, and set `MUSIC_URL` and `MUSIC_SECRET` as described there.

Then an admin switches it on in **Settings > Addons** and chooses who may use it. **Music** appears in the side menu for them, and for nobody else.

### On TrueNAS

The folder is the path of your dataset, such as `/mnt/tank/music:/music:ro`. The container runs as user 1000 and needs a group that may read the dataset. For most app datasets that is `apps`, number 568, which `group_add: ["568"]` gives it. If your dataset belongs to another group, use its number, or give `apps` the right to read in the dataset's permissions. Reading is enough.

## The first look

Music reads the whole folder once and shows what it has while it is at it. A large collection on hard disks can take a while. After that it looks every six hours and reads only what is new or changed. To see new music at once, choose **Look for new music** in its settings. Moving or renaming a file keeps it in your playlists.

When something is in the way, Music says so:

| It says | What helps |
| --- | --- |
| The folder with your music is not there | Check the path in front of `:/music:ro`. |
| The folder is there, but Music may not read it | Give the container a group that may: `group_add`, or `MUSIC_GROUP` in `.env`. |
| There is no music in the folder yet | The path is right, but no file of the kinds above is in it. |
| Reading your music went wrong | `docker compose logs music` says why. |

A disk that is not there for a moment does not empty your library: what was found before stays listed.

## Safety

- The container has no way to the internet, the database or your other files, and a file system it cannot write to, apart from its own index and covers.
- Only GleamSuite can ask it for anything. The key is made from the secret, which itself is never sent.
- Links inside the folder are not followed, so nothing outside it can be played.
- Files are read by a process of its own that is stopped when one of them keeps it busy. Covers are drawn anew before they reach a browser.
- **A locked phone** still gets the songs and covers that were waiting in the queue, so that the music goes on. It gets no other song, no list and no name. Signed out, it gets nothing.

Its volume holds the index and small covers only. You need no backup of it: it is read again from your music. Playlists are in GleamSuite's database and in its backup.

How it is built is in [the design](../../docs/design/music.md).
