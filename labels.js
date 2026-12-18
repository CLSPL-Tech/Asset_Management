/* labels.js: print QR labels (split out of app.js) */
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

