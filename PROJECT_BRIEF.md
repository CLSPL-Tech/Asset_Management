# CLSPL Asset Management App: project brief for Claude

Paste this file at the start of a new Claude chat or Project so Claude understands the project before you ask for changes.

## 1. What this is
A mostly-free, mobile-friendly web app for CLSPL to track physical assets (furniture, appliances, electronics) across 42 properties, up to about 100,000 assets. Every asset gets a QR label. People scan it to open the asset, audit it, or move it.

- Owner and requester: Sourabh (CLSPL). Beginner in JavaScript, intermediate-advanced in SQL, intermediate in Python.
- Live app: https://clspl-tech.github.io/Asset_Management/ (GitHub Pages, repo `CLSPL-Tech/Asset_Management`, branch `main`)
- Backend: Supabase free plan, Mumbai region (project ref `jgrdeytnvvucsuysemlx`).
- No build step. Plain static files: `index.html`, `app.js`, `config.js`.
- Libraries loaded from CDN: supabase-js v2, html5-qrcode (scanner), qrcodejs (labels), SheetJS xlsx 0.18.5 (Excel download).

## 2. Files in the repo
| File | Purpose |
|---|---|
| `index.html` | Layout, CSS (blue theme, charts), script tags |
| `app.js` | The whole app (hash routing, views, Supabase calls) |
| `config.js` | Supabase URL and publishable key, label heading, label size. **Lives only on the user's GitHub copy. Never put it in a zip, and never print its contents.** |
| `schema.sql` | Full database setup. Idempotent: safe to run again on top of any older version. Run it in Supabase SQL Editor. Not stored in the repo. |
| `SETUP.md` | Setup and upgrade steps per version |
| `asset_import_template.csv` | Template for bulk import |

## 3. Roles
| Role | Can do |
|---|---|
| procurement | Everything: company and property details, users, bulk deactivate/reactivate, delete-like actions |
| projects | Add and assign assets, rooms, floors, categories, items, room types, import, print, audit |
| auditor | Scan, audit (Audited OK), see what is not audited, reports; read-only elsewhere |
| pending | New sign-up with no access (`my_role()` returns null) |

## 4. Data model (Supabase Postgres)
- `profiles` (id, email, full_name, role) linked to Supabase Auth.
- `company` (single row: name, gst, label_title).
- `properties` (name, latitude, longitude, store_location, audit_radius_m default 500, active).
- `floors` (property_id, name, sort, active).
- `rooms` (property_id, floor_id, room_type_id, name, active).
- `room_types` (Studio, 1-4 BHK each with or without washroom, Common washroom, Common area; editable).
- `asset_categories` and `asset_items` (two levels: category then item; item names unique across categories).
- `assets` (tag_no identity shown as AST-00001, category, item_type, name, size, description, property_id, room_id, in_store, status working/repairable/damaged, purchase and warranty fields, photo_url, last_audited_at/by/verified, active).
- `movements` (history: assign, transfer, status, audit, deactivate, reactivate; who, when, where).
- View `active_assets` and RPC functions: `asset_summary`, `audit_pending`, `audit_report`, `audit_asset`, `assign_bulk`, `assign_spread`, `set_assets_active`, `item_types`, `distance_m`.

## 5. Rules that must not break
- **Nothing is deleted.** Assets, rooms, floors, properties are deactivated and can be reactivated. A room cannot be deactivated while it has active assets; a floor while it has active rooms; a property while it has active rooms or assets.
- **Row Level Security** is on every table. Role checks happen in the database (`my_role()`), never only in the browser.
- **Secrets:** only the publishable key is ever in the browser. The Supabase secret key must never be in app files or chat. (An earlier secret key was exposed and must be rotated or deleted.)
- **Audit rule:** the audit is accepted only if the person is within the property's radius (default 500 m) of its saved pin. If the property has no pin, or location is unavailable, it is recorded as "location not verified".
- Free-tier limits (as far as known): 500 MB database, 1 GB file storage. Photos for 100,000 assets would need the Pro plan (about $25/month).
- Large operations go in chunks (2000 for bulk, 500 for imports) and lists are paged (50).

## 6. What the app does today (v10, live)
- **Summary:** totals, condition donut, audited vs not audited donut, bars by property, top items.
- **Assets & Properties list:** search, filters (property, item, status, audit, date), room chips, Show deactivated, bulk assign (one place or spread across rooms by floor and room type), bulk deactivate/reactivate.
- **Add asset:** category, item, then optional property, floor, room. No QR step after saving. Optional name, size, photo.
- **Print QR:** choose by property, floor, room, category, item, tag range or single asset. 5 cm labels, 15 per A4, up to 10,000 copies.
- **Import:** CSV or Excel with template; optional `category` column; new categories and items are added to Settings automatically.
- **Scan:** scan a QR to open an asset; **Audited OK** button with audit history.
- **To audit:** rooms with assets still to audit, per-room progress bars. **Report:** audited vs not audited on screen, per property and room, with Excel download.
- **Settings:** company (name, GST, label heading), properties, floors, rooms (property, floor, room type, then room numbers; `201-210` makes ten), room types, categories and items.
- **Users:** Procurement gives roles to people who signed up.

## 7. Current build (v11, in progress)
Requested on 2026-11-25 and 2026-12-01:
1. Everything about assets, properties and users moves **inside Settings**. Main tabs become Summary, Print QR, Scan, To audit, Report, Settings (auditors: Scan, To audit, Report, Summary).
2. Settings gets chips: Company, Properties, Floors, Rooms, Room types, Categories, **Assets** (the full list, add, bulk assign, deactivate), **Import**, **Users**.
3. Summary, To audit and Report must still let people see the assets (tap a property, room or number to open a read-only asset list with a Back button; auditors included).
4. **Users in Settings:** Procurement creates a user (name, email, role, temporary password) and can block or unblock them. A blocked user cannot log in or see data. The sign-up box is removed from the login page. Creating a login with a password needs a small Supabase Edge Function using the server-side service key (deployed in the Supabase project, key never in the app).

## 8. Not built or undecided
- Linen tracking (on hold while the user thinks).
- Scanner hardware or API integration (possibly with Cribb, the user's ERP); not decided.
- Excel export of the assets list; quick audit mode.
- Audit without location: currently "location not verified" is allowed (option B); user has not chosen finally.

## 9. How to work with Sourabh
- He sends requirements over several messages. First restate what you understood with a short **Understood / Assumption / Unclear** block and a numbered **Requirements so far** list. Ask at most one question. **Do not build until he says "go ahead".**
- Keep replies short and plain. No emojis. Use his terms: property, room, floor, Procurement, Projects, Auditor, Cribb.
- Deliver code as files (zip for several files), without `config.js`. After building, list which numbered requirements were covered and which were not.
- Test before delivering: run `schema.sql` twice on a local Postgres, test roles with `set role authenticated` and `request.jwt.claim.sub`, run `node --check app.js`, and smoke-test the three roles in headless Chrome with a stubbed Supabase.
- Upgrade steps for him each time: run the new `schema.sql` in Supabase SQL Editor, upload `app.js` and `index.html` (never `config.js`) to GitHub, hard refresh with Ctrl+F5.
- Direct changes to GitHub or Supabase are done only when he asks, through his signed-in browser. Never enter passwords for him.
