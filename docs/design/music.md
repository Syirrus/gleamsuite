# Music

**Status: first version built, on a test branch. Offline songs, missing covers from the web and the assistant come later.**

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

## A locked phone

GleamSuite can lock itself after a while, and then the server answers nothing. Music is the exception, because it has to go on in a pocket. A locked session gets three things: the songs in its own saved queue, the covers of those songs, and it may say how far it is. Everything else is refused, lists and names included. `apps/api/test/lock.test.ts` goes through every address, so another exception cannot come in unseen.

## Later

Songs kept on the phone, covers from the web after a yes, the assistant ("play something quiet"), and playing without a gap on the computer.
