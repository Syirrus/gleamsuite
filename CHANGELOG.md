# Changelog

What changed in each version, newest first. The version an install runs is shown at the bottom of Settings.

## 0.10.0

- **Addons.** An addon adds something that not everyone needs. An admin switches it on in Settings › Addons and chooses who may use it. Each runs in a container of its own and is off until you install it.
- **Sys:Admin, the first addon.** Ask about your Linux servers: "Why is the shop slow since Monday?" The assistant looks at logs, services, disks and containers over SSH, explains what it finds and makes a spreadsheet with charts. See [its README](addons/sys-admin/README.md).
  - **It runs commands after your yes.** Say what you want, and it writes the command. You see it word for word, with the server, the user and a warning when it can delete or cut off something. It runs once you tap Run, and only that. Several steps are shown together and stop at the first that fails.
  - **Undo.** The files a command names are copied on the server first. If it changed or deleted one, tap Undo under the answer or on the server's page to put it back.
  - **You are not locked out.** After a change to SSH, the firewall, the network or accounts it signs in once more. If that fails, the server takes the change back by itself.
  - **Deleting, users, the firewall and the like take Face ID**, a fingerprint or your password. So does a command that hides what it runs.
  - **You see what a command writes while it runs**, and how long it has been at it. Passwords and keys are taken out before that, and only the screen gets it.
  - **Read what the commands wrote.** Tap Output under an answer to see it as a terminal would show it, straight from the server. So you can check what the AI made of it.
  - **One question for several servers.** Tick up to 8 with "Choose several", and GleamSuite asks each of them itself. If one could not be reached or was left out, you are told, whatever the AI writes. A command shows once with the servers below it, needs one yes, runs on one after the other and stops at the first where it fails. Undo and the sudo password stay separate for each.
  - **It can watch a server.** Switch on "Watch this server" on its page, hourly, every 6 hours or daily. You get a notification when it does not answer, a disk or pool is over 90% full, a pool or array is not healthy, a service failed, a container stopped or starts over and over, or a restart is needed. You are told once, and once more when it is over. No AI takes part in this. What does not matter to you is quiet after "Ignore this", until it gets worse or comes back.
  - **Remove a server** with a swipe to the left or with the three dots beside it. It asks first, because the key is gone for good.
  - A command that you stop while it runs stays in the answer, with its Undo.
  - Sudo works too. Its password goes from the card straight to Sys:Admin, never to the AI, and is forgotten 15 minutes after its last use.
  - What it could not see, the app says itself, above the answer. An answer that names containers, images or services which no server said is thrown away and written again; if they are still in it, they are marked as maybe made up.
  - It knows the processor, memory, disks, graphics card and temperatures, and the health of ZFS pools and arrays.
  - **It goes by your documentation.** Choose a folder in Drive with your notes and manuals under "What it goes by". For each question the app finds the parts that fit and gives them to the AI. Then comes official documentation on the web, and forums only as a hint. Pages kept in your Re:Search topics stay out unless you attach a topic or switch on "Saved research", and then only pages about the subject of your question are used. The card shows which file or page a command is from, and the answer lists what it went by.
  - **It knows TrueNAS.** It sees which version a server runs and gets a short guide for it: restart and update apps through TrueNAS and not behind its back, no `apt`, no editing of files that TrueNAS writes itself, what a healthy pool looks like. With the web switched on, it reads the official documentation for that version for everything else. The server's page shows the guide.
  - **It learns how things are done on your servers.** When something took finding out and then worked, it offers to remember how, as a skill made of the commands that ran. Tap Keep, and the next time it begins with those. When one stops working, it finds out anew and offers to update it. Read, change, switch off or delete them under "Skills".
  - **It remembers what it did in a chat:** which commands ran, what they said, what failed and what you refused. "Is it finished?" no longer starts from nothing.
  - Otherwise a chat about servers knows nothing of your Drive except what you add with @ or attach, also with a model on your own network.
- **Music, the second addon.** It plays your own music from a folder on your server, on the phone and the computer. See [its README](addons/music/README.md).
  - A library by albums, artists, songs and genres, with covers and a search. New music is found by itself every six hours.
  - A slim bar while something plays. Tap it, and the cover grows to fill the screen. Swipe it down to go back, or to the side for another song.
  - It goes on while the phone is locked, with the cover and buttons on the lock screen, and pauses while you dictate.
  - A queue whose order you can change, and playlists. The queue and the place in a song move with you to another device.
  - An album that lies there twice, for example as FLAC and as MP3, shows once with the copy that sounds best. Tap the other one on its page to hear that instead. No file is changed.
  - It counts the length of songs whose files do not say it, so that the times are right and you can move along a song on the lock screen.
  - **Missing covers and tags, looked up for free.** Switch it on in Music's settings, and GleamSuite fills in covers, years, genres and names from MusicBrainz and the Cover Art Archive when an album fits beyond doubt. The rest waits for your yes. Everything can be taken back, and your files are never changed. The services see the names of albums and artists, or of the folder when files have no tags.
  - **Moving pictures that follow the song:** Tunnel, Aurora, Ridges, Halo and Bars, in the colours of the cover. Tap the stars in the large player, and tap the picture to see it alone. The tunnel can also fly behind the others. Off at first and chosen on each device. When off or paused, nothing is drawn.
  - **Words in time with the song.** Tap the microphone beside the title. They come from your files or an `.lrc` file beside them. An admin can switch on looking up the rest at LRCLIB, for free; it then sees title, artist, album and length of a song. Off at first.
  - **Sheet music that follows the song,** with the words under the notes: running past, on the pages of a book, or falling on a keyboard. Your server listens to a song and writes down what it hears, so some notes are wrong; those it was unsure of are faint. An admin switches it on in Music's settings.
  - It only reads your folder, and its container has no way to the internet.
- **Games, pages and tools in Re:Search.** Ask for a game, a quiz, a calculator, a dashboard or a calculation in Python, and it runs beside the chat, on the phone over it.
  - Say what should be different, and it changes. Every version stays. Whoever wants to, can read the code and change it by hand.
  - A new program with a mistake goes back to the assistant once by itself. After that, "Fix it" is one tap.
  - Eight programs to begin with are on the start page and in a new chat in the app.
  - Save it to Drive, share it with a link, or download it as one `.html` file that opens anywhere. In Drive, pages and Python programs open and run, and "Change it in Re:Search" goes on with them.
  - Tailwind CSS, three.js, Chart.js, D3, Matter.js and React are built in, and NumPy, pandas, Matplotlib and SymPy for Python. All come from your own GleamSuite.
  - Programs run only in your browser, cut off from your account and the internet, and never on the server. An admin can switch this off in Settings › AI.
- **Charts, made anew.** One kind of chart in Docs, Sheets and Slides, drawn by GleamSuite in the colours of the page. There are ten kinds, among them stacked and sideways bars, bars with a line, a ring and one large number.
  - Make one bar stand out, add the average or a goal, and let the title count: "{top} was the best month" always names the right one.
  - The assistant picks the kind and the title. The numbers come straight from the cells, never from the AI. Change a chart by asking: "make it cleaner", "highlight Q3", "show the average".
  - In Sheets a chart moves when a number changes. With Reduce Motion on, nothing moves anywhere.
  - Excel files carry charts in both directions.
- **Charts on slides.** Add one from a spreadsheet, from a table on the slide, or type the numbers.
  - When the spreadsheet changes, the chart shows **Update**. One click brings the new numbers in.
  - While you present, bars grow and lines are drawn, or one step comes with each click. When the next slide shows the same things in another way, the chart changes into it.
  - PowerPoint files get real charts with their numbers and animations, and fades and slide-ins too. Opening a PowerPoint file brings its charts along. If your charts go on from slide to slide, you choose between charts you can edit in PowerPoint and shapes that fly there.
- **Charts in documents.** Add one from a spreadsheet, from a table in the text, or type the numbers. Text can run beside it.
  - Each chart grows once, when you first scroll to it. On paper and in a PDF it is simply there.
  - When the spreadsheet changes, the chart shows **Update**, as on slides.
  - Word files get real charts, and opening a Word file brings its charts along. If something has no counterpart, you are told.
  - The assistant can do it for you: "put a chart of this table below it", "make it a line and highlight June".
- **Templates that show what is possible.** Sales results and Survey results are decks whose charts grow and rearrange themselves; Sales dashboard and Savings goal are spreadsheets whose charts follow the numbers; Monthly report and Proposal are documents with charts in the text. Monthly budget, Pitch deck and Status update got charts as well.
  - Every template shows a small picture of what you get. Point at one that moves, and it does.
  - The assistant knows them: ask "what can I make?" or "start me a sales deck with growing charts".
- **No blank screen after a tap on a notification.** When GleamSuite does not answer at once, for example because the phone just woke up and Tailscale did not yet, the app shows "Connecting" after a moment, keeps trying by itself and opens as soon as there is an answer. A tap also leads to the right page when the app was closed.
- **The anonymizer keeps web results apart from your files.** A word you took off the list came back as a label when a search result happened to have it, with a note about hidden names above the answer while “Hidden in this chat” said 0. Now it stays off. Where a word still on your list comes up in a search result, the note shows only if that word is in the answer.
- **Settings shows the exact build** below the version, on the web and in the phone app, for admins. When the page, the server and Sys:Admin are not from the same build, it says which one is older and what to do.
- **Delete files in the phone app.** Swipe a file or a folder in Drive to the left, as you do with chats. A short swipe shows the button, a long one deletes at once, and Undo brings back all that went one after another. Drive has a **Trash** view now, to restore something later or delete it forever.
- **The anonymizer knows IP addresses and host names**, and keys that stand in a text.
- **Re:Search on the web looks like Sys:Admin and is one page to read.** Each question is a heading with its answer below it, and earlier answers stay open instead of folding away.
  - The tabs are gone. Topics are on the start page and under Re:Search in the side menu, with a dot on those still at work. Each has its own address, so Back and a reload bring you where you were.
  - Links to sources carry a number. Click it to see that source in the list at the side.
  - The message box is always at the bottom. A new question moves to the top and its answer fills the page below it.
  - Quick or Research can be chosen for every question, also in the middle of a topic.
- **Documents, spreadsheets and presentations open even when `PUBLIC_WS_URL` is wrong or out of reach.** Everything else worked, but files stayed empty with "This takes longer than usual". The web app now carries their live connection itself, at the address you opened, as a second way in. Port 4000 no longer has to be reachable from phones. If neither way works, the screen names the address that does not answer.
- "No server was looked at" no longer stands above an answer that only saves a conversation as a document. Once you decided on a change, the answer does not ask you to approve it any more.
- A web search is also stopped when it would carry the path of a folder of yours out of a file, such as `/mnt/tank/backup`.
- After a fact check in which you marked a sentence as right, the next question in that topic failed with “verdicts: Invalid input”, and so did “Rewrite the answer”.
- In the fact check, the source beside a sentence could slide over “Done checking?” below it.
- On Re:Search, the Stop button ran over the edge of the message box.
- In the app, you can attach a Re:Search topic to a message, with @ or the + button.
- Your own messages in the app have a soft shadow.
- In the app, a line in the accent colour could stand at both edges of a chat after typing.
- On an iPhone, the whole app could be out of view while the keyboard was open, so you could not see what you typed.
- In the phone app, what you dictated could end up beside and above the message box instead of in it, when the box had been open just before you tapped the microphone.
- When Face ID cannot open the app because the server has another address in `PUBLIC_WEB_URL`, the lock says so instead of only asking for the password.
- **Security: HTML pages from Drive can no longer call out.** No browser asks a page's policy about calls between browsers (WebRTC), so a page made for it could send what was typed into it to a server, or see the address of who opened it. That way is closed, and a test tries it in Chrome, Firefox and Safari.

## 0.9.12

- **An AI service outside your network knows only the files you add.** It gets neither the text nor the names of anything else in your Drive, and it cannot look for them. Type @ and the name of a file or a folder to let it see that one.
  - @ works in the phone app now, in chats and in Drive, and finds folders as well as files.
  - With a folder go the names of what is in it and the files directly in it. For a file deeper inside, it asks first.
  - With a model on your own network, everything stays as it was.
- **You say what it is that you hide.** Highlight something and choose: person, company, place, address, phone, email, date, amount, account, code, project or something else. GleamSuite makes a guess, and the AI gets the label that fits, such as [Amount 1]. The type can be changed later in the list.
- **Answers say clearly that the AI only saw labels.** A line above the answer tells you that the real names were put back on your side, and "Show labels" shows what the AI wrote. Names that were put back have a dotted line under them.
- **The list of hidden words shows what is in this chat.** A new chat starts at 0. Words from other files and chats are listed below, with the name of the file they come from. They stay hidden everywhere, as before.
- **Add and remove the anonymizer in Drive.** Use the shield beside a file, or the file's menu. Removing it takes the words that are only in that file off your list, if you like, and the AI cannot read the file until you look through it again. Earlier chats keep the words hidden.
- **When only part of a name is hidden, you are asked about the rest.** With "Mario" on your list, the surname in "Mario Keller" went to the AI without a question.
- In the phone app, "Switch off" and other small buttons beside the message box did nothing while the keyboard was open.

## 0.9.11

- **Scans and photos work with the anonymizer on.** An AI model on your own network reads them and writes out what is in them. You look through that text, hide what is private and tap Done. The AI service on the internet gets the text with labels, never the picture.
  - The same model suggests what to hide: names, companies, addresses and reference numbers. You decide on each. Phone numbers, email addresses and account numbers are found as before.
  - The screen shows how far the reading is. You can close it and it goes on, or go on with the pages that are read so far.
  - It needs a model that can see pictures, on your own computer or network. It can be one of "More models to choose from" in Settings › AI, and need not be the one you chat with. Without one, scans and photos stay on your server, and the screen says so.
- **An AI service outside your network no longer gets the names of your files with every question.** It has to ask for the list, and does so when your question is about your files. A general question goes out as that question alone.
- **It asks before it opens a file you did not attach.** You see which file it wants, and choose "Allow" or "Don't allow". A yes counts for that conversation. If you are away, you can get a notification.
  - What a model on your own network read by itself is held back when you go on with a model outside, until you allow it. The answers so far do go along, as they are part of the conversation.
  - With a model on your own network, everything stays as it was.
- **In the phone app, the options look and work like "add files":** a sheet with a handle that you pull down to close, or tap beside. The check mark in the corner is gone.
- On the web, the options have their name and a small × at the top, in line with the switches, in place of the check mark.
- In the phone app, a swipe to the side on a sheet no longer opens the menu behind it, and a list inside a sheet can be scrolled back up without pulling the sheet down.
- **PDFs of up to 100 MB can be read.** It was 40 MB.
- When a PDF cannot be looked through for the anonymizer, the screen says why: it is a scan, it is too large, it has a password or it is damaged. Before, it spoke of photos and scans whatever the reason was.
- Looking through a PDF in which some pages are pictures says so in words. It only showed the page numbers.
- When something goes wrong while a dialog or a sheet is open, the message is shown over it. Before, it was behind it.
- **Adding a name to the hidden list with the plus works on the web.** The page loaded anew and nothing was added.
- When several files are attached on the web, each one opens to be looked through. A file that took longer could push away the one before it.
- The label of an attached file says when it has not been looked through yet, or has changed since. It said "not readable".
- If the address of an AI model passes requests on to another machine, GleamSuite no longer follows. It names the other address, so that you can enter it if you want to use it.
- When the AI model cannot read a scan, the reading stops and says why. Before, it was tried again every two seconds for as long as the file was attached.

## 0.9.10

- **The options slide up over the message box and down again.** The box stays where it is. Before, it faded out while they faded in, and they flashed up once more at the end. On the web they are as wide as the box now, and only as high as what is in them.
- The message box is two lines high when it is open, on the phone and on the web, not three.
- In the phone app, the message box glows and a light runs once around it when it appears, as in the web version.
- On the web, what stands over the message box, such as "Discard" under proposed changes, moves up when the box opens. It was covered.
- In Safari on a computer, the message box stays one line when the options are closed.

## 0.9.9

- **The anonymizer.** With an AI service on the internet, the names and numbers you hide stay on your server. The AI gets labels such as [Person 1] in their place, and you see the real names, in the answer too.
  - Attach a document, spreadsheet, presentation, text file or PDF with text, and it opens for you to look through. Phone numbers, email addresses, account numbers and the like are hidden already. Likely names are asked about one by one. Anything else you hide with a tap, a swipe of the finger or the mouse. "AI sees" shows what is left.
  - What you hid once is hidden in every file, chat and request from then on. The list is in the options of every message box.
  - While it is on, the text of a file goes to the AI only after you have looked through it. The server checks this, not the app. When something was left out, the assistant says so and there is a button to look through it.
  - A spreadsheet is shown as the AI gets it: the values as the cells show them, and beside a formula what it gives.
  - Answers that were written from your files while the anonymizer was off are not sent along later. GleamSuite says so when it is the answer you go on from.
  - A shield shows which files you have looked through, in Drive and beside what you attach. It is empty again when the file has changed.
  - It is on by itself when the AI service is outside your network, and off with a model of your own. Photos and scans are held back while it is on; hiding things in them comes later. It covers text, not your voice: with a speech service outside your network, dictation is sent there as you spoke it, and the options say so.
- **Options in every message box**, on the phone and on the web: the model in use, the anonymizer, web search and what else the box can do. They come up in the place of the box, like the counter.
- **Choose among models.** An admin can add more models in Settings › AI, and each person picks one in the options.
- **The message box is one slim line until you use it.** It opens when you tap or click it, and closes when you leave it empty. While the assistant works, the counter is one line too.
- **Add photos and files to Drive from the phone.** The plus in Drive puts them into the folder that is open, and makes new folders.
- The assistant can do nearly everything you can do by hand in a document, spreadsheet or presentation. Say what should change and where, and it proposes it as before.
  - **Spreadsheets:** it can work on any tab, not only the open one, and on a tab it adds in the same request: "make a chart of these prices on a new tab". It moves, copies, resizes and changes charts, moves and copies cells between tabs, fills formulas down, clears cells and makes pivot tables.
  - **Documents:** it moves and copies sections, tables and pictures; turns paragraphs into lists, checklists, quotes or code and back; adds and deletes table rows and columns and writes in single cells; sets and removes links; clears formatting; ticks checklist items; puts in YouTube videos; and accepts or rejects suggestions when you ask.
  - **Presentations:** it moves and copies text boxes, pictures, tables and shapes to other slides, moves things one step forward or back, and changes the colours, fonts, footer and slide numbers of all slides at once.
- It finds the words you mean more easily: "make the rent line bold" works when they are written with other capitals or quotation marks, and it can be told which of several places is meant.
- A chart can show data from another tab, also after a download to Excel and back.
- When the assistant changes the theme of a presentation, the footer and slide numbers stay as they were, and the preview shows the new look.
- In the app, the message box now moves together with the phone's keyboard, up and down, and the text behind it goes along. Before, both jumped to their new place at once.
- On an iPhone, the empty strip between the message box and the keyboard is gone.
- Tapping the counter no longer shows it again for a moment after the message box has come back.

## 0.9.8

- Moving a chat to the trash in the app no longer shows an error next to "Moved to the trash". The chat was moved all the same.
- In the app, swipe a chat in the menu, or a topic in Re:Search, to the left to move it to the trash: a short swipe shows a Delete button, a long one does it at once. Undo brings it back, also several at a time. To close the menu, tap or swipe beside the list.
- When a chat gets too long for the model and is compacted, you see it: a few of its words are squished into the bar in the counter, and the bar and the count shrink. Choose "Pressed flat" or "Squeezed in" in Settings › Appearance; the choice goes along to all your devices. Nothing is removed from the chat itself.
- The logo turns into its place when a new chat opens in the app.
- On a phone, tapping the counter brings the message box back more smoothly: the two swap in place while the keyboard pushes them up.
- The assistant's panel on the web shows only the model's name below the box. Speed and context are in the counter that takes the place of the box while it works.
- When a request gets no answer, or something breaks inside GleamSuite, the message says so in plain words instead of the browser's own.

## 0.9.7

- Files open in the app on your phone. A document is one readable column of text: tap a paragraph to change its words. In a spreadsheet, tap a cell to see what is in it, and tap again to change it in a bar above the keyboard; two fingers make the grid larger or smaller. Slides lie below each other, and a tap shows one full screen, where you tap words to change them. Others see your changes at once.
- "Ask for a change" below every file: the assistant proposes, you say yes or no, and what it changed comes into view. Undo at the top takes back your last change, also one made by the assistant.
- "Open full editor", behind the three dots, leads to the web version with all its tools.
- While the assistant works, a counter takes the place of the message box: tokens per second, and how much of the model's context is used. The box slides down and fades, the counter comes up in the same place, and they change back when the answer is done. Tap the counter to write another message; Stop is where Send was. This goes for chats, topics and files in the app, and for the assistant's panels and Re:Search on the web, where you can also just start typing.
- PDFs show page by page in the app. Plain text, video and sound open there too.
- On a slide, typing over the text of a title keeps its size and weight. Before, the new words came out plain.
- If the connection goes while you change a file on the phone, a copy of that file waits there until your changes are sent, and is then deleted. Nothing else of your files is stored on the phone.
- After the phone was asleep, a chat no longer stays on its placeholder for good when a request gets no answer. The app asks again by itself, says so if your server cannot be reached, and opens the chat as soon as it answers. The same goes for the chat list, Drive, files and the lock.
- The assistant's box on the web keeps all its buttons inside on a narrow screen while you speak. The search choices and the send button step aside until you finish.
- On a phone, the web version's list of tasks can be pulled down to close it.
- After Ramble has summed up what you said in the app, "My exact words" in the message box brings back what you really said, and "Summary" swaps it again.
- Reading further up in a chat, the text no longer moves by a line when older messages come in above.
- Screen readers can tell rows, columns, charts and pictures of a spreadsheet apart.
- With very large text, the tiles behind the plus take two rows instead of running into the edge.
- A document and the installation steps can be scrolled with a keyboard alone.
- In Safari's engine, the end of an answer could stay out of sight for up to 20 seconds, for example the changes that wait for your OK below a file. It now shows at once.

From a security review of the whole app. It found nothing serious; these are the gaps that are closed now:

- The lock stays closed when the app reports late that it was left, and it goes along when the app on the home screen takes over the browser's sign-in. Locking or signing out also cuts answers and downloads that are still on their way.
- Before a web search, the assistant now also checks for details from files it opened by itself and from the file it works in, not only from attached ones. You may be asked more often whether a search may use them; your answer counts for the rest of that conversation.
- Changes based on an earlier answer from the web wait for your OK, even when changes are applied by themselves.
- Setting someone's password or making them an admin asks the admin to confirm that it is them. A new password from an admin or from the mailed link also removes the account's passkeys.
- Signing out clears what the browser kept of your files, and says so when the server could not be reached instead of looking done.
- Limits on sign-in tries go by the address your proxy saw. With more than one proxy, such as a CDN in front of your own, set the new `TRUSTED_PROXIES`.

## 0.9.6

- The assistants in presentations, spreadsheets and documents work on your server too. Ask, close the page or put the phone away, and the proposed changes are there when you come back. This goes for work that Drive hands to a file as well: from your phone, "add a total to my budget" is ready for your OK with the app closed. An admin switches it on under Settings → AI: "Let the server do the assistant's work", the same switch as for Drive and Re:Search. If it was on, it stays on.
- What the assistant did in a file this way can be undone with Ctrl+Z in that file.
- A notification about a file now opens the assistant with what it has to say, instead of an empty panel.
- Firefox no longer draws scrollbars over the tabs in Settings, or over the sheet tabs in a spreadsheet. Where there are more tabs than fit, the edge fades and shows an arrow, and the selected tab comes into view.

This version adds a table to the database the first time it starts. Make a backup first: `./scripts/backup.sh`.

## 0.9.5

- Speaking looks new, wherever there is a microphone. A line of light runs round the box while it listens. Your voice is written into the line as a wave, and the words rise out of it as they are understood. In a document, the cursor opens into the microphone.
- With Ramble on, a second light runs the other way and a second strand twists through the wave. When you finish, your words melt back into a wave and the clean text rises out of it.
- Waves or bars: choose how your voice looks under Settings → Appearance → Voice, or in the app's Appearance. The choice belongs to your account.
- The Ramble button slides out of the microphone when you press it, and is gone again when you finish.
- Microphone and Ramble in the app on your phone, in the message box and the search boxes. They show when your install has a speech service. The keyboard stays away while you speak.
- The assistant's boxes and the app's message box keep their size: always three lines, and longer text scrolls inside.
- If a notification could not be delivered, the app's Settings → Notifications now says why.

This version adds a column to the database the first time it starts. Make a backup first: `./scripts/backup.sh`.

## 0.9.4

- Notifications from the app on your phone, also when it is closed: when an answer is ready, a change needs your OK, the assistant has a question, or a task could not finish. There is nothing to set up and no account to make. They do not say what it is about, unless you switch on "Show what it is about" for that phone. They stay away while you are looking at GleamSuite on any device. The app offers them during a longer answer, and you find them in its Settings → Notifications. On an iPhone, the app must be on the home screen.
- If none of your devices can get notifications, an email can tell you about a longer task instead. It is off until you switch it on.
- Face ID for the app on your phone, or Touch ID, or your Android phone's fingerprint or face unlock. Switch it on in the app under Settings → Face ID and lock, and choose after how long it locks. Your server keeps the lock: until you unlock, it gives that phone nothing. Your password works too.
- Sign in with a passkey instead of your password, on the web and on the phone.
- Sign in a phone without typing your password there: Settings → Phone app on your computer makes a code that works once. Scan it, then agree on the computer.
- Settings → Signing in shows where you are signed in, and your passkeys. Lost a phone? Sign it out there. The app has the same list under Settings → Devices.
- After signing in, you come back to the page you wanted, also in Settings and shared folders.

Face ID and passkeys only work at the address in `PUBLIC_WEB_URL`, which must start with `https://` and have a name. Check that it is the one you open.

This version adds tables and columns to the database the first time it starts. Make a backup first: `./scripts/backup.sh`.

## 0.9.3

- The app on your phone moves more smoothly. The menu, screens that slide over, sheets, files opening and closing, and sending a question now start at once and move in one line, at whatever rate your phone's browser draws. You can turn a movement round halfway.
- In the app, a file opens on a screen with its name straight away, and leaving it slides back to where you were.
- In the app, what you scroll now passes under a bar of frosted glass at the top.
- The top of an iPhone's screen, with the time and battery, should now follow when you change the colours in Appearance.

## 0.9.2

- GleamSuite as an app on your phone (preview). It opens to a new chat, with your chats, Re:Search and Drive in the menu. Ask about anything, look things up on the web, attach photos, and have your files sorted: changes are shown first, and you can undo them. Several chats can be at work at once, and a banner tells you when another one is done or has a question. It goes on answering while the phone is away. Colours, fonts and text effect follow your Appearance. It comes from your own server, not from an app store, and no chat or file is stored on the phone. An admin switches it on in Settings → Phone app, where there is a code to scan. Notifications while it is closed, Face ID, dictation and editing on the phone are not in it yet.
- The text effect and the Ramble switch now belong to your account, so they are the same on all your devices.
- The assistant's answers glide up as they are written instead of jumping line by line. On Re:Search, the page now also follows the very first answer.
- The assistant can work on the server. Close the page, let the phone sleep or restart the server in the middle of an answer from Drive or Re:Search: the work goes on, and the full answer is there when you come back, on any device. Changes to your files still wait for you, and are made once. It is off to begin with. An admin switches it on in Settings → AI → "Let the server do the work in Drive and Re:Search". The assistants in documents, spreadsheets and presentations work as before.
- A conversation with more than about 100 questions could stop taking new ones. It now goes on, in Re:Search too.
- Having the assistant delete everything in a document it had just opened in the background emptied only its own copy, and the text was still there afterwards. It is now really deleted.
- Opening a document that ends with a table no longer adds an empty line to it. You can still click below the table and type, and the line is saved when you do.

This version adds a table and some columns to the database the first time it starts. Make a backup first: `./scripts/backup.sh`.

## 0.9.1

- Photos you attach are now shown to the AI model, in Re:Search and in the assistants of Drive, Docs, Sheets and Slides. Ask what something is, for a description, or for the text in the picture. Before, only the file's name went along. If the model cannot see pictures, you are told.

## 0.9.0

Research you can check: My Search is now Re:Search, with your topics and their sources kept together, a fact check, and conversations that can go on for as long as you like.

- Re:Search is one place for asking the web and for everything you researched. Your topics are listed under the search box. Open one to go on where you left off, with its sources beside it.
- Quick or Research: a quick question gets a short answer from a page or two, is not listed, and is deleted after 7 days. Research reads more and keeps everything. "Research this" turns the first into the second without starting over.
- Check the facts shows which sentences the sources back up and which need a look, with the passage beside each. A bar shows how far you are. Mark a sentence right or wrong, or add a correction, and have the answer written again. No AI takes part in the check: it compares words, figures and quotes, and cannot tell whether a source is right.
- Save the checked answer as a document, with your verdicts, corrections and sources at its end. Files made from research link back to it and can be checked too.
- Make a document, spreadsheet or presentation from a topic. Its assistant can look things up in the same sources.
- Download one topic or all of them as a zip with the conversation, the PDFs and the texts that were read. It opens without GleamSuite. Only you can see your topics. An admin can switch saving off in Settings → AI.
- Long conversations keep working in Drive, Docs, Sheets, Slides and Re:Search. The assistant gets what fits your question, and older parts are looked up again when needed.
- "What did I change on the previous slide?" is answered from a log the app keeps, so also for changes made by hand, and it notices when something was undone.
- The ready-made images now also run on 64-bit ARM machines, such as an Apple silicon Mac.
- The website shows Re:Search and the fact check, and all clips but one are recorded again.

This version adds tables to the database the first time it starts. Make a backup first: `./scripts/backup.sh`.

## 0.8.1

The assistant reads PDFs, scanned ones too.

- PDFs in Drive, attached to a request or found on the web are read with their tables and page numbers. Of a long one the assistant takes the opening and the pages that fit the question, and a source in My Search can open the PDF at the right page.
- Scanned PDFs in Drive, which are pictures of pages, are read by your AI model, if it can see images. That takes some 15 to 60 seconds a page with a model on your own computer. You see how far it is, can have an answer from the pages read so far, and each page is read only once. Up to 150 scanned pages a file.
- A letter or digit read from a scan can be wrong, rare names most of all. Answers that use a scan say so.
- Scans on the web, photos of papers attached as a file, and Office uploads are not read yet.
- "Open as document" on a PDF keeps columns in order, joins words split at the end of a line and keeps paragraphs that run over a page whole. For a scan it points to the assistant.
- The assistant's text box grows with what you write. A long file name mentioned with @ ran behind the buttons in a narrow panel.
- Everyday words in a long attached file no longer count as private names when the assistant searches the web.

## 0.8.0

My Search shows videos, places and routes, answers can appear in nine ways, and the website shows what is new.

- Videos in My Search: for something you want to do yourself, the best video stands above the written steps, with up to three more below. YouTube and Vimeo videos play in the page. Until you press play, your browser contacts no video site.
- Places on a map: ask where something is, what is near you or near a town, or how to get there. The answer has numbered pins, addresses and distances, and the route by car, bike or on foot with its directions. Free, without an account, on OpenStreetMap data.
- Your location is asked for first, is not saved with answers, and goes to the map services only through your own server, rounded to about a kilometre unless you ask for a route. An admin can switch maps off in Settings → AI, and `MAP_PLACES_URL`, `MAP_ROUTES_URL` and `MAP_TILES_URL` point to services of your own.
- "Near me" stays near you: when the map has nothing close, it says so. About a hundred kinds of places are known, and sports are also looked up in the languages spoken there.
- Text effects for the assistant's answers: soft as before, or slot machine, fire, rain, assemble, ember, ripple, scramble and glitch. Choose one under Settings → Appearance. With reduced motion set on the device, answers appear plainly.
- Words of an attached file no longer go along when a search looks for photos or videos: they are checked like the search itself.
- A file's icon in Drive keeps its size beside a long name.
- The website has new clips of dictation with Ramble, clip art and text effects, and lists the tools in each editor.

## 0.7.0

Speak instead of typing, almost anywhere, with a speech service that can run on your own machine.

- Dictate into Docs, Slides and Sheets with the microphone at the top. The words are written at the cursor while you talk, and one after another they fade in with your letter effect. Other people's edits and your own typing elsewhere carry on meanwhile.
- The same microphone is in the assistant's boxes, My Search, the dialog for attaching files, and Drive's search, which looks up what you said as soon as you finish.
- It is clear when it listens: a small microphone below the cursor moves with your voice, dots show that words are on their way, and it says so when it hears nothing.
- Ramble, next to that microphone: talk freely, and when you finish the assistant sums it up in place, as a list where that fits. You can keep working while it does. Undo brings back your exact words.
- New optional speech service with Whisper, for installs with Docker: `docker compose --profile speech up -d --build`, or the `speech` service in `docker-compose.images.yml`. It understands about a hundred languages, has no access to the internet or the database, and keeps no recordings. See "Dictation" in the README.
- The ready-made images setup can now use a speech-to-text service at all; before, its address was not passed on.
- On a plain `http://` address the microphone now says why it cannot work there, instead of blaming the browser's permission.

## 0.6.0

Typing looks smoother everywhere, and Docs has a focus mode.

- The text cursor glides to its next place as you type instead of jumping: in documents, on slides (also in turned text boxes), in cells and the formula bar, and in search boxes and other text fields. It is on for everyone and can be switched off under Settings → Appearance → Typing. Phones, tablets and systems set to show less motion keep their own cursor, and so do password, email and number fields.
- Choose the cursor's glide speed, blinking, width and colour in the same place.
- New letters can fade in, or settle like ink from your accent colour, in Docs and Slides. Off until you choose it.
- Focus mode in Docs (File → Focus mode) dims everything but the paragraph or list point you are writing. Printing is not dimmed, and other people see the document as always.

## 0.5.0

Edits made offline are no longer lost, spreadsheets and slides can be laid out properly, and My Search and the version history say more clearly what is going on.

- Edits made without a connection are kept in the browser and sent when it is back, in Docs, Sheets and Slides. "Saved" now means the server has them. Edits that no longer fit their file can be kept as a separate file, and Drive lists files with edits still waiting.
- Look at an old version before restoring it, with what differs from now marked. This is for people who may edit the file.
- Versions saved before the assistant adds to a file from Drive or My Search say what it added: "Before the assistant added “GPU options” (214 words)". Files edited in short sessions now get automatic versions too.
- Sheets: wrapped text with rows that grow to fit, merged cells, borders, and frozen columns next to frozen rows.
- Excel files keep fonts, sizes, decimals, merged cells, borders, highlight rules, charts, pictures and page setup in both directions, and you are told what could not be carried over.
- Slides: style single words, with bullets, numbered lists and links in any text box. Add tables, more shapes, and lines and arrows that stay attached to what they connect. PowerPoint files keep all of these in both directions.
- The assistant can do all of the above in Sheets and Slides, and lay out flow charts, cycles, trees and organisation charts.
- Give a file or folder to someone else, who then owns it. Admins can hand over the files of a deactivated account.
- My Search: files attached to a question can be removed again, also single ones from a folder. The depth button shows which depth is chosen and what each one does.
- My Search: "Earlier in this conversation" opens every question asked before, with its answer and sources.
- The assistant looks up recent things instead of saying they do not exist, and sees when a search result was published.
- A copied file has its own copies of the pictures in it; before, they vanished when the original was deleted for good.
- A presentation no longer opens empty now and then when the connection is quick.

## 0.4.0

The assistant draws clip art, you can add messages while it works, the Tasks list is a record of what it did, and Drive handles several files at once like a file manager.

- Ask the assistant for a drawing in Docs, Sheets or Slides: "draw a cat and a mouse on the left, under the title". You see the picture with the proposed changes before anything is added, and "make the cat orange" changes the drawing that is there. Works with any AI model that can use tools; no image service is needed.
- Sheets holds pictures: add one with Insert → Picture or let the assistant draw it, then drag, resize or delete it. Pictures are included in XLSX downloads.
- SVG pictures are no longer left out of Word downloads, and a picture placed left or right in a document keeps the text beside it in Word.
- Keep typing while the assistant works, in Drive, My Search, Docs, Sheets and Slides: Enter queues a message to run next, and Send now (Ctrl or ⌘ + Enter) hands it over at the next step. The assistant says whether it works it in now or takes it up next. Queued messages can be edited or removed, and they wait while changes need your approval.
- Files can be attached while the assistant works; they go along with the next message.
- Each task shows what you asked for, and a finished one says what it changed: "Created document …", "Moved …". Open it for the full list of changes and to open the file it made.
- Undo sits on the task that made the changes, in place of "Undo assistant changes" in Drive's toolbar, which did not say what it would undo. It still works after a reload and on another device. If a file was edited since, or a folder holds something new, it says so and asks first.
- Finished tasks fold into one line, "Finished". Those that ended while you were elsewhere stay in view until you open them. They are kept for 7 days, up from one.
- Clear takes all finished tasks off the list at once, with "Put back" in case it was a slip. Files and searches are not touched.
- Dragging one of several ticked files to a folder now moves all of them; before, only the one under the pointer went. A label shows how many are coming along, and Undo puts them back.
- In Drive, Shift + click selects a range and Ctrl or ⌘ + click adds one. A plain click starts a new selection. Select all, cut, copy, paste, rename and move to trash have their usual keys.
- Right-clicking in Drive opens a short menu, for one item, for all selected ones or for the empty space. The full menu is under "More…" and on the three dots.
- The list in Drive no longer shifts down when something is ticked: the actions take the place of the column names.
- Pages no longer redraw themselves right after loading when the task list arrived early.
- Three libraries behind Excel and PowerPoint files are updated to versions without known security problems.

## 0.3.3

Fixes for flickering pages and a task notice that would not go away.

- Docs no longer flickers on documents with long code blocks. Where a page ends is now worked out from the text alone, not from what is on screen, so pages stay put; it also ends the empty and overfull pages such documents could show. Typing in long documents is faster too.
- The slide list in Slides no longer flickers when the slides only just overflow it and scrollbars are always shown.
- "A task needs you" goes away once you have answered: an answer typed to the assistant carries on the same task, and asking for something else closes a task whose changes were waiting. A question on My Search or in Drive that was cut off by a reload no longer calls for you either.

## 0.3.2

- The Support GleamSuite link at the bottom of Settings (admins only) now goes to the project's Buy Me a Coffee page. In 0.3.1 the link was not set, so it did not show.
- The README has a Supporting GleamSuite section, and the website lives at https://gleamsuite.cloud.

## 0.3.1

Fixes for background tasks, a support link, and a website.

- The Tasks pill, the sidebar badge and the toasts leave out a task whose assistant panel is on screen: no "A task needs you" beside the changes you are already looking at, and no list opening for them. Close the panel and the pill is back.
- My Search no longer says it is done while you watch it, and a follow-up there is listed as My Search, not My Drive.
- Drive's toolbar fits a narrow window: "Undo" and "Download" stay short until there is room, so the folder path is not cut off.
- Admins see a Support GleamSuite link next to the version at the bottom of Settings, once a link is set in `apps/web/src/lib/support.ts`.
- A one-page website in `site/`, with short clips recorded from the app in light and dark, and the script that records them.

## 0.3.0

Assistant work carries on in the background.

- Ask the assistant for something long, in a file, in Drive or in My Search, and go on with other work: it keeps going while you open, upload or read other files in the same tab.
- Tasks, under Trash in the sidebar, lists each task with a pulsing light while it works. Tap one for its request, speed in tokens per second, how much of the model's context it fills and what it is thinking. On a phone, and inside files, a pill in the corner opens the same list.
- When a task has a question or changes to review, a toast says so, the tab's title shows a count, and the list opens on it; questions can be answered from the list. An optional system notification covers a tab in the background.
- With Auto-apply on, a background task applies its changes as it would in front of you. Changes based on a web search, new files and changes in Drive still wait for a person, and the task says why.
- Admins set a context pool for the whole server and a bucket for each person under Settings > AI. Tasks that do not fit wait their turn, and everyone sees their own bucket.
- A task cut off by a reload or a closed tab is paused; Resume carries on from the last step it finished, on this device or another. Stop, answer or take over a task from another device.
- The Drive and My Search assistant no longer makes a second file of the same name in the same folder: asked again, it goes on in the file it made, and one plan cannot make the same file twice.

## 0.2.0

My Search, web research and a much more capable assistant.

- My Search, below My Drive: private research with the assistant through the workspace's own SearXNG instance. It reads the top pages and answers with its sources, at a search depth you pick (Quick, Standard or Deep) sized to the model. Discover also asks independent search engines; photos and videos come in when they help. Answers save straight into a document, spreadsheet or presentation, and recent searches stay in this browser only.
- Web search in the side panels too, off until switched on. The page reader only fetches public web addresses, and a request that searched always waits for approval.
- Attached files stay private: a search that would carry a file's names, numbers or wording waits for you to allow it, search without it, or skip it.
- The assistant reads pictures, comments, version history and file details (camera, dates, authors; a photo's location only if an admin allows it), makes spreadsheets from photos, renames many files at once, and hands work to another file's own assistant. It can make new files or copies, and Docs makes linked translations.
- Type @ to attach a file to a request; it shows as a pill in the message. When the assistant could do more, it offers next steps as buttons under its reply.
- Each request is fitted to the model's context, so small local models get a shorter request instead of an error. A live token meter and flip-tile speed show what the model is doing.
- Wallpapers behind My Drive and My Search: built-in gradients or your own photo, with blur, shade and depth, an accent colour that can match the picture, and text kept readable on it.
- Editors: Make a copy, Move, Details and a shortcuts list in every File menu. Docs gets separate pages, tables with merged cells, an outline, zoom and more; Sheets gets hidden rows and columns, tab colours, find and replace and paste values; Slides gets alignment tools, a laser pointer and skipped slides. One colour palette with saved custom colours everywhere.
- Drive gets a grid view and a details panel. Side panels slide in smoothly, and the app has its own tab icon and link previews.
- Fixes from testing: printing and page setup, colour picks in Sheets, and the logo's alignment in the editors.

## 0.1.0

The first version.

- Docs, Sheets, Slides and Drive, with live editing together, comments, version history and sharing.
- An assistant in every editor and in Drive that previews its changes before they are applied. Works with a hosted or a local model.
- Opens and saves Word, Excel and PowerPoint files; opens PDF and Markdown; old Office formats and PDF download through the optional converter.
- Linked translations of a document, HTML pages with charts, templates, per-spreadsheet number, currency and date formats.
- Admin settings for people, storage quotas, mail, branding and AI.
- After the first account, sign-up is closed: admins add people under Settings > People. An optional setup code protects the first account.
- Install with Docker Compose; backup and restore scripts.
