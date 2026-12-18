/* Asset Manager - plain JavaScript, no build step. Talks to Supabase.
   Built for about 100,000 assets: lists are paged, totals are calculated in the database,
   and a scan fetches only the one asset it needs. */
const CFG = window.APP_CONFIG;
const view = document.getElementById('view');
const $ = (s, el = document) => el.querySelector(s);
const S = { profile: null, props: [], rooms: [], types: null, printPre: null,
  allProps: [], allRooms: [], floors: [], allFloors: [], rtypes: [], allRtypes: [], cats: [], allCats: [], items: [], allItems: [], company: null };
let sb = null;
const LABEL_TITLE = (CFG && CFG.LABEL_TITLE) || 'CLSPL Asset';
/* label size: set on the Print QR page, remembered on this device; A4 layout (10 mm margins, 5 mm gap) works out columns, rows and text size */
const LBL = { w: 50, h: 50, cols: 3, rows: 5, per: 15 };
function setLabelSize(w, h) {
  const cl = (v, d) => { v = Number(v); return v >= 20 && v <= 190 ? Math.round(v) : d; };
  LBL.w = cl(w, 50); LBL.h = cl(h, 50);
  LBL.cols = Math.max(1, Math.floor((200 + 5) / (LBL.w + 5))); LBL.rows = Math.max(1, Math.floor((277 + 5) / (LBL.h + 5))); LBL.per = LBL.cols * LBL.rows;
  const st = document.documentElement.style, m = Math.min(LBL.w, LBL.h);
  st.setProperty('--lw', LBL.w + 'mm'); st.setProperty('--lh', LBL.h + 'mm'); st.setProperty('--cols', LBL.cols);
  st.setProperty('--qr', Math.min(LBL.w * 0.65, LBL.h * 0.58).toFixed(1) + 'mm'); st.setProperty('--ls', Math.min(2.5, Math.max(0.6, m / 50)).toFixed(2));
  try { localStorage.setItem('lblsize', LBL.w + 'x' + LBL.h); } catch (e) { /* storage blocked */ }
}
{ let w = (window.APP_CONFIG && Number(window.APP_CONFIG.LABEL_MM)) || 50, h = w; try { const s = (localStorage.getItem('lblsize') || '').split('x'); if (s.length === 2) { w = s[0]; h = s[1]; } } catch (e) { /* storage blocked */ } setLabelSize(w, h); }
const PAGE = 50;        // rows per page in the asset list
const LABELS_PER = () => LBL.per * 6;  // labels shown per batch: 6 A4 sheets
const CHUNK = 500;      // rows per request when creating many assets

const TABS = {
  procurement: [['summary', 'Summary'], ['print', 'Print QR'], ['audit', 'Audit'], ['report', 'Report'], ['settings', 'Settings']],
  projects: [['summary', 'Summary'], ['print', 'Print QR'], ['audit', 'Audit'], ['report', 'Report'], ['settings', 'Settings']],
  auditor: [['audit', 'Audit'], ['report', 'Report'], ['summary', 'Summary']]
};
const ROLE_LABEL = { pending: 'Waiting for approval', procurement: 'Procurement', projects: 'Projects team', auditor: 'Auditor' };
const STATUSES = ['working', 'repairable', 'damaged'];

/* ---------- small helpers ---------- */
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const tagOf = a => 'AST-' + String(a.tag_no).padStart(5, '0');
const itemOf = a => S.allItems.find(i => i.name === a.item_type);
const isMovable = a => { const i = itemOf(a); return !i || i.movable !== false; };
const classBadge = a => isMovable(a) ? '<span class="badge working">Movable</span>' : '<span class="badge repairable">Non-movable</span>';
const money = n => (n == null || n === '') ? '-' : Number(n).toLocaleString('en-IN', { maximumFractionDigits: 0 });
const can = (...roles) => roles.includes(S.profile && S.profile.role);
const canEdit = () => can('procurement', 'projects');
const propById = id => S.allProps.find(p => p.id === id);
const roomById = id => S.allRooms.find(r => r.id === id);
const floorById = id => S.allFloors.find(f => f.id === id);
const rtypeById = id => S.allRtypes.find(t => t.id === id);
const labelTitle = () => (S.company && S.company.label_title) || LABEL_TITLE;
/* '101, 102, 201-210' -> ['101','102','201','202',...] */
const expandNames = txt => { const out = []; String(txt || '').split(/[,\n]/).map(x => x.trim()).filter(Boolean).forEach(t => { const m = t.match(/^(\d+)\s*-\s*(\d+)$/); if (m && Number(m[2]) >= Number(m[1]) && Number(m[2]) - Number(m[1]) <= 500) { for (let n = Number(m[1]); n <= Number(m[2]); n++) out.push(String(n)); } else out.push(t); }); return [...new Set(out)]; };
const propName = id => !id ? 'Unassigned' : ((propById(id) || {}).name || '-');
const cap = s => s ? s[0].toUpperCase() + s.slice(1) : '';
const badge = st => st ? `<span class="badge ${esc(st)}">${esc(cap(st))}</span>` : '<span class="badge unassigned">Unassigned</span>';
const today = () => new Date().toISOString().slice(0, 10);

function roomLabel(a) {
  if (a.in_store) { const p = propById(a.property_id); return 'Store' + (p && p.store_location ? ' (' + p.store_location + ')' : ''); }
  const r = roomById(a.room_id); return r ? r.name : '-';
}
function toast(msg, bad) {
  const t = $('#toast'); t.textContent = msg; t.className = bad ? 'bad' : ''; t.style.display = 'block';
  clearTimeout(toast.t); toast.t = setTimeout(() => t.style.display = 'none', 4000);
}
let NAV_AT = 0; window.addEventListener('hashchange', () => { NAV_AT = Date.now(); });
// a page that finishes loading after you have already left it can no longer find its place on screen: ignore that, show real errors
const fail = e => { console.error(e); const m = (e && e.message) || String(e); if (Date.now() - NAV_AT < 8000 && /Cannot (set|read) propert(y|ies) of null/.test(m)) return; toast(m, true); };
const go = h => { location.hash = h; };
const warrantyText = a => {
  if (!a.warranty_until) return '-';
  return a.warranty_until < today() ? a.warranty_until + ' (expired)' : a.warranty_until;
};

function getPos(timeout = 8000) {
  return new Promise(res => {
    if (!navigator.geolocation) return res(null);
    navigator.geolocation.getCurrentPosition(
      p => res({ lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy }),
      () => res(null), { enableHighAccuracy: true, timeout, maximumAge: 30000 });
  });
}
function distM(lat1, lng1, lat2, lng2) {
  const R = 6371000, r = x => x * Math.PI / 180;
  const a = Math.sin(r(lat2 - lat1) / 2) ** 2 + Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(r(lng2 - lng1) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}
const fmtDist = m => m < 1000 ? Math.round(m) + ' m' : (m / 1000).toFixed(1) + ' km';

/* resize a photo to max 1024px JPEG so it uses little free storage */
function compress(file) {
  return new Promise((resolve, reject) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, 1024 / Math.max(img.width, img.height));
      const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      c.toBlob(b => { URL.revokeObjectURL(url); b ? resolve(b) : reject(new Error('Photo could not be read')); }, 'image/jpeg', 0.75);
    };
    img.onerror = () => reject(new Error('Photo could not be read'));
    img.src = url;
  });
}

/* ---------- data loading (only projects, rooms and item types are kept in memory) ---------- */
async function fetchAll(table, order) {
  let out = [], from = 0;
  for (;;) {
    const { data, error } = await sb.from(table).select('*').order(order).range(from, from + 999);
    if (error) throw error;
    out = out.concat(data);
    if (data.length < 1000) return out;
    from += 1000;
  }
}
async function loadMaster() {
  const [pr, rm, fl, rt, ca, it, co] = await Promise.all([fetchAll('properties', 'name'), fetchAll('rooms', 'name'), fetchAll('floors', 'sort'), fetchAll('room_types', 'sort'),
    fetchAll('asset_categories', 'sort'), fetchAll('asset_items', 'name'), sb.from('company').select('*').maybeSingle()]);
  S.allProps = pr; S.props = pr.filter(x => x.active);
  S.allRooms = rm; S.rooms = rm.filter(x => x.active);
  S.allFloors = fl; S.floors = fl.filter(x => x.active);
  S.allRtypes = rt; S.rtypes = rt.filter(x => x.active);
  S.allCats = ca; S.cats = ca.filter(x => x.active);
  S.allItems = it; S.items = it.filter(x => x.active);
  S.company = (co && co.data) || null;
}
async function loadTypes() {
  const { data, error } = await sb.rpc('item_types');
  if (error) throw error;
  S.types = data || [];
}
async function getAsset(id) {
  const { data, error } = await sb.from('assets').select('*').eq('id', id).maybeSingle();
  if (error) throw error;
  return data;
}

/* ---------- tiny SVG charts (no library) ---------- */
const C_OK = '#16a34a', C_WARN = '#f59e0b', C_BAD = '#e11d48', C_BLUE = '#B5532D', C_GREY = '#cbd5e1', C_PUR = '#7c3aed';
const PALETTE = ['#B5532D', '#16a34a', '#f59e0b', '#e11d48', '#7c3aed', '#0891b2', '#ea580c', '#db2777', '#65a30d', '#4f46e5'];
function donut(parts, centre, sub, fmt) {      // parts: [[label, value, colour]]
  const tot = parts.reduce((n, p) => n + Number(p[1]), 0), R = 54, CIRC = 2 * Math.PI * R;
  let off = 0;
  const arcs = tot ? parts.filter(p => Number(p[1]) > 0).map(p => { const len = CIRC * Number(p[1]) / tot, a = `<circle cx="70" cy="70" r="${R}" fill="none" stroke="${p[2]}" stroke-width="22" stroke-dasharray="${len} ${CIRC - len}" stroke-dashoffset="${-off}" transform="rotate(-90 70 70)"></circle>`; off += len; return a; }).join('') : `<circle cx="70" cy="70" r="${R}" fill="none" stroke="${C_GREY}" stroke-width="22"></circle>`;
  const legend = parts.map(p => `<div class="lg"><i style="background:${p[2]}"></i>${esc(p[0])} <b>${fmt ? esc(fmt(p[1])) : p[1]}</b>${tot ? ` <span class="mute">(${Math.round(100 * Number(p[1]) / tot)}%)</span>` : ''}</div>`).join('');
  return `<div class="donut"><svg viewBox="0 0 140 140" width="140" height="140">${arcs}<text x="70" y="68" text-anchor="middle" font-size="${String(centre).length > 5 ? 16 : 22}" font-weight="700" fill="#1d2330">${esc(centre)}</text><text x="70" y="86" text-anchor="middle" font-size="10" fill="#667085">${esc(sub || '')}</text></svg><div>${legend}</div></div>`;
}
function hbars(rows, opts) {     // rows: [{label, segs:[[value, colour, name]]}] stacked horizontal bars
  const sq = !!(opts && opts.sqrt), sc = v => sq ? Math.sqrt(Math.max(0, v)) : v;
  const max = Math.max(1, ...rows.map(r => sc(r.segs.reduce((n, s) => n + Number(s[0]), 0))));
  return `<div class="hb">${rows.map(r => { const t = r.segs.reduce((n, s) => n + Number(s[0]), 0); return `<div class="hbr"><div class="hbl" title="${esc(r.label)}">${esc(r.label)}</div><div class="hbt"><div class="hbw" style="width:${Math.max(t ? 2 : 0, 100 * sc(t) / max)}%">${r.segs.filter(s => Number(s[0]) > 0).map(s => `<span style="flex:${s[0]};background:${s[1]}" title="${esc(s[2] || '')}: ${s[0]}"></span>`).join('')}</div></div><div class="hbn">${r.note != null ? esc(r.note) : t}</div></div>`; }).join('')}</div>`;
}

/* ---------- auth and boot ---------- */
async function boot() {
  if (!CFG || String(CFG.SUPABASE_URL).startsWith('PASTE')) {
    view.innerHTML = '<div class="card"><h2>Setup needed</h2><p>Open <b>config.js</b> and paste your Supabase URL and anon key. See SETUP.md.</p></div>'; return;
  }
  sb = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY);
  $('#logout').onclick = async e => { e.preventDefault(); await sb.auth.signOut(); S.profile = null; showLogin(); };
  const { data: { session } } = await sb.auth.getSession();
  if (session) await afterLogin(); else showLogin();
  window.addEventListener('hashchange', route);
}

function showLogin() {
  document.body.classList.remove('hasside'); $('#side').innerHTML = ''; $('#hgroups').innerHTML = ''; S.perms = null; S.accRole = null; S.navMod = null; $('#nav').innerHTML = ''; $('#who').textContent = ''; $('#logout').style.display = 'none';
  view.innerHTML = `<div class="card login">
    <img src="logo.png" alt="Curated Living Solutions">
    <h2>Sign in</h2>
    <label>Email</label><input id="em" type="email" autocomplete="username">
    <label>Password</label><input id="pw" type="password" autocomplete="current-password">
    <button class="btn" id="si">Sign in</button>
    <p class="mute">No account yet? Ask Procurement to create one for you.</p></div>`;
  $('#si').onclick = async () => {
    const { error } = await sb.auth.signInWithPassword({ email: $('#em').value.trim(), password: $('#pw').value });
    if (error) return fail(error); await afterLogin();
  };
}

async function afterLogin() {
  try {
    const { data: { user } } = await sb.auth.getUser();
    const { data: pf, error } = await sb.from('profiles').select('*').eq('id', user.id).maybeSingle();
    if (error) throw error;
    if (!pf) { view.innerHTML = '<div class="card">Your profile was not created. Run schema.sql again, then sign up again.</div>'; return; }
    if (pf.blocked) {
      await sb.auth.signOut(); S.profile = null;
      $('#nav').innerHTML = ''; $('#logout').style.display = 'none';
      view.innerHTML = '<div class="card" style="max-width:480px;margin:30px auto"><h2>Access blocked</h2><p>Your account has been blocked. Please contact Procurement.</p></div>';
      return;
    }
    S.profile = pf; S.userId = user.id;
    const pr = await sb.from('po_roles').select('role').eq('user_id', user.id).maybeSingle();   // table may not exist yet: ignore errors
    S.poRole = pr && !pr.error && pr.data ? pr.data.role : null;
    S.mods = { asset: pf.role !== 'pending', po: !!S.poRole };
    S.perms = null; S.accRole = null; S.projLimit = null;
    try { const { data: me, error: me_er } = await sb.rpc('acc_me'); if (!me_er && me) { S.perms = me.perms; S.accRole = me.role; S.projLimit = me.projects || null; } } catch (e) { /* before the roles are set up: the old roles decide */ }
    accHeader(); accWatch();
    $('#logout').style.display = '';
    if (!S.mods.asset && !S.mods.po) {
      $('#nav').innerHTML = '';
      view.innerHTML = '<div class="card" style="max-width:480px;margin:30px auto"><h2>Waiting for approval</h2><p>Your account is created, but you have no access yet. Ask Procurement to give you a role, then sign in again.</p></div>';
      return;
    }
    if (S.mods.asset) await loadMaster();
    S.navMod = null;
    route();
  } catch (e) { fail(e); }
}

/* One shell for everything: the left sidebar has the procurement groups and, below them, the Asset Manager group. */
const landing = () => S.mods.po ? '#/po/dash' : '#/' + TABS[S.profile.role][0][0];
/* one Settings entry and one Reports entry; each opens a chip bar (#subbar) on top of the page */
const setItems = () => {
  const po = !!(S.mods && S.mods.po), pr = po && poCan('procurement', 'admin'), pa = po && poCan('admin'), ae = !!(S.mods && S.mods.asset) && canEdit(), ap = !!(S.mods && S.mods.asset) && can('procurement');
  return [
    { k: 'flow', t: 'Approval settings', h: '#/po/flow', ok: pa }, { k: 'masters', t: 'Masters', h: mastersHref(), ok: pr || ae },
    { k: 'users', t: 'Users and roles', h: '#/users', ok: pa || ap }, { k: 'terms', t: 'Terms', h: '#/po/masters/terms', ok: pr }, { k: 'appset', t: 'App settings', h: '#/po/masters/settings', ok: pr }].filter(x => x.ok);
};
/* Masters: one tab strip, top-down (organisation, places, assets, procurement). 'a' = asset side, 'p' = PO side */
const MASTER_TABS = [['structure', 'Structure', 'a', '#/structure'], ['company', 'Company', 'c', '#/masters/company'],
  ['projects', 'Projects', 'p', '#/po/masters/projects'], ['floors', 'Floors', 'a', '#/masters/floors'], ['rtypes', 'Room types', 'a', '#/masters/rtypes'], ['rooms', 'Rooms', 'a', '#/masters/rooms'],
  ['cats', 'Asset categories', 'a', '#/masters/cats'], ['items', 'Items & Assets', 'x', ''],
  ['vendors', 'Vendors', 'p', '#/po/masters/vendors']];
const mastersTabs = () => {
  const p = !!(S.mods.po && poCan('procurement', 'admin')), a = !!(S.mods.asset && canEdit());
  return MASTER_TABS.filter(t => t[2] === 'p' ? p : t[2] === 'a' ? a : (p || a)).map(t => t[2] === 'x' ? [t[0], t[1], t[2], p ? '#/po/masters/items' : '#/assets'] : t[2] === 'c' ? [t[0], t[1], t[2], p ? '#/po/companies' : '#/masters/company'] : t);
};
const mastersHref = () => { const t = mastersTabs()[0]; return t ? t[3] : '#/settings/home'; };
const mastersStrip = (active, sub) => (active === 'items' && S.mods.po && poCan('procurement', 'admin') && S.mods.asset ? `<div class="seg segl" style="margin:0 0 10px"><a class="${sub === 'items' ? 'on' : ''}" href="#/po/masters/items">Items</a><a class="${sub === 'assets' ? 'on' : ''}" href="#/assets">Assets</a></div>` : '');
const reportItems = () => (S.mods.po || S.mods.asset) ? [{ k: 'all', t: 'Reports', h: '#/reports' }] : [];   // one Reports page: pick the report inside it
function openItem(it) { go(it.h); }
/* Settings: one left menu for every section (same look as App settings) */
const SET_ACT = [['flow', /^#\/po\/flow/], ['users', /^#\/(users|roles)/], ['terms', /^#\/po\/masters\/terms/], ['appset', /^#\/po\/masters\/settings/], ['structure', /^#\/structure/], ['company', /^#\/(masters\/company|po\/companies)/],
  ['projects', /^#\/po\/masters\/projects/], ['floors', /^#\/masters\/floors/], ['rtypes', /^#\/masters\/rtypes/], ['rooms', /^#\/masters\/rooms/], ['cats', /^#\/masters\/cats/], ['items', /^#\/(po\/masters\/items|assets|properties)/], ['vendors', /^#\/po\/(masters\/vendors|vendors|vendor)/]];
const setActiveKey = () => { const h = location.hash || ''; const m = SET_ACT.find(x => x[1].test(h)); return m ? m[0] : ''; };
/* Settings: first-level pages sit in the top tab bar like every other group; a page with its own sections (Masters, App settings) shows them on the left */
const MASTER_KEYS = ['structure', 'company', 'projects', 'floors', 'rtypes', 'rooms', 'cats', 'items', 'vendors'];
const setTopKey = () => { const k = setActiveKey(); return MASTER_KEYS.includes(k) ? 'masters' : (k || 'masters'); };
function setMenu() {
  const bar = $('#subbar'); if (!bar) return;
  const top = setTopKey(), act = setActiveKey(), sec = (typeof PMT !== 'undefined' && PMT.sec) || 'sig';
  let title = '', rows = '';
  if (top === 'masters') { title = 'Masters'; rows = mastersTabs().map(t => `<a class="sni ${act === t[0] ? 'on' : ''}" href="${t[3]}">${esc(t[1])}</a>`).join(''); }
  else if (top === 'users') { title = 'Users and roles'; rows = `<a class="sni ${act === 'users' && !/^#\/roles/.test(location.hash) ? 'on' : ''}" href="#/users">Users</a>` + (S.mods.po && poCan('admin') ? `<a class="sni ${/^#\/roles/.test(location.hash) ? 'on' : ''}" href="#/roles">Roles</a>` : ''); }
  else if (top === 'appset' && typeof APPSET_SECS !== 'undefined') { title = 'App settings'; rows = APPSET_SECS.map(x => `<a class="sni ${sec === x[0] ? 'on' : ''}" href="#/po/masters/settings" data-sec="${x[0]}">${esc(x[1])}</a>`).join(''); }
  if (!rows) { bar.innerHTML = ''; bar.onclick = null; document.body.classList.remove('setmode'); return; }
  document.body.classList.add('setmode');
  bar.innerHTML = `<nav class="setnav"><b class="sntitle">${title}</b>${rows}</nav>`;
  bar.onclick = e => {
    const b = e.target.closest('[data-sec]'); if (!b) return; e.preventDefault();
    PMT.sec = b.dataset.sec; const inner = document.querySelector('#setmenu [data-sk="' + b.dataset.sec + '"]');
    if (inner && (location.hash || '').startsWith('#/po/masters/settings')) inner.click(); else go('#/po/masters/settings');
  };
}
function setMenuSync() { const bar = $('#subbar'); if (bar && bar.querySelector('.setnav') && setActiveKey() === 'appset') setMenu(); }
function subBar(title, items, active) {
  const bar = $('#subbar'); if (!bar) return;
  if (title === 'Settings') return setMenu();
  document.body.classList.remove('setmode');
  if (items.length < 2) { bar.innerHTML = ''; return; }
  let h = '', lg = null;
  items.forEach(it => { if (lg !== null && it.g !== lg) h += '<span class="sbsep"></span>'; lg = it.g; h += `<button class="chip ${it.k === active ? 'on' : ''}" data-sk="${it.k}">${esc(it.t)}</button>`; });
  bar.innerHTML = `<div class="sbar2"><b>${esc(title)}</b>${h}</div>`;
  bar.onclick = e => { const b = e.target.closest('[data-sk]'); const it = b && items.find(x => x.k === b.dataset.sk); if (it) openItem(it); };
}
const SET_PO_KEYS = ['flow', 'masters', 'vendors', 'vendor', 'companies'];
function setNav() {
  if (S.navMod === 'shell') return; S.navMod = 'shell';
  $('#modname').textContent = S.mods.po ? 'Procurement' : 'Asset Manager';
  document.body.classList.add('hasside');
  $('#nav').innerHTML = '';
  const link = (k, t, po) => `<a href="#/${k}" data-v="${k}">${esc(t)}${po ? `<span class="sbd" data-b="${k}"></span>` : ''}</a>`;
  const groups = [];
  if (S.mods.po) PO_SIDE(S.poRole).forEach(([g, items]) => { const ok = items.filter(([k]) => !NAV_MODKEY[k] || perm(NAV_MODKEY[k], 'v') > 0); if (ok.length) groups.push([g, ok.map(([k, t]) => link(k, t, true)), ok[0][0]]); });
  if (S.mods.asset && perm('asset', 'v') > 0) {
    const tb = (TABS[S.profile.role] || []).filter(([k]) => !['report', 'settings'].includes(k)), ls = tb.map(([k, t]) => link(k, t, false)), ag = groups.find(g => g[0] === 'Asset and Stock');
    if (ag) { ag[1] = ls.concat(ag[1]); if (tb.length) ag[2] = tb[0][0]; } else if (tb.length) groups.push(['Asset and Stock', ls, tb[0][0]]);
  }
  { /* Asset and Stock follows the life of an item: see it, add it, label it, check it, move it, remove it */
    const ag = groups.find(g => g[0] === 'Asset and Stock'), ORD = ['summary', 'po/stock', 'po/installs', 'print', 'audit', 'po/mtos', 'po/discards'], key = h => ((h.match(/data-v="([^"]+)"/) || [])[1]) || '';
    if (ag) { const at = k => { const i = ORD.indexOf(k); return i < 0 ? 99 : i; }; ag[1] = ag[1].map((h, i) => [h, i]).sort((x, y) => at(key(x[0])) - at(key(y[0])) || x[1] - y[1]).map(x => x[0]); ag[2] = key(ag[1][0]) || ag[2]; }
  }
  { const ri = reportItems(); if (ri.length && (perm('reports', 'v') > 0 || S.mods.asset)) groups.push(['Reports', ri.map(it => `<a href="${it.h}" data-v="rep-${it.k}">${esc(it.t)}</a>`), ri[0].h.slice(2)]); }
  { const si = setItems(); if (si.length) groups.push(['Settings', si.map(it => `<a href="${it.h}" data-v="set-${it.k}">${esc(it.t)}</a>`), si[0].h.slice(2)]); }
  $('#hgroups').innerHTML = groups.map((g, i) => `<a class="tg" data-g="${i}" href="#/${g[2]}">${esc(g[0])}</a>`).join('');
  $('#side').innerHTML = '<div class="tn2">' + groups.map((g, i) => `<div class="tp" data-g="${i}">${g[1].join('')}</div>`).join('') + '</div>';
  if (S.mods.po) poSideCounts();
}
/* top bar: show the page links of the group that holds the current page */
function syncTop() {
  const on = document.querySelector('#side .tp a.on'); const g = on ? on.closest('.tp').dataset.g : (document.querySelector('#side .tp.act') || {dataset: {}}).dataset.g || '0';
  document.querySelectorAll('#hgroups .tg, #side .tp').forEach(e => e.classList.toggle('act', e.dataset.g === g));
  const ap = document.querySelector('#side .tp.act'); document.body.classList.toggle('nosub', !!ap && ap.querySelectorAll('a').length < 2);   // a group with one page needs no second row
}
async function poSideCounts() {
  const c = await poHomeCounts(); if (!c || c.err) return;
  const set = (k, n) => { const el = document.querySelector(`.sbd[data-b="${k}"]`); if (el) el.textContent = n ? String(n) : ''; };
  set('po/inbox', c.inbox); set('po/indents', c.indents); set('po/rfqs', c.rfqs); set('po/docs', c.orders); set('po/receipts', c.receipts); set('po/invoices', c.invoices); set('po/installs', c.installs); set('po/discards', c.discards);
}
/* ---------- router ---------- */
async function stopScanner() {
  if (stopScanner.s) { try { await stopScanner.s.stop(); } catch (e) { /* already stopped */ } try { stopScanner.s.clear(); } catch (e) { /* ignore */ } stopScanner.s = null; }
}
async function route() {
  if (!S.profile || !S.mods || (!S.mods.asset && !S.mods.po)) return;
  await stopScanner();
  view.onclick = null; view.onchange = null; view.oninput = null;
  const parts = (location.hash || '').split('/');
  if (!parts[1] || parts[1] === 'home') return go(landing());
  setNav();
  $('#subbar').innerHTML = ''; document.body.classList.remove('setmode');
  const hi = k => { document.querySelectorAll('#side .tp a').forEach(b => b.classList.toggle('on', b.dataset.v === k)); syncTop(); };
  if (parts[1] === 'report') return go('#/reports/a_audit_project');
  if (parts[1] === 'areports') return go('#/reports/a_' + ({ warranty: 'warranty', service: 'service', out: 'out', feed: 'feed' }[parts[2]] || 'warranty'));
  if (parts[1] === 'reports') { hi('rep-all'); try { await viewReports(parts[2]); } catch (e) { fail(e); } return; }
  if (parts[1] === 'settings' && parts[2] === 'home') { const it = setItems()[0]; if (!it) return go(landing()); return go(it.h); }
  if (parts[1] === 'roles') {
    if (!(S.mods.po && poCan('admin'))) return go(landing());
    hi('set-users'); subBar('Settings', setItems(), 'users');
    try { await viewRoles(); } catch (e) { fail(e); }
    return;
  }
  if (parts[1] === 'users') {
    if (!setItems().some(x => x.k === 'users')) return go(landing());
    hi('set-users'); subBar('Settings', setItems(), 'users');
    try { await viewUsers(); } catch (e) { fail(e); }
    return;
  }
  if (parts[1] === 'po') {
    if (!S.mods.po) return go(landing());
    const sub = parts[2] || 'dash';
    if (sub === 'users') return go('#/users');
    if (sub === 'reports') return go('#/reports/po_register');
    hi(sub === 'reports' ? 'rep-proc' : SET_PO_KEYS.includes(sub) ? 'set-' + setTopKey() : 'po/' + (PO_NAVKEY[sub] || sub));
    if (SET_PO_KEYS.includes(sub)) subBar('Settings', setItems(), sub === 'masters' && parts[3] === 'terms' ? 'terms' : sub === 'masters' && parts[3] === 'settings' ? 'appset' : ['vendors', 'vendor', 'companies', 'masters'].includes(sub) ? 'masters' : sub);
    poSideCounts();
    try { await poRoute(parts.slice(2)); } catch (e) { fail(e); }
    return;
  }
  if (!S.mods.asset) return go(landing());
  const v = parts[1], arg = parts[2];
  if ((v === 'masters' || v === 'structure') && S.lastV !== v) TS.settings = mkTS();   // the structure tree always starts collapsed
  S.lastV = v;
  const inSet = ['settings', 'masters', 'structure', 'assets', 'properties'].includes(v) && canEdit(), poK = k => S.mods.po ? k : 'summary';
  hi(inSet ? 'set-' + setTopKey() : v === 'asset' ? poK('po/stock') : v === 'form' || v === 'import' ? poK('po/installs') : v === 'report' ? 'rep-asset' : v === 'areports' ? 'rep-areports' : v === 'auditroom' ? 'audit' : v);
  if (inSet) subBar('Settings', setItems(), 'masters');
  try {
    if (v === 'summary') await viewSummary();
    else if (v === 'assets') await viewAssets();
    else if (v === 'asset') await viewAsset(arg);
    else if (v === 'form') await viewForm(arg);
    else if (v === 'print') await viewPrint(arg);
    else if (v === 'import') viewImport();
    else if (v === 'scan') viewScan();
    else if (v === 'audit') await viewAudit();
    else if (v === 'auditroom') go('#/audit');
    else if (v === 'report') await viewReport();
    else if (v === 'areports') await viewAssetReports(arg);
    else if (v === 'masters' && can('procurement', 'projects')) await viewMasters(arg);
    else if (v === 'structure' && can('procurement', 'projects')) await viewStructure();
    else if (v === 'settings') go(mastersHref());
    else if (v === 'properties') go('#/assets');   // merged into the Assets tab
    else view.innerHTML = '<p>Page not available for your role.</p>';
    if (['assets', 'asset', 'form', 'import'].includes(v) && !canEdit()) { view.insertAdjacentHTML('afterbegin', '<p><button class="btn sec" id="backbtn">&larr; Back</button></p>'); $('#backbtn').onclick = () => history.back(); }
  } catch (e) { fail(e); }
}

/* ---------- Project > Floor > Room type > Room picker (shared) ----------
   o: {p, f, t, r} ids of four <select>s; head(propertyId) = leading <option>s for the room list;
   empty = text when no project; init = {room} to preselect; onChange() runs after any change. */
function wirePlace(o) {
  const g = id => $('#' + id), nat = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true });
  const inFloor = (rs, f) => !f ? rs : f === '__nf' ? rs.filter(r => !r.floor_id) : rs.filter(r => r.floor_id === f);
  const roomsOf = () => { const p = g(o.p).value; return p ? S.rooms.filter(r => r.property_id === p) : []; };
  const fillF = keep => {
    const p = g(o.p).value, fls = p ? S.floors.filter(x => x.property_id === p).sort((x, y) => x.sort - y.sort || nat(x, y)) : [];
    const noF = roomsOf().some(r => !r.floor_id || !fls.some(f => f.id === r.floor_id));
    g(o.f).innerHTML = p ? '<option value="">All floors</option>' + fls.map(f => `<option value="${f.id}">${esc(f.name)}</option>`).join('') + (noF ? '<option value="__nf">No floor</option>' : '') : '<option value="">Choose a project first</option>';
    g(o.f).disabled = !p; if (keep) g(o.f).value = keep;
  };
  const fillT = keep => {
    const rs = inFloor(roomsOf(), g(o.f).value), ids = new Set(rs.map(r => r.room_type_id || '__un'));
    g(o.t).innerHTML = g(o.p).value ? '<option value="">All room types</option>' + S.allRtypes.filter(t => ids.has(t.id)).map(t => `<option value="${t.id}">${esc(t.name)}</option>`).join('') + (ids.has('__un') ? '<option value="__un">Unspecified</option>' : '') : '<option value="">Choose a project first</option>';
    g(o.t).disabled = !g(o.p).value; if (keep) g(o.t).value = keep;
  };
  const fillR = keep => {
    const p = g(o.p).value, t = g(o.t).value;
    const rs = inFloor(roomsOf(), g(o.f).value).filter(r => !t || (t === '__un' ? !r.room_type_id : r.room_type_id === t)).sort(nat);
    g(o.r).innerHTML = p ? (o.head ? o.head(p) : '') + rs.map(r => `<option value="${r.id}">${esc(r.name)}</option>`).join('') : `<option value="">${o.empty || 'Choose a project first'}</option>`;
    g(o.r).disabled = !p; if (keep) g(o.r).value = keep;
  };
  const all = () => { fillF(); fillT(); fillR(); };
  g(o.p).onchange = () => { all(); if (o.onChange) o.onChange('p'); };
  g(o.f).onchange = () => { fillT(); fillR(); if (o.onChange) o.onChange('f'); };
  g(o.t).onchange = () => { fillR(); if (o.onChange) o.onChange('t'); };
  g(o.r).onchange = () => { if (o.onChange) o.onChange('r'); };
  const init = () => {
    const r = o.room && roomById(o.room);
    fillF(r ? (r.floor_id && floorById(r.floor_id) ? r.floor_id : '__nf') : ''); fillT(r ? (r.room_type_id || '__un') : ''); fillR(r ? r.id : '');
  };
  init();
  const set = v => { g(o.p).value = v.p || ''; fillF(v.f || ''); fillT(v.t || ''); fillR(v.r || ''); };
  return { all, init, set };
}

/* ---------- Summary (calculated in the database) ---------- */
const gAcc = (title, hint, body) => `<details class="dgr"><summary><b>${title}</b><span class="mute">${hint || ''}</span></summary><div class="dgb">${body}</div></details>`;
async function viewSummary() {
  view.innerHTML = '<p class="mute">Calculating...</p>';
  const { data: s, error } = await sb.rpc('asset_summary');
  if (error) throw error;
  const types = s.by_item.map(x => x.item_type);
  const cell = new Map(s.matrix.map(m => [m.property_id + '|' + m.item_type, m.n]));
  const row = (name, x, aud, attr) => `<tr${attr ? ' class="clk" ' + attr : ''}><td>${esc(name)}</td><td class="num">${x.total}</td><td class="num">${x.working}</td><td class="num">${x.repairable}</td><td class="num">${x.damaged}</td>${aud ? `<td class="num">${x.audited}</td><td class="num">${x.total - x.audited}</td>` : ''}<td class="num">${money(x.cost)}</td></tr>`;
  const head = (first, aud) => `<tr><th>${first}</th><th class="num">Total</th><th class="num">Working</th><th class="num">Repairable</th><th class="num">Damaged</th>${aud ? '<th class="num">Audited</th><th class="num">Not audited</th>' : ''}<th class="num">Cost</th></tr>`;
  const matrix = s.by_property.map(p => `<tr><td>${esc(p.name)}</td>${types.map(t => `<td class="num">${cell.get(p.id + '|' + t) || ''}</td>`).join('')}<td class="num"><b>${p.total}</b></td></tr>`).join('');
  const matrixU = s.unassigned.total ? `<tr><td><i>Unassigned</i></td>${types.map(t => `<td class="num">${cell.get('null|' + t) || ''}</td>`).join('')}<td class="num"><b>${s.unassigned.total}</b></td></tr>` : '';
  const alertsHtml = await assetAlertsHtml();
  if (!(location.hash || '').startsWith('#/summary')) return;   // you moved to another page before this finished loading
  view.innerHTML = `
    ${alertsHtml}<div class="stats">
      <div class="stat"><b>${s.total}</b><span>Total assets</span></div>
      <div class="stat"><b>${s.unassigned.total}</b><span>Unassigned (not placed yet)</span></div>
      <div class="stat"><b>${s.working}</b><span>Working</span></div>
      <div class="stat"><b>${s.repairable}</b><span>Repairable</span></div>
      <div class="stat"><b>${s.damaged}</b><span>Damaged</span></div>
      <div class="stat"><b>${s.audited}</b><span>Audited at least once</span></div>
      <div class="stat"><b>${s.total - s.unassigned.total - s.audited}</b><span>Placed but never audited</span></div>
      <div class="stat"><b>${money(s.cost)}</b><span>Total purchase cost</span></div>
      <div class="stat"><b>${s.warranty_90}</b><span>Warranty ends in 90 days</span></div>
    </div>
    <div class="grid2">
      <div class="card"><h3>Condition</h3>${donut([['Working', s.working, C_OK], ['Repairable', s.repairable, C_WARN], ['Damaged', s.damaged, C_BAD], ['Unassigned', s.unassigned.total, C_GREY]], s.total, 'assets')}</div>
      <div class="card"><h3>Audited vs not audited</h3>${donut([['Audited', s.audited, C_OK], ['Not audited', Math.max(0, s.total - s.unassigned.total - s.audited), C_BAD], ['Unassigned', s.unassigned.total, C_GREY]], (s.total - s.unassigned.total) ? Math.round(100 * s.audited / (s.total - s.unassigned.total)) + '%' : '-', 'audited')}</div>
    </div>
    <div class="dacc">
    ${gAcc('Assets by project, audited vs not', s.by_property.length + ' projects', `<div class="card" style="margin:0;border:0;box-shadow:none"><h3>Assets by project (audited vs not)</h3>${hbars(s.by_property.map(p => ({ label: p.name, segs: [[p.audited, C_OK, 'Audited'], [p.total - p.audited, C_BAD, 'Not audited']] })))}
      <div class="lg2"><span><i style="background:${C_OK}"></i>Audited</span><span><i style="background:${C_BAD}"></i>Not audited</span></div></div>`)}
    ${gAcc('Top items', 'Ten most common items', `<div class="card" style="margin:0;border:0;box-shadow:none"><h3>Top items</h3>${hbars(s.by_item.slice().sort((a, b) => b.total - a.total).slice(0, 10).map((i, k) => ({ label: i.item_type, segs: [[i.total, PALETTE[k % PALETTE.length], i.item_type]] })))}</div>`)}
    </div>
    <p class="mute" style="margin:8px 4px">Open a group below, then tap a project or item row to see its assets.</p>
    <div class="dacc">${gAcc('Project-wise', s.by_property.length + ' projects', `<div class="card" style="margin:0;border:0;box-shadow:none"><h2>Project-wise</h2><div class="tw"><table>${head('Project', true)}${s.by_property.map(p => row(p.name, p, true, 'data-p="' + p.id + '"')).join('') || '<tr><td>No projects yet</td></tr>'}${s.unassigned.total ? `<tr class="clk" data-p="__none"><td><i>Unassigned</i></td><td class="num">${s.unassigned.total}</td><td></td><td></td><td></td><td></td><td></td><td class="num">${money(s.unassigned.cost)}</td></tr>` : ''}</table></div></div>`)}
    ${gAcc('Item-wise', s.by_item.length + ' items', `<div class="card" style="margin:0;border:0;box-shadow:none"><h2>Item-wise</h2><div class="tw"><table>${head('Item')}${s.by_item.map(i => row(i.item_type, i, false, 'data-i="' + esc(i.item_type) + '"')).join('') || '<tr><td>No assets yet</td></tr>'}</table></div></div>`)}
    ${gAcc('Project x Item (count)', 'Count of each item in each project', `<div class="card" style="margin:0;border:0;box-shadow:none"><h2>Project x Item (count)</h2><div class="tw"><table><tr><th>Project</th>${types.map(t => `<th class="num">${esc(t)}</th>`).join('')}<th class="num">Total</th></tr>${matrix}${matrixU}</table></div></div>`)}</div>`;
  view.onclick = e => {
    const tr = e.target.closest('tr[data-p],tr[data-i]'); if (!tr) return;
    resetList(tr.dataset.p ? { fp: tr.dataset.p } : { ft: tr.dataset.i });
    go('#/assets');
  };
}

/* ---------- Asset list (paged, filtered in the database) + bulk assign ---------- */
const L = { page: 0, q: '', fp: '', ft: '', fs: '', fa: '', fd: '', fr: '', frn: '', fi: false };   // fi: show deactivated assets   // fr: room id or 'STORE' (set from the To audit tab)   // fa: '' | yes | no | before (with date fd)
const auditArgs = () => (L.fa === 'yes' || L.fa === 'no') ? { audit: L.fa, before: null } : (L.fa === 'before' && /^\d{4}-\d{2}-\d{2}$/.test(L.fd) ? { audit: 'before', before: L.fd } : { audit: null, before: null });
const SEL = new Set();   // ticked unassigned assets (bulk assign)
const BULK_CHUNK = 2000; // assets per request when bulk assigning
const searchText = () => { const t = L.q.trim(); return /^(?:ast-?)?0*\d+$/i.test(t) ? '' : t.replace(/[,()%*]/g, ' ').trim(); };
function applyFilters(q) {
  q = q.eq('active', !L.fi);
  if (L.fp === '__none') q = q.is('property_id', null); else if (L.fp) q = q.eq('property_id', L.fp);
  if (L.ft) q = q.eq('item_type', L.ft);
  if (L.fs) q = q.eq('status', L.fs);
  if (L.fr === 'STORE') q = q.eq('in_store', true); else if (L.fr) q = q.eq('room_id', L.fr);
  const au = auditArgs();
  if (au.audit === 'yes') q = q.not('last_audited_at', 'is', null);
  else if (au.audit === 'no') q = q.is('last_audited_at', null);
  else if (au.audit === 'before') q = q.or(`last_audited_at.is.null,last_audited_at.lt.${au.before}`);
  const t = L.q.trim();
  if (t) {
    const n = t.match(/^(?:ast-?)?0*(\d+)$/i);
    if (n) q = q.eq('tag_no', Number(n[1]));
    else { const w = searchText(); if (w) q = q.or(`item_type.ilike.%${w}%,name.ilike.%${w}%,description.ilike.%${w}%,vendor.ilike.%${w}%`); }
  }
  return q;
}
/* counts the unassigned assets that bulk assign would use: Unassigned + Item filter + text search */
function bulkQuery() {
  let q = sb.from('assets').select('id', { count: 'exact', head: true }).eq('active', true).is('property_id', null);
  if (L.ft) q = q.eq('item_type', L.ft);
  const w = searchText(); if (w) q = q.or(`item_type.ilike.%${w}%,name.ilike.%${w}%,description.ilike.%${w}%,vendor.ilike.%${w}%`);
  return q;
}
const naturalRooms = pid => S.rooms.filter(r => r.property_id === pid).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));

async function viewAssets() {
  if (!S.types) await loadTypes();
  const bulkOn = () => L.fp === '__none' && canEdit();
  const canDel = can('procurement');
  view.innerHTML = `<div class="card">
    <h2>Assets ${canEdit() ? '<button class="btn" id="add" style="float:right;margin:0">+ Add asset</button>' : ''}</h2>
    <label>Project</label><div id="pchips" class="chips"><span class="mute">Loading...</span></div>
    <div id="rchips" class="chips"></div>
    <div class="row">
      <div><label>Search</label><input id="q" value="${esc(L.q)}" placeholder="tag no., item, description, vendor"></div>
      <div><label>Item</label><select id="ft"><option value="">All</option>${S.types.map(t => `<option ${t === L.ft ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></div>
      <div><label>Status</label><select id="fs"><option value="">All</option>${STATUSES.map(s => `<option value="${s}" ${s === L.fs ? 'selected' : ''}>${cap(s)}</option>`).join('')}</select></div>
      <div><label>Audit</label><select id="fa"><option value="">All</option><option value="yes" ${L.fa === 'yes' ? 'selected' : ''}>Audited at least once</option><option value="no" ${L.fa === 'no' ? 'selected' : ''}>Never audited</option><option value="before" ${L.fa === 'before' ? 'selected' : ''}>Not audited since...</option></select></div>
      ${canDel ? `<div><label>&nbsp;</label><label class="chk"><input type="checkbox" id="fi" ${L.fi ? 'checked' : ''}> Show deactivated</label></div>` : ''}
      <div id="fdbox" style="${L.fa === 'before' ? '' : 'display:none'}"><label>Date</label><input id="fd" type="date" value="${esc(L.fd)}"></div>
    </div></div>
    <div id="psettings"></div>
    <div id="bulkbox"></div>
    <div id="delbox"></div>
    <div class="card">
    <p class="mute" id="count"></p>
    ${canEdit() && L.fp && L.fp !== '__none' ? '<button class="btn sec" id="lprint">Print labels for these</button>' : ''}
    <div class="tw"><table><thead id="thead"></thead><tbody id="rows"></tbody></table></div>
    <button class="btn sec" id="prev">Previous</button><button class="btn sec" id="next">Next</button></div>`;
  if (canEdit()) view.insertAdjacentHTML('afterbegin', mastersStrip('items', 'assets'));
  if ($('#add')) $('#add').onclick = () => go('#/form');

  const draw = async () => {
    const sel = bulkOn() || canDel;
    const from = L.page * PAGE;
    const { data, count, error } = await applyFilters(sb.from('assets').select('*', { count: 'exact' })).order('tag_no').range(from, from + PAGE - 1);
    if (error) return fail(error);
    $('#thead').innerHTML = `<tr>${sel ? '<th><input type="checkbox" id="selall" title="Tick all on this page"></th>' : ''}<th>Tag</th><th>Item</th><th>Size</th><th>Description</th><th>Project</th><th>Room</th><th>Status</th><th>Last audited</th><th>Warranty</th><th></th></tr>`;
    $('#count').textContent = count === 0 ? 'No assets match.' : `Showing ${from + 1}-${from + data.length} of ${count}`;
    $('#rows').innerHTML = data.map(a => `<tr class="click" data-id="${a.id}">${sel ? `<td><input type="checkbox" class="sel" data-id="${a.id}" ${SEL.has(a.id) ? 'checked' : ''}></td>` : ''}<td>${tagOf(a)}</td><td>${esc(a.item_type)}${a.name ? '<br><span class="mute">' + esc(a.name) + '</span>' : ''}</td><td>${esc(a.size)}</td><td>${esc(a.description)}</td><td>${esc(propName(a.property_id))}</td><td>${esc(roomLabel(a))}</td><td>${badge(a.status)}</td><td>${a.last_audited_at ? esc(new Date(a.last_audited_at).toLocaleDateString()) : '<span class="mute">-</span>'}</td><td>${esc(warrantyText(a))}</td><td></td></tr>`).join('');
    $('#prev').disabled = L.page === 0; $('#next').disabled = from + data.length >= count;
    if ($('#selall')) $('#selall').onchange = () => {
      document.querySelectorAll('#rows input.sel').forEach(c => { c.checked = $('#selall').checked; if (c.checked) SEL.add(c.dataset.id); else SEL.delete(c.dataset.id); });
      updateSelNote(); updateDelNote();
    };
  };

  /* ----- bulk assign panel (only while the Unassigned filter is on) ----- */
  const updateSelNote = () => {
    if (!$('#bsel')) return;
    $('#bsel').textContent = SEL.size ? `${SEL.size} row(s) are ticked in the list below. Only those will be assigned (the "How many" box is ignored).` : 'Nothing ticked: the first N matching assets (lowest tag numbers) are assigned. You can also tick rows in the list below.';
  };
  const updateBulkInfo = async () => {
    if (!$('#bm')) return;
    const { count, error } = await bulkQuery(); if (error) return;
    $('#bm').textContent = `${count} unassigned asset(s) match the Item and Search filters.` + (L.ft ? '' : ' Tip: choose an Item above (for example Chair) so only that item is assigned.');
  };
  const fillBulkPlaces = () => {
    const p = $('#bp').value, f = $('#bf').value, t = $('#bt').value;
    const fls = p ? S.floors.filter(x => x.property_id === p).sort((x, y) => x.sort - y.sort) : [];
    if (!$('#bf').dataset.p || $('#bf').dataset.p !== p) { $('#bf').dataset.p = p; $('#bf').innerHTML = p ? '<option value="">All floors</option>' + fls.map(x => `<option value="${x.id}">${esc(x.name)}</option>`).join('') + '<option value="__nf">No floor</option>' : '<option value="">Choose a project first</option>'; }
    const rs = p ? naturalRooms(p).filter(r => (!($('#bf').value) || ($('#bf').value === '__nf' ? !r.floor_id : r.floor_id === $('#bf').value)) && (!t || r.room_type_id === t)) : [];
    $('#br').innerHTML = p ? '<option value="">Choose room...</option><option value="STORE">Store</option>' + rs.map(r => `<option value="${r.id}">${esc(r.name)}</option>`).join('') : '<option value="">Choose a project first</option>';
    const groups = [...fls.map(x => [x.name, rs.filter(r => r.floor_id === x.id)]), ['No floor', rs.filter(r => !r.floor_id || !fls.some(x => x.id === r.floor_id))]].filter(g => g[1].length);
    $('#brooms').innerHTML = p
      ? groups.map(g => `<div class="mute" style="width:100%;margin-top:6px"><b>${esc(g[0])}</b></div>` + g[1].map(r => `<label class="chk"><input type="checkbox" class="rm" value="${r.id}" checked> ${esc(r.name)}</label>`).join('')).join('') + '<div style="width:100%"></div><label class="chk"><input type="checkbox" id="bstore"> Store</label>'
      : '<span class="mute">Choose a project first</span>';
  };
  const renderBulk = () => {
    const box = $('#bulkbox');
    if (!bulkOn()) { box.innerHTML = ''; return; }
    box.innerHTML = `<div class="card"><h2>Bulk assign</h2>
      <p id="bm" class="mute"></p>
      <label class="chk"><input type="radio" name="bmode" value="one" checked> Put them all in one place</label>
      <label class="chk"><input type="radio" name="bmode" value="spread"> Spread across rooms: the same number in each room that stays ticked</label>
      <div class="row">
        <div><label>Project *</label><select id="bp"><option value="">Choose project...</option>${S.props.map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select></div>
        <div><label>Floor</label><select id="bf"><option value="">Choose a project first</option></select></div>
        <div><label>Room type</label><select id="bt"><option value="">All room types</option>${S.rtypes.map(t => `<option value="${t.id}">${esc(t.name)}</option>`).join('')}</select></div>
        <div><label>Status *</label><select id="bs"><option value="">Choose status...</option>${STATUSES.map(s => `<option value="${s}">${cap(s)}</option>`).join('')}</select></div>
        <div><label>Note (optional)</label><input id="bnote"></div>
      </div>
      <div id="bone"><div class="row">
        <div><label>Room / area *</label><select id="br"><option value="">Choose a project first</option></select></div>
        <div><label>How many (blank = all matching)</label><input id="bq" type="number" min="1" placeholder="e.g. 100"></div></div>
        <p id="bsel" class="mute"></p></div>
      <div id="bspread" style="display:none">
        <div class="row"><div><label>Items per room *</label><input id="bk" type="number" min="1" value="2"></div></div>
        <label>Rooms that get items (untick the rooms to leave out; Store is only used if you tick it)</label>
        <p><a href="#" id="rall">Tick all rooms</a> &nbsp; <a href="#" id="rnone">Untick all</a></p>
        <div id="brooms" class="roomlist"><span class="mute">Choose a project first</span></div>
        <p class="mute">The Item filter above must be set (for example Chair). If there are not enough assets for every ticked room, nothing is assigned.</p>
      </div>
      <button class="btn" id="bgo">Assign</button>
      <div id="bres" style="margin-top:10px"></div></div>`;
    document.querySelectorAll('input[name=bmode]').forEach(r => { r.onchange = () => { const sp = document.querySelector('input[name=bmode]:checked').value === 'spread'; $('#bone').style.display = sp ? 'none' : ''; $('#bspread').style.display = sp ? '' : 'none'; }; });
    $('#bp').onchange = fillBulkPlaces; $('#bf').onchange = fillBulkPlaces; $('#bt').onchange = fillBulkPlaces;
    $('#rall').onclick = e => { e.preventDefault(); document.querySelectorAll('#brooms input.rm').forEach(c => { c.checked = true; }); };
    $('#rnone').onclick = e => { e.preventDefault(); document.querySelectorAll('#brooms input').forEach(c => { c.checked = false; }); };
    $('#bgo').onclick = runBulk;
    updateSelNote(); updateBulkInfo();
  };

  const runBulk = async () => {
    const mode = document.querySelector('input[name=bmode]:checked').value;
    const prop = $('#bp').value, st = $('#bs').value, note = $('#bnote').value.trim() || null;
    if (!prop || !st) return fail(new Error('Choose a project and a status'));
    const search = searchText() || null, item = L.ft || null, btn = $('#bgo');
    let ids = [];
    try {
      if (mode === 'one') {
        const r = $('#br').value; if (!r) return fail(new Error('Choose a room (or Store)'));
        const toStore = r === 'STORE', room = toStore ? null : r;
        const where = propName(prop) + ' / ' + (toStore ? 'Store' : roomById(room).name);
        if (SEL.size) {
          const picked = [...SEL];
          if (!confirm(`Assign the ${picked.length} ticked asset(s) to ${where} as ${st}?`)) return;
          btn.disabled = true;
          for (let i = 0; i < picked.length; i += BULK_CHUNK) {
            btn.textContent = `Assigning ${i} of ${picked.length}...`;
            const { data, error } = await sb.rpc('assign_bulk', { p_ids: picked.slice(i, i + BULK_CHUNK), p_item_type: null, p_search: null, p_qty: null, p_property: prop, p_room: room, p_to_store: toStore, p_status: st, p_note: note });
            if (error) throw error;
            ids = ids.concat(data || []);
          }
        } else {
          const { count, error: ce } = await bulkQuery(); if (ce) throw ce;
          const want = $('#bq').value ? Math.floor(Number($('#bq').value)) : count;
          const qty = Math.min(want, count);
          if (!(qty >= 1)) return fail(new Error('No unassigned assets match, or the quantity is not valid'));
          if (!confirm(`Assign ${qty} ${item || 'unassigned asset(s)'} (of ${count} matching) to ${where} as ${st}?`)) return;
          btn.disabled = true;
          let left = qty;
          while (left > 0) {
            const n = Math.min(left, BULK_CHUNK);
            btn.textContent = `Assigning ${ids.length} of ${qty}...`;
            const { data, error } = await sb.rpc('assign_bulk', { p_ids: null, p_item_type: item, p_search: search, p_qty: n, p_property: prop, p_room: room, p_to_store: toStore, p_status: st, p_note: note });
            if (error) throw error;
            const got = (data || []).length; ids = ids.concat(data || []); left -= got;
            if (got < n) break;
          }
        }
      } else {
        const per = Math.floor(Number($('#bk').value));
        const rooms = [...document.querySelectorAll('#brooms input.rm:checked')].map(c => c.value);
        const incStore = !!($('#bstore') && $('#bstore').checked);
        if (!item) return fail(new Error('Choose an Item in the filters above (for example Chair) so only that item is spread'));
        if (!(per >= 1)) return fail(new Error('Items per room must be 1 or more'));
        if (!rooms.length && !incStore) return fail(new Error('Tick at least one room'));
        const places = rooms.length + (incStore ? 1 : 0), need = per * places;
        const { count, error: ce } = await bulkQuery(); if (ce) throw ce;
        if (count < need) return fail(new Error(`Only ${count} unassigned ${item} are available, but ${need} are needed (${per} per place x ${places} places).`));
        const left = naturalRooms(prop).filter(r => !rooms.includes(r.id)).map(r => r.name);
        if (!confirm(`Assign ${per} ${item} to each of ${places} place(s) in ${propName(prop)}: ${need} in total, as ${st}.\n${left.length ? 'Rooms left out: ' + left.join(', ') + '.\n' : ''}${count - need} ${item} will stay unassigned.\n\nContinue?`)) return;
        btn.disabled = true; btn.textContent = 'Assigning...';
        const { data, error } = await sb.rpc('assign_spread', { p_item_type: item, p_search: search, p_per_room: per, p_property: prop, p_rooms: rooms, p_include_store: incStore, p_status: st, p_note: note });
        if (error) throw error;
        ids = data || [];
      }
      SEL.clear();
      btn.disabled = false; btn.textContent = 'Assign';
      $('#bres').innerHTML = `<p><b>${ids.length} asset(s) assigned.</b></p><button class="btn" id="bpr">Print labels for these</button>`;
      $('#bpr').onclick = () => { S.printPre = { ids }; go('#/print'); };
      updateSelNote(); updateBulkInfo(); draw();
    } catch (e) {
      btn.disabled = false; btn.textContent = 'Assign';
      fail(ids.length ? new Error(`Stopped after ${ids.length} asset(s) were assigned: ${e.message || e}. Check the list before running again.`) : e);
      if (ids.length) { updateBulkInfo(); draw(); }
    }
  };

  /* ----- bulk delete (Procurement only) ----- */
  const delFilterActive = () => !!(L.fp || L.ft || L.fs || L.q.trim() || auditArgs().audit);
  const delArgs = ids => {
    const t = L.q.trim(), n = t.match(/^(?:ast-?)?0*(\d+)$/i), au = auditArgs();
    return { p_ids: ids || null, p_property: ids ? null : (L.fp && L.fp !== '__none' ? L.fp : null), p_unassigned: ids ? false : L.fp === '__none',
      p_item_type: ids ? null : (L.ft || null), p_status: ids ? null : (L.fs || null), p_search: ids ? null : (n ? null : (searchText() || null)),
      p_tag: ids ? null : (n ? Number(n[1]) : null), p_audit: ids ? null : au.audit, p_before: ids ? null : au.before, p_limit: BULK_CHUNK, p_active: L.fi };
  };
  const updateDelNote = async () => {
    if (!$('#dn')) return;
    if (SEL.size) { $('#dn').textContent = `${SEL.size} ticked asset(s) will be ${L.fi ? 'reactivated' : 'deactivated'}.`; $('#dgo').disabled = false; return; }
    if (L.fr) { $('#dn').textContent = 'A room filter is on. Tick the rows to delete, or clear the room filter first.'; $('#dgo').disabled = true; return; }
    if (!delFilterActive()) { $('#dn').textContent = 'Tick rows in the list, or choose at least one filter above. Then every asset matching the filters is ' + (L.fi ? 'reactivated' : 'deactivated') + '.'; $('#dgo').disabled = true; return; }
    const { count, error } = await applyFilters(sb.from('assets').select('id', { count: 'exact', head: true }));
    if (error || !$('#dn')) return;
    $('#dn').textContent = `Nothing ticked: all ${count} asset(s) matching the current filters will be ${L.fi ? 'reactivated' : 'deactivated'}.`; $('#dgo').disabled = !count;
  };
  const renderDel = () => {
    const box = $('#delbox');
    if (!canDel) { box.innerHTML = ''; return; }
    box.innerHTML = `<details class="card"><summary><b>${L.fi ? 'Bulk reactivate' : 'Bulk deactivate'} (Procurement only)</b></summary>
      <p class="mute">${L.fi ? 'Brings deactivated assets back into lists, reports and printing.' : 'Hides the assets from lists, reports and printing. Nothing is deleted; you can reactivate them later with Show deactivated.'}</p>
      <p id="dn" class="mute"></p>
      <button class="btn ${L.fi ? '' : 'red'}" id="dgo">${L.fi ? 'Reactivate' : 'Deactivate'}</button><div id="dres" style="margin-top:10px"></div></details>`;
    $('#dgo').onclick = runDelete;
    updateDelNote();
  };
  const runDelete = async () => {
    const btn = $('#dgo');
    try {
      let total, ids = null;
      if (SEL.size) { ids = [...SEL]; total = ids.length; }
      else {
        if (L.fr) return fail(new Error('A room filter is on. Tick the rows to delete, or clear the room filter first.'));
        if (!delFilterActive()) return fail(new Error('Tick rows or choose a filter first'));
        const { count, error } = await applyFilters(sb.from('assets').select('id', { count: 'exact', head: true })); if (error) throw error;
        total = count;
      }
      if (!total) return fail(new Error('Nothing to delete'));
      const what = ids ? `${total} ticked asset(s)` : `${total} asset(s) matching the current filters`, verb = L.fi ? 'reactivate' : 'deactivate';
      if (total > 20) {
        const w = prompt(`This will ${verb} ${what}.\n\nType YES to confirm.`);
        if (w !== 'YES') return;
      } else if (!confirm(`${cap(verb)} ${what}?`)) return;
      btn.disabled = true;
      let done = 0;
      try {
        if (ids) {
          for (let i = 0; i < ids.length; i += BULK_CHUNK) {
            btn.textContent = `Working ${done} of ${total}...`;
            const { data, error } = await sb.rpc('set_assets_active', delArgs(ids.slice(i, i + BULK_CHUNK)));
            if (error) throw error; done += data || 0;
          }
        } else {
          while (done < total) {
            btn.textContent = `Working ${done} of ${total}...`;
            const { data, error } = await sb.rpc('set_assets_active', delArgs(null));
            if (error) throw error; if (!data) break; done += data;
          }
        }
      } catch (e) { throw new Error(done ? `Stopped after ${done} asset(s) were changed: ${e.message || e}` : (e.message || e)); }
      SEL.clear(); S.types = null; toast(`${done} asset(s) ${L.fi ? 'reactivated' : 'deactivated'}`);
      viewAssets();
    } catch (e) { btn.disabled = false; btn.textContent = L.fi ? 'Reactivate' : 'Deactivate'; fail(e); if ($('#dn')) { draw(); updateDelNote(); } }
  };

  let timer;
  const changed = () => { SEL.clear(); L.page = 0; updateSelNote(); updateDelNote(); draw(); updateBulkInfo(); };
  $('#q').oninput = () => { clearTimeout(timer); timer = setTimeout(() => { L.q = $('#q').value; changed(); }, 350); };
  $('#fa').onchange = () => { L.fa = $('#fa').value; $('#fdbox').style.display = L.fa === 'before' ? '' : 'none'; if (L.fa === 'before' && !L.fd) { L.fd = new Date(Date.now() - 365 * 864e5).toISOString().slice(0, 10); $('#fd').value = L.fd; } changed(); };
  $('#fd').onchange = () => { L.fd = $('#fd').value; changed(); };
  if ($('#fi')) $('#fi').onchange = () => { L.fi = $('#fi').checked; SEL.clear(); viewAssets(); };
  ['ft', 'fs'].forEach(i => { $('#' + i).onchange = () => { L[i] = $('#' + i).value; changed(); }; });
  $('#prev').onclick = () => { L.page--; draw(); }; $('#next').onclick = () => { L.page++; draw(); };
  $('#rows').onclick = e => {
    const cb = e.target.closest('input.sel');
    if (cb) { if (cb.checked) SEL.add(cb.dataset.id); else SEL.delete(cb.dataset.id); updateSelNote(); updateDelNote(); return; }
    const xb = e.target.closest('[data-xf]');
    if (xb) { sb.from('assets').select('*').eq('id', xb.dataset.xf).maybeSingle().then(({ data: a, error }) => { if (error || !a) return fail(error || new Error('Asset not found')); transferDialog(a, () => draw()); }); return; }
    const tr = e.target.closest('tr[data-id]'); if (tr) go('#/asset/' + tr.dataset.id);
  };
  renderBulk(); renderDel();

  /* ----- project and room chips, project settings ----- */
  const goFilter = (fp, fr, frn) => { Object.assign(L, { fp, fr: fr || '', frn: frn || '', page: 0 }); SEL.clear(); viewAssets(); };
  const renderPlaces = async () => {
    const { data: s, error } = await sb.rpc('asset_summary'); if (error) return fail(error);
    const by = new Map(s.by_property.map(x => [x.id, x]));
    const chip = (on, attrs, label, n) => `<button class="chip ${on ? 'on' : ''}" ${attrs}>${esc(label)} <small>${n}</small></button>`;
    $('#pchips').innerHTML = chip(!L.fp, 'data-p=""', 'All', s.total)
      + S.props.map(p => chip(L.fp === p.id, `data-p="${p.id}"`, p.name, (by.get(p.id) || { total: 0 }).total)).join('')
      + (s.unassigned.total || L.fp === '__none' ? chip(L.fp === '__none', 'data-p="__none"', 'Not assigned yet', s.unassigned.total) : '');
    $('#pchips').onclick = e => { const b = e.target.closest('button[data-p]'); if (b) goFilter(b.dataset.p); };
    const real = L.fp && L.fp !== '__none' ? propById(L.fp) : null;
    if (real) {
      const { data, error: er } = await sb.rpc('audit_pending', { p_property: real.id, p_before: null }); if (er) return fail(er);
      const rows = (data || []).filter(r => !r.in_store || Number(r.total) > 0).sort((x, y) => x.in_store - y.in_store || x.room_name.localeCompare(y.room_name, undefined, { numeric: true }));
      $('#rchips').innerHTML = '<label style="width:100%">Room / area</label>' + chip(!L.fr, 'data-r=""', 'All rooms', rows.reduce((n, r) => n + Number(r.total), 0))
        + rows.map(r => chip(r.in_store ? L.fr === 'STORE' : L.fr === r.room_id, `data-r="${r.in_store ? 'STORE' : r.room_id}" data-n="${esc(r.room_name)}"`, r.room_name, r.total)).join('');
      $('#rchips').onclick = e => { const b = e.target.closest('button[data-r]'); if (b) goFilter(real.id, b.dataset.r, b.dataset.n); };
    } else $('#rchips').innerHTML = '';
    renderSettings(real);
  };
  const renderSettings = real => {
    $('#psettings').innerHTML = canEdit() ? '<p class="mute" style="margin:0 4px 10px">Add or edit projects, floors, rooms and categories in <a href="#/structure">Structure</a> or Masters.</p>' : '';
  };
  if ($('#lprint')) $('#lprint').onclick = async () => {
    try {
      let ids = [];
      for (let from = 0; ; from += 1000) {
        const { data, error } = await applyFilters(sb.from('assets').select('id')).order('tag_no').range(from, from + 999); if (error) throw error;
        ids = ids.concat(data.map(x => x.id)); if (data.length < 1000) break;
      }
      if (!ids.length) return fail(new Error('No assets match'));
      S.printPre = { ids }; go('#/print');
    } catch (e) { fail(e); }
  };
  renderPlaces();
  draw();
}

/* ---------- Asset detail: view, assign, status change, transfer ---------- */
async function viewAsset(id) {
  const a = await getAsset(id);
  if (!a) { view.innerHTML = '<div class="card">Asset not found. It may have been deleted.</div>'; return; }
  const assigned = !!a.property_id;
  const { data: mv } = await sb.from('movements').select('*').eq('asset_id', id).neq('kind', 'audit').order('done_at', { ascending: false }).limit(30);
  const { data: au } = await sb.from('movements').select('*').eq('asset_id', id).eq('kind', 'audit').order('done_at', { ascending: false }).limit(50);
  const where = (p, r, st) => !p ? 'Unassigned' : propName(p) + ' / ' + (st ? 'Store' : (roomById(r) || {}).name || '-');
  const moveText = m => m.kind === 'transfer'
    ? 'Moved: ' + where(m.from_property, m.from_room, m.from_store) + ' → ' + where(m.to_property, m.to_room, m.to_store)
    : m.kind === 'assign' ? 'Assigned to ' + where(m.to_property, m.to_room, m.to_store) + ', status ' + m.new_status
      : 'Status: ' + m.old_status + ' → ' + m.new_status;
  const hist = (mv || []).map(m => `<tr><td>${new Date(m.done_at).toLocaleString()}</td><td>${esc(m.done_by_name)}</td><td>${esc(moveText(m))}${m.note ? '<br><span class="mute">' + esc(m.note) + '</span>' : ''}</td></tr>`).join('');
  const auHist = (au || []).map(m => `<tr><td>${new Date(m.done_at).toLocaleString()}</td><td>${esc(m.done_by_name)}</td><td>Audited OK at ${esc(where(m.to_property, m.to_room, m.to_store))}, status ${esc(m.new_status)}${m.loc_verified ? ' <span class="mute">(location verified)</span>' : ' <span class="err">(location not verified)</span>'}${m.note ? '<br><span class="mute">' + esc(m.note) + '</span>' : ''}</td></tr>`).join('');

  const auditCard = `<div class="card"><h2>Audit</h2>
      <p>${a.last_audited_at ? 'Last audited <b>' + esc(new Date(a.last_audited_at).toLocaleString()) + '</b> by ' + esc(a.last_audited_by) + (a.last_audit_verified ? '' : ' <span class="err">(location not verified)</span>') : 'Never audited'}</p>
      <div id="geo" class="mute">Checking your location...</div>
      <div id="xfer"></div>
      <div class="row"><div><label>Note (optional)</label><input id="aun"></div></div>
      <button class="btn" id="aud" disabled>Audited OK</button>
      <p class="mute">Press this after you have physically checked the asset. Each press is saved in the audit history with the date, your name, and the place and status recorded at that moment.</p>
      <button class="btn sec" id="loc">Check my location again</button>
      <h3>Change status</h3>
      <div class="row"><div><label>New status</label><select id="ns">${STATUSES.map(s => `<option value="${s}" ${s === a.status ? 'selected' : ''}>${cap(s)}</option>`).join('')}</select></div>
      <div><label>Note (optional)</label><input id="sn"></div></div>
      <button class="btn" id="ss">Save status</button>
      ${can('procurement') ? `<h3>Transfer (physical location is different)</h3>
      <div class="row"><div><label>To project</label><select id="tp">${S.props.map(p => `<option value="${p.id}" ${p.id === a.property_id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></div>
      <div><label>Floor</label><select id="tfl"></select></div>
      <div><label>Room type</label><select id="trt"></select></div>
      <div><label>To room / store</label><select id="tr"></select></div>
      <div><label>Note (optional)</label><input id="tn"></div></div>
      <button class="btn" id="tt">Request transfer</button>` : ''}
    </div>`;
  const assignCard = canEdit()
    ? `<div class="card"><h2>Assign this asset</h2>
      <p class="mute">This asset has been purchased but not placed yet. Choose where it goes and its condition, then assign. You can print its QR label now or later.</p>
      <div class="row">
        <div><label>Project *</label><select id="ap"><option value="">Choose project...</option>${S.props.map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select></div>
        <div><label>Floor</label><select id="af"></select></div>
        <div><label>Room type</label><select id="at"></select></div>
        <div><label>Room / area *</label><select id="ar"></select></div>
        <div><label>Status *</label><select id="as"><option value="">Choose status...</option>${STATUSES.map(s => `<option value="${s}">${cap(s)}</option>`).join('')}</select></div>
        <div><label>Note (optional)</label><input id="an"></div>
      </div>
      <button class="btn" id="asg">Assign</button> <button class="btn sec" id="asgp">Assign and print label</button></div>`
    : '<div class="card"><h2>Not assigned yet</h2><p>This asset has not been placed in a project yet. The Projects team will assign it.</p></div>';

  view.innerHTML = `
    <div class="card">
      <h2>${tagOf(a)} - ${esc(a.name || a.item_type)} ${badge(a.status)}</h2>
      ${a.photo_url ? `<img class="photo" src="${esc(a.photo_url)}" alt="asset photo">` : ''}
      <div class="tw"><table>
        <tr><th>Item type</th><td>${esc(a.item_type)} ${classBadge(a)}</td></tr>
        <tr><th>Name</th><td>${esc(a.name) || '-'}</td></tr>
        <tr><th>Size</th><td>${esc(a.size) || '-'}</td></tr>
        <tr><th>Description</th><td>${esc(a.description) || '-'}</td></tr>
        <tr><th>Project</th><td>${esc(propName(a.property_id))}</td></tr>
        <tr><th>Location</th><td>${esc(roomLabel(a))}</td></tr>
        <tr><th>Purchase date</th><td>${esc(a.purchase_date) || '-'}</td></tr>
        <tr><th>Purchase cost</th><td>${money(a.purchase_cost)}</td></tr>
        <tr><th>Vendor</th><td>${esc(a.vendor) || '-'}</td></tr>
        <tr><th>Warranty until</th><td>${esc(warrantyText(a))}</td></tr>
        <tr><th>Last audited</th><td>${a.last_audited_at ? esc(new Date(a.last_audited_at).toLocaleDateString()) + ' by ' + esc(a.last_audited_by) + (a.last_audit_verified ? '' : ' (location not verified)') : '-'}</td></tr>
        <tr><th>Notes</th><td>${esc(a.notes) || '-'}</td></tr></table></div>
      ${canEdit() ? `<button class="btn sec" id="edit">Edit</button>${assigned ? '<button class="btn sec" id="prt">Print QR</button>' : ''}` : ''}
    </div>
    ${assigned ? auditCard : assignCard}
    ${assigned ? `<div class="card"><h2>Audit history</h2><div class="tw"><table>${auHist || '<tr><td class="mute">Not audited yet.</td></tr>'}</table></div></div>` : ''}
    <div class="card"><h2>History</h2><div class="tw"><table>${hist || '<tr><td class="mute">No changes recorded yet.</td></tr>'}</table></div></div>`;
  assetExtras(a).catch(fail);
  if (!a.active) view.insertAdjacentHTML('afterbegin', '<div class="card" style="border-top-color:#be123c"><b style="color:#be123c">This asset is deactivated.</b> It is hidden from lists, reports and printing. Procurement can reactivate it from Edit.</div>');

  if ($('#edit')) $('#edit').onclick = () => go('#/form/' + a.id);
  if ($('#prt')) $('#prt').onclick = () => go('#/print/' + a.id);

  if (!assigned) {
    if (!canEdit()) return;
    wirePlace({ p: 'ap', f: 'af', t: 'at', r: 'ar', head: () => '<option value="">Choose room...</option><option value="STORE">Store</option>' });
    const doAssign = async print => {
      try {
        const p = $('#ap').value, r = $('#ar').value, st = $('#as').value;
        if (!p || !r || !st) return fail(new Error('Choose a project, a room (or Store) and a status'));
        $('#asg').disabled = true; $('#asgp').disabled = true;
        const toStore = r === 'STORE';
        const { error } = await sb.rpc('assign_asset', { p_asset: a.id, p_property: p, p_room: toStore ? null : r, p_to_store: toStore, p_status: st, p_note: $('#an').value.trim() || null });
        if (error) throw error;
        if (print) { toast('Assigned. The label is ready to print.'); go('#/print/' + a.id); }
        else { toast('Assigned.'); viewAsset(a.id); }
      } catch (e) { $('#asg').disabled = false; $('#asgp').disabled = false; fail(e); }
    };
    $('#asg').onclick = () => doAssign(false);
    $('#asgp').onclick = () => doAssign(true);
    return;
  }

  if ($('#tp')) wirePlace({ p: 'tp', f: 'tfl', t: 'trt', r: 'tr', room: !a.in_store ? a.room_id : null, head: pid => { const p = propById(pid); return `<option value="STORE">Store${p && p.store_location ? ' - ' + esc(p.store_location) : ''}</option>`; } });
  if ($('#tp') && a.in_store && $('#tp').value === a.property_id) $('#tr').value = 'STORE';

  /* Location check: runs when the asset opens. Audited OK is allowed only at the recorded project. */
  const runGeo = async () => {
    const geo = $('#geo'), aud = $('#aud'), xf = $('#xfer');
    aud.disabled = true; xf.innerHTML = ''; geo.className = 'mute'; geo.textContent = 'Checking your location...';
    const pos = await getPos(8000);
    if (!$('#geo')) return;
    const rp = propById(a.property_id), radius = p => p.audit_radius_m || 500, hasPin = p => p && p.latitude != null && p.longitude != null;
    if (!pos) { geo.textContent = 'Your location is not available. You can still audit, but the entry will be marked "location not verified". Allow location access in the browser to verify.'; aud.disabled = false; return; }
    const near = S.props.filter(hasPin).map(p => ({ p, d: distM(pos.lat, pos.lng, p.latitude, p.longitude) })).filter(x => x.d <= radius(x.p)).sort((x, y) => x.d - y.d);
    if (hasPin(rp)) {
      const d = distM(pos.lat, pos.lng, rp.latitude, rp.longitude);
      if (d <= radius(rp)) { geo.className = 'ok'; geo.textContent = 'You are at ' + rp.name + ' (' + fmtDist(d) + ' from its pin). You can mark this asset audited.'; aud.disabled = false; return; }
    } else if (!near.length) {
      geo.textContent = rp.name + ' has no map pin yet, so your location cannot be verified. You can still audit; the entry will be marked "location not verified".'; aud.disabled = false; return;
    }
    const other = near.find(x => x.p.id !== a.property_id);
    if (other) {
      geo.className = 'err'; geo.innerHTML = 'This asset is recorded at <b>' + esc(rp.name) + '</b>, but you are at <b>' + esc(other.p.name) + '</b>. It needs to be transferred before it can be audited.';
      if (!can('procurement')) { xf.innerHTML = '<p class="mute">Only Procurement can transfer an asset. Ask Procurement to move it.</p>'; return; }
      const rooms = S.rooms.filter(r => r.property_id === other.p.id);
      xf.innerHTML = `<div class="row"><div><label>Transfer to ${esc(other.p.name)}: room / store</label><select id="xr"><option value="STORE">Store</option>${rooms.map(r => `<option value="${r.id}">${esc(r.name)}</option>`).join('')}</select></div></div><button class="btn" id="xgo">Request transfer to ${esc(other.p.name)}</button><p class="mute">The transfer needs approval. Audit the asset once it is approved.</p>`;
      $('#xgo').onclick = async () => {
        try {
          $('#xgo').disabled = true;
          const toStore = $('#xr').value === 'STORE';
          await requestAssetTransfer([a.id], other.p.id, $('#xr').value, toStore, 'Found at a different project during audit');
          route();
        } catch (e) { $('#xgo').disabled = false; fail(e); }
      };
      return;
    }
    const d = distM(pos.lat, pos.lng, rp.latitude, rp.longitude);
    geo.className = 'err'; geo.textContent = 'You are ' + fmtDist(d) + ' from ' + rp.name + '. Audited OK is only allowed within ' + radius(rp) + ' m of the project. Go to the project to audit this asset.';
  };
  $('#loc').onclick = runGeo;
  runGeo();

  $('#aud').onclick = async () => {
    try {
      $('#aud').disabled = true;
      const pos = await getPos(3000);
      const { error } = await sb.rpc('audit_asset', { p_asset: a.id, p_note: $('#aun').value.trim() || null, p_lat: pos && pos.lat, p_lng: pos && pos.lng });
      if (error) throw error;
      toast('Audited OK saved'); route();
    } catch (e) { $('#aud').disabled = false; fail(e); }
  };
  $('#ss').onclick = async () => {
    try {
      const pos = await getPos(3000);
      const { error } = await sb.rpc('change_asset_status', { p_asset: a.id, p_status: $('#ns').value, p_note: $('#sn').value.trim() || null, p_lat: pos && pos.lat, p_lng: pos && pos.lng });
      if (error) throw error;
      toast('Status updated'); route();
    } catch (e) { fail(e); }
  };
  if ($('#tt')) $('#tt').onclick = async () => {
    try {
      const toStore = $('#tr').value === 'STORE';
      await requestAssetTransfer([a.id], $('#tp').value, $('#tr').value, toStore, $('#tn').value.trim());
      route();
    } catch (e) { fail(e); }
  };
}

/* ---------- Add / edit asset (project, room and status are optional until assigned) ---------- */
async function viewForm(id) {
  if (!canEdit()) { view.innerHTML = '<p>Page not available for your role.</p>'; return; }
  if (!S.types) await loadTypes();
  const a = id ? await getAsset(id) : null;
  if (id && !a) { view.innerHTML = '<div class="card">Asset not found.</div>'; return; }
  const addMode = !a, unassignedEdit = !!a && !a.property_id;
  const v = a || {};
  const locFields = unassignedEdit
    ? '<div><label>Location</label><p class="mute">Not assigned yet. Assign project, room and status from the asset page.</p></div>'
    : `<div><label>Project ${addMode ? '(optional)' : '*'}</label><select id="pr">${addMode ? '<option value="">Not assigned (assign later)</option>' : ''}${S.props.map(p => `<option value="${p.id}" ${p.id === v.property_id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></div>
      <div><label>Floor</label><select id="fl"></select></div>
      <div><label>Room type</label><select id="rt2"></select></div>
      <div><label>Room / area ${addMode ? '(if project chosen)' : '*'}</label><select id="rm"></select></div>
      <div><label>Status ${addMode ? '(if project chosen)' : '*'}</label><select id="st"></select></div>`;
  view.innerHTML = `<div class="card"><h2>${a ? 'Edit ' + tagOf(a) : 'Add asset'}</h2>
    ${addMode ? '<p class="mute">Leave Project as "Not assigned" if the asset is only purchased. The Projects team assigns the project, room and status later, when they print its label.</p>' : ''}
    <div class="row">
      <div><label>Asset category *</label><select id="cg"></select></div>
      <div><label>Item *</label><select id="it"></select></div>
      <div><label>Name (optional)</label><input id="nm2" value="${esc(v.name)}" placeholder="e.g. Executive chair, Queen bed sheet"></div>
      <div><label>Size (optional)</label><input id="sz" value="${esc(v.size)}" placeholder="e.g. 6 x 3 ft, King, 1.5 ton"></div>
      <div><label>Description / model / serial</label><input id="ds" value="${esc(v.description)}"></div>
      ${locFields}
      <div><label>Purchase date</label><input id="pd" type="date" value="${esc(v.purchase_date)}"></div>
      <div><label>Purchase cost (per item)</label><input id="pc" type="number" step="0.01" value="${esc(v.purchase_cost)}"></div>
      <div><label>Vendor name</label><input id="vn" value="${esc(v.vendor)}"></div>
      <div><label>Warranty valid until</label><input id="wu" type="date" value="${esc(v.warranty_until)}"></div>
      ${addMode ? '<div><label>Number of copies (each gets its own tag and QR)</label><input id="nc" type="number" min="1" max="10000" value="1"></div>' : ''}
    </div>
    <label>Notes</label><textarea id="nt">${esc(v.notes)}</textarea>
    <label>Photo (optional) ${v.photo_url ? '- a photo exists; choose a new one to replace it' : ''}</label>
    <input id="ph" type="file" accept="image/*" capture="environment">
    ${v.photo_url ? `<p><img class="photo" src="${esc(v.photo_url)}"></p>` : ''}
    <button class="btn" id="save">Save</button><button class="btn sec" id="cancel">Cancel</button>
    ${a && can('procurement') ? (a.active ? '<button class="btn red" id="del">Deactivate</button>' : '<button class="btn" id="del">Reactivate</button>') : ''}</div>`;

  const statusOpts = (placeholder, sel) => `<option value="">${placeholder}</option>` + STATUSES.map(s => `<option value="${s}" ${s === sel ? 'selected' : ''}>${cap(s)}</option>`).join('');
  const syncStatus = first => {
    const p = $('#pr').value;
    if (!p) { $('#st').innerHTML = statusOpts('Not set (set when assigned)', ''); $('#st').disabled = true; return; }
    const keepStatus = $('#st').value || (first && a ? a.status : '');
    $('#st').disabled = false; $('#st').innerHTML = statusOpts('Choose status...', keepStatus);
  };
  const fillItems = () => {
    const c = S.allCats.find(x => x.name === $('#cg').value);
    $('#it').innerHTML = '<option value="">Choose item...</option>' + S.items.filter(i => c && i.category_id === c.id).sort(natSort).map(i => `<option>${esc(i.name)}</option>`).join('');
  };
  $('#cg').innerHTML = '<option value="">Choose category...</option>' + S.cats.map(c => `<option>${esc(c.name)}</option>`).join('');
  if (a && a.category) $('#cg').value = a.category;
  if ($('#cg').value !== (a && a.category || '') && a && a.category) $('#cg').insertAdjacentHTML('beforeend', `<option>${esc(a.category)}</option>`), $('#cg').value = a.category;
  fillItems();
  if (a && a.item_type) { if (![...$('#it').options].some(o => o.value === a.item_type)) $('#it').insertAdjacentHTML('beforeend', `<option>${esc(a.item_type)}</option>`); $('#it').value = a.item_type; }
  $('#cg').onchange = fillItems;
  if (!unassignedEdit) {
    wirePlace({ p: 'pr', f: 'fl', t: 'rt2', r: 'rm', empty: '-', room: a && a.room_id, head: () => '<option value="">Choose room...</option><option value="STORE">Store</option>', onChange: w => { if (w === 'p') syncStatus(false); } });
    if (a && a.in_store && a.property_id === $('#pr').value) $('#rm').value = 'STORE';
    syncStatus(true);
  }
  $('#cancel').onclick = () => history.back();
  if ($('#del')) $('#del').onclick = async () => {
    if (a.active && !confirm('Deactivate this asset? It will be hidden from lists, reports and printing. You can reactivate it later.')) return;
    const { error } = await sb.rpc('set_assets_active', { p_ids: [a.id], p_property: null, p_unassigned: false, p_item_type: null, p_status: null, p_search: null, p_tag: null, p_audit: null, p_before: null, p_limit: 1, p_active: !a.active }); if (error) return fail(error);
    S.types = null; toast(a.active ? 'Asset deactivated' : 'Asset reactivated'); go('#/assets');
  };
  $('#save').onclick = async () => {
    try {
      if (!$('#cg').value || !$('#it').value) return fail(new Error('Choose an asset category and an item'));
      const copies = a ? 1 : Math.floor(Number($('#nc').value));
      if (!a && !(copies >= 1 && copies <= 10000)) return fail(new Error('Number of copies must be between 1 and 10,000'));
      let loc = {};
      if (!unassignedEdit) {
        const p = $('#pr').value;
        if (!p) loc = { property_id: null, room_id: null, in_store: false, status: null };
        else {
          const r = $('#rm').value, st = $('#st').value;
          if (!r || !st) return fail(new Error('Choose a room (or Store) and a status, or set Project to "Not assigned"'));
          loc = { property_id: p, room_id: r === 'STORE' ? null : r, in_store: r === 'STORE', status: st };
        }
      }
      $('#save').disabled = true;
      let photo_url = v.photo_url || null;
      const f = $('#ph').files[0];
      if (f) {
        const blob = await compress(f), path = crypto.randomUUID() + '.jpg';
        const up = await sb.storage.from('asset-photos').upload(path, blob, { contentType: 'image/jpeg' });
        if (up.error) throw up.error;
        photo_url = sb.storage.from('asset-photos').getPublicUrl(path).data.publicUrl;
      }
      const row = {
        item_type: $('#it').value, category: $('#cg').value, name: $('#nm2').value.trim() || null, size: $('#sz').value.trim() || null, description: $('#ds').value.trim() || null, ...loc,
        purchase_date: $('#pd').value || null, purchase_cost: $('#pc').value === '' ? null : Number($('#pc').value),
        vendor: $('#vn').value.trim() || null, warranty_until: $('#wu').value || null, notes: $('#nt').value.trim() || null,
        photo_url, updated_at: new Date().toISOString()
      };
      S.types = null;
      if (a) {
        const { error } = await sb.from('assets').update(row).eq('id', a.id); if (error) throw error;
        toast('Saved'); go('#/asset/' + a.id);
      } else {
        const data = [];
        try {
          for (let i = 0; i < copies; i += CHUNK) {
            if (copies > CHUNK) $('#save').textContent = `Creating ${i} of ${copies}...`;
            const n = Math.min(CHUNK, copies - i);
            const { data: part, error } = await sb.from('assets').insert(Array.from({ length: n }, () => row)).select('id');
            if (error) throw error;
            data.push(...part);
          }
        } catch (e) {
          throw new Error(data.length ? `Stopped after ${data.length} of ${copies} assets were created: ${e.message || e}. Check the asset list before trying again.` : e.message || e);
        }
        L.fp = loc.property_id || '__none'; L.q = ''; L.ft = ''; L.fs = ''; L.fa = ''; L.fd = ''; L.fr = ''; L.frn = ''; L.fi = false; L.page = 0;
        toast(copies + ' asset(s) added. Use the Print QR tab when you want labels.'); go('#/assets');
      }
    } catch (e) { $('#save').disabled = false; $('#save').textContent = 'Save'; fail(e); }
  };
}

/* ---------- Print QR labels ---------- */
function qrLink(id) {
  const base = (CFG.APP_URL || (location.origin + location.pathname)).replace(/#.*$/, '');
  return base + '#/asset/' + id;
}
async function viewPrint(preId) {
  if (!canEdit()) { view.innerHTML = '<p>Page not available for your role.</p>'; return; }
  const pre = S.printPre; S.printPre = null;
  const st = { ids: preId ? [preId] : (pre && pre.ids) || null, page: 0 };
  view.innerHTML = `<div class="card noprint"><h2>Print QR labels</h2>
    <p id="bn" class="mute"></p>
    <p id="un" class="mute"></p>
    <p class="mute">Choose what to print. Leave a box on "All" to include everything in it. Only assets with a project and room can be printed.</p>
    <div class="row">
      <div><label>Project</label><select id="pp"><option value="">All projects</option>${S.props.map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select></div>
      <div><label>Floor</label><select id="pf"></select></div>
      <div><label>Room type</label><select id="pt"></select></div>
      <div><label>Room / area</label><select id="pr"></select></div>
      <div><label>Asset category</label><select id="pc"><option value="">All categories</option>${S.allCats.map(c => `<option>${esc(c.name)}</option>`).join('')}</select></div>
      <div><label>Item</label><select id="pi"></select></div>
      <div><label>Tag no. from</label><input id="tf" type="number" min="1" placeholder="e.g. 1"></div>
      <div><label>Tag no. to</label><input id="tt" type="number" min="1" placeholder="e.g. 150"></div>
      <div><label>Single asset</label><select id="pa"></select></div>
    </div>
    <div class="row"><div><label>Label size</label><select id="lsz">${[[30, 30], [40, 40], [50, 50], [60, 60], [70, 70], [100, 50], [100, 100]].map(x => `<option value="${x[0]}x${x[1]}">${x[0]} x ${x[1]} mm</option>`).join('')}<option value="custom">Custom</option></select></div><div class="lcu"><label>Width (mm)</label><input id="lw" type="number" min="20" max="190"></div><div class="lcu"><label>Height (mm)</label><input id="lh" type="number" min="20" max="190"></div></div><p id="lszn" class="mute"></p>
    <button class="btn" id="gen">Show labels</button><button class="btn sec" id="prt">Print this page of labels</button>
    <p class="mute">Every label reads "${esc(labelTitle())}" with the QR and tag number. Pick the label size above; the sheet fits as many as the size allows and the choice is remembered on this device. 6 sheets are shown at a time; use Next labels for the rest. In the print window choose A4, Scale 100%, Margins None, and untick Headers and footers.</p></div>
    <div id="labels" class="labels"></div>
    <div class="noprint"><p id="pg" class="mute"></p><button class="btn sec" id="lprev">Previous labels</button><button class="btn sec" id="lnext">Next labels</button></div>`;
  const roomFilter = q => {
    const r = $('#pr').value, f = $('#pf').value, t = $('#pt').value;
    if (r === 'STORE') return q.eq('in_store', true);
    if (r) return q.eq('room_id', r);
    if (f || t) { const ids = S.rooms.filter(x => x.property_id === $('#pp').value && (!f || (f === '__nf' ? !x.floor_id : x.floor_id === f)) && (!t || (t === '__un' ? !x.room_type_id : x.room_type_id === t))).map(x => x.id); return q.in('room_id', ids.length ? ids : ['00000000-0000-0000-0000-000000000000']); }
    return q;
  };
  const baseQ = (sel, opt) => {
    let q = sb.from('assets').select(sel, opt).eq('active', true).not('property_id', 'is', null);
    if ($('#pp').value) q = roomFilter(q.eq('property_id', $('#pp').value));
    if ($('#pc').value) q = q.eq('category', $('#pc').value);
    if ($('#pi').value) q = q.eq('item_type', $('#pi').value);
    if ($('#tf').value) q = q.gte('tag_no', Number($('#tf').value));
    if ($('#tt').value) q = q.lte('tag_no', Number($('#tt').value));
    return q;
  };
  const fillItems = () => {
    const c = S.allCats.find(x => x.name === $('#pc').value);
    $('#pi').innerHTML = '<option value="">All items</option>' + S.allItems.filter(i => !c || i.category_id === c.id).sort(natSort).map(i => `<option>${esc(i.name)}</option>`).join('');
  };
  const fillAssets = async () => {
    const { data, count, error } = await baseQ('id,tag_no,item_type,description', { count: 'exact' }).order('tag_no').limit(300);
    if (error) return fail(error);
    $('#pa').innerHTML = `<option value="">All matching (${count})</option>` + data.map(a => `<option value="${a.id}">${tagOf(a)} - ${esc(a.item_type)}${a.description ? ' - ' + esc(a.description) : ''}</option>`).join('') +
      (count > 300 ? '<option disabled>(only the first 300 are listed; choose All to print the rest in pages)</option>' : '');
  };
  const leaveIds = () => { st.ids = null; st.page = 0; $('#bn').textContent = ''; };
  const showLabels = async () => {
    const box = $('#labels'); box.innerHTML = '<p class="mute">Loading...</p>';
    let rows, total;
    const from = st.page * LABELS_PER();
    if (st.ids) {
      total = st.ids.length;
      const r = await sb.from('assets').select('*').in('id', st.ids.slice(from, from + LABELS_PER())).order('tag_no');
      if (r.error) return fail(r.error); rows = r.data;
    } else {
      let q = baseQ('*', { count: 'exact' });
      if ($('#pa').value) q = q.eq('id', $('#pa').value);
      const r = await q.order('tag_no').range(from, from + LABELS_PER() - 1);
      if (r.error) return fail(r.error); rows = r.data; total = r.count;
    }
    box.innerHTML = '';
    const got = rows.length, skipped = rows.filter(a => !a.property_id).length;
    rows = rows.filter(a => a.property_id); // an asset needs a project and room before its label prints
    if (!rows.length) { box.innerHTML = '<p class="mute">No assets with a project and room match.</p>'; $('#pg').textContent = skipped ? skipped + ' unassigned asset(s) skipped. Assign them first.' : ''; return; }
    let sheet = null;
    rows.forEach((a, i) => {
      if (i % LBL.per === 0) { sheet = document.createElement('div'); sheet.className = 'sheet'; box.appendChild(sheet); }
      const d = document.createElement('div'); d.className = 'label';
      d.innerHTML = '<span class="ttl">' + esc(labelTitle()) + '</span><div class="qr"></div><b>' + tagOf(a) + '</b><span class="ln">' + esc(a.name || a.item_type) + (a.size ? ' (' + esc(a.size) + ')' : '') + '</span><span class="ln">' + esc(propName(a.property_id)) + ' / ' + esc(roomLabel(a)) + '</span>';
      sheet.appendChild(d);
      new QRCode(d.querySelector('.qr'), { text: qrLink(a.id), width: 200, height: 200, correctLevel: QRCode.CorrectLevel.M });
    });
    $('#pg').textContent = `Labels ${from + 1}-${from + got} of ${total}` + (skipped ? ` (${skipped} unassigned skipped - assign them first)` : '');
    $('#lprev').disabled = st.page === 0; $('#lnext').disabled = from + got >= total;
  };
  const place = wirePlace({ p: 'pp', f: 'pf', t: 'pt', r: 'pr', empty: 'Choose a project first', head: () => '<option value="">All rooms</option><option value="STORE">Store</option>', onChange: () => { leaveIds(); fillAssets(); } });
  if (pre && pre.place) place.set(pre.place);
  $('#pc').onchange = () => { leaveIds(); fillItems(); fillAssets(); };
  $('#pi').onchange = () => { leaveIds(); fillAssets(); };
  $('#tf').onchange = $('#tt').onchange = () => { leaveIds(); fillAssets(); };
  $('#pa').onchange = () => leaveIds();
  const syncSize = () => {
    const key = LBL.w + 'x' + LBL.h, opt = [...$('#lsz').options].find(o => o.value === key);
    $('#lsz').value = opt ? key : 'custom'; $('#lw').value = LBL.w; $('#lh').value = LBL.h; document.querySelectorAll('.lcu').forEach(e => { e.style.display = opt ? 'none' : ''; });
    $('#lszn').textContent = `${LBL.w} x ${LBL.h} mm: ${LBL.cols} across x ${LBL.rows} down = ${LBL.per} labels per A4 sheet.` + (Math.min(LBL.w, LBL.h) < 30 ? ' Small labels may be hard to scan; test one first.' : '');
  };
  const resize = async (w, h) => { setLabelSize(w, h); syncSize(); st.page = 0; if ($('#labels').querySelector('.label')) await showLabels(); };
  $('#lsz').onchange = () => { if ($('#lsz').value === 'custom') { document.querySelectorAll('.lcu').forEach(e => { e.style.display = ''; }); return; } const [w, h] = $('#lsz').value.split('x'); resize(w, h).catch(fail); };
  $('#lw').onchange = $('#lh').onchange = () => resize($('#lw').value, $('#lh').value).catch(fail);
  syncSize();
  $('#gen').onclick = () => { st.page = 0; showLabels(); };
  $('#lprev').onclick = () => { st.page--; showLabels(); }; $('#lnext').onclick = () => { st.page++; showLabels(); };
  $('#prt').onclick = async () => { if (!$('#labels').querySelector('.label')) await showLabels(); setTimeout(() => window.print(), 300); };
  $('#lprev').disabled = true; $('#lnext').disabled = true;

  sb.from('assets').select('id', { count: 'exact', head: true }).eq('active', true).is('property_id', null).then(({ count }) => {
    if (count && $('#un')) { $('#un').innerHTML = `<b>${count}</b> asset(s) are waiting to be assigned and cannot print yet. <button class="btn sec" id="seeun" style="margin:0">Show them</button>`; $('#seeun').onclick = () => { L.fp = '__none'; L.q = ''; L.ft = ''; L.fs = ''; L.fa = ''; L.fd = ''; L.fr = ''; L.page = 0; go('#/assets'); }; }
  });
  fillItems(); await fillAssets();
  if (st.ids) {
    $('#bn').textContent = st.ids.length === 1 ? 'Showing the label for the selected asset. Change the dropdowns and press Show labels to print others.' : `Showing labels for the ${st.ids.length} assets you just created, imported or assigned. Change the dropdowns and press Show labels to print others.`;
    showLabels();
  }
}

/* ---------- Scan ---------- */
function parseId(txt) {
  const m = String(txt).match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
  return m ? m[1] : null;
}
function viewScan() {
  view.innerHTML = `<div class="card"><h2>Scan asset QR</h2>
    <div id="reader"></div><p class="mute" id="smsg">Starting camera...</p>
    <h3>Or type the tag number</h3>
    <div class="row"><input id="tg" placeholder="e.g. 12 or AST-00012"></div><button class="btn sec" id="find">Open</button></div>`;
  $('#find').onclick = async () => {
    const n = parseInt(($('#tg').value.match(/\d+/) || [])[0], 10);
    if (!n) return toast('Type a tag number', true);
    const { data, error } = await sb.from('assets').select('id').eq('tag_no', n).maybeSingle();
    if (error) return fail(error);
    if (data) go('#/asset/' + data.id); else toast('No asset with that tag', true);
  };
  const sc = new Html5Qrcode('reader'); stopScanner.s = sc;
  sc.start({ facingMode: 'environment' }, { fps: 10, qrbox: { width: 240, height: 240 } },
    txt => { const id = parseId(txt); if (id) { stopScanner(); go('#/asset/' + id); } },
    () => {})
    .then(() => { $('#smsg').textContent = 'Point the camera at the QR label.'; })
    .catch(() => { $('#smsg').innerHTML = '<span class="err">Camera not available. Allow camera access, or type the tag number below.</span>'; });
}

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

/* ---------- Projects and rooms (Procurement) ---------- */
/* ---------- To audit: what is still not audited ---------- */
const AUD = { prop: '', days: 'never' };
async function viewAudit() {
  if (!S.props.length) { view.innerHTML = '<div class="card"><p>No projects yet.</p></div>'; return; }
  if (!AUD.prop || !propById(AUD.prop)) AUD.prop = S.props[0].id;
  AUD.room = AUD.room || ''; AUD.asset = AUD.asset || '';
  const sinceDate = () => AUD.days === 'never' ? null : new Date(Date.now() - Number(AUD.days) * 864e5).toISOString().slice(0, 10);
  const since = () => AUD.days === 'never' ? null : new Date(Date.now() - Number(AUD.days) * 864e5).toISOString();
  view.innerHTML = `<div class="card"><h2>Audit an asset</h2>
    <p class="mute">Choose the project, room and asset, press Audit, then scan the QR label on the asset. It is marked audited only if the QR is the one stored for that asset.</p>
    <div class="row">
      <div><label>Project</label><select id="aprop">${S.props.map(p => `<option value="${p.id}" ${p.id === AUD.prop ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></div>
      <div><label>Room / area</label><select id="aroom"></select></div>
      <div><label>Asset</label><select id="aasset"></select></div>
    </div>
    <div class="pa" style="margin:8px 0;justify-content:flex-start"><button class="btn" id="aaud" disabled>Audit</button>${can('procurement') ? '<button class="btn sec" id="axfer" disabled>Transfer</button>' : ''}</div>
    <div id="areader" style="display:none"></div><p class="mute" id="amsg"></p></div>
    <div class="card"><h3 style="margin-top:0">Audit progress</h3>
    <div class="row"><div><label>Count an asset as not audited if</label><select id="adays">
        <option value="never" ${AUD.days === 'never' ? 'selected' : ''}>it was never audited</option>
        ${[30, 90, 180, 365].map(d => `<option value="${d}" ${String(d) === String(AUD.days) ? 'selected' : ''}>it was not audited in the last ${d} days</option>`).join('')}
      </select></div></div>
    <p id="asum" class="mute">Loading...</p><div id="achart"></div>
    <div class="tw"><table><thead><tr><th>Room / area</th><th class="num">Assets</th><th class="num">Not audited</th></tr></thead><tbody id="arows"></tbody></table></div>
    <p class="mute">Tap a room to pick it above. <a href="#" id="aopen">Open the not-audited list instead</a>.</p></div>
    <div class="card" id="aprops" style="display:none"><h3 style="margin-top:0">All properties: audit progress</h3><div id="aprb"></div></div>`;
  const openList = (roomId, roomName) => {
    Object.assign(L, { page: 0, q: '', fp: AUD.prop, ft: '', fs: '', fr: roomId || '', frn: roomName || '' });
    const d = sinceDate(); L.fa = d ? 'before' : 'no'; L.fd = d || '';
    go('#/assets');
  };
  let assets = [];
  const isDone = a => !!a.last_audited_at && (!since() || a.last_audited_at >= since());
  const fillRooms = () => {
    const rs = naturalRooms(AUD.prop);
    if (AUD.room !== 'STORE' && !rs.some(r => r.id === AUD.room)) AUD.room = '';
    $('#aroom').innerHTML = '<option value="">Choose room...</option><option value="STORE" ' + (AUD.room === 'STORE' ? 'selected' : '') + '>Store</option>' + rs.map(r => `<option value="${r.id}" ${r.id === AUD.room ? 'selected' : ''}>${esc(r.name)}</option>`).join('');
  };
  const btns = () => { const a = assets.find(x => x.id === AUD.asset); $('#aaud').disabled = !a; if ($('#axfer')) $('#axfer').disabled = !a; };
  const fillAssets = async () => {
    assets = [];
    if (!AUD.room) { $('#aasset').innerHTML = '<option value="">Choose a room first</option>'; btns(); return; }
    const isStore = AUD.room === 'STORE';
    try {
      for (let from = 0; ; from += 1000) {
        let q = sb.from('active_assets').select('id,tag_no,item_type,name,size,property_id,room_id,in_store,status,last_audited_at').eq('property_id', AUD.prop).eq('in_store', isStore);
        if (!isStore) q = q.eq('room_id', AUD.room);
        const { data, error } = await q.order('tag_no').range(from, from + 999); if (error) throw error;
        assets = assets.concat(data); if (data.length < 1000) break;
      }
    } catch (e) { return fail(e); }
    if (!assets.some(x => x.id === AUD.asset)) AUD.asset = '';
    $('#aasset').innerHTML = assets.length ? '<option value="">Choose asset...</option>' + assets.map(a => `<option value="${a.id}" ${a.id === AUD.asset ? 'selected' : ''}>${tagOf(a)}  ${esc(a.item_type)}${a.name ? ' - ' + esc(a.name) : ''}${isDone(a) ? '  (audited)' : ''}</option>`).join('') : '<option value="">No assets in this room</option>';
    btns();
  };
  const draw = async () => {
    const { data, error } = await sb.rpc('audit_pending', { p_property: AUD.prop, p_before: sinceDate() });
    if (error) return fail(error);
    const rows = (data || []).filter(r => r.total > 0 || !r.in_store).sort((x, y) => (y.pending - x.pending) || x.room_name.localeCompare(y.room_name, undefined, { numeric: true }));
    const total = rows.reduce((n, r) => n + Number(r.total), 0), pend = rows.reduce((n, r) => n + Number(r.pending), 0);
    $('#asum').innerHTML = `<b>${pend}</b> of ${total} asset(s) at ${esc(propName(AUD.prop))} are not audited. ${pend ? '<a href="#" id="aall">Show all of them</a>' : ''}`;
    $('#achart').innerHTML = `<div class="grid2"><div>${donut([['Audited', total - pend, C_OK], ['Not audited', pend, C_BAD]], total ? Math.round(100 * (total - pend) / total) + '%' : '-', 'done')}</div></div>` + hbars(rows.slice(0, 25).map(r => ({ label: r.room_name, segs: [[r.total - r.pending, C_OK, 'Audited'], [r.pending, C_BAD, 'Not audited']] })));
    $('#arows').innerHTML = rows.map((r, i) => `<tr class="click" data-i="${i}"><td>${esc(r.room_name)}</td><td class="num">${r.total}</td><td class="num">${r.pending ? '<b>' + r.pending + '</b>' : '<span class="mute">0</span>'}</td></tr>`).join('') || '<tr><td colspan="3" class="mute">No rooms or assets yet.</td></tr>';
    $('#arows').onclick = e => { const tr = e.target.closest('tr[data-i]'); if (tr) { const r = rows[Number(tr.dataset.i)]; AUD.room = r.in_store ? 'STORE' : r.room_id; AUD.asset = ''; fillRooms(); fillAssets(); window.scrollTo(0, 0); } };
    if ($('#aall')) $('#aall').onclick = e => { e.preventDefault(); openList('', ''); };
    $('#aopen').onclick = e => { e.preventDefault(); openList('', ''); };
    if (S.props.length > 1) {
      try {
        const all = await auditRows(sinceDate()), byP = new Map();
        all.forEach(r => { const x = byP.get(r.property_id) || { name: r.property_name, t: 0, a: 0 }; x.t += Number(r.total); x.a += Number(r.audited); byP.set(r.property_id, x); });
        const list = [...byP.values()].filter(x => x.t > 0).sort((x, y) => (y.t - y.a) - (x.t - x.a));
        if (list.length) { $('#aprops').style.display = ''; $('#aprb').innerHTML = hbars(list.map(x => ({ label: x.name, segs: [[x.a, C_OK, 'Audited'], [x.t - x.a, C_BAD, 'Not audited']], note: x.a + ' / ' + x.t + ' (' + Math.round(100 * x.a / x.t) + '%)' }))); }
      } catch (er) { /* the chart is optional */ }
    }
  };
  $('#aprop').onchange = () => { AUD.prop = $('#aprop').value; AUD.room = ''; AUD.asset = ''; fillRooms(); fillAssets(); draw(); };
  $('#aroom').onchange = () => { AUD.room = $('#aroom').value; AUD.asset = ''; fillAssets(); };
  $('#aasset').onchange = () => { AUD.asset = $('#aasset').value; btns(); };
  $('#adays').onchange = () => { AUD.days = $('#adays').value; fillAssets(); draw(); };
  if ($('#axfer')) $('#axfer').onclick = () => { const a = assets.find(x => x.id === AUD.asset); if (a) transferDialog(a, async () => { S.types = null; await fillAssets(); draw(); }); };
  let busy = false;
  $('#aaud').onclick = async () => {
    const a = assets.find(x => x.id === AUD.asset); if (!a) return;
    const box = $('#areader'), msg = $('#amsg');
    if (stopScanner.s) { await stopScanner(); box.style.display = 'none'; $('#aaud').textContent = 'Audit'; msg.textContent = ''; return; }
    box.style.display = ''; msg.className = 'mute'; msg.textContent = 'Starting camera...'; $('#aaud').textContent = 'Stop camera';
    const sc = new Html5Qrcode('areader'); stopScanner.s = sc;
    const reset = () => { box.style.display = 'none'; $('#aaud').textContent = 'Audit'; };
    sc.start({ facingMode: 'environment' }, { fps: 10, qrbox: { width: 220, height: 220 } }, async txt => {
      if (busy) return;
      const id = parseId(txt);
      if (!id) { msg.className = 'err'; msg.textContent = 'That is not an asset QR label. Scan the label on ' + tagOf(a) + '.'; return; }
      if (id !== a.id) { msg.className = 'err'; msg.textContent = 'This QR does not match ' + tagOf(a) + ' (' + a.item_type + '). Scan the label on the selected asset.'; return; }
      busy = true;
      try {
        await stopScanner(); reset(); msg.className = 'mute'; msg.textContent = 'QR matches. Checking location...';
        const pos = await getPos(5000);
        const { error } = await sb.rpc('audit_asset', { p_asset: a.id, p_note: null, p_lat: pos && pos.lat, p_lng: pos && pos.lng });
        if (error) throw error;
        msg.className = 'ok'; msg.textContent = tagOf(a) + ' audited.'; toast(tagOf(a) + ' audited');
        await fillAssets(); draw();
      } catch (e) { msg.className = 'err'; msg.textContent = (e && e.message) || String(e); }
      busy = false;
    }, () => {}).then(() => { msg.textContent = 'Point the camera at the QR label on ' + tagOf(a) + '.'; })
      .catch(() => { msg.className = 'err'; msg.textContent = 'Camera not available. Allow camera access in the browser.'; stopScanner.s = null; reset(); });
  };
  fillRooms(); fillAssets(); draw();
}

/* ---------- Audit report: audited vs not audited, on screen + Excel ---------- */
const REP = { prop: '' };
async function viewReport() {
  const sinceDate = () => AUD.days === 'never' ? null : new Date(Date.now() - Number(AUD.days) * 864e5).toISOString().slice(0, 10);
  const pct = (a, t) => Number(t) ? Math.round(1000 * Number(a) / Number(t)) / 10 : null;
  const dt = x => x ? new Date(x).toLocaleDateString() : '';
  if (REP.prop && !propById(REP.prop)) REP.prop = '';
  view.innerHTML = `<div class="card"><h2>Audit report</h2>
    <div class="row">
      <div><label>Project</label><select id="rprop"><option value="">All projects</option>${S.props.map(p => `<option value="${p.id}" ${p.id === REP.prop ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></div>
      <div><label>An asset counts as audited if it was</label><select id="rdays">
        <option value="never" ${AUD.days === 'never' ? 'selected' : ''}>audited at least once</option>
        ${[30, 90, 180, 365].map(d => `<option value="${d}" ${String(d) === String(AUD.days) ? 'selected' : ''}>audited in the last ${d} days</option>`).join('')}
      </select></div>
    </div>
    <button class="btn" id="rxl">Download Excel</button>
    <p class="mute">Assets that are not assigned to a project yet cannot be audited and are not counted.</p>
    <div id="rbody"><p class="mute">Loading...</p></div></div>`;
  const notAuditedQ = (count, head) => {
    let q = sb.from('assets').select('id,tag_no,item_type,name,size,property_id,room_id,in_store,status,last_audited_at', count ? { count: 'exact' } : undefined).not('property_id', 'is', null).eq('active', true);
    if (REP.prop) q = q.eq('property_id', REP.prop);
    const d = sinceDate();
    q = d ? q.or(`last_audited_at.is.null,last_audited_at.lt.${d}`) : q.is('last_audited_at', null);
    return head ? q : q.order('tag_no');
  };
  let report = null;
  const load = async () => {
    $('#rbody').innerHTML = '<p class="mute">Loading...</p>';
    const [rp, na] = await Promise.all([auditRows(sinceDate()).then(data => ({ data }), error => ({ error })), notAuditedQ(true).range(0, 199)]);
    if (rp.error) return fail(rp.error); if (na.error) return fail(na.error);
    const rows = rp.data || [], props = new Map();
    rows.forEach(r => {
      const x = props.get(r.property_id) || { id: r.property_id, name: r.property_name, total: 0, audited: 0, last: null };
      x.total += Number(r.total); x.audited += Number(r.audited); if (r.last_audit && (!x.last || r.last_audit > x.last)) x.last = r.last_audit;
      props.set(r.property_id, x);
    });
    const plist = [...props.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    const shown = REP.prop ? plist.filter(x => x.id === REP.prop) : plist;
    const T = shown.reduce((n, x) => n + x.total, 0), A = shown.reduce((n, x) => n + x.audited, 0);
    const roomRows = rows.filter(r => (!REP.prop || r.property_id === REP.prop) && (Number(r.total) > 0 || (!r.in_store && r.room_name !== '(no room)')))
      .sort((x, y) => x.property_name.localeCompare(y.property_name, undefined, { numeric: true }) || (x.in_store - y.in_store) || x.room_name.localeCompare(y.room_name, undefined, { numeric: true }));
    report = { shown, roomRows, T, A, pct };
    const pc = v => v === null ? '-' : v + '%';
    $('#rbody').innerHTML = `
      <div class="stats"><div class="stat"><b>${T}</b><span>Assets placed</span></div><div class="stat"><b>${A}</b><span>Audited</span></div><div class="stat"><b>${T - A}</b><span>Not audited</span></div><div class="stat"><b>${pc(pct(A, T))}</b><span>Audited</span></div></div>
      <div class="grid2"><div class="card"><h3>Audited vs not audited</h3>${donut([['Audited', A, C_OK], ['Not audited', T - A, C_BAD]], pc(pct(A, T)), 'audited')}</div>
      <div class="card"><h3>${REP.prop ? 'Rooms' : 'Projects'}: % audited</h3>${hbars((REP.prop ? roomRows.map(r => ({ label: r.room_name, a: Number(r.audited), t: Number(r.total) })) : shown.map(x => ({ label: x.name, a: x.audited, t: x.total }))).slice(0, 30).map(x => ({ label: x.label, segs: [[x.a, C_OK, 'Audited'], [x.t - x.a, C_BAD, 'Not audited']], note: pc(pct(x.a, x.t)) })))}</div></div>
      <h3>By project</h3>
      <div class="tw"><table><thead><tr><th>Project</th><th class="num">Assets</th><th class="num">Audited</th><th class="num">Not audited</th><th class="num">% audited</th><th>Last audit</th></tr></thead><tbody>
      ${shown.map(x => `<tr class="click" data-p="${x.id}"><td>${esc(x.name)}</td><td class="num">${x.total}</td><td class="num">${x.audited}</td><td class="num">${x.total - x.audited}</td><td class="num">${pc(pct(x.audited, x.total))}</td><td>${esc(dt(x.last))}</td></tr>`).join('') || '<tr><td colspan="6" class="mute">No data.</td></tr>'}</tbody></table></div>
      ${REP.prop ? `<h3>By room</h3><div class="tw"><table><thead><tr><th>Room / area</th><th class="num">Assets</th><th class="num">Audited</th><th class="num">Not audited</th><th class="num">% audited</th><th>Last audit</th></tr></thead><tbody>
      ${roomRows.map(r => `<tr><td>${esc(r.room_name)}</td><td class="num">${r.total}</td><td class="num">${r.audited}</td><td class="num">${r.total - r.audited}</td><td class="num">${pc(pct(r.audited, r.total))}</td><td>${esc(dt(r.last_audit))}</td></tr>`).join('')}</tbody></table></div>` : '<p class="mute">Pick a project above to see the room-by-room breakdown.</p>'}
      <h3>Not audited assets</h3>
      <p class="mute">${na.count ? `Showing ${na.data.length} of ${na.count}.${na.count > na.data.length ? ' The Excel file has the full list.' : ''}` : 'Nothing is waiting to be audited.'}</p>
      <div class="tw"><table><thead><tr><th>Tag</th><th>Item</th><th>Project</th><th>Room</th><th>Status</th><th>Last audited</th></tr></thead><tbody>
      ${na.data.map(a => `<tr class="click" data-id="${a.id}"><td>${tagOf(a)}</td><td>${esc(a.item_type)}${a.name ? '<br><span class="mute">' + esc(a.name) + '</span>' : ''}</td><td>${esc(propName(a.property_id))}</td><td>${esc(roomLabel(a))}</td><td>${badge(a.status)}</td><td>${a.last_audited_at ? esc(dt(a.last_audited_at)) : '<span class="mute">never</span>'}</td></tr>`).join('')}</tbody></table></div>`;
    $('#rbody').onclick = e => {
      const tr = e.target.closest('tr[data-p],tr[data-id]'); if (!tr) return;
      if (tr.dataset.id) go('#/asset/' + tr.dataset.id); else { REP.prop = tr.dataset.p; $('#rprop').value = REP.prop; load(); }
    };
  };
  const toExcel = async () => {
    const btn = $('#rxl'); btn.disabled = true;
    try {
      if (!report) await load();
      const defn = AUD.days === 'never' ? 'audited at least once' : 'audited in the last ' + AUD.days + ' days';
      const wb = XLSX.utils.book_new();
      const sum = [['Audit report'], ['Generated', new Date().toLocaleString()], ['Project', REP.prop ? propName(REP.prop) : 'All projects'], ['Counted as audited if', defn], [],
        ['Project', 'Assets', 'Audited', 'Not audited', '% audited', 'Last audit']];
      report.shown.forEach(x => sum.push([x.name, x.total, x.audited, x.total - x.audited, pct(x.audited, x.total), dt(x.last)]));
      sum.push(['Total', report.T, report.A, report.T - report.A, pct(report.A, report.T), '']);
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(sum), 'By property');
      const rm = [['Project', 'Room / area', 'Assets', 'Audited', 'Not audited', '% audited', 'Last audit']];
      report.roomRows.forEach(r => rm.push([r.property_name, r.room_name, Number(r.total), Number(r.audited), r.total - r.audited, pct(r.audited, r.total), dt(r.last_audit)]));
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rm), 'By room');
      const na = [['Tag', 'Item type', 'Name', 'Size', 'Project', 'Room / area', 'Status', 'Last audited']];
      for (let from = 0; ; from += 1000) {
        btn.textContent = `Preparing... ${na.length - 1} assets`;
        const { data, error } = await notAuditedQ(false).range(from, from + 999); if (error) throw error;
        data.forEach(a => na.push([tagOf(a), a.item_type, a.name || '', a.size || '', propName(a.property_id), roomLabel(a), a.status || '', a.last_audited_at ? dt(a.last_audited_at) : 'never']));
        if (data.length < 1000) break;
      }
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(na), 'Not audited assets');
      XLSX.writeFile(wb, 'audit-report-' + new Date().toISOString().slice(0, 10) + '.xlsx');
      toast('Excel file downloaded');
    } catch (e) { fail(e); }
    btn.disabled = false; btn.textContent = 'Download Excel';
  };
  $('#rprop').onchange = () => { REP.prop = $('#rprop').value; load(); };
  $('#rdays').onchange = () => { AUD.days = $('#rdays').value; load(); };
  $('#rxl').onclick = toExcel;
  load();
}

/* ---------- v12: one layout and one pop-up panel for every Settings screen ---------- */
const lsGet = (k, d) => { try { return localStorage.getItem(k) || d; } catch (e) { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* storage not available */ } };
let MO = null;
const moKey = e => { if (e.key === 'Escape') closeModal(false); };
function closeModal(ok) {
  const o = $('#mo'); if (o) o.remove();
  document.removeEventListener('keydown', moKey);
  const m = MO; MO = null;
  if (m && !ok && m.onCancel) m.onCancel();
}
/* modal({title, body, save, danger, wide, init(el), onSave(), onCancel(), after()})
   onSave may throw (the message shows inside the panel and it stays open) or return false to stay open. */
function modal(o) {
  closeModal(true); MO = o;
  const el = document.createElement('div'); el.className = 'mo'; el.id = 'mo';
  el.innerHTML = `<div class="mb ${o.wide ? 'wide' : ''}" role="dialog" aria-modal="true"><div class="mh"><h2>${esc(o.title)}</h2><button class="x" id="mx" aria-label="Close">&times;</button></div>
    <div class="mbody">${o.body || ''}</div><p class="err" id="merr"></p>
    <div class="mf"><button class="btn sec" id="mcancel">Cancel</button>${o.onSave ? `<button class="btn ${o.danger ? 'red' : ''}" id="msave">${esc(o.save || 'Save')}</button>` : ''}</div></div>`;
  document.body.appendChild(el);
  document.addEventListener('keydown', moKey);
  el.addEventListener('mousedown', e => { if (e.target === el) closeModal(false); });
  $('#mx').onclick = $('#mcancel').onclick = () => closeModal(false);
  const save = $('#msave');
  const run = async () => {
    if (!save || save.disabled) return;
    save.disabled = true; $('#merr').textContent = '';
    try { if ((await o.onSave()) === false) { save.disabled = false; return; } }
    catch (e) { const m = $('#merr'); if (m) m.textContent = (e && e.message) || String(e); save.disabled = false; return; }
    closeModal(true);
    if (o.after) { try { await o.after(); } catch (e) { fail(e); } }
  };
  if (save) save.onclick = run;
  el.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.tagName === 'INPUT' && save) { e.preventDefault(); run(); } });
  if (o.init) o.init(el);
  const first = el.querySelector('input:not([type=checkbox]),select,textarea'); if (first) first.focus();
}
const confirmBox = (msg, ok = 'Confirm', danger = true) => new Promise(res => {
  let done = false;
  modal({ title: 'Please confirm', body: `<p>${esc(msg)}</p>`, save: ok, danger, onSave: () => { done = true; res(true); }, onCancel: () => { if (!done) res(false); } });
});
/* Every asset transfer needs approval: this creates the transfer and sends it to the approvers in one step. */
async function requestAssetTransfer(ids, pid, room, toStore, note) {
  const r = await rpc('mto_request_assets', { p_assets: ids, p_property: pid, p_room: toStore ? null : room, p_to_store: !!toStore, p_note: note || null });
  toast('Transfer ' + r.no + ' sent for approval');
  return r;
}
/* Transfer one asset to another room or project (a transfer request: moves after it is approved) */
function transferDialog(a, after) {
  const props = S.props, cur = a.property_id || (props[0] && props[0].id);
  modal({ title: 'Transfer ' + tagOf(a) + ' (' + a.item_type + ')', save: 'Send for approval', wide: false,
    body: `<p class="mute">Now at <b>${esc(propName(a.property_id))}</b> / ${esc(roomLabel(a))}.</p>
      <div class="row"><div><label>To project</label><select id="xtp">${props.map(p => `<option value="${p.id}" ${p.id === cur ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></div>
      <div><label>To room / store</label><select id="xtr"></select></div></div>
      <label>Note (optional)</label><input id="xtn" placeholder="Why it is moving">`,
    init: () => {
      const fill = () => { const pid = $('#xtp').value; $('#xtr').innerHTML = '<option value="STORE">Store</option>' + naturalRooms(pid).map(r => `<option value="${r.id}" ${r.id === a.room_id && pid === a.property_id ? 'selected' : ''}>${esc(r.name)}</option>`).join(''); };
      $('#xtp').onchange = fill; fill();
    },
    onSave: async () => {
      const toStore = $('#xtr').value === 'STORE', pid = $('#xtp').value;
      if (pid === a.property_id && (toStore ? a.in_store : $('#xtr').value === a.room_id)) throw new Error('The asset is already there. Choose a different room or project.');
      await requestAssetTransfer([a.id], pid, $('#xtr').value, toStore, mval('xtn'));
    },
    after });
}
const pageHead = (title, actions) => `<div class="ph"><h2>${title}</h2><div class="pa">${actions || ''}</div></div>`;
const addBtn = (id, label) => `<button class="btn" id="${id}">${esc(label)}</button>`;
const mval = id => ($('#' + id) || { value: '' }).value.trim();
const typeOpts = (sel, blank) => `<option value="">${blank || 'Unspecified'}</option>` + S.rtypes.map(t => `<option value="${t.id}" ${t.id === sel ? 'selected' : ''}>${esc(t.name)}</option>`).join('');

async function setActive(table, id, on, after, what) {
  if (!on && !(await confirmBox(`Deactivate ${what || 'this'}? It will be hidden everywhere until you reactivate it.`, 'Deactivate'))) return;
  const { error } = await sb.from(table).update({ active: on }).eq('id', id);
  if (error) return fail(error);
  toast(on ? 'Reactivated' : 'Deactivated');
  if (after) await after();
}

/* ---------- shared structure actions (the Visual and List views both use these) ---------- */
function mProp(p, after) {
  /* Projects are the only master list. Adding one happens in the PO/WO masters; here only the location details are edited. */
  if (!p) {
    if (S.mods.po && poCan('procurement', 'admin')) { go('#/po/masters/projects'); toast('Add the project here. Floors and rooms are added afterwards.'); return; }
    return fail(new Error('Projects are added by Procurement in Settings > Masters > Projects.'));
  }
  modal({
    title: 'Project location: ' + p.name, after,
    body: `<div class="row"><div><label>Store location (name or description)</label><input id="mps" value="${esc(p.store_location || '')}" placeholder="e.g. Basement store room"></div>
      <div><label>Latitude</label><input id="mla" type="number" step="any" value="${esc(p.latitude != null ? p.latitude : '')}"></div>
      <div><label>Longitude</label><input id="mlo" type="number" step="any" value="${esc(p.longitude != null ? p.longitude : '')}"></div>
      <div><label>Audit radius (metres)</label><input id="mrad" type="number" min="50" step="10" value="${esc(p.audit_radius_m || 500)}"></div></div>
      <p class="mute">Auditors must be within this distance of the project pin to mark an asset audited. Use a larger value for a big campus. Name, code, company and other details are in Settings &gt; Masters &gt; Projects.</p>
      <button class="btn sec" id="mhere" type="button" style="margin:8px 0 0">Use my current location</button>`,
    init: () => {
      $('#mhere').onclick = async () => {
        toast('Getting location...'); const pos = await getPos(12000);
        if (!pos) return fail(new Error('Could not get location. Allow location access.'));
        $('#mla').value = pos.lat.toFixed(6); $('#mlo').value = pos.lng.toFixed(6); toast('Location filled (accuracy about ' + Math.round(pos.acc) + ' m)');
      };
    },
    onSave: async () => {
      const row = { store_location: mval('mps') || null, latitude: mval('mla') === '' ? null : Number(mval('mla')), longitude: mval('mlo') === '' ? null : Number(mval('mlo')), audit_radius_m: Math.max(50, Math.floor(Number(mval('mrad')) || 500)) };
      const { error } = await sb.from('po_projects').update(row).eq('id', p.id);
      if (error) throw error;
      toast('Project saved');
    }
  });
}
const splitNames = t => [...new Set(String(t).split(/[,\n]/).map(x => x.trim()).filter(Boolean))];
async function addFloors(pid, text) {
  const names = splitNames(text);
  if (!pid || !names.length) throw new Error('Type at least one floor name');
  const base = S.allFloors.filter(f => f.property_id === pid).length;
  const { error } = await sb.from('floors').upsert(names.map((n, i) => ({ property_id: pid, name: n, sort: base + i })), { onConflict: 'property_id,name', ignoreDuplicates: true });
  if (error) throw error;
  toast(names.length + ' floor(s) added');
}
function mFloors(pid, after) {
  modal({ title: 'Add floors', after, save: 'Add floors',
    body: `<p class="mute">Project: <b>${esc((propById(pid) || {}).name || '')}</b></p><label>Floor names (commas or new lines)</label><textarea id="mfn" placeholder="Ground, 1st floor, 2nd floor, Terrace"></textarea>`,
    onSave: () => addFloors(pid, $('#mfn').value) });
}
function mFloorEdit(f, after) {
  modal({ title: 'Rename floor', after, body: `<label>Floor name *</label><input id="mfe" value="${esc(f.name)}">`,
    onSave: async () => {
      if (!mval('mfe')) throw new Error('Floor name is required');
      const { error } = await sb.from('floors').update({ name: mval('mfe') }).eq('id', f.id); if (error) throw error; toast('Saved');
    } });
}
function mRooms(pid, fid, tid, after) {
  const fixed = !!pid;
  const floorOpts = (p, sel) => `<option value="">No floor</option>` + S.floors.filter(f => f.property_id === p).sort((a, b) => a.sort - b.sort || natSort(a, b)).map(f => `<option value="${f.id}" ${f.id === sel ? 'selected' : ''}>${esc(f.name)}</option>`).join('');
  modal({ title: 'Add rooms', after, save: 'Create rooms',
    body: `<div class="row">
      <div><label>Project *</label><select id="mrp" ${fixed ? 'disabled' : ''}>${(fixed ? [propById(pid)] : S.props.slice().sort(natSort)).map(p => `<option value="${p.id}" ${p.id === pid ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></div>
      <div><label>Floor</label><select id="mrf">${floorOpts(pid || (S.props[0] || {}).id, fid)}</select></div>
      <div><label>Room type</label><select id="mrt">${typeOpts(tid)}</select></div></div>
      <label>Room numbers / names (commas or new lines; 201-210 makes ten rooms)</label><textarea id="mrn" placeholder="101, 102, 201-210, Lobby"></textarea>`,
    init: () => { $('#mrp').onchange = () => { $('#mrf').innerHTML = floorOpts($('#mrp').value, ''); }; },
    onSave: async () => {
      const p = $('#mrp').value, names = expandNames($('#mrn').value);
      if (!p || !names.length) throw new Error('Choose a project and type room names');
      const row = n => ({ property_id: p, name: n, floor_id: $('#mrf').value || null, room_type_id: $('#mrt').value || null });
      for (let i = 0; i < names.length; i += CHUNK) {
        const { error } = await sb.from('rooms').upsert(names.slice(i, i + CHUNK).map(row), { onConflict: 'property_id,name' });
        if (error) throw error;
      }
      toast(names.length + ' room(s) saved');
    } });
}
function mRoomEdit(r, after) {
  const fl = S.floors.filter(f => f.property_id === r.property_id).sort((a, b) => a.sort - b.sort || natSort(a, b));
  modal({ title: 'Edit room ' + r.name, after,
    body: `<div class="row"><div><label>Room name *</label><input id="mre" value="${esc(r.name)}"></div>
      <div><label>Floor</label><select id="mrf2"><option value="">No floor</option>${fl.map(f => `<option value="${f.id}" ${f.id === r.floor_id ? 'selected' : ''}>${esc(f.name)}</option>`).join('')}</select></div>
      <div><label>Room type</label><select id="mrt2">${typeOpts(r.room_type_id)}</select></div></div>`,
    onSave: async () => {
      if (!mval('mre')) throw new Error('Room name is required');
      const { error } = await sb.from('rooms').update({ name: mval('mre'), floor_id: $('#mrf2').value || null, room_type_id: $('#mrt2').value || null }).eq('id', r.id);
      if (error) throw error; toast('Saved');
    } });
}

/* ---------- asset actions that can be done from the Structure view ---------- */
const placeLine = r => { const p = propById(r.property_id), f = r.floor_id ? floorById(r.floor_id) : null; return `${p ? p.name : ''} / ${f ? f.name : 'No floor'} / ${r.name}`; };
const statusSel = id => `<select id="${id}">${STATUSES.map(x => `<option value="${x}">${cap(x)}</option>`).join('')}</select>`;
const itemNames = () => [...new Set(S.allItems.filter(i => i.active).map(i => i.name))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
const itemOptsFor = cat => '<option value="">Choose item...</option>' + S.items.filter(i => i.category_id === cat).sort(natSort).map(i => `<option>${esc(i.name)}</option>`).join('');
const inBatches = async (list, n, fn) => {      // run fn for each id, n at a time; collect the errors
  const bad = [];
  for (let i = 0; i < list.length; i += n) await Promise.all(list.slice(i, i + n).map(id => fn(id).then(({ error }) => { if (error) bad.push(error.message || String(error)); })));
  if (bad.length) throw new Error(`${bad.length} of ${list.length} failed: ${bad[0]}`);
};
function mAddAsset(r, after) {
  modal({ title: 'Add asset to room ' + r.name, wide: true, save: 'Add asset', after,
    body: `<p class="mute" style="margin-top:0">${esc(placeLine(r))}</p><div class="row">
      <div><label>Category *</label><select id="maC"><option value="">Choose category...</option>${S.cats.map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select></div>
      <div><label>Item *</label><select id="maI"><option value="">Choose a category first</option></select></div>
      <div><label>Name</label><input id="maN"></div><div><label>Size</label><input id="maS"></div>
      <div><label>Status *</label>${statusSel('maT')}</div><div><label>Number of copies *</label><input id="maQ" type="number" min="1" max="10000" value="1"></div>
      <div><label>Cost per item</label><input id="maP" type="number" min="0" step="any"></div><div><label>Vendor</label><input id="maV"></div>
      <div><label>Purchase date</label><input id="maD" type="date"></div><div><label>Warranty until</label><input id="maW" type="date"></div></div>
      <p class="mute">Photo and notes can be added later on the asset's own page.</p>`,
    init: () => { $('#maC').onchange = () => { $('#maI').innerHTML = itemOptsFor($('#maC').value); }; },
    onSave: async () => {
      const cg = S.cats.find(c => c.id === $('#maC').value), it = $('#maI').value, n = Math.floor(Number($('#maQ').value));
      if (!cg || !it) throw new Error('Choose a category and an item');
      if (!(n >= 1 && n <= 10000)) throw new Error('Number of copies must be between 1 and 10,000');
      const row = { item_type: it, category: cg.name, name: mval('maN') || null, size: mval('maS') || null, description: null, property_id: r.property_id, room_id: r.id, in_store: false, status: $('#maT').value,
        purchase_date: $('#maD').value || null, purchase_cost: mval('maP') === '' ? null : Number(mval('maP')), vendor: mval('maV') || null, warranty_until: $('#maW').value || null, notes: null, photo_url: null, updated_at: new Date().toISOString() };
      let made = 0;
      try {
        for (let i = 0; i < n; i += CHUNK) { const k = Math.min(CHUNK, n - i); const { error } = await sb.from('assets').insert(Array.from({ length: k }, () => row)); if (error) throw error; made += k; }
      } catch (e) { throw new Error(made ? `Stopped after ${made} of ${n} were created: ${e.message || e}. Check the room before trying again.` : (e.message || e)); }
      S.types = null; toast(n + ' asset(s) added to ' + r.name);
    } });
}
const unassignedCount = async item => {
  let q = sb.from('assets').select('id', { count: 'exact', head: true }).eq('active', true).is('property_id', null);
  if (item) q = q.eq('item_type', item);
  const { count, error } = await q; if (error) throw error; return count || 0;
};
function mAssignExisting(r, after) {
  modal({ title: 'Assign existing assets to room ' + r.name, save: 'Assign', after,
    body: `<p class="mute" style="margin-top:0">${esc(placeLine(r))}. Only assets that are already purchased but not yet assigned are used.</p><div class="row">
      <div><label>Item *</label><select id="meI"><option value="">Choose item...</option>${itemNames().map(n => `<option>${esc(n)}</option>`).join('')}</select></div>
      <div><label>Quantity *</label><input id="meQ" type="number" min="1" value="1"></div><div><label>Status *</label>${statusSel('meT')}</div></div><p class="mute" id="meC"></p>`,
    init: () => { $('#meI').onchange = async () => { const i = $('#meI').value; $('#meC').textContent = i ? 'Checking...' : ''; if (!i) return; try { const n = await unassignedCount(i); if ($('#meC') && $('#meI').value === i) $('#meC').textContent = n + ' unassigned ' + i + ' available.'; } catch (e) { /* the count is only a hint */ } }; },
    onSave: async () => {
      const item = $('#meI').value, qty = Math.floor(Number($('#meQ').value));
      if (!item || !(qty >= 1)) throw new Error('Choose an item and a quantity of 1 or more');
      const have = await unassignedCount(item);
      if (have < qty) throw new Error(`Only ${have} unassigned ${item} available, but ${qty} were asked for.`);
      let left = qty, done = 0;
      try {
        while (left > 0) {
          const n = Math.min(left, BULK_CHUNK);
          const { data, error } = await sb.rpc('assign_bulk', { p_ids: null, p_item_type: item, p_search: null, p_qty: n, p_property: r.property_id, p_room: r.id, p_to_store: false, p_status: $('#meT').value, p_note: null });
          if (error) throw error;
          const got = (data || []).length; done += got; left -= got; if (got < n) break;
        }
      } catch (e) { throw new Error(done ? `Stopped after ${done} were assigned: ${e.message || e}` : (e.message || e)); }
      S.types = null; toast(done + ' ' + item + ' assigned to ' + r.name);
    } });
}
function mSpread(pid, fid, after) {
  const known = new Set(S.floors.filter(f => f.property_id === pid).map(f => f.id));
  const rooms = S.rooms.filter(r => r.property_id === pid && (fid === 'nf' ? (!r.floor_id || !known.has(r.floor_id)) : r.floor_id === fid)).sort(natSort);
  const f = fid === 'nf' ? null : floorById(fid);
  const tids = [...new Set(rooms.map(r => r.room_type_id || ''))];
  modal({ title: 'Spread assets across rooms', save: 'Assign', wide: true, after,
    body: `<p class="mute" style="margin-top:0">${esc((propById(pid) || {}).name || '')} / ${esc(f ? f.name : 'No floor')}. Gives the same number of an item to each ticked room, taken from assets that are purchased but not yet assigned.</p>
      <div class="row"><div><label>Item *</label><select id="msI"><option value="">Choose item...</option>${itemNames().map(n => `<option>${esc(n)}</option>`).join('')}</select></div>
      <div><label>Items per room *</label><input id="msQ" type="number" min="1" value="1"></div><div><label>Status *</label>${statusSel('msT')}</div>
      <div><label>Only room type</label><select id="msY"><option value="">All room types</option>${tids.map(t => `<option value="${t || '__un'}">${esc(tName(t))}</option>`).join('')}</select></div></div>
      <p class="mute" id="msC"></p>
      <div id="msR" class="tiles">${rooms.map(r => `<label class="tile" data-t="${r.room_type_id || '__un'}" style="border-left-color:${typeColor(r.room_type_id)}"><input type="checkbox" class="msr" value="${r.id}" checked style="width:auto;margin:0 6px 0 0">${esc(r.name)}</label>`).join('') || '<span class="mute">No rooms on this floor.</span>'}</div>`,
    init: () => {
      const pick = () => [...document.querySelectorAll('#msR .msr')].filter(c => c.closest('.tile').style.display !== 'none' && c.checked).map(c => c.value);
      const hint = async () => { const i = $('#msI').value; if (!i) { $('#msC').textContent = ''; return; } try { const n = await unassignedCount(i); if ($('#msC')) $('#msC').textContent = `${n} unassigned ${i} available. Needed: ${(Math.floor(Number($('#msQ').value)) || 0) * pick().length}.`; } catch (e) { /* hint only */ } };
      $('#msI').onchange = hint; $('#msQ').oninput = hint; $('#msR').onchange = hint;
      $('#msY').onchange = () => { const t = $('#msY').value; document.querySelectorAll('#msR .tile').forEach(l => { const show = !t || l.dataset.t === t; l.style.display = show ? '' : 'none'; l.querySelector('input').checked = show; }); hint(); };
    },
    onSave: async () => {
      const item = $('#msI').value, per = Math.floor(Number($('#msQ').value));
      const ids = [...document.querySelectorAll('#msR .msr')].filter(c => c.closest('.tile').style.display !== 'none' && c.checked).map(c => c.value);
      if (!item) throw new Error('Choose an item');
      if (!(per >= 1)) throw new Error('Items per room must be 1 or more');
      if (!ids.length) throw new Error('Tick at least one room');
      const have = await unassignedCount(item), need = per * ids.length;
      if (have < need) throw new Error(`Only ${have} unassigned ${item} are available, but ${need} are needed (${per} x ${ids.length} rooms).`);
      const { data, error } = await sb.rpc('assign_spread', { p_item_type: item, p_search: null, p_per_room: per, p_property: pid, p_rooms: ids, p_include_store: false, p_status: $('#msT').value, p_note: null });
      if (error) throw error;
      S.types = null; toast((data || []).length + ' ' + item + ' assigned across ' + ids.length + ' room(s)');
    } });
}
function mMove(ids, fromRoom, after) {
  modal({ title: `Move ${ids.length} asset(s)`, save: 'Send for approval', wide: true, after,
    body: `<div class="row"><div><label>Project *</label><select id="mvp">${S.props.slice().sort(natSort).map(p => `<option value="${p.id}" ${p.id === fromRoom.property_id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></div>
      <div><label>Floor</label><select id="mvf"></select></div><div><label>Room type</label><select id="mvt"></select></div><div><label>Room / store *</label><select id="mvr"></select></div></div>
      <label>Note (optional)</label><input id="mvn">`,
    init: () => { wirePlace({ p: 'mvp', f: 'mvf', t: 'mvt', r: 'mvr', head: pid => { const p = propById(pid); return `<option value="">Choose room...</option><option value="STORE">Store${p && p.store_location ? ' - ' + esc(p.store_location) : ''}</option>`; } }); },
    onSave: async () => {
      const dest = $('#mvr').value, pid = $('#mvp').value; if (!dest) throw new Error('Choose a room or the store');
      await requestAssetTransfer(ids, pid, dest, dest === 'STORE', mval('mvn') || 'Moved from Structure view');
    } });
}
function mStatus(ids, after) {
  modal({ title: `Change status of ${ids.length} asset(s)`, save: 'Change status', after,
    body: `<label>New status *</label>${statusSel('mst')}<label>Note (optional)</label><input id="msn">`,
    onSave: async () => { await inBatches(ids, 10, id => sb.rpc('change_asset_status', { p_asset: id, p_status: $('#mst').value, p_note: mval('msn') || null, p_lat: null, p_lng: null })); toast('Status changed'); } });
}
async function deactivateAssets(ids, after) {
  if (!(await confirmBox(`Deactivate ${ids.length} asset(s)? They are hidden everywhere until you reactivate them in the Assets list.`, 'Deactivate'))) return;
  for (let i = 0; i < ids.length; i += BULK_CHUNK) {
    const part = ids.slice(i, i + BULK_CHUNK);
    const { error } = await sb.rpc('set_assets_active', { p_ids: part, p_property: null, p_unassigned: false, p_item_type: null, p_status: null, p_search: null, p_tag: null, p_audit: null, p_before: null, p_limit: part.length, p_active: false });
    if (error) throw error;
  }
  S.types = null; toast(ids.length + ' asset(s) deactivated');
  if (after) await after();
}

/* ---------- counts and colours for the structure views ---------- */
async function auditRows(before) {      // every page of audit_report (the server returns at most 1000 rows per request)
  let out = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.rpc('audit_report', { p_before: before || null }).order('property_id').order('room_id', { nullsFirst: true }).order('room_name').range(from, from + 999);
    if (error) throw error;
    out = out.concat(data || []);
    if (!data || data.length < 1000) return out;
  }
}
async function structCounts() {
  const prop = {}, room = {}, store = {};
  (await auditRows(null)).forEach(r => {
    const c = { total: Number(r.total), audited: Number(r.audited) };
    const P = prop[r.property_id] = prop[r.property_id] || { total: 0, audited: 0 }; P.total += c.total; P.audited += c.audited;
    if (r.room_id) room[r.room_id] = c; else if (r.in_store) store[r.property_id] = c;
  });
  return { prop, room, store };
}
const tName = id => id ? ((rtypeById(id) || {}).name || 'Unspecified') : 'Unspecified';
const typeColor = id => { if (!id) return '#94a3b8'; const i = S.allRtypes.findIndex(t => t.id === id); return PALETTE[(i < 0 ? 0 : i) % PALETTE.length]; };
const auditCol = c => (!c || !c.total) ? '#cbd5e1' : c.audited >= c.total ? C_OK : c.audited === 0 ? C_BAD : C_WARN;
const sumC = list => list.reduce((n, c) => ({ total: n.total + (c ? c.total : 0), audited: n.audited + (c ? c.audited : 0) }), { total: 0, audited: 0 });
const mkTS = () => ({ sel: null, open: {}, q: '', inactive: false, color: 'audit', counts: null, pick: new Set() });
const TS = { settings: mkTS(), summary: mkTS() };

/* ---------- Structure: Visual (tree on the left, details on the right) ---------- */
async function renderStructure(root, o) {
  const ro = !!o.ro, st = o.state, full = can('procurement');
  root.innerHTML = '<p class="mute">Loading...</p>';
  if (!st.counts) st.counts = await structCounts();
  const C = st.counts;
  const reload = async () => { await loadMaster(); S.types = null; st.counts = null; await renderStructure(root, o); };
  const roomC = r => C.room[r.id] || { total: 0, audited: 0 };
  const parse = k => k ? k.split(':') : [];

  const draw = () => {
    const props = (st.inactive ? S.allProps : S.props).slice().sort(natSort);
    const rooms = st.inactive ? S.allRooms : S.rooms, floors = st.inactive ? S.allFloors : S.floors;
    const rByP = {}, fByP = {};
    rooms.forEach(r => (rByP[r.property_id] = rByP[r.property_id] || []).push(r));
    floors.forEach(f => (fByP[f.property_id] = fByP[f.property_id] || []).push(f));
    const q = st.q.trim().toLowerCase(), rmatch = r => !q || r.name.toLowerCase().includes(q);
    const row = (lvl, key, label, x) => `<div class="tn l${lvl} ${st.sel === key ? 'sel' : ''} ${x.off ? 'off' : ''}" data-k="${esc(key)}" ${x.drag ? `draggable="true" data-drag="${x.drag}"` : ''} ${x.drop ? `data-drop="${x.drop}"` : ''}><span class="tc">${x.kids ? (x.open ? '&#9662;' : '&#9656;') : ''}</span><span class="dot" style="background:${x.col || '#cbd5e1'}"></span><span class="tl" title="${esc(label)}">${esc(label)}</span><span class="tb" title="assets">${x.n}</span></div>`;
    const typeOrder = id => { const i = S.allRtypes.findIndex(t => t.id === id); return id ? (i < 0 ? 999 : i) : 1000; };

    let tree = '';
    const cn = (S.company && S.company.name) || 'Company', allTot = sumC(Object.values(C.prop));
    if (!q) tree += row(0, 'c:0', cn, { n: allTot.total, col: auditCol(allTot), open: true, kids: true });
    props.forEach(p => {
      const pr = rByP[p.id] || [], mrooms = pr.filter(rmatch);
      if (q && !p.name.toLowerCase().includes(q) && !mrooms.length) return;
      const pk = 'p:' + p.id, pOpen = q ? mrooms.length > 0 : !!st.open[pk];
      const pc = C.prop[p.id] || { total: 0, audited: 0 };
      tree += row(1, pk, p.name, { n: pc.total, col: auditCol(pc), open: pOpen, kids: true, off: !p.active });
      if (!pOpen) return;
      const fl = (fByP[p.id] || []).slice().sort((a, b) => a.sort - b.sort || natSort(a, b));
      const known = new Set(fl.map(f => f.id));
      const groups = fl.map(f => ({ f, key: f.id, rs: mrooms.filter(r => r.floor_id === f.id) }));
      const loose = mrooms.filter(r => !r.floor_id || !known.has(r.floor_id));
      if (loose.length || (!q && !fl.length && pr.some(r => !r.floor_id))) groups.push({ f: null, key: 'nf', rs: loose });
      groups.forEach(g => {
        const fk = `f:${p.id}:${g.key}`, fOpen = q ? g.rs.length > 0 : !!st.open[fk];
        if (q && !g.rs.length) return;
        const fc = sumC(g.rs.map(roomC));
        tree += row(2, fk, g.f ? g.f.name : 'No floor', { n: fc.total, col: auditCol(fc), open: fOpen, kids: true, off: g.f && !g.f.active, drop: ro ? '' : `${p.id}:${g.key}` });
        if (!fOpen) return;
        const tids = [...new Set(g.rs.map(r => r.room_type_id || ''))].sort((a, b) => typeOrder(a) - typeOrder(b));
        tids.forEach(tid => {
          const rs = g.rs.filter(r => (r.room_type_id || '') === tid).sort(natSort);
          const tk = `t:${p.id}:${g.key}:${tid || 'un'}`, tOpen = q ? true : !!st.open[tk], tc = sumC(rs.map(roomC));
          tree += row(3, tk, tName(tid), { n: tc.total, col: typeColor(tid), open: tOpen, kids: true });
          if (tOpen) rs.forEach(r => { tree += row(4, 'r:' + r.id, r.name, { n: roomC(r).total, col: auditCol(roomC(r)), off: !r.active, drag: ro ? '' : r.id }); });
        });
        if (!ro && (!g.f || g.f.active) && p.active) tree += `<div class="tadd l3"><button class="lnk" data-act="addrooms:${p.id}:${g.key}">+ Add rooms</button></div>`;
      });
      if (!ro && p.active) tree += `<div class="tadd l2"><input data-addfloor="${p.id}" placeholder="+ Add floor: type name, press Enter"></div>`;
    });
    if (!tree) tree = '<p class="mute" style="padding:8px">Nothing found.</p>';
    $('#sttree', root).innerHTML = tree;
    $('#stdet', root).innerHTML = detail();
    if ($('#stco', root)) settingsCompany($('#stco', root), full, reload);
    afterDetail();
  };

  const crumb = (parts) => `<div class="crumbs">${parts.map(([t, k]) => k ? `<a data-k="${esc(k)}">${esc(t)}</a>` : esc(t)).join(' &rsaquo; ')}</div>`;
  const kv = items => `<div class="kv">${items.map(([a, b]) => `<div><span>${esc(a)}</span><b>${b}</b></div>`).join('')}</div>`;
  const pctTxt = c => c.total ? Math.round(100 * c.audited / c.total) + '% audited' : 'no assets';
  const tile = (key, name, sub, c, x) => `<button class="tile ${x && x.off ? 'off' : ''} ${x && x.big ? 'big' : ''}" data-k="${esc(key)}" ${x && x.drag ? `draggable="true" data-drag="${x.drag}"` : ''} style="border-left-color:${x && x.col || auditCol(c)}"><b>${esc(name)}</b><small>${sub}</small>${x && x.bar ? `<div class="mini"><i style="width:${c.total ? Math.round(100 * c.audited / c.total) : 0}%"></i></div>` : ''}</button>`;

  const detail = () => {
    const [kind, a, b, c3] = parse(st.sel);
    if (kind === 'c') return '<div id="stco"></div>';
    if (!kind || (kind === 'p' && !propById(a)) || (kind === 'r' && !roomById(a))) {
      const tot = sumC(Object.values(C.prop));
      return `<div class="card"><h3>Overview</h3>${donut([['Audited', tot.audited, C_OK], ['Not audited', tot.total - tot.audited, C_BAD]], tot.total ? Math.round(100 * tot.audited / tot.total) + '%' : '-', 'audited')}
        <p class="mute">Pick a project in the tree to see its floors. Then open a floor to see its rooms grouped by room type, and a room to see its assets. The number next to each name is its asset count; the dot shows audit progress (green all audited, amber partly, red none).${ro ? '' : ' Use the + rows in the tree, or the buttons here, to add floors and rooms. Drag a room onto another floor to move it.'}</p></div>`;
    }
    if (kind === 'p') {
      const p = propById(a), pc = C.prop[a] || { total: 0, audited: 0 };
      const fl = (st.inactive ? S.allFloors : S.floors).filter(f => f.property_id === a).sort((x, y) => x.sort - y.sort || natSort(x, y));
      const rs = (st.inactive ? S.allRooms : S.rooms).filter(r => r.property_id === a);
      const known = new Set(fl.map(f => f.id)), loose = rs.filter(r => !r.floor_id || !known.has(r.floor_id));
      const fc = f => sumC(rs.filter(r => r.floor_id === f.id).map(roomC));
      const sc = C.store[a] || { total: 0, audited: 0 };
      return `<div class="card">${crumb([[p.name]])}${pageHead(esc(p.name) + (p.active ? '' : ' <span class="badge damaged">Deactivated</span>'),
        ro ? '' : `${full ? `<button class="btn sec sm" data-act="editprop:${a}">Edit project</button>` : ''}${full ? `<button class="btn sec sm" data-act="${p.active ? 'off' : 'on'}:po_projects:${a}">${p.active ? 'Deactivate' : 'Reactivate'}</button>` : ''}${canEdit() ? `<button class="btn sec sm" data-act="printprop:${a}">Print QR</button>` : ''}<button class="btn sec sm" data-act="auditprop:${a}">To audit</button>${p.active ? `<button class="btn" data-act="addfloors:${a}">+ Add floors</button>` : ''}`)}
        ${kv([['Assets', pc.total], ['Audited', pctTxt(pc)], ['Floors', fl.length], ['Rooms', rs.length], ['Store location', esc(p.store_location || '-')], ['Map pin / radius', (p.latitude != null ? 'Pin saved' : 'No pin') + ' &middot; ' + (p.audit_radius_m || 500) + ' m']])}
        <h3>Floors</h3><div class="tiles">${fl.map(f => tile(`f:${a}:${f.id}`, f.name, `${rs.filter(r => r.floor_id === f.id).length} rooms &middot; ${fc(f).total} assets`, fc(f), { big: 1, bar: 1, off: !f.active })).join('')}
        ${loose.length ? tile(`f:${a}:nf`, 'No floor', `${loose.length} rooms &middot; ${sumC(loose.map(roomC)).total} assets`, sumC(loose.map(roomC)), { big: 1, bar: 1 }) : ''}
        ${sc.total ? `<div class="tile big" style="border-left-color:#94a3b8;cursor:default"><b>Store</b><small>${sc.total} assets</small></div>` : ''}${fl.length || loose.length ? '' : '<span class="mute">No floors yet.</span>'}</div></div>`;
    }
    if (kind === 'f' || kind === 't') {
      const p = propById(a), f = b === 'nf' ? null : floorById(b);
      const known = new Set((st.inactive ? S.allFloors : S.floors).filter(x => x.property_id === a).map(x => x.id));
      const rs = (st.inactive ? S.allRooms : S.rooms).filter(r => r.property_id === a && (f ? r.floor_id === f.id : (!r.floor_id || !known.has(r.floor_id))));
      const fcnt = sumC(rs.map(roomC));
      const tids = [...new Set(rs.map(r => r.room_type_id || ''))].sort((x, y) => (x ? S.allRtypes.findIndex(t => t.id === x) : 1e3) - (y ? S.allRtypes.findIndex(t => t.id === y) : 1e3));
      const legend = st.color === 'audit'
        ? [[C_OK, 'All audited'], [C_WARN, 'Partly audited'], [C_BAD, 'Not audited'], ['#cbd5e1', 'No assets']]
        : tids.map(t => [typeColor(t), tName(t)]);
      const active = p && p.active && (!f || f.active);
      return `<div class="card">${crumb([[p.name, 'p:' + a], [f ? f.name : 'No floor']])}${pageHead(esc(f ? f.name : 'No floor') + (f && !f.active ? ' <span class="badge damaged">Deactivated</span>' : ''),
        ro ? '' : `${f ? `<button class="btn sec sm" data-act="editfloor:${f.id}">Rename</button><button class="btn sec sm" data-act="${f.active ? 'off' : 'on'}:floors:${f.id}">${f.active ? 'Deactivate' : 'Reactivate'}</button>` : ''}${canEdit() ? `<button class="btn sec sm" data-act="printfloor:${a}:${b}">Print QR</button>` : ''}${active && rs.length ? `<button class="btn sec sm" data-act="spread:${a}:${b}">Spread assets</button>` : ''}${active ? `<button class="btn" data-act="addrooms:${a}:${b}">+ Add rooms</button>` : ''}`)}
        ${kv([['Rooms', rs.length], ['Assets', fcnt.total], ['Audited', pctTxt(fcnt)]])}
        <div class="ph" style="margin:12px 0 0"><h3 style="margin:0">Rooms by type</h3><div class="pa"><span class="mute" style="font-size:13px">Colour by</span><div class="seg"><button data-color="audit" class="${st.color === 'audit' ? 'on' : ''}">Audit status</button><button data-color="type" class="${st.color === 'type' ? 'on' : ''}">Room type</button></div></div></div>
        <div class="legend">${legend.map(l => `<span><i style="background:${l[0]}"></i>${esc(l[1])}</span>`).join('')}</div>
        ${tids.map(t => { const g = rs.filter(r => (r.room_type_id || '') === t).sort(natSort); return `<h3>${esc(tName(t))} <span class="mute">(${g.length})</span>${!ro && canEdit() ? ` <button class="lnk" data-act="printtype:${a}:${b}:${t || 'un'}">Print QR</button>` : ''}</h3><div class="tiles">${g.map(r => tile('r:' + r.id, r.name, roomC(r).total + ' assets', roomC(r), { col: st.color === 'type' ? typeColor(t) : auditCol(roomC(r)), off: !r.active, drag: ro ? '' : r.id })).join('')}</div>`; }).join('') || '<p class="mute">No rooms on this floor yet.</p>'}</div>`;
    }
    const r = roomById(a), p = propById(r.property_id), f = r.floor_id ? floorById(r.floor_id) : null, rc = roomC(r);
    return `<div class="card">${crumb([[p.name, 'p:' + p.id], [f ? f.name : 'No floor', `f:${p.id}:${f ? f.id : 'nf'}`], [tName(r.room_type_id)], [r.name]])}${pageHead(esc(r.name) + (r.active ? '' : ' <span class="badge damaged">Deactivated</span>'),
      `${ro ? '' : `<button class="btn sec sm" data-act="editroom:${r.id}">Edit room</button><button class="btn sec sm" data-act="${r.active ? 'off' : 'on'}:rooms:${r.id}">${r.active ? 'Deactivate' : 'Reactivate'}</button>`}${!ro && canEdit() ? `<button class="btn sec sm" data-act="printroom:${r.id}">Print QR</button>` : ''}<button class="btn ${!ro && r.active ? 'sec sm' : ''}" data-act="openlist:${r.id}">Open in Assets list</button>${!ro && r.active ? `<button class="btn sec sm" data-act="assignex:${r.id}">Assign existing</button><button class="btn" data-act="addasset:${r.id}">+ Add asset</button>` : ''}`)}
      ${kv([['Room type', esc(tName(r.room_type_id))], ['Floor', esc(f ? f.name : 'No floor')], ['Assets', rc.total], ['Audited', pctTxt(rc)]])}
      <h3>Assets in this room</h3><div id="rbar" class="legend"></div><div id="ra" class="tw"><p class="mute">Loading...</p></div></div>`;
  };

  const afterDetail = async () => {
    const [kind, rid] = parse(st.sel);
    if (kind !== 'r' || !roomById(rid)) return;
    const box = $('#ra', root); if (!box) return;
    const { data, count, error } = await sb.from('active_assets').select('id,tag_no,item_type,name,status,last_audited_at', { count: 'exact' }).eq('room_id', rid).eq('in_store', false).order('tag_no').limit(100);
    if (st.sel !== 'r:' + rid || !$('#ra', root)) return;
    if (error) { $('#ra', root).innerHTML = `<p class="err">${esc(error.message)}</p>`; return; }
    $('#ra', root).innerHTML = data.length
      ? `<p class="mute">${count > data.length ? `Showing ${data.length} of ${count}. Use Open in Assets list for all.` : `${count} asset(s).`}</p><table><thead><tr>${ro ? '' : '<th style="width:28px"><input type="checkbox" id="pickall" style="width:auto;margin:0" title="Tick all shown"></th>'}<th>Tag</th><th>Item</th><th>Status</th><th>Audited</th></tr></thead><tbody>${data.map(a => `<tr class="clk" data-id="${a.id}">${ro ? '' : `<td><input type="checkbox" class="pick" data-id="${a.id}" style="width:auto;margin:0" ${st.pick.has(a.id) ? 'checked' : ''}></td>`}<td>${tagOf(a)}</td><td>${esc(a.item_type)}${a.name ? '<br><span class="mute">' + esc(a.name) + '</span>' : ''}</td><td>${badge(a.status)}</td><td>${a.last_audited_at ? esc(new Date(a.last_audited_at).toLocaleDateString()) : '<span class="mute">never</span>'}</td></tr>`).join('')}</tbody></table>`
      : '<p class="mute">No assets in this room yet.</p>';
    bar();
  };
  const bar = () => {
    const b = $('#rbar', root); if (!b) return;
    const n = st.pick.size;
    b.innerHTML = ro || !n ? '' : `<b>${n} ticked</b>${can('procurement') ? '<button class="btn sec sm" data-act="tmove">Move</button>' : ''}<button class="btn sec sm" data-act="tstatus">Change status</button>${canEdit() ? '<button class="btn sec sm" data-act="tprint">Print QR</button>' : ''}${can('procurement') ? '<button class="btn sec sm" data-act="tdeact">Deactivate</button>' : ''}<button class="lnk" data-act="tclear">Clear</button>`;
    const all = $('#pickall', root); if (all) { const boxes = [...root.querySelectorAll('input.pick')]; all.checked = boxes.length > 0 && boxes.every(c => c.checked); }
  };

  const reveal = key => {      // open every level above a node so it is visible in the tree
    const [kind, a, b] = parse(key);
    if (kind === 'r') { const r = roomById(a); if (!r) return; const fk = r.floor_id && floorById(r.floor_id) ? r.floor_id : 'nf'; st.open['p:' + r.property_id] = st.open[`f:${r.property_id}:${fk}`] = st.open[`t:${r.property_id}:${fk}:${r.room_type_id || 'un'}`] = true; }
    else if (kind === 'f') st.open['p:' + a] = st.open[key] = true;
    else if (kind === 'p') st.open[key] = true;
  };
  const choose = key => {
    if (key === 'c:0') { st.sel = key; draw(); return; }
    if (st.sel === key && key[0] !== 'r' && !st.q) st.open[key] = !st.open[key]; else { if (st.sel !== key) st.pick.clear(); st.sel = key; reveal(key); }
    draw();
    if (window.innerWidth <= 760) $('#stdet', root).scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  root.innerHTML = `<div class="st"><div class="stl"><div class="top"><input id="stq" placeholder="Search project or room" value="${esc(st.q)}"><label><input type="checkbox" id="sti" ${st.inactive ? 'checked' : ''}> deactivated</label></div><div id="sttree"></div></div><div class="std" id="stdet"></div></div>`;
  $('#stq', root).oninput = e => { st.q = e.target.value; const pos = e.target.selectionStart; draw(); const i = $('#stq', root); i.focus(); i.setSelectionRange(pos, pos); };
  $('#sti', root).onchange = e => { st.inactive = e.target.checked; draw(); };

  const doAct = async act => {
    const [what, x, y, z] = act.split(':');
    if (what === 'addfloors') mFloors(x, reload);
    else if (what === 'addrooms') mRooms(x, y === 'nf' ? '' : y, '', reload);
    else if (what === 'editprop') mProp(propById(x), reload);
    else if (what === 'editfloor') mFloorEdit(floorById(x), reload);
    else if (what === 'editroom') mRoomEdit(roomById(x), reload);
    else if (what === 'off' || what === 'on') {
      const rec = x === 'po_projects' ? propById(y) : x === 'floors' ? floorById(y) : roomById(y);
      await setActive(x, y, what === 'on', reload, `the ${x === 'po_projects' ? 'project' : x === 'floors' ? 'floor' : 'room'} "${rec ? rec.name : ''}"`);
    }
    else if (what === 'addasset') mAddAsset(roomById(x), reload);
    else if (what === 'assignex') mAssignExisting(roomById(x), reload);
    else if (what === 'spread') mSpread(x, y, reload);
    else if (what === 'printroom') { const r = roomById(x); S.printPre = { place: { p: r.property_id, f: r.floor_id && floorById(r.floor_id) ? r.floor_id : '__nf', t: r.room_type_id || '__un', r: r.id } }; go('#/print'); }
    else if (what === 'printfloor') { S.printPre = { place: { p: x, f: y === 'nf' ? '__nf' : y } }; go('#/print'); }
    else if (what === 'printtype') { S.printPre = { place: { p: x, f: y === 'nf' ? '__nf' : y, t: z === 'un' ? '__un' : z } }; go('#/print'); }
    else if (what === 'printprop') { S.printPre = { place: { p: x } }; go('#/print'); }
    else if (what === 'auditprop') { AUD.prop = x; go('#/audit'); }
    else if (what === 'tclear') { st.pick.clear(); root.querySelectorAll('input.pick').forEach(c => { c.checked = false; }); bar(); }
    else if (what === 'tmove') mMove([...st.pick], roomById(parse(st.sel)[1]), async () => { st.pick.clear(); await reload(); });
    else if (what === 'tstatus') mStatus([...st.pick], async () => { st.pick.clear(); await reload(); });
    else if (what === 'tprint') { S.printPre = { ids: [...st.pick] }; go('#/print'); }
    else if (what === 'tdeact') await deactivateAssets([...st.pick], async () => { st.pick.clear(); await reload(); });
    else if (what === 'openlist') { const r = roomById(x); resetList({ fp: r.property_id, fr: r.id, frn: r.name }); go('#/assets'); }
  };
  root.onclick = e => {
    const pk = e.target.closest('input.pick,#pickall');
    if (pk) {
      if (pk.id === 'pickall') root.querySelectorAll('input.pick').forEach(c => { c.checked = pk.checked; if (pk.checked) st.pick.add(c.dataset.id); else st.pick.delete(c.dataset.id); });
      else if (pk.checked) st.pick.add(pk.dataset.id); else st.pick.delete(pk.dataset.id);
      return bar();
    }
    const act = e.target.closest('[data-act]'); if (act) { e.preventDefault(); return void doAct(act.dataset.act).catch(fail); }
    const col = e.target.closest('[data-color]'); if (col) { st.color = col.dataset.color; return draw(); }
    const tr = e.target.closest('tr[data-id]'); if (tr) return go('#/asset/' + tr.dataset.id);
    if (e.target.closest('input,.lnk')) return;
    const k = e.target.closest('[data-k]'); if (k) choose(k.dataset.k);
  };
  root.onkeydown = async e => {
    const inp = e.target.closest('[data-addfloor]');
    if (!inp || e.key !== 'Enter') return;
    e.preventDefault();
    try { await addFloors(inp.dataset.addfloor, inp.value); st.open['p:' + inp.dataset.addfloor] = true; await reload(); } catch (er) { fail(er); }
  };
  if (!ro) {       // drag a room onto another floor of the same project
    root.ondragstart = e => { const d = e.target.closest('[data-drag]'); if (d) { e.dataTransfer.setData('text/plain', d.dataset.drag); e.dataTransfer.effectAllowed = 'move'; } };
    root.ondragover = e => { const d = e.target.closest('[data-drop]'); root.querySelectorAll('.tn.drop').forEach(x => x.classList.remove('drop')); if (d) { e.preventDefault(); d.classList.add('drop'); } };
    root.ondrop = async e => {
      const d = e.target.closest('[data-drop]'); if (!d) return; e.preventDefault(); d.classList.remove('drop');
      const r = roomById(e.dataTransfer.getData('text/plain')); if (!r) return;
      const [pid, fid] = d.dataset.drop.split(':');
      if (r.property_id !== pid) return fail(new Error('A room can only move to a floor of its own project.'));
      const newF = fid === 'nf' ? null : fid;
      if ((r.floor_id || null) === newF) return;
      const { error } = await sb.from('rooms').update({ floor_id: newF }).eq('id', r.id);
      if (error) return fail(error);
      toast(`${r.name} moved to ${newF ? floorById(newF).name : 'No floor'}`); st.sel = 'r:' + r.id; await reload();
    };
  }
  if (st.sel) reveal(st.sel);
  draw();
}

/* ---------- Structure: List (tables and pop-up forms) ---------- */
async function structList(box, reload, o) {
  o = o || {};
  const full = can('procurement');
  if (!['floors', 'rooms'].includes(SET.ltab)) SET.ltab = 'floors';
  if (!SET.lprop || !propById(SET.lprop)) SET.lprop = (S.props[0] || {}).id || '';
  const C = await structCounts();
  const sorted = S.allProps.slice().sort(natSort), pid = SET.lprop;
  const propSel = `<div class="ph" style="margin:0 0 8px"><div class="pa" style="margin-left:0"><span class="mute">Project</span><select id="lpsel">${sorted.map(p => `<option value="${p.id}" ${p.id === pid ? 'selected' : ''}>${esc(p.name)}${p.active ? '' : ' (deactivated)'}</option>`).join('')}</select></div></div>`;
  const tog = (table, o) => `<button class="btn sec sm" data-tg="${table}:${o.id}:${o.active ? 0 : 1}">${o.active ? 'Deactivate' : 'Reactivate'}</button>`;
  const off = o => o.active ? '' : ' <span class="badge damaged">Deactivated</span>';
  let html = o.fixed ? '' : `<div class="tabs2">${[['floors', 'Floors'], ['rooms', 'Rooms']].map(t => `<button class="chip ${SET.ltab === t[0] ? 'on' : ''}" data-lt="${t[0]}">${t[1]}</button>`).join('')}</div>`;
  if (SET.ltab === 'floors') {
    const fl = S.allFloors.filter(f => f.property_id === pid).sort((a, b) => a.sort - b.sort || natSort(a, b));
    html += propSel + `<div class="tw"><table><thead><tr><th>Floor</th><th class="num">Active rooms</th><th class="num">Assets</th><th></th></tr></thead><tbody>${fl.map(f => { const rs = S.rooms.filter(r => r.floor_id === f.id); return `<tr class="${f.active ? '' : 'off'}"><td>${esc(f.name)}${off(f)}</td><td class="num">${rs.length}</td><td class="num">${sumC(rs.map(r => C.room[r.id])).total}</td><td class="num"><button class="btn sec sm" data-ef="${f.id}">Rename</button> ${tog('floors', f)}</td></tr>`; }).join('') || '<tr><td colspan="4" class="mute">No floors yet.</td></tr>'}</tbody></table></div>`;
  } else {
    const rs = S.allRooms.filter(r => r.property_id === pid).sort(natSort);
    html += propSel + `<div class="tw"><table><thead><tr><th>Room</th><th>Floor</th><th>Room type</th><th class="num">Assets</th><th></th></tr></thead><tbody>${rs.map(r => `<tr class="${r.active ? '' : 'off'}"><td>${esc(r.name)}${off(r)}</td><td>${r.floor_id ? esc((floorById(r.floor_id) || {}).name || '-') : '<span class="mute">no floor</span>'}</td><td>${esc(tName(r.room_type_id))}</td><td class="num">${(C.room[r.id] || { total: 0 }).total}</td><td class="num"><button class="btn sec sm" data-er="${r.id}">Edit</button> ${tog('rooms', r)}</td></tr>`).join('') || '<tr><td colspan="5" class="mute">No rooms yet.</td></tr>'}</tbody></table></div>`;
  }
  box.innerHTML = html;
  box.querySelectorAll('[data-lt]').forEach(b => b.onclick = () => { SET.ltab = b.dataset.lt; reload(); });
  if ($('#lpsel')) $('#lpsel').onchange = e => { SET.lprop = e.target.value; reload(); };
  box.querySelectorAll('[data-ep]').forEach(b => b.onclick = () => mProp(propById(b.dataset.ep), reload));
  box.querySelectorAll('[data-ef]').forEach(b => b.onclick = () => mFloorEdit(floorById(b.dataset.ef), reload));
  box.querySelectorAll('[data-er]').forEach(b => b.onclick = () => mRoomEdit(roomById(b.dataset.er), reload));
  box.querySelectorAll('[data-tg]').forEach(b => b.onclick = () => { const [t, id, on] = b.dataset.tg.split(':'); setActive(t, id, on === '1', reload, 'this').catch(fail); });
}

/* ---------- Settings ---------- */
function resetList(o) { Object.assign(L, { page: 0, q: '', fp: '', ft: '', fs: '', fa: '', fd: '', fr: '', frn: '', fi: false }, o || {}); }
const SET = { tab: 'struct', view: lsGet('am_struct_view', 'visual'), ltab: 'floors', lprop: '' };
const natSort = (a, b) => String(a.name).localeCompare(String(b.name), undefined, { numeric: true });

const LTABS = { floors: 'Floors', rooms: 'Rooms' };
async function viewMasters(tab) {
  if (!tab && mastersTabs().some(t => t[0] === 'structure')) return go('#/structure');
  if (tab === 'company' && S.mods.po && poCan('procurement', 'admin')) return go('#/po/companies');
  const full = can('procurement');
  if (!['company', 'floors', 'rtypes', 'rooms', 'cats'].includes(tab)) tab = 'company';
  view.innerHTML = `${mastersStrip(tab)}<p class="mute" style="margin:0 4px 8px">Nothing is ever deleted here. Deactivate hides it everywhere; Reactivate brings it back. ${full ? '' : 'Company and project details can only be changed by Procurement.'}</p><div id="sbody"></div>`;
  const body = $('#sbody');
  const reload = async () => { await loadMaster(); S.types = null; await viewMasters(tab); };
  try {
    if (tab === 'company') settingsCompany(body, full, reload);
    else if (tab === 'rtypes') settingsRtypes(body, reload);
    else if (tab === 'cats') settingsCats(body, reload);
    else {
      SET.ltab = tab; if (!SET.lprop || !propById(SET.lprop)) SET.lprop = (S.props[0] || {}).id || '';
      const add = addBtn('lstadd', tab === 'floors' ? '+ Add floors' : '+ Add rooms');
      body.innerHTML = `<div class="card">${pageHead(LTABS[tab], add)}<div id="stbox"></div></div>`;
      if ($('#lstadd')) $('#lstadd').onclick = () => { if (!SET.lprop) fail(new Error('Add a project first')); else if (tab === 'floors') mFloors(SET.lprop, reload); else mRooms(SET.lprop, '', '', reload); };
      await structList($('#stbox'), reload, { fixed: true });
    }
  } catch (e) { fail(e); }
}
/* Structure: the visual Project > Floor > Room type > Room > Asset view (its own Settings entry) */
async function viewStructure() {
  const full = can('procurement');
  view.innerHTML = mastersStrip('structure') + '<div id="sbody"></div>';
  const reload = async () => { await loadMaster(); S.types = null; await viewStructure(); };
  try { await settingsStructure($('#sbody'), full, reload); } catch (e) { fail(e); }
}

async function settingsStructure(body, full, reload) {
  const vis = SET.view !== 'list';
  const addLabel = vis ? '+ Add project' : SET.ltab === 'floors' ? '+ Add floors' : '+ Add rooms';
  const canAdd = vis ? full : true;
  body.innerHTML = `<div class="card">${pageHead('Structure', `<div class="seg"><button data-v="visual" class="${vis ? 'on' : ''}">Visual</button><button data-v="list" class="${vis ? '' : 'on'}">List</button></div>${canAdd ? addBtn('stadd', addLabel) : ''}`)}
    <p class="mute" style="margin-top:0">Company &rarr; Project &rarr; Floor &rarr; Room type &rarr; Room &rarr; Asset.</p><div id="stbox"></div></div>`;
  body.querySelectorAll('[data-v]').forEach(b => b.onclick = () => { SET.view = b.dataset.v; lsSet('am_struct_view', SET.view); settingsStructure(body, full, reload).catch(fail); });
  if ($('#stadd')) $('#stadd').onclick = () => {
    if (vis) mProp(null, reload);
    else if (SET.ltab === 'floors') { if (!SET.lprop) return fail(new Error('Add a project first')); mFloors(SET.lprop, reload); }
    else mRooms(SET.lprop, '', '', reload);
  };
  if (vis) await renderStructure($('#stbox'), { ro: false, state: TS.settings });
  else await structList($('#stbox'), reload);
}

function settingsCompany(body, full, reload) {
  const c = S.company || {};
  body.innerHTML = `<div class="card">${pageHead('Company setup', full ? addBtn('ced', 'Edit') : '')}
    <div class="kv"><div><span>Company name</span><b>${esc(c.name || '-')}</b></div><div><span>GST number</span><b>${esc(c.gst || '-')}</b></div><div><span>Heading printed on QR labels</span><b>${esc(c.label_title || LABEL_TITLE)}</b></div></div></div>`;
  if (full) $('#ced').onclick = () => modal({
    title: 'Edit company', after: reload,
    body: `<label>Company name</label><input id="mcn" value="${esc(c.name || '')}"><label>GST number</label><input id="mcg" value="${esc(c.gst || '')}"><label>Heading printed on QR labels</label><input id="mcl" value="${esc(c.label_title || LABEL_TITLE)}">`,
    onSave: async () => {
      const { error } = await sb.from('company').update({ name: mval('mcn') || 'CLSPL', gst: mval('mcg') || null, label_title: mval('mcl') || LABEL_TITLE, updated_at: new Date().toISOString() }).eq('id', 1);
      if (error) throw error; toast('Saved');
    }
  });
}

function settingsRtypes(body, reload) {
  body.innerHTML = `<div class="card">${pageHead('Room types', addBtn('rtadd', '+ Add room type'))}
    <p class="mute" style="margin-top:0">A room type (for example 1 BHK) is chosen for each room. It sits between Floor and Room in the structure, so you can pick rooms by type when assigning assets.</p>
    <div class="tw"><table><thead><tr><th>Type</th><th class="num">Active rooms</th><th></th></tr></thead><tbody>${S.allRtypes.map(t => `<tr class="${t.active ? '' : 'off'}"><td>${esc(t.name)}${t.active ? '' : ' <span class="badge damaged">Deactivated</span>'}</td><td class="num">${S.rooms.filter(r => r.room_type_id === t.id).length}</td><td class="num"><button class="btn sec sm" data-rn="${t.id}">Rename</button> <button class="btn sec sm" data-tg="${t.id}:${t.active ? 0 : 1}">${t.active ? 'Deactivate' : 'Reactivate'}</button></td></tr>`).join('') || '<tr><td colspan="3" class="mute">Nothing yet.</td></tr>'}</tbody></table></div></div>`;
  $('#rtadd').onclick = () => modal({ title: 'Add room type', after: reload, body: '<label>Room type name *</label><input id="mtn" placeholder="e.g. 5 BHK">',
    onSave: async () => { if (!mval('mtn')) throw new Error('Type a name'); const { error } = await sb.from('room_types').insert({ name: mval('mtn'), sort: S.allRtypes.length + 1 }); if (error) throw error; toast('Added'); } });
  body.querySelectorAll('[data-rn]').forEach(b => b.onclick = () => { const t = rtypeById(b.dataset.rn); modal({ title: 'Rename room type', after: reload, body: `<label>Room type name *</label><input id="mtn" value="${esc(t.name)}">`,
    onSave: async () => { if (!mval('mtn')) throw new Error('Type a name'); const { error } = await sb.from('room_types').update({ name: mval('mtn') }).eq('id', t.id); if (error) throw error; toast('Saved'); } }); });
  body.querySelectorAll('[data-tg]').forEach(b => b.onclick = () => { const [id, on] = b.dataset.tg.split(':'); setActive('room_types', id, on === '1', reload, 'this room type').catch(fail); });
}

function settingsCats(body, reload) {
  body.innerHTML = `<div class="card">${pageHead('Asset categories', addBtn('cgadd', '+ Add category'))}
    <p class="mute" style="margin-top:0">Categories group the items (for example Furniture: Chair, Table). Items are added, renamed, moved to another category, set Movable / Non-movable and deactivated in ${mastersHref() === '#/po/masters' ? '<a href="#/po/masters/items">Masters &gt; Items</a>' : 'Masters &gt; Items (needs a PO / WO Procurement or Admin role)'}.</p>
    <div class="tw"><table><thead><tr><th>Category</th><th>Items</th><th></th></tr></thead><tbody>${S.allCats.map(c => `<tr class="${c.active ? '' : 'off'}"><td>${esc(c.name)}${c.active ? '' : ' <span class="badge damaged">Deactivated</span>'}</td>
      <td>${S.allItems.filter(i => i.category_id === c.id).sort(natSort).map(i => `<span class="badge ${i.active ? 'working' : 'damaged'}" style="margin:2px">${esc(i.name)}${i.movable === false ? ' (fixed)' : ''}</span>`).join('') || '<span class="mute">No items</span>'}</td>
      <td class="num"><button class="btn sec sm" data-ce="${c.id}">Edit</button> <button class="btn sec sm" data-tg="${c.id}:${c.active ? 0 : 1}">${c.active ? 'Deactivate' : 'Reactivate'}</button></td></tr>`).join('') || '<tr><td colspan="3" class="mute">No categories yet.</td></tr>'}</tbody></table></div></div>`;
  $('#cgadd').onclick = () => modal({ title: 'Add category', after: reload, body: '<label>Category name *</label><input id="mcn2" placeholder="e.g. Furniture">',
    onSave: async () => { if (!mval('mcn2')) throw new Error('Type a name'); const { error } = await sb.from('asset_categories').insert({ name: mval('mcn2'), sort: S.allCats.length + 1 }); if (error) throw error; toast('Added'); } });
  body.querySelectorAll('[data-tg]').forEach(b => b.onclick = () => { const [id, on] = b.dataset.tg.split(':'); setActive('asset_categories', id, on === '1', reload, 'this category').catch(fail); });
  body.querySelectorAll('[data-ce]').forEach(b => b.onclick = () => { const c = S.allCats.find(x => x.id === b.dataset.ce); modal({ title: 'Edit category', after: async () => { S.types = null; await reload(); }, body: `<label>Category name *</label><input id="mce" value="${esc(c.name)}"><p class="mute">Renaming also updates the category shown on existing assets.</p>`,
    onSave: async () => { const n = mval('mce'); if (!n) throw new Error('Type a name'); if (n !== c.name) { const { error } = await sb.rpc('rename_category', { p_cat: c.id, p_name: n }); if (error) throw error; } toast('Saved'); } }); });
}

boot();
