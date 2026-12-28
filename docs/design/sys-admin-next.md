# Sys:Admin, what is still to come

**Status: round 1 is being built on the test branch. Live output, scheduled checks and several servers are done.** Five things round out [Sys:Admin](sys-admin.md): live output, scheduled checks, several servers in one question, macOS and Windows, and a list of addons. This says how each is built so that what works today keeps working.

## Two rounds

| Round | What | Why there |
| --- | --- | --- |
| 1 | Live output, scheduled checks, several servers, list of addons | They come beside what is there. If one fails, the rest goes on as today. |
| 2 | macOS, then Windows | Every script that runs on a server today is written for Linux. This touches the middle of the addon. |

Round 1 is tested and released before round 2 begins. So Mac and Windows cannot hold up a release for Linux, nor break it on the way.

## Rules for every part

1. **What there is now is tested first.** Undo, Stop, Face ID, skills, dictation and the keyboard are tried on a real server and phone before anything is added. Otherwise nobody knows which change broke something.
2. **One part at a time**, in commits of its own. All tests are green before the next one begins, and a part can be taken out again by itself.
3. **Each round has test images with a name of their own**, such as `test-addons-2`. `test-addons` stays as it is: going back means changing the name in the compose file.
4. **The database only gets new tables and columns.** So the images from before still start with it.
5. **The tools for the AI stay as they are.** With other tools an admin would have to agree again in Settings > Addons.
6. **What makes it safe is not touched in round 1:** the yes to exactly this command, Face ID, undo, the guard against locking yourself out, taking out passwords. Their tests must pass without being changed.
7. **A security review at the end of each round**, before the merge.

## Round 1

### 1. Live output

The last lines of a command show under it while it runs, with the time it has taken. Stop stays where it is.

- **How:** the addon keeps the last lines of a running command in memory. GleamSuite asks for them about once a second and shows them. The answer at the end comes the way it does today.
- **If it fails:** no lines are shown. The command, its answer and Undo do not depend on it.
- **Has to be right:** only whole lines, after passwords and keys are taken out by the same rules, and without the sudo password. The lines go to the screen only: they are not saved, and the AI gets the output once, at the end.
- **Known limit:** some programs write only in large pieces when nobody sits at a terminal. Then the lines come late, and the time shows that it still runs.
- **Tests:** a slow command shows its first lines before it ends; a secret in the middle of the output never shows; Stop in the middle; the app closed and opened again.

### 2. Scheduled checks

On a server's page you switch on **Watch this server**: hourly, every 6 hours or daily. It is off until you do. You are told when something is wrong, once, and again when it is over.

| Check | Told when |
| --- | --- |
| Answers | It did not answer twice in a row |
| Disk | A disk is over 90 % full |
| Storage pools and arrays | One is not healthy |
| Services | One has failed |
| Containers | One that ran has stopped, or starts over and over |
| Restart | One is needed to finish updates |

- **How:** a program compares, not the AI. So nothing goes to an AI service, it costs nothing, and it makes nothing up. It only looks. It never runs a command that changes something.
- **The notification** goes the way of all others. It says "A server needs a look" unless the device may show details. A tap opens what was found, with a button to ask about it.
- **If it fails:** it has a table and a clock of its own. Chats do not use either.
- **Has to be right:** no flood of messages; one GleamSuite server checks even when two run; no more tries after a refused key, or the server blocks the address; it stops when the addon is switched off or the person may not use it any more.
- **Known limits:** it sees what the server's account may see without a password. If the machine that runs GleamSuite is off, nobody checks. A server cannot report itself.
- **Tests:** each check with made-up answers, good, bad and unreadable; wrong twice is told once; over is told once; a restart in between.

### 3. Several servers in one question

"All servers" is there today, but the AI decides which ones it looks at, and can leave one out. New is that you can tick some of them, and that none is forgotten.

- **How:** when a look is for all, GleamSuite itself asks each chosen server, side by side. The AI calls one tool once. Of a server that does not answer, the answer says so.
- **Commands:** the card shows the command once with the servers below it. It runs on one server after the other and stops at the first where it fails, so a mistake does not reach all of them.
- **If it fails:** with one server chosen, everything goes the way it goes today, and old chats keep their server.
- **Has to be right:** a yes counts for exactly the servers on the card. Each keeps its own warnings, its own Undo and its own sudo password. The output of many servers has to fit into what a small model can read, so each gets a share.
- **Limit:** 8 servers at once to begin with.
- **Tests:** one of three does not answer; it fails on the second of three; undo on one only; a skill made for one server is not used on another.

### 4. List of addons

`addons/README.md` lists what there is, what it can do and what it cannot, how to install it and what it needs. README and website link to it. No program is changed. The website goes online with the release.

## Round 2

Today each server gets its scripts through `sh`, with the tools of Linux. Round 2 begins with a change that nobody sees: which scripts a server gets depends on its system. For Linux they stay letter for letter the same, and a test holds on to that. Only then come the others.

### 5. macOS

- **Signing in** works as for Linux, with Remote Login switched on in System Settings.
- **Looks are written anew:** a Mac has no `/proc`, no `systemctl` and no `journalctl`. It has `launchctl`, `vm_stat`, `log` and `diskutil`.
- **Commands** run as today, after a yes, also with sudo.
- **Undo** has to be written for the Mac's own `stat` and `cp`. Until its tests pass, the card says that nothing can be undone.
- **The guard** does not exist for a Mac at first. So commands that change the way in are refused there, not run without it.
- **Limit:** macOS keeps folders such as Desktop and Documents from programs that come in over SSH, unless that is allowed in its settings. The app says so instead of "empty".

### 6. Windows

- **For Windows 10, 11 and Server 2019 or newer** with the OpenSSH server switched on.
- **Everything is written anew in PowerShell:** the looks, the list of risky commands, the way a key is put there. Keys of administrators belong in another file than those of other users.
- **Commands** run after a yes. All that is not known to only read takes Face ID.
- **No undo and no guard at first.** The card says so, and commands that change the way in are refused.
- **There is no sudo:** what an account may do is settled when it signs in.

### How round 2 is tested

GitHub lends real Mac and Windows machines for tests, free for a public repository. Each push to the test branch signs in to them over SSH and runs every look and a few harmless commands. Before the release somebody still has to try it on a computer of their own.

## Left out on purpose

- **Checks that repair something by themselves.** Nothing changes without a yes.
- **Checks by the AI.** They would cost time and money every hour, and could make things up.
- **Running on all servers at the same time.** One after the other is slower and safer.

## When a round is done

1. Every test passes, the old ones unchanged.
2. Phone and web are tried in a browser, light and dark.
3. The security review is done and its findings are fixed.
4. The person has tried it on their own servers.
5. Only then is it merged, after a yes.
