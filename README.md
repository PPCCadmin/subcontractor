# Heartland Paving - Subcontractor CRM (MVP)

A Heartland-owned subcontractor intelligence platform built from the June 11 & July 8 BRD sessions.

## Quick Start
```bash
npm install
npm run dev
```
Opens at http://localhost:5173. This starts the API server (port 3001, saving to `./.data`) and the Vite dev server together.

There is no Microsoft sign-in locally. To preview as a user, run this in the browser console and reload:
`localStorage.setItem('dev-user-email', 'luke.norvid@heartlandpavingpartners.com')`
(remove it with `localStorage.removeItem('dev-user-email')` to see the read-only view).

## Build
```bash
npm run build && npm start
```

## Tech Stack
- React 18 + Vite
- MapLibre GL JS (OpenFreeMap Liberty vector tiles - no API key)
- Turf.js for geospatial math
- Nominatim (OpenStreetMap) for geocoding
- Node/Express server (`server/`) serving the app and a JSON API
- Azure Blob Storage for saved edits and ratings

## Data
1,857 subcontractors preloaded in public/subcontractors.json. They arrive in verified batches, each a spreadsheet:
- Batch 1: 1,539 Vetted ("Vetted 12_18_26", loaded 2026-12-21; it replaced the old list, see below).
- Batch 2: 45 DNU ("DNU part 1 Batch 2 12.21.26", added 2026-12-22).
- Batch 3: 273 Recommended ("Recommended 12.21.2026 Batch 3", added 2026-12-22).

A later batch is added to the list; it replaces nothing. Every row is loaded exactly as typed (addresses are never corrected), so a vendor that is in two batches appears twice.
Each sub's service categories come only from the services typed in its spreadsheet (`servicesRaw`): one category per typed service, nothing inferred from the company name, and a plant or supplier is not also given the general trade.
Map pins were looked up from each address: the US Census geocoder first, then OpenStreetMap for the addresses Census did not find. `locationAccuracy` is `exact` when the house number was matched (1,656) and `approximate` when only the street (96) or only the town (105) could be placed. A match is refused when the lookup changed the compass direction (East for West) of the typed street. A saved record always uses the pin from this file.
Edits never change that file: each edited or added subcontractor is saved as its own JSON document in storage and merged over the seed data when the app loads.

### The list before 2026-12-21 (backup)
Replacing the list deleted nothing:
- The previous starting list (4,968 subcontractors) is `server/backups/subcontractors-before-2026-12-21.json`.
- Edits, ratings and additions saved before then are still in storage under `subs/`. The current list saves under `subs-2026-12/` (`DATASET` in `server/store.js`), so the old documents are never touched.
- Admins can download both merged into one file: Admin tab > **Backup of the old list**.

To replace the list again: move the current `public/subcontractors.json` into `server/backups/`, put the new list in its place, and give `DATASET` a new name (pointing `ARCHIVE` and `REPLACED_ON` in `server/index.js` at the list being retired).

## Who can use it (Admin tab)
Admins manage access in the **Admin** tab:
- **Add people** by their Microsoft email. Anyone not listed can't see anything.
- **Business units:** give each person one or more business units; they only see subcontractors within each office's radius (set per business unit in the Admin tab, default 200 miles). Or tick **All business units**.
- **Limit a subcontractor to certain business units:** when adding a subcontractor, or in its Info tab, admins can pick "Only these business units". Then only people in those units (plus admins and people with all business units) see it, regardless of distance.
- **Admin:** can add, import, edit and rate subcontractors, sees everything, and can use the Admin tab. Everyone else is read-only.

Admins are edited in the Admin tab like everyone else. To prevent lockouts, the list must keep at least one admin and admins can't remove their own admin access. As a break-glass option, emails in the `ADMIN_EMAILS` environment variable on the container app are always admins. Business unit offices are listed in `server/businessUnits.js`. The access list is stored in storage as `settings/access.json`.

The server enforces all of this and relies on Azure Container Apps authentication (Easy Auth) requiring sign-in, so it can trust the signed-in user header.

## Saving edits (server storage)
| Setting | Effect |
|---|---|
| `AZURE_STORAGE_CONNECTION_STRING` | Save to Azure Blob Storage (container `subcontractors`, override with `STORAGE_CONTAINER`) |
| `DATA_DIR` | Save JSON files to that folder (local dev, or an Azure Files mount) |
| neither | App runs read-only; admins see a banner that saving isn't set up |

## Features (Phase 1 MVP)
- Apple-Maps style vector map with color-coded status pins
- Job location by address search OR click on map
- Radius search (5-500 miles) with visible circle
- Multi-select service and status filters
- Full sub detail: contacts, services, COI GL/Auto/WC dates, W-9, MSA, star rating, notes
- Edits auto-save to the server
- Distance-sorted results

## Status Colors
- Vetted (green) - Verified good performer
- New (blue) - Contract sent, not yet reviewed
- Unknown (gray) - Needs vetting
- Do Not Use (red) - Excluded
- Competitor (orange) - Acquired by Rose Paving / Atlantic Southern / etc.

## Service Taxonomy
Milling, Asphalt, Asphalt Plant, Concrete, Concrete Plant, Aggregate, Trucking, Dumping, Sealcoat, Sealcoat Suppliers, Striping, Crack Fill, Patching, Micro Paving, Soil Stabilization, Equipment Rental, Specialty Services, Testing

## Roadmap (Phase 2+)
- COI/W-9 file attachments (3-5 year retention)
- Monthly expiration email report to Lisa
- Admin permissions on Status field
- Awarded work checkbox with auto-vet
- Contractor rating form intake
- Project threshold flags (Maintenance / <$100k / $100k-$300k / Capital)
- OneCrew integration for execution tracking
- CSV/XLSX import for Lisa

Built for Todd, Lisa, Jim, Bill, Austin, Kirsten & the HPP team.

## Run with Docker
```bash
docker compose up --build -d
```
Open http://localhost:8080 (read-only unless you pass `-e AZURE_STORAGE_CONNECTION_STRING=...` or `-e DATA_DIR=...`)

Stop:
```bash
docker compose down
```
