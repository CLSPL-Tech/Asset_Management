/* Procurement system - part 4: Receive, Invoice and payment, Install, Discard, approval settings, Companies, data check, sign-ins.
   Uses helpers from po3.js (rpc, wfList, wfBadge, flowRender, evRender, docPick, ...) and app.js. */

/* ---------- Receive ---------- */
const RC = { d: null, lines: [] };
async function poReceipts() {
  return wfList({ key: 'receipt', title: 'Receive (goods received / work done)', hint: 'Record what actually arrived or was completed against an issued PO / WO. Accepted quantities feed the 3-way match and Install.', table: 'po_receipts',
    open: ['draft', 'submitted'], statuses: ['draft', 'submitted', 'approved'], route: '#/po/receipt/', newBtn: '+ New receipt', empty: 'No receipts yet.',
    cols: [['GRN', r => `<b>${esc(r.grn_no)}</b>`, 'nw', 1], ['Order', r => r.base_no, 'nw'], ['Date', r => poDate(r.received_date), 'nw'], ['Entered by', r => r.created_by_name || ''], ['Status', r => wfBadge(r.status), '', 1]],
    onNew: () => docPick('Receive against which order?', async id => { go('#/po/receipt/' + await rpc('receipt_create', { p_doc: id })); }) });
}
async function poReceipt(id) {
  await poLoad();
  const [a, b] = await Promise.all([sb.from('po_receipts').select('*').eq('id', id).maybeSingle(), sb.from('po_receipt_lines').select('*').eq('receipt_id', id).order('item_name')]);
  if (a.error) throw a.error; if (b.error) throw b.error;
  const d = a.data; if (!d) { view.innerHTML = '<div class="card">Receipt not found.</div>'; return; }
  RC.d = d; RC.lines = (b.data || []).map(x => ({ ...x }));
  const edit = d.status === 'draft' && (poCan('procurement', 'admin') || d.created_by === S.userId), reload = () => poReceipt(id).catch(fail);
  view.innerHTML = `<p class="crumbs"><a id="rcr">Receipts</a> / ${esc(d.grn_no)}</p>${pageHead(`${esc(d.grn_no)} ${wfBadge(d.status)}`, edit ? '<button class="btn sec" id="rsave">Save</button><button class="btn" id="rsub">Submit for approval</button>' : '')}
    ${wfStepper([['draft', 'Draft'], ['submitted', 'Approval'], ['approved', 'Approved']], d.status)}
    <div class="pdgrid"><div>
      <div class="card"><div class="kv2"><div><label>Against order</label><div class="ro"><a href="#/po/docs">${esc(d.base_no)}</a></div></div>
        <div><label>Received on</label>${edit ? `<input id="rdate" type="date" value="${esc(d.received_date)}">` : `<div class="ro">${esc(poDate(d.received_date))}</div>`}</div>
        <div><label>Add to stock at project (optional)</label>${edit ? `<select id="rprop"><option value="">Do not add to stock</option>${(S.props || []).map(p => `<option value="${p.id}" ${p.id === d.property_id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>` : `<div class="ro">${d.property_id ? esc(propName(d.property_id)) : '-'}</div>`}</div>
        <div class="wide2"><label>Note</label>${edit ? `<textarea id="rnote" rows="2">${esc(d.note)}</textarea>` : `<div class="ro">${esc(d.note) || '-'}</div>`}</div></div></div>
      <div class="card"><h3 style="margin-top:0">Items</h3><div class="tw"><table><thead><tr><th>Item</th><th>Unit</th><th class="num">Ordered</th><th class="num">Received</th><th class="num">Accepted</th><th>Note</th></tr></thead><tbody id="rlines">
        ${RC.lines.map((l, i) => edit ? `<tr data-i="${i}"><td><b>${esc(l.item_name)}</b></td><td>${esc(l.unit)}</td><td class="num">${esc(numv(l.qty_ordered))}</td><td class="num"><input class="num" data-f="qty_received" type="number" min="0" step="any" value="${esc(l.qty_received)}" style="width:90px"></td><td class="num"><input class="num" data-f="qty_accepted" type="number" min="0" step="any" value="${esc(l.qty_accepted)}" style="width:90px"></td><td><input data-f="note" value="${esc(l.note)}"></td></tr>`
          : `<tr><td><b>${esc(l.item_name)}</b></td><td>${esc(l.unit)}</td><td class="num">${esc(numv(l.qty_ordered))}</td><td class="num">${esc(numv(l.qty_received))}</td><td class="num">${esc(numv(l.qty_accepted))}</td><td>${esc(l.note)}</td></tr>`).join('')}</tbody></table></div>
        ${edit ? '<p class="mute">Accepted cannot be more than received, and the total accepted over all receipts cannot go above the ordered quantity. Tip: <a id="rall">fill all as fully received</a>.</p>' : ''}</div>
    </div><div>${sideBoxes}</div></div>`;
  $('#rcr').onclick = () => go('#/po/receipts');
  if (edit) {
    view.oninput = e => { const tr = e.target.closest('#rlines tr[data-i]'); if (tr && e.target.dataset.f) RC.lines[Number(tr.dataset.i)][e.target.dataset.f] = e.target.value; };
    const ra = $('#rall'); if (ra) ra.onclick = () => { RC.lines.forEach((l, i) => { l.qty_received = l.qty_accepted = numv(l.qty_ordered); const tr = document.querySelector(`#rlines tr[data-i="${i}"]`); tr.querySelector('[data-f=qty_received]').value = l.qty_received; tr.querySelector('[data-f=qty_accepted]').value = l.qty_accepted; }); };
    const save = async () => { await rpc('receipt_set_property', { p_id: d.id, p_prop: mval('rprop') || null }); return rpc('receipt_save', { p_id: d.id, p_head: { received_date: mval('rdate'), note: mval('rnote') }, p_lines: RC.lines.map(l => ({ id: l.id, qty_received: numv(l.qty_received), qty_accepted: numv(l.qty_accepted), note: l.note || '' })) }) };
    on3('rsave', async () => { await save(); toast('Saved'); reload(); });
    on3('rsub', async () => { await save(); toast(submitMsg(await rpc('receipt_submit', { p_id: d.id }))); reload(); });
  }
  flowRender('receipt', d.id, reload).catch(() => { }); evRender('receipt', d.id); poFilesBox('receipt', d.id, true);
}

/* ---------- Invoice and payment ---------- */
/* Send bills to Accounts: one private no-login link for the batch, emailed to the Accounts team. */
async function accSend(ids, after) {
  if (!ids.length) throw new Error('Tick the bills to send.');
  modal({ title: `Send ${ids.length} bill${ids.length === 1 ? '' : 's'} to Accounts`, save: 'Send', body: '<label>Note for Accounts (optional)</label><textarea id="hnote" rows="2"></textarea><p class="mute">Accounts gets an email with a private link. They enter the amount paid, the UTR number and the date once, and the payment shows here. The link needs no login and stops working after it is submitted.</p>',
    onSave: async () => {
      const b = await rpc('acc_batch_create', { p_ids: ids, p_note: mval('hnote') || null });
      WL.picked = {};
      const base = location.href.replace(/[#?].*$/, '').replace(/[^\/]*$/, '');
      let msg = 'Sent to Accounts';
      try {
        const { data, error } = await sb.functions.invoke('send-accounts-email', { body: { action: 'batch', batch: b.id, base } });
        if (error) throw new Error('The send-accounts-email function is not available yet. See SETUP.md.');
        if (!data || !data.ok) throw new Error((data && data.error) || 'The email was not sent.');
        msg = data.skipped ? (data.need === 'accounts_email' ? 'Recorded. No email sent: set the Accounts email in App settings, Email.' : 'Recorded. No email sent: finish the email set-up in App settings.') : (data.mode === 'test' ? 'Sent to the test inbox.' : 'Emailed to Accounts.');
      } catch (e) { msg = 'Recorded, but the email failed: ' + e.message; }
      toast(msg);
    }, after: () => { if (after) after(); } });
}
/* shows the open Accounts link of a bill (if any) with a copy button */
async function accLinkNote(d, host) {
  if (!d || !poCan('procurement', 'admin') || !['approved', 'part_paid'].includes(d.status) || !d.handed_at) return;
  const t = await rpc('acc_link_for', { p_invoice: d.id }); if (!t) return;
  const link = location.href.replace(/[#?].*$/, '').replace(/[^\/]*$/, '') + 'accounts.html?t=' + t;
  const el = document.createElement('p'); el.className = 'mute'; el.innerHTML = 'Waiting for Accounts. <a href="#" id="acopy">Copy their link</a> (works once).';
  (host || view).insertBefore(el, (host || view).children[1] || null);
  $('#acopy').onclick = async e => { e.preventDefault(); try { await navigator.clipboard.writeText(link); toast('Link copied'); } catch (x) { prompt('Copy this link', link); } };
}
async function poInvoices() {
  const canSend = poCan('procurement', 'admin') && perm('handover', 'c') !== 0;
  return wfList({ key: 'invoice', title: 'Pay (invoices and payments)', hint: 'Book a supplier bill or an advance against an issued PO / WO. Approved bills are sent to Accounts with one private link; Accounts enters the UTR number and amount, and it shows here. You can also record a payment yourself. The 3-way match compares ordered, received and invoiced values; a mismatch is flagged to the approver, not blocked.', table: 'po_invoices',
    map: r => (r.status === 'approved' && r.handed_at ? Object.assign({}, r, { status: 'sent' }) : r),
    open: ['draft', 'submitted', 'approved', 'sent', 'part_paid'], statuses: ['draft', 'submitted', 'approved', 'sent', 'part_paid', 'paid'], route: '#/po/invoice/', unit: 'Invoices shown', val: r => r.total, valLabel: 'Total billed', newBtn: '+ New invoice', empty: 'No invoices yet.',
    head: canSend ? '<button class="btn sec" id="accsend">Send selected to Accounts</button>' : '',
    sel: r => canSend && (r.status === 'approved' || r.status === 'sent' || r.status === 'part_paid'),
    onInit: () => { const b = $('#accsend'); if (b) b.onclick = async () => { try { await accSend(Object.keys(WL.picked || {}).filter(k => WL.picked[k]), () => poInvoices().catch(fail)); } catch (e) { fail(e); } }; },
    cols: [['Invoice', r => `<b>${esc(r.inv_no)}</b>`, 'nw', 1], ['Order', r => r.base_no, 'nw'], ['Kind', r => r.kind === 'advance' ? 'Advance' : r.kind === 'ra' ? 'RA bill ' + (r.ra_no || '') : r.kind === 'final' ? 'Final certificate' : 'Bill'], ['Date', r => poDate(r.inv_date), 'nw'], ['Total', r => poMoney0(r.total), 'num'],
    ['Status', r => wfBadge(r.status), '', 1]],
    onNew: () => docPick('Invoice against which order?', async id => { go('#/po/invoice/new-' + id); }) });
}
// advance recovery default: pro-rata to the order value, the last bill takes what is left (same rule as the database)
function advPro(advance, recovered, ordered, billedBefore, thisVal) {
  const a = numv(advance), left = a - numv(recovered), t = numv(thisVal), ord = numv(ordered);
  if (a <= 0) return null;
  if (left <= 0.004 || t <= 0) return 0;
  if (ord <= 0 || numv(billedBefore) + t >= ord - 0.5) return Math.round(left * 100) / 100;
  return Math.round(Math.min(left, a * t / ord) * 100) / 100;
}
/* 3-way match side card (order, received, billed, advance, paid); shared by the bill page and the RA / final certificate page */
const poMatchCardHtml = match => match ? `<div class="card"><h3 style="margin-top:0">3-way match</h3>
    <div class="trow"><span>Order value (latest version)</span><b>${poMoney(match.ordered)}</b></div><div class="trow"><span>Received (approved, accepted)</span><b>${poMoney(match.received)}</b></div>
    <div class="trow"><span>Billed so far (bills and RA bills)</span><b>${poMoney(match.invoiced)}</b></div>
    <div class="trow"><span>Received, not yet billed</span><b>${poMoney(numv(match.unbilled_taxable) + numv(match.unbilled_gst))}</b></div>
    <div class="trow"><span>Advance booked</span><b>${poMoney(match.advance)}</b></div><div class="trow"><span>Advance recovered on bills</span><b>${poMoney(match.adv_recovered)}</b></div>
    <div class="trow"><span>Advance still to recover</span><b>${poMoney(match.adv_left)}</b></div>
    <div class="trow"><span>Paid so far</span><b>${poMoney(match.paid)}</b></div><div class="trow grand"><span>Booked invoices less paid</span><b>${poMoney(match.balance_to_pay)}</b></div>
    <p class="mute">The last line covers only bills already booked. Received work that is not yet billed is not in it.</p>
    ${(match.flags || []).map(f => `<p class="err">${esc(f)}</p>`).join('') || '<p class="mute">No mismatch.</p>'}<p class="mute">Tolerance ${esc(match.tolerance_pct)}%.</p></div>` : '';

async function poInvoice(id) {
  await poLoad();
  if (id.startsWith('newra-') || id.startsWith('newfin-')) return poInvoiceRA(id);
  const isNew = id.startsWith('new-'), docId = isNew ? id.slice(4) : null;
  const preKind = isNew && window.POINV_KIND === 'advance' ? 'advance' : 'bill'; window.POINV_KIND = null;
  let d = null, pays = [];
  if (!isNew) {
    const [a, b] = await Promise.all([sb.from('po_invoices').select('*').eq('id', id).maybeSingle(), sb.from('po_payments').select('*').eq('invoice_id', id).order('at')]);
    if (a.error) throw a.error; if (b.error) throw b.error;
    d = a.data; pays = b.data || [];
    if (!d) { view.innerHTML = '<div class="card">Invoice not found.</div>'; return; }
    if (d.kind === 'ra' || d.kind === 'final') return poInvoiceRA(id);
  }
  const doc = (await sb.from('po_doc_list').select('*').eq('id', isNew ? docId : d.document_id).maybeSingle()).data;
  const base = isNew ? (doc && doc.base_no) : d.base_no;
  const match = base ? await rpc('po_match', { p_base: base }) : null;
  const edit = isNew || (d.status === 'draft' && (poCan('procurement', 'admin') || d.created_by === S.userId)), reload = () => poInvoice(id).catch(fail);
  const paid = pays.reduce((s, p) => s + numv(p.amount), 0), bal = d ? numv(d.total) - paid : 0;
  const matchCard = poMatchCardHtml(match);
  const pre = isNew && match && (numv(match.unbilled_taxable) + numv(match.unbilled_gst)) > 0.004 ? { tx: numv(match.unbilled_taxable).toFixed(2), gs: numv(match.unbilled_gst).toFixed(2) } : null;
  const advOn = !!match && numv(match.advance) > 0 && (isNew || d.kind !== 'advance') && (edit || numv(d.mobil_amt) > 0);
  const acts = [];
  if (edit) acts.push(`<button class="btn sec" id="isave">Save</button>${isNew ? '' : '<button class="btn" id="isub">Submit for approval</button>'}`);
  if (!isNew && poCan('procurement', 'admin') && ['approved', 'part_paid'].includes(d.status)) acts.push(`<button class="btn sec" id="ihand">${d.status === 'part_paid' ? 'Send link for balance' : d.handed_at ? 'Send to Accounts again' : 'Send to Accounts'}</button>`);
  if (!isNew && poCan('procurement', 'admin') && ['approved', 'part_paid'].includes(d.status)) acts.push('<button class="btn" id="ipay">Record payment</button>');
  view.innerHTML = `<p class="crumbs"><a id="icr">Invoices</a> / ${isNew ? 'New' : esc(d.inv_no)}</p>${pageHead(isNew ? 'New invoice' : `${esc(d.inv_no)} ${wfBadge(d.status)}`, acts.join(''))}
    ${isNew ? '' : wfStepper([['draft', 'Draft'], ['submitted', 'Approval'], ['approved', 'Approved'], ['part_paid', 'Part paid'], ['paid', 'Paid']], d.status)}
    ${!isNew && d.handed_at ? `<p class="mute">Sent to Accounts by <b>${esc(d.handed_by_name)}</b> on ${esc(fmtWhen(d.handed_at))}${d.handover_note ? ' - ' + esc(d.handover_note) : ''}.</p>` : ''}
    ${!isNew && d.kind === 'advance' ? '<p class="mute">Advance payment certificate: approved at the step "Advance payment certificate" (Approval settings), then sent to Accounts.</p>' : ''}
    ${!isNew && d.match_flag ? `<p class="err">3-way match flagged at submit: ${esc(d.match_flag)}</p>` : ''}
    <div class="pdgrid"><div>
      <div class="card"><div class="kv2"><div><label>Order</label><div class="ro"><b>${esc(base)}</b> ${doc ? esc(doc.doc_type) : ''}</div></div><div><label>Vendor</label><div class="ro">${esc(doc ? doc.vendor_name : '')}</div></div>
        <div><label>Kind</label>${edit ? `<select id="ikind"><option value="bill" ${d && d.kind === 'bill' || (isNew && preKind === 'bill') ? 'selected' : ''}>Bill (against receipt)</option><option value="advance" ${d && d.kind === 'advance' || (isNew && preKind === 'advance') ? 'selected' : ''}>Advance</option>${isNew ? `${doc && doc.doc_type === 'WO' ? '<option value="ra">RA bill (running account)</option>' : ''}<option value="final">Final payment certificate</option>` : ''}</select>` : `<div class="ro">${d.kind === 'advance' ? 'Advance' : 'Bill'}</div>`}</div>
        <div><label>Invoice number</label>${edit ? `<input id="ino" value="${esc(d ? d.inv_no : '')}">` : `<div class="ro">${esc(d.inv_no)}</div>`}</div>
        <div><label>Invoice date</label>${edit ? `<input id="idt" type="date" value="${esc(d ? d.inv_date : new Date().toISOString().slice(0, 10))}">` : `<div class="ro">${esc(poDate(d.inv_date))}</div>`}</div>
        <div><label>Taxable amount</label>${edit ? `<input id="itx" type="number" min="0" step="any" value="${esc(d ? d.taxable : pre ? pre.tx : '')}">` : `<div class="ro">${poMoney(d.taxable)}</div>`}</div>
        <div><label>GST amount</label>${edit ? `<input id="igs" type="number" min="0" step="any" value="${esc(d ? d.gst : pre ? pre.gs : '')}">` : `<div class="ro">${poMoney(d.gst)}</div>`}</div>
        ${advOn ? `<div id="iadvw"><label>Advance adjusted (deducted from this bill)</label>${edit ? `<input id="imob" readonly tabindex="-1" value="${d && numv(d.mobil_amt) ? esc(d.mobil_amt) : ''}">` : `<div class="ro">${poMoney(d.mobil_amt)}</div>`}</div>` : ''}
        <div class="wide2"><label>Note</label>${edit ? `<textarea id="inote" rows="2">${esc(d ? d.note : '')}</textarea>` : `<div class="ro">${esc(d.note) || '-'}</div>`}</div></div>
        ${pre ? '<p class="mute">The amounts are filled from approved receipts that are not yet billed. Change them to match the supplier bill.</p>' : ''}
        ${advOn && edit ? `<p class="mute">Advance paid on this order: ${poMoney(match.advance)}. Still to recover: ${poMoney(match.adv_left)}. The system recovers it pro-rata to the order value. The last bill takes what is left. It cannot be changed here.</p>` : ''}
        <div class="trow grand"><span>Net payable</span><b id="inet">${d ? poMoney(d.total) : poMoney(pre ? numv(pre.tx) + numv(pre.gs) : 0)}</b></div></div>
      ${isNew ? '' : `<div class="card"><h3 style="margin-top:0">Payments</h3>${pays.length ? `<div class="tw"><table><thead><tr><th>Date</th><th class="num">Amount</th><th>Reference</th><th>By</th></tr></thead><tbody>${pays.map(p => `<tr><td>${esc(poDate(p.paid_on))}</td><td class="num">${poMoney(p.amount)}</td><td>${esc(p.ref)}</td><td>${esc(p.by_name)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="mute">No payment yet.</p>'}
        <div class="trow grand"><span>Balance</span><b>${poMoney(bal)}</b></div></div>`}
    </div><div>${matchCard}${isNew ? '' : sideBoxes}</div></div>`;
  $('#icr').onclick = () => go('#/po/invoices');
  // advance adjusted on this bill: typed value, or the pro-rata default when the box is empty (not for an advance)
  const mobNow = () => {
    const mi = $('#imob'); if (!mi || !match || (edit && mval('ikind') === 'advance')) return 0;
    const dflt = advPro(match.advance, match.adv_recovered, match.ordered, match.invoiced, numv(mval('itx')) + numv(mval('igs')));
    return dflt || 0;
  };
  const updNet = () => {
    if (!edit) return;
    const tx = numv(mval('itx')), gs = numv(mval('igs')), mi = $('#imob'), isAdv = mval('ikind') === 'advance';
    if (mi) { const dflt = advPro(match.advance, match.adv_recovered, match.ordered, match.invoiced, tx + gs); mi.value = (dflt || 0).toFixed(2); const w = $('#iadvw'); if (w) w.style.display = isAdv ? 'none' : ''; }
    const n = $('#inet'); if (n) n.textContent = poMoney(tx + gs - mobNow());
  };
  ['itx', 'igs'].forEach(x => { const el = $('#' + x); if (el) el.oninput = updNet; });
  updNet();
  if (isNew && $('#ikind')) $('#ikind').onchange = e => { if (e.target.value === 'ra') go('#/po/invoice/newra-' + docId); else if (e.target.value === 'final') go('#/po/invoice/newfin-' + docId); else updNet(); };
  on3('ihand', async () => accSend([d.id], reload));
  const head = () => ({ kind: mval('ikind'), inv_no: mval('ino'), inv_date: mval('idt'), taxable: numv(mval('itx')), gst: numv(mval('igs')), note: mval('inote'), mobil_amt: mobNow() });
  on3('isave', async () => { const nid = await rpc('invoice_save', { p_id: isNew ? null : d.id, p_doc: isNew ? docId : d.document_id, p_head: head() }); toast('Saved'); if (isNew) go('#/po/invoice/' + nid); else reload(); });
  on3('isub', async () => { await rpc('invoice_save', { p_id: d.id, p_doc: d.document_id, p_head: head() }); toast(submitMsg(await rpc('invoice_submit', { p_id: d.id }))); reload(); });
  on3('ipay', async () => modal({ title: 'Record payment', body: `<p class="mute">Balance: ${poMoney(bal)}</p><label>Amount</label><input id="pam" type="number" min="0" step="any" value="${bal > 0 ? bal.toFixed(2) : ''}"><label>Date</label><input id="pdt" type="date" value="${new Date().toISOString().slice(0, 10)}"><label>Reference (UTR / cheque no)</label><input id="pref">`, save: 'Record',
    onSave: async () => { await rpc('invoice_pay', { p_id: d.id, p_amount: numv(mval('pam')), p_date: mval('pdt') || null, p_ref: mval('pref') }); }, after: () => { toast('Payment recorded'); reload(); } }));
  if (!isNew) { flowRender('invoice', d.id, reload).catch(() => { }); evRender('invoice', d.id); poFilesBox('invoice', d.id, true); accLinkNote(d).catch(() => { }); }
}

/* ---------- Install ---------- */
const IS = { d: null, lines: [] };
async function poInstalls() {
  const canA = canEdit(), canS = poCan('procurement', 'admin');
  return wfList({ key: 'install', title: 'Add asset/stock', hint: 'Where an asset or stock item enters the inventory. Install received items from an approved order into a room or the store, or add an asset or stock directly when there is no PO (opening stock, gifts, old assets), or import many from Excel.', table: 'po_installs',
    head: (canA || canS ? '<button class="btn sec" id="addimp">Import from Excel</button>' : '') + (canA ? '<button class="btn sec" id="addas">+ Add asset (no PO)</button>' : '') + (canS ? '<button class="btn sec" id="addst">+ Add stock (no PO)</button>' : ''),
    onInit: () => { if ($('#addimp')) $('#addimp').onclick = () => go('#/import'); if ($('#addas')) $('#addas').onclick = () => go('#/form'); if ($('#addst')) $('#addst').onclick = () => stockSetDialog('', '', () => go('#/po/stock')); },
    open: ['draft', 'submitted'], statuses: ['draft', 'submitted', 'approved'], route: '#/po/install/', newBtn: poCan('procurement', 'admin') ? '+ Install received items' : '', empty: 'No installs yet.',
    cols: [['Number', r => `<b>${esc(r.install_no)}</b>`, 'nw', 1], ['Order', r => r.base_no, 'nw'], ['Project', r => propName(r.property_id)], ['Where', r => r.to_store ? 'Store' : (S.allRooms.find(x => x.id === r.room_id) || {}).name || '-'], ['Entered by', r => r.created_by_name || ''], ['Status', r => wfBadge(r.status), '', 1]],
    onNew: () => docPick('Install items from which order?', async id => { go('#/po/install/' + await rpc('install_create', { p_doc: id })); }) });
}
async function poInstall(id) {
  await poLoad();
  const [a, b, c] = await Promise.all([sb.from('po_installs').select('*').eq('id', id).maybeSingle(), sb.from('po_install_lines').select('*').eq('install_id', id).order('item_name'), sb.from('po_install_assets').select('asset_id').eq('install_id', id)]);
  if (a.error) throw a.error; if (b.error) throw b.error;
  const d = a.data; if (!d) { view.innerHTML = '<div class="card">Install not found.</div>'; return; }
  IS.d = d; IS.lines = (b.data || []).map(x => ({ ...x }));
  const edit = d.status === 'draft' && poCan('procurement', 'admin'), reload = () => poInstall(id).catch(fail), made = (c.data || []).length;
  const roomsFor = p => S.rooms.filter(r => r.property_id === p).sort((x, y) => x.name.localeCompare(y.name, undefined, { numeric: true }));
  view.innerHTML = `<p class="crumbs"><a id="scr">Add asset/stock</a> / ${esc(d.install_no)}</p>${pageHead(`${esc(d.install_no)} ${wfBadge(d.status)}`, edit ? '<button class="btn sec" id="ssave">Save</button><button class="btn" id="ssub">Submit for approval</button>' : '')}
    ${wfStepper([['draft', 'Draft'], ['submitted', 'Approval'], ['approved', 'Installed']], d.status)}
    <div class="pdgrid"><div>
      <div class="card"><div class="kv2"><div><label>Order</label><div class="ro">${esc(d.base_no)}</div></div>
        <div><label>Project</label>${edit ? `<select id="sprop"><option value="">Choose project</option>${S.props.map(p => `<option value="${p.id}" ${p.id === d.property_id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>` : `<div class="ro">${esc(propName(d.property_id))}</div>`}</div>
        <div><label>Room</label>${edit ? '<select id="sroom"></select>' : `<div class="ro">${d.to_store ? 'Store' : esc((S.allRooms.find(x => x.id === d.room_id) || {}).name || '-')}</div>`}</div>
        ${edit ? '<div><label class="chk"><input type="checkbox" id="sstore"> Put in the store (no room yet)</label></div>' : ''}
        <div class="wide2"><label>Note</label>${edit ? `<textarea id="snote" rows="2">${esc(d.note)}</textarea>` : `<div class="ro">${esc(d.note) || '-'}</div>`}</div></div></div>
      <div class="card"><h3 style="margin-top:0">Items to install</h3><div class="tw"><table><thead><tr><th>Item</th><th>Asset type</th><th>Description</th><th class="num">Cost each</th><th class="num">Quantity</th></tr></thead><tbody id="slines">
        ${IS.lines.map((l, i) => edit ? `<tr data-i="${i}"><td><b>${esc(l.item_name)}</b></td><td><input data-f="item_type" value="${esc(l.item_type)}"></td><td><input data-f="description" value="${esc(l.description)}"></td><td class="num">${poMoney(l.unit_cost)}</td><td><input data-f="qty" type="number" min="0" max="500" step="1" value="${esc(l.qty)}" style="width:80px"></td></tr>`
          : `<tr><td><b>${esc(l.item_name)}</b></td><td>${esc(l.item_type)}</td><td>${esc(l.description)}</td><td class="num">${poMoney(l.unit_cost)}</td><td class="num">${esc(l.qty)}</td></tr>`).join('')}</tbody></table></div>
        <p class="mute">${edit ? 'Each unit becomes one asset. Asset type should match a name in the Asset Manager item list so the category is picked up. At most 500 per line at a time.' : d.status === 'approved' ? `${made} assets were created. <a href="#/assets">Open the Asset Manager</a> to print labels.` : ''}</p></div>
    </div><div>${sideBoxes}</div></div>`;
  $('#scr').onclick = () => go('#/po/installs');
  if (edit) {
    const fillRooms = () => { const p = $('#sprop').value; $('#sroom').innerHTML = '<option value="">Choose room</option>' + (p ? roomsFor(p) : []).map(r => `<option value="${r.id}" ${r.id === d.room_id ? 'selected' : ''}>${esc(r.name)}</option>`).join(''); $('#sroom').disabled = $('#sstore').checked; };
    $('#sstore').checked = !!d.to_store; $('#sprop').onchange = () => { d.room_id = null; fillRooms(); }; $('#sstore').onchange = fillRooms; fillRooms();
    view.oninput = e => { const tr = e.target.closest('#slines tr[data-i]'); if (tr && e.target.dataset.f) IS.lines[Number(tr.dataset.i)][e.target.dataset.f] = e.target.value; };
    const save = () => rpc('install_save', { p_id: d.id, p_head: { property_id: mval('sprop') || null, room_id: $('#sstore').checked ? null : (mval('sroom') || null), to_store: $('#sstore').checked, note: mval('snote') }, p_lines: IS.lines.map(l => ({ id: l.id, qty: Math.floor(numv(l.qty)), item_type: l.item_type, description: l.description || '' })) });
    on3('ssave', async () => { await save(); toast('Saved'); reload(); });
    on3('ssub', async () => { await save(); toast(submitMsg(await rpc('install_submit', { p_id: d.id }))); reload(); });
  }
  flowRender('install', d.id, reload).catch(() => { }); evRender('install', d.id); poFilesBox('install', d.id, true);
}

/* ---------- Discard ---------- */
const DIS_METHOD = { scrap: 'Scrap', sold: 'Sold', donated: 'Donated', lost: 'Lost', beyond_repair: 'Beyond repair' };
async function poDiscards() {
  return wfList({ key: 'discard', title: 'Discard (write-off)', hint: 'Take an asset out of service, or write off stock, with a reason and approval. An asset is deactivated with its full history kept, never deleted. Written-off stock leaves the inventory.', table: 'po_discards', select: '*, assets(tag_no,item_type,property_id)',
    open: ['draft', 'submitted'], statuses: ['draft', 'submitted', 'approved'], route: '#/po/discard/', newBtn: '+ New discard', empty: 'No discards yet.',
    cols: [['Number', r => `<b>${esc(r.discard_no)}</b>`, 'nw', 1], ['Item', r => r.assets ? `${tagOf(r.assets)} ${esc(r.assets.item_type)}` : r.item_id ? `Stock: ${esc(((PO.items.find(i => i.id === r.item_id) || {}).name) || '')} x ${numv(r.qty)}` : '-', '', 1], ['Project', r => r.assets ? propName(r.assets.property_id) : r.property_id ? propName(r.property_id) : ''], ['Method', r => DIS_METHOD[r.method] || r.method], ['Recovery', r => poMoney0(r.recovery_value), 'num'], ['Entered by', r => r.created_by_name || ''], ['Status', r => wfBadge(r.status), '', 1]],
    onNew: () => modal({ title: 'New discard', body: `<label>What is being discarded</label><select id="dkind"><option value="asset">An asset (by tag)</option><option value="stock">Stock items (by quantity)</option></select>
      <div id="dasset"><label>Asset tag number</label><input id="dtag" inputmode="numeric" placeholder="e.g. 1234 or AST-01234"></div>
      <div id="dstock" style="display:none"><label>Project</label><select id="dprop"><option value="">Choose</option>${(S.props || []).map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select><label>Item</label><select id="ditem"><option value="">Choose</option>${PO.items.filter(i => i.active && !i.is_asset).map(i => `<option value="${i.id}">${esc(i.name)}</option>`).join('')}</select><label>Quantity to write off</label><input id="dqty" type="number" min="0" step="any"></div>
      <label>Method</label><select id="dmeth">${Object.entries(DIS_METHOD).map(e => `<option value="${e[0]}">${e[1]}</option>`).join('')}</select>
      <label>Reason (required)</label><textarea id="drsn" rows="2"></textarea><label>Recovery value (sale or scrap proceeds)</label><input id="drec" type="number" min="0" step="any" value="0"><label>Note</label><input id="dnote">`, save: 'Create draft',
      init: () => { $('#dkind').onchange = () => { const st = $('#dkind').value === 'stock'; $('#dasset').style.display = st ? 'none' : ''; $('#dstock').style.display = st ? '' : 'none'; }; },
      onSave: async () => {
        if (mval('dkind') === 'stock') { go('#/po/discard/' + await rpc('discard_create_stock', { p_property: mval('dprop') || null, p_item: mval('ditem') || null, p_qty: numv(mval('dqty')), p_method: mval('dmeth'), p_reason: mval('drsn'), p_recovery: numv(mval('drec')), p_note: mval('dnote') })); return; }
        const n = (mval('dtag').match(/(\d+)\s*$/) || [])[1]; if (!n) throw new Error('Enter the asset tag number.');
        const { data, error } = await sb.from('assets').select('id,tag_no,item_type').eq('tag_no', Number(n)).maybeSingle(); if (error) throw error; if (!data) throw new Error('No asset with that tag.');
        go('#/po/discard/' + await rpc('discard_create', { p_asset: data.id, p_method: mval('dmeth'), p_reason: mval('drsn'), p_recovery: numv(mval('drec')), p_note: mval('dnote') }));
      } }) });
}
async function poDiscard(id) {
  await poLoad();
  const { data: d, error } = await sb.from('po_discards').select('*, assets(tag_no,item_type,property_id,room_id,purchase_cost,active)').eq('id', id).maybeSingle();
  if (error) throw error; if (!d) { view.innerHTML = '<div class="card">Discard not found.</div>'; return; }
  const edit = d.status === 'draft' && (poCan('procurement', 'admin') || d.created_by === S.userId), reload = () => poDiscard(id).catch(fail), a = d.assets || {};
  view.innerHTML = `<p class="crumbs"><a id="dcr">Discards</a> / ${esc(d.discard_no)}</p>${pageHead(`${esc(d.discard_no)} ${wfBadge(d.status)}`, edit ? '<button class="btn sec" id="dsave">Save</button><button class="btn" id="dsub">Submit for approval</button>' : '')}
    ${wfStepper([['draft', 'Draft'], ['submitted', 'Approval'], ['approved', 'Discarded']], d.status)}
    <div class="pdgrid"><div><div class="card"><div class="kv2">${d.item_id ? `<div><label>Stock item</label><div class="ro"><b>${esc((PO.items.find(i => i.id === d.item_id) || {}).name)}</b> x ${numv(d.qty)} ${esc((PO.items.find(i => i.id === d.item_id) || {}).unit)}</div></div><div><label>Project</label><div class="ro">${esc(propName(d.property_id))}</div></div>`
      : `<div><label>Asset</label><div class="ro"><b>${a.tag_no ? tagOf(a) : ''}</b> ${esc(a.item_type)}</div></div><div><label>Project</label><div class="ro">${esc(propName(a.property_id))}</div></div>
      <div><label>Purchase cost</label><div class="ro">${poMoney(a.purchase_cost)}</div></div>`}
      <div><label>Method</label>${edit ? `<select id="dmeth">${Object.entries(DIS_METHOD).map(e => `<option value="${e[0]}" ${e[0] === d.method ? 'selected' : ''}>${e[1]}</option>`).join('')}</select>` : `<div class="ro">${esc(DIS_METHOD[d.method] || d.method)}</div>`}</div>
      <div><label>Recovery value</label>${edit ? `<input id="drec" type="number" min="0" step="any" value="${esc(d.recovery_value)}">` : `<div class="ro">${poMoney(d.recovery_value)}</div>`}</div>
      <div class="wide2"><label>Reason</label>${edit ? `<textarea id="drsn" rows="2">${esc(d.reason)}</textarea>` : `<div class="ro">${esc(d.reason)}</div>`}</div>
      <div class="wide2"><label>Note</label>${edit ? `<input id="dnote" value="${esc(d.note)}">` : `<div class="ro">${esc(d.note) || '-'}</div>`}</div></div>
      ${d.status === 'approved' ? (d.item_id ? '<p class="mute">The quantity was taken out of the inventory.</p>' : '<p class="mute">The asset is deactivated. Its history stays in the Asset Manager.</p>') : ''}</div></div><div>${sideBoxes}</div></div>`;
  $('#dcr').onclick = () => go('#/po/discards');
  const save = () => rpc('discard_save', { p_id: d.id, p_method: mval('dmeth'), p_reason: mval('drsn'), p_recovery: numv(mval('drec')), p_note: mval('dnote') });
  on3('dsave', async () => { await save(); toast('Saved'); reload(); });
  on3('dsub', async () => { await save(); toast(submitMsg(await rpc('discard_submit', { p_id: d.id }))); reload(); });
  flowRender('discard', d.id, reload).catch(() => { }); evRender('discard', d.id);
}

/* ---------- Approval settings (admin) ---------- */
const AF = { step: 'po', proj: '', rules: [] };
async function poFlowSettings() {
  await poLoad();
  const [st, rl, pe] = await Promise.all([sb.from('po_flow_steps').select('*').order('sort'), sb.from('po_flow_rules').select('*'), rpc('po_people')]);
  if (st.error) throw st.error; if (rl.error) throw rl.error;
  const steps = st.data, rules = rl.data || [], people = pe || [], pname = id => (people.find(p => p.id === id) || { name: '?' }).name;
  const load = () => { AF.rules = rules.filter(r => r.step === AF.step && (r.project_id || '') === AF.proj).map(r => ({ level: r.level, user_id: r.user_id, min_amount: numv(r.min_amount), mode: r.mode })); };
  load();
  const summary = s => { const all = rules.filter(r => r.step === s && !r.project_id), ov = new Set(rules.filter(r => r.step === s && r.project_id).map(r => r.project_id));
    const lv = [...new Set(all.map(r => r.level))].sort(); return `${lv.length ? lv.map(l => 'L' + l + ': ' + all.filter(r => r.level === l).map(r => pname(r.user_id)).join(' / ')).join('  >  ') : '<span class="mute">nobody set</span>'}${ov.size ? ` <small class="mute">+ ${ov.size} project override${ov.size > 1 ? 's' : ''}</small>` : ''}`; };
  const edRows = () => AF.rules.map((r, i) => `<tr data-i="${i}"><td><select data-f="level">${[1, 2, 3, 4, 5].map(n => `<option value="${n}" ${n === r.level ? 'selected' : ''}>Level ${n}</option>`).join('')}</select></td>
    <td><select data-f="user_id">${people.map(p => `<option value="${p.id}" ${p.id === r.user_id ? 'selected' : ''}>${esc(p.name)} (${esc(p.po_role)})</option>`).join('')}</select></td>
    <td><input data-f="min_amount" type="number" min="0" step="any" value="${esc(r.min_amount)}" style="width:120px"></td>
    <td><select data-f="mode"><option value="any" ${r.mode === 'any' ? 'selected' : ''}>Any one</option><option value="all" ${r.mode === 'all' ? 'selected' : ''}>Everyone at this level</option></select></td><td><button class="btn sec sm" data-del="${i}">&times;</button></td></tr>`).join('') || '<tr><td colspan="5" class="mute">No approver set here.</td></tr>';
  view.innerHTML = `${pageHead('Approval settings')}
    <p class="mute">After each step an approval can be required. Levels go in order (Level 1, then 2, and so on). A level applies only when the amount reaches its minimum. A project can have its own approvers; if it has none, the "All properties" set is used. The person who submits is never their own approver. An ultimate approver can approve anything in one go.</p>
    <p class="mute"><b>Simple approval:</b> add an approver with From amount 0 and every request at this step needs them, whatever its value. <b>In sequence:</b> add Level 2, Level 3 and so on (for example cluster manager, then VP, then CEO); the next level starts only after the one before it approves. <b>By email:</b> when a level starts, its approvers are emailed a personal link to approve, reject or ask a question without logging in (set the sending account in PO settings, Email sending).</p>
    <div class="card"><h3 style="margin-top:0">Steps</h3><div class="tw"><table><thead><tr><th>Step</th><th>Approval required</th><th>Default approvers (all projects)</th></tr></thead><tbody>
      ${steps.map(s => `<tr><td><b>${esc(s.label)}</b></td><td><label class="chk"><input type="checkbox" data-en="${s.step}" ${s.enabled ? 'checked' : ''}> ${s.enabled ? 'On' : 'Off (auto-approved)'}</label></td><td>${summary(s.step)}</td></tr>`).join('')}</tbody></table></div></div>
    <div class="card"><h3 style="margin-top:0">Approvers for a step</h3><div class="filters"><select id="afs">${steps.map(s => `<option value="${s.step}" ${s.step === AF.step ? 'selected' : ''}>${esc(s.label)}</option>`).join('')}</select>
      <select id="afp"><option value="">All projects (default)</option>${PO.projects.filter(p => p.active).map(p => `<option value="${p.id}" ${p.id === AF.proj ? 'selected' : ''}>${esc(p.name)} only</option>`).join('')}</select></div>
      <div class="tw"><table><thead><tr><th>Level</th><th>Approver</th><th>From amount (Rs)</th><th>Rule</th><th></th></tr></thead><tbody id="afr">${edRows()}</tbody></table></div>
      <div class="pa" style="margin-top:8px"><button class="btn sec sm" id="afadd">+ Add approver</button><button class="btn" id="afsave">Save these approvers</button></div>
      <p class="mute">Saving with no rows clears this set (for a project, it goes back to using the default).</p></div>
    <div class="card"><h3 style="margin-top:0">Ultimate approvers</h3><p class="mute">These people can approve any request, in any project and at any step.</p>
      ${people.map(p => `<label class="chk" style="display:block;margin:4px 0"><input type="checkbox" data-ul="${p.id}" ${p.ultimate ? 'checked' : ''}> ${esc(p.name)} <small class="mute">${esc(p.email)} - ${esc(p.po_role)}</small></label>`).join('')}</div>`;
  view.onchange = async e => {
    try {
      if (e.target.dataset.en) { await rpc('po_flow_enable', { p_step: e.target.dataset.en, p_on: e.target.checked }); toast('Saved'); poFlowSettings().catch(fail); }
      else if (e.target.dataset.ul) { await rpc('po_ultimate_set', { p_user: e.target.dataset.ul, p_on: e.target.checked }); toast('Saved'); }
      else if (e.target.id === 'afs' || e.target.id === 'afp') { AF.step = $('#afs').value; AF.proj = $('#afp').value; load(); $('#afr').innerHTML = edRows(); }
      else if (e.target.dataset.f) { const tr = e.target.closest('tr[data-i]'); AF.rules[Number(tr.dataset.i)][e.target.dataset.f] = ['level', 'min_amount'].includes(e.target.dataset.f) ? numv(e.target.value) : e.target.value; }
    } catch (er) { fail(er); poFlowSettings().catch(fail); }
  };
  $('#afr').onclick = e => { const b = e.target.closest('[data-del]'); if (b) { AF.rules.splice(Number(b.dataset.del), 1); $('#afr').innerHTML = edRows(); } };
  on3('afadd', async () => { AF.rules.push({ level: AF.rules.length ? Math.max(...AF.rules.map(r => r.level)) : 1, user_id: people[0] && people[0].id, min_amount: 0, mode: 'any' }); $('#afr').innerHTML = edRows(); });
  on3('afsave', async () => { await rpc('po_flow_save', { p_step: AF.step, p_project: AF.proj || null, p_rules: AF.rules }); toast('Approvers saved'); poFlowSettings().catch(fail); });
}

/* ---------- Companies master ---------- */
async function poCompanies() {
  await poLoad();
  const { data, error } = await sb.from('po_companies').select('*').order('name'); if (error) throw error;
  const canEdit = poCan('procurement', 'admin');
  view.innerHTML = `${mastersStrip('company')}<p class="mute" style="margin:0 4px 8px">Nothing is ever deleted here. Deactivate hides it everywhere; Reactivate brings it back.</p>${pageHead('Companies', canEdit ? '<button class="btn" id="cnew">+ Add company</button>' : '')}<p class="mute">One list of companies. A company is chosen on an indent as the billing company and its name, GSTIN, PAN and address are printed on the order. The default company supplies the heading printed on QR labels.</p>
    <div class="tw"><table><thead><tr><th>Name</th><th>Branch</th><th>State</th><th>GSTIN</th><th>PAN</th><th>QR label heading</th><th>Default</th><th>Active</th></tr></thead><tbody>${(data || []).map(c => `<tr class="clk ${c.active ? '' : 'off'}" data-id="${c.id}"><td><b>${esc(c.name)}</b></td><td>${esc(c.branch)}</td><td>${esc(c.state)}</td><td>${esc(c.gstin)}</td><td>${esc(c.pan)}</td><td>${esc(c.label_title)}</td><td>${c.is_default ? '<span class="badge working">Default</span>' : ''}</td><td>${c.active ? 'Yes' : 'No'}</td></tr>`).join('') || '<tr><td colspan="8" class="mute">No companies yet.</td></tr>'}</tbody></table></div>`;
  const form = c => modal({ title: c ? 'Edit company' : 'Add company', body: `<label>Company name *</label><input id="cn" value="${esc(c && c.name)}"><label>Branch</label><input id="cb" value="${esc(c && c.branch)}"><label>State</label><input id="cs" value="${esc(c && c.state)}">
    <label>GSTIN</label><input id="cg" value="${esc(c && c.gstin)}"><label>PAN</label><input id="cp" value="${esc(c && c.pan)}"><label>Address</label><textarea id="ca" rows="3">${esc(c && c.address)}</textarea>
    <label>Heading printed on QR labels</label><input id="cl" value="${esc(c && c.label_title)}" placeholder="CLSPL Asset">
    <label class="chk"><input type="checkbox" id="cdef" ${c && c.is_default ? 'checked' : ''}> Default company (its heading is used on QR labels)</label>
    ${c ? `<label class="chk"><input type="checkbox" id="cact" ${c.active ? 'checked' : ''}> Active</label>` : ''}`, save: 'Save',
    onSave: async () => {
      if (!mval('cn')) throw new Error('Enter the company name.');
      await rpc('company_save', { p_id: c ? c.id : null, p_row: { name: mval('cn'), branch: mval('cb'), state: mval('cs'), gstin: mval('cg'), pan: mval('cp'), address: mval('ca'), label_title: mval('cl'), is_default: $('#cdef').checked, active: c ? $('#cact').checked : true } });
    }, after: async () => { toast('Saved'); if (typeof loadMaster === 'function') await loadMaster().catch(() => { }); PO.loaded = false; poCompanies().catch(fail); } });
  on3('cnew', async () => form(null));
  view.onclick = e => { const tr = e.target.closest('tr.clk'); if (tr && canEdit) form((data || []).find(x => x.id === tr.dataset.id)); };
}

/* ---------- Data check and sign-ins ---------- */
const DC = { f: 'bad' };
const DC_GO = [[/nobody set|approvals on/i, '#/po/flow', 'Open approval settings'], [/3-way|invoice/i, '#/po/invoices', 'Open invoices'], [/no items|snapshot|without a vendor|amendment/i, '#/po/docs', 'Open orders'], [/vendor/i, '#/po/masters/vendors', 'Open vendors'], [/project/i, '#/po/masters/projects', 'Open projects'], [/items with/i, '#/po/masters/items', 'Open items'], [/approvals waiting/i, '#/po/inbox', 'Open approvals']];
async function poDataCheck() {
  const rows = (await rpc('po_data_check')).map(r => ({ ...r, n: Number(r.count) || 0 })).sort((a, b) => b.n - a.n);
  const bad = rows.filter(r => r.n > 0), ok = rows.filter(r => r.n === 0), tot = bad.reduce((t, r) => t + r.n, 0);
  const col = n => n >= 10 ? '#e11d48' : n > 0 ? '#f59e0b' : '#16a34a', show = DC.f === 'all' ? rows : DC.f === 'ok' ? ok : bad;
  const card = r => { const ex = String(r.detail || '').split(', ').filter(Boolean), g = DC_GO.find(x => x[0].test(r.check));
    const lk = g && r.n ? g[1] : ''; return `<div class="dccard ${lk ? 'dcl' : ''}" ${lk ? `data-go="${lk}" tabindex="0" role="link" title="${esc(g[2])}"` : ''} style="border-top-color:${col(r.n)}"><div class="dcn" style="color:${col(r.n)}">${r.n}</div><div class="dct">${esc(r.check)}</div>
      ${ex.length ? `<div class="dcx">${ex.slice(0, 6).map(x => `<span>${esc(x)}</span>`).join('')}${r.n > 6 ? `<span>+ ${r.n - 6} more</span>` : ''}</div>` : `<div class="mute">${r.n ? '' : 'Nothing to fix.'}</div>`}
      ${g && r.n ? `<div class="dcg"><a class="btn sec sm" href="${g[1]}">${g[2]}</a></div>` : ''}</div>`; };
  view.innerHTML = `${pageHead('Data check', '')}<p class="mute">Read-only checks on the procurement data. Nothing here changes any record. Fix the items on each card where they are kept, then open this page again.</p>
    <div class="stats"><div class="stat" style="border-left-color:#7c3aed"><b>${rows.length}</b><span>Checks run</span></div><div class="stat" style="border-left-color:${bad.length ? '#e11d48' : '#16a34a'}"><b>${bad.length}</b><span>Need attention</span></div><div class="stat" style="border-left-color:#16a34a"><b>${ok.length}</b><span>Clean</span></div><div class="stat" style="border-left-color:#f59e0b"><b>${tot}</b><span>Records to look at</span></div></div>
    <div class="filters">${[['bad', 'Need attention ' + bad.length], ['ok', 'Clean ' + ok.length], ['all', 'All ' + rows.length]].map(x => `<button class="chip ${DC.f === x[0] ? 'on' : ''}" data-f="${x[0]}">${x[1]}</button>`).join('')}</div>
    ${show.length ? `<div class="dcgrid">${show.map(card).join('')}</div>` : `<div class="card"><p>${DC.f === 'bad' ? 'Everything looks clean. Nothing needs attention.' : 'No checks in this view.'}</p></div>`}`;
  view.querySelectorAll('[data-f]').forEach(b => { b.onclick = () => { DC.f = b.dataset.f; poDataCheck().catch(fail); }; });
  view.querySelectorAll('.dccard[data-go]').forEach(c => { c.onclick = () => go(c.dataset.go); c.onkeydown = e => { if (e.key === 'Enter') go(c.dataset.go); }; });
}

/* ---------- vendor onboarding ---------- */
const VSEL = { st: 'all', q: '' };
async function poVendors() {
  if (!poCan('procurement', 'admin')) { view.innerHTML = '<div class="card">Only Procurement or Admin can onboard vendors.</div>'; return; }
  const { data, error } = await sb.from('po_vendors').select('id,code,name,gstin,contact,phone,payment_terms,onboarding_status,confirmation_sent_at,active').order('name'); if (error) throw error;
  const draw = () => {
    const q = VSEL.q.toLowerCase(), rows = (data || []).filter(v => (VSEL.st === 'all' || v.onboarding_status === VSEL.st) && (!q || [v.code, v.name, v.gstin, v.contact].some(x => String(x || '').toLowerCase().includes(q))));
    $('#vlb').innerHTML = rows.length ? `<div class="tw"><table><thead><tr><th>Vendor ID</th><th>Name</th><th>GSTIN</th><th>Contact</th><th>Payment terms</th><th>Status</th><th>Email</th></tr></thead><tbody>${rows.slice(0, 300).map(v => `<tr class="clk" data-id="${v.id}"><td class="nw">${esc(v.code)}</td><td><b>${esc(v.name)}</b></td><td>${esc(v.gstin)}</td><td>${esc(v.contact)} ${esc(v.phone)}</td><td>${esc(v.payment_terms)}</td><td>${wfBadge(v.onboarding_status)}</td><td>${v.onboarding_status === 'approved' ? (v.confirmation_sent_at ? 'Sent' : '<span class="mute">not sent</span>') : ''}</td></tr>`).join('')}</tbody></table></div>${rows.length > 300 ? '<p class="mute">Showing the first 300. Search to narrow.</p>' : ''}` : '<p class="mute">No vendors.</p>';
  };
  const n = s => (data || []).filter(v => v.onboarding_status === s).length;
  view.innerHTML = `${pageHead('Vendor onboarding', '<button class="btn" id="vnew">+ Onboard new vendor</button>')}<p class="mute">A new vendor is entered here with bank details (typed twice) and the PAN, GST and cancelled cheque uploads. After approval it gets a Vendor ID and can be used on RFQs and orders. Vendors that existed before this screen are shown as Approved.</p>
    <div class="filters"><input id="vq" placeholder="Search" value="${esc(VSEL.q)}">${[['all', 'All'], ['draft', 'Draft (' + n('draft') + ')'], ['submitted', 'In approval (' + n('submitted') + ')'], ['approved', 'Approved (' + n('approved') + ')']].map(([k, t]) => `<button class="chip ${VSEL.st === k ? 'on' : ''}" data-s="${k}">${t}</button>`).join('')}</div><div class="card" id="vlb"></div>`;
  $('#vnew').onclick = () => go('#/po/vendor/new');
  $('#vq').oninput = e => { VSEL.q = e.target.value; draw(); };
  view.querySelectorAll('[data-s]').forEach(b => { b.onclick = () => { VSEL.st = b.dataset.s; poVendors().catch(fail); }; });
  $('#vlb').onclick = e => { const tr = e.target.closest('tr[data-id]'); if (tr) go('#/po/vendor/' + tr.dataset.id); };
  draw();
}
async function poVendor(id) {
  if (!poCan('procurement', 'admin')) { view.innerHTML = '<div class="card">Only Procurement or Admin can onboard vendors.</div>'; return; }
  const isNew = id === 'new';
  let v = {}, bk = {};
  if (!isNew) {
    const [a, b] = await Promise.all([sb.from('po_vendors').select('*').eq('id', id).maybeSingle(), sb.from('po_vendor_bank').select('*').eq('vendor_id', id).maybeSingle()]);
    if (a.error) throw a.error; if (b.error) throw b.error;
    v = a.data; bk = b.data || {};
    if (!v) { view.innerHTML = '<div class="card">Vendor not found.</div>'; return; }
  }
  const status = isNew ? 'draft' : v.onboarding_status, edit = status === 'draft', reload = () => poVendor(id).catch(fail);
  const fn = p => p ? String(p).split('/').pop().replace(/^(pan|gst|cheque)-\d+\./, '$1.') : '';
  const mask = a => a ? 'XXXXXX' + String(a).slice(-4) : '-';
  const docRow = (kind, label, path, need) => `<div class="doc"><b>${label}</b>${need ? '' : ' <span class="mute">(only if the vendor has a GSTIN)</span>'}<br>${path ? `<a href="#" data-view="${esc(path)}">View ${esc(fn(path))}</a>` : '<span class="mute">Not uploaded</span>'}${edit && !isNew ? `<br><input type="file" data-up="${kind}" accept=".pdf,.jpg,.jpeg,.png">` : ''}</div>`;
  const inp = (idn, label, val, extra) => `<div><label>${label}</label>${edit ? `<input id="${idn}" value="${esc(val)}" ${extra || ''}>` : `<div class="ro">${esc(val) || '-'}</div>`}</div>`;
  const acts = [];
  if (edit) acts.push(`<button class="btn sec" id="vsave">Save draft</button>${isNew ? '' : '<button class="btn" id="vsub">Submit for approval</button>'}`);
  const steps = [['draft', 'Draft'], ['submitted', 'Approval'], ['approved', 'Approved']];
  view.innerHTML = `<p class="crumbs"><a id="vcr">Vendor onboarding</a> / ${isNew ? 'New' : esc(v.name)}</p>${pageHead(isNew ? 'New vendor' : `${esc(v.name)} ${wfBadge(status)}`, acts.join(''))}${isNew ? '' : wfStepper(steps, status)}
    ${status === 'approved' ? `<div class="card"><div class="trow grand"><span>Vendor ID</span><b>${esc(v.code)}</b></div><p class="mute">Approved by ${esc(v.approved_by_name)} on ${esc(v.approved_at ? fmtWhen(v.approved_at) : '')}. ${v.confirmation_sent_at ? 'Confirmation email opened on ' + esc(fmtWhen(v.confirmation_sent_at)) + '.' : 'The confirmation email has not been sent yet.'}</p>
      <button class="btn" id="vmail">${v.confirmation_sent_at ? 'Send the confirmation again' : 'Send confirmation email'}</button><p class="mute">This opens your email program with the message filled in (Vendor ID and payment terms). Press Send there. The date is recorded when it opens.</p></div>` : ''}
    <div class="pdgrid"><div>
      <div class="card"><h3 style="margin-top:0">Vendor</h3><div class="kv2">
        <div class="wide2"><label>Vendor name *</label>${edit ? `<input id="vn" value="${esc(v.name)}">` : `<div class="ro">${esc(v.name)}</div>`}</div>
        ${inp('vg', 'GSTIN (NA if none)', v.gstin)}${inp('vp', 'PAN', v.pan)}${inp('vs', 'State', v.state)}${inp('vpt', 'Payment terms', v.payment_terms, 'placeholder="for example 30 days from invoice"')}
        ${inp('vc', 'Contact person', v.contact)}${inp('vph', 'Phone', v.phone)}${inp('ve', 'Email (the confirmation goes here)', v.email)}
        <div class="wide2"><label>Address</label>${edit ? `<textarea id="va" rows="2">${esc(v.address)}</textarea>` : `<div class="ro">${esc(v.address) || '-'}</div>`}</div></div></div>
      <div class="card"><h3 style="margin-top:0">Bank details</h3>${edit ? '<p class="mute">Type the account number twice. Check it against the cancelled cheque.</p>' : ''}<div class="kv2">
        ${inp('bh', 'Account holder name', bk.holder)}${inp('bb', 'Bank', bk.bank)}${inp('bbr', 'Branch', bk.branch)}${inp('bi', 'IFSC', bk.ifsc)}
        ${edit ? `<div><label>Account number</label><input id="ba" value="${esc(bk.account)}" autocomplete="off"></div><div><label>Account number again</label><input id="ba2" value="${esc(bk.account)}" autocomplete="off"></div>` : `<div><label>Account number</label><div class="ro">${mask(bk.account)}</div></div>`}</div></div>
      <div class="card"><h3 style="margin-top:0">Documents</h3>${isNew ? '<p class="mute">Save the draft first, then you can upload the PAN card, GST certificate and cancelled cheque (PDF, JPG or PNG, up to 5 MB each).</p>' : ''}
        ${isNew ? '' : docRow('pan', 'PAN card', v.pan_file, true) + docRow('gst', 'GST certificate, or a declaration if the vendor has no GSTIN', v.gst_file, true) + docRow('cheque', 'Cancelled cheque', v.cheque_file, true)}</div>
    </div><div>${isNew ? '' : sideBoxes}</div></div>`;
  $('#vcr').onclick = () => go('#/po/vendors');
  const head = () => ({ name: mval('vn'), gstin: mval('vg'), pan: mval('vp'), state: mval('vs'), payment_terms: mval('vpt'), contact: mval('vc'), phone: mval('vph'), email: mval('ve'), address: mval('va'), pan_file: v.pan_file, gst_file: v.gst_file, cheque_file: v.cheque_file });
  const bank = () => ({ holder: mval('bh'), bank: mval('bb'), branch: mval('bbr'), ifsc: mval('bi'), account: mval('ba'), account_confirm: mval('ba2') });
  const save = () => rpc('vendor_save', { p_id: isNew ? null : v.id, p_head: head(), p_bank: bank() });
  on3('vsave', async () => { const nid = await save(); await poLoad(true); toast('Saved'); if (isNew) go('#/po/vendor/' + nid); else reload(); });
  on3('vsub', async () => {
    const gstNA = /^(na|n\/a)?$/i.test(mval('vg')), miss = [!v.pan_file && 'PAN card', !v.gst_file && (gstNA ? 'GST declaration (the vendor has no GSTIN)' : 'GST certificate'), !v.cheque_file && 'Cancelled cheque'].filter(Boolean);
    if (miss.length) throw new Error('Upload before submitting: ' + miss.join(', ') + '.');
    await save(); const r = await rpc('vendor_submit', { p_id: v.id }); await poLoad(true); toast(submitMsg(r)); reload(); });
  view.onclick = async e => {
    const a = e.target.closest('[data-view]'); if (!a) return; e.preventDefault();
    const w = window.open('', '_blank');
    try { const { data, error } = await sb.storage.from('vendor-docs').createSignedUrl(a.dataset.view, 300); if (error) throw error; w.location = data.signedUrl; } catch (er) { if (w) w.close(); fail(er); }
  };
  view.onchange = async e => {
    const f = e.target.closest('input[data-up]'); if (!f || !f.files[0]) return;
    try {
      const file = f.files[0], ext = (file.name.split('.').pop() || '').toLowerCase();
      if (!['pdf', 'jpg', 'jpeg', 'png'].includes(ext)) throw new Error('Use a PDF, JPG or PNG file.');
      if (file.size > 5 * 1024 * 1024) throw new Error('The file is larger than 5 MB.');
      const path = `${v.id}/${f.dataset.up}-${Date.now()}.${ext}`;
      const { error } = await sb.storage.from('vendor-docs').upload(path, file, { contentType: file.type || undefined, upsert: false }); if (error) throw error;
      await rpc('vendor_set_file', { p_id: v.id, p_kind: f.dataset.up, p_path: path });
      toast('Uploaded'); const keep = { head: head(), bank: bank() }; v = { ...v, ...keep.head, [f.dataset.up + '_file']: path }; await save().catch(() => { }); reload();
    } catch (er) { fail(er); f.value = ''; }
  };
  on3('vmail', async () => {
    const body = `Dear ${v.contact || v.name},\n\nWe are pleased to confirm that ${v.name} is now registered as a vendor with Curated Living Solutions.\n\nVendor ID: ${v.code}\nPayment terms: ${v.payment_terms || '-'}\n\nPlease quote the Vendor ID on every quotation and invoice.\n\nRegards,\n${(S.profile && S.profile.full_name) || ''}`;
    await rpc('vendor_mark_emailed', { p_id: v.id });
    window.location.href = 'mailto:' + encodeURIComponent(v.email || '') + '?subject=' + encodeURIComponent('Vendor registration confirmed - ' + v.code) + '&body=' + encodeURIComponent(body);
    setTimeout(reload, 800);
  });
  if (!isNew) { flowRender('vendor', v.id, reload).catch(() => { }); evRender('vendor', v.id); }
}
