# Music

**Status: first version built, on a test branch. Offline songs and the assistant come later.**

The second [addon](addons.md). A folder with music on the server, played on the phone and the computer. No Plex beside it, and nothing about music in GleamSuite for those who do not switch it on.

## Three parts

| Part | Does | Place |
| --- | --- | --- |
| The container | Reads the folder, keeps the index and the covers, gives out songs in parts | `addons/music/` |
| GleamSuite's server | Who may use it, playlists, queue and place, passes songs and covers on | `apps/api/src/music.ts`, `routes/music.ts` |
| The browser | The player, the library, the queue | `apps/web/src/lib/music/`, `components/music/` |

It has no tools for the AI, so `addon.json` is all that an admin agrees to.

## The container

- **An index in SQLite**, made from the tags. A look compares size and time of each file and reads only what is new. Song ids stay when a file moves, so playlists keep them.
- **The look runs in a process of its own.** Tags and pictures come from anywhere. A file that hangs or breaks the reader ends that process; the next one goes on without it.
- **An empty or missing folder deletes nothing.** Otherwise a disk that is not there for a moment would cost the index.
- **Covers are drawn anew** in three sizes. Nothing but a plain JPEG made here leaves the container. Each has one colour that the screens take on, as far as text on it stays readable (`wash` in core).
- **Songs go out as they are**, in the parts the browser asks for. Nothing is converted.

## An album that is there twice

`copies.ts` finds files that hold the same song: the same disc and title, the same number, and lengths that are at most five seconds apart. The songs of one kind in one folder are a copy. Two albums of the same name and artist are one when at least half of the smaller one's songs are in the other. The copy with the best format is shown, and lacks nothing that another copy has.

The other files stay in the index, marked as not shown, so playlists that have them go on working. What someone chose is kept by GleamSuite (`music_copies`) and sent along when the album is asked for: the container knows no people.

## The player

One audio element outside of every screen, song after song. An iPhone lets an element go on in a pocket that a finger once started, and no other. That was tried on an iPhone with a test page before anything was built: MP3, AAC, FLAC and ALAC all changed to the next song while locked, with 0.3 to 0.7 seconds between them. Without a gap it takes other means, and those stop when the screen goes off.

- The lock screen gets title, artist, cover, place, previous and next. The buttons for 10 seconds are taken away, so that the ones for songs have their place. The line of the song is offered anew for each song, once it plays and has a length.
- The queue goes to the server a moment after a change, the place every 15 seconds. Another device goes on from there, paused.
- A song that cannot be played is left out, with a message. After four in a row it stops.

## Moving pictures

The usual way to a picture that follows the sound leads the sound through the browser's own mixer. On an iPhone that music stops when the screen goes off. So the server listens to the song beforehand, and the player needs nothing but the place in it. The audio element stays as it is.

| Part | Does | Place |
| --- | --- | --- |
| Listening | `ffmpeg` decodes the file; 48 parts of the sound, 30 times a second | `addons/music/src/sound.ts`, `light.ts` |
| Order | One song at a time, in a process of its own that gives way to all others; results kept up to 600 MB | `ears.ts`, `hearer.ts` |
| Reading it, and the colours of a cover | No browser, all tested | `packages/core/src/music-light.ts` |
| Drawing | Tunnel with the graphics chip (WebGL 2), the others with a pen | `apps/web/src/lib/music/light/` |

- **Off until someone chooses a picture, on each device by itself.** Off means that nothing is loaded or drawn.
- **Drawn only while the song plays and the picture is seen.** Paused, it stands still and costs nothing.
- **When a device cannot keep up,** it draws less sharply. If that does not help, it goes back to full sharpness.
- **The place in the song** is said by the audio element only now and then. In between a clock goes on, and is led back so slowly that nobody sees it.
- **Only the part of the scale that a song uses** fills the picture, so a lone cello does too. A song takes about one to three seconds the first time, about 0.5 MB for four minutes.
- `ffmpeg` opens the kinds of files that Music plays and nothing else, and follows no file that names other files.

## Words

| Part | Does | Place |
| --- | --- | --- |
| Reading them | LRC with a time for each line or word, plain text, limits | `packages/core/src/music-lyrics.ts` |
| Out of the files | Tags of all kinds, `.lrc` beside the song; both turned into LRC | `addons/music/src/lyrics.ts` |
| Order of the sources, LRCLIB | File with times, LRCLIB with times, then without | `apps/api/src/musicLyrics.ts`, table `music_lyrics` |
| Showing them | A list in place of the cover, or two lines over a moving picture | `components/music/Words.tsx`, `lib/music/light/verse.ts` |

- **No pretended times.** Words without times stand still. That is why they do not show over a picture.
- **LRCLIB is asked by GleamSuite's server,** off until an admin wants it, once for each song, and only when someone opens the words. The browser never talks to it. The container has no way out.
- **Only for the same recording:** at most three seconds longer or shorter, with names that are alike. Otherwise all lines would be late.
- **A locked phone gets no words.** Nobody can read them there.

## Sheet music

| Part | Does | Place |
| --- | --- | --- |
| Hearing notes | A small network, Basic Pitch, in plain WebAssembly on the processor | `addons/music/src/notes.ts`, `addons/music/model/` |
| Beat and bars | From the beginnings of the sounds, and from notes that come back | `notes.ts` |
| Writing | Places on the beat, key, sharps and flats, two staves, lengths, beams; no browser, all tested | `packages/core/src/music-notes.ts` |
| Drawing | Running, On paper, Keys | `apps/web/src/lib/music/light/score.ts` |

- **Off until an admin wants it,** because it is the most work that Music ever does: about 3 seconds for a minute of music on one core here. GleamSuite's server keeps the switch and refuses while it is off, so the browser has no way around it.
- **In the same line as the pictures:** one song at a time, in a process of its own that gives way to all others, kept afterwards, 30 minutes at most.
- **It does not pretend.** The player says that software wrote it down and that some of it is wrong. Notes below a chance of one half are faint and do not decide lengths or stems.
- **Notes light up when they sound,** not when the beat says so: the place on the page comes from the beats that were heard, so a song that drifts stays in time.
- **Words under the notes** come from the lines with times. Where only the line has one, its syllables are spread over it, so a word can be a little early or late.

## Missing covers and tags

Off until an admin switches it on. GleamSuite's server asks MusicBrainz and the Cover Art Archive; the container keeps having no way out.

| Part | Does | Place |
| --- | --- | --- |
| Rules | Whether a release is this album, and what of it goes where. No network, all tested | `packages/core/src/music-tags.ts` |
| The services | One question a second, fixed addresses, redirects only to archive.org, limits for size and time | `apps/api/src/musicBrainz.ts` |
| The work | One album after the other, what waits, taking back, lending it to the container | `apps/api/src/musicTags.ts`, table `music_tags` |
| The container | Shows it in place of the files' tags | `addons/music/src/fixes.ts`, `shelf.ts` |

- **An album is known by its songs and how long they last,** not by its name alone. "Beyond doubt" is: names alike, nine of ten songs found, and no length more than ten seconds off. Two albums from different years that fit equally well are for a person to tell apart.
- **Three kinds of change.** A gap is filled, another word is asked about, and the same in other letters or another genre is only shown when someone chooses by hand.
- **Kept with GleamSuite and lent to the container,** whose index can be thrown away at any time. Each change has the word of the file beside it. If the file says something else one day, the change does not count any more.
- **The files' own words stay in the index** (`was`), so taking back needs no new look at the files.
- **An album's id comes from its names.** When those change, what people listened to and the copies they chose go along to the new id.
- **An album is looked up once** (`mark`: its files and what they say). What was not found is tried again after 60 days, or when the files change.
- **A picture** in the file or its folder wins, unless someone chose the found one by hand.
- No AI: choosing between close matches turned out to be a matter of counting, and so nothing about the music goes to a model.
- **Choosing by hand does not hold the phone up.** The search goes on by itself on the server, and the screen asks every moment what is there by now. It goes before the library that is gone through by itself.
- **MusicBrainz takes about one question a second** from one address, whichever programs ask, and refuses all of them for a while after too many. Then nothing is asked until the time is over, longer each time up to 30 seconds, and half as fast for five minutes after that. The screen says how long it takes.

## A locked phone

GleamSuite can lock itself after a while, and then the server answers nothing. Music is the exception, because it has to go on in a pocket. A locked session gets three things: the songs in its own saved queue, the covers of those songs, and it may say how far it is. Everything else is refused, lists and names included. `apps/api/test/lock.test.ts` goes through every address, so another exception cannot come in unseen.

## Later

Songs kept on the phone, knowing a song by its sound (AcoustID, needs a free key and a program in the container), writing tags into the files as a separate choice, the assistant ("play something quiet"), and playing without a gap on the computer.
