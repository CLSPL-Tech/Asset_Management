/* router.js: sign-in, boot code and the page router (split out of app.js) */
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

