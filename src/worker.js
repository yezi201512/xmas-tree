/* 挂满这棵树 —— 服务器端（Cloudflare Worker + D1 数据库）
   做的事：把网页发给访客；保存树、答题进度和装饰；判题在这里做，网页拿不到答案。

   这是源文件，不能直接部署。运行 `npm run build` 后，scripts/build.mjs 会在它前面加上
   HTML / SLOTS / BANDS / OG_JPG 四个常量（来自 src/index.html 和 assets/og.jpg），
   合成可以部署的 dist/worker.js。

   站点配置全部来自环境变量（Cloudflare 控制台 → Worker → Settings → Variables，或 wrangler.toml 的 [vars]），
   都可以不填：
     CONTACT_EMAIL  联系邮箱，显示在「关于本站」和隐私政策里
     WECHAT_ID      作者微信号，同上
     ADSENSE_PUB    Google AdSense 发布商编号（ca-pub-…），填了才输出广告代码和 /ads.txt
     SITE_URL       正式网址，例如 https://tree.example.com（预览版分享链接用）
     CANON_HOST     填了之后，*.workers.dev 地址会自动跳到这个域名，例如 tree.example.com */

const QN = 10, UNLOCK_AT = [2,3,4,6,8,9,10];   // 答对几题解锁第 1–5 层、夜空里的小星星（第 6 级）和树顶的大星星（第 7 级）；和网页里的 UNLOCK_AT 必须一致
const levelOf = c => UNLOCK_AT.filter(n => c >= n).length;
const TPLS = ['classic','frost','candy','cabin'];
const COLORS = ['red','gold','ice','snow','pink','mint','plum','wood','orange','blue','green','silver'];
const isColor = c => COLORS.includes(c) || (typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c));   // 色板里的名字，或调色盘调出来的 #rrggbb
const TYPES = ['ball','stripe','star','bell','cane','gift','snow','heart','ginger','sock','bow','orange'];
const MAX_ORNAMENTS = 500;

const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const rnd = n => crypto.getRandomValues(new Uint32Array(1))[0] % n;
const makeId = n => { const a = 'abcdefghjkmnpqrstuvwxyz23456789'; let s = ''; for (let i = 0; i < n; i++) s += a[rnd(a.length)]; return s; };
const clip = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n);
const esc = s => String(s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const visitorOf = req => { const v = req.headers.get('x-visitor') || ''; return /^[a-z0-9]{8,32}$/.test(v) ? v : null; };
async function readBody(req) { const t = await req.text(); if (t.length > 20000) throw new Error('too large'); return t ? JSON.parse(t) : {}; }

/* 第一次有人访问时自动建表，不用手动执行 SQL */
let ready = null;
function init(env) {
  return ready || (ready = env.DB.batch([
    env.DB.prepare('CREATE TABLE IF NOT EXISTS trees (id TEXT PRIMARY KEY, owner TEXT NOT NULL, tpl TEXT NOT NULL, colors TEXT, quota INTEGER NOT NULL, qs TEXT NOT NULL, owner_key TEXT NOT NULL, created_at INTEGER NOT NULL)'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS ornaments (id TEXT PRIMARY KEY, tree_id TEXT NOT NULL, slot TEXT, layer INTEGER NOT NULL, x REAL NOT NULL, y REAL NOT NULL, ground INTEGER NOT NULL DEFAULT 0, type TEXT NOT NULL, color TEXT NOT NULL, name TEXT NOT NULL, msg TEXT NOT NULL DEFAULT \'\', visitor TEXT NOT NULL, created_at INTEGER NOT NULL, UNIQUE (tree_id, slot))'),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS ornaments_tree ON ornaments (tree_id, created_at)'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS rounds (id TEXT PRIMARY KEY, tree_id TEXT NOT NULL, visitor TEXT NOT NULL, plan TEXT NOT NULL, pos INTEGER NOT NULL DEFAULT 0, correct INTEGER NOT NULL DEFAULT 0, hist TEXT NOT NULL DEFAULT \'\', placed INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL)'),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS rounds_tree_visitor ON rounds (tree_id, visitor)')
  ]).then(() => env.DB.prepare('ALTER TABLE ornaments ADD COLUMN sc INTEGER').run().catch(() => {}))
    .then(() => env.DB.prepare('ALTER TABLE ornaments ADD COLUMN rid TEXT').run().catch(() => {}))   /* 这件装饰是哪一轮答题挂的，主人看答题记录时用 */   /* 旧数据库补一列：这一轮答对几题（旧装饰为空）；已经有这一列时会报错，忽略 */
    .catch(e => { ready = null; throw e; }));
}

async function ornaments(env, treeId) {
  const r = await env.DB.prepare('SELECT id, slot, layer, x, y, ground, type, color, name, msg, sc, created_at FROM ornaments WHERE tree_id = ? ORDER BY created_at, id').bind(treeId).all();
  return r.results.map(o => ({ id: o.id, slot: o.slot, layer: o.layer, x: o.x, y: o.y, ground: !!o.ground, type: o.type, color: o.color, name: o.name, msg: o.msg, by: 'v', at: o.created_at, sc: o.sc == null ? -1 : o.sc }));   /* 答对几题；-1 表示旧装饰没有记录 */
}
/* 发给访客的题目：只有题干和两个选项，不带答案 */
const publicQ = (qs, p) => { const q = qs[p.qi]; return { q: q.q, opts: p.flip ? [q.opts[p.alt], q.opts[q.ans]] : [q.opts[q.ans], q.opts[p.alt]] }; };

async function createTree(req, env) {
  const b = await readBody(req), owner = clip(b.owner, 12);
  if (!owner) return json({ error: 'owner' }, 400);
  const tpl = TPLS.includes(b.tpl) ? b.tpl : 'classic';
  const colors = Array.isArray(b.colors) && b.colors.length === 4 && b.colors.every(isColor) ? b.colors : null;
  const quota = [1, 3, 5].includes(b.quota) ? b.quota : 3;
  if (!Array.isArray(b.qs) || b.qs.length < QN || b.qs.length > 20) return json({ error: 'questions' }, 400);
  const qs = [];
  for (const q of b.qs) {
    const text = clip(q && q.q, 40), opts = Array.isArray(q && q.opts) ? q.opts.slice(0, 9).map(o => clip(o, 16)) : [];
    if (!text || opts.length < 2 || opts.some(o => !o) || new Set(opts).size !== opts.length || !Number.isInteger(q.ans) || q.ans < 0 || q.ans >= opts.length) return json({ error: 'questions' }, 400);
    qs.push({ q: text, opts, ans: q.ans });
  }
  const id = makeId(6), key = makeId(24);
  await env.DB.prepare('INSERT INTO trees (id, owner, tpl, colors, quota, qs, owner_key, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(id, owner, tpl, colors ? JSON.stringify(colors) : null, quota, JSON.stringify(qs), key, Date.now()).run();
  return json({ id, key });
}

async function getTree(req, env, id) {
  const t = await env.DB.prepare('SELECT * FROM trees WHERE id = ?').bind(id).first();
  if (!t) return json({ error: 'missing' }, 404);
  const visitor = visitorOf(req), nq = JSON.parse(t.qs).length;
  const used = visitor ? (await env.DB.prepare('SELECT COUNT(*) AS n FROM rounds WHERE tree_id = ? AND visitor = ?').bind(id, visitor).first()).n : 0;
  // 这位访客最近一轮没挂上装饰的答题：回来可以接着答（只给当前这一题，不带答案）
  let resume = null;
  if (visitor) {
    const r = await env.DB.prepare('SELECT id, plan, pos, correct, hist FROM rounds WHERE tree_id = ? AND visitor = ? AND placed = 0 ORDER BY created_at DESC, id DESC LIMIT 1').bind(id, visitor).first();
    if (r) { const plan = JSON.parse(r.plan); resume = { rid: r.id, total: plan.length, pos: r.pos, correct: r.correct, hist: r.hist, q: r.pos < plan.length ? publicQ(JSON.parse(t.qs), plan[r.pos]) : null }; }
  }
  const mine = !!t.owner_key && req.headers.get('x-owner-key') === t.owner_key;
  // 只有带着主人密钥的请求才拿得到题目和答案（主人回顾自己选了什么）；其他人这一项永远是空的
  return json({ tree: { id: t.id, owner: t.owner, tpl: t.tpl, colors: t.colors ? JSON.parse(t.colors) : null, quota: t.quota, qn: Math.min(QN, nq), nq },
    orns: await ornaments(env, id), used, resume, mine, myqs: mine ? JSON.parse(t.qs) : null });
}

async function startRound(req, env, id) {
  const visitor = visitorOf(req); if (!visitor) return json({ error: 'visitor' }, 400);
  const t = await env.DB.prepare('SELECT quota, qs FROM trees WHERE id = ?').bind(id).first();
  if (!t) return json({ error: 'missing' }, 404);
  const used = (await env.DB.prepare('SELECT COUNT(*) AS n FROM rounds WHERE tree_id = ? AND visitor = ?').bind(id, visitor).first()).n;
  if (used >= t.quota) return json({ error: 'quota' });
  const qs = JSON.parse(t.qs), idx = qs.map((_, i) => i), plan = [];
  while (plan.length < Math.min(QN, qs.length)) {
    const qi = idx.splice(rnd(idx.length), 1)[0], q = qs[qi], others = q.opts.map((_, i) => i).filter(i => i !== q.ans);
    plan.push({ qi, alt: others[rnd(others.length)], flip: rnd(2) });
  }
  const rid = makeId(16);
  await env.DB.prepare('INSERT INTO rounds (id, tree_id, visitor, plan, created_at) VALUES (?, ?, ?, ?, ?)').bind(rid, id, visitor, JSON.stringify(plan), Date.now()).run();
  return json({ rid, total: plan.length, q: publicQ(qs, plan[0]) });
}

/* 只有开始这一轮的那位访客能继续这一轮 */
async function loadRound(req, env, rid) {
  const visitor = visitorOf(req); if (!visitor) return null;
  const r = await env.DB.prepare('SELECT r.*, t.qs AS qs FROM rounds r JOIN trees t ON t.id = r.tree_id WHERE r.id = ?').bind(rid).first();
  return r && r.visitor === visitor ? r : null;
}

async function answer(req, env, rid) {
  const b = await readBody(req), r = await loadRound(req, env, rid);
  if (!r) return json({ error: 'round' });
  const plan = JSON.parse(r.plan), qs = JSON.parse(r.qs);
  const n = Number.isInteger(b.n) ? b.n : r.pos;      // 网页会说明自己在答第几题
  const reply = (pos, ok, correct) => json({ ok, right: plan[pos].flip ? 1 : 0, correct, next: pos + 1 < plan.length ? publicQ(qs, plan[pos + 1]) : null });
  // 上一次的回答其实已经记下了、只是结果没传回去：原样再告诉一次，不重复计分
  if (n === r.pos - 1 && n >= 0) return reply(n, r.hist[n] === '1', r.correct);
  if (n !== r.pos || r.pos >= plan.length || (b.pick !== 0 && b.pick !== 1)) return json({ error: 'round' });
  const ok = b.pick === (plan[n].flip ? 1 : 0);
  // 带上 pos 条件：同一题同时来两次，只有一次算数
  const u = await env.DB.prepare('UPDATE rounds SET pos = pos + 1, correct = correct + ?, hist = hist || ? WHERE id = ? AND pos = ?').bind(ok ? 1 : 0, ok ? '1' : '0', rid, n).run();
  if (u.meta.changes !== 1) return json({ error: 'round' });
  return reply(n, ok, r.correct + (ok ? 1 : 0));
}

async function place(req, env, rid) {
  const b = await readBody(req), r = await loadRound(req, env, rid);
  if (!r) return json({ error: 'round' });
  const plan = JSON.parse(r.plan);
  if (r.pos < plan.length || r.placed) return json({ error: 'round' });
  const level = levelOf(r.correct), name = clip(b.name, 12), msg = clip(b.msg, 60);
  if (!name || !TYPES.includes(b.type) || !isColor(b.color)) return json({ error: 'input' }, 400);
  let rec;
  if (b.top || b.slot === 'top') {   // 树顶的大星星：全对的人共同署名，不占位置，可以有很多条
    if (level < 7) return json({ error: 'level' }, 403);
    rec = { slot: null, layer: 7, x: 200, y: 74, ground: 0 }; b.type = 'star';
  } else if (b.slot) {
    const sl = SLOTS[b.slot]; if (!sl) return json({ error: 'input' }, 400);
    if (sl[0] > level) return json({ error: 'level' }, 403);
    rec = { slot: String(b.slot), layer: sl[0], x: sl[1], y: sl[2], ground: 0 };
  } else if (b.ground) {
    rec = { slot: null, layer: 0, x: Math.min(340, Math.max(60, +b.x || 200)), y: Math.min(520, Math.max(455, +b.y || 480)), ground: 1 };
  } else {
    const L = b.layer | 0, x = +b.x, y = +b.y;
    if (L < 1 || L > 5 || !(x >= 20 && x <= 380) || !(y >= BANDS[L - 1][0] && y <= BANDS[L - 1][1])) return json({ error: 'input' }, 400);
    if (L > level) return json({ error: 'level' }, 403);
    rec = { slot: null, layer: L, x, y, ground: 0 };
  }
  const n = (await env.DB.prepare('SELECT COUNT(*) AS n FROM ornaments WHERE tree_id = ?').bind(r.tree_id).first()).n;
  if (n >= MAX_ORNAMENTS) return json({ ok: false, why: 'full', orns: await ornaments(env, r.tree_id) });
  // 先把这一轮标成「已挂」，一轮只能挂一件；位置被别人抢先时再改回来
  const claim = await env.DB.prepare('UPDATE rounds SET placed = 1 WHERE id = ? AND placed = 0').bind(rid).run();
  if (claim.meta.changes !== 1) return json({ error: 'round' });
  const id = makeId(10);
  try {
    await env.DB.prepare('INSERT INTO ornaments (id, tree_id, slot, layer, x, y, ground, type, color, name, msg, visitor, created_at, sc, rid) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(id, r.tree_id, rec.slot, rec.layer, rec.x, rec.y, rec.ground, b.type, b.color, name, msg, r.visitor, Date.now(), r.correct | 0, rid).run();
  } catch (e) {
    await env.DB.prepare('UPDATE rounds SET placed = 0 WHERE id = ?').bind(rid).run();
    if (String(e && e.message).includes('UNIQUE')) return json({ ok: false, why: 'taken', orns: await ornaments(env, r.tree_id) });
    throw e;
  }
  return json({ ok: true, id, orns: await ornaments(env, r.tree_id) });
}

/* 主人查看某件装饰背后那一轮的答题记录：每道题对方选了什么、对不对。只有带着主人密钥才给 */
async function ornamentAnswers(req, env, treeId, oid) {
  const t = await env.DB.prepare('SELECT owner_key, qs FROM trees WHERE id = ?').bind(treeId).first();
  if (!t) return json({ error: 'missing' }, 404);
  if (!t.owner_key || req.headers.get('x-owner-key') !== t.owner_key) return json({ error: 'forbidden' }, 403);
  const o = await env.DB.prepare('SELECT id, rid, visitor, name FROM ornaments WHERE id = ? AND tree_id = ?').bind(oid, treeId).first();
  if (!o) return json({ error: 'missing' }, 404);
  let r = o.rid ? await env.DB.prepare('SELECT plan, hist, correct FROM rounds WHERE id = ? AND tree_id = ?').bind(o.rid, treeId).first() : null;
  if (!r && o.visitor) {   // 加这个功能之前挂的装饰没有记下是哪一轮：按这位访客挂的先后顺序去对
    const mine = (await env.DB.prepare('SELECT id FROM ornaments WHERE tree_id = ? AND visitor = ? ORDER BY created_at, id').bind(treeId, o.visitor).all()).results;
    const rs = (await env.DB.prepare('SELECT plan, hist, correct FROM rounds WHERE tree_id = ? AND visitor = ? AND placed = 1 ORDER BY created_at, id').bind(treeId, o.visitor).all()).results;
    const i = mine.findIndex(x => x.id === oid); if (mine.length === rs.length && i >= 0) r = rs[i];
  }
  if (!r) return json({ ok: true, name: o.name, list: null });
  const qs = JSON.parse(t.qs), plan = JSON.parse(r.plan), hist = String(r.hist || '');
  const list = plan.slice(0, hist.length).map((p, i) => { const q = qs[p.qi], ok = hist[i] === '1'; return { q: q.q, right: q.opts[q.ans], pick: ok ? q.opts[q.ans] : q.opts[p.alt], ok }; });
  return json({ ok: true, name: o.name, correct: r.correct, list });
}

async function removeOrnament(req, env, treeId, oid) {
  const t = await env.DB.prepare('SELECT owner_key FROM trees WHERE id = ?').bind(treeId).first();
  if (!t) return json({ error: 'missing' }, 404);
  if (!t.owner_key || req.headers.get('x-owner-key') !== t.owner_key) return json({ error: 'forbidden' }, 403);
  await env.DB.prepare('DELETE FROM ornaments WHERE id = ? AND tree_id = ?').bind(oid, treeId).run();
  return json({ ok: true, orns: await ornaments(env, treeId) });
}

/* 站点配置：读环境变量，格式不对的当作没填 */
function config(env) {
  const v = k => (env && typeof env[k] === 'string') ? env[k].trim() : '';
  const ads = v('ADSENSE_PUB'), host = v('CANON_HOST').toLowerCase(), site = v('SITE_URL').replace(/\/+$/, '');
  return {
    contact: v('CONTACT_EMAIL').slice(0, 100),
    wechat: v('WECHAT_ID').slice(0, 40),
    adsPub: /^ca-pub-\d{6,20}$/.test(ads) ? ads : '',
    canonHost: /^[a-z0-9.-]+\.[a-z]{2,}$/.test(host) ? host : '',
    siteUrl: /^https?:\/\/[^\s"'<>]+$/.test(site) ? site : ''
  };
}
/* 广告：配置了发布商编号才输出验证代码；没配置时不输出任何广告代码 */
const adsHead = pub => pub ? '<meta name="google-adsense-account" content="' + pub + '"><script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=' + pub + '" crossorigin="anonymous"></script>' : '';

/* 把网页发出去：告诉它接口在哪，并给聊天软件的链接预览准备标题 */
async function page(env, url, cfg) {
  let title = '挂满这棵树', desc = '朋友之间的默契小游戏：种一棵圣诞树，朋友猜对你的答案，就能把装饰挂上去。';
  const pp = url.pathname.replace(/\/$/, '');
  if (pp === '/about') { title = '玩法与常见问题 · 挂满这棵树'; desc = '挂满这棵树怎么玩：种树、出题、朋友答题挂装饰，以及常见问题。'; }
  if (pp === '/privacy') { title = '隐私政策 · 挂满这棵树'; desc = '挂满这棵树保存哪些内容、广告如何使用 cookie，以及如何删除你的内容。'; }
  const m = /^\/t\/([a-z0-9]{3,12})\/?$/.exec(url.pathname);
  if (m && m[1] !== 'demo') { try { await init(env); const t = await env.DB.prepare('SELECT owner FROM trees WHERE id = ?').bind(m[1]).first(); if (t) title = t.owner + ' 邀请你来装饰 Ta 的圣诞树'; } catch (e) {} }
  const pub = { contact: cfg.contact, wechat: cfg.wechat, siteUrl: cfg.siteUrl, ads: !!cfg.adsPub };   // 只给网页它需要显示的东西
  const head = '<script>window.XT_API="/api";window.XT_CONFIG=' + JSON.stringify(pub).replace(/</g, '\\u003c') + ';</script><meta property="og:title" content="' + esc(title) + '"><meta property="og:description" content="' + esc(desc) + '"><meta property="og:type" content="website"><meta property="og:site_name" content="挂满这棵树"><meta property="og:url" content="' + esc(url.origin + url.pathname) + '">'
    + '<meta property="og:image" content="' + esc(url.origin) + '/og.jpg?v=2"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta name="twitter:card" content="summary_large_image">'
    + '<meta name="description" content="' + esc(desc) + '">';
  const html = HTML.replace('<meta charset="utf-8">', '<meta charset="utf-8">' + head + adsHead(cfg.adsPub)).replace(/<title>[^<]*<\/title>/, '<title>' + esc(title) + '</title>');
  return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' } });
}

// 旧的 *.workers.dev 地址自动跳到正式网址：由环境变量 CANON_HOST 控制，留空就不跳。
// 每个网址下的浏览器记录是分开的，所以不能直接跳：先在旧地址把「哪些树是我的」读出来，放在新网址的 # 后面带过去
// （# 后面的内容不会发给服务器），新网址的页面收下后合并保存。旧地址的记录不删除。
function movedPage(url, host) {
  const to = 'https://' + host + url.pathname + url.search;
  return new Response('<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>挂满这棵树</title><link rel="canonical" href="' + esc(to) + '">'
    + '<script>(function(){var to=' + JSON.stringify(to).replace(/</g, '\\u003c') + ',h="";try{var m=localStorage.getItem("xt:mine");if(m&&m.length>2&&m.length<20000)h="#mv="+btoa(unescape(encodeURIComponent(m))).replace(/\\+/g,"-").replace(/\\//g,"_").replace(/=+$/,"")}catch(e){}location.replace(to+h)})()</script>'
    + '<noscript><meta http-equiv="refresh" content="0;url=' + esc(to) + '"></noscript></head><body style="font-family:sans-serif;padding:24px"><p>网站搬到了新地址，正在跳转。没有反应的话，<a href="' + esc(to) + '">点这里打开</a>。</p></body></html>',
    { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url), p = url.pathname, method = req.method;
    if (!p.startsWith('/api/')) {
      const cfg = config(env), ADS_PUB = cfg.adsPub, CANON_HOST = cfg.canonHost;
      if (method !== 'GET' && method !== 'HEAD') return new Response('Method not allowed', { status: 405 });
      if (CANON_HOST && url.hostname.endsWith('.workers.dev')) return /\.(jpg|txt|xml|ico)$/.test(p) ? Response.redirect('https://' + CANON_HOST + p + url.search, 301) : movedPage(url, CANON_HOST);
      if (p === '/favicon.ico') return new Response(null, { status: 204 });
      if (p === '/ads.txt') return ADS_PUB ? new Response('google.com, ' + ADS_PUB.replace('ca-', '') + ', DIRECT, f08c47fec0942fa0\n', { headers: { 'content-type': 'text/plain; charset=utf-8' } }) : new Response('Not found', { status: 404 });
      if (p === '/og.jpg') return new Response(Uint8Array.from(atob(OG_JPG), c => c.charCodeAt(0)), { headers: { 'content-type': 'image/jpeg', 'cache-control': 'public, max-age=604800' } });   // 链接预览图
      if (p === '/robots.txt') return new Response('User-agent: *\nAllow: /\nDisallow: /api/\nSitemap: ' + url.origin + '/sitemap.xml\n', { headers: { 'content-type': 'text/plain; charset=utf-8' } });
      if (p === '/sitemap.xml') return new Response('<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' + ['/', '/about', '/privacy', '/t/demo'].map(x => '<url><loc>' + url.origin + x + '</loc></url>').join('') + '</urlset>', { headers: { 'content-type': 'application/xml; charset=utf-8' } });
      return page(env, url, cfg);
    }
    if (!env.DB) return json({ error: 'no-database', hint: 'Bind a D1 database to this Worker with the variable name DB.' }, 500);
    try {
      await init(env);
      let m;
      if (p === '/api/trees' && method === 'POST') return await createTree(req, env);
      if ((m = /^\/api\/trees\/([a-z0-9]{3,12})$/.exec(p)) && method === 'GET') return await getTree(req, env, m[1]);
      if ((m = /^\/api\/trees\/([a-z0-9]{3,12})\/rounds$/.exec(p)) && method === 'POST') return await startRound(req, env, m[1]);
      if ((m = /^\/api\/rounds\/([a-z0-9]{8,32})\/answer$/.exec(p)) && method === 'POST') return await answer(req, env, m[1]);
      if ((m = /^\/api\/rounds\/([a-z0-9]{8,32})\/place$/.exec(p)) && method === 'POST') return await place(req, env, m[1]);
      if ((m = /^\/api\/trees\/([a-z0-9]{3,12})\/ornaments\/([a-z0-9]{4,32})$/.exec(p)) && method === 'DELETE') return await removeOrnament(req, env, m[1], m[2]);
      if ((m = /^\/api\/trees\/([a-z0-9]{3,12})\/ornaments\/([a-z0-9]{4,32})\/answers$/.exec(p)) && method === 'GET') return await ornamentAnswers(req, env, m[1], m[2]);
      return json({ error: 'not-found' }, 404);
    } catch (e) {
      return json({ error: 'server' }, 500);
    }
  }
};
