/* Asset Manager - Release 4: check out / in, service schedule, notes and files, activity feed, alerts and reports. */

const todayStr = () => new Date().toISOString().slice(0, 10);
const dShort = d => d ? new Date(String(d).length === 10 ? d + 'T00:00:00' : d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '';
const dTime = d => d ? new Date(d).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';

/* ---------- cards on the asset page ---------- */
async function assetExtras(a) {
  view.insertAdjacentHTML('beforeend', '<div id="xcards"></div>');
  const box = $('#xcards'); if (!box) return;
  const [co, pl, lg, nt, fl, fd] = await Promise.all([
    sb.from('asset_checkouts').select('*').eq('asset_id', a.id).order('out_at', { ascending: false }).limit(20),
    sb.from('asset_service_plans').select('*').eq('asset_id', a.id).eq('active', true).order('next_due'),
    sb.from('asset_service_log').select('*').eq('asset_id', a.id).order('done_on', { ascending: false }).limit(20),
    sb.from('asset_notes').select('*').eq('asset_id', a.id).order('at', { ascending: false }).limit(50),
    sb.from('asset_files').select('*').eq('asset_id', a.id).order('at', { ascending: false }).limit(50),
    sb.rpc('asset_feed', { p_asset: a.id, p_limit: 40 })]);
  [co, pl, lg, nt, fl].forEach(r => { if (r.error) throw r.error; });
  const outNow = (co.data || []).find(x => !x.in_at), mayEdit = canEdit(), reload = () => { assetExtras2(a); };
  const overdueTxt = d => d && d < todayStr() ? ' <span class="err">overdue</span>' : '';
  const draw = () => {
    box.innerHTML = `
    <div class="card"><h2>Check out / in</h2>
      ${outNow ? `<p>Checked out to <b>${esc(outNow.custodian)}</b> since ${esc(dTime(outNow.out_at))} by ${esc(outNow.out_by_name)}${outNow.due_on ? ', due ' + esc(dShort(outNow.due_on)) + overdueTxt(outNow.due_on) : ''}${outNow.out_note ? '<br><span class="mute">' + esc(outNow.out_note) + '</span>' : ''}</p><button class="btn" id="xin">Check in</button>`
        : `<p class="mute">Not checked out. Record who has the asset when it leaves its place.</p><div class="row"><div><label>Custodian (who takes it)</label><input id="xcu"></div><div><label>Due back</label><input id="xdu" type="date"></div><div><label>Note</label><input id="xcn"></div></div><button class="btn" id="xout">Check out</button>`}
      ${(co.data || []).filter(x => x.in_at).length ? `<h3>Past check-outs</h3><div class="tw"><table><thead><tr><th>Custodian</th><th>Out</th><th>Back</th><th>Checked in by</th></tr></thead><tbody>${(co.data || []).filter(x => x.in_at).map(x => `<tr><td>${esc(x.custodian)}</td><td>${esc(dTime(x.out_at))}</td><td>${esc(dTime(x.in_at))}</td><td>${esc(x.in_by_name)}${x.in_note ? ' - ' + esc(x.in_note) : ''}</td></tr>`).join('')}</tbody></table></div>` : ''}</div>
    <div class="card"><h2>Service schedule</h2>
      ${(pl.data || []).length ? `<div class="tw"><table><thead><tr><th>Service</th><th>Every</th><th>Next due</th><th>Last done</th><th></th></tr></thead><tbody>${pl.data.map(p => `<tr><td>${esc(p.title)}</td><td>${esc(p.every_days)} days</td><td>${esc(dShort(p.next_due))}${overdueTxt(p.next_due)}</td><td>${esc(dShort(p.last_done)) || '-'}</td><td class="nw"><button class="btn sec sm" data-sdone="${p.id}">Mark done</button>${mayEdit ? ` <button class="btn sec sm" data-sstop="${p.id}">Stop</button>` : ''}</td></tr>`).join('')}</tbody></table></div>` : '<p class="mute">No service planned.</p>'}
      ${mayEdit ? '<h3>Plan a service</h3><div class="row"><div><label>What</label><input id="xst" placeholder="AC filter clean"></div><div><label>Every (days)</label><input id="xse" type="number" min="1" value="90"></div><div><label>First due</label><input id="xsd" type="date"></div></div><button class="btn sec" id="xsadd">Add</button>' : ''}
      ${(lg.data || []).length ? `<h3>Service history</h3><div class="tw"><table><thead><tr><th>Done</th><th>Service</th><th>Cost</th><th>By</th></tr></thead><tbody>${lg.data.map(x => `<tr><td>${esc(dShort(x.done_on))}</td><td>${esc(x.title)}${x.note ? '<br><span class="mute">' + esc(x.note) + '</span>' : ''}</td><td class="num">${x.cost != null ? money(x.cost) : ''}</td><td>${esc(x.by_name)}</td></tr>`).join('')}</tbody></table></div>` : ''}</div>
    <div class="card"><h2>Notes</h2>
      ${(nt.data || []).map(n => `<div class="trow" style="display:block"><b>${esc(n.by_name)}</b> <small class="mute">${esc(dTime(n.at))}</small><br>${esc(n.body)}</div>`).join('') || '<p class="mute">No notes yet.</p>'}
      <label>Add a note</label><textarea id="xnb" rows="2"></textarea><button class="btn sec" id="xna" style="margin-top:6px">Save note</button></div>
    <div class="card"><h2>Files</h2>
      ${(fl.data || []).map(f => `<div class="trow"><span><a href="#" data-xview="${esc(f.path)}">${esc(f.label)}</a> <small class="mute">${esc(f.by_name)} ${esc(dTime(f.at))}</small></span><button class="btn sec sm" data-xdel="${f.id}">Remove</button></div>`).join('') || '<p class="mute">No files yet. Add the invoice, warranty card, photos or a service report.</p>'}
      <label>Add a file</label><input id="xfl" placeholder="What is it"><input type="file" id="xff" accept=".pdf,.jpg,.jpeg,.png,.xlsx,.docx"><button class="btn sec" id="xfa" style="margin-top:6px">Upload</button></div>
    <div class="card"><h2>Activity</h2><div class="tw"><table><thead><tr><th>When</th><th>What</th><th>By</th><th>Detail</th></tr></thead><tbody>${(fd.data || []).map(x => `<tr><td class="nw">${esc(dTime(x.at))}</td><td>${esc(x.kind)}</td><td>${esc(x.who)}</td><td>${esc(x.text)}</td></tr>`).join('') || '<tr><td class="mute">Nothing yet.</td></tr>'}</tbody></table></div></div>`;
    const run = (id, fn) => { const b = $('#' + id); if (b) b.onclick = async () => { try { await fn(); } catch (e) { fail(e); } }; };
    run('xout', async () => { await rpc('asset_checkout', { p_asset: a.id, p_custodian: mval('xcu'), p_due: mval('xdu') || null, p_note: mval('xcn') || null }); toast('Checked out'); reload(); });
    run('xin', async () => modal({ title: 'Check in', save: 'Check in', body: '<label>Note (condition, anything to report)</label><input id="xinn">', onSave: async () => { await rpc('asset_checkin', { p_asset: a.id, p_note: mval('xinn') || null }); toast('Checked in'); reload(); } }));
    run('xsadd', async () => { await rpc('asset_service_plan_save', { p_id: null, p_asset: a.id, p_title: mval('xst'), p_every_days: Number(mval('xse')) || 0, p_next_due: mval('xsd') || null }); toast('Added'); reload(); });
    run('xna', async () => { await rpc('asset_note_add', { p_asset: a.id, p_body: mval('xnb') }); toast('Saved'); reload(); });
    run('xfa', async () => {
      const f = $('#xff').files[0]; if (!f) throw new Error('Choose a file first.');
      if (f.size > 10 * 1024 * 1024) throw new Error('The file is larger than 10 MB.');
      const ext = (f.name.split('.').pop() || 'bin').toLowerCase(), path = `${a.id}/${Date.now()}.${ext}`;
      const up = await sb.storage.from('asset-files').upload(path, f, { contentType: f.type || undefined, upsert: false }); if (up.error) throw up.error;
      await rpc('asset_file_add', { p_asset: a.id, p_label: mval('xfl') || f.name, p_path: path, p_size: f.size }); toast('Uploaded'); reload();
    });
    box.onclick = async e => {
      const v = e.target.closest('[data-xview]'), d = e.target.closest('[data-xdel]'), sd = e.target.closest('[data-sdone]'), ss = e.target.closest('[data-sstop]');
      try {
        if (v) { e.preventDefault(); const w = window.open('', '_blank'); const r = await sb.storage.from('asset-files').createSignedUrl(v.dataset.xview, 300); if (r.error) { if (w) w.close(); throw r.error; } w.location = r.data.signedUrl; }
        if (d) { await rpc('asset_file_remove', { p_id: d.dataset.xdel }); toast('Removed'); reload(); }
        if (ss) { await rpc('asset_service_plan_stop', { p_plan: ss.dataset.sstop }); toast('Stopped'); reload(); }
        if (sd) modal({ title: 'Mark service done', save: 'Save', body: `<label>Date done</label><input id="xdd" type="date" value="${todayStr()}" max="${todayStr()}"><label>Cost (optional)</label><input id="xdc" type="number" min="0" step="any"><label>Note</label><input id="xdn">`, onSave: async () => { await rpc('asset_service_done', { p_plan: sd.dataset.sdone, p_on: mval('xdd') || null, p_note: mval('xdn') || null, p_cost: mval('xdc') === '' ? null : Number(mval('xdc')) }); toast('Saved'); reload(); } });
      } catch (er) { fail(er); }
    };
  };
  draw();
}
async function assetExtras2(a) { const old = $('#xcards'); if (old) old.remove(); await assetExtras(a).catch(fail); }

/* ---------- alerts on the Summary page ---------- */
async function assetAlertsHtml() {
  try {
    const { data, error } = await sb.rpc('asset_alerts'); if (error) throw error;
    const x = data, chip = (n, label, k, bad) => `<a class="chip ${n && bad ? 'on' : ''}" href="#/areports/${k}">${esc(n)} ${esc(label)}</a>`;
    return `<div class="card"><h3>Alerts</h3><div class="chips">${chip(x.warranty_30, 'warranties end within 30 days', 'warranty', true)}${chip(x.warranty_expired, 'warranties expired', 'warranty', false)}${chip(x.service_overdue, 'services overdue', 'service', true)}${chip(x.service_week, 'services due this week', 'service', false)}${chip(x.checkout_overdue, 'check-outs overdue', 'out', true)}${chip(x.checked_out, 'assets checked out', 'out', false)}</div></div>`;
  } catch (e) { return ''; }
}

/* ---------- asset reports ---------- */
const AR = { kind: 'warranty', prop: '', days: '90', group: '', q: '' };
const AR_KINDS = [['warranty', 'Warranty'], ['service', 'Service'], ['out', 'Checked out'], ['feed', 'Activity']];
async function viewAssetReports(arg) {
  if (arg && AR_KINDS.some(k => k[0] === arg)) AR.kind = arg;
  const props = S.props || [];
  view.innerHTML = `<div class="card"><h2>Asset reports</h2>
    <div class="chips" id="arkinds">${AR_KINDS.map(k => `<button class="chip ${k[0] === AR.kind ? 'on' : ''}" data-k="${k[0]}">${k[1]}</button>`).join('')}</div>
    <div class="row"><div><label>Property</label><select id="arprop"><option value="">All properties</option>${props.map(p => `<option value="${p.id}" ${p.id === AR.prop ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></div>
      ${AR.kind === 'warranty' ? `<div><label>Warranty ends</label><select id="ardays"><option value="expired" ${AR.days === 'expired' ? 'selected' : ''}>already expired</option>${[30, 60, 90, 180, 365].map(d => `<option value="${d}" ${String(d) === AR.days ? 'selected' : ''}>within ${d} days</option>`).join('')}</select></div>` : ''}
      ${AR.kind === 'service' ? `<div><label>Due</label><select id="ardays"><option value="overdue" ${AR.days === 'overdue' ? 'selected' : ''}>overdue</option>${[7, 30, 90].map(d => `<option value="${d}" ${String(d) === AR.days ? 'selected' : ''}>within ${d} days</option>`).join('')}</select></div>` : ''}
      ${AR.kind !== 'feed' ? `<div><label>Group by</label><select id="argrp"><option value="">No grouping</option><option value="property" ${AR.group === 'property' ? 'selected' : ''}>Property</option><option value="item_type" ${AR.group === 'item_type' ? 'selected' : ''}>Item type</option></select></div>` : ''}
      <div><label>Search</label><input id="arq" value="${esc(AR.q)}" placeholder="Item, tag, name"></div></div>
    <button class="btn" id="arxl">Download Excel</button>
    <div id="arbody"><p class="mute">Loading...</p></div></div>`;
  const rows = await loadAssetReport();
  const grpKey = r => AR.group === 'property' ? r.property : AR.group === 'item_type' ? r.item_type : '';
  const cols = rows.cols;
  const draw = () => {
    const q = AR.q.toLowerCase(), list = rows.data.filter(r => !q || cols.some(c => String(r[c[0]] == null ? '' : r[c[0]]).toLowerCase().includes(q)));
    const head = `<thead><tr>${cols.map(c => `<th>${esc(c[1])}</th>`).join('')}</tr></thead>`;
    const line = r => `<tr class="${r.id ? 'clk' : ''}" ${r.id ? `data-id="${r.id}"` : ''}>${cols.map(c => `<td>${esc(r[c[0]] == null ? '' : r[c[0]])}</td>`).join('')}</tr>`;
    let body;
    if (AR.group && AR.kind !== 'feed') {
      const g = new Map(); list.forEach(r => { const k = grpKey(r) || '-'; if (!g.has(k)) g.set(k, []); g.get(k).push(r); });
      body = [...g.entries()].sort((x, y) => String(x[0]).localeCompare(String(y[0]))).map(([k, v]) => `<tr><td colspan="${cols.length}" style="background:#f3f4f6"><b>${esc(k)}</b> <small class="mute">${v.length}</small></td></tr>${v.map(line).join('')}`).join('');
    } else body = list.map(line).join('');
    $('#arbody').innerHTML = list.length ? `<p class="mute">${list.length} row${list.length === 1 ? '' : 's'}${rows.capped ? ' (showing the first 5000; narrow the filter)' : ''}</p><div class="tw"><table>${head}<tbody>${body}</tbody></table></div>` : '<p class="mute">Nothing matches.</p>';
    AR.last = list;
  };
  draw();
  $('#arkinds').onclick = e => { const b = e.target.closest('[data-k]'); if (b) { AR.kind = b.dataset.k; AR.days = b.dataset.k === 'service' ? 'overdue' : b.dataset.k === 'warranty' ? '90' : AR.days; viewAssetReports().catch(fail); } };
  $('#arprop').onchange = e => { AR.prop = e.target.value; viewAssetReports().catch(fail); };
  if ($('#ardays')) $('#ardays').onchange = e => { AR.days = e.target.value; viewAssetReports().catch(fail); };
  if ($('#argrp')) $('#argrp').onchange = e => { AR.group = e.target.value; draw(); };
  $('#arq').oninput = e => { AR.q = e.target.value; draw(); };
  $('#arbody').onclick = e => { const tr = e.target.closest('tr[data-id]'); if (tr) go('#/asset/' + tr.dataset.id); };
  $('#arxl').onclick = () => {
    try {
      const out = (AR.last || []).map(r => { const o = {}; cols.forEach(c => { o[c[1]] = r[c[0]] == null ? '' : r[c[0]]; }); return o; });
      if (!out.length) throw new Error('Nothing to download.');
      const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(out), AR.kind.slice(0, 30));
      XLSX.writeFile(wb, 'asset-' + AR.kind + '-' + todayStr() + '.xlsx');
    } catch (e) { fail(e); }
  };
}
async function loadAssetReport() {
  const pn = id => id ? propName(id) : 'Unassigned', tag = n => 'AST-' + String(n).padStart(5, '0');
  const lim = 5000;
  const place = r => r.in_store ? 'Store' : ((roomById(r.room_id) || {}).name || '');
  if (AR.kind === 'warranty') {
    let q = sb.from('active_assets').select('id,tag_no,item_type,name,property_id,room_id,in_store,warranty_until,vendor').not('warranty_until', 'is', null).order('warranty_until').limit(lim + 1);
    const t = todayStr(), end = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
    q = AR.days === 'expired' ? q.lt('warranty_until', t) : q.gte('warranty_until', t).lte('warranty_until', end(Number(AR.days) || 90));
    if (AR.prop) q = q.eq('property_id', AR.prop);
    const { data, error } = await q; if (error) throw error;
    const d = (data || []).slice(0, lim).map(r => ({ id: r.id, tag: tag(r.tag_no), item_type: r.item_type, name: r.name || '', property: pn(r.property_id), place: place(r), warranty: dShort(r.warranty_until), days: Math.round((new Date(r.warranty_until + 'T00:00:00') - new Date(t + 'T00:00:00')) / 864e5), vendor: r.vendor || '' }));
    return { data: d, capped: (data || []).length > lim, cols: [['tag', 'Tag'], ['item_type', 'Item'], ['name', 'Name'], ['property', 'Property'], ['place', 'Room'], ['warranty', 'Warranty ends'], ['days', 'Days left'], ['vendor', 'Vendor']] };
  }
  if (AR.kind === 'service') {
    let q = sb.from('asset_service_due').select('*').order('next_due').limit(lim + 1);
    const end = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
    q = AR.days === 'overdue' ? q.lt('next_due', todayStr()) : q.lte('next_due', end(Number(AR.days) || 30));
    if (AR.prop) q = q.eq('property_id', AR.prop);
    const { data, error } = await q; if (error) throw error;
    const d = (data || []).slice(0, lim).map(r => ({ id: r.asset_id, tag: tag(r.tag_no), item_type: r.item_type, name: r.name || '', property: pn(r.property_id), place: place(r), service: r.title, every: r.every_days + ' days', due: dShort(r.next_due), overdue: r.days_overdue > 0 ? r.days_overdue : 0, last: dShort(r.last_done) }));
    return { data: d, capped: (data || []).length > lim, cols: [['tag', 'Tag'], ['item_type', 'Item'], ['property', 'Property'], ['place', 'Room'], ['service', 'Service'], ['every', 'Every'], ['due', 'Next due'], ['overdue', 'Days overdue'], ['last', 'Last done']] };
  }
  if (AR.kind === 'out') {
    let q = sb.from('asset_checked_out').select('*').order('out_at', { ascending: false }).limit(lim + 1);
    if (AR.prop) q = q.eq('property_id', AR.prop);
    const { data, error } = await q; if (error) throw error;
    const d = (data || []).slice(0, lim).map(r => ({ id: r.asset_id, tag: tag(r.tag_no), item_type: r.item_type, name: r.name || '', property: pn(r.property_id), custodian: r.custodian, out: dTime(r.out_at), due: dShort(r.due_on), overdue: r.days_overdue, by: r.out_by_name }));
    return { data: d, capped: (data || []).length > lim, cols: [['tag', 'Tag'], ['item_type', 'Item'], ['property', 'Property'], ['custodian', 'Custodian'], ['out', 'Out since'], ['due', 'Due back'], ['overdue', 'Days overdue'], ['by', 'Checked out by']] };
  }
  const { data, error } = await sb.rpc('asset_feed', { p_asset: null, p_limit: 300 }); if (error) throw error;
  const d = (data || []).map(r => ({ id: r.asset_id, when: dTime(r.at), kind: r.kind, tag: tag(r.tag_no), item_type: r.item_type, who: r.who, text: r.text }));
  return { data: d, capped: false, cols: [['when', 'When'], ['kind', 'What'], ['tag', 'Tag'], ['item_type', 'Item'], ['who', 'By'], ['text', 'Detail']] };
}
