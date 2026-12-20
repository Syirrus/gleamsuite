# Changelog

What changed in each version, newest first. The version an install runs is shown at the bottom of Settings.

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
