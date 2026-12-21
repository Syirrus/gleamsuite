# The GleamSuite website

One static page: [`index.html`](index.html), with the demo clips in [`media/`](media). No build step, no framework and
no outside requests: it can be served from any static host.

## Before you publish

- **Buy Me a Coffee:** set `SUPPORT_URL` near the bottom of `index.html` to your page, for example
  `https://buymeacoffee.com/yourname`. Until then, the coffee buttons are hidden. The app's own link, for admins at
  the bottom of Settings, is set in `apps/web/src/lib/support.ts`.
- **GitHub links** point at `https://github.com/Syirrus/gleamsuite`. They work for visitors once the repository is
  public.

## Publishing it for free

### Cloudflare Pages (works while the repository is private)

1. In the Cloudflare dashboard: **Workers & Pages › Create › Pages › Connect to Git**, and pick this repository.
2. Build settings: framework preset **None**, build command empty, output directory **`site`**.
3. Save and deploy. Every push to `main` publishes the page again.
4. For your own domain: the project's **Custom domains** tab. A domain bought at Cloudflare Registrar connects in one
   click.

### GitHub Pages (once the repository is public)

**Settings › Pages**, source **GitHub Actions**, then a small workflow that uploads the `site` folder with
`actions/upload-pages-artifact` and `actions/deploy-pages`. Or move the page to its own small public repository and
publish that repository's root.

## Recording the clips again

The clips show GleamSuite itself, driven in a real browser. A demo model ([`record/demo-model.mjs`](record/demo-model.mjs))
stands in for a real one and makes the moves a good model would, and [`record/demo-search.mjs`](record/demo-search.mjs)
stands in for SearXNG, so every recording comes out the same.

```bash
site/record/record-all.sh                 # every clip, dark and light
site/record/record-all.sh --only doc      # one clip, both looks
```

It needs Node 22, ffmpeg and Playwright's Chromium, and ports 3000, 4000, 9921 and 9922 free. Each clip is an MP4
and a WebP still, named `<clip>-<dark|light>`. The looks are set at the top of [`record/record.mjs`](record/record.mjs):
Midnight wallpaper with the Plum theme for dark, Ocean with no wallpaper for light. The look clip puts a photo from
[`record/photos/`](record/photos) behind Drive: the clouds in dark, the field in light.

The clips that start from existing files (attach, translate, many files) get them the way a person would: the Drive
assistant makes the garden plan and budget in a tab that is not recorded, and that task is removed before the clip
starts.
