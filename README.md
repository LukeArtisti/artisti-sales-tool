# Artisti Coffee Roasters — Sales Route Planner

A live-sync sales rep tool covering the full route from Forster NSW to Tweed Heads, 
Gold Coast QLD, and the New England Tablelands.

## Features
- 300+ venues across NSW Coast, NSW Inland, and Gold Coast QLD
- Live sync — all reps see status changes in real time
- Add your own venues in the field (with address, phone, website, Google Maps & Reviews links)
- Hot / Warm / Not Interested / Skip status per venue
- Contact name + follow-up date fields per venue
- Rep name tracking — see who updated what
- Magnifying glass search by venue, suburb or coffee brand
- Filter by region or status
- Clickable venue names → website, Maps, Reviews links
- Artisti existing accounts highlighted

## Deploy to Railway

### 1. Create a new Railway project
- Go to railway.app → New Project → Deploy from GitHub repo
- Push this folder to a new GitHub repo first, OR use Railway CLI:

```bash
npm install -g @railway/cli
railway login
railway init
railway up
```

### 2. Set environment variables (optional)
No required env vars for basic operation. Railway auto-sets PORT.

For persistent storage, add a Railway Volume:
- Go to your service → Add Volume
- Mount path: /data
- The app will automatically use /data/artisti.db for the database

### 3. That's it
Railway will detect the package.json, run `npm install`, then `node server.js`.
Your tool will be live at your Railway URL (e.g. artisti-sales-tool.up.railway.app).

## Local Development

```bash
npm install
node server.js
# Open http://localhost:3000
```

## File Structure
```
artisti-sales-tool/
├── server.js          # Express API + SQLite backend
├── package.json       # Dependencies
├── railway.json       # Railway deployment config
├── public/
│   └── index.html     # Full frontend (all venue data + UI)
└── data/              # Auto-created — holds artisti.db
```

## API Endpoints
- GET  /api/data              — All statuses + custom venues
- POST /api/status            — Update venue status/notes
- POST /api/custom-venue      — Add a new custom venue
- DELETE /api/custom-venue/:key — Delete a custom venue
- GET  /api/activity          — Recent activity log

## Updating Venue Data
To add more venues, edit the SUBURBS array in public/index.html.
Each suburb entry follows this structure:

```javascript
{
  id: 'suburb-id',          // unique slug
  name: 'Suburb Name',
  state: 'NSW',             // or 'QLD'
  postcode: '2450',
  region: 'nsw-coast',      // nsw-coast | nsw-inland | qld-southern | qld-central | qld-northern | qld-inland
  route: 'NSW Route',
  cafes: [
    {
      stop: 1,
      name: 'Cafe Name',
      type: 'Cafe',         // Cafe | Bakery | Restaurant | Club | Kiosk | etc
      opens: '6:30am',
      closes: '2:00pm',
      address: '123 Main St, Town NSW 2450',
      phone: '(02) 1234 5678',
      website: 'https://example.com',
      maps: 'https://maps.google.com/?q=...',
      reviews: 'https://www.google.com/maps/search/...',
      rating: '⭐ 4.5 (200+)',
      brand: 'Allpress Espresso — current',   // or 'ARTISTI ✅' for existing customers
      notes: 'Sales talking points...'
    }
  ]
}
```
