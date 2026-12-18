/* core.js: helpers, data loading, small SVG charts (split out of app.js) */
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
  return `<div class="hb">${rows.map(r => { const t = r.segs.reduce((n, s) => n + Number(s[0]), 0); return `<div class="hbr"><div class="hbl" title="${esc(r.label)}">${esc(r.label)}</div><div class="hbt"><div class="hbw" style="width:${Math.max(t ? 2 : 0, 100 * sc(t) / max)}%">${r.segs.filter(s => Number(s[0]) > 0).map(s => `<span style="flex:${s[0]};background:${s[1]}" title="${esc(s[2] || '')}: ${money(s[0])}"></span>`).join('')}</div></div><div class="hbn">${r.note != null ? esc(r.note) : money(t)}</div></div>`; }).join('')}</div>`;
}

