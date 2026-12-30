// Gloop Harbor server: static files + WebSocket multiplayer. No npm packages needed.
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const CATALOG = require('./catalog');
const PORT = process.env.PORT || 3000;
const DATA = process.env.DATA_FILE || path.join(__dirname, 'data.json');
const START_DROPS = 200, DAILY = 50, SLOT_PACK = 10, SLOT_PRICE = 100, MAX_SLOTS = 200, ROOM_CAP = 16, MAX_OBJECTS = 150;

let db = { users: {}, market: [] };
if (fs.existsSync(DATA)) db = JSON.parse(fs.readFileSync(DATA, 'utf8'));
let dirty = false;
const save = () => { dirty = true; };
function flush() {
  if (!dirty) return;
  dirty = false;
  fs.writeFileSync(DATA + '.tmp', JSON.stringify(db));
  fs.renameSync(DATA + '.tmp', DATA);
}
setInterval(flush, 3000);
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { flush(); process.exit(0); });

const uid = () => crypto.randomBytes(8).toString('hex');
const text = (v, max, fallback = '') => (typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, '').trim().slice(0, max) : '') || fallback;
const num = (v, lim = 200) => Number.isFinite(v) ? Math.max(-lim, Math.min(lim, v)) : 0;
const vec = (v, n = 3) => Array.from({ length: n }, (_, i) => num(Array.isArray(v) ? v[i] : 0));
const color = c => /^#[0-9a-fA-F]{6}$/.test(c) ? c : '#66ccff';
function cleanItem(it) {
  if (!it || !Array.isArray(it.blobs) || !it.blobs.length || it.blobs.length > 40) return null;
  const blobs = [];
  for (const b of it.blobs) {
    if (!b || !Array.isArray(b.p) || b.p.length < 3 || b.p.length > 240 || b.p.length % 3) return null;
    blobs.push({ c: color(b.c), p: b.p.map(n => +num(n, 6).toFixed(3)) });
  }
  return { name: text(it.name, 24, 'Creation'), type: ['blob', 'building', 'avatar'].includes(it.type) ? it.type : 'blob', r: it.r ? 0.04 : 0, blobs };
}

function newUser() {
  return { pid: uid(), name: 'Gloop' + (100 + crypto.randomInt(900)), bio: '', color: '#4cc9f0', drops: START_DROPS, slots: 40,
    inventory: [], avatar: null, following: [], blocked: [], lastDaily: '', joined: new Date().toISOString().slice(0, 10),
    stats: { kos: 0, falls: 0, made: 0, sales: 0, minutes: 0 } };
}
const byPid = pid => Object.values(db.users).find(u => u.pid === pid);
const publicProfile = u => ({ pid: u.pid, name: u.name, bio: u.bio, color: u.color, joined: u.joined, stats: u.stats,
  followers: Object.values(db.users).filter(o => o.following.includes(u.pid)).length, following: u.following.length });
const me = u => ({ ...u, followers: publicProfile(u).followers });
const listing = l => ({ id: l.id, price: l.price, seller: l.seller, sellerName: byPid(l.seller)?.name || '?', sold: l.sold, item: l.item });

const rooms = new Map(), clients = new Set();
function getRoom(name) {
  if (!rooms.has(name)) rooms.set(name, { name, players: new Set(), objects: new Map() });
  return rooms.get(name);
}
const send = (c, m) => c.ws.send(JSON.stringify(m));
const broadcast = (room, m, except) => { for (const c of room.players) if (c !== except) send(c, m); };
const card = c => ({ id: c.id, pid: c.user.pid, name: c.user.name, color: c.user.color, hp: c.hp, pose: c.pose,
  avatar: c.user.inventory.find(i => i.id === c.user.avatar) || null });
const sync = c => send(c, { t: 'me', me: me(c.user) });
const toast = (c, msg) => send(c, { t: 'toast', msg });

function leave(c) {
  const r = c.room; if (!r) return;
  r.players.delete(c); c.room = null;
  for (const o of r.objects.values()) if (o.held === c.id) { o.held = null; broadcast(r, { t: 'obj', o }); }
  broadcast(r, { t: 'left', id: c.id });
  if (!r.players.size && r.name !== 'plaza') rooms.delete(r.name);
}
function join(c, name) {
  if (name === 'home') name = 'home:' + c.user.pid;
  else name = text(name, 12, 'plaza').toLowerCase().replace(/[^a-z0-9]/g, '') || 'plaza';
  const r = getRoom(name);
  if (r.players.size >= ROOM_CAP) return toast(c, 'That room is full');
  leave(c);
  c.room = r; c.hp = 100; r.players.add(c);
  send(c, { t: 'joined', room: name.startsWith('home:') ? 'home' : name, id: c.id, players: [...r.players].filter(p => p !== c).map(card), objects: [...r.objects.values()] });
  broadcast(r, { t: 'player', p: card(c) }, c);
}
const refreshCard = c => c.room && broadcast(c.room, { t: 'player', p: card(c) }, c);

function addToInventory(c, item) {
  const u = c.user;
  if (u.inventory.length >= u.slots) { toast(c, 'Inventory full. Buy more slots or delete something.'); return false; }
  u.inventory.push({ ...item, id: uid() }); save(); return true;
}
const spend = (c, price) => {
  if (c.user.drops < price) { toast(c, 'Not enough Drops'); return false; }
  c.user.drops -= price; save(); return true;
};

const handlers = {
  join: (c, m) => join(c, m.room),
  pose(c, m) {
    const p = m.pose || {};
    c.pose = { pos: vec(p.pos), yaw: num(p.yaw, 1e4), head: vec(p.head), hq: vec(p.hq, 4), l: vec(p.l), r: vec(p.r) };
    broadcast(c.room, { t: 'pose', id: c.id, pose: c.pose }, c);
  },
  spawn(c, m) {
    if (c.room.objects.size >= MAX_OBJECTS) return toast(c, 'This room is full of stuff. Delete something first.');
    let item;
    if (m.invId) item = c.user.inventory.find(i => i.id === m.invId);
    else if ((item = cleanItem(m.item))) { c.user.stats.made++; save(); }
    if (!item) return;
    const o = { id: uid(), item, pos: vec(m.pos), q: vec(m.q || [0, 0, 0, 1], 4), owner: c.user.pid, by: c.user.name, held: null, hand: null };
    c.room.objects.set(o.id, o);
    broadcast(c.room, { t: 'obj', o }); sync(c);
  },
  move(c, m) {
    const o = c.room.objects.get(m.id);
    if (!o || (o.held && o.held !== c.id)) return;
    if (o.item.type === 'building' && o.owner !== c.user.pid && c.room.name !== 'home:' + c.user.pid) return;
    o.pos = vec(m.pos); o.q = vec(m.q, 4); o.held = m.held ? c.id : null; o.hand = m.held === 'l' ? 'l' : m.held ? 'r' : null;
    broadcast(c.room, { t: 'move', id: o.id, pos: o.pos, q: o.q, held: o.held, hand: o.hand }, c);
  },
  remove(c, m) {
    const o = c.room.objects.get(m.id); if (!o) return;
    const ownsRoom = c.room.name === 'home:' + c.user.pid;
    if (o.owner !== c.user.pid && !ownsRoom) return toast(c, 'Only the creator can delete that');
    c.room.objects.delete(o.id); broadcast(c.room, { t: 'removed', id: o.id });
  },
  saveObj(c, m) {
    const o = c.room.objects.get(m.id); if (!o) return;
    if (o.owner !== c.user.pid) return toast(c, 'You can only save your own creations. Buy others in the Market.');
    if (addToInventory(c, o.item)) { toast(c, 'Saved to inventory'); sync(c); }
  },
  rename(c, m) { const i = c.user.inventory.find(i => i.id === m.id); if (i) { i.name = text(m.name, 24, i.name); save(); sync(c); } },
  discard(c, m) {
    c.user.inventory = c.user.inventory.filter(i => i.id !== m.id);
    if (c.user.avatar === m.id) { c.user.avatar = null; refreshCard(c); }
    save(); sync(c);
  },
  wear(c, m) {
    const i = c.user.inventory.find(i => i.id === m.id);
    c.user.avatar = i && i.type === 'avatar' ? i.id : null; save(); sync(c); refreshCard(c);
  },
  buySlots(c) { if (c.user.slots < MAX_SLOTS && spend(c, SLOT_PRICE)) { c.user.slots += SLOT_PACK; sync(c); } },
  shop(c) { send(c, { t: 'shop', catalog: CATALOG, market: db.market.slice(-200).reverse().filter(l => !c.user.blocked.includes(l.seller)).map(listing) }); },
  buy(c, m) {
    const shopItem = CATALOG.find(i => i.id === m.id);
    const l = shopItem ? null : db.market.find(l => l.id === m.id);
    if (!shopItem && !l) return toast(c, 'No longer for sale');
    if (l && l.seller === c.user.pid) return toast(c, 'That is your own listing');
    const price = shopItem ? shopItem.price : l.price;
    if (c.user.inventory.length >= c.user.slots) return toast(c, 'Inventory full');
    if (!spend(c, price)) return;
    const { id, price: _, ...item } = shopItem || l.item;
    addToInventory(c, item);
    if (l) {
      l.sold++;
      const seller = byPid(l.seller);
      if (seller) {
        seller.drops += Math.floor(price * 0.9); seller.stats.sales++;
        for (const s of clients) if (s.user === seller) { sync(s); toast(s, `${c.user.name} bought your ${item.name}`); }
      }
    }
    toast(c, 'Bought ' + item.name); sync(c);
  },
  sell(c, m) {
    const i = c.user.inventory.find(i => i.id === m.id); if (!i) return;
    if (db.market.filter(l => l.seller === c.user.pid).length >= 20) return toast(c, 'You can have 20 listings at once');
    const price = Math.max(1, Math.min(9999, Math.round(num(m.price, 9999))));
    const { id, ...item } = i;
    db.market.push({ id: uid(), seller: c.user.pid, price, sold: 0, item: structuredClone(item) });
    save(); toast(c, `Listed for ${price} Drops`); handlers.shop(c);
  },
  unlist(c, m) { db.market = db.market.filter(l => !(l.id === m.id && l.seller === c.user.pid)); save(); handlers.shop(c); },
  daily(c) {
    const today = new Date().toISOString().slice(0, 10);
    if (c.user.lastDaily === today) return toast(c, 'Come back tomorrow');
    c.user.lastDaily = today; c.user.drops += DAILY; save(); sync(c); toast(c, `+${DAILY} Drops`);
  },
  profile(c, m) {
    c.user.name = text(m.name, 16, c.user.name); c.user.bio = text(m.bio ?? c.user.bio, 80);
    c.user.color = color(m.color || c.user.color); save(); sync(c); refreshCard(c);
  },
  view(c, m) { const u = byPid(m.pid); if (u) send(c, { t: 'profile', profile: publicProfile(u) }); },
  follow(c, m) {
    if (m.pid === c.user.pid || !byPid(m.pid)) return;
    const f = c.user.following;
    f.includes(m.pid) ? f.splice(f.indexOf(m.pid), 1) : f.push(m.pid);
    save(); sync(c); handlers.view(c, m);
  },
  block(c, m) {
    const b = c.user.blocked;
    if (m.pid === c.user.pid) return;
    b.includes(m.pid) ? b.splice(b.indexOf(m.pid), 1) : b.length < 200 && b.push(text(m.pid, 16));
    save(); sync(c);
  },
  report(c, m) {
    fs.appendFile(path.join(path.dirname(DATA), 'reports.log'), JSON.stringify({ at: new Date().toISOString(), from: c.user.pid, about: text(m.pid, 16), room: c.room.name }) + '\n', () => {});
    toast(c, 'Report saved for the server owner');
  },
  hit(c, m) {
    const v = [...c.room.players].find(p => p.id === m.id);
    if (!v || v === c || !v.pose || !c.pose || c.room.name.startsWith('home:')) return;
    const inArena = p => Math.hypot(p.pos[0], p.pos[2] + 14) < 7;
    if (!inArena(c.pose) || !inArena(v.pose)) return;
    const now = Date.now();
    if (now - (c.lastHit || 0) < 400 || Math.hypot(c.pose.pos[0] - v.pose.pos[0], c.pose.pos[2] - v.pose.pos[2]) > 4) return;
    c.lastHit = now;
    v.hp -= Math.max(5, Math.min(34, Math.round(num(m.power, 34))));
    const ko = v.hp <= 0;
    if (ko) {
      v.hp = 100; v.user.stats.falls++; c.user.stats.kos++;
      const key = v.user.pid + new Date().toISOString().slice(0, 10);
      c.rewarded ??= new Set();
      if (!c.rewarded.has(key)) { c.rewarded.add(key); c.user.drops += 10; }
      save(); sync(c); sync(v);
    }
    broadcast(c.room, { t: 'hit', id: v.id, by: c.id, hp: v.hp, ko, dir: vec(m.dir) });
  },
  rtc(c, m) {
    const p = [...c.room.players].find(p => p.id === m.to);
    if (p && !p.user.blocked.includes(c.user.pid) && !c.user.blocked.includes(p.user.pid)) send(p, { t: 'rtc', from: c.id, data: m.data });
  }
};

function wrap(socket, onMessage, onClose) {
  let buf = Buffer.alloc(0), parts = [], size = 0, closed = false;
  const close = () => { if (closed) return; closed = true; socket.destroy(); onClose(); };
  const frame = (op, data) => {
    const n = data.length;
    const head = n < 126 ? Buffer.from([0x80 | op, n]) : n < 65536 ? Buffer.from([0x80 | op, 126, n >> 8, n & 255]) : Buffer.alloc(10);
    if (n >= 65536) { head[0] = 0x80 | op; head[1] = 127; head.writeBigUInt64BE(BigInt(n), 2); }
    if (!closed) socket.write(Buffer.concat([head, data]));
    if (socket.writableLength > 8e6) close();
  };
  socket.on('data', d => {
    buf = Buffer.concat([buf, d]);
    while (!closed && buf.length >= 2) {
      const fin = buf[0] & 0x80, op = buf[0] & 15; let n = buf[1] & 127, at = 2;
      if (!(buf[1] & 128)) return close();
      if (n === 126) { if (buf.length < 4) return; n = buf.readUInt16BE(2); at = 4; }
      else if (n === 127) { if (buf.length < 10) return; n = Number(buf.readBigUInt64BE(2)); at = 10; }
      if (n > 262144) return close();
      if (buf.length < at + 4 + n) return;
      const mask = buf.subarray(at, at + 4), data = Buffer.from(buf.subarray(at + 4, at + 4 + n));
      for (let i = 0; i < n; i++) data[i] ^= mask[i & 3];
      buf = buf.subarray(at + 4 + n);
      if (op === 8) return close();
      if (op === 9) { frame(10, data); continue; }
      if (op === 10) continue;
      parts.push(data); size += n;
      if (size > 262144) return close();
      if (fin) { const s = Buffer.concat(parts).toString(); parts = []; size = 0; onMessage(s); }
    }
  });
  socket.on('close', close); socket.on('error', close);
  return { send: s => frame(1, Buffer.from(s)), ping: () => frame(9, Buffer.alloc(0)), close };
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8' };
const FILES = new Set(['index.html', 'gl.js', 'ui.js', 'game.js']);
const server = http.createServer((req, res) => {
  const f = req.url.split('?')[0].slice(1) || 'index.html';
  if (!FILES.has(f)) { res.writeHead(404); return res.end('Not found'); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)], 'cache-control': 'no-cache' });
  fs.createReadStream(path.join(__dirname, 'public', f)).pipe(res);
});
let nextId = 1;
server.on('upgrade', (req, socket) => {
  const key = req.headers['sec-websocket-key'];
  if (!key) return socket.destroy();
  const accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  const c = { id: nextId++, user: null, room: null, hp: 100, pose: null, budget: 120 };
  c.ws = wrap(socket, raw => {
    if (--c.budget < 0) return;
    try {
      const m = JSON.parse(raw);
      if (!c.user) {
        if (m.t !== 'hello') return;
        let token = typeof m.token === 'string' && Object.hasOwn(db.users, m.token) ? m.token : null;
        if (!token) { token = crypto.randomBytes(24).toString('hex'); db.users[token] = newUser(); save(); }
        c.user = db.users[token]; clients.add(c);
        send(c, { t: 'welcome', token, me: me(c.user) });
        return join(c, m.room);
      }
      if (Object.hasOwn(handlers, m.t) && c.room) handlers[m.t](c, m);
    } catch (e) { console.error('bad message:', e.message); }
  }, () => { leave(c); clients.delete(c); });
});
setInterval(() => { for (const c of clients) c.budget = 120; }, 1000);
setInterval(() => { for (const c of clients) c.ws.ping(); }, 25000);
setInterval(() => {
  for (const c of clients) if (c.room?.players.size > 1) { c.user.drops += 2; c.user.stats.minutes++; save(); sync(c); }
}, 60000);
server.listen(PORT, () => console.log(`Gloop Harbor running on http://localhost:${PORT}`));
