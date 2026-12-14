# 挂满这棵树 · Deck the Tree

一个朋友之间的默契小游戏：种一棵光秃秃的圣诞树，回答十几道关于自己的小问题，把链接发给朋友。朋友来猜你的答案，猜对越多，装饰就能挂得越高。

[English](#english) · [部署](#部署) · [配置](#配置) · [本地开发](#本地开发) · [接口](docs/API.md)

<p>
  <img src="docs/images/home.png" width="300" alt="首页">
  <img src="docs/images/tree.png" width="300" alt="一棵挂了装饰的树">
</p>

## 特点

- **种树**：选装饰模板和配色，从 46 道题的题库里回答 10–20 道关于自己的题，也可以自己出题、自己写答案。
- **朋友答题**：每轮 10 道二选一。答对 2 题挂第 1 层，越多越高；9 题能点亮夜空里的小星星，10 题全对在树顶的大星星上署名。
- **树会长大**：位置快挂满时，整棵树会长大一圈，多出新的位置，已挂的装饰不会移位。
- **主人管理**：只有主人能取下装饰、查看朋友每道题选了什么。换了设备可以用「管理链接」找回主人身份。
- **分享**：分享面板适配微信、朋友圈和 Instagram，可以生成带二维码的竖版分享图。
- **零依赖**：网页是一个 HTML 文件（原生 JS + SVG），没有框架、没有图片素材；背景音乐由代码现场合成公有领域的圣诞曲调。
- **公平**：判题在服务器上做，网页拿不到答案；答对几题能挂到哪一层，也由服务器检查。

## 技术组成

| 部分 | 说明 |
| --- | --- |
| `src/index.html` | 整个网页，单文件。也能直接用浏览器打开，此时数据存在本机浏览器里（预览模式）。 |
| `src/worker.js` | 服务器程序，运行在 [Cloudflare Workers](https://developers.cloudflare.com/workers/) 上，数据存在 [D1](https://developers.cloudflare.com/d1/) 数据库。 |
| `assets/og.jpg` | 聊天软件里的链接预览图（1200×630）。 |
| `scripts/build.mjs` | 把上面三样合成一个可以部署的 `dist/worker.js`。 |
| `test/api.test.mjs` | 接口测试，在本地的 Cloudflare 运行环境里跑。 |

Cloudflare 的免费额度对朋友之间使用足够了。

## 部署

先构建出部署文件（需要 Node.js 20 或以上）：

```bash
npm install
npm run build        # 生成 dist/worker.js
```

### 方式一：在 Cloudflare 控制台里粘贴（不用命令行）

1. **建数据库**：D1 SQL database → Create Database，名字填 `xmas-tree`。不需要建表，第一次访问时程序会自己建好。
2. **建 Worker**：Workers & Pages → Create application → Start with Hello World! → 名字填 `xmas-tree` → Deploy。
3. **绑定数据库**：打开这个 Worker → Bindings → Add binding → D1 database，Variable name 必须填大写的 `DB`，数据库选 `xmas-tree`。
4. **粘贴代码**：Edit code → 清空原有代码 → 粘贴 `dist/worker.js` 的全部内容 → Deploy。
5. **（可选）填配置**：Settings → Variables and Secrets，见下面的[配置](#配置)。

以后代码有更新，重新构建并重复第 4 步即可，数据库里的数据不受影响。

### 方式二：命令行

```bash
npx wrangler login
npx wrangler d1 create xmas-tree     # 把输出的 database_id 填进 wrangler.toml
npm run deploy
```

`wrangler.toml` 里设置了 `keep_vars = true`，在控制台里填的配置不会被命令行部署覆盖。

## 配置

全部通过 Worker 的环境变量设置，**都可以不填**。不填的项目在页面上不会出现。

| 变量 | 作用 |
| --- | --- |
| `CONTACT_EMAIL` | 联系邮箱，显示在「玩法与常见问题」和隐私政策里。 |
| `WECHAT_ID` | 作者微信号，同上。 |
| `ADSENSE_PUB` | Google AdSense 发布商编号（`ca-pub-…`）。填了才会输出 AdSense 验证代码和 `/ads.txt`，隐私政策里也才会出现广告相关的说明。 |
| `SITE_URL` | 正式网址，例如 `https://tree.example.com`。 |
| `CANON_HOST` | 填了之后，`*.workers.dev` 地址会自动跳到这个域名（并带上浏览器里「哪些树是我的」的记录）。 |

推荐在控制台里设置，个人信息就不会进到代码仓库。本地开发时复制 `.dev.vars.example` 为 `.dev.vars` 填写（这个文件已被 Git 忽略）。

隐私政策和常见问题的文字在 `src/index.html` 里（搜索 `viewPrivacy`、`viewAbout`），部署自己的站点前请按实际情况检查一遍。

## 本地开发

```bash
npm install
npm run dev          # 构建并启动本地服务：http://localhost:8787
npm test             # 构建并运行接口测试
```

`npm run dev` 用的是本地模拟的 D1 数据库，数据存在 `.wrangler/` 目录里，不会碰到线上的数据。

只改网页外观的话，也可以直接用浏览器打开 `src/index.html`，它会以预览模式运行（数据存在本机浏览器里），首页的「看看示例树」可以看到一棵挂满装饰的树。

### 改动时要注意

- 修改 `src/` 下的文件后都要重新 `npm run build`，`dist/worker.js` 是生成的，不要手改。
- 答对几题解锁哪一层的 `UNLOCK_AT`，在 `src/index.html` 和 `src/worker.js` 里各有一份，要一起改。
- 装饰位置表由网页里的代码算出，构建时自动同步给服务器。**已经有人挂了装饰之后，不要改动位置的算法**，否则旧装饰会对不上位置。
- 已经种下的树保存着它当时的题目，之后改题库不影响旧树。

## 已知限制

- 没有账号系统：主人身份和访客的答题次数都记在各自的浏览器里，换浏览器或清除数据后会重新计算。主人可以用「管理链接」找回。
- 没有防刷：任何知道网址的人都可以种树；每棵树最多 500 件装饰。
- `*.workers.dev` 的地址在中国大陆可能打不开，绑定自己的域名会好一些。
- 页面文字目前只有简体中文。

## 参与

欢迎提 Issue 和 Pull Request，详见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 致谢与版权

- 代码以 [MIT 许可证](LICENSE) 发布。
- 雪人、小猫、装饰和分享图标都是原创的矢量图形，代码里直接画出，没有使用任何商标或图片素材。
- 背景音乐《O Tannenbaum》和《We Wish You a Merry Christmas》是公有领域的传统曲调，由代码用八音盒音色现场合成，不包含任何录音文件。
- 字体 [ZCOOL KuaiLe](https://fonts.google.com/specimen/ZCOOL+KuaiLe) 和 [Noto Sans SC](https://fonts.google.com/noto/specimen/Noto+Sans+SC) 由 Google Fonts 提供（SIL Open Font License）。

---

## English

**Deck the Tree (挂满这棵树)** is a small friendship quiz for the holidays. You plant a bare Christmas tree and answer a dozen questions about yourself, then share the link. Friends guess your answers in 10 two-choice rounds: the more they get right, the higher up the tree they can hang an ornament (and a perfect score lets them sign the star on top). The interface is in Simplified Chinese.

- **Frontend**: one self-contained HTML file (`src/index.html`), vanilla JS + SVG, no build step and no dependencies. Open it directly in a browser to play in local preview mode.
- **Backend**: a Cloudflare Worker (`src/worker.js`) with a D1 database. Answers are checked on the server, so the page never sees them. Tables are created automatically on first request.
- **Build**: `npm run build` inlines the page, the slot table and the preview image into a single deployable `dist/worker.js`.

```bash
npm install
npm run dev      # local server at http://localhost:8787 with a local D1 database
npm test         # API tests against the local Workers runtime
npm run deploy   # after setting database_id in wrangler.toml
```

You can also deploy without the CLI: create a D1 database and a Worker in the Cloudflare dashboard, bind the database as `DB`, and paste `dist/worker.js` into the editor. Optional site settings (`CONTACT_EMAIL`, `WECHAT_ID`, `ADSENSE_PUB`, `SITE_URL`, `CANON_HOST`) are read from environment variables; see the [configuration table](#配置) above. The API is described in [docs/API.md](docs/API.md).

Released under the [MIT License](LICENSE).
