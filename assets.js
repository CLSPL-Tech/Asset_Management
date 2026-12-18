/* assets.js: room picker, summary, asset list, asset detail, add/edit (split out of app.js) */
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

