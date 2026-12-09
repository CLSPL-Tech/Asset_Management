/* PO / WO module - part 5 (Release 3): RA bill and final certificate, attached files, Accounts handover, inventory and material transfer (MTO). */

/* ---------- attached files (any record) ---------- */
async function poFilesBox(entity, id, canAdd) {
  const box = $('#filesbox'); if (!box) return;
  const { data, error } = await sb.from('po_files').select('*').eq('entity', entity).eq('entity_id', id).order('at');
  if (error) { box.innerHTML = ''; return; }
  const rows = data || [];
  box.innerHTML = `<div class="card"><h3 style="margin-top:0">Files</h3>${rows.length ? rows.map(f => `<div class="trow"><span><a href="#" data-fview="${esc(f.path)}">${esc(f.label)}</a> <small class="mute">${esc(f.by_name || '')} ${esc(fmtWhen(f.at))}</small></span><button class="btn sec sm" data-fdel="${f.id}">Remove</button></div>`).join('') : '<p class="mute">No files yet. Add measurement sheets, photos, signed copies or completion papers.</p>'}
    ${canAdd ? '<label>Add a file</label><input id="flabel" placeholder="What is it (for example Measurement sheet)"><input type="file" id="ffile" accept=".pdf,.jpg,.jpeg,.png,.xlsx,.docx"><button class="btn sec" id="fadd" style="margin-top:6px">Upload</button>' : ''}</div>`;
  box.onclick = async e => {
    const v = e.target.closest('[data-fview]'), d = e.target.closest('[data-fdel]');
    try {
      if (v) { e.preventDefault(); const w = window.open('', '_blank'); const r = await sb.storage.from('po-files').createSignedUrl(v.dataset.fview, 300); if (r.error) { if (w) w.close(); throw r.error; } w.location = r.data.signedUrl; }
      if (d) { await rpc('po_file_remove', { p_id: d.dataset.fdel }); toast('Removed'); poFilesBox(entity, id, canAdd); }
    } catch (er) { fail(er); }
  };
  const add = $('#fadd');
  if (add) add.onclick = async () => {
    try {
      const f = $('#ffile').files[0]; if (!f) throw new Error('Choose a file first.');
      if (f.size > 10 * 1024 * 1024) throw new Error('The file is larger than 10 MB.');
      const ext = (f.name.split('.').pop() || 'bin').toLowerCase(), path = `${entity}/${id}/${Date.now()}.${ext}`;
      const up = await sb.storage.from('po-files').upload(path, f, { contentType: f.type || undefined, upsert: false }); if (up.error) throw up.error;
      await rpc('po_file_add', { p_entity: entity, p_id: id, p_label: mval('flabel') || f.name, p_path: path, p_size: f.size });
      toast('Uploaded'); poFilesBox(entity, id, canAdd);
    } catch (er) { fail(er); }
  };
}

/* ---------- RA bill and final certificate ---------- */
const RA = { lines: [], prep: null };
async function poInvoiceRA(id) {
  await poLoad();
  const mk = id.startsWith('newra-') ? 'ra' : id.startsWith('newfin-') ? 'final' : null, isNew = !!mk;
  let d = null, docId = null, pays = [];
  if (!isNew) {
    const [a, b] = await Promise.all([sb.from('po_invoices').select('*').eq('id', id).maybeSingle(), sb.from('po_payments').select('*').eq('invoice_id', id).order('at')]);
    if (a.error) throw a.error; if (b.error) throw b.error;
    d = a.data; pays = b.data || [];
    if (!d) { view.innerHTML = '<div class="card">Bill not found.</div>'; return; }
  } else docId = id.slice(id.indexOf('-') + 1);
  const kind = isNew ? mk : d.kind;
  const doc = (await sb.from('po_doc_list').select('*').eq('id', isNew ? docId : d.document_id).maybeSingle()).data;
  const base = doc && doc.base_no, isWO = doc && doc.doc_type === 'WO';
  const edit = isNew || (d.status === 'draft' && (poCan('procurement', 'admin') || d.created_by === S.userId)), reload = () => poInvoiceRA(id).catch(fail);
  const paid = pays.reduce((s, p) => s + numv(p.amount), 0), bal = d ? numv(d.total) - paid : 0;
  let lines = [], terms = null, raNo = d ? d.ra_no : null;
  if (kind === 'ra') {
    if (edit) {
      const prep = await rpc('ra_prepare', { p_doc: isNew ? docId : d.document_id });
      terms = prep.terms; raNo = raNo || prep.ra_no; const cur = {};
      if (!isNew) { const r = await sb.from('po_invoice_lines').select('*').eq('invoice_id', d.id); (r.data || []).forEach(x => { cur[x.item_key] = x.this_qty; }); }
      lines = prep.lines.map(l => ({ ...l, this_qty: cur[l.item_key] != null ? cur[l.item_key] : '' }));
    } else {
      const r = await sb.from('po_invoice_lines').select('*').eq('invoice_id', d.id).order('line_no'); if (r.error) throw r.error;
      lines = (r.data || []).map(l => ({ ...l }));
      terms = { retention_pct: d.retention_pct };
    }
  }
  RA.lines = lines;
  const f = doc ? (doc.gst_mode === 'none' || !doc.gst_mode ? 0 : 1) : 1;
  const calc = () => {
    let gross = 0, gs = 0; RA.lines.forEach(l => { const q = numv(l.this_qty), a = q * numv(l.rate); gross += a; gs += a * numv(l.gst) / 100 * f; });
    const rp = numv(terms && terms.retention_pct), mp = numv(terms && terms.mobil_pct);
    const ret = Math.round(gross * rp) / 100;
    const mobIn = $('#ramob'), mob = mobIn && mobIn.value !== '' ? numv(mobIn.value) : Math.round(gross * mp) / 100, oth = numv(mval('raoth'));
    return { gross, gs, ret, mob, oth, net: gross + gs - ret - mob - oth };
  };
  const m = x => poMoney(Math.round(x * 100) / 100);
  const lineTable = () => {
    const rows = RA.lines.map((l, i) => {
      const q = numv(l.this_qty), prev = numv(l.prev_qty), cum = prev + q, rate = numv(l.rate);
      return `<tr data-i="${i}"><td>${esc(l.item_name)}</td><td>${esc(l.unit || '')}</td><td class="num">${poMoney0(l.qty_ordered)}</td><td class="num">${poMoney(rate)}</td>
        <td class="num">${poMoney0(prev)}</td><td class="num">${edit ? `<input class="num" data-f="this_qty" type="number" min="0" step="any" value="${esc(l.this_qty)}" style="width:90px">` : poMoney0(q)}</td>
        <td class="num" data-c="cum">${poMoney0(cum)}</td><td class="num" data-c="bal">${poMoney0(numv(l.qty_ordered) - cum)}</td>
        <td class="num" data-c="pa">${poMoney(prev * rate)}</td><td class="num" data-c="ta">${poMoney(q * rate)}</td><td class="num" data-c="ca">${poMoney(cum * rate)}</td></tr>`;
    }).join('');
    return `<div class="tw"><table><thead><tr><th>Item</th><th>Unit</th><th class="num">Ordered</th><th class="num">Rate</th><th class="num">Previous qty</th><th class="num">This bill qty</th><th class="num">Cumulative qty</th><th class="num">Balance qty</th><th class="num">Previous amount</th><th class="num">This bill amount</th><th class="num">Cumulative amount</th></tr></thead><tbody id="ralines">${rows}</tbody></table></div>`;
  };
  const sumBox = () => {
    if (kind === 'final') return '';
    const c = edit ? calc() : { gross: numv(d.work_amt), gs: numv(d.gst), ret: numv(d.retention_amt), mob: numv(d.mobil_amt), oth: numv(d.other_amt), net: numv(d.total) };
    const rp = numv(terms && terms.retention_pct);
    return `<div class="trow"><span>Work done this bill</span><b id="rag">${m(c.gross)}</b></div><div class="trow"><span>GST</span><b id="rags">${m(c.gs)}</b></div>
      <div class="trow"><span>Less retention (${rp}%)</span><b id="rar">${m(c.ret)}</b></div>
      <div class="trow"><span>Less mobilisation recovery</span>${edit ? `<span><input id="ramob" type="number" min="0" step="any" value="${d ? esc(d.mobil_amt) : ''}" placeholder="auto" style="width:110px"></span>` : `<b>- ${m(c.mob)}</b>`}</div>
      <div class="trow"><span>Less other deduction</span>${edit ? `<span><input id="raoth" type="number" min="0" step="any" value="${d ? esc(d.other_amt) : ''}" style="width:110px"></span>` : `<b>- ${m(c.oth)}</b>`}</div>
      <div class="trow"><span>Reason for other deduction</span>${edit ? `<input id="raon" value="${esc(d ? d.other_note || '' : '')}">` : `<span>${esc(d.other_note || '-')}</span>`}</div>
      <div class="trow grand"><span>Net payable</span><b id="ranet">${m(c.net)}</b></div>`;
  };
  const cert = d && d.cert ? d.cert : null;
  const certHtml = () => {
    if (kind !== 'final') return '';
    if (isNew) return isWO ? '<p class="mute">The certificate is calculated from the approved and submitted RA bills for this work order: it releases the retention held. Save to see the figures.</p>'
      : '<p class="mute">For a purchase order, enter the amounts. Add the reason for any deduction.</p>';
    if (cert && cert.mode === 'auto') return `<div class="card"><h3 style="margin-top:0">Final payment certificate</h3>
      <div class="trow"><span>RA bills counted</span><b>${esc(cert.bills)}</b></div><div class="trow"><span>Total work done</span><b>${m(cert.work_done)}</b></div>
      <div class="trow"><span>GST billed</span><b>${m(cert.gst_billed)}</b></div><div class="trow"><span>Mobilisation recovered</span><b>${m(cert.mobil_recovered)}</b></div>
      <div class="trow"><span>Paid on RA bills so far</span><b>${m(cert.paid_on_bills)}</b></div><div class="trow"><span>Retention held (released now)</span><b>${m(cert.retention_held)}</b></div>
      <div class="trow"><span>Less other deduction</span><b>- ${m(d.other_amt)}</b></div><div class="trow grand"><span>Final amount payable</span><b>${m(d.total)}</b></div>
      ${(cert.unfinished || []).length ? `<p class="err">Items not fully billed: ${cert.unfinished.map(u => esc(u.item_name) + ' (' + poMoney0(u.balance) + ' left)').join(', ')}</p>` : ''}
      <div class="tw"><table><thead><tr><th>RA</th><th>Bill</th><th class="num">Work</th><th class="num">Retention</th><th class="num">Mobilisation</th><th class="num">Net</th></tr></thead><tbody>${(cert.bills_list || []).map(b => `<tr><td>${esc(b.ra_no)}</td><td>${esc(b.inv_no)}</td><td class="num">${poMoney(b.work)}</td><td class="num">${poMoney(b.retention)}</td><td class="num">${poMoney(b.mobil)}</td><td class="num">${poMoney(b.net)}</td></tr>`).join('')}</tbody></table></div></div>`;
    return `<div class="card"><h3 style="margin-top:0">Final payment certificate</h3><div class="trow"><span>Taxable</span><b>${m(d.taxable)}</b></div><div class="trow"><span>GST</span><b>${m(d.gst)}</b></div><div class="trow"><span>Less deduction</span><b>- ${m(d.other_amt)}</b></div><div class="trow grand"><span>Final amount payable</span><b>${m(d.total)}</b></div></div>`;
  };
  const acts = [];
  if (edit) acts.push(`<button class="btn sec" id="rsave">Save</button>${isNew ? '' : '<button class="btn" id="rsub">Submit for approval</button>'}`);
  if (!isNew && poCan('procurement', 'admin') && ['approved', 'part_paid', 'paid'].includes(d.status) && !d.handed_at) acts.push('<button class="btn sec" id="rhand">Send to Accounts</button>');
  if (!isNew && poCan('procurement', 'admin') && ['approved', 'part_paid'].includes(d.status)) acts.push('<button class="btn" id="rpay">Record payment</button>');
  const title = kind === 'ra' ? `RA bill ${raNo || ''}` : 'Final payment certificate';
  const dateStr = d ? d.inv_date : new Date().toISOString().slice(0, 10);
  view.innerHTML = `<p class="crumbs"><a id="rcr">Invoices</a> / ${isNew ? 'New' : esc(d.inv_no)}</p>${pageHead(isNew ? (kind === 'ra' ? 'New RA bill ' + (raNo || '') : 'New final payment certificate') : `${esc(title)} - ${esc(d.inv_no)} ${wfBadge(d.status)}`, acts.join(''))}
    ${isNew ? '' : wfStepper([['draft', 'Draft'], ['submitted', 'Approval'], ['approved', 'Approved'], ['part_paid', 'Part paid'], ['paid', 'Paid']], d.status)}
    ${!isNew && d.handed_at ? `<p class="mute">Sent to Accounts by <b>${esc(d.handed_by_name)}</b> on ${esc(fmtWhen(d.handed_at))}${d.handover_note ? ' - ' + esc(d.handover_note) : ''}.</p>` : ''}
    <div class="pdgrid"><div>
      <div class="card"><div class="kv2"><div><label>Order</label><div class="ro"><b>${esc(base)}</b> ${doc ? esc(doc.doc_type) : ''}</div></div><div><label>Vendor</label><div class="ro">${esc(doc ? doc.vendor_name : '')}</div></div>
        <div><label>${kind === 'ra' ? 'Bill number' : 'Certificate number'}</label>${edit ? `<input id="rno" value="${esc(d ? d.inv_no : '')}">` : `<div class="ro">${esc(d.inv_no)}</div>`}</div>
        <div><label>Date</label>${edit ? `<input id="rdt" type="date" value="${esc(dateStr)}">` : `<div class="ro">${esc(poDate(d.inv_date))}</div>`}</div>
        ${kind === 'final' && !isWO && isNew ? '<div><label>Taxable amount</label><input id="rtx" type="number" min="0" step="any"></div><div><label>GST amount</label><input id="rgs" type="number" min="0" step="any"></div><div><label>Less deduction</label><input id="raoth" type="number" min="0" step="any"></div><div><label>Reason for deduction</label><input id="raon"></div>' : ''}
        ${kind === 'final' && !isWO && !isNew && edit ? `<div><label>Taxable amount</label><input id="rtx" type="number" min="0" step="any" value="${esc(d.taxable)}"></div><div><label>GST amount</label><input id="rgs" type="number" min="0" step="any" value="${esc(d.gst)}"></div><div><label>Less deduction</label><input id="raoth" type="number" min="0" step="any" value="${esc(d.other_amt)}"></div><div><label>Reason for deduction</label><input id="raon" value="${esc(d.other_note || '')}"></div>` : ''}
        ${kind === 'final' && isWO && edit ? `<div><label>Less deduction (optional)</label><input id="raoth" type="number" min="0" step="any" value="${d ? esc(d.other_amt) : ''}"></div><div><label>Reason for deduction</label><input id="raon" value="${esc(d ? d.other_note || '' : '')}"></div>` : ''}
        <div class="wide2"><label>Note</label>${edit ? `<textarea id="rnote" rows="2">${esc(d ? d.note || '' : '')}</textarea>` : `<div class="ro">${esc(d.note) || '-'}</div>`}</div></div></div>
      ${kind === 'ra' ? `<div class="card"><h3 style="margin-top:0">Work done (per item)</h3>${lineTable()}</div><div class="card" id="rasum">${sumBox()}</div>` : certHtml()}
      ${!isNew && pays.length ? `<div class="card"><h3 style="margin-top:0">Payments</h3><div class="tw"><table><thead><tr><th>Date</th><th class="num">Amount</th><th>Reference</th><th>By</th></tr></thead><tbody>${pays.map(p => `<tr><td>${esc(poDate(p.paid_on))}</td><td class="num">${poMoney(p.amount)}</td><td>${esc(p.ref)}</td><td>${esc(p.by_name)}</td></tr>`).join('')}</tbody></table></div><div class="trow grand"><span>Balance</span><b>${poMoney(bal)}</b></div></div>` : ''}
    </div><div>${kind === 'ra' && isWO && poCan('procurement', 'admin') && !isNew ? '' : ''}${kind === 'ra' && terms ? `<div class="card"><h3 style="margin-top:0">Terms</h3><div class="trow"><span>Retention</span><b>${esc(terms.retention_pct)}%</b></div>${terms.mobil_pct != null ? `<div class="trow"><span>Mobilisation recovery</span><b>${esc(terms.mobil_pct)}%</b></div>` : ''}${poCan('procurement', 'admin') ? '<button class="btn sec" id="rterms" style="margin-top:6px">Change for this order</button>' : ''}</div>` : ''}${isNew ? '' : sideBoxes}</div></div>`;
  $('#rcr').onclick = () => go('#/po/invoices');
  const upd = () => {
    document.querySelectorAll('#ralines tr[data-i]').forEach(tr => {
      const l = RA.lines[Number(tr.dataset.i)], q = numv(l.this_qty), prev = numv(l.prev_qty), rate = numv(l.rate), cum = prev + q;
      tr.querySelector('[data-c=cum]').textContent = poMoney0(cum); tr.querySelector('[data-c=bal]').textContent = poMoney0(numv(l.qty_ordered) - cum);
      tr.querySelector('[data-c=ta]').textContent = poMoney(q * rate); tr.querySelector('[data-c=ca]').textContent = poMoney(cum * rate);
      tr.querySelector('[data-c=bal]').style.color = cum > numv(l.qty_ordered) + 0.0001 ? '#b3261e' : '';
    });
    if (kind === 'ra' && edit) { const c = calc(); $('#ranet').textContent = m(c.net); $('#rag').textContent = m(c.gross); $('#rags').textContent = m(c.gs); $('#rar').textContent = '- ' + m(c.ret); const mo = $('#ramob'); if (mo && mo.value === '') mo.placeholder = 'auto ' + m(c.mob); }
  };
  if (kind === 'ra' && edit) {
    view.oninput = e => { const tr = e.target.closest('#ralines tr[data-i]'); if (tr && e.target.dataset.f) { RA.lines[Number(tr.dataset.i)][e.target.dataset.f] = e.target.value; upd(); } else if (['ramob', 'raoth'].includes(e.target.id)) upd(); };
    upd();
  }
  const docIdNow = isNew ? docId : d.document_id;
  const save = async () => {
    const h = { inv_no: mval('rno'), inv_date: mval('rdt'), note: mval('rnote'), other_amt: mval('raoth'), other_note: mval('raon') };
    if (kind === 'ra') {
      if (mval('ramob') !== '') h.mobil_amt = numv(mval('ramob'));
      return rpc('invoice_save_ra', { p_id: isNew ? null : d.id, p_doc: docIdNow, p_head: h, p_lines: RA.lines.filter(l => numv(l.this_qty) > 0).map(l => ({ item_key: l.item_key, this_qty: numv(l.this_qty) })) });
    }
    if (!isWO) { h.taxable = numv(mval('rtx')); h.gst = numv(mval('rgs')); }
    return rpc('invoice_save_final', { p_id: isNew ? null : d.id, p_doc: docIdNow, p_head: h });
  };
  on3('rsave', async () => { const nid = await save(); toast('Saved'); if (isNew) go('#/po/invoice/' + nid); else reload(); });
  on3('rsub', async () => { await save(); toast(submitMsg(await rpc('invoice_submit', { p_id: d.id }))); reload(); });
  on3('rhand', async () => modal({ title: 'Send to Accounts', save: 'Send', body: '<label>Note for Accounts (optional)</label><textarea id="hnote" rows="2"></textarea>', onSave: async () => { await rpc('invoice_handover', { p_id: d.id, p_note: mval('hnote') || null }); toast('Sent to Accounts'); reload(); } }));
  on3('rpay', async () => modal({ title: 'Record payment', body: `<p class="mute">Balance: ${poMoney(bal)}</p><label>Amount</label><input id="pam" type="number" min="0" step="any" value="${bal > 0 ? bal.toFixed(2) : ''}"><label>Date</label><input id="pdt" type="date" value="${new Date().toISOString().slice(0, 10)}"><label>Reference (UTR / cheque no)</label><input id="pref">`, save: 'Record',
    onSave: async () => { await rpc('invoice_pay', { p_id: d.id, p_amount: numv(mval('pam')), p_date: mval('pdt') || null, p_ref: mval('pref') }); }, after: () => { toast('Payment recorded'); reload(); } }));
  on3('rterms', async () => modal({ title: 'Retention and mobilisation for this order', save: 'Save', body: `<label>Retention %</label><input id="trp" type="number" min="0" max="100" step="any" value="${esc(terms.retention_pct)}"><label>Mobilisation recovery %</label><input id="tmp" type="number" min="0" max="100" step="any" value="${esc(terms.mobil_pct || 0)}"><p class="mute">Applies to bills you save from now on. Bills already submitted keep the percentage they were booked with. The company default is in Masters, PO settings.</p>`,
    onSave: async () => { await rpc('ra_terms_set', { p_base: base, p_ret: numv(mval('trp')), p_mob: numv(mval('tmp')) }); toast('Saved'); reload(); } }));
  if (!isNew) { flowRender('invoice', d.id, reload).catch(() => { }); evRender('invoice', d.id); poFilesBox('invoice', d.id, true); }
}

/* ---------- Accounts handover: outstanding and log ---------- */
const HO = { tab: 'out', project: '', sel: {} };
async function poHandover() {
  await poLoad();
  if (!poCan('procurement', 'admin')) { view.innerHTML = '<p>Page not available for your role.</p>'; return; }
  const rows = await rpc('handover_list', { p_project: HO.project || null });
  const out = rows.filter(r => !r.handed_at), log = rows.filter(r => r.handed_at);
  const kindName = r => r.kind === 'ra' ? 'RA bill ' + (r.ra_no || '') : r.kind === 'final' ? 'Final certificate' : r.kind === 'advance' ? 'Advance' : 'Bill';
  const list = HO.tab === 'out' ? out : log;
  view.innerHTML = `${pageHead('Accounts handover', HO.tab === 'out' && out.length ? '<button class="btn" id="hsend">Send selected to Accounts</button>' : '')}
    <p class="mute">Approved certificates and bills that are waiting to be sent to Accounts, and the log of what has been sent. Sending only records the date and who sent it.</p>
    <div class="filters"><select id="hproj"><option value="">All projects</option>${PO.projects.map(p => `<option value="${p.id}" ${p.id === HO.project ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></div>
    <div class="chips"><button class="chip ${HO.tab === 'out' ? 'on' : ''}" data-t="out">Outstanding <small>${out.length}</small></button><button class="chip ${HO.tab === 'log' ? 'on' : ''}" data-t="log">Log <small>${log.length}</small></button></div>
    ${list.length ? `<div class="tw"><table><thead><tr>${HO.tab === 'out' ? '<th></th>' : ''}<th>Project</th><th>Order</th><th>Document</th><th>Vendor</th><th>Date</th><th class="num">Amount</th>${HO.tab === 'out' ? '<th class="num">Days waiting</th>' : '<th>Sent</th><th>By</th><th>Note</th>'}</tr></thead><tbody>${list.map(r => `<tr class="clk" data-id="${r.invoice_id}">${HO.tab === 'out' ? `<td><input type="checkbox" data-sel="${r.invoice_id}" ${HO.sel[r.invoice_id] ? 'checked' : ''}></td>` : ''}<td>${esc(r.project_name)}</td><td class="nw">${esc(r.base_no)}</td><td>${esc(kindName(r))} - ${esc(r.inv_no)}</td><td>${esc(r.vendor_name)}</td><td class="nw">${esc(poDate(r.inv_date))}</td><td class="num">${poMoney(r.total)}</td>${HO.tab === 'out' ? `<td class="num">${esc(r.days_waiting)}</td>` : `<td class="nw">${esc(fmtWhen(r.handed_at))}</td><td>${esc(r.handed_by_name)}</td><td>${esc(r.handover_note || '')}</td>`}</tr>`).join('')}</tbody></table></div>` : `<p class="mute">${HO.tab === 'out' ? 'Nothing is waiting.' : 'Nothing has been sent yet.'}</p>`}`;
  $('#hproj').onchange = e => { HO.project = e.target.value; poHandover().catch(fail); };
  view.querySelectorAll('.chip[data-t]').forEach(c => { c.onclick = () => { HO.tab = c.dataset.t; poHandover().catch(fail); }; });
  view.onclick = e => {
    const cb = e.target.closest('[data-sel]'); if (cb) { HO.sel[cb.dataset.sel] = cb.checked; return; }
    const tr = e.target.closest('tr.clk'); if (tr && !e.target.closest('input')) go('#/po/invoice/' + tr.dataset.id);
  };
  on3('hsend', async () => {
    const ids = out.filter(r => HO.sel[r.invoice_id]).map(r => r.invoice_id);
    if (!ids.length) throw new Error('Tick the items to send.');
    modal({ title: `Send ${ids.length} to Accounts`, save: 'Send', body: '<label>Note for Accounts (optional)</label><textarea id="hnote" rows="2"></textarea>', onSave: async () => { await rpc('invoice_handover_many', { p_ids: ids, p_note: mval('hnote') || null }); HO.sel = {}; toast('Sent to Accounts'); poHandover().catch(fail); } });
  });
}

/* ---------- Inventory by property ---------- */
const INV = { prop: '' };
async function poStock() {
  await poLoad();
  const proc = poCan('procurement', 'admin');
  const [a, b] = await Promise.all([sb.from('po_stock').select('*').limit(5000), sb.from('po_stock_moves').select('*').order('at', { ascending: false }).limit(60)]);
  if (a.error) throw a.error; if (b.error) throw b.error;
  const items = PO.items.filter(i => i.active && !i.is_asset), byId = {}; PO.items.forEach(i => { byId[i.id] = i; });
  const props = S.props || [];
  if (!INV.prop && props[0]) INV.prop = props[0].id;
  const st = (a.data || []).filter(s => s.property_id === INV.prop);
  const stIds = new Set(st.map(s => s.item_id));
  const rows = st.map(s => ({ ...s, it: byId[s.item_id] || {} })).sort((x, y) => String(x.it.name).localeCompare(String(y.it.name)));
  const low = rows.filter(r => numv(r.min_qty) > 0 && numv(r.qty) <= numv(r.min_qty)).length;
  view.innerHTML = `${pageHead('Inventory', proc ? '<button class="btn" id="sadd">+ Set stock</button><button class="btn sec" id="smto">Material transfer</button>' : '<button class="btn sec" id="smto">Material transfer</button>')}
    <p class="mute">Stock of items that are not tracked as assets, by property. It goes up when an approved receipt names the property, and moves between properties through a material transfer (MTO). Items tracked as assets are in the Asset Manager.</p>
    <div class="filters"><select id="sprop">${props.map(p => `<option value="${p.id}" ${p.id === INV.prop ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>${low ? `<span class="badge po-void">${low} at or below minimum</span>` : ''}</div>
    ${rows.length ? `<div class="tw"><table><thead><tr><th>Item</th><th>Unit</th><th class="num">In stock</th><th class="num">Minimum</th><th></th></tr></thead><tbody>${rows.map(r => `<tr><td><b>${esc(r.it.name)}</b> <small class="mute">${esc(r.it.code || '')}</small></td><td>${esc(r.it.unit || '')}</td><td class="num" style="${numv(r.min_qty) > 0 && numv(r.qty) <= numv(r.min_qty) ? 'color:#b3261e;font-weight:600' : ''}">${poMoney0(r.qty)}</td><td class="num">${poMoney0(r.min_qty)}</td>
      <td class="nw"><button class="btn sec sm" data-iss="${r.item_id}">Issue</button>${proc ? ` <button class="btn sec sm" data-adj="${r.item_id}">Adjust</button>` : ''}</td></tr>`).join('')}</tbody></table></div>` : '<p class="mute">No stock recorded for this property yet.</p>'}
    <h3>Recent movements</h3>${(b.data || []).filter(x => x.property_id === INV.prop).length ? `<div class="tw"><table><thead><tr><th>When</th><th>Item</th><th>Type</th><th class="num">Qty</th><th>Reference</th><th>By</th></tr></thead><tbody>${(b.data || []).filter(x => x.property_id === INV.prop).map(x => `<tr><td class="nw">${esc(fmtWhen(x.at))}</td><td>${esc((byId[x.item_id] || {}).name)}</td><td>${esc(({ opening: 'Opening', adjust: 'Adjust', receipt: 'Receipt', mto_out: 'Transfer out', mto_in: 'Transfer in', issue: 'Issued' })[x.kind] || x.kind)}</td><td class="num">${poMoney0(x.qty)}</td><td>${esc(x.ref || x.note || '')}</td><td>${esc(x.by_name)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="mute">None yet.</p>'}`;
  $('#sprop').onchange = e => { INV.prop = e.target.value; poStock().catch(fail); };
  on3('smto', async () => go('#/po/mtos'));
  const itemSel = () => `<label>Item</label><select id="sit">${items.map(i => `<option value="${i.id}">${esc(i.name)}${stIds.has(i.id) ? '' : ''}</option>`).join('')}</select>`;
  const setDlg = (id) => {
    const cur = id ? rows.find(r => r.item_id === id) : null;
    modal({ title: id ? 'Adjust stock' : 'Set stock', save: 'Save', body: `${id ? `<p><b>${esc(cur.it.name)}</b></p><input type="hidden" id="sit" value="${id}">` : itemSel()}<label>Quantity in stock</label><input id="sq" type="number" min="0" step="any" value="${cur ? esc(cur.qty) : ''}"><label>Minimum level (for the low-stock mark)</label><input id="smin" type="number" min="0" step="any" value="${cur ? esc(cur.min_qty) : ''}"><label>Note</label><input id="snote" placeholder="Opening stock, count correction">`,
      onSave: async () => { await rpc('stock_set', { p_prop: INV.prop, p_item: mval('sit'), p_qty: numv(mval('sq')), p_min: numv(mval('smin')), p_note: mval('snote') || null }); toast('Saved'); poStock().catch(fail); } });
  };
  on3('sadd', async () => setDlg(null));
  view.onclick = e => {
    const i = e.target.closest('[data-iss]'), j = e.target.closest('[data-adj]');
    if (j) setDlg(j.dataset.adj);
    if (i) { const r = rows.find(x => x.item_id === i.dataset.iss); modal({ title: 'Issue from stock', save: 'Issue', body: `<p><b>${esc(r.it.name)}</b> - ${poMoney0(r.qty)} in stock</p><label>Quantity issued</label><input id="iq" type="number" min="0" step="any"><label>Note (where or for what)</label><input id="inote">`, onSave: async () => { await rpc('stock_issue', { p_prop: INV.prop, p_item: i.dataset.iss, p_qty: numv(mval('iq')), p_note: mval('inote') || null }); toast('Issued'); poStock().catch(fail); } }); }
  };
}

/* ---------- Material transfer (MTO) ---------- */
async function poMtos() {
  return wfList({ key: 'mto', title: 'Material transfer (MTO)', hint: 'Move stock from one property to another. Stock leaves and arrives when the transfer is approved.', table: 'po_mtos',
    open: ['draft', 'submitted'], statuses: ['draft', 'submitted', 'approved'], route: '#/po/mto/', newBtn: '+ New transfer', empty: 'No transfers yet.',
    cols: [['Number', r => `<b>${esc(r.mto_no)}</b>`, 'nw', 1], ['From', r => propName(r.from_property)], ['To', r => propName(r.to_property)], ['Entered by', r => r.created_by_name || ''], ['Status', r => wfBadge(r.status), '', 1]],
    onNew: async () => { go('#/po/mto/' + await rpc('mto_save', { p_id: null, p_head: {}, p_lines: [] })); } });
}
const MT = { lines: [] };
async function poMto(id) {
  await poLoad();
  const [a, b, s] = await Promise.all([sb.from('po_mtos').select('*').eq('id', id).maybeSingle(), sb.from('po_mto_lines').select('*').eq('mto_id', id), sb.from('po_stock').select('*').limit(5000)]);
  if (a.error) throw a.error; if (b.error) throw b.error;
  const d = a.data; if (!d) { view.innerHTML = '<div class="card">Transfer not found.</div>'; return; }
  MT.lines = (b.data || []).map(l => ({ item_id: l.item_id, qty: l.qty }));
  const edit = d.status === 'draft' && (poCan('procurement', 'admin') || d.created_by === S.userId), reload = () => poMto(id).catch(fail);
  const items = PO.items.filter(i => i.active && !i.is_asset), byId = {}; PO.items.forEach(i => { byId[i.id] = i; });
  const props = S.props || [];
  const stockOf = (prop, item) => { const r = (s.data || []).find(x => x.property_id === prop && x.item_id === item); return r ? numv(r.qty) : 0; };
  const drawLines = () => {
    const from = edit ? mval('mfrom') : d.from_property;
    $('#mlines').innerHTML = MT.lines.map((l, i) => `<tr data-i="${i}"><td>${edit ? `<select data-f="item_id"><option value="">Choose</option>${items.map(it => `<option value="${it.id}" ${it.id === l.item_id ? 'selected' : ''}>${esc(it.name)}</option>`).join('')}</select>` : esc((byId[l.item_id] || {}).name)}</td>
      <td>${esc((byId[l.item_id] || {}).unit || '')}</td><td class="num">${l.item_id ? poMoney0(stockOf(from, l.item_id)) : ''}</td><td class="num">${edit ? `<input class="num" data-f="qty" type="number" min="0" step="any" value="${esc(l.qty)}" style="width:90px">` : poMoney0(l.qty)}</td>${edit ? `<td><button class="btn sec sm" data-del="${i}">x</button></td>` : ''}</tr>`).join('');
  };
  view.innerHTML = `<p class="crumbs"><a id="mcr">Material transfers</a> / ${esc(d.mto_no)}</p>${pageHead(`${esc(d.mto_no)} ${wfBadge(d.status)}`, edit ? '<button class="btn sec" id="msave">Save</button><button class="btn" id="msub">Submit for approval</button>' : '')}
    ${wfStepper([['draft', 'Draft'], ['submitted', 'Approval'], ['approved', 'Transferred']], d.status)}
    <div class="pdgrid"><div><div class="card"><div class="kv2"><div><label>From property</label>${edit ? `<select id="mfrom"><option value="">Choose</option>${props.map(p => `<option value="${p.id}" ${p.id === d.from_property ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>` : `<div class="ro">${esc(propName(d.from_property))}</div>`}</div>
      <div><label>To property</label>${edit ? `<select id="mto"><option value="">Choose</option>${props.map(p => `<option value="${p.id}" ${p.id === d.to_property ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>` : `<div class="ro">${esc(propName(d.to_property))}</div>`}</div>
      <div class="wide2"><label>Note</label>${edit ? `<textarea id="mnote" rows="2">${esc(d.note || '')}</textarea>` : `<div class="ro">${esc(d.note) || '-'}</div>`}</div></div></div>
      <div class="card"><h3 style="margin-top:0">Items</h3><div class="tw"><table><thead><tr><th>Item</th><th>Unit</th><th class="num">In stock at sender</th><th class="num">Move qty</th>${edit ? '<th></th>' : ''}</tr></thead><tbody id="mlines"></tbody></table></div>${edit ? '<button class="btn sec" id="madd" style="margin-top:6px">+ Add item</button>' : ''}</div>
    </div><div>${sideBoxes}</div></div>`;
  drawLines();
  $('#mcr').onclick = () => go('#/po/mtos');
  if (edit) {
    view.oninput = e => { const tr = e.target.closest('#mlines tr[data-i]'); if (tr && e.target.dataset.f === 'qty') MT.lines[Number(tr.dataset.i)].qty = e.target.value; };
    view.onchange = e => { const tr = e.target.closest('#mlines tr[data-i]'); if (tr && e.target.dataset.f === 'item_id') { MT.lines[Number(tr.dataset.i)].item_id = e.target.value; drawLines(); } if (e.target.id === 'mfrom') drawLines(); };
    view.onclick = e => { const x = e.target.closest('[data-del]'); if (x) { MT.lines.splice(Number(x.dataset.del), 1); drawLines(); } };
    on3('madd', async () => { MT.lines.push({ item_id: '', qty: '' }); drawLines(); });
    const save = () => rpc('mto_save', { p_id: d.id, p_head: { from_property: mval('mfrom'), to_property: mval('mto'), note: mval('mnote') }, p_lines: MT.lines.filter(l => l.item_id && numv(l.qty) > 0).map(l => ({ item_id: l.item_id, qty: numv(l.qty) })) });
    on3('msave', async () => { await save(); toast('Saved'); reload(); });
    on3('msub', async () => { await save(); toast(submitMsg(await rpc('mto_submit', { p_id: d.id }))); reload(); });
  }
  flowRender('mto', d.id, reload).catch(() => { }); evRender('mto', d.id);
}
