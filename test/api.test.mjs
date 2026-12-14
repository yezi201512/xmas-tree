/* 接口测试：在本地的 Cloudflare 运行环境（wrangler dev）里启动 dist/worker.js，用一个临时数据库把规则跑一遍。
 * 运行：npm test（会先构建） */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 8900 + Math.floor(Math.random() * 90);
const BASE = `http://127.0.0.1:${PORT}`;
const persist = mkdtempSync(join(tmpdir(), 'xmas-tree-test-'));
let proc;

before(async () => {
  const vars = ['CONTACT_EMAIL:test@example.com', 'ADSENSE_PUB:ca-pub-1234567890', 'SITE_URL:https://tree.example.com']
    .flatMap(v => ['--var', v]);
  proc = spawn(process.execPath, [join(root, 'node_modules/wrangler/bin/wrangler.js'), 'dev', '--port', String(PORT), '--ip', '127.0.0.1',
    '--persist-to', persist, '--show-interactive-dev-session=false', ...vars], { cwd: root, env: { ...process.env, WRANGLER_SEND_METRICS: 'false' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; proc.stdout.on('data', d => log += d); proc.stderr.on('data', d => log += d);
  for (let i = 0; i < 120; i++) {
    try { const r = await fetch(BASE + '/robots.txt'); if (r.ok) return; } catch {}
    await new Promise(r => setTimeout(r, 500));
  }
  throw new Error('wrangler dev 没有启动：\n' + log.slice(-2000));
});
after(() => { if (proc) proc.kill(); rmSync(persist, { recursive: true, force: true }); });

const api = async (method, path, body, headers = {}) => {
  const r = await fetch(BASE + path, { method, headers: { 'content-type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, data: await r.json() };
};
const visitor = () => ({ 'x-visitor': Math.random().toString(36).slice(2, 12).padEnd(10, 'x') });
const RIGHT = '这是对的';
const questions = n => Array.from({ length: n }, (_, i) => ({ q: `第 ${i + 1} 题，Ta 会？`, opts: [RIGHT, `错 ${i}a`, `错 ${i}b`, `错 ${i}c`], ans: 0 }));

/* 答完一整轮，答对 good 题；返回 rid 和最后一次的回复 */
async function playRound(treeId, who, good) {
  const s = await api('POST', `/api/trees/${treeId}/rounds`, null, who);
  assert.ok(s.data.rid, '开始一轮应返回 rid：' + JSON.stringify(s.data));
  let q = s.data.q, last;
  for (let n = 0; n < s.data.total; n++) {
    const right = q.opts.indexOf(RIGHT);
    const pick = n < good ? right : 1 - right;
    last = await api('POST', `/api/rounds/${s.data.rid}/answer`, { n, pick }, who);
    assert.equal(last.data.ok, n < good);
    q = last.data.next;
  }
  return { rid: s.data.rid, last };
}

let tree;
test('网页、预览图和站点文件', async () => {
  const home = await (await fetch(BASE + '/')).text();
  assert.match(home, /window\.XT_API="\/api"/);
  assert.match(home, /window\.XT_CONFIG=\{"contact":"test@example\.com","wechat":"","siteUrl":"https:\/\/tree\.example\.com","ads":true\}/);
  assert.match(home, /google-adsense-account" content="ca-pub-1234567890"/);
  assert.equal(await (await fetch(BASE + '/ads.txt')).text(), 'google.com, pub-1234567890, DIRECT, f08c47fec0942fa0\n');
  const og = await fetch(BASE + '/og.jpg');
  assert.equal(og.headers.get('content-type'), 'image/jpeg');
  assert.ok((await og.arrayBuffer()).byteLength > 10000);
  assert.match(await (await fetch(BASE + '/sitemap.xml')).text(), /\/about<\/loc>/);
  assert.match(await (await fetch(BASE + '/about')).text(), /<title>玩法与常见问题/);
  assert.equal((await fetch(BASE + '/', { method: 'POST' })).status, 405);
});

test('建树：检查输入', async () => {
  assert.equal((await api('POST', '/api/trees', { owner: '', qs: questions(10) })).status, 400);
  assert.equal((await api('POST', '/api/trees', { owner: '小明', qs: questions(9) })).status, 400);
  assert.equal((await api('POST', '/api/trees', { owner: '小明', qs: [{ q: '重复选项', opts: ['a', 'a'], ans: 0 }, ...questions(9)] })).status, 400);
  const r = await api('POST', '/api/trees', { owner: '小明', tpl: 'frost', colors: ['red', 'gold', '#12abef', 'silver'], quota: 3, qs: questions(12) });
  assert.equal(r.status, 200);
  assert.match(r.data.id, /^[a-z0-9]{6}$/);
  assert.match(r.data.key, /^[a-z0-9]{24}$/);
  tree = r.data;
});

test('读取树：访客拿不到答案，主人能回顾', async () => {
  const v = await api('GET', `/api/trees/${tree.id}`, null, visitor());
  assert.equal(v.data.tree.owner, '小明');
  assert.equal(v.data.tree.qn, 10);
  assert.equal(v.data.mine, false);
  assert.equal(v.data.myqs, null);
  assert.ok(!JSON.stringify(v.data).includes('"ans"'));
  const o = await api('GET', `/api/trees/${tree.id}`, null, { 'x-owner-key': tree.key });
  assert.equal(o.data.mine, true);
  assert.equal(o.data.myqs.length, 12);
  assert.equal((await api('GET', '/api/trees/zzzzzz')).status, 404);
  const page = await (await fetch(`${BASE}/t/${tree.id}`)).text();
  assert.match(page, /<title>小明 邀请你来装饰 Ta 的圣诞树<\/title>/);
});

test('答题：不能跳题，重复提交不重复计分，别人不能替答', async () => {
  const who = visitor();
  const s = await api('POST', `/api/trees/${tree.id}/rounds`, null, who);
  assert.equal(s.data.total, 10);
  assert.equal(s.data.q.opts.length, 2);
  assert.equal((await api('POST', `/api/rounds/${s.data.rid}/answer`, { n: 3, pick: 0 }, who)).data.error, 'round');
  assert.equal((await api('POST', `/api/rounds/${s.data.rid}/answer`, { n: 0, pick: 0 }, visitor())).data.error, 'round');
  const pick = s.data.q.opts.indexOf(RIGHT);
  const a1 = await api('POST', `/api/rounds/${s.data.rid}/answer`, { n: 0, pick }, who);
  const a2 = await api('POST', `/api/rounds/${s.data.rid}/answer`, { n: 0, pick }, who);
  assert.equal(a1.data.correct, 1);
  assert.equal(a2.data.correct, 1);
  // 中途离开：读取树时能接着答
  const t = await api('GET', `/api/trees/${tree.id}`, null, who);
  assert.equal(t.data.resume.rid, s.data.rid);
  assert.equal(t.data.resume.pos, 1);
});

test('次数用完就不能再开始', async () => {
  const r = await api('POST', '/api/trees', { owner: '小红', quota: 1, qs: questions(10) });
  const who = visitor();
  assert.ok((await api('POST', `/api/trees/${r.data.id}/rounds`, null, who)).data.rid);
  assert.equal((await api('POST', `/api/trees/${r.data.id}/rounds`, null, who)).data.error, 'quota');
});

let orn, ornRid;
test('挂装饰：按答对题数限制层数，一轮只能挂一件', async () => {
  const who = visitor();
  const { rid } = await playRound(tree.id, who, 3);          // 答对 3 题 → 最高第 2 层
  const tooHigh = await api('POST', `/api/rounds/${rid}/place`, { slot: 's13', name: '阿强', type: 'ball', color: 'red' }, who);   // s13 在第 3 层
  assert.equal(tooHigh.status, 403);
  const ok = await api('POST', `/api/rounds/${rid}/place`, { slot: 's2', name: '阿强', msg: '圣诞快乐 <b>', type: 'bell', color: '#ff0000' }, who);
  assert.equal(ok.data.ok, true);
  const mine = ok.data.orns.find(o => o.id === ok.data.id);
  assert.equal(mine.sc, 3);
  assert.equal(mine.msg, '圣诞快乐 <b>');
  assert.equal((await api('POST', `/api/rounds/${rid}/place`, { slot: 's3', name: '阿强', type: 'ball', color: 'red' }, who)).data.error, 'round');
  orn = ok.data.id; ornRid = rid;
});

test('抢同一个位置只有一人成功；树顶署名要 10 题全对', async () => {
  const a = visitor(), b = visitor();
  const ra = await playRound(tree.id, a, 10), rb = await playRound(tree.id, b, 9);
  const [pa, pb] = await Promise.all([
    api('POST', `/api/rounds/${ra.rid}/place`, { slot: 's20', name: 'A', type: 'star', color: 'gold' }, a),
    api('POST', `/api/rounds/${rb.rid}/place`, { slot: 's20', name: 'B', type: 'star', color: 'gold' }, b)
  ]);
  const wins = [pa, pb].filter(r => r.data.ok).length;
  assert.equal(wins, 1);
  const loser = pa.data.ok ? { r: rb, who: b } : { r: ra, who: a };
  assert.equal((pa.data.ok ? pb : pa).data.why, 'taken');
  // 输的一方可以换个位置；9 题不能在树顶署名
  if (loser.r === rb) assert.equal((await api('POST', `/api/rounds/${rb.rid}/place`, { top: true, name: 'B', type: 'star', color: 'gold' }, b)).status, 403);
  const again = await api('POST', `/api/rounds/${loser.r.rid}/place`, { slot: 'k0', name: 'X', type: 'star', color: 'gold' }, loser.who);
  assert.equal(again.data.ok, true);
  const c = visitor(), rc = await playRound(tree.id, c, 10);
  const top = await api('POST', `/api/rounds/${rc.rid}/place`, { top: true, name: 'C', type: 'ball', color: 'red' }, c);
  const o = top.data.orns.find(x => x.id === top.data.id);
  assert.equal(o.layer, 7);
  assert.equal(o.type, 'star');
});

test('答对 0 题放在树下；自带装饰的位置要在层内', async () => {
  const who = visitor(), { rid } = await playRound(tree.id, who, 0);
  assert.equal((await api('POST', `/api/rounds/${rid}/place`, { layer: 1, x: 200, y: 420, name: 'D', type: 'ball', color: 'red' }, who)).status, 403);
  assert.equal((await api('POST', `/api/rounds/${rid}/place`, { layer: 1, x: 200, y: 100, name: 'D', type: 'ball', color: 'red' }, who)).status, 400);
  assert.equal((await api('POST', `/api/rounds/${rid}/place`, { ground: true, x: 999, y: 999, name: 'D', type: 'gift', color: 'red' }, who)).data.ok, true);
});

test('只有主人能看朋友的答题、取下装饰', async () => {
  assert.equal((await api('GET', `/api/trees/${tree.id}/ornaments/${orn}/answers`, null, visitor())).status, 403);
  const ans = await api('GET', `/api/trees/${tree.id}/ornaments/${orn}/answers`, null, { 'x-owner-key': tree.key });
  assert.equal(ans.data.correct, 3);
  assert.equal(ans.data.list.length, 10);
  assert.equal(ans.data.list.filter(x => x.ok).length, 3);
  assert.equal((await api('DELETE', `/api/trees/${tree.id}/ornaments/${orn}`, null, { 'x-owner-key': 'wrong' })).status, 403);
  const del = await api('DELETE', `/api/trees/${tree.id}/ornaments/${orn}`, null, { 'x-owner-key': tree.key });
  assert.equal(del.data.ok, true);
  assert.ok(!del.data.orns.some(o => o.id === orn));
  assert.ok(ornRid);
});
