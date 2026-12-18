/* import.js: import from Excel or CSV (split out of app.js) */
/* ---------- Import from Excel / CSV ---------- */
const IMPORT_COLS = [
  ['item_type', 'Yes', 'What the item is', 'Chair, Split AC, Ceiling Fan'],
  ['category', 'No', 'Asset category. Left blank, it is taken from the Settings list for that item, else General', 'Furniture, Electrical'],
  ['name', 'No', 'Specific name of the item', 'Executive chair'],
  ['size', 'No', 'Size', '6 x 3 ft, King, 1.5 ton'],
  ['description', 'No', 'Make / model / serial', 'Voltas 1.5 ton'],
  ['project', 'If placed', 'Project name, spelled exactly as in the Projects tab. Empty = not assigned yet', 'Project A'],
  ['room', 'If placed', 'Room / area name exactly as in the app, or the word STORE for the project store. Empty = not assigned yet', '101, Lobby, STORE'],
  ['status', 'If placed', 'working, repairable or damaged. Empty = not assigned yet', 'working'],
  ['purchase_date', 'No', 'YYYY-MM-DD (DD/MM/YYYY also works)', '2025-04-15'],
  ['purchase_cost', 'No', 'Cost of ONE item, numbers only', '2500'],
  ['vendor', 'No', 'Vendor name', 'ABC Furniture'],
  ['warranty_until', 'No', 'Last day of warranty, YYYY-MM-DD', '2027-04-14'],
  ['notes', 'No', 'Any note', ''],
  ['quantity', 'No', 'How many identical items this row creates; each gets its own tag and QR (blank = 1, max 10,000)', '10']
];
const IMPORT_REQUIRED = ['item_type', 'project', 'room', 'status']; // these headers must exist in row 1
const normKey = k => String(k).trim().toLowerCase().replace(/[\s-]+/g, '_');
const isBlank = v => v === '' || v == null;

function parseDate(v) {
  if (isBlank(v)) return { ok: true, val: null };
  const pad = n => String(n).padStart(2, '0');
  const valid = (y, m, d) => { const t = new Date(Date.UTC(y, m - 1, d)); return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d; };
  if (v instanceof Date) {
    if (isNaN(v)) return { ok: false };
    const t = new Date(v.getTime() + 12 * 3600e3); // noon shift keeps the intended day
    return { ok: true, val: `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}` };
  }
  if (typeof v === 'number') {
    if (v < 20000 || v > 80000) return { ok: false };
    const t = new Date(Math.round((v - 25569) * 86400e3));
    return { ok: true, val: `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}` };
  }
  const s = String(v).trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m && valid(+m[1], +m[2], +m[3])) return { ok: true, val: `${m[1]}-${pad(m[2])}-${pad(m[3])}` };
  m = s.match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4})$/);
  if (m && valid(+m[3], +m[2], +m[1])) return { ok: true, val: `${m[3]}-${pad(m[2])}-${pad(m[1])}` };
  return { ok: false };
}
function parseCost(v) {
  if (isBlank(v)) return { ok: true, val: null };
  if (typeof v === 'number') return isFinite(v) && v >= 0 ? { ok: true, val: v } : { ok: false };
  const n = Number(String(v).replace(/[,\s]|rs\.?|inr|₹/gi, ''));
  return isFinite(n) && n >= 0 && String(v).trim() !== '' ? { ok: true, val: n } : { ok: false };
}

/* Checks every row and returns { rows, errors, units, newRooms }. Nothing is saved here. */
function validateRows(rawRows, autoRooms) {
  const errors = [], rows = [], newRooms = new Map();
  if (!rawRows.length) return { rows, errors: ['The file has no data rows.'], units: 0, newRooms };
  const firstKeys = Object.keys(rawRows[0]).map(normKey);
  const missing = IMPORT_REQUIRED.filter(c => !firstKeys.includes(c));
  if (missing.length) return { rows, errors: ['Missing column header(s): ' + missing.join(', ') + '. Headers found: ' + firstKeys.join(', ')], units: 0, newRooms };
  const propMap = new Map(S.props.map(p => [p.name.trim().toLowerCase(), p]));
  const roomMap = new Map(S.rooms.map(r => [r.property_id + '|' + r.name.trim().toLowerCase(), r]));
  let units = 0;
  rawRows.forEach((raw, i) => {
    const r = {}; Object.keys(raw).forEach(k => { r[normKey(k)] = raw[k]; });
    if (Object.values(r).every(isBlank)) return;
    const line = i + 2, bad = [];
    const item = String(r.item_type ?? '').trim(); if (!item) bad.push('item_type is empty');
    const propTxt = String(r.project ?? '').trim(), roomTxt = String(r.room ?? '').trim(), statusTxt = String(r.status ?? '').trim().toLowerCase();
    let prop = null, inStore = false, roomId = null, roomName = null, status = null;
    if (!propTxt) {
      if (roomTxt || statusTxt) bad.push('property is empty but room or status is filled (leave all three empty for an unassigned asset)');
    } else {
      prop = propMap.get(propTxt.toLowerCase());
      if (!prop) bad.push(`project "${propTxt}" does not exist`);
      if (!roomTxt) bad.push('room is empty (use a room name or STORE)');
      else if (roomTxt.toUpperCase() === 'STORE') inStore = true;
      else if (prop) {
        const rm = roomMap.get(prop.id + '|' + roomTxt.toLowerCase());
        if (rm) roomId = rm.id;
        else if (autoRooms) { roomName = roomTxt; newRooms.set(prop.id + '|' + roomTxt.toLowerCase(), { property_id: prop.id, name: roomTxt }); }
        else bad.push(`room "${roomTxt}" does not exist in ${prop.name}`);
      }
      if (!statusTxt) bad.push('status is required when a project is given (working, repairable or damaged)');
      else if (!STATUSES.includes(statusTxt)) bad.push(`status "${statusTxt}" must be working, repairable or damaged`);
      else status = statusTxt;
    }
    const pd = parseDate(r.purchase_date); if (!pd.ok) bad.push('purchase_date is not a valid date');
    const wu = parseDate(r.warranty_until); if (!wu.ok) bad.push('warranty_until is not a valid date');
    const pc = parseCost(r.purchase_cost); if (!pc.ok) bad.push('purchase_cost must be a number');
    let qty = 1;
    if (!isBlank(r.quantity)) { qty = Number(r.quantity); if (!Number.isInteger(qty) || qty < 1 || qty > 10000) bad.push('quantity must be a whole number from 1 to 10,000'); }
    if (bad.length) { errors.push(`Row ${line}: ` + bad.join('; ')); return; }
    units += qty;
    rows.push({
      qty, roomKey: roomName ? prop.id + '|' + roomName.toLowerCase() : null,
      data: {
        item_type: item, category: String(r.category ?? '').trim() || ((S.allItems.find(i => i.name.toLowerCase() === item.toLowerCase()) || {}).category_id ? (S.allCats.find(c => c.id === S.allItems.find(i => i.name.toLowerCase() === item.toLowerCase()).category_id) || {}).name : '') || 'General', name: String(r.name ?? '').trim() || null, size: String(r.size ?? '').trim() || null, description: String(r.description ?? '').trim() || null, property_id: prop ? prop.id : null, room_id: roomId, in_store: inStore,
        status, purchase_date: pd.val, purchase_cost: pc.val, vendor: String(r.vendor ?? '').trim() || null,
        warranty_until: wu.val, notes: String(r.notes ?? '').trim() || null
      }
    });
  });
  if (!rows.length && !errors.length) errors.push('The file has no data rows.');
  return { rows, errors, units, newRooms };
}

function templateCsv() {
  return IMPORT_COLS.map(c => c[0]).join(',') + '\n' +
    'Chair,Furniture,Dining chair,Standard,Wooden dining chair,Project A,Lobby,working,2025-04-15,2500,ABC Furniture,2027-04-14,,10\n' +
    'Split AC,Electrical,Bedroom AC,1.5 ton,Voltas 1.5 ton,Project A,STORE,working,2024-06-01,38000,XYZ Traders,2029-05-31,Spare unit,1\n' +
    'Ceiling Fan,,,1200 mm,Purchased - not placed yet,,,,2025-09-10,3200,Fan Mart,2027-09-09,,20\n';
}

const IMP = { kind: 'assets' };
const impSeg = () => { const st = !!(S.mods.po && poCan('procurement', 'admin')), as = canEdit(); return `<p class="crumbs"><a href="#/po/installs">Add asset/stock</a> / Import</p>` + (st && as ? `<div class="seg segl" style="margin:0 0 10px"><a class="${IMP.kind === 'assets' ? 'on' : ''}" data-ik="assets">Assets</a><a class="${IMP.kind === 'stock' ? 'on' : ''}" data-ik="stock">Stock</a></div>` : ''); };
const impBind = () => view.querySelectorAll('[data-ik]').forEach(b => { b.onclick = () => { IMP.kind = b.dataset.ik; viewImport(); }; });
/* stock import: project, item, quantity, minimum, note */
async function viewImportStock() {
  await poLoad();
  view.innerHTML = `${impSeg()}<div class="card"><h2>Import stock from Excel or CSV</h2>
    <p>Use an .xlsx or .csv file. <b>Row 1 must be these headers</b> (small letters): <b>project, item, quantity, minimum, note</b>. The first sheet is read. One row = one item in one project.</p>
    <div class="tw"><table><tr><th>Header</th><th>Required?</th><th>What to enter</th><th>Example</th></tr><tr><td><b>project</b></td><td>Yes</td><td>Project name or code, as in Masters</td><td>Project A</td></tr><tr><td><b>item</b></td><td>Yes</td><td>Item name or code. The item must exist and must not be marked as an asset</td><td>Cement</td></tr><tr><td><b>quantity</b></td><td>Yes</td><td>Stock held now. It replaces the current figure, the same as Add stock</td><td>100</td></tr><tr><td><b>minimum</b></td><td>No</td><td>Low-stock level. Blank keeps the current one</td><td>20</td></tr><tr><td><b>note</b></td><td>No</td><td>Shown in the stock movements</td><td>Opening stock</td></tr></table></div>
    <p class="mute">The whole file is checked first; nothing is saved if any row has a mistake.</p>
    <button class="btn sec" id="stpl">Download template (CSV)</button><h3>Choose your file</h3><input id="sfl" type="file" accept=".xlsx,.xls,.csv"><div id="out" style="margin-top:12px"></div></div>`;
  impBind();
  $('#stpl').onclick = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['project,item,quantity,minimum,note\nProject A,Cement,100,20,Opening stock\n'], { type: 'text/csv' })); a.download = 'stock_import_template.csv'; a.click(); };
  $('#sfl').onchange = async () => {
    const f = $('#sfl').files[0]; if (!f) return; $('#out').innerHTML = '<p class="mute">Reading file...</p>';
    try {
      const wb = XLSX.read(await f.arrayBuffer(), { type: 'array' }), raw = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '', raw: true });
      const nm = s => String(s == null ? '' : s).trim().toLowerCase(), props = new Map(), items = new Map(), cur = new Map();
      (S.props || []).forEach(p => { props.set(nm(p.name), p); if (p.code) props.set(nm(p.code), p); });
      PO.items.filter(i => i.active && !i.is_asset).forEach(i => { items.set(nm(i.name), i); if (i.code) items.set(nm(i.code), i); });
      const st = await sb.from('po_stock').select('*').limit(5000); if (st.error) throw st.error; (st.data || []).forEach(s => cur.set(s.property_id + '|' + s.item_id, s));
      const errors = [], out = [], seen = new Set();
      if (!raw.length) errors.push('The file has no rows.');
      raw.forEach((r0, i) => {
        const r = {}; Object.entries(r0).forEach(([k, v]) => { r[nm(k).replace(/\s+/g, '_')] = v; }); const n = i + 2;
        const p = props.get(nm(r.project)), it = items.get(nm(r.item)), q = r.quantity === '' ? NaN : Number(r.quantity), mn = r.minimum === '' || r.minimum == null ? null : Number(r.minimum);
        if (!p) errors.push(`Row ${n}: project "${r.project}" was not found.`); if (!it) errors.push(`Row ${n}: item "${r.item}" was not found, or it is marked as an asset.`);
        if (!(q >= 0)) errors.push(`Row ${n}: quantity must be a number, 0 or more.`); if (mn !== null && !(mn >= 0)) errors.push(`Row ${n}: minimum must be a number, 0 or more.`);
        if (p && it) { const k = p.id + '|' + it.id; if (seen.has(k)) errors.push(`Row ${n}: ${it.name} for ${p.name} is already in an earlier row.`); seen.add(k); out.push({ p, it, q, mn: mn === null ? numv((cur.get(k) || {}).min_qty) : mn, note: String(r.note || '').trim() || 'Imported stock' }); }
      });
      $('#out').innerHTML = errors.length ? `<p class="err"><b>${errors.length} problem(s) found. Fix the file and choose it again.</b></p><div class="tw"><table>${errors.slice(0, 50).map(e => `<tr><td class="err">${esc(e)}</td></tr>`).join('')}</table></div>`
        : `<p><b>File is OK.</b> ${out.length} stock line(s) will be set.</p><div class="tw"><table><tr><th>Project</th><th>Item</th><th class="num">Quantity</th><th class="num">Minimum</th></tr>${out.slice(0, 5).map(x => `<tr><td>${esc(x.p.name)}</td><td>${esc(x.it.name)}</td><td class="num">${x.q}</td><td class="num">${x.mn}</td></tr>`).join('')}</table></div><button class="btn" id="sgo">Import ${out.length} stock line(s)</button>`;
      if ($('#sgo')) $('#sgo').onclick = async () => {
        const btn = $('#sgo'); btn.disabled = true; let done = 0;
        try { for (const x of out) { btn.textContent = `Importing... ${done} of ${out.length}`; await rpc('stock_set', { p_prop: x.p.id, p_item: x.it.id, p_qty: x.q, p_min: x.mn, p_note: x.note }); done++; }
          $('#out').innerHTML = `<p><b>Done. ${done} stock line(s) set.</b></p><button class="btn" id="vi">View inventory</button>`; $('#vi').onclick = () => go('#/po/stock');
        } catch (e) { $('#out').innerHTML = `<p class="err"><b>Import stopped: ${esc(e.message || e)}</b></p><p>${done} line(s) were set before the error. Check Inventory before trying again.</p>`; }
      };
    } catch (e) { $('#out').innerHTML = ''; fail(e); }
  };
}
function viewImport() {
  if (!canEdit() && !(S.mods.po && poCan('procurement', 'admin'))) { view.innerHTML = '<p>Page not available for your role.</p>'; return; }
  if (IMP.kind === 'stock' || !canEdit()) { IMP.kind = 'stock'; return viewImportStock().catch(fail); }
  view.innerHTML = `${impSeg()}<div class="card"><h2>Import assets from Excel or CSV</h2>
    <p>Use an .xlsx or .csv file. <b>Row 1 must be the headers below, spelled exactly like this</b> (small letters, underscores, no spaces). The first sheet is read. One row = one item, or several identical items if you use <b>quantity</b>.</p>
    <p><b>Placed or not placed:</b> the columns <b>project, room and status must exist</b> in row 1. For an asset that is only purchased, leave all three cells empty; the Projects team assigns it later. If <b>project</b> is filled, then <b>room</b> and <b>status</b> must be filled too.</p>
    <div class="tw"><table><tr><th>Header</th><th>Required?</th><th>What to enter</th><th>Example</th></tr>
    ${IMPORT_COLS.map(c => `<tr><td><b>${c[0]}</b></td><td>${c[1]}</td><td>${esc(c[2])}</td><td>${esc(c[3])}</td></tr>`).join('')}</table></div>
    <p class="mute">Projects must already exist (Projects tab). ${can('procurement') ? 'Missing rooms can be created automatically (tick the box below).' : 'Rooms must already exist; ask Procurement to add new ones.'} The whole file is checked first; nothing is saved if any row has a mistake. Dates typed as text should be YYYY-MM-DD.</p>
    <button class="btn sec" id="tpl">Download template (CSV)</button>
    <h3>Choose your file</h3>
    <input id="fl" type="file" accept=".xlsx,.xls,.csv">
    ${can('procurement') ? '<label style="display:flex;gap:8px;align-items:center"><input id="ar" type="checkbox" style="width:auto"> Create rooms that do not exist yet</label>' : ''}
    <div id="out" style="margin-top:12px"></div></div>`;
  impBind();
  $('#tpl').onclick = () => {
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([templateCsv()], { type: 'text/csv' })); a.download = 'asset_import_template.csv'; a.click();
  };
  let current = null;
  const check = async () => {
    const f = $('#fl').files[0]; if (!f) return;
    $('#out').innerHTML = '<p class="mute">Reading file...</p>';
    try {
      const wb = XLSX.read(await f.arrayBuffer(), { type: 'array', cellDates: true });
      const raw = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '', raw: true });
      const res = validateRows(raw, $('#ar') && $('#ar').checked);
      current = res;
      const errHtml = res.errors.length ? `<p class="err"><b>${res.errors.length} problem(s) found. Fix the file and choose it again.</b></p><div class="tw"><table>${res.errors.slice(0, 50).map(e => `<tr><td class="err">${esc(e)}</td></tr>`).join('')}</table></div>${res.errors.length > 50 ? '<p class="mute">Showing first 50.</p>' : ''}` : '';
      const okHtml = !res.errors.length ? `<p><b>File is OK.</b> ${res.rows.length} row(s) will create <b>${res.units}</b> asset(s).${res.newRooms.size ? ' ' + res.newRooms.size + ' new room(s) will be created.' : ''}</p>
        <div class="tw"><table><tr><th>Item</th><th>Project</th><th>Room</th><th>Status</th><th>Date</th><th>Cost</th><th>Warranty</th><th>Qty</th></tr>
        ${res.rows.slice(0, 5).map(x => `<tr><td>${esc(x.data.item_type)}</td><td>${esc(propName(x.data.property_id))}</td><td>${x.data.in_store ? 'STORE' : esc(x.roomKey ? x.roomKey.split('|')[1] : (roomById(x.data.room_id) || {}).name) || '-'}</td><td>${x.data.status || '-'}</td><td>${esc(x.data.purchase_date) || '-'}</td><td>${money(x.data.purchase_cost)}</td><td>${esc(x.data.warranty_until) || '-'}</td><td>${x.qty}</td></tr>`).join('')}</table></div>
        <p class="mute">Check the first rows above (especially the dates), then import.</p><button class="btn" id="go">Import ${res.units} asset(s)</button>` : '';
      $('#out').innerHTML = errHtml + okHtml;
      if ($('#go')) $('#go').onclick = () => runImport(current);
    } catch (e) { $('#out').innerHTML = ''; fail(e); }
  };
  $('#fl').onchange = check;
  if ($('#ar')) $('#ar').onchange = check;
}

async function runImport(res) {
  const btn = $('#go'); btn.disabled = true;
  const ids = [];
  try {
    if (res.newRooms.size) {
      const { error } = await sb.from('rooms').upsert([...res.newRooms.values()], { onConflict: 'property_id,name', ignoreDuplicates: true });
      if (error) throw error;
      await loadMaster();
    }
    /* add any new categories / items to the Settings lists */
    const pairs = new Map(); res.rows.forEach(x => pairs.set(x.data.category + '|' + x.data.item_type, [x.data.category, x.data.item_type]));
    const newCats = [...new Set([...pairs.values()].map(p => p[0]))].filter(c => !S.allCats.some(x => x.name.toLowerCase() === c.toLowerCase()));
    if (newCats.length) { const { error } = await sb.from('asset_categories').upsert(newCats.map((n, i) => ({ name: n, sort: S.allCats.length + i + 1 })), { onConflict: 'name', ignoreDuplicates: true }); if (error) throw error; await loadMaster(); }
    const newItems = [...pairs.values()].map(p => ({ cat: S.allCats.find(c => c.name.toLowerCase() === p[0].toLowerCase()), name: p[1] })).filter(x => x.cat && !S.allItems.some(i => i.name.toLowerCase() === x.name.toLowerCase()));
    if (newItems.length) { const { error } = await sb.from('asset_items').upsert(newItems.map(x => ({ category_id: x.cat.id, name: x.name })), { onConflict: 'category_id,name', ignoreDuplicates: true }); if (error) throw error; await loadMaster(); }
    const roomMap = new Map(S.rooms.map(r => [r.property_id + '|' + r.name.trim().toLowerCase(), r.id]));
    const all = [];
    res.rows.forEach(x => {
      const d = { ...x.data };
      if (x.roomKey) d.room_id = roomMap.get(x.roomKey) || null;
      for (let i = 0; i < x.qty; i++) all.push(d);
    });
    for (let i = 0; i < all.length; i += CHUNK) {
      btn.textContent = `Importing... ${Math.min(i + CHUNK, all.length)} of ${all.length}`;
      const { data, error } = await sb.from('assets').insert(all.slice(i, i + CHUNK)).select('id');
      if (error) throw error;
      data.forEach(x => ids.push(x.id));
    }
    S.types = null;
    $('#out').innerHTML = `<p><b>Done. ${ids.length} assets created.</b></p><button class="btn" id="pl">Print their QR labels</button><button class="btn sec" id="va">View assets</button>`;
    $('#pl').onclick = () => { S.printPre = { ids }; go('#/print'); };
    $('#va').onclick = () => go('#/assets');
  } catch (e) {
    $('#out').innerHTML = `<p class="err"><b>Import stopped: ${esc(e.message || e)}</b></p><p>${ids.length} asset(s) were created before the error. Check the Assets list before trying again so nothing is duplicated.</p>`;
  }
}

