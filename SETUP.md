# Asset Manager - setup (about 20 minutes)

> **Important, from v44:** `app.js` no longer exists. It was split into ten files that `index.html` loads in this order: `core.js`, `router.js`, `assets.js`, `labels.js`, `scan.js`, `import.js`, `audit.js`, `structure.js`, `settings.js`, `main.js`. Every older instruction below that says "upload `app.js`" now means "upload those ten files" (only the ones that changed). `backup.js` (the Backup download in App settings) loads before them. The old `app.js` may still sit in the repository but nothing loads it. Browser tests are in the `tests` folder (see `tests/README.md`).

Files: `index.html`, the app scripts, `config.js` (the web app), `schema.sql` (the database), `asset_import_template.csv` (example import file).

## 1. Create a free Supabase account and project
1. Go to supabase.com, click **Start your project**, sign in with GitHub or email.
2. Click **New project**. Name it, use **Generate a password** and save it, choose the Mumbai region, Free plan. Leave "Enable Data API" and "Automatically expose new tables" ticked.
3. Wait 1 to 2 minutes.

## 2. Create the tables
1. Left bar > **SQL Editor** > **New query**.
2. Paste ALL of `schema.sql` and click **Run**. "Success" means done.
3. If you ever get a newer `schema.sql`, run it the same way. It is safe to run again; it does not delete data.

## 3. Copy your two keys into the app
1. **Project Settings** (gear) > **API Keys** / **Data API**.
2. Copy the **Project URL** and the **anon public** key (never the service_role key).
3. Paste them into `config.js` between the quotes. `LABEL_TITLE` is the text printed on every QR label (set to "CLSPL Asset").

## 4. Make sign-up easy
**Authentication** > **Sign In / Providers** > **Email**: turn **Confirm email** off.

## 5. Put the app online (needed for phone camera and location)
Netlify Drop: app.netlify.com/drop, drag the folder holding `index.html`, every `.js` file and `config.js`. You get an https address. Optionally put that address into `APP_URL` in `config.js` and upload again, so QR codes always use it.

## 6. First login
1. In the app type your name, email, password and click **Create account**. You see "Waiting for approval".
2. In Supabase SQL Editor run (use your email):
   `update profiles set role = 'procurement' where email = 'you@example.com';`
3. Sign out and in again. Other people create their own accounts; give them a role in the **Users** tab. Until then they see nothing.

## 7. Normal use
- **Properties tab (Procurement):** add each property, its geo location ("Use my current location" while standing there), store location, and rooms. Rooms can be added in bulk (101, 102, Lobby).
- **Add asset:** fill the form. "Number of copies" creates that many separate assets, each with its own tag and QR.
  - **Bought first, placed later:** Procurement can leave **Property** as "Not assigned". Room and status stay empty, and the asset shows as **Unassigned**.
  - **Assigning:** the Projects team opens the asset (Assets tab, filter **Unassigned**) and fills **Property, Room (or Store) and Status**. All three are required; once an asset is assigned it always has a status. After saving, the label page opens for that asset.
  - **Printing:** only assigned assets print labels, because the label shows property and room. Until assigned, an asset cannot be audited, transferred or have its status changed.
- **Import tab:** upload an Excel or CSV file (format below).
- **Print QR tab:** pick Property, Room, Asset. Up to 100 labels show per page; use Next labels for more. Each label reads "CLSPL Asset", the QR, the tag number (AST-00012), item, property and room.
- **Scan tab (all roles):** scan the QR, or type the tag number. The auditor can change status and transfer to another room, another property, or a property's store.

## Import file format
Excel (.xlsx) or CSV, first sheet, **row 1 = these headers exactly** (small letters, underscores), in any order:

| Header | Required? | What to enter | Example |
|---|---|---|---|
| item_type | Yes | What the item is | Chair |
| description | No | Make / model / serial | Voltas 1.5 ton |
| property | If placed | Property name exactly as in the Properties tab. Empty = not assigned yet | Property A |
| room | If placed | Room name exactly as in the app, or STORE. Empty = not assigned yet | Lobby |
| status | If placed | working, repairable or damaged. Empty = not assigned yet | working |
| purchase_date | No | YYYY-MM-DD (DD/MM/YYYY also works) | 2025-04-15 |
| purchase_cost | No | Cost of ONE item, numbers only | 2500 |
| vendor | No | Vendor name | ABC Furniture |
| warranty_until | No | Last day of warranty | 2027-04-14 |
| notes | No | Any note | |
| quantity | No | Identical items this row creates, each with its own tag and QR (blank = 1, max 10,000) | 10 |

Rules:
- The columns **property, room and status must exist** in row 1 even if the cells are empty (this catches misspelled headers).
- **Not placed yet:** leave property, room and status all empty. **Placed:** property, room and status must all be filled. A row with only some of them is rejected.
- The property must already exist. A room must exist too, unless you are Procurement and tick "Create rooms that do not exist yet".
- The whole file is checked first and every mistake is listed by row number. Nothing is saved until the file is clean.
- Spelling of property and room is matched ignoring capital letters.
- In Excel, set date columns to Text or type dates as 2025-04-15. The screen shows the first rows after parsing so you can check dates before importing.
- Big files: 500 assets are saved per request, so 100,000 assets takes a few minutes. Import one property at a time, from a computer, and keep the tab open.
- After import, press **Print their QR labels**. Unassigned assets in the file are skipped on that page.

## Upgrading to a newer version
1. Supabase > SQL Editor > paste the new `schema.sql` > Run. It is safe on top of existing data.
2. On GitHub, upload the new script files and `index.html` (Add file > Upload files, same names, commit).
3. **Do not upload `config.js` again** unless the keys changed. The copy in the zip may hold placeholders, and uploading it would break the live site.
4. Hard-refresh the app (Ctrl+F5). GitHub Pages can take a minute or two to update.

## Free-tier notes
- Free Supabase: about 500 MB database (enough for 100,000 assets), about 1 GB photo storage, no automatic backups, pauses after about a week of no use. Photos are optional; use them for valuable items. For all assets with photos, daily backups and no pausing, use Pro (about $25 a month).
- Photos are shrunk before upload and kept in a public bucket: anyone with the exact photo link can view it.


## Version 4 changes

**Upgrade:** (1) Supabase > SQL Editor > paste the new `schema.sql` > Run (safe on existing data). (2) On GitHub upload only `app.js` and `index.html`. Do NOT upload `config.js` again (it holds your keys). Optional: add the line `LABEL_MM: 50,` to your own config.js; 50 is the default. (3) Hard refresh with Ctrl+F5.

**Labels:** 50 mm (5 cm) square, 3 across and 5 down = 15 per A4 sheet; 90 labels (6 sheets) show at a time, use "Next labels" for more. In the print window choose A4, Scale 100%, Margins None, and untick "Headers and footers". Use A4 sticker sheets with 15 labels of 50 x 50 mm, or print on plain paper and cut along the dashed lines. Check the first sheet on plain paper before using stickers.

**Assigning one asset:** two buttons, "Assign" (stays on the asset) and "Assign and print label".

**Bulk assign:** Assets > Property filter = "Unassigned". A Bulk assign box appears (Procurement and Projects only).
- Put them all in one place: choose property, room (or Store), status. Tick rows in the list to assign only those, or leave nothing ticked and enter How many (blank = all matching). Use the Item filter, e.g. Chair.
- Spread across rooms: set the Item filter (e.g. Chair), items per room (e.g. 2), tick the rooms that should receive items (all start ticked, untick the ones to exclude; Store only if you tick it). Items are taken in tag order. If there are not enough assets for every ticked room, nothing is assigned.
- After a run, a "Print labels for these" button appears. Nothing prints automatically.

**Limits:** copies per asset form and `quantity` per import row are now up to 10,000 (saved in batches of 500).

## Version 5 changes

**Upgrade:** (1) Supabase > SQL Editor > paste the new `schema.sql` > Run (safe on existing data). (2) On GitHub upload only `app.js` and `index.html`. Do NOT upload `config.js`. (3) Hard refresh with Ctrl+F5.

**Audited OK:** open an asset (scan its QR) > Audit card > optionally add a note > **Audited OK**. Auditor, Projects and Procurement can do this. Each press is saved in the asset's **Audit history** with date, time, name, and the place and status the asset had at that moment (GPS too if the phone allows it). The latest audit shows on the asset page and in a **Last audited** column on the Assets list. Unassigned assets cannot be audited.

**Audit filters (Assets list):** Audit = "Audited at least once", "Never audited", or "Not audited since..." with a date (assets never audited are included). The Summary shows audited and not-audited counts, per property too.

**Bulk delete (Procurement only):** Assets list > open "Bulk delete". Tick rows, or leave nothing ticked and set filters; all assets matching the filters are deleted together with their history. More than 20 assets needs you to type DELETE. At least one tick or filter is required, so "delete everything" is not possible by accident. This cannot be undone.

**Login page:** "New user?" now has its own Name, Email and Password boxes, separate from the sign-in boxes.

## Version 6 changes (audit must be done at the property)

**Upgrade:** (1) Supabase > SQL Editor > paste the new `schema.sql` > Run. (2) On GitHub upload only `app.js` and `index.html`. Do NOT upload `config.js`. (3) Hard refresh with Ctrl+F5.

**Audit radius:** Properties > each property now has an **Audit radius** (metres, default 500). Procurement can change it (use a larger value for a big campus). Make sure every property has its latitude and longitude saved ("Use my current location" while standing at the property).

**How auditing now works:** when an auditor opens an asset (scan), the app checks their location automatically.
- At the recorded property (within its radius): **Audited OK** is enabled.
- At a different property: a prompt says the asset is recorded at X but you are at Y, with a one-step **Transfer to Y now** (choose room or Store). **Audited OK** stays disabled until the transfer is done.
- Away from every property: **Audited OK** is disabled and the app says how far you are.
- Location cannot be read, or the recorded property has no pin: the audit is allowed and the entry is marked **location not verified** (shown in the Audit history and on the asset page).
The same rule is enforced in the database, so it cannot be skipped. If two properties are within each other's radius, the recorded property wins.

## Version 7 changes

**Upgrade:** (1) Supabase > SQL Editor > paste the new `schema.sql` > Run. (2) On GitHub upload `app.js`, `index.html` (and `asset_import_template.csv` if you keep a copy there). Do NOT upload `config.js`. (3) Hard refresh with Ctrl+F5.

**Name, size, description:** the Add / Edit asset form now has **Name** (optional, e.g. "Executive chair") and **Size** (optional, e.g. "6 x 3 ft", "King", "1.5 ton") next to **Description**. Item type stays as the group used for counts and summaries (Chair, Split AC). Name and size show in the asset list, the asset page, and on the QR label (the label shows the name if there is one, otherwise the item type). Search finds assets by name.

**Photo:** already available. In Add / Edit asset use the Photo box (on a phone it opens the camera). It is resized to about 1 MB or less before upload. Photos for all 100,000 assets need the Supabase Pro plan.

**Projects team and rooms:** the Projects role now has a **Rooms** tab where it can add and delete rooms for any property. Only Procurement can add or edit properties themselves.

**To audit tab (Auditor, Projects, Procurement):** choose a property and how to count "not audited" (never audited, or not audited in the last 30 / 90 / 180 / 365 days). You get every room and the Store with how many assets are not audited. Tap a room to open the list of exactly those assets, then scan each one at the property and press Audited OK. "Show all of them" lists the whole property. (The Assets list also still has the Audit filter.)

**Import file:** two new optional columns, `name` and `size`, right after `item_type`. Existing files that do not have them still work. Download the new template from the Import tab or use `asset_import_template.csv`.

## Version 8 changes

**Upgrade:** (1) Supabase > SQL Editor > paste the new `schema.sql` > Run. (2) On GitHub upload only `app.js` (and `index.html` if you want to be safe). Do NOT upload `config.js`. (3) Hard refresh with Ctrl+F5.

**Properties tab (Procurement and Projects) is now one screen: property > rooms > assets.**
1. The first screen lists every property with its asset counts (total, working, repairable, damaged, audited) and room count. Procurement also gets **+ Add property** here.
2. Tap a property: its rooms and the Store, with asset counts and how many were never audited. Buttons: all assets of this property, and To audit. Procurement can edit the property (name, pin, radius, store) under "Edit property". Procurement and Projects can add and delete rooms.
3. Tap a room: the assets in that room (50 per page). Tap an asset to open it. Procurement and Projects get **Print labels for this room**.
The Assets tab stays for searching across all properties.

**Report tab (all roles): audited vs not audited.**
- Choose All properties or one property, and what counts as audited: audited at least once, or audited in the last 30 / 90 / 180 / 365 days.
- Shows assets placed, audited, not audited and % audited, by property; with a property chosen, also by room (including the Store). Below that is the list of not-audited assets (first 200 on screen).
- **Download Excel** gives a file with three sheets: By property, By room, and Not audited assets (the full list, not just 200).
- Assets not assigned to a property yet are left out because they cannot be audited.

## Version 9 changes (properties and assets in one tab)

**Upgrade:** only `app.js` and `index.html` changed (no database change, no new `schema.sql` needed if you ran the v8 one). Upload both to GitHub. Do NOT upload `config.js`. Hard refresh with Ctrl+F5.

The separate **Properties** tab is gone. Everything is in the **Assets** tab:
- **Property chips** at the top: All, each property with its asset count, and "Not assigned yet". Tap one to filter the list.
- **Room chips** appear when a property is chosen: All rooms, each room, and the Store, with counts. Tap one to filter to that room.
- **Settings and rooms** (opens under the chips when a property is chosen): Procurement can edit the property (name, store, map pin, audit radius). Procurement and Projects can add rooms and delete rooms. Procurement adds a new property under "+ Add property" when All is selected.
- **Print labels for these** (Procurement and Projects, when a property is chosen) prints the labels of the assets currently shown, for example one room.
- Search, item, status and audit filters, bulk assign (on "Not assigned yet"), bulk delete and + Add asset work as before.
Old bookmarks to the Properties page open the Assets tab.

## Upgrading to v10 (Settings, floors, categories, deactivate, graphs)

1. Supabase > SQL Editor > paste all of the new `schema.sql` > Run. It is safe to run again; existing data is kept.
2. Upload the new `app.js` and `index.html` to GitHub (do not replace `config.js`). Hard refresh with Ctrl+F5.

What is new:
- **Settings tab** (Procurement and Projects): Company (name, GST, heading printed on QR labels), Properties, Floors, Rooms (property > floor > room type, then room numbers; `201-210` creates ten rooms), Room types, Asset categories and items. Only Procurement edits company and property details.
- Existing rooms stay as they are and show "no floor" until you set one.
- **Add asset**: choose Category, then Item, then optionally Property > Floor > Room. After saving you stay on the asset list; no QR screen appears.
- **Print QR**: choose directly by property, floor, room, category, item, tag number range, or a single asset.
- **Bulk assign**: pick property, then floor and room type to narrow the room list; spread mode groups rooms by floor.
- **Nothing is deleted any more.** Assets, rooms, floors and properties are deactivated and can be reactivated. Procurement ticks "Show deactivated" on the asset list to see and reactivate assets. A room cannot be deactivated while it has active assets, a floor while it has active rooms, a property while it has active rooms or assets.
- **Colours and graphs**: Summary (condition and audited donuts, audited vs not audited by property, top items), Report, and To audit (per-room bars).
- **Import**: optional `category` column; new categories and items are added to Settings automatically.

## Upgrading to v11 (everything inside Settings, users created by Procurement)

1. Supabase > SQL Editor > run the new `schema.sql` (adds the "blocked" flag; safe to re-run).
2. Supabase > Edge Functions > create a function named `admin-users` and paste `functions/admin-users.ts` into it > Deploy. Leave "Verify JWT" on. (This is what lets Procurement create logins; the secret key stays inside Supabase.)
3. Upload `app.js` and `index.html` to GitHub (not `config.js`). Hard refresh with Ctrl+F5.
4. Optional: Supabase > Authentication > Sign In / Providers > turn off "Allow new users to sign up", so nobody can sign up from outside.

What changed:
- Main tabs are now Summary, Print QR, Scan, To audit, Report, Settings. Assets, Import and Users are chips inside Settings.
- Summary rows open that property's or item's asset list. Auditors see the same list read-only with a Back button.
- Settings > Users (Procurement): create a user with a temporary password, change role, block or unblock, set a new password.
- The sign-up box is gone from the login page. Blocked users see "Access blocked".

## Upgrading to v12 (consistent Settings, Structure view)
No database change. Replace `index.html` and `app.js` on GitHub (keep your `config.js`). Press Ctrl+F5 on the app afterwards.
- **Structure** replaces the Properties, Floors and Rooms chips. Switch between **Visual** (tree on the left, details on the right) and **List** (tables) at the top right. Both edit the same data, and the choice is remembered on that device.
- Every Settings screen now has its title on the left and its main button ("+ Add ...", or "Edit" for Company) at the top right. Adding and editing always open the same pop-up panel, with Cancel and Save at the bottom right. Deactivate and Block ask for confirmation in the same panel style.
- Visual view: click a property, then a floor, then a room; type a floor name in the tree and press Enter to add it; "+ Add rooms" creates many at once with a room type; drag a room onto another floor of the same property to move it.
- Property, Floor, Room type, Room is now the order everywhere rooms are picked: asset form, assign and transfer on the asset page, bulk assign, and Print QR.
- The Summary tab ends with a read-only copy of the structure (also for auditors).
- The audit report no longer stops at the first 1000 room rows (it now reads every page).
- **v12.1, everything also from the Visual view (no database change):**
  - Room panel: **+ Add asset** (new assets go straight into that room), **Assign existing** (purchased but unassigned assets), **Print QR** for the room, and tick boxes on the asset list for **Move**, **Change status**, **Print QR** and **Deactivate** (Deactivate is Procurement only).
  - Floor panel: **Spread assets** (same number of an item to each ticked room, optional room-type filter), **Print QR** for the floor, and a **Print QR** link on each room-type heading.
  - Property panel: **Print QR** for the property and **To audit** (opens that property's pending list).
  - Print QR opens with the Property, Floor, Room type and Room already chosen.
- **To go back to v11:** put the old `index.html` and `app.js` (in `asset-app-v11-rollback.zip`) back on GitHub. Nothing in the database needs undoing.

## v28 - RFQ2 mandatory, yearly budgets, dashboard
Run `poschema28.sql` in the Supabase SQL editor, then upload `po2.js`, `po3.js`, `po4.js` and `index.html`.
- Every approved indent must go through RFQ2: the "Order directly" button is gone and the server rejects the old route. "+ New PO / WO" is unchanged.
- Budget: enter one amount for the year (spread equally over 12 months), or tick "Enter month by month".
- Dashboard: headline summary, five KPI cards, budget vs spend running-total chart (All / CAPEX / OPEX) with a year-end pace note, budget health by project (green under 80%, amber 80 to 100%, red over), and a Needs attention list. Financial year selector added. Older charts sit under "Spend analysis".
- Discard page heading has no number; the "Latest version only" checkbox lines up with its label.
- Rollback: previous po2.js, po3.js, po4.js, index.html, and the commented block at the bottom of `poschema28.sql`.

## v29 - vendor quote form, integration API, theme A card fix
Run `poschema29.sql` in the Supabase SQL editor, then upload `quote.html`, `po2.js`, `po3.js` and `index.html`.
- Vendor quote form: when an RFQ is open, the Email button and a new "Copy link" button give each invited vendor a private link (`quote.html?t=...`). The vendor needs no login. Their quote shows in the comparison as "Online quote from vendor"; procurement clicks Review, then "Use these rates" to take it into the comparison. The form stops when the RFQ is not open, is past its due date, or is closed with "Close vendor form". Switch it off for everyone in Masters, PO settings.
- Integration API (read only): off by default. Admin turns it on in PO settings and creates keys there. Call `POST <SUPABASE_URL>/rest/v1/rpc/api_v1` with the anon key in the `apikey` header and `{"p_key", "p_resource", "p_params"}` in the body. Resources: orders, invoices, vendors, projects, rfqs.
- Dashboard: the small trend line in the KPI card now sits on its own line under the text.
- Rollback: the commented block at the bottom of `poschema29.sql`, and the previous po2.js, po3.js, index.html from GitHub history. Delete quote.html.

## v30 - bills follow Receive, advance recovery, Gmail email
Run `poschema30.sql` in the Supabase SQL editor, then upload `po3.js`, `po4.js` and `po5.js`.
- RFQ Email button now opens a Gmail compose window (vendor, subject, items and private quote link filled in) instead of a desktop mail program. If the browser blocks the new window, a pop-up shows an "Open Gmail" button and "Copy message".
- RA bill: quantities are pre-filled from approved receipts not yet billed (never more than the order balance), a Received column is shown, and "Fill again from Receive" resets them.
- Plain bill: taxable and GST are pre-filled from approved receipts not yet billed.
- Advance recovery: the bill pages show the advance paid, recovered and left. Recovery is pro-rata to the order value when the box is empty and the last bill takes what is left; type an amount to override, or 0 to recover nothing. It cannot be more than the advance left. Plain bills have a new "Advance adjusted" box; the bill total is the net payable.
- 3-way match box: new lines "Received, not yet billed", "Advance recovered on bills", "Advance still to recover". The warning "Invoiced and advance together are more than the order value" now subtracts the advance already recovered. The last line is renamed "Booked invoices less paid" because it only covers bills already booked.
- Rollback: run `poschema30_rollback.sql`, and put back the previous po3.js, po4.js and po5.js from GitHub history.

## v31 - advance recovery is locked, email says why there is no form link
Run `poschema31.sql` in the Supabase SQL editor (after poschema30.sql), then upload `po3.js`, `po4.js` and `po5.js`.
- The advance recovery on a bill or RA bill is worked out by the database (pro-rata to the order value, the last bill takes what is left) and shows as a read-only figure. A value typed or sent by the screen is ignored. Orders with no advance booked keep the editable mobilisation box on RA bills.
- A saved draft is recalculated each time it is saved. Bills already saved keep their figure.
- RFQ Email: when the email has no online quote link, a message says why (RFQ no longer open, form closed on the RFQ, form switched off in PO settings).
- Rollback: run `poschema30.sql` again and put back the previous po3.js, po4.js and po5.js from GitHub history.

## v32 - automatic RFQ emails (Test / Live account), revised quotes go to Negotiated, Kind on RA pages
Order: run `poschema32.sql` in the Supabase SQL editor; deploy the `send-rfq-email` function; upload `po2.js`, `po3.js`, `po4.js`, `po5.js`; then fill in the new "Email sending" card in PO settings.
- Revised vendor quotes: when a vendor sends a new version after an earlier one was taken in, "Use these rates" puts the new rates in as the negotiated rates and keeps the quoted rates. The first version taken in still goes to Quoted rate. If the revised rate equals the quoted rate, the negotiated box is left empty.
- Kind on RA and final pages: new RA bills and final certificates now show the same Kind box as the plain bill page (Bill, Advance, RA bill for work orders, Final payment certificate), so you can switch without going back.
- Automatic email: clicking "Open for quotes" emails every invited vendor (same wording as the Email button, plus the vendor's private quote link). The result shows as a message; failures and vendors with no email address are listed, and the RFQ history gets an "emailed" line. The Email button stays for sending by hand. Vendors added after the RFQ is open are not emailed automatically.
- PO settings, "Email sending": Mode (Test or Live), a Test account (name, address, app password, and the test inbox) and a Live account. In Test mode every email goes to the test inbox only, with [TEST] in the subject and a line saying who it would have gone to. Default is Test. App passwords are write-only and kept in Supabase Vault. "Send test email" checks an account.
- Getting an app password: Google Account of the sending address, turn on 2-step verification, then Security > App passwords, create one, paste it into the card. Google Workspace admins may need to allow it.
- Deploy the function: Supabase dashboard > Edge Functions > Deploy a new function > Via Editor, name it `send-rfq-email`, paste the contents of `edge_send_rfq_email.ts`, keep "Verify JWT" on, Deploy. It uses port 465 (Supabase blocks the other mail ports). Gmail allows about 500 emails a day from a normal account.
- Rollback: the commented block at the bottom of `poschema32.sql` (run `poschema29.sql` again for the old rfq_vq_accept), delete the function, and put back the previous po2.js, po3.js, po4.js and po5.js from GitHub history.

## v33: approval emails, simpler Indent, cards, bottom Save

1. Run `poschema33.sql` once in the Supabase SQL editor. It enables pg_net, adds the `app_url` setting, a hook secret in Vault, the `po_approval_tokens` table, the functions `appr_prepare`, `appr_view`, `appr_decide`, `appr_hook_ok` and a trigger on `po_requests`.
2. Create a new Edge Function named `approval-mail` from `edge_approval_mail.ts`. Turn "Verify JWT" OFF for this function only (the database calls it, and it checks the hook secret itself). Leave `send-rfq-email` as it is.
3. In PO settings, Email sending: save the sender, the Gmail app password and the App address (https://clspl-tech.github.io/Asset_Management/). Approval emails use the same Test or Live account. In Test mode every approval email goes to the test inbox with a [TEST] subject and a line saying who it would go to.
4. How it works: when a request starts, or moves to its next level, the approvers of that level get an email with a personal link to `approve.html`. They can approve, reject or ask a question with no login. The link works once, for 7 days, and only while the request is still at that level. Rejecting or asking a question needs a note. The decision is recorded as that approver in the history.
5. Approval levels: an approver with From amount 0 applies to every request at that step. Add Level 2, 3 and so on for approval in sequence.
6. Rollback: `drop trigger po_req_notify on po_requests;` stops the emails. Approvals in the app are not affected.
7. Also in v33: Indent cost center is the project name (read-only) and Project manager is removed; summary cards on RFQ2, Procure, Receive, Pay, Install and Discard lists; a Save button at the bottom of each form page.

## v34b - one role per user, access per module, project limit

Run `poschema34.sql` once in the Supabase SQL editor (safe to run again), then upload `index.html`, `app.js`, `acc.js`, `po2.js` and `po3.js`.

- Each person has one role (Settings > Users). Roles are edited on Settings > Roles: for each part of the app, View / Create / Edit / Cancel-Discard, each for all records or own records only. Ready-made roles: Admin, Procurement, Requester, Accounts, Auditor. Existing users were moved to a role that keeps today's access (Admin, Procurement, Requester or a "Legacy: ..." role).
- Project limit: per user, all projects or a chosen list (Users > Projects > Change). It is enforced in the database: documents, indents, RFQs, budgets, requests and everything that hangs on an order are hidden, and the budget, dashboard, handover list, inbox and menu counts only add up the allowed projects. Admins are never limited.
- The old two roles still exist in the database as the backend ceiling. They are worked out from the single role, so the old rules keep protecting the data.
- What the grid does in the screen: hides menu items and pages with no View, shows only own records in lists when View is "own", hides New buttons without Create, and hides Save / Submit / Issue style buttons without Create or Edit and Cancel / Void / Delete style buttons without Cancel. Create / Edit / Cancel for own records is held back by the backend ceiling (a "User" level person can edit only their own drafts).
- Not limited by project (they are not tied to a project): stock, material transfers and discards.
- Switch the project limit off without touching anything else: `create or replace function po_proj_unlimited() returns boolean language sql stable as $$ select true $$;` (and the same for `po_proj_ok(uuid)`). The roles tables can stay.

## v35 - Masters and App settings layout, Procure to Pay / Asset and Stock menus, Pay with Accounts link, one Transfer

Order: 1) run `poschema35.sql` once (safe to run again); 2) create the Edge Function `send-accounts-email` from `edge_send_accounts_email.ts` (Verify JWT ON, same as `send-rfq-email`); 3) upload `index.html`, `app.js`, `acc.js`, `po2.js`, `po3.js`, `po4.js`, `po5.js` and the new `accounts.html`.

- Menus: "Workflow" is now "Procure to Pay" (Indent, RFQ2, Procure, Receive, Pay). Install, Inventory, Transfer and Discard sit in "Asset and Stock" with Summary, Print QR and Audit. Structure is the first tab of Masters and starts with the Company row. Terms and App settings (was PO settings, now with a left menu) are in the Settings bar.
- Pay and Accounts: the Accounts handover page is gone. In Pay, tick approved bills and press "Send selected to Accounts" (or use the button on a bill). Accounts gets one email with a private link (no login, no time limit). They enter amount, UTR number and date per bill and submit once; the link then stops working and the payments appear on the bills. A bill paid only in part stays "Part paid"; "Send link for balance" makes a new single-use link. "Record payment" in the app still works. Set the Accounts email in App settings > Email and app address. Test mode sends the email to the test inbox only.
- Transfer: one transfer for stock (by quantity) and assets (by tag), to a project, room or the store. Every transfer needs approval, so set the approvers for the Transfer step in Approval settings; without approvers a transfer cannot be submitted. Asset screens (asset page, Audit, Structure move) now create a transfer request. `transfer_asset` can no longer be called directly.
- Discard: also writes off stock (choose Stock items in New discard).
- Rollback: the commented lines at the bottom of `poschema35.sql` drop the Accounts tables and functions; re-run `poschema34.sql`-era functions for mto/discard are not needed, the new ones accept the old data. To allow direct asset transfers again: `grant execute on function public.transfer_asset(uuid,uuid,uuid,boolean,text,double precision,double precision) to authenticated;`
