# Deck the Tree · 挂满这棵树

A friendship quiz for the holidays. Plant a bare Christmas tree, answer a dozen questions about yourself, and send the link to your friends. They try to guess your answers, and the more they get right, the higher up the tree they get to hang their ornament.

[中文](README.md) · [Deploy](#deploy) · [Configuration](#configuration) · [Local development](#local-development) · [API](docs/API.md)

> The game's interface is in Simplified Chinese. Translations are welcome; see [Contributing](#contributing).

<p>
  <img src="docs/images/home.png" width="300" alt="Home page">
  <img src="docs/images/tree.png" width="300" alt="A tree with ornaments">
</p>

## Features

- **Plant a tree**: pick an ornament theme and colors, then answer 10 to 20 questions about yourself from a pool of 46. You can also write your own questions and answers.
- **Friends play**: each round is 10 two-choice questions. Two correct answers unlock the bottom layer of the tree, and each further milestone unlocks a higher one. A score of 9 lets a friend light a star in the night sky; a perfect 10 lets them sign the big star on top.
- **The tree grows**: when the tree is nearly full, it grows a size and opens up new spots. Ornaments that are already hanging stay where they are.
- **Owner tools**: only the tree's owner can take ornaments down or see which answer each friend picked. An "admin link" restores owner access on a new device.
- **Sharing**: a share sheet built for WeChat, WeChat Moments and Instagram, plus a portrait share image with a QR code.
- **No dependencies**: the whole page is a single HTML file (vanilla JS + SVG) with no framework and no image assets. The background music is two public-domain carols synthesized in code.
- **Fair play**: answers are checked on the server, so the page never sees them. The server also enforces which layer a score unlocks.

## How it fits together

| Part | What it is |
| --- | --- |
| `src/index.html` | The whole web page, in one file. Open it directly in a browser to play in preview mode, with data kept in the browser. |
| `src/worker.js` | The server, running on [Cloudflare Workers](https://developers.cloudflare.com/workers/) with a [D1](https://developers.cloudflare.com/d1/) database. |
| `assets/og.jpg` | Link preview image for chat apps (1200×630). |
| `scripts/build.mjs` | Combines the three files above into one deployable `dist/worker.js`. |
| `test/api.test.mjs` | API tests, run against the local Workers runtime. |

Cloudflare's free tier is plenty for use among friends.

## Deploy

Build the deployable file first (Node.js 20 or later):

```bash
npm install
npm run build        # writes dist/worker.js
```

### Option 1: paste into the Cloudflare dashboard (no CLI)

1. **Create the database**: D1 SQL database → Create Database, name it `xmas-tree`. No need to create tables; the server does that on the first request.
2. **Create the Worker**: Workers & Pages → Create application → Start with Hello World! → name it `xmas-tree` → Deploy.
3. **Bind the database**: open the Worker → Bindings → Add binding → D1 database. The variable name must be `DB` (uppercase); pick the `xmas-tree` database.
4. **Paste the code**: Edit code → delete the existing code → paste the full contents of `dist/worker.js` → Deploy.
5. **(Optional) Set the configuration**: Settings → Variables and Secrets; see [Configuration](#configuration).

To update later, rebuild and repeat step 4. Data in the database is not affected.

### Option 2: command line

```bash
npx wrangler login
npx wrangler d1 create xmas-tree     # put the printed database_id into wrangler.toml
npm run deploy
```

`wrangler.toml` sets `keep_vars = true`, so variables you set in the dashboard are not overwritten by CLI deploys.

## Configuration

All settings are Worker environment variables, and **all of them are optional**. Anything left unset simply doesn't appear on the site.

| Variable | Purpose |
| --- | --- |
| `CONTACT_EMAIL` | Contact email, shown on the About/FAQ page and in the privacy policy. |
| `WECHAT_ID` | The author's WeChat ID, shown in the same places. |
| `ADSENSE_PUB` | Google AdSense publisher ID (`ca-pub-…`). Only when it is set does the site output the AdSense verification code and `/ads.txt`, and only then does the privacy policy talk about ads. |
| `SITE_URL` | The site's public URL, e.g. `https://tree.example.com`. |
| `CANON_HOST` | When set, visits to the `*.workers.dev` address redirect to this domain, carrying over the browser's record of which trees are yours. |

Setting them in the dashboard keeps personal details out of the repository. For local development, copy `.dev.vars.example` to `.dev.vars` and fill it in (Git ignores that file).

The privacy policy and FAQ text live in `src/index.html` (search for `viewPrivacy` and `viewAbout`). Review them before running your own site.

## Local development

```bash
npm install
npm run dev          # build and serve at http://localhost:8787
npm test             # build and run the API tests
```

`npm run dev` uses a local, simulated D1 database stored under `.wrangler/`, so it never touches production data.

For changes to the look of the page only, you can also open `src/index.html` directly in a browser. It runs in preview mode, with data kept in the browser, and the "看看示例树" (see a sample tree) button on the home page shows a fully decorated tree.

### Things to keep in mind

- Rebuild with `npm run build` after changing anything under `src/`. `dist/worker.js` is generated; don't edit it by hand.
- `UNLOCK_AT`, which maps scores to tree layers, exists in both `src/index.html` and `src/worker.js`. Change both together.
- The ornament slot table is computed by code in the page and copied to the server at build time. **Once people have hung ornaments, don't change the slot algorithm**, or existing ornaments will no longer line up with their slots.
- Each tree stores its questions as they were when it was planted, so editing the question pool doesn't affect existing trees.

## Known limitations

- No accounts: owner status and a visitor's remaining attempts are stored in each browser and reset if the browser data is cleared or a different browser is used. Owners can recover access with the admin link.
- No abuse protection: anyone with the URL can plant a tree. Each tree holds at most 500 ornaments.
- `*.workers.dev` addresses may be unreachable from mainland China; a custom domain usually helps.
- The interface is currently only in Simplified Chinese.

## Contributing

Issues and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) (in Chinese). In short: run `npm test` before opening a pull request, don't commit `dist/` or personal details, and keep the page dependency-free.

## Credits and license

- The code is released under the [MIT License](LICENSE).
- The snowman, the cat, the ornaments and the share icons are original vector drawings made in code. No trademarks or image assets are used.
- The background music, *O Tannenbaum* and *We Wish You a Merry Christmas*, consists of traditional public-domain tunes synthesized in code with a music-box sound. No recordings are included.
- The fonts [ZCOOL KuaiLe](https://fonts.google.com/specimen/ZCOOL+KuaiLe) and [Noto Sans SC](https://fonts.google.com/noto/specimen/Noto+Sans+SC) are served by Google Fonts under the SIL Open Font License.
