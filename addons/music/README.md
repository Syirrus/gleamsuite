# Music

An optional addon for GleamSuite. It plays your own music from a folder on your server, on your phone and your computer, with a library, covers and playlists.

**It only reads.** Your folder is connected read only, so nothing in it is ever changed, moved or deleted. The container has no way to the internet. If an admin wants it, GleamSuite looks up missing covers and tags; that is off at first.

## What it does

- **A library from the tags in your files:** albums, artists, songs, genres and a search that finds "Björk" by "bjork". Songs without tags are listed by their file names.
- **Covers** from the files, or from a picture in the album's folder: `cover`, `front`, `folder` or `album`, as JPG, PNG or WebP.
- **MP3, AAC and ALAC (M4A), FLAC, Ogg, Opus, WAV and AIFF.** Each file is sent as it is, in full quality. Nothing is converted.
- **An album that is there twice shows once.** Say you have it as FLAC and as MP3, in one folder or in two: you hear the copy that sounds best, and can choose the other on the album's page. Each person chooses for themselves. The rest of the library, such as Songs and the search, always goes by the best one. No file is changed or deleted.
- **Missing covers and tags** can be looked up, if an admin switches that on. See below.
- **It goes on while the phone is locked** and while you do something else in GleamSuite. Pause, next, previous and the place in the song are on the lock screen.
- **It goes on where you were.** The queue and the place in it are kept, so you can pause on the computer and play on the phone.
- **Playlists**, kept in GleamSuite and never in your music folder. They and the queue are each person's own; the library is the same for everyone who may use Music.
- **Moving pictures** that follow the song, in the colours of its cover: Tunnel, Aurora, Ridges, Halo and Bars. Tap the stars at the top of the large player. Tap the picture to see it alone. They are off at first and set for each device, because they take battery; off means that nothing is drawn. The first time a song is seen, the server listens to it for a few seconds.
- **The words of a song, in time with it.** Tap the microphone beside the title: the line that is sung stands out, and a tap on a line goes there. With a moving picture on, the line is written over it. They come from the file's tags or from an `.lrc` file beside it with the same name. For songs that have none, an admin can switch on looking them up. Words without times are shown as plain text, because nobody knows when they are sung.
- **Sheet music that follows the song:** Running, On paper, or Keys that fall on a keyboard, with the words under the notes. An admin has to switch it on first. See below.
- **While you dictate** the music pauses, and goes on afterwards.

What it does not do yet: keep songs on the phone for when it is offline, know a song by its sound, or play without the short gap between two songs. WMA, APE, WavPack, DSD and files with copy protection cannot be played, because browsers do not know them. Settings in Music says how many of those there are.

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

## Missing covers and tags

An admin switches on **Look up what is missing** in Music's settings. GleamSuite then goes through the albums that lack a cover, a year, a genre, track numbers or names, a few seconds for each, and asks two free services: [MusicBrainz](https://musicbrainz.org) for the tags and the [Cover Art Archive](https://coverartarchive.org) for the covers.

- **By itself it only fills gaps, and only when it is beyond doubt:** the names fit, and at least nine of ten songs are on that album and last as long. A concert or another version does not pass for the album.
- **Everything else waits for you** under "To look at": albums that are only likely, and tags that say something else than your files. Say yes or no, or look at the others it found.
- **For any album:** open it, tap the three dots and **Cover and tags**. Search by other names if nothing fits, and choose what to take.
- **All of it can be taken back,** for one album or for everything.
- **Your files stay as they are.** What was found is kept in GleamSuite, so other players do not see it. When you change a tag in a file later, the file counts.
- **What the services see:** the names of albums and artists, the address of your server, and that GleamSuite asks, with its version and project page. Only when the tags name no album or no artist, that is the name of their folder and of the one above it. Never your music, song names or who listens. The covers you see come through GleamSuite, not from them.

No AI takes part in it. Albums with no useful names in the tags or the folders are not found; search for those by hand.

## Words of songs

An admin switches on **Look up the words of songs** in Music's settings. It is off at first. When someone opens the words of a song whose file has none with times, GleamSuite asks [LRCLIB](https://lrclib.net), a free collection kept by volunteers.

- **What it sees:** title, artist, album and length of that song, and the address of your server. Never your music, or who listens.
- **It must be the same recording:** the names have to fit, and the length by three seconds. Otherwise the words would come at the wrong time.
- **Each song is asked about once.** What was found is kept in GleamSuite. What was not found is tried again after 30 days.
- Some words are missing or have mistakes. Words in your own files always come first.

## Sheet music

An admin switches on **Write down the notes of songs** in Music's settings. It is off at first, because it is work for the server: some seconds for each minute of music, depending on the processor. That happens once for each song, only when someone opens its sheet music, and for the song after it. Choose Running, On paper or Keys under the stars of the large player.

- **It is written down from the sound alone, by software, so some of it is wrong.** A piano or a guitar alone comes out well. In a loud band it finds much of the tune and the bass and misses many chords. Drums are not written.
- **Faint notes** are those it was not sure of.
- **The beat** can come out twice as fast or half as fast as it is meant. The notes still come at the right time.
- **Songs of up to 20 minutes.** Those need up to about 600 MB of memory; `mem_limit: 1g` in the compose file leaves room for that.
- Nothing leaves your server.

The notes are heard by [Basic Pitch](https://github.com/spotify/basic-pitch) by Spotify (Apache 2.0, in `model/`), run by [ONNX Runtime](https://onnxruntime.ai) (MIT). The signs are from the font [Bravura](https://github.com/steinbergmedia/bravura) by Steinberg (SIL Open Font License).

## Safety

- The container has no way to the internet, the database or your other files, and a file system it cannot write to, apart from its own index and covers.
- Found covers are given to it by GleamSuite, and drawn anew in a process of its own before they are shown in the library. Only the admin who chooses one sees it as it came.
- Only GleamSuite can ask it for anything. The key is made from the secret, which itself is never sent.
- To draw the moving pictures, songs are opened by `ffmpeg`, one at a time, in a process of its own with low priority.
- Links inside the folder are not followed, so nothing outside it can be played.
- Files are read by a process of its own that is stopped when one of them keeps it busy. Covers are drawn anew before they reach a browser.
- **A locked phone** still gets the songs and covers that were waiting in the queue, so that the music goes on. It gets no other song, no list and no name. Signed out, it gets nothing, and a song that is playing ends.

Its volume holds the index, small covers and what it found out by listening to songs (600 MB at most). You need no backup of it: it is read again from your music. Playlists, and the tags that were looked up, are in GleamSuite's database and in its backup.

How it is built is in [the design](../../docs/design/music.md).
