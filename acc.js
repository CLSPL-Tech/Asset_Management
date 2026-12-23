/* v34b: one role per user, access per module, project limit.
   Loaded before app.js. It uses the shared helpers from app.js (sb, S, $, esc, modal, ...) only when a function runs. */

/* module keys: the same as the database grid */
const ACC_MODS = [
  ['indent', 'Indent', 1], ['rfq', 'RFQ2', 1], ['procure', 'Procure (PO / WO)', 1], ['receive', 'Receive', 1], ['pay', 'Pay', 1], ['install', 'Install', 1], ['discard', 'Discard', 1],
  ['handover', 'Send to Accounts', 1], ['inventory', 'Inventory', 0], ['mto', 'Material transfer', 1], ['asset', 'Asset Manager', 0],
  ['budget', 'Budget', 0], ['reports', 'Reports', 0], ['masters', 'Masters', 0], ['users', 'Users and settings', 0]];
/* [module, can be limited to own records] */
const ACC_ACTS = [['v', 'View'], ['c', 'Create'], ['e', 'Edit'], ['x', 'Cancel / Discard']];
/* page of the PO module -> module of the grid */
const PO_MODKEY = { docs: 'procure', doc: 'procure', print: 'procure', adv: 'procure', raprint: 'pay', budget: 'budget', reports: 'reports', indents: 'indent', indent: 'indent', indentprint: 'indent',
  rfqs: 'rfq', rfq: 'rfq', rfqprint: 'rfq', receipts: 'receive', receipt: 'receive', invoices: 'pay', invoice: 'pay', installs: 'install', install: 'install', discards: 'discard', discard: 'discard',
  handover: 'handover', stock: 'inventory', mtos: 'mto', mto: 'mto' };
const WF_MODKEY = { indent: 'indent', rfq: 'rfq', receipt: 'receive', invoice: 'pay', install: 'install', discard: 'discard', mto: 'mto' };
/* the side-menu key (po/xxx) -> module */
const NAV_MODKEY = { 'po/budget': 'budget', 'po/indents': 'indent', 'po/rfqs': 'rfq', 'po/docs': 'procure', 'po/receipts': 'receive', 'po/invoices': 'pay', 'po/installs': 'install', 'po/discards': 'discard',
  'po/handover': 'handover', 'po/stock': 'inventory', 'po/mtos': 'mto' };

/* 0 = no, 1 = own records, 2 = all records. Before the roles are set up in the database, the old two roles decide. */
function perm(m, a) {
  if (!S.perms) {
    if (a === 'v') return 2;
    if (m === 'asset') return canEdit() ? 2 : 0;
    return S.poRole && poCan('procurement', 'admin') ? 2 : S.poRole ? 1 : 0;
  }
  const x = S.perms[m]; return x ? (Number(x[a]) || 0) : 0;
}
const accLabel = () => S.accRole || [S.mods.asset ? ROLE_LABEL[S.profile.role] : '', S.mods.po ? 'PO/WO ' + PO_ROLE_LABEL[S.poRole] : ''].filter(Boolean).join(', ');

/* name and role chip in the header */
function accHeader() {
  const w = $('#who'); if (!w) return;
  const dc = S.mods && S.mods.po && poCan('admin');
  w.innerHTML = `<button type="button" class="uname umb" id="umb" aria-haspopup="true" aria-expanded="false">${esc(S.profile.full_name || S.profile.email)} &#9662;</button><span class="rchip">${esc(accLabel())}</span>
    <div class="umenu" id="umenu" hidden><button type="button" data-um="profile">Profile</button><button type="button" data-um="pw">Change password</button>${dc ? '<button type="button" data-um="check">Data check</button>' : ''}</div>`;
  if (w.dataset.bound) return;
  w.dataset.bound = '1';   // bind once: accHeader runs again after every role refresh
  const menu = () => $('#umenu'), shut = () => { const m = menu(); if (m) m.hidden = true; const b = $('#umb'); if (b) b.setAttribute('aria-expanded', 'false'); };
  w.addEventListener('click', e => {
    const t = e.target.closest('button'); if (!t) return;
    if (t.id === 'umb') { const m = menu(); m.hidden = !m.hidden; t.setAttribute('aria-expanded', String(!m.hidden)); return; }
    const k = t.dataset.um; if (!k) return; shut();
    if (k === 'check') go('#/po/check'); else if (k === 'profile') accProfile(); else if (k === 'pw') accPassword();
  });
  document.addEventListener('click', e => { if (!e.target.closest('#who')) shut(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') shut(); });
}
/* Profile: the person edits only their own display name; the email and role are shown but locked */
function accProfile() {
  modal({
    title: 'Profile', save: 'Save',
    body: `<label>Name</label><input id="upn" value="${esc(S.profile.full_name || '')}" autocomplete="off"><label>Email</label><input value="${esc(S.profile.email || '')}" disabled><label>Role</label><input value="${esc(accLabel())}" disabled>`,
    onSave: async () => {
      const n = mval('upn'); if (!n) throw new Error('Type your name');
      const { error: er } = await sb.from('profiles').update({ full_name: n }).eq('id', S.profile.id); if (er) throw er;
      S.profile.full_name = n; accHeader(); toast('Profile saved');
    }
  });
}
/* Change password: Supabase Auth updates the signed-in user's own password; the person types it, nothing is stored by the app */
function accPassword() {
  modal({
    title: 'Change password', save: 'Change password',
    body: `<label>New password (min 8 characters)</label><input id="upw1" type="password" autocomplete="new-password"><label>Type it again</label><input id="upw2" type="password" autocomplete="new-password">`,
    onSave: async () => {
      const a = $('#upw1').value, b = $('#upw2').value;
      if (a.length < 8) throw new Error('The password needs at least 8 characters');
      if (a !== b) throw new Error('The two passwords are not the same');
      const { error: er } = await sb.auth.updateUser({ password: a }); if (er) throw er;
      toast('Password changed');
    }
  });
}

/* the backend ceiling that a grid gives (same rule as the database) */
function accLevels(p) {
  const g = (m, a) => Number((p[m] || {})[a]) || 0;
  let po = 'none';
  if (g('users', 'v') > 0) po = 'admin';
  else {
    let any = false, wide = false;
    ['indent', 'rfq', 'procure', 'receive', 'pay', 'install', 'discard', 'handover', 'inventory', 'mto', 'budget', 'reports', 'masters'].forEach(m => {
      if (g(m, 'v') > 0 || g(m, 'c') > 0 || g(m, 'e') > 0) any = true;
      if (m !== 'indent' && m !== 'reports' && (g(m, 'c') === 2 || g(m, 'e') === 2 || g(m, 'x') === 2)) wide = true;
    });
    po = wide ? 'procurement' : any ? 'user' : 'none';
  }
  const asset = g('asset', 'x') > 0 ? 'procurement' : (g('asset', 'c') > 0 || g('asset', 'e') > 0) ? 'projects' : g('asset', 'v') > 0 ? 'auditor' : 'pending';
  return { po, asset };
}

/* hide buttons the role cannot use, on the page that is open */
function accUiCheck() {
  if (!S.perms || !S.profile) return;
  const h = (location.hash || '').split('/'); let m = null;
  if (h[1] === 'po') m = PO_MODKEY[h[2] || 'dash'] || null; else if (h[1] === 'assets' || h[1] === 'asset' || h[1] === 'form' || h[1] === 'audit' || h[1] === 'summary') m = 'asset';
  if (!m) return;
  const c = perm(m, 'c'), e = perm(m, 'e'), x = perm(m, 'x');
  const R_NEW = /^(\+\s*)?(new|create|add)\b/i, R_EDIT = /^(save|submit|edit|issue|amend|award|send|reopen|record|receive|pay|mark|install|upload)\b/i,
    R_CANCEL = /^(void|discard|delete|remove|withdraw|cancel (it|this|document|order|po|wo|indent|rfq|receipt|bill|invoice|ra|certificate|install\w*|transfer|payment))/i;
  document.querySelectorAll('#view button, #view a.btn').forEach(b => {
    if (b.closest('.modal, #modal, .tw')) return;
    const t = (b.textContent || '').trim(); if (!t || b.dataset.accHid) return;
    const hide = (!x && R_CANCEL.test(t)) || (!c && R_NEW.test(t)) || (!e && !c && R_EDIT.test(t));
    if (hide) { b.dataset.accHid = '1'; b.style.display = 'none'; }
  });
}
let accObs = null;
function accWatch() {
  if (accObs || !window.MutationObserver) return;
  let tm = null; accObs = new MutationObserver(() => { clearTimeout(tm); tm = setTimeout(accUiCheck, 60); });
  accObs.observe($('#view'), { childList: true, subtree: true });
}

/* ---------- project chooser (used on the Users page) ---------- */
function accProjectsEdit(u, onDone) {
  const ps = PO.projects.filter(p => p.active || (u.proj_ids || []).includes(p.id)), cur = u.proj_ids;
  modal({
    title: 'Projects for ' + (u.full_name || u.email), save: 'Save', after: onDone,
    body: `<label><input type="radio" name="apm" value="all" ${!cur ? 'checked' : ''}> All projects (no limit)</label>
      <label><input type="radio" name="apm" value="sel" ${cur ? 'checked' : ''}> Only these projects</label>
      <div id="apl" style="max-height:260px;overflow:auto;border:1px solid #E3E3E3;border-radius:6px;padding:8px;margin:6px 0">${ps.map(p => `<label style="display:block;font-weight:400"><input type="checkbox" value="${p.id}" ${cur && cur.includes(p.id) ? 'checked' : ''}> ${esc(p.name)}</label>`).join('') || '<span class="mute">No projects yet</span>'}</div>
      <p class="mute">Someone with a limit sees only these projects everywhere: documents, budget, reports and the dashboard. Admins are never limited.</p>`,
    onSave: async () => {
      const sel = document.querySelector('input[name=apm]:checked').value === 'sel';
      const ids = [...document.querySelectorAll('#apl input:checked')].map(i => i.value);
      if (sel && !ids.length) throw new Error('Choose at least one project, or All projects');
      const { error } = await sb.rpc('acc_set_user', { p_user: u.id, p_role: u.acc_role || null, p_projects: sel ? ids : null });
      if (error) throw error; toast('Projects saved');
    }
  });
}
const accProjText = ids => !ids ? 'All projects' : ids.length === 1 ? (poProjName(ids[0]) || '1 project') : ids.length + ' projects';

/* ---------- Roles page ---------- */
/* Users and roles are one Settings item: a switch at the top moves between the two lists */
const usrSeg = () => '';   // Users / Roles now sit in the left menu of Settings > Users and roles
async function viewRoles() {
  await poLoad();
  const { data: roles, error } = await sb.from('acc_roles').select('*').order('builtin', { ascending: false }).order('name'); if (error) throw error;
  const { data: us } = await sb.rpc('acc_users'); const cnt = {}; (us || []).forEach(u => { if (u.acc_role) cnt[u.acc_role] = (cnt[u.acc_role] || 0) + 1; });
  const reload = () => viewRoles().catch(fail);
  const mark = p => ACC_MODS.map(([k, t]) => { const x = p[k] || {}; const f = a => x[a] === 2 ? 'All' : x[a] === 1 ? 'Own' : '-'; return `<tr><td>${esc(t)}</td>${ACC_ACTS.map(([a]) => `<td class="num">${f(a)}</td>`).join('')}</tr>`; }).join('');
  view.innerHTML = `${usrSeg('roles')}<div class="card">${pageHead('Roles', addBtn('rnew', '+ New role'))}
    <p class="mute" style="margin-top:0">A role says what a person can see and do in each part of the app. Give every person one role on the Users page. Approvals stay in Approval settings.</p>
    <div class="tw"><table class="utbl"><thead><tr><th>Role</th><th>Type</th><th>People</th><th></th></tr></thead><tbody>
    ${roles.map(r => `<tr><td><b>${esc(r.name)}</b></td><td>${r.builtin ? 'Ready-made' : 'Custom'}</td><td class="num">${cnt[r.name] || 0}</td>
      <td class="num"><div class="acts"><button class="btn sec sm" data-rv="${esc(r.name)}">${r.name === 'Admin' ? 'View' : 'Edit'}</button> <button class="btn sec sm" data-rc="${esc(r.name)}">Copy</button>${!r.builtin ? ` <button class="btn red sm" data-rd="${esc(r.name)}">Delete</button>` : ''}</div></td></tr>`).join('')}
    </tbody></table></div></div>`;
  const edit = (r, copy) => {
    const p = JSON.parse(JSON.stringify(r ? r.perms : {})), locked = r && r.name === 'Admin' && !copy;
    ACC_MODS.forEach(([k]) => { p[k] = p[k] || { v: 0, c: 0, e: 0, x: 0 }; });
    const rowH = ([k, t, lim]) => { const x = p[k], sc = Math.max(x.v, x.c, x.e, x.x) === 1 ? 1 : 2;
      return `<tr data-k="${k}"><td>${esc(t)}</td>${ACC_ACTS.map(([a]) => `<td class="num"><input type="checkbox" data-a="${a}" ${x[a] > 0 ? 'checked' : ''} ${locked ? 'disabled' : ''}></td>`).join('')}
        <td>${lim ? `<select data-sc ${locked ? 'disabled' : ''}><option value="2" ${sc === 2 ? 'selected' : ''}>All records</option><option value="1" ${sc === 1 ? 'selected' : ''}>Own records only</option></select>` : '<span class="mute">All</span>'}</td></tr>`; };
    modal({
      title: locked ? 'Admin role' : r && !copy ? 'Edit role' : 'New role', save: 'Save role', after: reload, wide: true,
      body: `<label>Role name *</label><input id="rn" value="${esc(copy ? r.name + ' copy' : r ? r.name : '')}" ${r && !copy ? 'disabled' : ''} ${locked ? 'disabled' : ''}>
        <div class="tw" style="max-height:420px;overflow:auto"><table><thead><tr><th>Part of the app</th>${ACC_ACTS.map(([, t]) => `<th class="num">${t}</th>`).join('')}<th>Records</th></tr></thead><tbody>${ACC_MODS.map(rowH).join('')}</tbody></table></div>
        <p class="mute" id="rlv"></p>
        <p class="mute">Own records only: the person sees and works on only what they created. Cancel / Discard also covers void and delete. People with this role keep working after you save; they see the change when they next load the app.</p>`,
      onSave: locked ? null : async () => {
        const name = mval('rn'); if (!name) throw new Error('Type a role name');
        const { error: er } = await sb.rpc('acc_role_save', { p_name: name, p_perms: read() }); if (er) throw er; toast('Role saved');
      }
    });
    const read = () => { const out = {}; document.querySelectorAll('tr[data-k]').forEach(tr => { const sel = tr.querySelector('[data-sc]'), sc = sel ? Number(sel.value) : 2, o = {}; tr.querySelectorAll('[data-a]').forEach(c => { o[c.dataset.a] = c.checked ? sc : 0; }); out[tr.dataset.k] = o; }); return out; };
    const note = () => { const l = accLevels(read()); $('#rlv').textContent = 'Behind the scenes this role counts as PO / WO "' + ({ none: 'no access', user: 'User', procurement: 'Procurement', admin: 'Admin' })[l.po] + '" and Asset Manager "' + ({ pending: 'no access', auditor: 'Auditor', projects: 'Projects team', procurement: 'Procurement' })[l.asset] + '".'; };
    document.querySelectorAll('tr[data-k] input, tr[data-k] select').forEach(i => { i.onchange = () => { const tr = i.closest('tr'); if (i.type === 'checkbox' && i.dataset.a !== 'v' && i.checked) tr.querySelector('[data-a=v]').checked = true; if (i.dataset.a === 'v' && !i.checked) tr.querySelectorAll('[data-a]').forEach(c => { c.checked = false; }); note(); }; });
    note();
  };
  view.onclick = async e => {
    if (e.target.closest('#rnew')) return edit(null);
    const v = e.target.closest('[data-rv]'), c = e.target.closest('[data-rc]'), d = e.target.closest('[data-rd]');
    if (v) return edit(roles.find(x => x.name === v.dataset.rv));
    if (c) return edit(roles.find(x => x.name === c.dataset.rc), true);
    if (d) { if (!(await confirmBox('Delete the role "' + d.dataset.rd + '"?', 'Delete'))) return; const { error: er } = await sb.rpc('acc_role_delete', { p_name: d.dataset.rd }); if (er) fail(er); else { toast('Role deleted'); reload(); } }
  };
}

/* ---------- Users page: one role and a project limit per person ---------- */
async function viewUsers() {
  await poLoad();
  const { data: d, error } = await sb.rpc('acc_users'); if (error) throw error;
  let data = d || [], seen = {};
  try { const { data: si } = await sb.rpc('po_sign_ins'); (si || []).forEach(r => { seen[String(r.email).toLowerCase()] = r.last_sign_in; }); } catch (e) { /* column stays empty */ }
  const { data: roles } = await sb.from('acc_roles').select('name,builtin,po_level').order('builtin', { ascending: false }).order('name');
  const dpm = {}; try { const { data: rr } = await sb.from('po_roles').select('user_id,default_project_id'); (rr || []).forEach(r => { dpm[r.user_id] = r.default_project_id; }); } catch (e) { /* default project is optional */ }
  const admin = poCan('admin'), roleOk = r => admin || r.po_level !== 'admin';
  const none = u => !u.acc_role && u.asset_role === 'pending' && !u.po_role;
  data = data.filter(u => none(u) && !u.blocked).concat(data.filter(u => !(none(u) && !u.blocked)));
  const reload = () => viewUsers().catch(fail);
  const call = async (payload, okMsg) => {
    const { data: res, error: er } = await sb.functions.invoke('admin-users', { body: payload });
    let msg = res && res.error;
    if (er && !msg) { try { msg = (await er.context.json()).error; } catch (e) { msg = er.message; } }
    if (msg) throw new Error(msg);
    toast(okMsg);
  };
  const me = u => u.id === S.profile.id;
  const roleSel = (u, id) => `<select ${id ? 'id="' + id + '"' : `data-ur="${u.id}"`} ${u && me(u) ? 'disabled' : ''}><option value="">No access</option>${(roles || []).filter(r => roleOk(r) || (u && u.acc_role === r.name)).map(r => `<option value="${esc(r.name)}" ${u && u.acc_role === r.name ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}</select>`;
  view.innerHTML = `${usrSeg('users')}<div class="card">${pageHead('Users', addBtn('uadd', '+ Add user') + (admin ? '<button class="btn red" id="pclr">Remove demo documents</button>' : ''))}
    <p class="mute" style="margin-top:0">One role and one project limit for each person. You create the login here and tell the person their email and temporary password. There is no sign-up on the login page. ${admin ? 'Edit what each role can do on the Roles page.' : ''}</p>
    <div class="tw"><table class="utbl"><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Projects</th>${admin ? '<th>Default project</th>' : ''}<th>Access</th><th>Last sign-in</th><th></th></tr></thead><tbody>
    ${data.map(u => `<tr class="${u.blocked ? 'off' : ''}"><td>${esc(u.full_name)}</td><td>${esc(u.email)}</td>
      <td>${roleSel(u)}</td>
      <td>${u.po_role === 'admin' ? '<span class="mute">All projects</span>' : `<div class="acts l">${esc(accProjText(u.proj_ids))} ${me(u) ? '' : `<button class="btn sec sm" data-up="${u.id}">Change</button>`}</div>`}</td>
      ${admin ? `<td>${u.po_role ? `<select data-dp="${u.id}"><option value="">None</option>${PO.projects.filter(p => (p.active || p.id === dpm[u.id]) && (!u.proj_ids || u.proj_ids.includes(p.id))).map(p => `<option value="${p.id}" ${dpm[u.id] === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>` : '<span class="mute">-</span>'}</td>` : ''}
      <td>${u.blocked ? '<span class="badge damaged">Blocked</span>' : none(u) ? '<span class="badge repairable">Waiting</span>' : '<span class="badge working">Active</span>'}</td>
      <td>${seen[String(u.email).toLowerCase()] ? esc(new Date(seen[String(u.email).toLowerCase()]).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })) : '<span class="mute">never</span>'}</td>
      <td class="num">${me(u) ? '<span class="mute">You</span>' : `<div class="acts"><button class="btn sec sm" data-en="${u.id}">Edit name</button> <button class="btn sec sm" data-pw="${u.id}">Set password</button> <button class="btn sec sm" data-blk="${u.id}:${u.blocked ? 0 : 1}">${u.blocked ? 'Unblock' : 'Block'}</button></div>`}</td></tr>`).join('')}
    </tbody></table></div></div>`;
  if (admin) $('#pclr').onclick = async () => { if (!(await confirmBox('Remove all demo (test) documents and their certificates? Real documents are not touched.', 'Remove demo documents'))) return; const { data: n, error: er } = await sb.rpc('po_clear_test'); if (er) return fail(er); toast(n + ' demo documents removed'); };
  $('#uadd').onclick = () => modal({
    title: 'Add user', save: 'Create user', after: reload,
    body: `<div class="row"><div><label>Name</label><input id="mun" autocomplete="off"></div><div><label>Email</label><input id="mue" type="email" autocomplete="off"></div>
      <div><label>Role</label>${roleSel(null, 'mur')}</div>
      <div><label>Projects</label><select id="mpr"><option value="all">All projects</option><option value="sel">Only chosen projects (set after creating)</option></select></div>
      <div><label>Temporary password (min 8 characters)</label><input id="mup" type="text" autocomplete="off"></div></div>`,
    onSave: async () => {
      const p = { action: 'create', full_name: mval('mun'), email: mval('mue'), role: 'auditor', password: $('#mup').value };
      if (!p.full_name || !p.email || p.password.length < 8) throw new Error('Enter name, email and a password of at least 8 characters');
      await call(p, 'User created. Share the email and temporary password with them.');
      const { data: pf } = await sb.from('profiles').select('id').ilike('email', p.email).maybeSingle();
      const rn = $('#mur').value || null;
      if (pf) { const { error: er } = await sb.rpc('acc_set_user', { p_user: pf.id, p_role: rn, p_projects: null }); if (er) throw er; }
      if (pf && $('#mpr').value === 'sel') setTimeout(() => accProjectsEdit({ id: pf.id, full_name: p.full_name, email: p.email, acc_role: rn, proj_ids: null }, reload), 400);
    }
  });
  view.onchange = async e => {
    const dp = e.target.closest('select[data-dp]');
    if (dp) { const { error: er } = await sb.rpc('po_set_default_project', { p_user: dp.dataset.dp, p_project: dp.value || null }); if (er) { fail(er); return reload(); } toast('Default project saved'); return; }
    const s = e.target.closest('select[data-ur]'); if (!s) return;
    const u = data.find(x => x.id === s.dataset.ur);
    const { error: er } = await sb.rpc('acc_set_user', { p_user: u.id, p_role: s.value || null, p_projects: u.proj_ids || null });
    if (er) { fail(er); return reload(); } toast('Role saved'); reload();
  };
  view.querySelectorAll('[data-up]').forEach(b => b.onclick = () => accProjectsEdit(data.find(x => x.id === b.dataset.up), reload));
  view.querySelectorAll('[data-blk]').forEach(b => b.onclick = async () => {
    const [id, on] = b.dataset.blk.split(':');
    if (on === '1' && !(await confirmBox('Block this user? They will not be able to sign in or see any data. Their history stays.', 'Block'))) return;
    const { error: er } = await sb.from('profiles').update({ blocked: on === '1' }).eq('id', id);
    if (er) fail(er); else { toast(on === '1' ? 'User blocked' : 'User unblocked'); reload(); }
  });
  view.querySelectorAll('[data-en]').forEach(b => b.onclick = () => { const u = data.find(x => x.id === b.dataset.en); modal({ title: 'Edit name', after: reload, body: `<label>Full name</label><input id="men" value="${esc(u.full_name)}"><p class="mute">${esc(u.email)}</p>`,
    onSave: async () => { const n = mval('men'); if (!n) throw new Error('Type a name'); const { error: er } = await sb.from('profiles').update({ full_name: n }).eq('id', u.id); if (er) throw er; toast('Saved'); } }); });
  view.querySelectorAll('[data-pw]').forEach(b => b.onclick = () => modal({
    title: 'Set password', save: 'Change password',
    body: '<label>New temporary password (min 8 characters)</label><input id="mpw" type="text" autocomplete="off">',
    onSave: async () => {
      const pw = $('#mpw').value;
      if (pw.length < 8) throw new Error('Password must be at least 8 characters');
      await call({ action: 'set_password', user_id: b.dataset.pw, password: pw }, 'Password changed. Share it with the person.');
    }
  }));
}
