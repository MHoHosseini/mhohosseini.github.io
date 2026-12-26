/**
 * @OnlyCurrentDoc
 *
 * The notebook's storage. Runs as a Google Apps Script attached to a Google
 * Sheet; the web page sends it small JSON messages. The real configuration
 * (link key, names, codes) is filled in by build.py from private/family.json
 * and never enters the public repository.
 */
const CONFIG = __CONFIG__;

const SHEET = 'دفتر';
const COLS = ['id', 'removed', 'نوع', 'نویسنده', 'عنوان', 'تاریخ', 'data'];
const TRIES = 5, LOCKS = [10, 60, 1440], SESSION_DAYS = 90;   /* lock minutes: first, second, every later round */
const LIMITS = { title: 120, serves: 60, time: 60, ingredients: 4000, steps: 14000, text: 1200 };

function doPost(e) {
  let out;
  try { out = handle(JSON.parse(e.postData.contents)); }
  catch (err) { console.error(err); out = { error: 'server' }; }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

function doGet() { return ContentService.createTextOutput(''); }

function handle(q) {
  if (!q || q.key !== CONFIG.key) return { error: 'key' };
  if (q.do === 'members') return { members: CONFIG.members.map(publicMember) };
  if (q.do === 'login') return locked(() => login(q));
  const me = session(q.token);
  if (!me) return { error: 'session' };
  if (q.do === 'list') return { me: publicMember(me), members: CONFIG.members.map(publicMember), items: items() };
  if (q.do === 'save') return locked(() => save(me, q));
  if (q.do === 'remove') return locked(() => remove(me, q));
  if (q.do === 'logout') { props().deleteProperty('s_' + q.token); return { ok: true }; }
  return { error: 'request' };
}

function publicMember(m) { return { id: m.id, name: m.name }; }
function props() { return PropertiesService.getScriptProperties(); }
function locked(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try { return fn(); } finally { lock.releaseLock(); }
}

/* ---- who is it ---- */
function login(q) {
  const m = CONFIG.members.find(x => x.id === q.who);
  if (!m) return { error: 'request' };
  const p = props(), slot = 'tries_' + m.id, now = Date.now();
  let t = JSON.parse(p.getProperty(slot) || '{"n":0,"round":0,"until":0}');
  if (t.until > now) return { error: 'locked', minutes: Math.ceil((t.until - now) / 60000) };
  if (String(q.code) !== String(m.code)) {
    const minutes = LOCKS[Math.min(t.round, LOCKS.length - 1)];
    t = t.n + 1 >= TRIES ? { n: 0, round: t.round + 1, until: now + minutes * 60000 } : { n: t.n + 1, round: t.round, until: 0 };
    p.setProperty(slot, JSON.stringify(t));
    return t.until ? { error: 'locked', minutes: minutes } : { error: 'code', left: TRIES - t.n };
  }
  p.deleteProperty(slot);
  const all = p.getProperties();
  Object.keys(all).forEach(k => {
    if (k.indexOf('s_') === 0 && Number(all[k].split('|')[1]) < now) p.deleteProperty(k);
  });
  const token = Utilities.getUuid() + Utilities.getUuid();
  p.setProperty('s_' + token, m.id + '|' + (now + SESSION_DAYS * 864e5));
  return { token: token, me: publicMember(m) };
}

/* Run this by hand from the Apps Script editor to let a locked-out person try again at once. */
function unlockEveryone() {
  const p = props();
  Object.keys(p.getProperties()).filter(k => k.indexOf('tries_') === 0).forEach(k => p.deleteProperty(k));
}

function session(token) {
  if (!/^[0-9a-f-]{72}$/.test(String(token))) return null;
  const v = props().getProperty('s_' + token);
  if (!v) return null;
  const part = v.split('|');
  return Number(part[1]) > Date.now() ? CONFIG.members.find(m => m.id === part[0]) || null : null;
}

/* ---- the sheet: one row per recipe or note; the last column holds the truth ---- */
function sheet() {
  const book = SpreadsheetApp.getActive();
  let s = book.getSheetByName(SHEET);
  if (!s) {
    s = book.insertSheet(SHEET);
    s.getRange(1, 1, s.getMaxRows(), COLS.length).setNumberFormat('@');
    s.getRange(1, 1, 1, COLS.length).setValues([COLS]);
    s.setFrozenRows(1);
  }
  return s;
}

function rows() {
  return sheet().getDataRange().getValues().slice(1)
    .map((r, i) => ({ row: i + 2, removed: r[1] !== '', data: parse(r[COLS.length - 1]) }))
    .filter(r => r.data);
}
function parse(v) { try { return JSON.parse(v); } catch (e) { return null; } }

function items() { return rows().filter(r => !r.removed).map(r => named(r.data)); }
function named(d) {
  const m = CONFIG.members.find(x => x.id === d.who);
  return Object.assign({}, d, { name: m ? m.name : '' });
}

function save(me, q) {
  const id = String(q.id || ''), recipe = q.kind === 'recipe';
  if (!/^[rn][0-9a-z]{8,30}$/.test(id) || (!recipe && q.kind !== 'note')) return { error: 'request' };
  const fields = recipe ? ['title', 'serves', 'time', 'ingredients', 'steps'] : ['text'];
  const item = { id: id, kind: q.kind, who: me.id };
  for (const f of fields) {
    item[f] = String(q[f] == null ? '' : q[f]).replace(/\r/g, '').trim();
    if (item[f].length > LIMITS[f]) return { error: 'long', field: f };
  }
  if (recipe ? !item.title || !(item.ingredients || item.steps) : !item.text) return { error: 'empty' };

  /* the page picks the id, so a retry after a lost reply never writes twice */
  const old = rows().find(r => r.data.id === id), now = new Date().toISOString();
  if (old && (old.data.who !== me.id || old.data.kind !== q.kind)) return { error: 'owner' };
  item.created = old ? old.data.created : now;
  if (old) item.updated = now;
  const line = [id, '', recipe ? 'دستور پخت' : 'یادداشت', me.name, plain(recipe ? item.title : item.text), item.created, JSON.stringify(item)];
  const s = sheet();
  s.getRange(old ? old.row : s.getLastRow() + 1, 1, 1, COLS.length).setValues([line]);
  return { item: named(item) };
}

function remove(me, q) {
  const r = rows().find(x => x.data.id === q.id);
  if (!r) return { ok: true };
  if (r.data.who !== me.id) return { error: 'owner' };
  sheet().getRange(r.row, 2).setValue('x');   /* kept in the sheet, hidden from the page */
  return { ok: true };
}

/* text beginning with = + - @ must not become a formula */
function plain(t) { return /^[=+\-@']/.test(t) ? "'" + t : t; }
