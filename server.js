const express = require('express');
const cors = require('cors');
const compression = require('compression');
const path = require('path');
const fs = require('fs');

const app = express();
const PORT = process.env.PORT || 3000;

// Use a simple JSON file database — no native compilation needed
const DATA_DIR = process.env.RAILWAY_VOLUME_MOUNT_PATH || path.join(__dirname, 'data');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

const DB_FILE = path.join(DATA_DIR, 'artisti.json');

function loadDB() {
  try {
    if (fs.existsSync(DB_FILE)) return JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
  } catch(e) {}
  return { statuses: {}, custom: [], activity: [] };
}

function saveDB(db) {
  try { fs.writeFileSync(DB_FILE, JSON.stringify(db), 'utf8'); } catch(e) {}
}

// ── MIDDLEWARE ──────────────────────────────────────────────────────────
app.use(compression());
app.use(cors());
app.use(express.json({ limit: '2mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// ── ROUTES ──────────────────────────────────────────────────────────────
app.get('/health', (req, res) => res.json({ status: 'ok', time: new Date().toISOString() }));

// Get all data
app.get('/api/data', (req, res) => {
  const db = loadDB();
  const statuses = Object.entries(db.statuses).map(([venue_key, v]) => ({ venue_key, ...v }));
  res.json({ statuses, custom: db.custom || [] });
});

// Update venue status
app.post('/api/status', (req, res) => {
  try {
    const { venue_key, status, notes, contact_name, follow_up_date, rep_name } = req.body;
    if (!venue_key) return res.status(400).json({ error: 'venue_key required' });
    const db = loadDB();
    db.statuses[venue_key] = {
      status: status || null,
      notes: notes || '',
      contact_name: contact_name || '',
      follow_up_date: follow_up_date || '',
      updated_at: new Date().toISOString(),
      updated_by: rep_name || 'unknown'
    };
    db.activity = db.activity || [];
    db.activity.unshift({ action: 'status_update', venue_key, details: `Status: ${status||'cleared'}`, rep_name: rep_name||'unknown', time: new Date().toISOString() });
    if (db.activity.length > 100) db.activity = db.activity.slice(0, 100);
    saveDB(db);
    res.json({ ok: true });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

// Add custom venue
app.post('/api/custom-venue', (req, res) => {
  try {
    const v = req.body;
    if (!v.name || !v.suburb_name) return res.status(400).json({ error: 'name and suburb_name required' });
    const db = loadDB();
    const venue_key = 'custom__' + (v.suburb_id||'custom') + '__' + Date.now();
    db.custom = db.custom || [];
    db.custom.push({ venue_key, ...v, created_at: new Date().toISOString() });
    saveDB(db);
    res.json({ ok: true, venue_key });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

// Delete custom venue
app.delete('/api/custom-venue/:key', (req, res) => {
  try {
    const db = loadDB();
    db.custom = (db.custom || []).filter(v => v.venue_key !== req.params.key);
    saveDB(db);
    res.json({ ok: true });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

// Activity log
app.get('/api/activity', (req, res) => {
  const db = loadDB();
  res.json(db.activity || []);
});

// Serve frontend
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, () => {
  console.log(`Artisti Sales Tool running on port ${PORT}`);
  console.log(`Data directory: ${DATA_DIR}`);
});
