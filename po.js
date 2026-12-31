/* PO / WO module - part 1: helpers, GST maths, the printable document, document list and document screen.
   Loaded before app.js; it uses the shared helpers from app.js (sb, S, $, esc, modal, ...) only when a function runs. */
const PO = { projects: [], vendors: [], items: [], terms: [], settings: {}, loaded: false, dirty: false };
const poCan = (...r) => r.includes(S.poRole);
const PO_ROLE_LABEL = { user: 'User', procurement: 'Procurement', admin: 'Admin' };
const POSTAT = { draft: 'Draft', submitted: 'Awaiting approval', approved: 'Approved', issued: 'Issued', void: 'Void' };
const poBadge = st => `<span class="badge po-${esc(st)}">${esc(POSTAT[st] || st)}</span>`;
const rnd0 = n => { n = Number(n); return (n < 0 ? -1 : 1) * Math.round(Math.abs(n) + 1e-7); };   // half away from zero, like the database
const r2 = n => rnd0(Number(n) * 100) / 100;
const poMoney = n => (n == null || n === '') ? '-' : Number(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const poMoney0 = n => (n == null || n === '') ? '-' : Number(n).toLocaleString('en-IN', { maximumFractionDigits: 0 });
const poShort = v => { v = Number(v) || 0; return v >= 1e7 ? (v / 1e7).toFixed(2) + ' Cr' : v >= 1e5 ? (v / 1e5).toFixed(2) + ' L' : poMoney0(v); };
const poDate = d => { if (!d) return ''; const x = new Date(String(d).length === 10 ? d + 'T00:00:00' : d); return isNaN(x) ? String(d) : x.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }); };
const poNum = (v, d = 0) => { const n = Number(String(v ?? '').replace(/[,%\s]/g, '')); return isFinite(n) && String(v ?? '').trim() !== '' ? n : d; };
const docNo = d => d.amend_no > 0 ? `${d.base_no}-A${d.amend_no}` : d.base_no;   // the first issue has no -A0
const poClean = s => String(s == null ? '' : s).replace(/-A0\b/g, '');
const poVer = n => n > 0 ? 'A' + n : 'Original';

async function poLoad(force) {
  if (PO.loaded && !force) return;
  const [pr, ve, it, te, se, co] = await Promise.all([fetchAll('po_projects', 'name'), fetchAll('po_vendors', 'name'), fetchAll('po_items', 'code'), fetchAll('po_terms', 'clause_no'), sb.from('po_settings').select('*'), sb.from('po_companies').select('*').order('name')]);
  if (se.error) throw se.error;
  PO.companies = co.error ? [] : (co.data || []);
  PO.projects = pr; PO.vendors = ve; PO.items = it; PO.terms = te;
  PO.settings = {}; (se.data || []).forEach(r => { PO.settings[r.key] = r.value; });
  PO.defProj = null;
  try { const { data: me } = await sb.from('po_roles').select('default_project_id').eq('user_id', S.profile.id).maybeSingle(); PO.defProj = (me && me.default_project_id) || null; } catch (e) { /* default project is optional */ }
  PO.loaded = true;
}
const poProj = id => PO.projects.find(p => p.id === id);
/* Admin only: correct the project and/or CAPEX/OPEX after it was set. A reason is required and goes to the audit log. */
function poAdminFix(entity, id, projectId, expense, label, after) {
  modal({ title: 'Correct project / CAPEX-OPEX' + (label ? ': ' + label : ''), save: 'Save correction', after,
    body: `<p class="mute" style="margin-top:0">${entity === 'indent' ? 'This also moves the quotations and orders made from this indent.' : entity === 'document' ? 'This changes every version of this document.' : ''} The change is recorded in the audit log with your reason.</p>
      <label>Project</label><select id="afxp">${PO.projects.filter(p => p.active || p.id === projectId).map(p => `<option value="${p.id}" ${p.id === projectId ? 'selected' : ''}>${esc(p.name)} (${esc(p.code)})</option>`).join('')}</select>
      <label>CAPEX or OPEX</label><select id="afxe"><option value="">${expense ? 'Keep ' + esc(expense) : 'Not set'}</option>${PD_EXP.map(x => `<option ${x === expense ? 'selected' : ''}>${x}</option>`).join('')}</select>
      <label>Reason (required)</label><textarea id="afxr" rows="2"></textarea>`,
    onSave: async () => {
      if (!mval('afxr')) throw new Error('Give the reason for the correction.');
      const { error } = await sb.rpc('po_admin_fix', { p_entity: entity, p_id: id, p_project: mval('afxp') || null, p_expense: mval('afxe') || null, p_reason: mval('afxr') });
      if (error) throw error; toast('Corrected');
    } });
}
const poVend = id => PO.vendors.find(v => v.id === id);

/* ---------- GST and totals: the same rules as the database (po_recalc) ---------- */
function gstMode(cg, vg) {
  const ch = !['', 'NA'].includes(String(cg || '').trim().toUpperCase()), vh = !['', 'NA'].includes(String(vg || '').trim().toUpperCase());
  if (!vh) return 'none';
  if (!ch) return 'intra';
  return String(cg).trim().slice(0, 2).toUpperCase() === String(vg).trim().slice(0, 2).toUpperCase() ? 'intra' : 'inter';
}
const GST_TEXT = { none: 'No GST (vendor has no GSTIN)', intra: 'CGST + SGST (same state)', inter: 'IGST (different state)' };
function poCalc(items, cgstin, vgstin) {
  const mode = gstMode(cgstin, vgstin); let sub = 0, g = 0;
  const lines = items.map(it => {
    const amt = r2((Number(it.qty) || 0) * (Number(it.rate) || 0));
    let gp = Number(it.gst) || 0; if (gp > 0 && gp < 1) gp *= 100;
    const ga = mode === 'none' ? 0 : r2(amt * gp / 100);
    sub += amt; g += ga; return { amt, gp, ga };
  });
  sub = r2(sub); let cgst = 0, sgst = 0, igst = 0;
  if (mode === 'intra') { cgst = r2(g / 2); sgst = r2(g / 2); } else if (mode === 'inter') igst = r2(g);
  const calc = r2(sub + cgst + sgst + igst), grand = rnd0(calc);
  return { mode, lines, sub, cgst, sgst, igst, grand, roundOff: r2(grand - calc), gstTotal: r2(g) };
}
/* Indian number words */
const W_A = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const W_B = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
const w2 = n => n < 20 ? W_A[n] : W_B[Math.floor(n / 10)] + (n % 10 ? ' ' + W_A[n % 10] : '');
const w3 = n => (n >= 100 ? W_A[Math.floor(n / 100)] + ' Hundred' + (n % 100 ? ' ' : '') : '') + (n % 100 ? w2(n % 100) : '');
function wordsInt(n) {
  if (n === 0) return 'Zero';
  const out = []; const cr = Math.floor(n / 1e7); n %= 1e7; const lk = Math.floor(n / 1e5); n %= 1e5; const th = Math.floor(n / 1e3); n %= 1e3;
  if (cr) out.push(wordsInt(cr) + ' Crore'); if (lk) out.push(w2(lk) + ' Lakh'); if (th) out.push(w2(th) + ' Thousand'); if (n) out.push(w3(n));
  return out.join(' ');
}
function poWords(amount) {
  const n = r2(Math.abs(Number(amount) || 0)), rup = Math.floor(n), ps = Math.round((n - rup) * 100);
  return 'Rupees ' + wordsInt(rup) + (ps ? ' and ' + w2(ps) + ' Paise' : '') + ' Only';
}

/* ---------- amendment comparison (previous version against this one, including GST) ---------- */
function poCompare(prevItems, curItems, mode) {
  const key = it => it.item_code ? 'c:' + String(it.item_code).trim().toLowerCase() : 'n:' + String(it.item_name || '').trim().toLowerCase();
  const val = it => { if (!it) return 0; const amt = r2((Number(it.qty) || 0) * (Number(it.rate) || 0)); let gp = Number(it.gst) || 0; if (gp > 0 && gp < 1) gp *= 100; return r2(amt + (mode === 'none' ? 0 : amt * gp / 100)); };
  const pm = new Map(prevItems.map(i => [key(i), i])), cm = new Map(curItems.map(i => [key(i), i])), rows = [];
  curItems.forEach(c => {
    const p = pm.get(key(c)); const pv = val(p), nv = val(c);
    const type = !p ? 'NEW' : (Number(p.qty) === Number(c.qty) && Number(p.rate) === Number(c.rate) && Number(p.gst) === Number(c.gst)) ? 'UNCHANGED' : 'REVISED';
    rows.push({ item: c.item_name, pq: p ? Number(p.qty) : 0, nq: Number(c.qty), pr: p ? Number(p.rate) : 0, nr: Number(c.rate), pv, nv, delta: r2(nv - pv), type });
  });
  prevItems.forEach(p => { if (!cm.has(key(p))) rows.push({ item: p.item_name, pq: Number(p.qty), nq: 0, pr: Number(p.rate), nr: 0, pv: val(p), nv: 0, delta: r2(-val(p)), type: 'REMOVED' }); });
  return rows;
}

/* ---------- the printable PO / WO (same layout as the old sheet) ---------- */
function poTermsHtml(d, ctx) {
  const proj = ctx.project || {}, ven = ctx.vendor || {}, na = v => (v == null || String(v).trim() === '') ? 'NA' : String(v);
  const map = {
    PAYMENT_TERMS: d.payment_terms, LEAD_TIME: d.lead_time, TRANSPORT: d.transportation, LOADING: d.loading, UNLOADING: d.unloading, MATADI: d.matadi,
    SITE_INCHARGE: proj.incharge, SITE_CONTACT: proj.incharge_phone, COMPANY_NAME: proj.company_name, VENDOR_NAME: ven.name, WORK_PLACE: d.delivery_place,
    VENDOR_CONTACT: ven.contact, VENDOR_PHONE: ven.phone, WARRANTY_DLP: d.warranty, RETENTION_MONEY: d.retention
  };
  let html = '', last = 0;
  // numbered 1, 2, 3 ... in print order, whatever clause numbers are stored in Masters > Terms (switched-off clauses leave gaps there)
  (ctx.terms || []).slice().sort((a, b) => a.clause_no - b.clause_no).forEach(t => {
    last++;
    const txt = String(t.clause_text || '').replace(/\{\{([A-Z_]+)\}\}/g, (m, k) => (k in map ? na(map[k]) : m));
    html += `<p><b>${last}</b>. ${esc(txt)}</p>`;
  });
  String(d.additional_terms || '').split('\n').map(x => x.trim()).filter(Boolean).forEach(line => { last++; html += `<p><b>${last}</b>. ${esc(line)}</p>`; });
  return html;
}
function poDocHtml(d, items, ctx) {
  const proj = ctx.project || {}, ven = ctx.vendor || {}, isPO = d.doc_type === 'PO';
  const title = isPO ? 'PURCHASE ORDER' : 'WORK ORDER', party = isPO ? 'SUPPLIER DETAILS' : 'CONTRACTOR DETAILS';
  const c = poCalc(items, proj.gstin, ven.gstin);
  const rows = items.map((it, i) => `<tr><td>${i + 1}</td><td>${esc(it.hsn)}</td><td><b>${esc(it.item_name)}</b></td><td>${esc(it.description)}</td><td>${esc(it.unit)}</td><td class="r">${esc(Number(it.qty))}</td><td class="r">${poMoney(it.rate)}</td><td class="r">${c.mode === 'none' ? '0' : esc(c.lines[i].gp)}%</td><td class="r">${poMoney(c.lines[i].amt)}</td></tr>`).join('');
  const tot = (l, v, b) => `<tr><td colspan="8" class="r">${b ? '<b>' + l + '</b>' : l}</td><td class="r">${b ? '<b>' + poMoney(v) + '</b>' : poMoney(v)}</td></tr>`;
  let impact = '';
  if (d.amend_no > 0 && ctx.prevItems) {
    const cmp = poCompare(ctx.prevItems, items, c.mode), tp = cmp.reduce((n, r) => n + r.pv, 0), tn = cmp.reduce((n, r) => n + r.nv, 0), td = r2(tn - tp);
    impact = `<h3>Amendment financial impact (including GST)</h3><table class="cmp"><tr><th>Item</th><th>Prev qty</th><th>New qty</th><th>Prev rate</th><th>New rate</th><th>Prev value</th><th>New value</th><th>Change</th><th>Type</th></tr>` +
      cmp.map(r => `<tr><td>${esc(r.item)}</td><td class="r">${r.pq}</td><td class="r">${r.nq}</td><td class="r">${poMoney(r.pr)}</td><td class="r">${poMoney(r.nr)}</td><td class="r">${poMoney(r.pv)}</td><td class="r">${poMoney(r.nv)}</td><td class="r">${poMoney(r.delta)}</td><td>${r.type}</td></tr>`).join('') +
      `<tr class="tt"><td colspan="5" class="r"><b>TOTAL</b></td><td class="r">${poMoney(tp)}</td><td class="r">${poMoney(tn)}</td><td class="r">${poMoney(td)}</td><td></td></tr></table><p><b>Overall impact:</b> ${td > 0 ? 'INCREASE' : td < 0 ? 'DECREASE' : 'NO CHANGE'}</p>`;
  }
  const wm = d.status === 'issued' ? '' : `<div class="wm">${esc((POSTAT[d.status] || d.status).toUpperCase())} - NOT FOR ISSUE</div>`;
  return `<div class="podoc">${wm}
    <div class="ctr"><b class="big">${esc(proj.company_name || '')}</b><br>${esc(proj.address || '')}<br>GSTIN: ${esc(proj.gstin || '')} &nbsp;&nbsp; PAN: ${esc(proj.pan || '')}</div>
    <h2 class="ctr">${title}</h2>
    <table class="two"><tr>
      <td><div class="tag">${party}</div><br><br><b>${esc(ven.name || '')}</b><br>${esc(ven.address || '')}<br><br>GSTIN: ${esc(ven.gstin || '')}</td>
      <td><div class="tag">${title} DETAILS</div><br><br><b>${title} No :</b> ${esc(docNo(d))}<br><br><b>${title} Date :</b> ${esc(poDate(d.doc_date))}<br><br><b>Project Name :</b> ${esc(proj.name || '')}<br><br><b>${isPO ? 'Delivery' : 'Work'} place :</b><br>${esc(d.delivery_place || proj.address || '')}</td></tr></table>
    <table class="its"><tr><th>Sl</th><th>HSN</th><th>Item</th><th>Description</th><th>Unit</th><th>Qty</th><th>Rate</th><th>GST%</th><th>Amount</th></tr>${rows}
      ${tot('SUB TOTAL', c.sub, true)}${c.cgst > 0 ? tot('CGST', c.cgst) : ''}${c.sgst > 0 ? tot('SGST', c.sgst) : ''}${c.igst > 0 ? tot('IGST', c.igst) : ''}${tot('Round Off', c.roundOff)}${tot('GRAND TOTAL', c.grand, true)}</table>
    <p><b>Amount in words:</b> ${esc(poWords(c.grand))}</p>
    <p><b>Narration:</b> ${esc(d.narration)}</p><p><b>Expense type:</b> ${esc(d.expense_type)}</p>
    <h3>Terms &amp; Conditions</h3>${poTermsHtml(d, ctx)}
    ${impact}
    <table class="sig"><tr><td>Prepared By<br><br>${esc(d.prepared_by_name)}</td><td>Approved By<br><br>${esc(d.approved_by_name)}</td><td>Sanctioned By<br><br>${esc(d.sanctioned_by)}</td><td>Authorised Signatory<br><br>${esc(d.authorised_by)}</td></tr></table></div>`;
}
/* everything needed to print one document version */
async function poPrintCtx(d) {
  const sn = d.snapshot;
  let project, vendor, terms;
  if (sn) { project = sn.project; vendor = sn.vendor; terms = (sn.terms || []).map(t => ({ clause_no: t.clause_no, clause_text: t.text })); }
  else { await poLoad(); project = poProj(d.project_id); vendor = poVend(d.vendor_id); terms = PO.terms.filter(t => t.doc_type === d.doc_type && t.active); }
  let prevItems = null;
  if (d.amend_no > 0) {
    const { data: pd } = await sb.from('po_documents').select('id').eq('base_no', d.base_no).eq('amend_no', d.amend_no - 1).maybeSingle();
    if (pd) { const { data } = await sb.from('po_doc_items').select('*').eq('document_id', pd.id).order('line_no'); prevItems = data || []; }
  }
  return { project, vendor, terms, prevItems };
}
/* A role without Procure access (an indent-only requester) may use only the FINAL order, and only from an indent they may see. */
async function poPrintAllowed(d) {
  if (perm('procure', 'v') > 0) return true;
  if (d.status !== 'issued' || !d.indent_id) return false;
  const { data: ind } = await sb.from('po_indents').select('id,requested_by').eq('id', d.indent_id).maybeSingle();
  return !!ind && (perm('indent', 'v') === 2 || ind.requested_by === S.profile.id);
}
/* Direct PDF download: draws the same sheet off-screen and saves it as a file, with no page change and no print window. */
const PDF_LIB = 'https://cdnjs.cloudflare.com/ajax/libs/html2pdf.js/0.10.1/html2pdf.bundle.min.js';
function poLoadPdfLib() {
  if (window.html2pdf) return Promise.resolve();
  return new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = PDF_LIB; s.onload = res; s.onerror = () => rej(new Error('Could not load the PDF tool. Check the internet connection and try again.'));
    document.head.appendChild(s);
  });
}
/* builds the PDF of one document; asBlob true returns the file data (for email), false saves it to the user's computer */
async function poMakePdf(id, asBlob) {
  const { data: d, error } = await sb.from('po_documents').select('*').eq('id', id).maybeSingle();
  if (error) throw error;
  if (!d) throw new Error('Document not found.');
  if (!(await poPrintAllowed(d))) throw new Error('This order is not available to your role.');
  const { data: items } = await sb.from('po_doc_items').select('*').eq('document_id', id).order('line_no');
  const ctx = await poPrintCtx(d);
  await poLoadPdfLib();
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;left:-10000px;top:0;width:794px;background:#fff';
  box.innerHTML = poDocHtml(d, items || [], ctx);
  document.body.appendChild(box);
  const name = (d.base_no + (d.amend_no > 0 ? '_A' + d.amend_no : '')).replace(/[^\w.-]+/g, '_') + '.pdf';
  try {
    const w = window.html2pdf().set({ margin: [8, 6, 8, 6], filename: name, image: { type: 'jpeg', quality: 0.92 }, html2canvas: { scale: 1.5, useCORS: true }, jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' }, pagebreak: { mode: ['css', 'legacy'], avoid: 'tr' } }).from(box);
    if (asBlob) return { name, blob: await w.outputPdf('blob') };
    await w.save();
    return { name };
  } finally { box.remove(); }
}
async function poPdf(id, el) {
  if (el) el.style.opacity = '.4';
  try { await poMakePdf(id, false); } catch (e) { fail(e); }
  finally { if (el) el.style.opacity = ''; }
}
/* email the issued document to its vendor with the PDF attached (needs the send-rfq-email function and the email accounts in PO settings) */
async function poMailVendor(id) {
  try {
    const { name, blob } = await poMakePdf(id, true);
    const pdf = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = () => rej(new Error('Could not read the PDF.')); r.readAsDataURL(blob); });
    const { data, error } = await sb.functions.invoke('send-rfq-email', { body: { action: 'po', doc: id, pdf, filename: name } });
    if (error) { toast('The vendor email was not sent: the email function is not available.', true); return; }
    if (!data || data.ok === false) { toast('The vendor email was not sent: ' + String((data && data.error) || 'unknown error').replace(/\.+$/, '') + '.', true); return; }
    if (data.skipped) { toast('Automatic email is not set up for ' + (data.mode === 'live' ? 'Live' : 'Test') + ' in PO settings, so the vendor was not emailed.', true); return; }
    if (data.noMail) { toast('The vendor ' + data.vendor + ' has no email address, so nothing was sent. Add it in the vendor master and use Email to vendor.', true); return; }
    toast(data.mode === 'test' ? 'Emailed with the PDF (Test mode: sent to the test inbox ' + data.inbox + ').' : 'Emailed to ' + data.vendor + ' with the PDF.');
  } catch (e) { toast('The vendor email was not sent: ' + ((e && e.message) || e), true); }
}
/* any link marked data-pdf downloads the PDF instead of navigating */
document.addEventListener('click', e => {
  const a = e.target.closest('a[data-pdf]');
  if (!a) return;
  e.preventDefault();
  poPdf(a.dataset.pdf, a);
});
async function poPrint(id) {
  const { data: d, error } = await sb.from('po_documents').select('*').eq('id', id).maybeSingle();
  if (error) throw error; if (!d) { view.innerHTML = '<div class="card">Document not found.</div>'; return; }
  const viaIndent = perm('procure', 'v') === 0;
  if (!(await poPrintAllowed(d))) { view.innerHTML = '<div class="card">This order is not available to your role. You can print an order once it is issued, from the indent it was raised for.</div>'; return; }
  const { data: items } = await sb.from('po_doc_items').select('*').eq('document_id', id).order('line_no');
  const ctx = await poPrintCtx(d);
  view.innerHTML = `<div class="ph noprint"><h2>${esc(d.doc_type)} ${esc(docNo(d))} ${poBadge(d.status)}</h2><div class="pa"><button class="btn sec" id="pback">&larr; Back</button><button class="btn" id="pprint">Print / Save as PDF</button></div></div>
    <p class="mute noprint">In the print window choose <b>Save as PDF</b> as the printer to get a PDF file.</p>${poDocHtml(d, items || [], ctx)}`;
  $('#pback').onclick = () => go(viaIndent ? '#/po/indent/' + d.indent_id : '#/po/doc/' + id);
  $('#pprint').onclick = () => { const t = document.title; document.title = d.base_no + (d.amend_no > 0 ? '_A' + d.amend_no : ''); window.onafterprint = () => { document.title = t; window.onafterprint = null; }; window.print(); };
}

/* ---------- document list ---------- */
const PL = { page: 0, q: '', st: '', type: '', proj: '', vend: '', from: '', to: '', latest: true };
const PL_PAGE = 50;
function plFilter(q, skipStatus) {
  if (!skipStatus && PL.st) q = q.eq('status', PL.st);
  if (PL.type) q = q.eq('doc_type', PL.type);
  if (PL.proj) q = q.eq('project_id', PL.proj);
  if (PL.vend) q = q.eq('vendor_id', PL.vend);
  if (PL.from) q = q.gte('doc_date', PL.from);
  if (PL.to) q = q.lte('doc_date', PL.to);
  if (PL.latest) q = q.eq('is_latest', true);
  const t = PL.q.replace(/[,()%*]/g, ' ').trim();
  if (t) q = q.or(`doc_no.ilike.%${t}%,vendor_name.ilike.%${t}%,project_name.ilike.%${t}%,narration.ilike.%${t}%`);
  return q;
}
async function poDocs() {
  await poLoad();
  const optP = PO.projects.map(p => `<option value="${p.id}" ${PL.proj === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('');
  const optV = PO.vendors.map(p => `<option value="${p.id}" ${PL.vend === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('');
  view.innerHTML = pageHead('Documents', addBtn('pnew', '+ New PO / WO')) + `<div class="card"><div class="filters">
    <input id="pq" placeholder="Search number, vendor, project, narration" value="${esc(PL.q)}">
    <select id="pt"><option value="">PO and WO</option><option value="PO" ${PL.type === 'PO' ? 'selected' : ''}>PO</option><option value="WO" ${PL.type === 'WO' ? 'selected' : ''}>WO</option></select>
    <select id="pp"><option value="">All projects</option>${optP}</select><select id="pv"><option value="">All vendors</option>${optV}</select>
    <label class="inl">From <input type="date" id="pf" value="${PL.from}"></label><label class="inl">To <input type="date" id="ptt" value="${PL.to}"></label>
    <label class="chk"><input type="checkbox" id="plat" ${PL.latest ? 'checked' : ''}> Latest version only</label></div>
    <div class="chips" id="pchips" style="max-height:none"></div><div id="plist"><p class="mute">Loading...</p></div></div>`;
  $('#pnew').onclick = poNewModal;
  const reload = () => { PL.page = 0; poDocsLoad(); };
  let tm; $('#pq').oninput = e => { PL.q = e.target.value; clearTimeout(tm); tm = setTimeout(reload, 300); };
  [['pt', 'type'], ['pp', 'proj'], ['pv', 'vend'], ['pf', 'from'], ['ptt', 'to']].forEach(([id, k]) => { $('#' + id).onchange = e => { PL[k] = e.target.value; reload(); }; });
  $('#plat').onchange = e => { PL.latest = e.target.checked; reload(); };
  await poDocsLoad();
}
async function poDocsLoad() {
  const box = $('#plist'); if (!box) return;
  const from = PL.page * PL_PAGE;
  const stNames = ['draft', 'submitted', 'approved', 'issued', 'void'];
  const [res, ...cnt] = await Promise.all([
    plFilter(sb.from('po_doc_list').select('*', { count: 'exact' })).order('doc_date', { ascending: false }).order('base_no', { ascending: false }).order('amend_no', { ascending: false }).range(from, from + PL_PAGE - 1),
    ...stNames.map(s => plFilter(sb.from('po_doc_list').select('id', { count: 'exact', head: true }), true).eq('status', s))]);
  if (res.error) throw res.error;
  const total = res.count || 0, counts = Object.fromEntries(stNames.map((s, i) => [s, cnt[i].count || 0])), all = stNames.reduce((n, s) => n + counts[s], 0);
  $('#pchips').innerHTML = `<button class="chip ${PL.st === '' ? 'on' : ''}" data-s="">All <small>${all}</small></button>` + stNames.map(s => `<button class="chip ${PL.st === s ? 'on' : ''}" data-s="${s}">${POSTAT[s]} <small>${counts[s]}</small></button>`).join('');
  $('#pchips').onclick = e => { const b = e.target.closest('button'); if (b) { PL.st = b.dataset.s; PL.page = 0; poDocsLoad(); } };
  const rows = res.data || [];
  const stc = (n, l) => `<div class="stat"><b>${n}</b><span>${l}</span></div>`;
  box.innerHTML = `<div class="stats">${stc(all, 'Documents')}${stc(counts.draft, 'Draft')}${stc(counts.submitted, 'Awaiting approval')}${stc(counts.approved, 'Approved, to issue')}${stc(counts.issued, 'Issued')}</div>` + (rows.length ? `<div class="tw"><table><thead><tr><th>Number</th><th>Type</th><th>Project</th><th>Vendor</th><th>Date</th><th>Narration</th><th class="num">Value</th><th>Status</th></tr></thead><tbody>${rows.map(r =>
    `<tr class="clk" data-id="${r.id}"><td><b>${esc(r.doc_no)}</b>${r.is_test ? ' <span class="badge unassigned">demo</span>' : ''}</td><td>${esc(r.doc_type)}</td><td>${esc(r.project_name)}</td><td>${esc(r.vendor_name)}</td><td>${esc(poDate(r.doc_date))}</td><td class="cut">${esc(r.narration)}</td><td class="num">${poMoney0(r.grand_total)}</td><td>${poBadge(r.status)}</td></tr>`).join('')}</tbody></table></div>
    <p class="mute">Showing ${from + 1}-${from + rows.length} of ${total}</p><div class="pg"><button class="btn sec sm" id="pprev" ${PL.page ? '' : 'disabled'}>&larr; Prev</button> <button class="btn sec sm" id="pnext" ${from + rows.length >= total ? 'disabled' : ''}>Next &rarr;</button></div>`
    : '<p class="mute">No documents match. Use + New PO / WO to create one.</p>');
  box.onclick = e => { const tr = e.target.closest('tr.clk'); if (tr) go('#/po/doc/' + tr.dataset.id); };
  const pv = $('#pprev'), nx = $('#pnext'); if (pv) pv.onclick = () => { PL.page--; poDocsLoad(); }; if (nx) nx.onclick = () => { PL.page++; poDocsLoad(); };
}
function poNewModal() {
  const act = PO.projects.filter(p => p.active);
  modal({ title: 'New PO / WO', body: `<label>Type</label><select id="nt"><option value="PO">Purchase Order (PO)</option><option value="WO">Work Order (WO)</option></select>
    <label>Project</label><select id="np"><option value="">Choose project</option>${act.map(p => `<option value="${p.id}" ${p.id === PO.defProj ? 'selected' : ''}>${esc(p.name)} (${esc(p.code)})</option>`).join('')}</select>
    <p class="mute">The number is created automatically from the project code.</p>`, save: 'Create draft',
    onSave: async () => {
      if (!mval('np')) throw new Error('Choose a project.');
      const { data, error } = await sb.rpc('po_create', { p_type: mval('nt'), p_project: mval('np') }); if (error) throw error;
      go('#/po/doc/' + data);
    } });
}

/* ---------- document screen ---------- */
const PD = { d: null, items: [], dirty: false };
const PD_EXP = ['CAPEX', 'OPEX'];
const canEditDoc = d => d.status === 'draft' && (poCan('procurement', 'admin') || (poCan('user') && d.created_by === S.userId));
function pdTotalsHtml() {
  const d = PD.d, p = poProj(d.project_id), v = poVend($('#pdven') ? ($('#pdven').dataset.id || null) : d.vendor_id);
  const c = poCalc(PD.items, p && p.gstin, v && v.gstin);
  const imp = d.prev_total != null ? `<div class="trow"><span>Previous version (${poVer(d.amend_no - 1)})</span><b>${poMoney(d.prev_total)}</b></div><div class="trow"><span>Change</span><b>${poMoney(c.grand - Number(d.prev_total))}</b></div>` : '';
  return `<div class="trow"><span>Sub total</span><b>${poMoney(c.sub)}</b></div>${c.cgst ? `<div class="trow"><span>CGST</span><b>${poMoney(c.cgst)}</b></div>` : ''}${c.sgst ? `<div class="trow"><span>SGST</span><b>${poMoney(c.sgst)}</b></div>` : ''}${c.igst ? `<div class="trow"><span>IGST</span><b>${poMoney(c.igst)}</b></div>` : ''}
    <div class="trow"><span>Round off</span><b>${poMoney(c.roundOff)}</b></div><div class="trow grand"><span>Grand total</span><b>${poMoney(c.grand)}</b></div>
    <p class="mute" style="margin:6px 0 0">${esc(GST_TEXT[c.mode])}. ${esc(poWords(c.grand))}</p>${imp}`;
}
function pdRows(edit) {
  const d = PD.d, p = poProj(d.project_id), v = poVend(edit && $('#pdven') ? ($('#pdven').dataset.id || null) : d.vendor_id), c = poCalc(PD.items, p && p.gstin, v && v.gstin);
  if (!PD.items.length) return `<tr><td colspan="10" class="mute">No items yet.${edit ? ' Use "+ From item master" or "+ Free line".' : ''}</td></tr>`;
  return PD.items.map((it, i) => edit
    ? `<tr data-i="${i}"><td>${i + 1}</td><td><input data-f="item_name" value="${esc(it.item_name)}" placeholder="Item name">${it.item_code ? `<small class="mute">${esc(it.item_code)}</small>` : ''}</td><td><input data-f="description" value="${esc(it.description)}"></td><td><input data-f="hsn" value="${esc(it.hsn)}" style="width:80px"></td><td><input data-f="unit" value="${esc(it.unit)}" style="width:64px"></td><td><input data-f="qty" type="number" min="0" step="any" value="${esc(it.qty)}" style="width:80px"></td><td><input data-f="rate" type="number" min="0" step="any" value="${esc(it.rate)}" style="width:100px"></td><td><input data-f="gst" type="number" min="0" step="any" value="${esc(it.gst)}" style="width:64px"></td><td class="num amt">${poMoney(c.lines[i].amt)}</td><td><button class="btn sec sm" data-del="${i}" title="Remove line">&times;</button></td></tr>`
    : `<tr><td>${i + 1}</td><td><b>${esc(it.item_name)}</b>${it.item_code ? `<br><small class="mute">${esc(it.item_code)}</small>` : ''}</td><td>${esc(it.description)}</td><td>${esc(it.hsn)}</td><td>${esc(it.unit)}</td><td class="num">${esc(Number(it.qty))}</td><td class="num">${poMoney(it.rate)}</td><td class="num">${c.mode === 'none' ? 0 : esc(c.lines[i].gp)}%</td><td class="num">${poMoney(c.lines[i].amt)}</td><td></td></tr>`).join('');
}
function pdRefresh() {
  const t = $('#pdtot'); if (t) t.innerHTML = pdTotalsHtml();
  const d = PD.d, p = poProj(d.project_id), v = poVend($('#pdven') ? ($('#pdven').dataset.id || null) : d.vendor_id), c = poCalc(PD.items, p && p.gstin, v && v.gstin);
  document.querySelectorAll('#pdit tr[data-i]').forEach(tr => { const a = tr.querySelector('.amt'); if (a) a.textContent = poMoney(c.lines[Number(tr.dataset.i)].amt); });
  const info = $('#pdveninfo'); if (info) info.textContent = v ? [v.gstin ? 'GSTIN ' + v.gstin : 'No GSTIN', v.state, GST_TEXT[c.mode]].filter(Boolean).join(' - ') : '';
}
function pdCollectHead() {
  const g = id => ($('#' + id) ? $('#' + id).value : null);
  const v = $('#pdven') ? ($('#pdven').dataset.id || '') : '';
  return { vendor_id: v, doc_date: g('pddate'), delivery_place: g('pdplace'), narration: g('pdnar'), expense_type: $('#pdexp') ? g('pdexp') : (PD.d ? PD.d.expense_type : null), payment_terms: g('pdpay'), lead_time: g('pdlead'), transportation: g('pdtr'), loading: g('pdload'), unloading: g('pdunl'), matadi: g('pdmat'), additional_terms: g('pdadd'), warranty: g('pdwar'), retention: g('pdret'), sanctioned_by: g('pdsan'), authorised_by: g('pdaut') };
}
async function pdSave(quiet) {
  const items = PD.items.map(i => ({ item_code: i.item_code || '', item_name: i.item_name, description: i.description || '', hsn: i.hsn || '', unit: i.unit || '', qty: Number(i.qty) || 0, rate: Number(i.rate) || 0, gst: Number(i.gst) || 0 }));
  const { data, error } = await sb.rpc('po_save', { p_id: PD.d.id, p_head: pdCollectHead(), p_items: items });
  if (error) throw error;
  PD.dirty = false; if (!quiet) toast('Saved. Total ' + poMoney0(data.grand_total));
  return data;
}
async function poDoc(id) {
  await poLoad();
  const { data: d, error } = await sb.from('po_documents').select('*').eq('id', id).maybeSingle();
  if (error) throw error; if (!d) { view.innerHTML = '<div class="card">Document not found.</div>'; return; }
  const [it, lg, vs, ce] = await Promise.all([sb.from('po_doc_items').select('*').eq('document_id', id).order('line_no'),
    sb.from('po_log').select('*').eq('document_id', id).order('id', { ascending: false }),
    sb.from('po_doc_list').select('id,amend_no,status,grand_total,impact,doc_date').eq('base_no', d.base_no).order('amend_no'),
    sb.from('po_advance_certs').select('*').eq('document_id', id).order('created_at', { ascending: false })]);
  [it, lg, vs, ce].forEach(r => { if (r.error) throw r.error; });
  PD.d = d; PD.items = (it.data || []).map(x => ({ ...x })); PD.dirty = false;
  const edit = canEditDoc(d), proj = poProj(d.project_id), ven = poVend(d.vendor_id), sn = d.snapshot;
  const pr = sn ? sn.project : proj, vn = sn ? sn.vendor : ven;
  const steps = ['draft', 'submitted', 'approved', 'issued'], cur = d.status === 'void' ? -1 : steps.indexOf(d.status);
  const stepper = d.status === 'void' ? `<div class="stepper"><span class="stp void">Void</span></div><p class="err">Void: ${esc(d.void_reason)}</p>` :
    `<div class="stepper">${steps.map((s, i) => `<span class="stp ${i < cur ? 'done' : i === cur ? 'now' : ''}">${i + 1}. ${POSTAT[s]}</span>`).join('<i></i>')}</div>`;
  const acts = [];
  if (edit) acts.push('<button class="btn sec" id="pdsave">Save draft</button>');
  acts.unshift('<button class="btn" id="pdprint">Preview / Print</button>');
  if (canEditDoc(d)) acts.push('<button class="btn" id="pdsubmit">Submit for approval</button>');
  if (d.status === 'approved' && poCan('procurement', 'admin')) acts.push('<button class="btn sec" id="pdback">Send back</button><button class="btn" id="pdissue">Issue</button>');
  const latest = (vs.data || []).every(v => v.amend_no <= d.amend_no);
  if (d.status === 'issued' && poCan('procurement', 'admin')) { if (latest) acts.push('<button class="btn sec" id="pdamend">Create amendment</button>'); acts.push('<button class="btn sec" id="pdadv">Advance certificate</button>'); acts.push('<button class="btn sec" id="pdmail">Email to vendor</button>'); }
  if (d.status !== 'void' && poCan('admin')) acts.push('<button class="btn sec" id="pdfix">Correct project / CAPEX-OPEX</button><button class="btn red" id="pdvoid">Void</button>');
  const opt = (arr, cur) => arr.map(x => `<option ${x === cur ? 'selected' : ''}>${esc(x)}</option>`).join('');
  const expList = [...new Set([...PD_EXP, ...PO.projects.map(p => p.expense_type).filter(Boolean), d.expense_type].filter(Boolean))];
  const expLocked = !!(String(d.expense_type || '').trim() && (d.indent_id || d.rfq_id));   // came from an indent: CAPEX/OPEX is fixed there
  const f = (id, label, val, extra) => `<div><label>${label}</label>${edit ? `<input id="${id}" value="${esc(val)}" ${extra || ''}>` : `<div class="ro">${esc(val) || '-'}</div>`}</div>`;
  const ta = (id, label, val, rows) => `<div class="wide2"><label>${label}</label>${edit ? `<textarea id="${id}" rows="${rows || 2}">${esc(val)}</textarea>` : `<div class="ro">${esc(val) || '-'}</div>`}</div>`;
  view.innerHTML = `<p class="crumbs"><a id="pcr">Documents</a> / ${esc(docNo(d))}</p>
    ${pageHead(`${esc(d.doc_type)} ${esc(docNo(d))} ${poBadge(d.status)}${d.is_test ? ' <span class="badge unassigned">demo</span>' : ''}`, acts.join(''))}${stepper}
    <div class="pdgrid"><div>
      <div class="card"><h3 style="margin-top:0">Details</h3><div class="kv2">
        <div><label>Project</label><div class="ro">${esc(pr && pr.name)}</div></div>
        <div><label>Date</label>${edit ? `<input id="pddate" type="date" value="${esc(d.doc_date)}">` : `<div class="ro">${esc(poDate(d.doc_date))}</div>`}</div>
        <div class="wide2"><label>${d.doc_type === 'PO' ? 'Supplier' : 'Contractor'}</label>${edit
          ? `<input id="pdven" list="pdvl" value="${esc(vn && vn.name)}" data-id="${esc(d.vendor_id || '')}" placeholder="Type to search the vendor master" autocomplete="off"><datalist id="pdvl">${PO.vendors.filter(v => v.active).map(v => `<option value="${esc(v.name)}"></option>`).join('')}</datalist>`
          : `<div class="ro">${esc(vn && vn.name)}</div>`}<small class="mute" id="pdveninfo"></small></div>
        ${ta('pdplace', (d.doc_type === 'PO' ? 'Delivery' : 'Work') + ' place', d.delivery_place, 2)}
        <div><label>Expense type</label>${edit && !expLocked ? `<select id="pdexp"><option value=""></option>${opt(expList, d.expense_type)}</select>` : `<div class="ro">${esc(d.expense_type) || '-'}</div>${expLocked ? '<small class="mute">Fixed from the indent</small>' : ''}`}</div>
        ${ta('pdnar', 'Narration (required)', d.narration, 2)}</div></div>
      <div class="card"><div class="ph"><h3 style="margin:0">Items</h3>${edit ? '<div class="pa"><button class="btn sec sm" id="pdpick">+ From item master</button><button class="btn sec sm" id="pdfree">+ Free line</button></div>' : ''}</div>
        <div class="tw"><table><thead><tr><th>#</th><th>Item</th><th>Description</th><th>HSN</th><th>Unit</th><th class="num">Qty</th><th class="num">Rate</th><th class="num">GST %</th><th class="num">Amount</th><th></th></tr></thead><tbody id="pdit">${pdRows(edit)}</tbody></table></div></div>
      <div class="card"><h3 style="margin-top:0">Terms</h3><div class="kv2">
        ${f('pdpay', 'Payment terms', d.payment_terms)}${f('pdlead', d.doc_type === 'PO' ? 'Lead time' : 'Completion time', d.lead_time)}${f('pdtr', 'Transportation', d.transportation)}${f('pdload', 'Loading', d.loading)}${f('pdunl', 'Unloading', d.unloading)}${f('pdmat', 'Matadi', d.matadi)}
        ${d.doc_type === 'WO' ? f('pdwar', 'Warranty / DLP period', d.warranty) + f('pdret', 'Retention money', d.retention) : ''}
        ${ta('pdadd', 'Additional terms (one per line)', d.additional_terms, 3)}${f('pdsan', 'Sanctioned by', d.sanctioned_by)}${f('pdaut', 'Authorised signatory', d.authorised_by)}</div>
        <p class="mute">The standard clauses come from Masters &gt; Terms. They are added on the printed document.</p></div>
    </div><div>
      <div class="card"><h3 style="margin-top:0">Totals</h3><div id="pdtot"></div></div>
      <div class="card"><h3 style="margin-top:0">Versions</h3>${(vs.data || []).map(v => `<div class="trow vrow ${v.id === d.id ? 'cur' : ''}" data-id="${v.id}"><span>${poVer(v.amend_no)} ${poBadge(v.status)}</span><b>${poMoney0(v.grand_total)}</b></div>`).join('')}</div>
      ${(ce.data || []).length ? `<div class="card"><h3 style="margin-top:0">Advance certificates</h3>${ce.data.map(c => `<div class="trow vrow" data-cert="${c.id}"><span>${esc(poDate(c.created_at))} ${esc(c.invoice_no || '')}</span><b>${poMoney0(c.result.advance_total)}</b></div>`).join('')}</div>` : ''}
      <div id="flowbox"></div><div id="filesbox"></div>
      <div class="card"><h3 style="margin-top:0">History</h3>${(lg.data || []).map(l => `<div class="hist"><b>${esc(l.action)}</b> ${esc(l.detail || '')}<br><small class="mute">${esc(l.user_name)} - ${esc(new Date(l.at || l.logged_at).toLocaleString('en-GB'))}</small></div>`).join('') || '<p class="mute">Nothing yet.</p>'}</div>
    </div></div>`;
  $('#pcr').onclick = () => go('#/po/docs');
  $('#pdtot').innerHTML = pdTotalsHtml();
  const vi = $('#pdveninfo'); if (vi) { const v = poVend(d.vendor_id) || vn; if (v) vi.textContent = [v.gstin ? 'GSTIN ' + v.gstin : 'No GSTIN', v.state].filter(Boolean).join(' - '); }
  view.querySelectorAll('.vrow[data-id]').forEach(r => { r.onclick = () => go('#/po/doc/' + r.dataset.id); });
  view.querySelectorAll('.vrow[data-cert]').forEach(r => { r.onclick = () => go('#/po/adv/' + d.id + '/' + r.dataset.cert); });
  const on = (id, fn) => { const b = $('#' + id); if (b) b.onclick = async () => { try { await fn(); } catch (e) { fail(e); } }; };
  on('pdprint', async () => { if (PD.dirty && edit) await pdSave(true); go('#/po/print/' + d.id); });
  if (edit) {
    view.oninput = e => {
      PD.dirty = true;
      const tr = e.target.closest('#pdit tr[data-i]');
      if (tr && e.target.dataset.f) { PD.items[Number(tr.dataset.i)][e.target.dataset.f] = e.target.value; }
      if (e.target.id === 'pdven') { const v = PO.vendors.find(x => x.name === e.target.value.trim()); e.target.dataset.id = v ? v.id : ''; }
      pdRefresh();
    };
    $('#pdit').onclick = e => { const b = e.target.closest('[data-del]'); if (b) { PD.items.splice(Number(b.dataset.del), 1); PD.dirty = true; $('#pdit').innerHTML = pdRows(true); pdRefresh(); } };
    on('pdsave', async () => { const r = await pdSave(); await poDoc(r.id); });
    on('pdfree', async () => { PD.items.push({ item_name: '', description: '', hsn: '', unit: '', qty: 1, rate: 0, gst: 18 }); PD.dirty = true; $('#pdit').innerHTML = pdRows(true); pdRefresh(); const l = document.querySelectorAll('#pdit tr[data-i]'); if (l.length) l[l.length - 1].querySelector('input').focus(); });
    on('pdpick', async () => poPicker());
    pdRefresh();
  } else pdRefresh();
  on('pdsubmit', async () => {
    if (edit || canEditDoc(d)) await pdSave(true);
    const bc = await rpc('po_budget_check', { p_doc: d.id });
    if (bc && bc.has_budget && Number(bc.over_by) > 0) {
      const msg = 'This ' + d.doc_type + ' is Rs. ' + poMoney0(bc.over_by) + ' over the ' + bc.type + ' budget for ' + bc.project + ' (FY ' + bc.fy_label + '). Budget Rs. ' + poMoney0(bc.budget_year) + ', already committed Rs. ' + poMoney0(bc.committed_other) + '.';
      if (bc.mode === 'block') return fail(new Error(msg + ' Submitting is blocked. Ask Procurement to change the budget.'));
      if (bc.mode === 'warn' && !(await confirmBox(msg + ' Submit anyway?', 'Submit anyway', false))) return;
    }
    if (!(await confirmBox('Submit this ' + d.doc_type + ' for approval? It cannot be edited while it waits.', 'Submit', false))) return;
    const r = await rpc('po_submit', { p_id: d.id }); toast(r === 'auto' ? 'Approved (no approver is set for this step)' : 'Sent for approval'); await poDoc(d.id);
  });
  flowRender('po', d.id, () => poDoc(d.id).catch(fail)).catch(() => { });
  if (d.status === 'issued') poFilesBox('document', d.id, true);
  on('pdfix', () => poAdminFix('document', d.id, d.project_id, d.expense_type, d.base_no, () => poDoc(d.id)));
  on('pdback', async () => {
    modal({ title: 'Send back to draft', body: '<label>Reason</label><textarea id="rsn" rows="2"></textarea>', save: 'Send back', onSave: async () => { const { error: e } = await sb.rpc('po_reject', { p_id: d.id, p_reason: mval('rsn') }); if (e) throw e; }, after: () => poDoc(d.id) });
  });
  on('pdissue', async () => {
    if (!(await confirmBox('Issue this ' + d.doc_type + '? The issued version is locked. Later changes need an amendment.', 'Issue', false))) return;
    const { error: e } = await sb.rpc('po_issue', { p_id: d.id }); if (e) throw e; toast('Issued'); await poDoc(d.id); await poMailVendor(d.id);
  });
  on('pdamend', async () => {
    if (!(await confirmBox('Create amendment A' + (d.amend_no + 1) + '? It starts as a draft copy of this version.', 'Create amendment', false))) return;
    const { data, error: e } = await sb.rpc('po_amend', { p_id: d.id }); if (e) throw e; go('#/po/doc/' + data);
  });
  on('pdadv', async () => go('#/po/adv/' + d.id));
  on('pdmail', async () => { if (await confirmBox('Email ' + docNo(d) + ' with the PDF to the vendor?', 'Email', false)) await poMailVendor(d.id); });
  on('pdvoid', async () => {
    modal({ title: 'Void ' + docNo(d), danger: true, body: '<p>A voided document stays on record but is no longer valid.</p><label>Reason (required)</label><textarea id="rsn" rows="2"></textarea>', save: 'Void',
      onSave: async () => { const { error: e } = await sb.rpc('po_void', { p_id: d.id, p_reason: mval('rsn') }); if (e) throw e; }, after: () => poDoc(d.id) });
  });
}
/* pick lines from the item master */
function poPicker() {
  const cats = [...new Set(PO.items.filter(i => i.active).map(i => i.category).filter(Boolean))].sort();
  modal({ title: 'Item master', wide: true, body: `<div class="filters"><input id="ipq" placeholder="Search name or code"><select id="ipc"><option value="">All categories</option>${cats.map(c => `<option>${esc(c)}</option>`).join('')}</select></div>
    <div class="tw" style="max-height:48vh;overflow:auto"><table><thead><tr><th>Code</th><th>Item</th><th>Category</th><th>Unit</th><th class="num">GST</th></tr></thead><tbody id="ipb"></tbody></table></div><p class="mute" id="ipn"></p>`,
    init: () => {
      const draw = () => {
        const q = mval('ipq').toLowerCase(), c = $('#ipc').value;
        const list = PO.items.filter(i => i.active && (!c || i.category === c) && (!q || i.name.toLowerCase().includes(q) || String(i.code).toLowerCase().includes(q)));
        $('#ipb').innerHTML = list.slice(0, 80).map(i => `<tr class="clk" data-id="${i.id}"><td>${esc(i.code)}</td><td><b>${esc(i.name)}</b><br><small class="mute">${esc(i.description)}</small></td><td>${esc(i.category)}</td><td>${esc(i.unit)}</td><td class="num">${esc(i.gst)}%</td></tr>`).join('');
        $('#ipn').textContent = `${list.length} items${list.length > 80 ? ' (first 80 shown, type to narrow)' : ''}. Click an item to add it; you can add several, then close.`;
      };
      $('#ipq').oninput = draw; $('#ipc').onchange = draw; draw();
      $('#ipb').onclick = e => {
        const tr = e.target.closest('tr.clk'); if (!tr) return;
        const i = PO.items.find(x => x.id === tr.dataset.id); if (!i) return;
        PD.items.push({ item_code: i.code, item_name: i.name, description: i.description || '', hsn: i.hsn || '', unit: i.unit || '', qty: 1, rate: 0, gst: Number(i.gst) || 0 }); PD.dirty = true;
        $('#pdit').innerHTML = pdRows(true); pdRefresh(); toast('Added ' + i.name);
      };
    } });
}
