/* structure.js: settings layout, structure views and asset actions (split out of app.js) */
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
  /* Answer only AFTER this dialog has closed (the "after" hook). Answering inside onSave let a second confirmBox, opened straight away by the caller,
     be closed by this dialog's own closing step: the over-budget warning followed by "Submit this PO?" left the second one vanishing and nothing was submitted. */
  modal({ title: 'Please confirm', body: `<p>${esc(msg)}</p>`, save: ok, danger, onSave: () => { done = true; }, after: () => res(true), onCancel: () => { if (!done) res(false); } });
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

