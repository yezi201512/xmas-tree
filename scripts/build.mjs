#!/usr/bin/env node
/* 把网页、服务器程序和预览图合成一个可以部署的文件 dist/worker.js。
 *
 *   src/index.html   网页（单文件，原生 JS + SVG）
 *   src/worker.js    服务器程序（Cloudflare Worker）
 *   assets/og.jpg    聊天软件里的链接预览图（1200×630）
 *
 * 服务器要知道装饰位置表（SLOTS）和每一层的高度范围（BANDS）才能检查访客挂的位置，
 * 这两张表由网页里的同一段代码算出来，所以这里直接运行网页里那一段，保证两边永远一致。
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = p => readFileSync(join(root, p));

const html = read('src/index.html').toString('utf8');
const server = read('src/worker.js').toString('utf8');
const og = read('assets/og.jpg').toString('base64');

/* 从网页里截出树的几何定义（const CX … 到 SLOTS 算完为止），在沙箱里运行 */
const start = html.indexOf('const CX = 200;');
const end = html.indexOf('const SLOT_BY_ID');
if (start < 0 || end < 0 || end < start) throw new Error('在 src/index.html 里找不到树的几何定义（const CX … const SLOT_BY_ID）');
const ctx = {};
vm.runInNewContext(html.slice(start, end) + '\n;globalThis.__out = { SLOTS, TIERS };', ctx);
const { SLOTS: list, TIERS } = ctx.__out;

const SLOTS = {};
for (const s of list) SLOTS[s.id] = [s.layer, s.x, s.y];
const BANDS = TIERS.map(t => [t.top, t.base]);

if (!/export default\s*\{/.test(server)) throw new Error('src/worker.js 里没有 export default');

const out = [
  '/* 自动生成，请勿手改：改 src/ 下的文件后运行 npm run build。 */',
  'const HTML = ' + JSON.stringify(html) + ';',
  'const SLOTS = ' + JSON.stringify(SLOTS) + ';',
  'const BANDS = ' + JSON.stringify(BANDS) + ';',
  'const OG_JPG = "' + og + '";',
  server
].join('\n');

mkdirSync(join(root, 'dist'), { recursive: true });
writeFileSync(join(root, 'dist/worker.js'), out);
console.log(`dist/worker.js  ${(out.length / 1024).toFixed(0)} KB  (${Object.keys(SLOTS).length} slots)`);
