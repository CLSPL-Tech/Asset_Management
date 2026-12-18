/* audit.js: to-audit list and audit report (split out of app.js) */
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

