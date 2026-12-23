/* PO / WO module - part 5 (Release 3): RA bill and final certificate, attached files, inventory and material transfer (MTO). */

/* ---------- attached files (any record) ---------- */
/* opt.title / opt.empty change the wording; opt.readOnly hides Remove (used to show the indent's files on the RFQ). */
async function poFilesBox(entity, id, canAdd, opt = {}) {
  const box = $('#filesbox'); if (!box) return;
  const { data, error } = await sb.from('po_files').select('*').eq('entity', entity).eq('entity_id', id).order('at');
  if (error) { box.innerHTML = ''; return; }
  const rows = data || [];
  box.innerHTML = `<div class="card"><h3 style="margin-top:0">${esc(opt.title || 'Files')}</h3>${rows.length ? rows.map(f => `<div class="trow"><span><a href="#" data-fview="${esc(f.path)}">${esc(f.label)}</a> <small class="mute">${esc(f.by_name || '')} ${esc(fmtWhen(f.at))}</small></span>${opt.readOnly ? '' : `<button class="btn sec sm" data-fdel="${f.id}">Remove</button>`}</div>`).join('') : `<p class="mute">${esc(opt.empty || 'No files yet. Add measurement sheets, photos, signed copies or completion papers.')}</p>`}
    ${canAdd ? '<label>Add a file</label><input id="flabel" placeholder="What is it (for example Measurement sheet)"><input type="file" id="ffile" accept=".pdf,.jpg,.jpeg,.png,.xlsx,.xls,.docx,.doc,.dwg"><button class="btn sec" id="fadd" style="margin-top:6px">Upload</button>' : ''}</div>`;
  box.onclick = async e => {
    const v = e.target.closest('[data-fview]'), d = e.target.closest('[data-fdel]');
    try {
      if (v) { e.preventDefault(); if (/^https?:/.test(v.dataset.fview)) { window.open(v.dataset.fview, '_blank', 'noopener'); return; } const w = window.open('', '_blank'); const r = await sb.storage.from('po-files').createSignedUrl(v.dataset.fview, 300); if (r.error) { if (w) w.close(); throw r.error; } w.location = r.data.signedUrl; }
      if (d) { await rpc('po_file_remove', { p_id: d.dataset.fdel }); toast('Removed'); poFilesBox(entity, id, canAdd, opt); }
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
      toast('Uploaded'); poFilesBox(entity, id, canAdd, opt);
    } catch (er) { fail(er); }
  };
}

/* ---------- RA bill and final certificate ---------- */
const RA = { lines: [], prep: null };
// quantity received (approved) and not yet billed on earlier RA bills, never more than the order balance
// with an advance booked on the order the recovery is worked out by the system and cannot be typed over
const advLockedFor = a => !!a && numv(a.advance) > 0;
const fromRecv = l => { const q = Math.min(numv(l.recv_qty) - numv(l.prev_qty), numv(l.qty_ordered) - numv(l.prev_qty)); return q > 0.0001 ? String(Math.round(q * 10000) / 10000) : ''; };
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
  let lines = [], terms = null, raNo = d ? d.ra_no : null, adv = null;
    const advLocked = () => advLockedFor(adv);
  if (kind === 'ra') {
    if (edit) {
      const prep = await rpc('ra_prepare', isNew ? { p_doc: docId } : { p_doc: d.document_id, p_exclude: d.id });
      adv = prep.adv; terms = prep.terms; raNo = raNo || prep.ra_no; const cur = {};
      if (!isNew) { const r = await sb.from('po_invoice_lines').select('*').eq('invoice_id', d.id); (r.data || []).forEach(x => { cur[x.item_key] = x.this_qty; }); }
      lines = prep.lines.map(l => ({ ...l, this_qty: cur[l.item_key] != null ? cur[l.item_key] : (isNew ? fromRecv(l) : '') }));
    } else {
      const r = await sb.from('po_invoice_lines').select('*').eq('invoice_id', d.id).order('line_no'); if (r.error) throw r.error;
      lines = (r.data || []).map(l => ({ ...l }));
      terms = { retention_pct: d.retention_pct };
    }
  }
  RA.lines = lines;
  const dm = doc ? ((await sb.from('po_documents').select('gst_mode,import_note').eq('id', doc.id).maybeSingle()).data || {}) : {};
  // PO final certificate: pre-fill from received work that is not yet billed (same figures the plain bill page uses)
  const mtc = base ? await rpc('po_match', { p_base: base }).catch(() => null) : null;
  const fm = isNew && kind === 'final' && !isWO ? mtc : null;
  const fpre = fm && numv(fm.unbilled_taxable) + numv(fm.unbilled_gst) > 0.004 ? { tx: numv(fm.unbilled_taxable).toFixed(2), gs: numv(fm.unbilled_gst).toFixed(2) } : null;
  const f = doc ? (dm.gst_mode === 'none' || (!dm.gst_mode && !dm.import_note) ? 0 : 1) : 1;
  const calc = () => {
    let gross = 0, gs = 0; RA.lines.forEach(l => { const q = numv(l.this_qty), a = q * numv(l.rate); gross += a; gs += a * numv(l.gst) / 100 * f; });
    const rp = numv(terms && terms.retention_pct), mp = numv(terms && terms.mobil_pct);
    const ret = Math.round(gross * rp) / 100;
    const mobIn = $('#ramob'), dfl = adv ? advPro(adv.advance, adv.recovered, adv.ordered, adv.billed_before, gross + gs) : null, mob = advLocked() ? (dfl || 0) : mobIn && mobIn.value !== '' ? numv(mobIn.value) : (dfl != null ? dfl : Math.round(gross * mp) / 100), oth = numv(mval('raoth'));
    return { gross, gs, ret, mob, oth, net: gross + gs - ret - mob - oth };
  };
  const m = x => poMoney(Math.round(x * 100) / 100);
  const lineTable = () => {
    const rows = RA.lines.map((l, i) => {
      const q = numv(l.this_qty), prev = numv(l.prev_qty), cum = prev + q, rate = numv(l.rate);
      return `<tr data-i="${i}"><td>${esc(l.item_name)}</td><td>${esc(l.unit || '')}</td><td class="num">${poMoney0(l.qty_ordered)}</td><td class="num">${poMoney(rate)}</td>${edit ? `<td class="num">${poMoney0(l.recv_qty)}</td>` : ''}
        <td class="num">${poMoney0(prev)}</td><td class="num">${edit ? `<input class="num" data-f="this_qty" type="number" min="0" step="any" value="${esc(l.this_qty)}" style="width:90px">` : poMoney0(q)}</td>
        <td class="num" data-c="cum">${poMoney0(cum)}</td><td class="num" data-c="bal">${poMoney0(numv(l.qty_ordered) - cum)}</td>
        <td class="num" data-c="pa">${poMoney(prev * rate)}</td><td class="num" data-c="ta">${poMoney(q * rate)}</td><td class="num" data-c="ca">${poMoney(cum * rate)}</td></tr>`;
    }).join('');
    return `<div class="tw"><table><thead><tr><th>Item</th><th>Unit</th><th class="num">Ordered</th><th class="num">Rate</th>${edit ? '<th class="num">Received</th>' : ''}<th class="num">Previous qty</th><th class="num">This bill qty</th><th class="num">Cumulative qty</th><th class="num">Balance qty</th><th class="num">Previous amount</th><th class="num">This bill amount</th><th class="num">Cumulative amount</th></tr></thead><tbody id="ralines">${rows}</tbody></table></div>`;
  };
  const sumBox = () => {
    if (kind === 'final') return '';
    const c = edit ? calc() : { gross: numv(d.work_amt), gs: numv(d.gst), ret: numv(d.retention_amt), mob: numv(d.mobil_amt), oth: numv(d.other_amt), net: numv(d.total) };
    const rp = numv(terms && terms.retention_pct);
    const advBox = edit && adv && numv(adv.advance) > 0 ? `<div class="trow"><span>Advance paid on this order</span><b>${m(numv(adv.advance))}</b></div><div class="trow"><span>Recovered on earlier bills</span><b>${m(numv(adv.recovered))}</b></div><div class="trow"><span>Left to recover after this bill</span><b id="raadvleft">${m(numv(adv.advance) - numv(adv.recovered) - c.mob)}</b></div><p class="mute">The advance is recovered by the system, pro-rata to the order value. The last bill takes what is left. It cannot be changed here.</p><hr>` : '';
    return `${advBox}<div class="trow"><span>Work done this bill</span><b id="rag">${m(c.gross)}</b></div><div class="trow"><span>GST</span><b id="rags">${m(c.gs)}</b></div>
      <div class="trow"><span>Less retention (${rp}%)</span><b id="rar">${m(c.ret)}</b></div>
      <div class="trow"><span>Less advance / mobilisation recovered</span>${edit ? (advLocked() ? `<b id="ramobv">- ${m(c.mob)}</b>` : `<span><input id="ramob" type="number" min="0" step="any" value="${d ? esc(d.mobil_amt) : ''}" placeholder="auto" style="width:150px"></span>`) : `<b>- ${m(c.mob)}</b>`}</div>
      <div class="trow"><span>Less other deduction</span>${edit ? `<span><input id="raoth" type="number" min="0" step="any" value="${d ? esc(d.other_amt) : ''}" style="width:110px"></span>` : `<b>- ${m(c.oth)}</b>`}</div>
      <div class="trow"><span>Reason for other deduction</span>${edit ? `<input id="raon" value="${esc(d ? d.other_note || '' : '')}">` : `<span>${esc(d.other_note || '-')}</span>`}</div>
      <div class="trow grand"><span>Net payable</span><b id="ranet">${m(c.net)}</b></div>`;
  };
  const cert = d && d.cert ? d.cert : null;
  const certHtml = () => {
    if (kind !== 'final') return '';
    if (isNew) return isWO ? '<p class="mute">The certificate is calculated from the approved and submitted RA bills for this work order: it releases the retention held. Save to see the figures.</p>'
      : `<p class="mute">${fpre ? 'The amounts are filled from approved receipts that are not yet billed. Change them if the final certificate differs.' : 'For a purchase order, enter the amounts. Add the reason for any deduction.'}</p>`;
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
  if (!isNew) acts.unshift('<button class="btn" id="rprint">Print / Save as PDF</button>');
  if (edit) acts.push(`<button class="btn sec" id="rsave">Save</button>${isNew ? '' : '<button class="btn" id="rsub">Submit for approval</button>'}`);
  if (!isNew && poCan('procurement', 'admin') && ['approved', 'part_paid'].includes(d.status)) acts.push(`<button class="btn sec" id="rhand">${d.status === 'part_paid' ? 'Send link for balance' : d.handed_at ? 'Send to Accounts again' : 'Send to Accounts'}</button>`);
  if (!isNew && poCan('procurement', 'admin') && ['approved', 'part_paid'].includes(d.status)) acts.push('<button class="btn" id="rpay">Record payment</button>');
  const title = kind === 'ra' ? `RA bill ${raNo || ''}` : 'Final payment certificate';
  const dateStr = d ? d.inv_date : new Date().toISOString().slice(0, 10);
  view.innerHTML = `<p class="crumbs"><a id="rcr">Invoices</a> / ${isNew ? 'New' : esc(d.inv_no)}</p>${pageHead(isNew ? (kind === 'ra' ? 'New RA bill ' + (raNo || '') : 'New final payment certificate') : `${esc(title)} - ${esc(d.inv_no)} ${wfBadge(d.status)}`, acts.join(''))}
    ${isNew ? '' : wfStepper([['draft', 'Draft'], ['submitted', 'Approval'], ['approved', 'Approved'], ['part_paid', 'Part paid'], ['paid', 'Paid']], d.status)}
    ${!isNew && d.handed_at ? `<p class="mute">Sent to Accounts by <b>${esc(d.handed_by_name)}</b> on ${esc(fmtWhen(d.handed_at))}${d.handover_note ? ' - ' + esc(d.handover_note) : ''}.</p>` : ''}
    <div class="pdgrid"><div>
      <div class="card"><div class="kv2"><div><label>Order</label><div class="ro"><b>${esc(base)}</b> ${doc ? esc(doc.doc_type) : ''}</div></div><div><label>Vendor</label><div class="ro">${esc(doc ? doc.vendor_name : '')}</div></div>
        ${isNew ? `<div><label>Kind</label><select id="rkind"><option value="bill">Bill (against receipt)</option><option value="advance">Advance</option>${isWO ? `<option value="ra" ${kind === 'ra' ? 'selected' : ''}>RA bill (running account)</option>` : ''}<option value="final" ${kind === 'final' ? 'selected' : ''}>Final payment certificate</option></select></div>` : ''}
        <div><label>${kind === 'ra' ? 'Bill number' : 'Certificate number'}</label>${edit ? `<input id="rno" value="${esc(d ? d.inv_no : '')}">` : `<div class="ro">${esc(d.inv_no)}</div>`}</div>
        <div><label>Date</label>${edit ? `<input id="rdt" type="date" value="${esc(dateStr)}">` : `<div class="ro">${esc(poDate(d.inv_date))}</div>`}</div>
        ${kind === 'final' && !isWO && isNew ? `<div><label>Taxable amount</label><input id="rtx" type="number" min="0" step="any" value="${fpre ? fpre.tx : ''}"></div><div><label>GST amount</label><input id="rgs" type="number" min="0" step="any" value="${fpre ? fpre.gs : ''}"></div><div><label>Less deduction</label><input id="raoth" type="number" min="0" step="any"></div><div><label>Reason for deduction</label><input id="raon"></div>` : ''}
        ${kind === 'final' && !isWO && !isNew && edit ? `<div><label>Taxable amount</label><input id="rtx" type="number" min="0" step="any" value="${esc(d.taxable)}"></div><div><label>GST amount</label><input id="rgs" type="number" min="0" step="any" value="${esc(d.gst)}"></div><div><label>Less deduction</label><input id="raoth" type="number" min="0" step="any" value="${esc(d.other_amt)}"></div><div><label>Reason for deduction</label><input id="raon" value="${esc(d.other_note || '')}"></div>` : ''}
        ${kind === 'final' && isWO && edit ? `<div><label>Less deduction (optional)</label><input id="raoth" type="number" min="0" step="any" value="${d ? esc(d.other_amt) : ''}"></div><div><label>Reason for deduction</label><input id="raon" value="${esc(d ? d.other_note || '' : '')}"></div>` : ''}
        <div class="wide2"><label>Note</label>${edit ? `<textarea id="rnote" rows="2">${esc(d ? d.note || '' : '')}</textarea>` : `<div class="ro">${esc(d.note) || '-'}</div>`}</div></div></div>
      ${kind === 'ra' ? `<div class="card"><h3 style="margin-top:0">Work done (per item)</h3>${edit ? '<p class="mute">Quantities are filled from approved receipts that are not yet billed. Change them if this bill covers less.</p><p><button class="btn sec" id="rafill" type="button">Fill again from Receive</button></p>' : ''}${lineTable()}</div><div class="card" id="rasum">${sumBox()}</div>` : certHtml()}
      ${!isNew && pays.length ? `<div class="card"><h3 style="margin-top:0">Payments</h3><div class="tw"><table><thead><tr><th>Date</th><th class="num">Amount</th><th>Reference</th><th>By</th></tr></thead><tbody>${pays.map(p => `<tr><td>${esc(poDate(p.paid_on))}</td><td class="num">${poMoney(p.amount)}</td><td>${esc(p.ref)}</td><td>${esc(p.by_name)}</td></tr>`).join('')}</tbody></table></div><div class="trow grand"><span>Balance</span><b>${poMoney(bal)}</b></div></div>` : ''}
    </div><div>${poMatchCardHtml(mtc)}${kind === 'ra' && isWO && poCan('procurement', 'admin') && !isNew ? '' : ''}${kind === 'ra' && terms ? `<div class="card"><h3 style="margin-top:0">Terms</h3><div class="trow"><span>Retention</span><b>${esc(terms.retention_pct)}%</b></div>${terms.mobil_pct != null ? `<div class="trow"><span>Mobilisation recovery</span><b>${esc(terms.mobil_pct)}%</b></div>` : ''}${poCan('procurement', 'admin') ? '<button class="btn sec" id="rterms" style="margin-top:6px">Change for this order</button>' : ''}</div>` : ''}${isNew ? '' : sideBoxes}</div></div>`;
  $('#rcr').onclick = () => go('#/po/invoices');
  if (isNew && $('#rkind')) $('#rkind').onchange = e => { const k = e.target.value; if (k === 'ra') go('#/po/invoice/newra-' + docId); else if (k === 'final') go('#/po/invoice/newfin-' + docId); else { window.POINV_KIND = k; go('#/po/invoice/new-' + docId); } };
  const upd = () => {
    document.querySelectorAll('#ralines tr[data-i]').forEach(tr => {
      const l = RA.lines[Number(tr.dataset.i)], q = numv(l.this_qty), prev = numv(l.prev_qty), rate = numv(l.rate), cum = prev + q;
      tr.querySelector('[data-c=cum]').textContent = poMoney0(cum); tr.querySelector('[data-c=bal]').textContent = poMoney0(numv(l.qty_ordered) - cum);
      tr.querySelector('[data-c=ta]').textContent = poMoney(q * rate); tr.querySelector('[data-c=ca]').textContent = poMoney(cum * rate);
      tr.querySelector('[data-c=bal]').style.color = cum > numv(l.qty_ordered) + 0.0001 ? '#b3261e' : '';
    });
    if (kind === 'ra' && edit) { const c = calc(); $('#ranet').textContent = m(c.net); $('#rag').textContent = m(c.gross); $('#rags').textContent = m(c.gs); $('#rar').textContent = '- ' + m(c.ret); const mo = $('#ramob'); if (mo && mo.value === '') mo.placeholder = 'auto ' + m(c.mob); const mv = $('#ramobv'); if (mv) mv.textContent = '- ' + m(c.mob); const al = $('#raadvleft'); if (al && adv) al.textContent = m(numv(adv.advance) - numv(adv.recovered) - c.mob); }
  };
  if (kind === 'ra' && edit) {
    view.oninput = e => { const tr = e.target.closest('#ralines tr[data-i]'); if (tr && e.target.dataset.f) { RA.lines[Number(tr.dataset.i)][e.target.dataset.f] = e.target.value; upd(); } else if (['ramob', 'raoth'].includes(e.target.id)) upd(); };
    upd();
  }
  const docIdNow = isNew ? docId : d.document_id;
  const save = async () => {
    const h = { inv_no: mval('rno'), inv_date: mval('rdt'), note: mval('rnote'), other_amt: mval('raoth'), other_note: mval('raon') };
    if (kind === 'ra') {
      h.mobil_amt = !advLocked() && mval('ramob') !== '' ? numv(mval('ramob')) : calc().mob;
      return rpc('invoice_save_ra', { p_id: isNew ? null : d.id, p_doc: docIdNow, p_head: h, p_lines: RA.lines.filter(l => numv(l.this_qty) > 0).map(l => ({ item_key: l.item_key, this_qty: numv(l.this_qty) })) });
    }
    if (!isWO) { h.taxable = numv(mval('rtx')); h.gst = numv(mval('rgs')); }
    return rpc('invoice_save_final', { p_id: isNew ? null : d.id, p_doc: docIdNow, p_head: h });
  };
  on3('rafill', async () => { RA.lines.forEach(l => { l.this_qty = fromRecv(l); }); document.querySelectorAll('#ralines tr[data-i]').forEach(tr => { const inp = tr.querySelector('[data-f=this_qty]'); if (inp) inp.value = RA.lines[Number(tr.dataset.i)].this_qty; }); upd(); });
  on3('rprint', async () => go('#/po/raprint/' + d.id));
  on3('rsave', async () => { const nid = await save(); toast('Saved'); if (isNew) go('#/po/invoice/' + nid); else reload(); });
  on3('rsub', async () => { await save(); toast(submitMsg(await rpc('invoice_submit', { p_id: d.id }))); reload(); });
  on3('rhand', async () => accSend([d.id], reload));
  on3('rpay', async () => modal({ title: 'Record payment', body: `<p class="mute">Balance: ${poMoney(bal)}</p><label>Amount</label><input id="pam" type="number" min="0" step="any" value="${bal > 0 ? bal.toFixed(2) : ''}"><label>Date</label><input id="pdt" type="date" value="${new Date().toISOString().slice(0, 10)}"><label>Reference (UTR / cheque no)</label><input id="pref">`, save: 'Record',
    onSave: async () => { await rpc('invoice_pay', { p_id: d.id, p_amount: numv(mval('pam')), p_date: mval('pdt') || null, p_ref: mval('pref') }); }, after: () => { toast('Payment recorded'); reload(); } }));
  on3('rterms', async () => modal({ title: 'Retention and mobilisation for this order', save: 'Save', body: `<label>Retention %</label><input id="trp" type="number" min="0" max="100" step="any" value="${esc(terms.retention_pct)}"><label>Mobilisation recovery %</label><input id="tmp" type="number" min="0" max="100" step="any" value="${esc(terms.mobil_pct || 0)}"><p class="mute">Applies to bills you save from now on. Bills already submitted keep the percentage they were booked with. The company default is in Masters, PO settings.</p>`,
    onSave: async () => { await rpc('ra_terms_set', { p_base: base, p_ret: numv(mval('trp')), p_mob: numv(mval('tmp')) }); toast('Saved'); reload(); } }));
  if (!isNew) { flowRender('invoice', d.id, reload).catch(() => { }); evRender('invoice', d.id); poFilesBox('invoice', d.id, true); accLinkNote(d).catch(() => { }); }
}

/* ---------- Inventory: every asset and every stock item ---------- */
const INV = { prop: '', kind: 'all', q: '', page: 0, off: false };
const INV_PAGE = 50;
/* set or adjust the stock of one item in one project; used by Inventory and Add asset/stock */
async function stockSetDialog(prop, itemId, after) {
  await poLoad();
  const items = PO.items.filter(i => i.active && !i.is_asset), props = S.props || [];
  const cur = itemId ? (await sb.from('po_stock').select('*').eq('property_id', prop).eq('item_id', itemId).maybeSingle()).data : null, it = itemId ? PO.items.find(i => i.id === itemId) : null;
  modal({ title: itemId ? 'Adjust stock' : 'Add stock', save: 'Save', body: `${itemId ? `<p><b>${esc((it || {}).name)}</b> at ${esc(propName(prop))}</p><input type="hidden" id="sit" value="${itemId}"><input type="hidden" id="spr" value="${prop}">`
      : `<label>Project</label><select id="spr"><option value="">Choose project</option>${props.map(p => `<option value="${p.id}" ${p.id === (prop && prop !== '__none' ? prop : '') ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select><label>Item</label><select id="sit"><option value="">Choose item</option>${items.map(i => `<option value="${i.id}">${esc(i.name)}</option>`).join('')}</select>`}
    <label>Quantity in stock</label><input id="sq" type="number" min="0" step="any" value="${cur ? esc(cur.qty) : ''}"><label>Minimum level (for the low-stock mark)</label><input id="smin" type="number" min="0" step="any" value="${cur ? esc(cur.min_qty) : ''}"><label>Note</label><input id="snote" placeholder="Opening stock, count correction">`,
    onSave: async () => { if (!mval('spr') || !mval('sit')) throw new Error('Choose a project and an item.'); await rpc('stock_set', { p_prop: mval('spr'), p_item: mval('sit'), p_qty: numv(mval('sq')), p_min: numv(mval('smin')), p_note: mval('snote') || null }); toast('Saved'); if (after) after(); } });
}
function lifeOf(a, moving) {
  if (!a.active) return ['Discarded', 'po-void'];
  if (moving) return ['In transfer', 'wf-submitted'];
  if (!a.property_id) return ['Not installed', ''];
  return a.in_store ? ['In store', ''] : ['Installed', 'wf-approved'];
}
async function poStock() {
  await poLoad();
  const proc = poCan('procurement', 'admin'), props = S.props || [], byId = {}; PO.items.forEach(i => { byId[i.id] = i; });
  const showS = INV.kind !== 'assets', showA = INV.kind !== 'stock', pf = INV.prop && INV.prop !== '__none' ? INV.prop : '';
  const t = INV.q.trim(), tn = t.match(/^(?:ast-?)?0*(\d+)$/i), w = tn ? '' : t.replace(/[,()%*]/g, ' ').trim();
  let rows = [], moves = [], assets = [], total = 0, low = 0, moving = new Set();
  if (showS) {
    const [a, b] = await Promise.all([sb.from('po_stock').select('*').limit(5000), sb.from('po_stock_moves').select('*').order('at', { ascending: false }).limit(200)]);
    if (a.error) throw a.error; if (b.error) throw b.error;
    rows = (a.data || []).filter(s => INV.prop !== '__none' && (!pf || s.property_id === pf)).map(s => ({ ...s, it: byId[s.item_id] || {} })).filter(r => !t || (tn ? false : String(r.it.name || '').toLowerCase().includes(w.toLowerCase()) || String(r.it.code || '').toLowerCase().includes(w.toLowerCase())))
      .sort((x, y) => String(x.it.name).localeCompare(String(y.it.name)) || propName(x.property_id).localeCompare(propName(y.property_id)));
    low = rows.filter(r => numv(r.min_qty) > 0 && numv(r.qty) <= numv(r.min_qty)).length;
    moves = (b.data || []).filter(x => !pf || x.property_id === pf).slice(0, 30);
  }
  if (showA) {
    let q = sb.from('assets').select('*', { count: 'exact' }).eq('active', !INV.off);
    if (INV.prop === '__none') q = q.is('property_id', null); else if (pf) q = q.eq('property_id', pf);
    if (tn) q = q.eq('tag_no', Number(tn[1])); else if (w) q = q.or(`item_type.ilike.%${w}%,name.ilike.%${w}%,description.ilike.%${w}%,vendor.ilike.%${w}%`);
    const from = INV.page * INV_PAGE, r = await q.order('tag_no').range(from, from + INV_PAGE - 1); if (r.error) throw r.error;
    assets = r.data || []; total = r.count || 0;
    if (assets.length) { try { const m = await sb.from('po_mto_lines').select('asset_id, po_mtos!inner(status)').in('asset_id', assets.map(x => x.id)).eq('po_mtos.status', 'submitted'); (m.data || []).forEach(x => moving.add(x.asset_id)); } catch (e) { } }
  }
  const from = INV.page * INV_PAGE;
  view.innerHTML = `${pageHead('Inventory', proc ? '<button class="btn" id="sadd">+ Add stock</button>' : '')}
    <p class="mute">Everything you hold, assets and stock. Assets are tracked one by one by tag; stock is tracked by quantity per project. To add items use Add asset/stock, and to move them use Transfer.</p>
    <div class="filters"><select id="sprop"><option value="">All projects</option><option value="__none" ${INV.prop === '__none' ? 'selected' : ''}>Not placed in a project</option>${props.map(p => `<option value="${p.id}" ${p.id === INV.prop ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>
      <select id="skind"><option value="all" ${INV.kind === 'all' ? 'selected' : ''}>Assets and stock</option><option value="assets" ${INV.kind === 'assets' ? 'selected' : ''}>Assets only</option><option value="stock" ${INV.kind === 'stock' ? 'selected' : ''}>Stock only</option></select>
      <input id="sq2" value="${esc(INV.q)}" placeholder="Search tag, item, description" style="max-width:260px">${showA && proc ? `<label class="chk"><input type="checkbox" id="soff" ${INV.off ? 'checked' : ''}> Show discarded assets</label>` : ''}${low ? `<span class="badge po-void">${low} stock item(s) at or below minimum</span>` : ''}</div>
    ${showS ? `<div class="card"><h3 style="margin-top:0">Stock <span class="mute">(${rows.length})</span></h3>${rows.length ? `<div class="tw"><table><thead><tr><th>Item</th><th>Project</th><th>Unit</th><th class="num">In stock</th><th class="num">Minimum</th><th></th></tr></thead><tbody>${rows.map(r => `<tr><td><b>${esc(r.it.name)}</b> <small class="mute">${esc(r.it.code || '')}</small></td><td>${esc(propName(r.property_id))}</td><td>${esc(r.it.unit || '')}</td><td class="num" style="${numv(r.min_qty) > 0 && numv(r.qty) <= numv(r.min_qty) ? 'color:#b3261e;font-weight:600' : ''}">${poMoney0(r.qty)}</td><td class="num">${poMoney0(r.min_qty)}</td>
      <td class="nw"><button class="btn sec sm" data-iss="${r.item_id}" data-p="${r.property_id}">Issue</button>${proc ? ` <button class="btn sec sm" data-adj="${r.item_id}" data-p="${r.property_id}">Adjust</button>` : ''}</td></tr>`).join('')}</tbody></table></div>` : '<p class="mute">No stock matches. Use Add stock to record opening stock.</p>'}
      ${moves.length ? `<h3>Recent stock movements</h3><div class="tw"><table><thead><tr><th>When</th><th>Item</th><th>Project</th><th>Type</th><th class="num">Qty</th><th>Reference</th><th>By</th></tr></thead><tbody>${moves.map(x => `<tr><td class="nw">${esc(fmtWhen(x.at))}</td><td>${esc((byId[x.item_id] || {}).name)}</td><td>${esc(propName(x.property_id))}</td><td>${esc(({ opening: 'Opening', adjust: 'Adjust', receipt: 'Receipt', mto_out: 'Transfer out', mto_in: 'Transfer in', issue: 'Issued' })[x.kind] || x.kind)}</td><td class="num">${poMoney0(x.qty)}</td><td>${esc(x.ref || x.note || '')}</td><td>${esc(x.by_name)}</td></tr>`).join('')}</tbody></table></div>` : ''}</div>` : ''}
    ${showA ? `<div class="card"><h3 style="margin-top:0">Assets <span class="mute">(${total})</span></h3><p class="mute">${total ? `Showing ${from + 1}-${from + assets.length} of ${total}. Tap a row to open the asset.` : 'No assets match.'}</p>
      ${assets.length ? `<div class="tw"><table><thead><tr><th>Tag</th><th>Item</th><th>Description</th><th>Project</th><th>Room</th><th>Stage</th><th>Condition</th><th>Last audited</th></tr></thead><tbody>${assets.map(a => { const l = lifeOf(a, moving.has(a.id)); return `<tr class="click" data-id="${a.id}"><td>${tagOf(a)}</td><td>${esc(a.item_type)}${a.name ? '<br><span class="mute">' + esc(a.name) + '</span>' : ''}</td><td>${esc(a.description)}</td><td>${esc(propName(a.property_id))}</td><td>${esc(roomLabel(a))}</td><td><span class="badge ${l[1]}">${l[0]}</span></td><td>${a.status ? badge(a.status) : '<span class="mute">-</span>'}</td><td>${a.last_audited_at ? esc(new Date(a.last_audited_at).toLocaleDateString()) : '<span class="mute">-</span>'}</td></tr>`; }).join('')}</tbody></table></div>` : ''}
      <button class="btn sec" id="sprev" ${INV.page === 0 ? 'disabled' : ''}>Previous</button><button class="btn sec" id="snext" ${from + assets.length >= total ? 'disabled' : ''}>Next</button></div>` : ''}`;
  const again = () => poStock().catch(fail);
  $('#sprop').onchange = e => { INV.prop = e.target.value; INV.page = 0; again(); };
  $('#skind').onchange = e => { INV.kind = e.target.value; INV.page = 0; again(); };
  $('#sq2').onkeydown = e => { if (e.key === 'Enter') { INV.q = e.target.value; INV.page = 0; again(); } };
  if ($('#soff')) $('#soff').onchange = e => { INV.off = e.target.checked; INV.page = 0; again(); };
  if ($('#sprev')) $('#sprev').onclick = () => { INV.page = Math.max(0, INV.page - 1); again(); };
  if ($('#snext')) $('#snext').onclick = () => { INV.page++; again(); };
  on3('sadd', async () => stockSetDialog(INV.prop, '', again));
  view.onclick = e => {
    const i = e.target.closest('[data-iss]'), j = e.target.closest('[data-adj]'), tr = e.target.closest('tr.click[data-id]');
    if (j) return stockSetDialog(j.dataset.p, j.dataset.adj, again);
    if (i) { const r = rows.find(x => x.item_id === i.dataset.iss && x.property_id === i.dataset.p); modal({ title: 'Issue from stock', save: 'Issue', body: `<p><b>${esc(r.it.name)}</b> at ${esc(propName(r.property_id))} - ${poMoney0(r.qty)} in stock</p><label>Quantity issued</label><input id="iq" type="number" min="0" step="any"><label>Note (where or for what)</label><input id="inote">`, onSave: async () => { await rpc('stock_issue', { p_prop: i.dataset.p, p_item: i.dataset.iss, p_qty: numv(mval('iq')), p_note: mval('inote') || null }); toast('Issued'); again(); } }); return; }
    if (tr) go('#/asset/' + tr.dataset.id);
  };
}

/* ---------- Material transfer (MTO) ---------- */
async function poMtos() {
  return wfList({ key: 'mto', title: 'Transfer (stock and assets)', hint: 'One place to move stock items and assets to another project, room or the store. Every transfer needs approval. Stock leaves and arrives, and assets move, when it is approved. The item type decides: an item marked as an asset is moved by tag, everything else is stock and moved by quantity.', table: 'po_mtos', select: '*, po_mto_lines(asset_id)',
    open: ['draft', 'submitted'], statuses: ['draft', 'submitted', 'approved'], route: '#/po/mto/', newBtn: '+ New transfer', empty: 'No transfers yet.',
    cols: [['Number', r => `<b>${esc(r.mto_no)}</b>`, 'nw', 1], ['What', r => { const l = r.po_mto_lines || [], a = l.filter(x => x.asset_id).length; return [l.length - a ? (l.length - a) + ' stock' : '', a ? a + ' asset' + (a > 1 ? 's' : '') : ''].filter(Boolean).join(', ') || '-'; }],
      ['From', r => r.from_property ? propName(r.from_property) : 'Assets: where they are'], ['To', r => propName(r.to_property) + (r.to_store ? ' / Store' : r.to_room ? ' / ' + ((S.rooms.find(x => x.id === r.to_room) || {}).name || '') : '')], ['Entered by', r => r.created_by_name || ''], ['Status', r => wfBadge(r.status), '', 1]],
    onNew: async () => { go('#/po/mto/' + await rpc('mto_save', { p_id: null, p_head: {}, p_lines: [] })); } });
}
const MT = { lines: [], assets: [] };
async function poMto(id) {
  await poLoad();
  const [a, b, s] = await Promise.all([sb.from('po_mtos').select('*').eq('id', id).maybeSingle(), sb.from('po_mto_lines').select('*').eq('mto_id', id), sb.from('po_stock').select('*').limit(5000)]);
  if (a.error) throw a.error; if (b.error) throw b.error;
  const d = a.data; if (!d) { view.innerHTML = '<div class="card">Transfer not found.</div>'; return; }
  const lines = b.data || [], aids = lines.filter(l => l.asset_id).map(l => l.asset_id);
  let assets = [];
  if (aids.length) { const r = await sb.from('assets').select('id,tag_no,item_type,description,property_id,room_id,in_store').in('id', aids); if (r.error) throw r.error; assets = r.data || []; }
  MT.lines = lines.filter(l => l.item_id).map(l => ({ item_id: l.item_id, qty: l.qty })); MT.assets = assets.slice().sort((x, y) => x.tag_no - y.tag_no);
  const edit = d.status === 'draft' && (poCan('procurement', 'admin') || d.created_by === S.userId), reload = () => poMto(id).catch(fail);
  const items = PO.items.filter(i => i.active && !i.is_asset), byId = {}; PO.items.forEach(i => { byId[i.id] = i; });
  const props = S.props || [], roomsFor = p => S.rooms.filter(r => r.property_id === p).sort((x, y) => x.name.localeCompare(y.name, undefined, { numeric: true }));
  const stockOf = (prop, item) => { const r = (s.data || []).find(x => x.property_id === prop && x.item_id === item); return r ? numv(r.qty) : 0; };
  const where = x => propName(x.property_id) + ' / ' + (x.in_store ? 'Store' : ((S.rooms.find(r => r.id === x.room_id) || {}).name || '-'));
  const drawLines = () => {
    const from = edit ? mval('mfrom') : d.from_property;
    $('#mlines').innerHTML = MT.lines.map((l, i) => `<tr data-i="${i}"><td>${edit ? `<select data-f="item_id"><option value="">Choose</option>${items.map(it => `<option value="${it.id}" ${it.id === l.item_id ? 'selected' : ''}>${esc(it.name)}</option>`).join('')}</select>` : esc((byId[l.item_id] || {}).name)}</td>
      <td>${esc((byId[l.item_id] || {}).unit || '')}</td><td class="num">${l.item_id ? poMoney0(stockOf(from, l.item_id)) : ''}</td><td class="num">${edit ? `<input class="num" data-f="qty" type="number" min="0" step="any" value="${esc(l.qty)}" style="width:90px">` : poMoney0(l.qty)}</td>${edit ? `<td><button class="btn sec sm" data-del="${i}">x</button></td>` : ''}</tr>`).join('') || `<tr><td colspan="5" class="mute">No stock items.</td></tr>`;
    $('#malines').innerHTML = MT.assets.map((x, i) => `<tr><td><b>${tagOf(x)}</b></td><td>${esc(x.item_type)}</td><td>${esc(where(x))}</td>${edit ? `<td><button class="btn sec sm" data-adel="${i}">x</button></td>` : ''}</tr>`).join('') || `<tr><td colspan="4" class="mute">No assets.</td></tr>`;
  };
  const dest = d.to_store ? 'STORE' : (d.to_room || '');
  view.innerHTML = `<p class="crumbs"><a id="mcr">Transfers</a> / ${esc(d.mto_no)}</p>${pageHead(`${esc(d.mto_no)} ${wfBadge(d.status)}`, edit ? '<button class="btn sec" id="msave">Save</button><button class="btn" id="msub">Submit for approval</button>' : '')}
    ${wfStepper([['draft', 'Draft'], ['submitted', 'Approval'], ['approved', 'Transferred']], d.status)}
    <div class="pdgrid"><div><div class="card"><div class="kv2"><div><label>From project (for stock items)</label>${edit ? `<select id="mfrom"><option value="">Choose</option>${props.map(p => `<option value="${p.id}" ${p.id === d.from_property ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>` : `<div class="ro">${esc(d.from_property ? propName(d.from_property) : '-')}</div>`}</div>
      <div><label>To project</label>${edit ? `<select id="mto"><option value="">Choose</option>${props.map(p => `<option value="${p.id}" ${p.id === d.to_property ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>` : `<div class="ro">${esc(propName(d.to_property))}</div>`}</div>
      <div><label>To room / store (for assets)</label>${edit ? '<select id="mroom"></select>' : `<div class="ro">${esc(d.to_store ? 'Store' : d.to_room ? (S.rooms.find(r => r.id === d.to_room) || {}).name : '-')}</div>`}</div>
      <div class="wide2"><label>Note</label>${edit ? `<textarea id="mnote" rows="2">${esc(d.note || '')}</textarea>` : `<div class="ro">${esc(d.note) || '-'}</div>`}</div></div></div>
      <div class="card"><h3 style="margin-top:0">Stock items</h3><div class="tw"><table><thead><tr><th>Item</th><th>Unit</th><th class="num">In stock at sender</th><th class="num">Move qty</th>${edit ? '<th></th>' : ''}</tr></thead><tbody id="mlines"></tbody></table></div>${edit ? '<button class="btn sec" id="madd" style="margin-top:6px">+ Add stock item</button>' : ''}</div>
      <div class="card"><h3 style="margin-top:0">Assets</h3><div class="tw"><table><thead><tr><th>Tag</th><th>Type</th><th>Now at</th>${edit ? '<th></th>' : ''}</tr></thead><tbody id="malines"></tbody></table></div>
        ${edit ? '<div class="filters" style="margin-top:8px"><input id="mtag" inputmode="numeric" placeholder="Asset tag, e.g. 1234 or AST-01234" style="max-width:260px"><button class="btn sec" id="mtagadd">Add asset</button></div>' : ''}</div>
    </div><div>${sideBoxes}</div></div>`;
  const fillRooms = () => { const p = $('#mto') ? $('#mto').value : ''; const r = $('#mroom'); if (!r) return; r.innerHTML = '<option value="">Choose</option><option value="STORE">Store</option>' + (p ? roomsFor(p) : []).map(x => `<option value="${x.id}">${esc(x.name)}</option>`).join(''); r.value = dest; if (r.value !== dest) r.value = ''; };
  drawLines();
  $('#mcr').onclick = () => go('#/po/mtos');
  if (edit) {
    fillRooms(); $('#mto').onchange = () => { d.to_room = null; d.to_store = false; fillRooms(); };
    view.oninput = e => { const tr = e.target.closest('#mlines tr[data-i]'); if (tr && e.target.dataset.f === 'qty') MT.lines[Number(tr.dataset.i)].qty = e.target.value; };
    view.onchange = e => { const tr = e.target.closest('#mlines tr[data-i]'); if (tr && e.target.dataset.f === 'item_id') { MT.lines[Number(tr.dataset.i)].item_id = e.target.value; drawLines(); } if (e.target.id === 'mfrom') drawLines(); };
    view.onclick = e => { const x = e.target.closest('[data-del]'); if (x) { MT.lines.splice(Number(x.dataset.del), 1); drawLines(); } const y = e.target.closest('[data-adel]'); if (y) { MT.assets.splice(Number(y.dataset.adel), 1); drawLines(); } };
    on3('madd', async () => { MT.lines.push({ item_id: '', qty: '' }); drawLines(); });
    on3('mtagadd', async () => {
      const n = (mval('mtag').match(/(\d+)\s*$/) || [])[1]; if (!n) throw new Error('Enter the asset tag number.');
      if (MT.assets.some(x => x.tag_no === Number(n))) throw new Error('That asset is already in the list.');
      const r = await sb.from('assets').select('id,tag_no,item_type,description,property_id,room_id,in_store,active').eq('tag_no', Number(n)).maybeSingle(); if (r.error) throw r.error;
      if (!r.data || !r.data.active) throw new Error('No active asset with that tag.'); if (!r.data.property_id) throw new Error('That asset is not assigned to a project yet. Use Install first.');
      MT.assets.push(r.data); $('#mtag').value = ''; drawLines();
    });
    const save = () => { const room = mval('mroom'); return rpc('mto_save', { p_id: d.id, p_head: { from_property: mval('mfrom'), to_property: mval('mto'), to_room: room && room !== 'STORE' ? room : '', to_store: room === 'STORE', note: mval('mnote') },
      p_lines: MT.lines.filter(l => l.item_id && numv(l.qty) > 0).map(l => ({ item_id: l.item_id, qty: numv(l.qty) })).concat(MT.assets.map(x => ({ asset_id: x.id }))) }); };
    on3('msave', async () => { await save(); toast('Saved'); reload(); });
    on3('msub', async () => { await save(); toast(submitMsg(await rpc('mto_submit', { p_id: d.id }))); reload(); });
  }
  flowRender('mto', d.id, reload).catch(() => { }); evRender('mto', d.id);
}

/* ---------- print: RA bill and final payment certificate ---------- */
async function poRaPrint(id) {
  await poLoad();
  const { data: inv, error } = await sb.from('po_invoices').select('*').eq('id', id).maybeSingle();
  if (error) throw error;
  if (!inv || !['ra', 'final'].includes(inv.kind)) { view.innerHTML = '<div class="card">Certificate not found.</div>'; return; }
  const { data: d, error: e2 } = await sb.from('po_documents').select('*').eq('id', inv.document_id).maybeSingle();
  if (e2) throw e2;
  const ctx = await poPrintCtx(d), pr = ctx.project || {}, ve = ctx.vendor || {};
  const [ln, py] = await Promise.all([sb.from('po_invoice_lines').select('*').eq('invoice_id', id).order('line_no'), sb.from('po_payments').select('*').eq('invoice_id', id).order('paid_on')]);
  if (ln.error) throw ln.error; if (py.error) throw py.error;
  const lines = ln.data || [], paid = (py.data || []).reduce((s, p) => s + numv(p.amount), 0), cert = inv.cert || {};
  const prevAmt = lines.reduce((s, l) => s + numv(l.prev_qty) * numv(l.rate), 0);
  let title, rows;
  if (inv.kind === 'ra') {
    title = 'RA BILL CERTIFICATION - ' + (inv.ra_no || '');
    rows = [['1. Contract Value (Incl GST)', d.grand_total], ['2. Work Done Up To Previous Bills', prevAmt], ['3. Work Done In This Bill', inv.work_amt],
      ['4. Gross Work Certified Till Date', prevAmt + numv(inv.work_amt)], ['5. GST On This Bill', inv.gst], [`6. Less Retention (${numv(inv.retention_pct)}%)`, inv.retention_amt],
      ['7. Less Mobilisation Recovery', inv.mobil_amt], ['8. Any Other Deductions' + (inv.other_note ? ' (' + inv.other_note + ')' : ''), inv.other_amt],
      ['9. Net Payable For This Bill', inv.total], ['10. Paid So Far', paid], ['11. Balance To Pay', numv(inv.total) - paid]];
  } else if (cert.mode === 'auto') {
    title = 'FINAL PAYMENT CERTIFICATE';
    rows = [['1. Contract Value (Incl GST)', d.grand_total], ['2. RA Bills Certified (count)', cert.bills], ['3. Total Work Done', cert.work_done], ['4. GST Billed On RA Bills', cert.gst_billed],
      ['5. Mobilisation Recovered', cert.mobil_recovered], ['6. Paid On RA Bills So Far', cert.paid_on_bills], ['7. Retention Held, Released Now', cert.retention_held],
      ['8. Less Other Deductions' + (inv.other_note ? ' (' + inv.other_note + ')' : ''), inv.other_amt], ['9. Final Amount Payable', inv.total], ['10. Paid So Far On This Certificate', paid]];
  } else {
    title = 'FINAL PAYMENT CERTIFICATE';
    rows = [['1. Contract Value (Incl GST)', d.grand_total], ['2. Taxable Amount', inv.taxable], ['3. GST', inv.gst], ['4. Less Deduction' + (inv.other_note ? ' (' + inv.other_note + ')' : ''), inv.other_amt],
      ['5. Final Amount Payable', inv.total], ['6. Paid So Far On This Certificate', paid]];
  }
  const last = rows.length - (inv.kind === 'ra' ? 1 : 2);
  const money = x => poMoney(Math.round(numv(x) * 100) / 100);
  const cell = (r, i) => `<tr><td class="desc">${esc(r[0])}</td><td class="dots">............................</td><td>${i === 1 && inv.kind === 'final' && cert.mode === 'auto' ? '' : 'Rs.'}</td><td class="val" style="font-weight:${i === last ? 700 : 400}">${i === 1 && inv.kind === 'final' && cert.mode === 'auto' ? esc(r[1]) : money(r[1])}</td></tr>`;
  const bd = 'border:1px solid #999;padding:3px 5px;';
  const CH = t => `<div class="chd" style="margin-top:12px;font-weight:700;text-align:center">${t}</div>`;
  const itemTab = inv.kind === 'ra' && lines.length ? `${CH('Work done (per item)')}<table style="width:100%;border-collapse:collapse;font-size:11px"><thead><tr>${['Item', 'Unit', 'Ordered', 'Rate', 'Previous', 'This bill', 'Cumulative', 'This bill amount'].map((h, i) => `<th style="${bd}${i > 1 ? 'text-align:right' : 'text-align:left'}">${h}</th>`).join('')}</tr></thead><tbody>${lines.map(l => `<tr><td style="${bd}">${esc(l.item_name)}</td><td style="${bd}">${esc(l.unit || '')}</td><td style="${bd}text-align:right">${poMoney0(l.qty_ordered)}</td><td style="${bd}text-align:right">${poMoney(l.rate)}</td><td style="${bd}text-align:right">${poMoney0(l.prev_qty)}</td><td style="${bd}text-align:right">${poMoney0(l.this_qty)}</td><td style="${bd}text-align:right">${poMoney0(numv(l.prev_qty) + numv(l.this_qty))}</td><td style="${bd}text-align:right">${poMoney(numv(l.this_qty) * numv(l.rate))}</td></tr>`).join('')}</tbody></table>` : '';
  const billsTab = inv.kind === 'final' && cert.mode === 'auto' && (cert.bills_list || []).length ? `${CH('RA bills counted')}<table style="width:100%;border-collapse:collapse;font-size:11px"><thead><tr>${['RA', 'Bill', 'Work', 'Retention', 'Mobilisation', 'Net'].map((h, i) => `<th style="${bd}${i > 1 ? 'text-align:right' : 'text-align:left'}">${h}</th>`).join('')}</tr></thead><tbody>${cert.bills_list.map(b => `<tr><td style="${bd}">${esc(b.ra_no)}</td><td style="${bd}">${esc(b.inv_no)}</td><td style="${bd}text-align:right">${money(b.work)}</td><td style="${bd}text-align:right">${money(b.retention)}</td><td style="${bd}text-align:right">${money(b.mobil)}</td><td style="${bd}text-align:right">${money(b.net)}</td></tr>`).join('')}</tbody></table>` : '';
  const unfin = inv.kind === 'final' && (cert.unfinished || []).length ? `<p style="margin-top:8px"><b>Items not fully billed:</b> ${cert.unfinished.map(u => esc(u.item_name) + ' (' + poMoney0(u.balance) + ' left)').join(', ')}</p>` : '';
  const hdrL = `<b>Project Name</b> : ${esc(pr.name)}<br><b>Package Description</b> : ${esc(d.narration)}<br><b>Purchase/Work Order No</b> : ${esc(d.base_no)}<br><b>Purchase/Work Order Val</b> : Rs. ${poMoney0(d.grand_total)}<br><b>Expense Type</b> : ${esc(d.expense_type)}`, hdrR = `<b>Vendor Name</b> : ${esc(ve.name)}<br><b>GST No</b> : ${esc(ve.gstin)}<br><b>PAN No</b> : ${esc(ve.pan)}<br><b>${inv.kind === 'ra' ? 'RA Bill No' : 'Certificate No'}</b> : ${esc(inv.kind === 'ra' ? (inv.ra_no || '') + ' / ' + inv.inv_no : inv.inv_no)}<br><b>Date</b> : ${esc(poDate(inv.inv_date))}`;
  const auto1 = i => i === 1 && inv.kind === 'final' && cert.mode === 'auto';
  const tdp = 'padding:3px 4px;font-size:12px;';
  const pdfHtml = `<html><body style="font-family:Arial,Helvetica,sans-serif;font-size:12px;color:#000">
<div style="font-size:18px">${esc(pr.company_name)}</div><div style="font-weight:bold;font-size:14px;border:1px solid #000;padding:3px 8px;margin:6px 0 8px 0">${esc(title)}</div>
<table style="width:100%;font-size:12px"><tr><td style="vertical-align:top;width:50%">${hdrL}</td><td style="vertical-align:top">${hdrR}</td></tr></table>
<hr>${CH('Claim Summary')}
<table style="width:100%;border-collapse:collapse">${rows.map((r, i) => `<tr><td style="${tdp}">${esc(r[0])}</td><td style="${tdp}text-align:right;white-space:nowrap;font-weight:${i === last ? 700 : 400}">${auto1(i) ? esc(r[1]) : 'Rs. ' + money(r[1])}</td></tr>`).join('')}</table>
<p><b>Amount certified in words:</b><br>${esc(poWords(numv(inv.total)))}</p>
${itemTab}${billsTab}${unfin}
<p style="margin-top:10px"><b>REMARKS:</b></p><ol><li>Any statutory deductions required to be made apart from the above shall be made at Accounts Department</li><li>Payments made to be verified for correctness</li><li>All transactions in Indian Rupees</li></ol>
<table style="width:100%;border-collapse:collapse"><tr><td style="border:1px solid #000;padding:6px;height:50px;vertical-align:top"><b>Any Specific Comments to Accounts Department :</b>${inv.note ? '<br>' + esc(inv.note) : ''}</td></tr></table>
<table style="width:100%;margin-top:30px;text-align:center;font-size:12px"><tr><td>Prepared By</td><td>Recommended For P.O</td><td>Recommended For Payment</td><td>Approved For Payment</td></tr><tr><td style="height:40px"><hr></td><td><hr></td><td><hr></td><td><hr></td></tr><tr><td>Date</td><td>Date</td><td>Date</td><td>Date</td></tr></table></body></html>`;
  const fname = (inv.kind === 'ra' ? 'RA bill ' + (inv.ra_no || '') : 'Final certificate') + ' ' + d.base_no + ' ' + (poDate(inv.inv_date) || '');
  const drvOn = !!(PO.settings.drive_script_url && PO.settings.drive_script_key);
  view.innerHTML = `<div class="ph noprint"><h2>${esc(inv.kind === 'ra' ? 'RA bill ' + (inv.ra_no || '') : 'Final payment certificate')} - ${esc(inv.inv_no)}</h2><div class="pa"><button class="btn sec" id="rpbk">&larr; Back</button><button class="btn" id="rppr">Print / Save as PDF</button>${drvOn && poCan('user', 'procurement', 'admin') ? '<button class="btn" id="rpdrv">Save PDF to Drive</button>' : ''}</div></div><div id="rpmsg" class="mute noprint"></div>
    <div class="podoc cert"><div class="chead"><div class="big">${esc(pr.company_name)}</div><div class="tag">${esc(title)}</div></div>
    <div class="crow"><div>${hdrL}</div><div>${hdrR}</div></div>
    <div class="cline"></div><div class="chd">Claim Summary</div>
    <table class="ctab">${rows.map(cell).join('')}</table>
    <div class="amount"><b>Amount certified in words:</b><br>${esc(poWords(numv(inv.total)))}</div>
    ${itemTab}${billsTab}${unfin}
    <div style="margin-top:10px"><b>REMARKS:</b><ol><li>Any statutory deductions required to be made apart from the above shall be made at Accounts Department</li><li>Payments made to be verified for correctness</li><li>All transactions in Indian Rupees</li></ol></div>
    <div class="cbox"><b>Any Specific Comments to Accounts Department :</b>${inv.note ? '<br>' + esc(inv.note) : ''}</div>
    <table class="sig"><tr><td>Prepared By</td><td>Recommended For P.O</td><td>Recommended For Payment</td><td>Approved For Payment</td></tr><tr><td><div class="sl"></div></td><td><div class="sl"></div></td><td><div class="sl"></div></td><td><div class="sl"></div></td></tr><tr><td>Date</td><td>Date</td><td>Date</td><td>Date</td></tr></table></div>`;
  $('#rpbk').onclick = () => go('#/po/invoice/' + id); $('#rppr').onclick = () => window.print();
  const sv = $('#rpdrv'); if (sv) sv.onclick = async () => {
    try {
      sv.disabled = true; sv.textContent = 'Saving to Drive...';
      const r = await fetch(PO.settings.drive_script_url, { method: 'POST', body: JSON.stringify({ key: PO.settings.drive_script_key, filename: fname, sub: pr.name || '', html: pdfHtml }) });
      const j = await r.json(); if (!j.ok) throw new Error(j.error || 'The Drive script did not save the file.');
      await rpc('po_file_add', { p_entity: 'invoice', p_id: id, p_label: 'Certificate PDF - ' + fname, p_path: j.url, p_size: null });
      toast('Saved to Drive'); $('#rpmsg').innerHTML = 'Saved. <a href="' + esc(j.url) + '" target="_blank" rel="noopener">Open the PDF in Drive</a>. The link is also in Files on the bill.';
    } catch (er) { fail(er); } finally { sv.disabled = false; sv.textContent = 'Save PDF to Drive'; }
  };
}

/* ---------- Save button at the bottom of every module page ---------- */
(function () {
  const v = document.getElementById('view'); if (!v) return;
  let busy = false;
  const apply = () => {
    if (busy) return; busy = true;
    try {
      const head = v.querySelector(':scope > .ph .pa') || v.querySelector('.ph .pa');
      const btns = head ? [...head.querySelectorAll('button')].filter(b => b.id && /^save/i.test((b.textContent || '').trim()) && !/print/i.test(b.textContent)) : [];
      const sig = btns.map(b => b.id).join(',');
      btns.forEach(b => { b.style.display = 'none'; });
      const cur = v.querySelector(':scope > .pbar');
      if (!btns.length) { if (cur) cur.remove(); return; }
      if (cur && cur.dataset.sig === sig) return;
      if (cur) cur.remove();
      const bar = document.createElement('div'); bar.className = 'pbar'; bar.dataset.sig = sig; bar.style.cssText = 'display:flex;gap:8px;margin:18px 0 8px';
      btns.forEach(b => { const c = document.createElement('button'); c.className = 'btn'; c.textContent = (b.textContent || 'Save').trim(); c.onclick = () => { const o = document.getElementById(b.id); if (o) o.click(); }; bar.appendChild(c); });
      v.appendChild(bar);
    } finally { busy = false; }
  };
  new MutationObserver(() => requestAnimationFrame(apply)).observe(v, { childList: true });
})();
