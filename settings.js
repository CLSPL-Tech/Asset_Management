/* settings.js: Settings screens (split out of app.js) */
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

