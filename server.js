const express = require('express');
const compression = require('compression');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');

const app = express();
app.set('trust proxy', 1);
const PORT = process.env.PORT || 3000;

// ── STORAGE (JSON file – no native modules) ────────────────────────────
const DATA_DIR = process.env.RAILWAY_VOLUME_MOUNT_PATH || process.env.DATA_DIR || path.join(__dirname, 'data');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
const DB_FILE = path.join(DATA_DIR, 'artisti.json');

let db;
function loadDB() {
  try {
    if (fs.existsSync(DB_FILE)) db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
  } catch (e) {
    console.error('DB read failed, trying backup:', e.message);
    try { db = JSON.parse(fs.readFileSync(DB_FILE + '.bak', 'utf8')); } catch (e2) {}
  }
  db = db || {};
  db.statuses = db.statuses || {};
  db.custom = db.custom || [];
  db.activity = db.activity || [];
  db.users = db.users || [];
  db.sessions = db.sessions || {};
  db.visits = db.visits || [];
}
function saveDB() {
  try {
    const tmp = DB_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(db), 'utf8');
    if (fs.existsSync(DB_FILE)) { try { fs.copyFileSync(DB_FILE, DB_FILE + '.bak'); } catch (e) {} }
    fs.renameSync(tmp, DB_FILE);
  } catch (e) { console.error('DB write failed:', e.message); }
}
loadDB();

// ── VENUE DATA (served only to logged-in staff) ────────────────────────
let VENUES = [];
try { VENUES = JSON.parse(fs.readFileSync(path.join(__dirname, 'venues.json'), 'utf8')); }
catch (e) { console.error('venues.json missing/invalid:', e.message); }

// ── PASSWORDS & SESSIONS ───────────────────────────────────────────────
function hashPassword(pw, salt) {
  salt = salt || crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(pw, salt, 64).toString('hex');
  return { salt, hash };
}
function checkPassword(pw, user) {
  const { hash } = hashPassword(pw, user.salt);
  const a = Buffer.from(hash, 'hex'), b = Buffer.from(user.pass_hash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const SESSION_DAYS = 14;
const uid = () => crypto.randomBytes(8).toString('hex');
const cleanName = s => String(s || '').trim().slice(0, 60);

function createUser({ username, display_name, password, role }) {
  const { salt, hash } = hashPassword(password);
  const u = {
    id: uid(), username: username.toLowerCase(), display_name: display_name || username,
    role: role === 'admin' ? 'admin' : 'staff', salt, pass_hash: hash, active: true,
    created_at: new Date().toISOString(), last_login: null
  };
  db.users.push(u);
  return u;
}

// First-run admin. Credentials come from Railway env vars, never from the repo.
(function bootstrapAdmin() {
  const name = (process.env.ADMIN_USERNAME || 'luke').toLowerCase();
  const envPw = process.env.ADMIN_PASSWORD;
  if (db.users.length === 0) {
    const pw = envPw && envPw.length >= 8 ? envPw : crypto.randomBytes(9).toString('base64url');
    createUser({ username: name, display_name: process.env.ADMIN_DISPLAY_NAME || 'Luke', password: pw, role: 'admin' });
    saveDB();
    if (!envPw || envPw.length < 8) {
      console.log('==================================================');
      console.log(' FIRST RUN – admin account created');
      console.log(' username: ' + name);
      console.log(' password: ' + pw);
      console.log(' Log in, then change it under Account. (Or set ADMIN_PASSWORD in Railway variables.)');
      console.log('==================================================');
    } else console.log('Admin account "' + name + '" created from ADMIN_PASSWORD.');
  } else if (process.env.ADMIN_RESET === 'true' && envPw && envPw.length >= 8) {
    const u = db.users.find(x => x.username === name);
    if (u) {
      const { salt, hash } = hashPassword(envPw);
      u.salt = salt; u.pass_hash = hash; u.active = true; u.role = 'admin';
      saveDB();
      console.log('Admin password reset for "' + name + '". Remove ADMIN_RESET now.');
    } else {
      createUser({ username: name, display_name: process.env.ADMIN_DISPLAY_NAME || 'Luke', password: envPw, role: 'admin' });
      saveDB();
      console.log('Admin account "' + name + '" created from ADMIN_PASSWORD. Remove ADMIN_RESET now.');
    }
  }
})();

function parseCookies(req) {
  const out = {};
  (req.headers.cookie || '').split(';').forEach(p => {
    const i = p.indexOf('=');
    if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
  });
  return out;
}
function setSessionCookie(req, res, token, maxAgeSec) {
  const secure = req.secure || req.headers['x-forwarded-proto'] === 'https';
  res.setHeader('Set-Cookie', `artisti_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure ? '; Secure' : ''}`);
}
function pruneSessions() {
  const now = Date.now();
  for (const k of Object.keys(db.sessions)) if (db.sessions[k].expires < now) delete db.sessions[k];
}

// ── MIDDLEWARE ─────────────────────────────────────────────────────────
app.use(compression());
app.use(express.json({ limit: '1mb' }));
// Block cross-site writes
app.use((req, res, next) => {
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    const o = req.headers.origin;
    if (o) { try { if (new URL(o).host !== req.headers.host) return res.status(403).json({ error: 'Bad origin' }); } catch (e) { return res.status(403).json({ error: 'Bad origin' }); } }
  }
  next();
});
app.use(express.static(path.join(__dirname, 'public')));

function auth(req, res, next) {
  const tok = parseCookies(req).artisti_session;
  if (tok) {
    const s = db.sessions[sha(tok)];
    if (s && s.expires > Date.now()) {
      const u = db.users.find(x => x.id === s.user_id);
      if (u && u.active) { req.user = u; req.sessionKey = sha(tok); return next(); }
    }
  }
  res.status(401).json({ error: 'Not logged in' });
}
function adminOnly(req, res, next) {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
  next();
}
const publicUser = u => ({ id: u.id, username: u.username, display_name: u.display_name, role: u.role, active: u.active, created_at: u.created_at, last_login: u.last_login });

// ── LOGIN ──────────────────────────────────────────────────────────────
const attempts = new Map();
function throttled(key) {
  const a = attempts.get(key);
  return a && a.count >= 8 && Date.now() - a.last < 15 * 60 * 1000;
}
function noteFail(key) {
  const a = attempts.get(key) || { count: 0, last: 0 };
  if (Date.now() - a.last > 15 * 60 * 1000) a.count = 0;
  a.count++; a.last = Date.now(); attempts.set(key, a);
}

app.get('/health', (req, res) => res.json({ status: 'ok', time: new Date().toISOString() }));

app.post('/api/login', (req, res) => {
  const username = String(req.body.username || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  const key = req.ip + '|' + username;
  if (throttled(key)) return res.status(429).json({ error: 'Too many attempts. Try again in 15 minutes.' });
  const u = db.users.find(x => x.username === username);
  if (!u || !u.active || !checkPassword(password, u)) {
    noteFail(key);
    return res.status(401).json({ error: 'Wrong username or password' });
  }
  attempts.delete(key);
  pruneSessions();
  const token = crypto.randomBytes(32).toString('base64url');
  db.sessions[sha(token)] = { user_id: u.id, expires: Date.now() + SESSION_DAYS * 864e5 };
  u.last_login = new Date().toISOString();
  saveDB();
  setSessionCookie(req, res, token, SESSION_DAYS * 86400);
  res.json({ ok: true, user: publicUser(u) });
});

app.post('/api/logout', (req, res) => {
  const tok = parseCookies(req).artisti_session;
  if (tok) { delete db.sessions[sha(tok)]; saveDB(); }
  setSessionCookie(req, res, '', 0);
  res.json({ ok: true });
});

app.get('/api/me', auth, (req, res) => res.json({ user: publicUser(req.user) }));

app.post('/api/change-password', auth, (req, res) => {
  const { current, next: np } = req.body;
  if (!checkPassword(String(current || ''), req.user)) return res.status(400).json({ error: 'Current password is wrong' });
  if (!np || String(np).length < 8) return res.status(400).json({ error: 'New password must be at least 8 characters' });
  const { salt, hash } = hashPassword(String(np));
  req.user.salt = salt; req.user.pass_hash = hash;
  // sign out other sessions
  for (const k of Object.keys(db.sessions)) if (db.sessions[k].user_id === req.user.id && k !== req.sessionKey) delete db.sessions[k];
  saveDB();
  res.json({ ok: true });
});

// ── ADMIN: STAFF MANAGEMENT ────────────────────────────────────────────
app.get('/api/admin/users', auth, adminOnly, (req, res) => {
  const counts = {};
  db.visits.forEach(v => { counts[v.user_id] = (counts[v.user_id] || 0) + 1; });
  res.json(db.users.map(u => ({ ...publicUser(u), visit_count: counts[u.id] || 0 })));
});

app.post('/api/admin/users', auth, adminOnly, (req, res) => {
  const username = String(req.body.username || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  const display_name = cleanName(req.body.display_name) || username;
  if (!/^[a-z0-9._@+-]{3,60}$/.test(username)) return res.status(400).json({ error: 'Username or email: 3-60 characters (letters, numbers, . _ - @ +)' });
  if (password.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters' });
  if (db.users.some(u => u.username === username)) return res.status(409).json({ error: 'That username already exists' });
  const u = createUser({ username, display_name, password, role: req.body.role });
  saveDB();
  res.json({ ok: true, user: publicUser(u) });
});

app.patch('/api/admin/users/:id', auth, adminOnly, (req, res) => {
  const u = db.users.find(x => x.id === req.params.id);
  if (!u) return res.status(404).json({ error: 'Not found' });
  const b = req.body;
  const activeAdmins = db.users.filter(x => x.active && x.role === 'admin');
  const losingAdmin = u.active && u.role === 'admin' && activeAdmins.length === 1 &&
    ((b.active === false) || (b.role && b.role !== 'admin'));
  if (losingAdmin) return res.status(400).json({ error: 'There must be at least one active admin' });
  if (b.display_name !== undefined) u.display_name = cleanName(b.display_name) || u.display_name;
  if (b.role === 'admin' || b.role === 'staff') u.role = b.role;
  if (typeof b.active === 'boolean') {
    u.active = b.active;
    if (!b.active) for (const k of Object.keys(db.sessions)) if (db.sessions[k].user_id === u.id) delete db.sessions[k];
  }
  if (b.password !== undefined) {
    if (String(b.password).length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters' });
    const { salt, hash } = hashPassword(String(b.password));
    u.salt = salt; u.pass_hash = hash;
    for (const k of Object.keys(db.sessions)) if (db.sessions[k].user_id === u.id) delete db.sessions[k];
  }
  saveDB();
  res.json({ ok: true, user: publicUser(u) });
});

function csvCell(v) { v = String(v == null ? '' : v); return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }
app.get('/api/admin/visits.csv', auth, adminOnly, (req, res) => {
  const rows = [['Date visited', 'Team member', 'Venue', 'Suburb', 'What was achieved', 'Follow-up notes', 'Follow-up date', 'Logged at']];
  [...db.visits].sort((a, b) => (b.date_visited || '').localeCompare(a.date_visited || '')).forEach(v =>
    rows.push([v.date_visited, v.staff_name, v.venue_name, v.suburb_name, v.outcome_notes, v.follow_up_notes, v.follow_up_date, v.created_at]));
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="artisti-visit-log.csv"');
  res.send('\ufeff' + rows.map(r => r.map(csvCell).join(',')).join('\r\n'));
});

// ── VENUES + DATA ──────────────────────────────────────────────────────
app.get('/api/venues', auth, (req, res) => res.json(VENUES));

app.get('/api/data', auth, (req, res) => {
  const statuses = Object.entries(db.statuses).map(([venue_key, v]) => ({ venue_key, ...v }));
  res.json({
    statuses, custom: db.custom,
    visits: db.visits,
    team: db.users.filter(u => u.active).map(u => ({ id: u.id, display_name: u.display_name })),
    me: publicUser(req.user)
  });
});

app.post('/api/status', auth, (req, res) => {
  try {
    const { venue_key, status, notes, contact_name, follow_up_date } = req.body;
    if (!venue_key) return res.status(400).json({ error: 'venue_key required' });
    const prev = db.statuses[venue_key] || {};
    db.statuses[venue_key] = {
      status: status || null, notes: notes || '', contact_name: contact_name || '',
      follow_up_date: follow_up_date || '', updated_at: new Date().toISOString(),
      updated_by: req.user.display_name,
      supplier: prev.supplier || '', supplier_by: prev.supplier_by || '', supplier_at: prev.supplier_at || ''
    };
    db.activity.unshift({ action: 'status_update', venue_key, details: 'Status: ' + (status || 'cleared'), rep_name: req.user.display_name, time: new Date().toISOString() });
    if (db.activity.length > 200) db.activity = db.activity.slice(0, 200);
    saveDB();
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Who supplies this venue. Any signed-in team member can set it.
const SUPPLIERS = { artisti: 'Artisti', bw: 'Black & White Espresso', unbranded: 'Unbranded supply', contract: 'Artisti contract roasted' };
app.post('/api/supplier', auth, (req, res) => {
  try {
    const { venue_key } = req.body;
    const supplier = String(req.body.supplier || '');
    if (!venue_key) return res.status(400).json({ error: 'venue_key required' });
    if (supplier && !SUPPLIERS[supplier]) return res.status(400).json({ error: 'Unknown supplier option' });
    const prev = db.statuses[venue_key] || { status: null, notes: '', contact_name: '', follow_up_date: '' };
    db.statuses[venue_key] = { ...prev, supplier, supplier_by: supplier ? req.user.display_name : '', supplier_at: supplier ? new Date().toISOString() : '' };
    db.activity.unshift({ action: 'supplier_update', venue_key, details: 'Supplier: ' + (supplier ? SUPPLIERS[supplier] : 'cleared'), rep_name: req.user.display_name, time: new Date().toISOString() });
    if (db.activity.length > 200) db.activity = db.activity.slice(0, 200);
    saveDB();
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/custom-venue', auth, (req, res) => {
  try {
    const v = req.body;
    if (!v.name || !v.suburb_name) return res.status(400).json({ error: 'name and suburb_name required' });
    const venue_key = 'custom__' + (v.suburb_id || 'custom') + '__' + Date.now();
    db.custom.push({ venue_key, ...v, added_by: req.user.display_name, created_at: new Date().toISOString() });
    saveDB();
    res.json({ ok: true, venue_key });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.delete('/api/custom-venue/:key', auth, (req, res) => {
  db.custom = db.custom.filter(v => v.venue_key !== req.params.key);
  saveDB();
  res.json({ ok: true });
});

// ── VISIT LOG ──────────────────────────────────────────────────────────
const isDate = s => /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s));
const txt = (s, n = 4000) => String(s || '').trim().slice(0, n);

app.post('/api/visits', auth, (req, res) => {
  const b = req.body;
  if (!b.venue_key) return res.status(400).json({ error: 'venue_key required' });
  if (!isDate(b.date_visited)) return res.status(400).json({ error: 'A valid date visited is required' });
  const outcome = txt(b.outcome_notes);
  if (!outcome) return res.status(400).json({ error: 'Add notes on what was achieved' });
  // Staff always log as themselves; admin may log on behalf of a team member.
  let who = req.user;
  if (b.user_id && b.user_id !== req.user.id) {
    if (req.user.role !== 'admin') return res.status(403).json({ error: 'You can only log your own visits' });
    who = db.users.find(u => u.id === b.user_id && u.active);
    if (!who) return res.status(400).json({ error: 'Unknown team member' });
  }
  const now = new Date().toISOString();
  const v = {
    id: uid(), venue_key: String(b.venue_key), venue_name: txt(b.venue_name, 120), suburb_name: txt(b.suburb_name, 80),
    date_visited: b.date_visited, user_id: who.id, staff_name: who.display_name,
    outcome_notes: outcome, follow_up_notes: txt(b.follow_up_notes),
    follow_up_date: isDate(b.follow_up_date) ? b.follow_up_date : '',
    created_by: req.user.id, created_at: now, updated_at: now
  };
  db.visits.push(v);
  db.activity.unshift({ action: 'visit', venue_key: v.venue_key, details: 'Visit logged', rep_name: who.display_name, time: now });
  if (db.activity.length > 200) db.activity = db.activity.slice(0, 200);
  saveDB();
  res.json({ ok: true, visit: v });
});

app.put('/api/visits/:id', auth, (req, res) => {
  const v = db.visits.find(x => x.id === req.params.id);
  if (!v) return res.status(404).json({ error: 'Not found' });
  if (req.user.role !== 'admin' && v.user_id !== req.user.id) return res.status(403).json({ error: 'You can only edit your own entries' });
  const b = req.body;
  if (b.date_visited !== undefined) { if (!isDate(b.date_visited)) return res.status(400).json({ error: 'Invalid date' }); v.date_visited = b.date_visited; }
  if (b.outcome_notes !== undefined) { const o = txt(b.outcome_notes); if (!o) return res.status(400).json({ error: 'Notes on what was achieved are required' }); v.outcome_notes = o; }
  if (b.follow_up_notes !== undefined) v.follow_up_notes = txt(b.follow_up_notes);
  if (b.follow_up_date !== undefined) v.follow_up_date = isDate(b.follow_up_date) ? b.follow_up_date : '';
  if (b.user_id && req.user.role === 'admin') {
    const w = db.users.find(u => u.id === b.user_id && u.active);
    if (w) { v.user_id = w.id; v.staff_name = w.display_name; }
  }
  v.updated_at = new Date().toISOString();
  saveDB();
  res.json({ ok: true, visit: v });
});

app.delete('/api/visits/:id', auth, (req, res) => {
  const v = db.visits.find(x => x.id === req.params.id);
  if (!v) return res.status(404).json({ error: 'Not found' });
  if (req.user.role !== 'admin' && v.user_id !== req.user.id) return res.status(403).json({ error: 'You can only delete your own entries' });
  db.visits = db.visits.filter(x => x.id !== v.id);
  saveDB();
  res.json({ ok: true });
});

app.get('/api/activity', auth, (req, res) => res.json(db.activity));

// ── FRONTEND ───────────────────────────────────────────────────────────
app.get('*', (req, res) => {
  if (req.path.startsWith('/api/')) return res.status(404).json({ error: 'Not found' });
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, () => {
  console.log('Artisti Sales Tool running on port ' + PORT);
  console.log('Data file: ' + DB_FILE + ' (volume: ' + (process.env.RAILWAY_VOLUME_MOUNT_PATH ? 'YES' : 'NO – data is lost on redeploy!') + ')');
  console.log('Venues loaded: ' + VENUES.reduce((n, s) => n + (s.cafes || []).length, 0));
});
