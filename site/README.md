# The GleamSuite website

One static page: [`index.html`](index.html), with the demo clips in [`media/`](media). No build step and no framework:
it can be served from any static host. The page itself makes no outside requests. On gleamsuite.cloud, Cloudflare adds
its Web Analytics script, which counts visits without cookies (turn it off under the Pages project's **Metrics**).

The version in the badge at the top of the page (`0.9.11`) is written by hand: update it with each release.

## Before you publish

- **Buy Me a Coffee:** set `SUPPORT_URL` near the bottom of `index.html` to your page, for example
  `https://buymeacoffee.com/yourname`. Until then, the coffee buttons are hidden. The app's own link, for admins at
  the bottom of Settings, is set in `apps/web/src/lib/support.ts`.
- **GitHub links** point at `https://github.com/Syirrus/gleamsuite`. They work for visitors once the repository is
  public.

## Publishing it for free

### Cloudflare Pages (how https://gleamsuite.cloud is served)

1. In the Cloudflare dashboard: **Workers & Pages › Create application**, then **Continue to Pages** at the bottom
   (the Pages setup, not Workers) › **Import an existing Git repository**, and pick this repository.
2. Build settings: production branch **`main`**, framework preset **None**, build command
   `mkdir -p public && cp -r site/index.html site/media public/`, output directory **`public`**.
   The command publishes only the page and its clips: `record/` (scripts and the original photos) stays out.
3. Save and deploy. Every push to `main` publishes the page again.
4. For your own domain: the project's **Custom domains** tab. A domain on Cloudflare connects in one click.
   If the domain changes, update `og:image`, `og:url` and the canonical link at the top of `index.html`.

### GitHub Pages (once the repository is public)

**Settings › Pages**, source **GitHub Actions**, then a small workflow that copies `index.html` and `media/` (not
`record/`) and uploads them with `actions/upload-pages-artifact` and `actions/deploy-pages`.

## Recording the clips again

The clips show GleamSuite itself, driven in a real browser. A demo model ([`record/demo-model.mjs`](record/demo-model.mjs))
stands in for a real one and makes the moves a good model would, and [`record/demo-search.mjs`](record/demo-search.mjs)
stands in for SearXNG, so every recording comes out the same.

```bash
site/record/record-all.sh                 # every clip, dark and light
site/record/record-all.sh --only doc      # one clip, both looks
```

It needs Node 22, ffmpeg and Playwright's Chromium, and ports 3000, 4000, 9921 and 9922 free. Where a GleamSuite is
running already, choose others: `WEB_PORT=3700 API_PORT=4700 site/record/record-all.sh`. `CHROMIUM` names another
Chromium to use.

The **speak** clip is left out unless there is a speech service to write the words down: set `STT_BASE_URL` (and
`STT_MODEL`, `STT_API_KEY`) as in `.env`. On a Mac, one of its computer voices speaks the text into the browser's
microphone; elsewhere, give a WAV recording of it in `DEMO_VOICE`. The clips have no sound, so the voice is not
published. What Ramble makes of it, and the drawing in the **draw** clip, are answers a real model gave
(Qwen 35B on a home computer), played back by the demo model.

Each clip is an MP4
and a WebP still, named `<clip>-<dark|light>`. The looks are set at the top of [`record/record.mjs`](record/record.mjs):
Midnight wallpaper with the Plum theme for dark, Ocean with no wallpaper for light. The look clip puts a photo from
[`record/photos/`](record/photos) behind Drive: the clouds in dark, the field in light.

The **phone** pictures are stills of the app at phone size, taken the same way: `--only phone`.

The clips that start from existing files (attach, translate, many files) get them the way a person would: the Drive
assistant makes the garden plan and budget in a tab that is not recorded, and that task is removed before the clip
starts.
