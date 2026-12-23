/* PO / WO module - part 2: router, advance certificate, reports, dashboard, masters (with import) and users. */
/* Left sidebar of the PO module: [key, label, roles allowed or null for all, group] */
const PO_SIDE = r => {
  const g = [
    ['Overview', [['po/dash', 'Dashboard'], ['po/inbox', 'My approvals']]],
    ['Budget', [['po/budget', 'Budget']]],
    ['Procure to Pay', [['po/indents', 'Indent'], ['po/rfqs', 'RFQ2'], ['po/docs', 'Procure (PO / WO)'], ['po/receipts', 'Receive'], ['po/invoices', 'Pay']]],
    ['Asset and Stock', [['po/installs', 'Add asset/stock'], ['po/stock', 'Inventory'], ['po/mtos', 'Transfer'], ['po/discards', 'Discard']]],
  ];
  return g;
};
const PO_NAVKEY = { doc: 'docs', print: 'docs', adv: 'docs', raprint: 'invoices', indent: 'indents', indentprint: 'indents', rfqprint: 'rfqs', vendors: 'vendors', vendor: 'vendors', rfq: 'rfqs', receipt: 'receipts', invoice: 'invoices', handover: 'invoices', stock: 'stock', mtos: 'mtos', mto: 'mtos', install: 'installs', discard: 'discards', budget: 'budget', check: 'check' };
async function poRoute(a) {
  if (!S.poRole) { view.innerHTML = '<div class="card">You do not have access to PO / WO. Ask an admin to give you a role.</div>'; return; }
  const [p, x, y] = a, proc = poCan('procurement', 'admin');
  { const gm = PO_MODKEY[p], printViaIndent = p === 'print' && perm('indent', 'v') > 0;   // a requester may print the final order of their own indent
    if (gm && perm(gm, 'v') === 0 && !printViaIndent) { view.innerHTML = '<div class="card">Your role does not include this part of the app. Ask an admin to change your role.</div>'; return; } }
  if (!p || p === 'dash') return poDash();
  if (p === 'docs') return poDocs();
  if (p === 'doc') return poDoc(x);
  if (p === 'print') return poPrint(x);
  if (p === 'adv') return poAdvance(x, y);
  if (p === 'raprint') return poRaPrint(x);
  if (p === 'budget') return poBudget();
  if (p === 'reports') return poReports();
  if (p === 'inbox') return poInbox();
  if (p === 'indents') return poIndents();
  if (p === 'indent') return poIndent(x);
  if (p === 'indentprint') return poIndentPrint(x);
  if (p === 'rfqprint') return poRfqPrint(x);
  if (p === 'vendors') return poVendors();
  if (p === 'vendor') return poVendor(x);
  if (p === 'rfqs') return poRfqs();
  if (p === 'rfq') return poRfq(x);
  if (p === 'receipts') return poReceipts();
  if (p === 'receipt') return poReceipt(x);
  if (p === 'invoices') return poInvoices();
  if (p === 'invoice') return poInvoice(x);
  if (p === 'handover') return go('#/po/invoices');
  if (p === 'stock') return poStock();
  if (p === 'mtos') return poMtos();
  if (p === 'mto') return poMto(x);
  if (p === 'installs') return poInstalls();
  if (p === 'install') return poInstall(x);
  if (p === 'discards') return poDiscards();
  if (p === 'discard') return poDiscard(x);
  if (p === 'masters' && proc) return poMasters(x);
  if (p === 'companies' && proc) return poCompanies();
  if (p === 'flow' && poCan('admin')) return poFlowSettings();
  if (p === 'check' && poCan('admin')) return poDataCheck();
  if (p === 'users') return go('#/users');
  view.innerHTML = '<p>Page not available for your role.</p>';
}
async function poHomeCounts() {
  try { return await rpc('po_home_counts'); } catch (e) { return { err: e }; }
}

/* ---------- advance certificate ---------- */
const PA = { d: null, ctx: null, timer: 0 };
const advLabel = (type, input, mode) => type === 'PERCENT' ? `${input}% ${mode === 'INCL' ? 'Incl GST' : 'Excl GST'}` : 'Fixed amount Rs. ' + poMoney0(input);
function poCertHtml(d, ctx, calc, f) {
  const pr = ctx.project || {}, ve = ctx.vendor || {};
  const rows = [
    ['1. Original Contract Value', calc.original], ['2. Net Change by Variation Orders', calc.variation], ['3. Final Contract Value', calc.final],
    [`4. Advance Certified (${advLabel(f.type, f.input, f.mode)})`, calc.advance_total], ['5. Gross Certified Till Date', calc.final],
    ['6. Deduction of Mobilisation Advance', 0], ['7. Deduction of Retention Amount', 0], ['8. Any Other Deductions', calc.other],
    ['9. Total Net Certified till date', calc.advance_total], ['10. Less Previous Certificates', calc.prev],
    ['11. Balance to finish (Incl GST)', calc.balance], ['12. Current Net Payment Due', calc.net]];
  return `<div class="podoc cert"><div class="chead"><div class="big">${esc(pr.company_name)}</div><div class="tag">ADVANCE CERTIFICATION</div></div>
    <div class="crow"><div><b>Project Name</b> : ${esc(pr.name)}<br><b>Package Description</b> : ${esc(d.narration)}<br><b>Purchase/Work Order No</b> : ${esc(d.base_no)}<br><b>Purchase/Work Order Val</b> : Rs. ${poMoney0(d.grand_total)}<br><b>Expense Type</b> : ${esc(d.expense_type)}</div>
      <div><b>Vendor Name</b> : ${esc(ve.name)}<br><b>GST No</b> : ${esc(ve.gstin)}<br><b>PAN No</b> : ${esc(ve.pan)}<br><b>RA Bill No</b> : Advance Payment<br><b>Date of Invoice</b> : ${esc(f.invDate ? poDate(f.invDate) : poDate(new Date().toISOString()))}<br><b>Invoice Number</b> : ${esc(f.inv)}</div></div>
    <div class="cline"></div><div class="chd">Claim Summary</div>
    <table class="ctab">${rows.map((r, i) => `<tr><td class="desc">${esc(r[0])}</td><td class="dots">............................</td><td>Rs.</td><td class="val" style="font-weight:${i === 11 ? 700 : 400}">${poMoney(r[1])}</td></tr>`).join('')}</table>
    <div class="amount"><b>Amount certified in words:</b><br>${esc(poWords(calc.net))}</div>
    <div style="margin-top:10px"><b>REMARKS:</b><ol><li>Any statutory deductions required to be made apart from the above shall be made at Accounts Department</li><li>Payments made to be verified for correctness</li><li>All transactions in Indian Rupees</li>${Number(calc.advance_gst_due) > 0 ? `<li>The advance above excludes GST. GST of Rs. ${poMoney(calc.advance_gst_due)} is payable additionally on the invoice, and the balance in line 11 allows for it.</li>` : ''}</ol></div>
    <div class="cbox"><b>Any Specific Comments to Accounts Department :</b></div>
    <table class="sig"><tr><td>Prepared By</td><td>Recommended For P.O</td><td>Recommended For Payment</td><td>Approved For Payment</td></tr><tr><td><div class="sl"></div></td><td><div class="sl"></div></td><td><div class="sl"></div></td><td><div class="sl"></div></td></tr><tr><td>Date</td><td>Date</td><td>Date</td><td>Date</td></tr></table></div>`;
}
async function poAdvance(id, certId) {
  await poLoad();
  const { data: d, error } = await sb.from('po_documents').select('*').eq('id', id).maybeSingle();
  if (error) throw error; if (!d) { view.innerHTML = '<div class="card">Document not found.</div>'; return; }
  const ctx = await poPrintCtx(d); PA.d = d; PA.ctx = ctx;
  const { data: certs } = await sb.from('po_advance_certs').select('*, po_documents!inner(base_no)').eq('po_documents.base_no', d.base_no).order('created_at', { ascending: false });
  const saved = certId ? (certs || []).find(c => c.id === certId) : null;
  if (saved) {
    const f = { type: saved.advance_type, input: saved.advance_input, mode: saved.gst_mode, inv: saved.invoice_no, invDate: saved.invoice_date };
    view.innerHTML = `<div class="ph noprint"><h2>Advance certificate</h2><div class="pa"><button class="btn sec" id="abk">&larr; Back</button><button class="btn" id="apr">Print / Save as PDF</button>${poCan('procurement', 'admin') ? '<button class="btn sec" id="adel">Delete certificate</button>' : ''}</div></div>${poCertHtml(d, ctx, saved.result, f)}`;
    $('#abk').onclick = () => go('#/po/doc/' + id); $('#apr').onclick = () => window.print();
    if ($('#adel')) $('#adel').onclick = async () => {
      if (!(await confirmBox('Delete this advance certificate? This cannot be undone.', 'Delete'))) return;
      const { error: e } = await sb.rpc('po_delete_advance', { p_id: saved.id }); if (e) return fail(e);
      toast('Certificate deleted'); go('#/po/doc/' + id);
    };
    return;
  }
  const last = (certs || [])[0], prevDef = last ? r2(Number(last.result.advance_total) - Number(last.result.other)) : 0;
  view.innerHTML = `<div class="ph noprint"><h2>Advance certificate - ${esc(docNo(d))}</h2><div class="pa"><button class="btn sec" id="abk">&larr; Back</button></div></div>
    <div class="pdgrid noprint"><div class="card"><div class="kv2">
      <div><label>Advance basis</label><select id="at"><option value="PERCENT">Percentage of order</option><option value="FIXED">Fixed amount</option></select></div>
      <div><label id="alab">Advance %</label><input id="ai" type="number" min="0" step="any"></div>
      <div><label>GST treatment</label><select id="am"><option value="INCL">Including GST</option><option value="EXCL">Excluding GST</option></select></div>
      <div><label>Previous certified (till date)</label><input id="ap" type="number" min="0" step="any" value="${prevDef}"></div>
      <div><label>Other deductions</label><input id="ao" type="number" min="0" step="any" value="0"></div>
      <div><label>Invoice number</label><input id="ainv"></div><div><label>Invoice date</label><input id="ainvd" type="date"></div></div>
      <p class="mute">Enter the advance certified up to date. The balance and net payment are calculated for you.</p>
      <div class="pa" style="margin-top:8px"><button class="btn" id="asave">Save certificate</button><button class="btn sec" id="aprint">Save and print</button></div></div>
      <div class="card"><h3 style="margin-top:0">Summary</h3><div id="asum"><p class="mute">Enter the advance.</p></div></div></div><div id="aprev"></div>`;
  $('#abk').onclick = () => go('#/po/doc/' + id);
  const form = () => ({ type: $('#at').value, input: poNum($('#ai').value), mode: $('#am').value, prev: poNum($('#ap').value), other: poNum($('#ao').value), inv: $('#ainv').value.trim(), invDate: $('#ainvd').value });
  const calc = async () => {
    const f = form(); $('#alab').textContent = f.type === 'PERCENT' ? 'Advance %' : 'Advance amount (Rs.)';
    if (!f.input) { $('#aprev').innerHTML = ''; return null; }
    const { data, error: e } = await sb.rpc('po_calc_advance', { p_doc: id, p_type: f.type, p_input: f.input, p_mode: f.mode, p_prev: f.prev, p_other: f.other });
    if (e) { fail(e); return null; }
    $('#asum').innerHTML = `<div class="trow"><span>Final contract value</span><b>${poMoney(data.final)}</b></div><div class="trow"><span>Advance (base)</span><b>${poMoney(data.advance_base)}</b></div><div class="trow"><span>GST on advance</span><b>${poMoney(data.advance_gst)}</b></div><div class="trow"><span>Advance total (${data.advance_pct}% of order)</span><b>${poMoney(data.advance_total)}</b></div><div class="trow grand"><span>Net payment due</span><b>${poMoney(data.net)}</b></div><div class="trow"><span>Balance to finish</span><b>${poMoney(data.balance)}</b></div>`;
    if (Number(data.advance_total) > Number(data.final) + 0.005) $('#asum').insertAdjacentHTML('beforeend', '<p class="err">The advance is more than the order value. It cannot be saved.</p>');
    $('#aprev').innerHTML = poCertHtml(d, ctx, data, f); return data;
  };
  view.oninput = view.onchange = () => { clearTimeout(PA.timer); PA.timer = setTimeout(calc, 350); };
  const save = async print => {
    const f = form(); if (!f.input) throw new Error('Enter the advance.');
    const { data, error: e } = await sb.rpc('po_save_advance', { p_doc: id, p_type: f.type, p_input: f.input, p_mode: f.mode, p_prev: f.prev, p_other: f.other, p_inv: f.inv, p_inv_date: f.invDate || null });
    if (e) throw e; toast('Certificate saved'); if (print) { await calc(); window.print(); } else go('#/po/adv/' + id + '/' + data);
  };
  $('#asave').onclick = () => save(false).catch(fail); $('#aprint').onclick = () => save(true).catch(fail);
}

/* ---------- reports ---------- */
const PR = { rows: [], f: { st: '', type: '', proj: '', vend: '', exp: '', from: '', to: '', latest: true } };
async function poReports() {
  await poLoad();
  const o = (arr, cur) => arr.map(([v, t]) => `<option value="${esc(v)}" ${cur === v ? 'selected' : ''}>${esc(t)}</option>`).join('');
  const exps = [...new Set([...PD_EXP, ...PO.projects.map(p => p.expense_type).filter(Boolean)])];
  view.innerHTML = pageHead('Reports', '<button class="btn sec" id="rx" disabled>Download Excel</button>') + `<div class="card"><div class="filters">
    <select id="rs"><option value="">Any status</option>${o(Object.entries(POSTAT), PR.f.st)}</select><select id="rt"><option value="">PO and WO</option>${o([['PO', 'PO'], ['WO', 'WO']], PR.f.type)}</select>
    <select id="rp"><option value="">All projects</option>${o(PO.projects.map(p => [p.id, p.name]), PR.f.proj)}</select><select id="rv"><option value="">All vendors</option>${o(PO.vendors.map(p => [p.id, p.name]), PR.f.vend)}</select>
    <select id="re"><option value="">Any expense type</option>${o(exps.map(x => [x, x]), PR.f.exp)}</select>
    <label class="inl">From <input type="date" id="rf" value="${PR.f.from}"></label><label class="inl">To <input type="date" id="rto" value="${PR.f.to}"></label>
    <label class="chk"><input type="checkbox" id="rl" ${PR.f.latest ? 'checked' : ''}> Latest version only</label><button class="btn" id="rrun" style="margin:0">Run report</button></div></div><div id="rres"></div>`;
  const run = async () => {
    const f = PR.f = { st: $('#rs').value, type: $('#rt').value, proj: $('#rp').value, vend: $('#rv').value, exp: $('#re').value, from: $('#rf').value, to: $('#rto').value, latest: $('#rl').checked };
    $('#rres').innerHTML = '<p class="mute">Loading...</p>'; let out = [], from = 0;
    for (;;) {
      let q = sb.from('po_doc_list').select('*').order('doc_date', { ascending: false }).order('doc_no');
      if (f.st) q = q.eq('status', f.st); if (f.type) q = q.eq('doc_type', f.type); if (f.proj) q = q.eq('project_id', f.proj); if (f.vend) q = q.eq('vendor_id', f.vend);
      if (f.exp) q = q.eq('expense_type', f.exp); if (f.from) q = q.gte('doc_date', f.from); if (f.to) q = q.lte('doc_date', f.to); if (f.latest) q = q.eq('is_latest', true);
      const { data, error } = await q.range(from, from + 999); if (error) throw error;
      out = out.concat(data); if (data.length < 1000 || out.length >= 10000) break; from += 1000;
    }
    PR.rows = out; const live = out.filter(r => r.status !== 'void'), tot = live.reduce((n, r) => n + Number(r.grand_total), 0);
    $('#rx').disabled = !out.length;
    $('#rres').innerHTML = `<div class="stats"><div class="stat"><b>${out.length}</b><span>Documents</span></div><div class="stat"><b>${poShort(tot)}</b><span>Total value (excluding void)</span></div></div><div class="card"><div class="tw"><table><thead><tr><th>Number</th><th>Type</th><th>Project</th><th>Vendor</th><th>Date</th><th>Expense</th><th>Status</th><th class="num">Value</th></tr></thead><tbody>${out.map(r => `<tr class="clk" data-id="${r.id}"><td>${esc(r.doc_no)}</td><td>${esc(r.doc_type)}</td><td>${esc(r.project_name)}</td><td>${esc(r.vendor_name)}</td><td>${esc(poDate(r.doc_date))}</td><td>${esc(r.expense_type)}</td><td>${poBadge(r.status)}</td><td class="num">${poMoney0(r.grand_total)}</td></tr>`).join('')}</tbody></table></div>${out.length >= 10000 ? '<p class="err">Showing the first 10,000. Narrow the filters.</p>' : ''}</div>`;
    $('#rres').onclick = e => { const tr = e.target.closest('tr.clk'); if (tr) go('#/po/doc/' + tr.dataset.id); };
  };
  $('#rrun').onclick = () => run().catch(fail);
  $('#rx').onclick = () => {
    const rows = PR.rows.map(r => ({ Number: r.doc_no, Type: r.doc_type, Project: r.project_name, Vendor: r.vendor_name, Date: r.doc_date, Narration: r.narration, 'Expense type': r.expense_type, Status: r.status, 'Sub total': Number(r.subtotal), 'Total': Number(r.grand_total), 'Amendment impact': Number(r.impact) }));
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'PO_WO'); XLSX.writeFile(wb, 'PO_WO_report_' + today() + '.xlsx');
  };
  await run();
}

/* ---------- dashboard ---------- */
const PO_MN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function poMonthLabel(l) { const m = /^(\d{4})-(\d{2})/.exec(String(l)); return m ? (PO_MN[Number(m[2]) - 1] || m[2]) + ' ' + m[1] : String(l); }
const PDASH = { from: '', to: '', vend: '', proj: '', fy: null, tt: 'all', tr: null };
/* dashboard groups: one joined block, each part rolled up until clicked */
const dAcc = (title, hint, body, open) => `<details class="dgr"${open ? ' open' : ''}><summary><b>${title}</b><span class="mute">${hint || ''}</span></summary><div class="dgb">${body}</div></details>`;
const dRank = (list, total) => (list || []).length ? `<div class="tw"><table><thead><tr><th>#</th><th>Name</th><th class="num">Spend</th><th class="num">Share</th></tr></thead><tbody>${list.map((v, i) => `<tr><td>${i + 1}</td><td>${esc(v.name)}</td><td class="num">${poMoney0(v.amount)}</td><td class="num">${Number(total) ? (100 * Number(v.amount) / Number(total)).toFixed(1) + '%' : ''}</td></tr>`).join('')}</tbody></table></div>` : '<p class="mute">No data.</p>';
async function poDash() {
  await poLoad(); if (PDASH.fy == null) PDASH.fy = poFyNow();
  view.innerHTML = pageHead('Dashboard', '') + `<div class="card"><div class="filters"><select id="dfy" title="Financial year (for budget)">${[poFyNow() - 2, poFyNow() - 1, poFyNow(), poFyNow() + 1].map(y => `<option value="${y}" ${PDASH.fy === y ? 'selected' : ''}>FY ${poFyLabel(y)}</option>`).join('')}</select><label class="inl">From <input type="date" id="df" value="${PDASH.from}"></label><label class="inl">To <input type="date" id="dt" value="${PDASH.to}"></label>
    <select id="dv"><option value="">All vendors</option>${PO.vendors.map(v => `<option value="${v.id}" ${PDASH.vend === v.id ? 'selected' : ''}>${esc(v.name)}</option>`).join('')}</select>
    <select id="dp"><option value="">All projects</option>${PO.projects.map(v => `<option value="${v.id}" ${PDASH.proj === v.id ? 'selected' : ''}>${esc(v.name)}</option>`).join('')}</select></div></div><div id="dres"><p class="mute">Loading...</p></div>`;
  const load = async () => {
    Object.assign(PDASH, { fy: Number($('#dfy').value), from: $('#df').value, to: $('#dt').value, vend: $('#dv').value, proj: $('#dp').value });
    const { data: r, error } = await sb.rpc('po_dashboard', { p_from: PDASH.from || null, p_to: PDASH.to || null, p_vendor: PDASH.vend || null, p_project: PDASH.proj || null }); if (error) throw error;
    const tv = r.top_vendors || [], tp = r.top_projects || [];
    const ds = await rpc('po_dash_status', { p_project: PDASH.proj || null });
    const fyP = { p_fy: PDASH.fy, p_project: PDASH.proj || null }, safe = async (p, d) => { try { return await p; } catch (e) { return d; } };
    const today = new Date().toLocaleDateString('en-CA');
    const [bs, tr, ib, rd, dc] = await Promise.all([safe(rpc('po_budget_summary', fyP), null), safe(rpc('po_budget_trend', fyP), null), safe(rpc('po_inbox', { p_mode: 'todo' }), []),
      safe(sb.from('po_rfqs').select('id,rfq_no,title,due_date,status').in('status', ['draft', 'open']).lt('due_date', today).order('due_date').then(x => x.data || []), []),
      poCan('admin') ? safe(rpc('po_data_check'), null) : null]);
    PDASH.tr = tr;
    const sv = await safe(rpc('po_savings', { p_project: PDASH.proj || null }), null);
    const ex = await rpc('po_dash_expense', { p_from: PDASH.from || null, p_to: PDASH.to || null, p_vendor: PDASH.vend || null, p_project: PDASH.proj || null });
    const tiles = [['quotation', 'Quotation', '#/po/rfqs'], ['order_pending', 'Order pending', '#/po/indents'], ['order_approval', 'Order approval pending', '#/po/docs', 'submitted'], ['cert_pending', 'Payment certificate pending', '#/po/invoices'],
      ['pay_pending', 'Payment pending', '#/po/invoices'], ['delivery_pending', 'Delivery pending', '#/po/receipts'], ['install_pending', 'Installation pending', '#/po/installs']];
    const ctx = { bs, tr, ds, ib, rd, r, dc };
    const cx = [['CAPEX', Number(ds.capex), '#B5532D'], ['OPEX', Number(ds.opex), '#111111'], ...(Number(ds.other_exp) ? [['Not set', Number(ds.other_exp), '#9a8f7d']] : [])];
    if (!$('#dres')) return;   // you moved to another page before this finished loading
    $('#dres').innerHTML = `${poBannerHtml(ctx)}${poKpiHtml(ctx)}${poSavedHtml(sv)}<div class="dgrid"><div><div class="card" id="dtrend">${poTrendHtml(tr, PDASH.tt)}</div>${poHealthHtml(bs)}</div><div>${poAttnHtml(ctx)}</div></div><div class="dacc">
      ${poBudgetCard(bs) ? dAcc('Budget by project', 'Budget, committed and used per project', poBudgetCard(bs)) : ''}
      ${dAcc('Spend overview', `${poShort(r.spend)} total &middot; ${r.docs} documents &middot; ${r.vendors} vendors &middot; ${r.projects} projects`, `<div class="stats"><div class="stat"><b>${poShort(r.spend)}</b><span>Total spend</span></div><div class="stat"><b>${r.docs}</b><span>Documents</span></div><div class="stat"><b>${r.vendors}</b><span>Vendors</span></div><div class="stat"><b>${r.projects}</b><span>Projects</span></div><div class="stat"><b>${r.concentration}%</b><span>Top 5 vendor share</span></div>
        <div class="stat clk" id="dd"><b>${r.drafts}</b><span>Drafts</span></div><div class="stat clk" id="da"><b>${r.awaiting_issue}</b><span>Approved, to issue</span></div></div>
        <div class="grid2"><div><h4>Vendor share</h4>${tv.length ? donut(poVendorSlices(tv, r.spend), poShort(r.spend), 'total', poShort) : '<p class="mute">No data.</p>'}</div>
        <div><h4>Last 6 months</h4>${(r.monthly || []).length ? hbars((r.monthly || []).slice(-6).map(m => ({ label: poMonthLabel(m.month), segs: [[Number(m.amount), '#B5532D', 'Spend']], note: poShort(Number(m.amount)) }))) : '<p class="mute">No data.</p>'}<p class="mute">Every month is in Reports &gt; Spend summary.</p></div></div>`)}
      ${dAcc('CAPEX and OPEX', cx.map(c => c[0] + ' ' + poShort(c[1])).join(' &middot; '), `<div class="grid2"><div><h4>CAPEX vs OPEX</h4>${donut(cx.map(c => [c[0], c[1], c[2]]), poShort(cx.reduce((n, c) => n + c[1], 0)), 'total', poShort)}</div>
        <div><h4>By year</h4>${(ex.by_year || []).length ? `<div class="tw"><table><thead><tr><th>Year</th><th class="num">CAPEX</th><th class="num">OPEX</th><th class="num">Not set</th><th class="num">Total</th></tr></thead><tbody>${ex.by_year.map(y => `<tr><td><b>${y.year == null ? 'No date' : y.year}</b></td><td class="num">${poMoney0(y.capex)}</td><td class="num">${poMoney0(y.opex)}</td><td class="num">${poMoney0(y.other)}</td><td class="num"><b>${poMoney0(y.total)}</b></td></tr>`).join('')}</tbody></table></div>` : '<p class="mute">No data.</p>'}</div></div>
        <h4>By project</h4>${(ex.by_project || []).length ? `<div class="tw" style="max-height:360px;overflow:auto"><table><thead><tr><th>Project</th><th class="num">CAPEX</th><th class="num">OPEX</th><th class="num">Not set</th><th class="num">Total</th></tr></thead><tbody>${ex.by_project.map(x => `<tr><td>${esc(x.name)}</td><td class="num">${poMoney0(x.capex)}</td><td class="num">${poMoney0(x.opex)}</td><td class="num">${poMoney0(x.other)}</td><td class="num"><b>${poMoney0(x.total)}</b></td></tr>`).join('')}</tbody></table></div>` : '<p class="mute">No data.</p>'}
        <p class="mute">Spend counts the latest issued version of each PO / WO. The year is the document date (calendar year).</p>`)}
      ${dAcc('Top vendors and projects', 'Ranked by spend', `<div class="grid2"><div><h4>Top vendors</h4>${dRank(tv, r.spend)}</div><div><h4>Top projects</h4>${dRank(tp, r.spend)}</div></div>`)}
      ${dAcc('High value documents', (r.high_value || []).length + ' of Rs. 10 lakh and above', `${(r.high_value || []).length ? `<div class="tw"><table><thead><tr><th>Number</th><th>Vendor</th><th>Project</th><th class="num">Amount</th></tr></thead><tbody>${r.high_value.map(h => `<tr class="clk" data-id="${h.id}"><td>${esc(h.base_no)}-A${h.amend_no}</td><td>${esc(h.vendor)}</td><td>${esc(h.project)}</td><td class="num">${poMoney0(h.amount)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="mute">None.</p>'}`)}
      </div>`;
    $('#dres').onclick = e => { const tl = e.target.closest('.stat[data-go]'); if (tl) { if (tl.dataset.st) Object.assign(PL, { st: tl.dataset.st, page: 0, latest: true }); return go(tl.dataset.go); } const tr = e.target.closest('tr.clk'); if (tr) go('#/po/doc/' + tr.dataset.id); };
    $('#dtrend').onclick = e => { const b = e.target.closest('[data-tt]'); if (b) { PDASH.tt = b.dataset.tt; $('#dtrend').innerHTML = poTrendHtml(PDASH.tr, PDASH.tt); } };
    $('#dres').addEventListener('click', e => { const g = e.target.closest('[data-go2]'); if (!g) return; if (g.dataset.st2) Object.assign(PL, { st: g.dataset.st2, page: 0, latest: true }); go(g.dataset.go2); });
    $('#dd').onclick = () => { Object.assign(PL, { st: 'draft', page: 0, latest: true }); go('#/po/docs'); }; $('#da').onclick = () => { Object.assign(PL, { st: 'approved', page: 0, latest: true }); go('#/po/docs'); };
  };
  ['dfy', 'df', 'dt', 'dv', 'dp'].forEach(id => { $('#' + id).onchange = () => load().catch(fail); });
  await load();
}

/* ---------- masters ---------- */
const PMS = {
  vendors: { title: 'Vendors', table: 'po_vendors', list: () => PO.vendors, cols: [['code', 'Vendor ID'], ['name', 'Name'], ['gstin', 'GSTIN'], ['state', 'State'], ['contact', 'Contact'], ['phone', 'Phone'], ['onboarding_status', 'Onboarding']], conflict: 'name',
    fields: [['name', 'Name', 'text', 1], ['code', 'Vendor ID'], ['payment_terms', 'Payment terms'], ['gstin', 'GSTIN (NA if none)'], ['pan', 'PAN'], ['state', 'State'], ['contact', 'Contact person'], ['phone', 'Phone'], ['email', 'Email'], ['address', 'Address', 'area']],
    map: { code: ['vendor code', 'code'], name: ['vendor name', 'name'], state: ['state'], gstin: ['gst number', 'gstin', 'gst no'], contact: ['contact person', 'contact'], phone: ['phone', 'mobile'], email: ['mail id', 'email'], address: ['full address', 'address'], pan: ['pan no', 'pan'] }, req: ['name'] },
  items: { title: 'Items', table: 'po_items', list: () => PO.items.map(i => ({ ...i, asset_count: S.mods.asset && PO.itemCounts ? (PO.itemCounts[String(i.name).toLowerCase()] || 0) : '', asset_label: i.is_asset ? (((S.allCats || []).find(c => c.id === i.asset_category_id) || {}).name || 'Asset') + (i.movable === false ? ' (fixed)' : '') : '' })), cols: [['code', 'Code'], ['name', 'Name'], ['category', 'Category'], ['asset_label', 'Asset type'], ['asset_count', 'Assets'], ['size', 'Size'], ['make', 'Make'], ['warranty', 'Warranty'], ['hsn', 'HSN/SAC'], ['unit', 'Unit'], ['gst', 'GST %']], conflict: 'code',
    fields: [['code', 'Item code'], ['name', 'Name', 'text', 1], ['category', 'Category'], ['size', 'Size'], ['make', 'Make / brand'], ['warranty', 'Warranty (for example 1 year)'], ['hsn', 'HSN / SAC'], ['unit', 'Unit'], ['gst', 'GST %', 'number'], ['specification', 'Specification', 'area'], ['description', 'Description', 'area']],
    map: { code: ['item code', 'code'], category: ['gift items', 'category'], name: ['item name', 'name'], description: ['item description', 'description'], hsn: ['hsn/sac', 'hsn', 'hsn code'], unit: ['unit', 'uom'], gst: ['gst', 'gst %', 'gst%'], size: ['size'], make: ['make', 'brand'], warranty: ['warranty'], specification: ['specification', 'specs', 'spec'] }, req: ['name'] },
  projects: { title: 'Projects', table: 'po_projects', list: () => PO.projects, cols: [['code', 'Code'], ['name', 'Name'], ['company_name', 'Company'], ['gstin', 'GSTIN'], ['state', 'State'], ['incharge', 'In-charge']], conflict: 'name',
    fields: [['code', 'Project code (used in numbers)'], ['name', 'Project name', 'text', 1], ['company_name', 'Company name'], ['gstin', 'Company GSTIN (NA if none)'], ['address', 'Project address', 'area'], ['state', 'State'], ['incharge', 'Site in-charge'], ['incharge_phone', 'Site contact no'], ['pan', 'Company PAN no'], ['city', 'City'], ['expense_type', 'Expense type'], ['budget', 'Budget', 'number'], ['store_location', 'Store location (asset audit)'], ['latitude', 'Latitude', 'number'], ['longitude', 'Longitude', 'number'], ['audit_radius_m', 'Audit radius (metres)', 'number']],
    map: { name: ['project name', 'name'], city: ['city / location', 'city'], company_name: ['company name'], gstin: ['mapped gstin', 'gstin'], pan: ['pan'], address: ['full work address', 'address'], state: ['state'], code: ['project code', 'code'], budget: ['budget'], expense_type: ['expense type'], incharge: ['project incharge', 'incharge'], store_location: ['store location'], latitude: ['latitude'], longitude: ['longitude'], audit_radius_m: ['audit radius'] }, req: ['name'] }
};
const PMT = { tab: 'vendors', q: '', page: 0, off: false };
const PM_TABS = [['vendors', 'Vendors'], ['items', 'Items'], ['projects', 'Projects'], ['terms', 'Terms'], ['settings', 'Settings']];
async function poMasters(tab) {
  await poLoad(); if (tab && tab !== PMT.tab) { PMT.q = ''; PMT.page = 0; } if (tab) PMT.tab = tab; if (!PM_TABS.some(t => t[0] === PMT.tab)) PMT.tab = 'vendors';
  if (PMT.tab === 'items' && S.mods.asset) { PO.itemCounts = {}; try { const { data } = await sb.rpc('item_asset_counts'); (data || []).forEach(r => { PO.itemCounts[String(r.item_type).toLowerCase()] = Number(r.n); }); } catch (e) { /* counts are optional */ } }
  view.innerHTML = (['terms', 'settings'].includes(PMT.tab) ? '' : mastersStrip(PMT.tab, 'items')) + '<div id="pmb"></div>';
  if (PMT.tab === 'terms') return poTermsMaster($('#pmb'));
  if (PMT.tab === 'settings') return poSettingsMaster($('#pmb'));
  poMasterList($('#pmb'));
}
function poMasterList(box) {
  const cfg = PMS[PMT.tab], PAGE_M = 50;
  const draw = () => {
    const q = PMT.q.toLowerCase(), all = cfg.list(), rows = all.filter(r => (PMT.off || r.active) && (!q || cfg.cols.some(c => String(r[c[0]] ?? '').toLowerCase().includes(q))));
    const from = PMT.page * PAGE_M, part = rows.slice(from, from + PAGE_M);
    $('#pml').innerHTML = `<div class="tw"><table><thead><tr>${cfg.cols.map(c => `<th>${c[1]}</th>`).join('')}<th></th></tr></thead><tbody>${part.map(r => `<tr class="${r.active ? '' : 'off'}">${cfg.cols.map(c => `<td>${esc(c[0] === 'onboarding_status' ? ({ draft: 'Draft', submitted: 'In approval', approved: 'Approved' }[r[c[0]]] || r[c[0]]) : r[c[0]])}</td>`).join('')}<td class="nw">${PMT.tab === 'items' && S.mods.asset ? `<button class="btn sec sm" data-va="${esc(r.name)}">Assets</button> ` : ''}${PMT.tab === 'vendors' ? `<a class="btn sec sm" href="#/po/vendor/${r.id}">Details</a> ` : ''}<button class="btn sec sm" data-e="${r.id}">Edit</button> <button class="btn sec sm" data-a="${r.id}">${r.active ? 'Deactivate' : 'Reactivate'}</button></td></tr>`).join('') || `<tr><td colspan="${cfg.cols.length + 1}" class="mute">Nothing found.</td></tr>`}</tbody></table></div>
      <p class="mute">${rows.length ? `${from + 1}-${from + part.length} of ${rows.length}` : ''}</p><div class="pg"><button class="btn sec sm" id="pmp" ${PMT.page ? '' : 'disabled'}>&larr; Prev</button> <button class="btn sec sm" id="pmn" ${from + part.length >= rows.length ? 'disabled' : ''}>Next &rarr;</button></div>`;
    $('#pml').onclick = e => {
      const eb = e.target.closest('[data-e]'), ab = e.target.closest('[data-a]'), vb = e.target.closest('[data-va]');
      if (vb) { Object.assign(L, { page: 0, q: '', fp: '', ft: vb.dataset.va, fs: '', fa: '', fd: '', fr: '', frn: '', fi: false }); return go('#/assets'); }
      if (eb) { const row = all.find(r => r.id === eb.dataset.e); if (cfg.table === 'po_vendors' && row.onboarding_status !== 'approved') return go('#/po/vendor/' + row.id); poMasterForm(cfg, row, draw); }
      if (ab) { const r = all.find(x => x.id === ab.dataset.a); poMasterActive(cfg, r, draw); }
    };
    const p = $('#pmp'), n = $('#pmn'); if (p) p.onclick = () => { PMT.page--; draw(); }; if (n) n.onclick = () => { PMT.page++; draw(); };
  };
  box.innerHTML = `<div class="ph"><div class="pa" style="margin-left:0"><input id="pmq" placeholder="Search ${cfg.title.toLowerCase()}" value="${esc(PMT.q)}" style="width:240px"><label class="chk"><input type="checkbox" id="pmo" ${PMT.off ? 'checked' : ''}> show deactivated</label></div>
    <div class="pa"><button class="btn sec" id="pmi">Import file</button><button class="btn" id="pma">${cfg.table === 'po_vendors' ? 'Onboard new vendor' : '+ Add'}</button></div></div><div class="card" id="pml"></div>`;
  $('#pmq').oninput = e => { PMT.q = e.target.value; PMT.page = 0; draw(); }; $('#pmo').onchange = e => { PMT.off = e.target.checked; PMT.page = 0; draw(); };
  $('#pma').onclick = () => cfg.table === 'po_vendors' ? go('#/po/vendor/new') : poMasterForm(cfg, null, draw); $('#pmi').onclick = () => poImport(cfg, draw);
  draw();
}
function poMasterForm(cfg, row, redraw) {
  const isProj = cfg.table === 'po_projects';
  const coPick = isProj ? `<label>Billing company (fills the company fields below)</label><select id="mf_company"><option value="">Not linked</option>${(PO.companies || []).filter(c => c.active || (row && row.company_id === c.id)).map(c => `<option value="${c.id}" ${row && row.company_id === c.id ? 'selected' : ''}>${esc(c.name)}${c.state ? ' - ' + esc(c.state) : ''}${c.gstin ? ' (' + esc(c.gstin) + ')' : ''}</option>`).join('')}</select>` : '';
  const isItem = cfg.table === 'po_items', cats = (S.allCats || []).filter(c => c.active || (row && row.asset_category_id === c.id));
  const assetPick = isItem && S.mods.asset ? `<h3 style="margin:14px 0 4px">Asset tracking</h3><label class="chk"><input type="checkbox" id="mf_isasset" ${row && row.is_asset ? 'checked' : ''}> Track as an asset (gets a QR tag when installed)</label><div class="row"><div><label>Asset category</label><select id="mf_acat"><option value="">Choose...</option>${cats.map(c => `<option value="${c.id}" ${row && row.asset_category_id === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></div><div><label>Class</label><select id="mf_mov"><option value="1" ${!row || row.movable !== false ? 'selected' : ''}>Movable</option><option value="0" ${row && row.movable === false ? 'selected' : ''}>Non-movable</option></select></div></div>` : '';
  const catNames = [...new Set([...(S.allCats || []).filter(c => c.active).map(c => c.name), ...PO.items.map(i => i.category)].filter(Boolean))].sort((x, y) => String(x).localeCompare(String(y)));
  if (row && row.category && !catNames.includes(row.category)) catNames.push(row.category);
  const special = (k, label, req) => {   // fields that are not a plain text box
    if (isProj && k === 'code') return `<label>${label}</label><input id="mf_code" value="${esc(row && row.code)}" ${row && row.code ? 'disabled' : 'placeholder="Leave empty: made from the project name"'}>`;
    if (isItem && k === 'code') return `<label>${label}</label><input id="mf_code" value="${esc(row && row.code)}" ${row && row.code ? 'disabled' : 'placeholder="Leave empty: next number (0001, 0002...)"'}>`;
    if (isItem && k === 'category') return `<label>${label}</label><select id="mf_category"><option value="">Choose...</option>${catNames.map(c => `<option ${row && row.category === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>`;
    return '';
  };
  const body = coPick + cfg.fields.map(([k, label, type, req]) => special(k, label, req) || (type === 'area' ? `<label>${label}</label><textarea id="mf_${k}" rows="2">${esc(row && row[k])}</textarea>` : `<label>${label}${req ? ' *' : ''}</label><input id="mf_${k}" ${type === 'number' ? 'type="number" step="any"' : ''} value="${esc(row && row[k])}">`)).join('');
  const bodyAll = body + assetPick;
  modal({ title: (row ? 'Edit ' : 'Add ') + cfg.title.replace(/s$/, '').toLowerCase(), body: bodyAll, wide: true,
    init: () => { const cs = $('#mf_company'); if (cs) cs.onchange = () => { const c = (PO.companies || []).find(x => x.id === cs.value); if (!c) return; [['company_name', c.name], ['gstin', c.gstin], ['pan', c.pan], ['state', c.state]].forEach(([k, v]) => { const el = $('#mf_' + k); if (el && v) el.value = v; }); } },
    onSave: async () => {
    const rec = {}; cfg.fields.forEach(([k, l, type, req]) => { let v = mval('mf_' + k); if (req && !v) throw new Error(l + ' is required.'); rec[k] = v === '' ? null : (type === 'number' ? Number(v) : v); });
    if (cfg.table === 'po_projects' && rec.code) rec.code = rec.code.toUpperCase().replace(/\s+/g, '');
    if (isProj) rec.company_id = mval('mf_company') || null;
    if (cfg.table === 'po_items' && rec.gst == null) rec.gst = 18;
    if (isItem && rec.hsn) { rec.hsn = rec.hsn.replace(/\s+/g, ''); if (!/^\d{4}(\d{2}(\d{2})?)?$/.test(rec.hsn)) throw new Error('HSN / SAC must be 4, 6 or 8 digits (numbers only).'); }
    if (isItem && S.mods.asset) { rec.is_asset = !!($('#mf_isasset') || {}).checked; rec.asset_category_id = mval('mf_acat') || null; rec.movable = mval('mf_mov') !== '0'; if (rec.is_asset && !rec.asset_category_id) throw new Error('Choose the asset category for an item tracked as an asset.'); }
    const { error } = row ? await sb.from(cfg.table).update(rec).eq('id', row.id) : await sb.from(cfg.table).insert(rec);
    if (error) throw new Error(/duplicate key/i.test(error.message) ? 'That name or code already exists.' : error.message);
  }, after: async () => { await poLoad(true); redraw(); } });
}
async function poMasterActive(cfg, r, redraw) {
  if (r.active && !(await confirmBox(`Deactivate ${r.name}? It is hidden from new documents. Old documents keep it.`, 'Deactivate'))) return;
  const { error } = await sb.from(cfg.table).update({ active: !r.active }).eq('id', r.id); if (error) throw error;
  await poLoad(true); redraw();
}
/* top 5 vendors as slices (numbers, not text), the rest together as Others */
function poVendorSlices(tv, total) {
  const top = tv.slice(0, 5).map((v, i) => [v.name, Number(v.amount) || 0, PALETTE[i % PALETTE.length]]);
  const rest = Number(total) - top.reduce((n, x) => n + x[1], 0);
  if (rest > 0.5) top.push(['Others', rest, '#B8B2A7']);
  return top;
}
const APPSET_SECS = [['sig', 'Signatories'], ['drive', 'Documents and Drive'], ['budget', 'Budget control'], ['vendor', 'Vendor quote form'], ['email', 'Email and app address'], ['api', 'API access'], ['opex', 'OPEX components'], ['backup', 'Backup']];
function poSettingsMaster(box) {
  const s = PO.settings, can_ = poCan('admin');
  box.innerHTML = `<div class="setlay"><div class="setmenu" id="setmenu"></div><div class="setcards"><h2 style="margin-top:0">App settings</h2><div class="card" data-sec="sig" style="max-width:560px"><h3 style="margin-top:0">Default signatories</h3><p class="mute">Filled in on every new document. You can still change them on a draft.</p>
    <label>Sanctioned by</label><input id="ss1" value="${esc(s.sanctioned_by)}" ${can_ ? '' : 'disabled'}><label>Authorised signatory</label><input id="ss2" value="${esc(s.authorised_signatory)}" ${can_ ? '' : 'disabled'}>
    ${can_ ? '<button class="btn" id="ssave">Save</button>' : '<p class="mute">Only an admin can change these.</p>'}</div>
    <div class="card" data-sec="drive" style="max-width:560px"><h3 style="margin-top:0">Save certificate PDFs to Google Drive</h3><p class="mute">Paste the web app address and key from the Apps Script set up in the Drive account that should hold the PDFs. See SETUP.md.</p>
    <label>Script web app URL</label><input id="ds1" value="${esc(s.drive_script_url)}" ${can_ ? '' : 'disabled'}><label>Script key</label><input id="ds2" value="${esc(s.drive_script_key)}" ${can_ ? '' : 'disabled'}>
    ${can_ ? '<button class="btn" id="dsave">Save</button>' : ''}</div>
    <div class="card" data-sec="budget" style="max-width:560px"><h3 style="margin-top:0">Budget control</h3><p class="mute">What happens when a PO / WO would take a project over its yearly CAPEX or OPEX budget. Orders for projects with no budget are never stopped.</p>
    <select id="bc1" ${can_ ? '' : 'disabled'}>${[['warn', 'Warn, and let the user go on'], ['block', 'Block submitting'], ['ignore', 'Do not check']].map(o => `<option value="${o[0]}" ${(s.budget_control || 'warn') === o[0] ? 'selected' : ''}>${o[1]}</option>`).join('')}</select>
    ${can_ ? '<button class="btn" id="bcsave">Save</button>' : ''}</div>
    <div class="card" data-sec="vendor" style="max-width:560px"><h3 style="margin-top:0">Vendor quote form</h3><p class="mute">Lets invited vendors enter their quotation on a private web page, opened from a link in the RFQ2 email. Each link works for one vendor and one RFQ only. It stops working when the RFQ is no longer open, past its due date, or when you close the form on the RFQ.</p>
    <select id="vf1" ${can_ ? '' : 'disabled'}><option value="on" ${s.vendor_form !== 'off' ? 'selected' : ''}>On</option><option value="off" ${s.vendor_form === 'off' ? 'selected' : ''}>Off: vendor links stop working</option></select>
    ${can_ ? '<button class="btn" id="vfsave">Save</button>' : ''}</div>
    <div class="card" data-sec="email" style="max-width:760px" id="emailcard"></div>
    <div class="card" data-sec="api" style="max-width:760px" id="apicard"></div>
    <div class="card" data-sec="opex" style="max-width:760px" id="opexcard"></div>
    <div class="card" data-sec="backup" style="max-width:760px" id="backupcard"></div></div></div>`;
  const SECS = APPSET_SECS;
  const showSec = k => { PMT.sec = k; if (typeof setMenuSync === 'function') setMenuSync(); box.querySelectorAll('[data-sec]').forEach(c => { c.style.display = c.dataset.sec === k ? '' : 'none'; }); $('#setmenu').innerHTML = SECS.map(x => `<button class="${x[0] === k ? 'on' : ''}" data-sk="${x[0]}">${x[1]}</button>`).join(''); };
  $('#setmenu').onclick = e => { const b = e.target.closest('[data-sk]'); if (b) showSec(b.dataset.sk); };
  showSec(SECS.some(x => x[0] === PMT.sec) ? PMT.sec : 'sig');
  const vfs = $('#vfsave'); if (vfs) vfs.onclick = async () => {
    const { error } = await sb.from('po_settings').upsert([{ key: 'vendor_form', value: mval('vf1') }]); if (error) return fail(error);
    await poLoad(true); toast('Saved');
  };
  poEmailCard($('#emailcard'), can_).catch(fail);
  poApiCard($('#apicard'), can_);
  poBackupCard($('#backupcard'), can_);
  poOpexCard($('#opexcard'), poCan('procurement', 'admin')).catch(fail);
  const bcs = $('#bcsave'); if (bcs) bcs.onclick = async () => {
    const { error } = await sb.from('po_settings').upsert([{ key: 'budget_control', value: mval('bc1') }]); if (error) return fail(error);
    await poLoad(true); toast('Saved');
  };
  const b = $('#ssave'); if (b) b.onclick = async () => {
    const { error } = await sb.from('po_settings').upsert([{ key: 'sanctioned_by', value: mval('ss1') }, { key: 'authorised_signatory', value: mval('ss2') }]); if (error) return fail(error);
    await poLoad(true); toast('Saved');
  };
  const dsv = $('#dsave'); if (dsv) dsv.onclick = async () => {
    const { error } = await sb.from('po_settings').upsert([{ key: 'drive_script_url', value: mval('ds1') }, { key: 'drive_script_key', value: mval('ds2') }]); if (error) return fail(error);
    await poLoad(true); toast('Saved');
  };
}
function poTermsMaster(box) {
  const draw = () => {
    const part = t => PO.terms.filter(x => x.doc_type === t).sort((a, b) => a.clause_no - b.clause_no);
    box.innerHTML = `<div class="ph"><p class="mute" style="margin:0;max-width:640px">Standard clauses printed on every document. Fill-in fields: ${['PAYMENT_TERMS', 'LEAD_TIME', 'TRANSPORT', 'LOADING', 'UNLOADING', 'MATADI', 'SITE_INCHARGE', 'SITE_CONTACT', 'COMPANY_NAME', 'VENDOR_NAME', 'WORK_PLACE', 'VENDOR_CONTACT', 'VENDOR_PHONE', 'WARRANTY_DLP', 'RETENTION_MONEY'].map(k => `<code>{{${k}}}</code>`).join(' ')}</p><div class="pa"><button class="btn" id="tadd">+ Add clause</button></div></div>
      ${['PO', 'WO'].map(t => `<div class="card"><h3 style="margin-top:0">${t === 'PO' ? 'Purchase order' : 'Work order'} terms</h3><div class="tw"><table><tbody>${part(t).map(r => `<tr class="${r.active ? '' : 'off'}"><td style="width:50px"><b>${r.clause_no}</b></td><td>${esc(r.clause_text)}</td><td class="nw"><button class="btn sec sm" data-e="${r.id}">Edit</button> <button class="btn sec sm" data-a="${r.id}">${r.active ? 'Deactivate' : 'Reactivate'}</button></td></tr>`).join('') || '<tr><td class="mute">No clauses.</td></tr>'}</tbody></table></div></div>`).join('')}`;
    $('#tadd').onclick = () => form(null);
    box.onclick = async e => {
      const eb = e.target.closest('[data-e]'), ab = e.target.closest('[data-a]');
      if (eb) form(PO.terms.find(r => r.id === eb.dataset.e));
      if (ab) { const r = PO.terms.find(x => x.id === ab.dataset.a); const { error } = await sb.from('po_terms').update({ active: !r.active }).eq('id', r.id); if (error) return fail(error); await poLoad(true); draw(); }
    };
  };
  const form = row => modal({ title: row ? 'Edit clause' : 'Add clause', wide: true, body: `<label>Applies to</label><select id="tt" ${row ? 'disabled' : ''}><option value="PO" ${row && row.doc_type === 'PO' ? 'selected' : ''}>PO</option><option value="WO" ${row && row.doc_type === 'WO' ? 'selected' : ''}>WO</option></select>
    <label>Clause number</label><input id="tn" type="number" min="1" value="${row ? row.clause_no : ''}"><label>Text</label><textarea id="tx" rows="4">${esc(row && row.clause_text)}</textarea>`,
    onSave: async () => {
      const rec = { doc_type: $('#tt').value, clause_no: Number(mval('tn')), clause_text: mval('tx') }; if (!rec.clause_no || !rec.clause_text) throw new Error('Number and text are required.');
      const { error } = row ? await sb.from('po_terms').update({ clause_no: rec.clause_no, clause_text: rec.clause_text }).eq('id', row.id) : await sb.from('po_terms').insert(rec);
      if (error) throw new Error(/duplicate key/i.test(error.message) ? 'That clause number is already used.' : error.message);
    }, after: async () => { await poLoad(true); draw(); } });
  draw();
}

/* ---------- import from the old sheet (csv or xlsx; the headers of the sheet are recognised) ---------- */
function poImport(cfg, redraw) {
  modal({ title: 'Import ' + cfg.title.toLowerCase(), wide: true, save: 'Import', body: `<p class="mute">Choose a CSV or Excel file with the same column headings as the old sheet. Rows that already exist (same ${cfg.conflict}) are updated.</p><input type="file" id="pif" accept=".csv,.xlsx,.xls"><div id="pis"></div>`,
    init: () => {
      $('#pif').onchange = async e => {
        const f = e.target.files[0]; if (!f) return; const st = $('#pis'); st.textContent = 'Reading...';
        try { const wb = f.name.toLowerCase().endsWith('.csv') ? XLSX.read(await f.text(), { type: 'string' }) : XLSX.read(await f.arrayBuffer());
          const raw = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '' }); const res = poParseRows(cfg, raw);
          poImport.rows = res.rows; st.innerHTML = `<p><b>${res.rows.length}</b> rows ready${res.skipped ? `, <span class="err">${res.skipped} skipped (missing ${cfg.req.join(' / ')})</span>` : ''}${res.dups ? `, ${res.dups} repeated rows merged` : ''}.</p>`;
        } catch (er) { poImport.rows = []; st.innerHTML = `<p class="err">${esc(er.message)}</p>`; }
      };
    },
    onSave: async () => {
      const rows = poImport.rows || []; if (!rows.length) throw new Error('Choose a file first.');
      for (let i = 0; i < rows.length; i += 500) { const { error } = await sb.from(cfg.table).upsert(rows.slice(i, i + 500), { onConflict: cfg.conflict }); if (error) throw new Error(error.message); }
      toast(rows.length + ' rows imported');
    }, after: async () => { await poLoad(true); redraw(); } });
}
function poParseRows(cfg, raw) {
  const norm = s => String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  const keys = Object.keys(cfg.map); let hi = -1;
  for (let i = 0; i < Math.min(raw.length, 15); i++) { const hs = raw[i].map(norm); if (keys.filter(k => cfg.map[k].some(a => hs.includes(a))).length >= 2) { hi = i; break; } }
  if (hi < 0) throw new Error('Could not find the heading row. Check the column names.');
  const hs = raw[hi].map(norm), col = {}; keys.forEach(k => { const ix = hs.findIndex(h => cfg.map[k].includes(h)); if (ix >= 0) col[k] = ix; });
  const actCol = hs.indexOf('active'), seen = new Map(); let skipped = 0, dups = 0;
  raw.slice(hi + 1).forEach(r => {
    if (!r.some(c => String(c).trim() !== '')) return;
    const rec = {}; keys.forEach(k => { if (col[k] == null) return; let v = String(r[col[k]] ?? '').replace(/\s+/g, ' ').trim(); rec[k] = v === '' ? null : v; });
    if (cfg.req.some(k => !rec[k])) { skipped++; return; }
    if (rec.gstin) rec.gstin = rec.gstin.toUpperCase();
    if ('gst' in rec) { let g = poNum(rec.gst, 18); if (g > 0 && g < 1) g *= 100; rec.gst = g; }
    if ('budget' in rec) rec.budget = rec.budget == null ? null : poNum(rec.budget, null);
    if ('code' in rec && cfg.table === 'po_projects') rec.code = rec.code.toUpperCase().replace(/\s+/g, '');
    if (cfg.table === 'po_projects' && rec.incharge) { const m = rec.incharge.match(/(\d{10})\s*$/); if (m) rec.incharge_phone = m[1]; }
    if (actCol >= 0 && String(r[actCol]).trim().toUpperCase() === 'NO') rec.active = false;
    const key = String(rec[cfg.conflict]).toLowerCase(); if (seen.has(key)) dups++; seen.set(key, rec);
  });
  return { rows: [...seen.values()], skipped, dups };
}


/* ---------- Budget (per project, CAPEX and OPEX, financial year April to March) ---------- */
const PB = { fy: null, proj: '', basis: 'ytd', tab: 'all' };
const PB_MONTHS = ['Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec', 'Jan', 'Feb', 'Mar'];
const poFyNow = () => { const d = new Date(); return d.getFullYear() - (d.getMonth() < 3 ? 1 : 0); };
const poFyLabel = fy => fy + '-' + String(fy + 1).slice(2);
const pbN = v => Number(v) || 0;
const pbCls = (used, has) => has && used > 100 ? ' class="err"' : '';
/* small table for the dashboard: month to date, year to date, full year, per CAPEX / OPEX */
function poBudgetCard(b) {
  if (!b) return '';
  const t = (b.totals || []).filter(x => x.et === 'CAPEX' || x.et === 'OPEX');
  const body = t.length ? `<div class="tw"><table><thead><tr><th>Type</th><th class="num">Budget (this month)</th><th class="num">Committed (this month)</th><th class="num">Budget (to date)</th><th class="num">Committed (to date)</th><th class="num">Actual (to date)</th><th class="num">Budget (full year)</th><th class="num">Available</th></tr></thead><tbody>${t.map(x => `<tr><td><b>${esc(x.et)}</b></td><td class="num">${poShort(x.budget_mtd)}</td><td class="num">${poShort(x.committed_mtd)}</td><td class="num">${poShort(x.budget_ytd)}</td><td class="num">${poShort(x.committed_ytd)}</td><td class="num">${poShort(x.actual_ytd)}</td><td class="num">${poShort(x.budget_year)}</td><td class="num${pbN(x.budget_year) - pbN(x.committed_year) < 0 && pbN(x.budget_year) > 0 ? ' err' : ''}">${pbN(x.budget_year) > 0 ? poShort(pbN(x.budget_year) - pbN(x.committed_year)) : '-'}</td></tr>`).join('')}</tbody></table></div>` : '<p class="mute">No budget or spend for this financial year yet.</p>';
  return `<div class="card"><div class="ph"><h3 style="margin:0">Budget, FY ${esc(b.fy_label)}</h3><div class="pa"><a href="#/po/budget">Open budget</a></div></div>${body}<p class="mute">Committed is the latest issued PO / WO value; actual is approved certificates and bills. Available is the full-year budget less committed.</p></div>`;
}
async function poBudget() {
  await poLoad();
  if (PB.fy == null) PB.fy = poFyNow();
  const proc = poCan('procurement', 'admin');
  view.innerHTML = pageHead('Budget', proc ? '<button class="btn" id="bset">+ Set budget</button>' : '') + `<div class="card"><div class="filters">
    <button class="btn sec sm" id="bfp">&larr;</button> <b id="bfy"></b> <button class="btn sec sm" id="bfn">&rarr;</button>
    <select id="bpr"><option value="">All projects</option>${PO.projects.filter(p => p.active).map(p => `<option value="${p.id}" ${PB.proj === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>
    <div class="seg" id="btab"><button data-t="all">Overview</button><button data-t="capex">CAPEX</button><button data-t="opex">OPEX</button></div> <div class="seg" id="bbs"><button data-b="month">This month</button><button data-b="ytd">Year to date</button><button data-b="year">Full year</button></div></div></div><div id="bres"><p class="mute">Loading...</p></div>`;
  const load = async () => {
    $('#bfy').textContent = 'FY ' + poFyLabel(PB.fy) + ' (April ' + PB.fy + ' to March ' + (PB.fy + 1) + ')';
    $('#bbs').querySelectorAll('button').forEach(x => x.classList.toggle('on', x.dataset.b === PB.basis));
    const b = await rpc('po_budget_summary', { p_fy: PB.fy, p_project: PB.proj || null });
    let tr = null; try { tr = await rpc('po_budget_trend', { p_fy: PB.fy, p_project: PB.proj || null }); } catch (e) { tr = null; }
    if (!$('#bres')) return;   // you moved to another page before this finished loading
    $('#btab').querySelectorAll('button').forEach(x => x.classList.toggle('on', x.dataset.t === PB.tab));
    $('#bbs').style.display = PB.tab === 'all' ? '' : 'none';   // This month / Year to date / Full year only applies to the overview
    if (PB.tab !== 'all') { await poBudgetLineTab(PB.tab, b, load); return; }
    PB.tr = tr;
    const k = PB.basis === 'month' ? 'mtd' : PB.basis === 'ytd' ? 'ytd' : 'year';
    const lbl = PB.basis === 'month' ? (b.current ? 'this month' : 'no current month in this year') : PB.basis === 'ytd' ? 'to date' : 'full year';
    const row = r => { const bud = pbN(r['budget_' + k]), com = pbN(r['committed_' + k]), act = pbN(r['actual_' + k]), used = bud > 0 ? Math.round(100 * com / bud) : 0;
      return `<tr><td>${esc(r.name)}</td><td>${esc(r.et)}</td><td class="num">${bud ? poMoney0(bud) : '<span class="mute">none</span>'}</td><td class="num">${poMoney0(com)}</td><td class="num">${poMoney0(act)}</td><td class="num${bud > 0 && bud - com < 0 ? ' err' : ''}">${bud > 0 ? poMoney0(bud - com) : '-'}</td><td class="num"><span${pbCls(used, bud > 0)}>${bud > 0 ? used + '%' : '-'}</span></td><td class="num">${proc && (r.et === 'CAPEX' || r.et === 'OPEX') ? `<button class="btn sec sm" data-be="${r.project_id}:${r.et}">${pbN(r.budget_year) ? 'Edit' : 'Set'}</button>` : ''}${r.et === 'CAPEX' && r.project_id ? ` <button class="btn sec sm" data-bl="${r.project_id}">Lines</button>` : ''}${r.et === 'OPEX' && r.project_id ? ` <button class="btn sec sm" data-bo="${r.project_id}">Lines</button>` : ''}</td></tr>`; };
    const tot = (b.totals || []).filter(x => x.et === 'CAPEX' || x.et === 'OPEX');
    const byP = {}; (b.rows || []).filter(r => r.et === 'CAPEX' || r.et === 'OPEX').forEach(r => { const o = byP[r.project_id || r.name] = byP[r.project_id || r.name] || { name: r.name, bud: 0, com: 0 }; o.bud += pbN(r['budget_' + k]); o.com += pbN(r['committed_' + k]); });
    const top = Object.values(byP).filter(o => o.bud > 0).sort((a, c) => c.com / c.bud - a.com / a.bud).slice(0, 6);
    const dn = ['CAPEX', 'OPEX'].map((t, i) => { const x = tot.find(y => y.et === t); return [t, x ? pbN(x['committed_' + k]) : 0, i ? '#111111' : '#B5532D']; }).filter(p => p[1] > 0);
    const charts = `<div class="dgrid"><div class="card" id="btrend">${poTrendHtml(tr, PB.tt)}</div><div>
      <div class="card"><h3 style="margin-top:0">Committed, CAPEX and OPEX (${lbl})</h3>${dn.length ? donut(dn, poShort(dn.reduce((n, p) => n + p[1], 0)), 'committed', poShort) : '<p class="mute">Nothing committed yet.</p>'}</div>
      <div class="card"><h3 style="margin-top:0">Budget used, top projects</h3>${top.length ? hbars(top.map(o => ({ label: o.name, segs: [[Math.min(o.com, o.bud), o.com > o.bud ? C_BAD : C_OK, 'Used'], [Math.max(0, o.bud - o.com), C_GREY, 'Left']], note: poShort(o.bud) }))) + '<p class="mute">Bar is the project budget. Red means committed is above budget.</p>' : '<p class="mute">No project budgets set.</p>'}</div></div></div>`;
    $('#bres').innerHTML = charts + `<div class="stats">${tot.map(x => { const bud = pbN(x['budget_' + k]), com = pbN(x['committed_' + k]); return `<div class="stat"><b>${poShort(com)}</b><span>${esc(x.et)} committed of ${bud ? poShort(bud) : 'no budget'} (${lbl})</span></div>`; }).join('') || '<div class="stat"><b>-</b><span>No data</span></div>'}</div>
      <div class="dacc">${dAcc('Budget by project', (b.rows || []).length + ' lines. Pick a project above to filter.', ((b.rows || []).length ? `<div class="tw"><table><thead><tr><th>Project</th><th>Type</th><th class="num">Budget (${lbl})</th><th class="num">Committed</th><th class="num">Actual</th><th class="num">Left</th><th class="num">Used</th><th></th></tr></thead><tbody>${b.rows.map(row).join('')}</tbody></table></div>` : '<p class="mute">No budget or spend for this financial year. ' + (proc ? 'Use "Set budget" to add one.' : '') + '</p>'), !!PB.proj)}</div>
      <div class="card"><p class="mute">Committed is the latest issued PO / WO value, by document date. Actual is approved certificates and bills (net payable), by bill date. Left is budget less committed. Orders with no CAPEX / OPEX appear as "Not set". The financial year runs April to March.</p></div>`;
    $('#btrend').onclick = e => { const bt = e.target.closest('[data-tt]'); if (bt) { PB.tt = bt.dataset.tt; $('#btrend').innerHTML = poTrendHtml(PB.tr, PB.tt); } };
    $('#bres').querySelectorAll('[data-be]').forEach(x => x.onclick = () => { const [p, t] = x.dataset.be.split(':'); poBudgetEdit(p, t, load); });
    $('#bres').querySelectorAll('[data-bo]').forEach(x => x.onclick = () => poOpexLines(x.dataset.bo, PB.fy, load).catch(fail));
    $('#bres').querySelectorAll('[data-bl]').forEach(x => x.onclick = () => poCapexLines(x.dataset.bl, PB.fy, load).catch(fail));
  };
  $('#bfp').onclick = () => { PB.fy--; load().catch(fail); };
  $('#bfn').onclick = () => { PB.fy++; load().catch(fail); };
  $('#bpr').onchange = e => { PB.proj = e.target.value; load().catch(fail); };
  $('#btab').onclick = e => { const x = e.target.closest('[data-t]'); if (x) { PB.tab = x.dataset.t; load().catch(fail); } };
  $('#bbs').onclick = e => { const x = e.target.closest('[data-b]'); if (x) { PB.basis = x.dataset.b; load().catch(fail); } };
  if ($('#bset')) $('#bset').onclick = () => poBudgetEdit(PB.proj || '', 'CAPEX', load);
  await load();
}
function poBudgetEdit(projId, type, after) {
  const fy = PB.fy == null ? poFyNow() : PB.fy;
  const spread = t => { const each = Math.floor(t / 12 * 100) / 100; let left = Math.round(t * 100) / 100; return PB_MONTHS.map((m, i) => { const v = i === 11 ? Math.round(left * 100) / 100 : each; left -= v; return v; }); };
  const showMonths = on => { $('#bmg').style.display = on ? '' : 'none'; $('#bmm').checked = on; };
  const fill = async () => {
    const p = $('#bep').value, t = $('#bet').value; if (!p) { PB_MONTHS.forEach((m, i) => { $('#bm' + i).value = ''; }); $('#bt').value = ''; showMonths(false); return; }
    const { data, error } = await sb.from('po_budget_months').select('month_no,amount').eq('project_id', p).eq('fy', fy).eq('expense_type', t);
    if (error) return fail(error);
    const m = {}; (data || []).forEach(r => { m[r.month_no] = Number(r.amount); });
    PB_MONTHS.forEach((x, i) => { $('#bm' + i).value = m[i + 1] ? m[i + 1] : ''; });
    const tot = Math.round((data || []).reduce((n, r) => n + Number(r.amount), 0) * 100) / 100;   // rounded: adding 12 monthly parts can leave 0.000000000002
    $('#bt').value = tot || '';
    // equal months (or nothing saved yet) = a plain yearly amount; anything else shows the month-by-month grid
    const vals = PB_MONTHS.map((x, i) => m[i + 1] || 0), eq = spread(tot);
    showMonths(tot > 0 && vals.some((v, i) => Math.abs(v - eq[i]) > 0.011));
  };
  modal({ title: 'Budget, FY ' + poFyLabel(fy), save: 'Save budget', after,
    body: `<div class="row"><div><label>Project</label><select id="bep"><option value="">Choose project</option>${PO.projects.filter(p => p.active).map(p => `<option value="${p.id}" ${p.id === projId ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></div>
      <div><label>Type</label><select id="bet"><option ${type === 'CAPEX' ? 'selected' : ''}>CAPEX</option><option ${type === 'OPEX' ? 'selected' : ''}>OPEX</option></select></div>
      <div><label>Budget for the year (Rs.)</label><input id="bt" type="number" min="0" step="any"></div></div>
      <p class="mute" style="margin:6px 0">Enter one amount for the whole year. It is shared equally over the 12 months for the month and year-to-date views.</p>
      <label class="chk"><input type="checkbox" id="bmm"> Enter month by month instead</label>
      <div id="bmg" style="display:none"><div class="row">${PB_MONTHS.map((m, i) => `<div><label>${m} ${i < 9 ? fy : fy + 1}</label><input id="bm${i}" type="number" min="0" step="any"></div>`).join('')}</div>
      <p class="mute">Leave a month empty for zero. The year total is the sum of the months.</p></div>`,
    init: () => {
      $('#bep').onchange = fill; $('#bet').onchange = fill;
      $('#bmm').onchange = e => { if (e.target.checked && !PB_MONTHS.some((m, i) => Number($('#bm' + i).value))) { const t = Number($('#bt').value) || 0; spread(t).forEach((v, i) => { $('#bm' + i).value = v || ''; }); } showMonths(e.target.checked); };
      fill();
    },
    onSave: async () => {
      if (!mval('bep')) throw new Error('Choose a project.');
      let months;
      if ($('#bmm').checked) months = PB_MONTHS.map((m, i) => Number($('#bm' + i).value) || 0);
      else { const t = Number($('#bt').value); if (!(t >= 0) || $('#bt').value === '') throw new Error('Enter the budget for the year.'); months = spread(t); }
      const { error } = await sb.rpc('po_budget_save', { p_project: mval('bep'), p_fy: fy, p_type: mval('bet'), p_months: months }); if (error) throw error;
      toast('Budget saved');
    } });
}

/* ---------- Dashboard: headline, budget trend, budget health, needs attention ---------- */
const DG = '#16a34a', DA = '#f59e0b', DR = '#dc2626';
const dN = v => Number(v) || 0;
const dTot = (bs, k) => ((bs && bs.totals) || []).filter(x => x.et === 'CAPEX' || x.et === 'OPEX').reduce((n, x) => n + dN(x[k]), 0);
const dMonthly = (tr, key, type) => { const a = Array(12).fill(0); ((tr && tr.rows) || []).forEach(r => { if (type === 'all' || r.et === type) a[r.n - 1] += dN(r[key]); }); return a; };
const dCum = a => { let s = 0; return a.map(v => (s += v)); };
function dSpark(vals, color) {
  const max = Math.max(1, ...vals), w = 90, h = 34;
  const pts = vals.map((v, i) => (w * i / (vals.length - 1)).toFixed(1) + ',' + (h - 3 - (h - 6) * v / max).toFixed(1)).join(' ');
  return `<svg class="spark" width="${w}" height="${h}" preserveAspectRatio="none" viewBox="0 0 ${w} ${h}" aria-hidden="true"><polyline points="${pts}" fill="none" stroke="${color}" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
}
function dProjStats(bs) {                       // per project, full-year budget against committed (CAPEX and OPEX rows only)
  const m = {};
  ((bs && bs.rows) || []).forEach(r => { const p = m[r.project_id] || (m[r.project_id] = { name: r.name, budget: 0, committed: 0, noBudget: 0 });
    if (r.et === 'CAPEX' || r.et === 'OPEX') { p.budget += dN(r.budget_year); p.committed += dN(r.committed_year); if (!dN(r.budget_year)) p.noBudget += dN(r.committed_year); } else p.noBudget += dN(r.committed_year); });
  return Object.values(m);
}
function poBannerHtml(c) {
  const bs = c.bs; if (!bs) return '';
  const by = dTot(bs, 'budget_ytd'), cy = dTot(bs, 'committed_ytd'), ps = dProjStats(bs).filter(p => p.budget > 0);
  const over = ps.filter(p => p.committed > p.budget).length, none = dProjStats(bs).filter(p => p.noBudget > 0 && p.budget === 0).length;
  const msg = by > 0 ? `<b>${poShort(cy)}</b> committed against <b>${poShort(by)}</b> budgeted to date (<b>${Math.round(100 * cy / by)}%</b> used).` : `<b>${poShort(cy)}</b> committed so far this year. No budget is set yet, so there is nothing to compare against.`;
  return `<div class="banner"><div class="bt">FY ${esc(bs.fy_label)}</div><div>${msg}${ps.length ? ` ${over ? `<span style="color:${DR}"><b>${over}</b> project${over > 1 ? 's are' : ' is'} over its yearly budget.</span>` : `<span style="color:${DG}">No project is over its yearly budget.</span>`}` : ''}${none ? ` ${none} project${none > 1 ? 's have' : ' has'} spend but no budget.` : ''}</div></div>`;
}
function poKpiHtml(c) {
  const { bs, tr, ds, ib, r } = c;
  const cm = dMonthly(tr, 'committed', 'all'), m = tr ? tr.month_no : 0;
  const cur = m >= 1 ? cm[m - 1] : 0, prev = m >= 2 ? cm[m - 2] : 0;
  const delta = tr && tr.current && prev > 0 ? Math.round(100 * (cur - prev) / prev) : null;
  const by = dTot(bs, 'budget_ytd'), cy = dTot(bs, 'committed_ytd'), pct = by > 0 ? Math.round(100 * cy / by) : null;
  const col = pct == null ? '#9a8f7d' : pct > 100 ? DR : pct >= 80 ? DA : DG;
  const k = (label, val, sub, color, go, extra) => `<div class="kpi ${go ? 'clk' : ''}" style="border-top:3px solid ${color}" ${go ? `data-go2="${go}"` : ''}><div class="kl">${label}</div><div class="kv">${val}</div><div class="ks">${sub}</div>${extra || ''}</div>`;
  return `<div class="kpis">
    ${k('Committed this year', poShort(dTot(bs, 'committed_year')), delta == null ? 'PO / WO value, latest versions' : `This month ${delta >= 0 ? '+' : ''}${delta}% vs last month`, '#B5532D', '', dSpark(cm, '#B5532D'))}
    ${k('Budget used (to date)', pct == null ? '-' : pct + '%', pct == null ? 'No budget set' : `${poShort(cy)} of ${poShort(by)}`, col, '#/po/budget')}
    ${k('Waiting for approval', (ib || []).length, (ib || []).length ? 'Open My approvals' : 'Nothing waiting for you', (ib || []).length ? DA : DG, '#/po/inbox')}
    ${k('Indents and RFQs open', dN(ds.order_pending) + dN(ds.quotation), `${dN(ds.order_pending)} awaiting RFQ2, ${dN(ds.quotation)} out for quotes`, '#111111', '#/po/indents')}
    ${k('Payments pending', dN(ds.pay_pending) + dN(ds.cert_pending), `${dN(ds.cert_pending)} certificates, ${dN(ds.pay_pending)} to pay`, '#7c3aed', '#/po/invoices')}
  </div>`;
}
function poTrendHtml(tr, type) {
  if (!tr) return '<h3 style="margin-top:0">Budget vs spend</h3><p class="mute">The trend is not available yet.</p>';
  const m = tr.month_no, shown = Math.min(12, m);
  const bud = dCum(dMonthly(tr, 'budget', type)), com = dCum(dMonthly(tr, 'committed', type)), act = dCum(dMonthly(tr, 'actual', type));
  const hasBud = bud[11] > 0;
  const W = 720, H = 270, L = 58, R = 16, T = 14, B = 32, ymaxRaw = Math.max(1, hasBud ? bud[11] : 0, com[Math.max(0, shown - 1)] || 0, act[Math.max(0, shown - 1)] || 0) * 1.08;
  const step = Math.pow(10, Math.floor(Math.log10(ymaxRaw / 4))), nice = [1, 2, 2.5, 5, 10].map(x => x * step).find(x => ymaxRaw / x <= 4) || step * 10, ymax = nice * 4;
  const x = i => L + (W - L - R) * i / 11, y = v => T + (H - T - B) * (1 - v / ymax);
  const line = (a, n) => a.slice(0, n).map((v, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(v).toFixed(1)).join(' ');
  const grid = [0, 1, 2, 3, 4].map(i => `<line x1="${L}" x2="${W - R}" y1="${y(nice * i).toFixed(1)}" y2="${y(nice * i).toFixed(1)}" stroke="#E3D6C8" stroke-width="1"/><text x="${L - 8}" y="${(y(nice * i) + 4).toFixed(1)}" text-anchor="end" font-size="11" fill="#7a6f60">${poShort(nice * i)}</text>`).join('');
  const xl = PB_MONTHS.map((mn, i) => `<text x="${x(i).toFixed(1)}" y="${H - 10}" text-anchor="middle" font-size="11" fill="#7a6f60">${mn}</text>`).join('');
  const dots = (a, n, color, name) => a.slice(0, n).map((v, i) => `<circle cx="${x(i).toFixed(1)}" cy="${y(v).toFixed(1)}" r="${i === n - 1 ? 4 : 2.5}" fill="${color}"><title>${name}, ${PB_MONTHS[i]}: Rs. ${poMoney0(v)}</title></circle>`).join('');
  const area = shown > 0 ? `<path d="${line(com, shown)} L${x(shown - 1).toFixed(1)} ${y(0)} L${x(0)} ${y(0)} Z" fill="#B5532D" opacity=".10"/>` : '';
  const proj = tr.current && m > 0 && com[m - 1] > 0 ? com[m - 1] / m * 12 : null;
  const note = hasBud ? (proj != null ? `At the current pace, committed spend reaches about <b>${poShort(proj)}</b> by March, against a yearly budget of <b>${poShort(bud[11])}</b>${proj > bud[11] ? ` (<span style="color:${DR}"><b>${poShort(proj - bud[11])}</b> over</span>)` : ' (within budget)'}.` : '') : 'No budget is set for this selection. Set one on the Budget page to see the budget line.';
  const chips = [['all', 'All'], ['CAPEX', 'CAPEX'], ['OPEX', 'OPEX']].map(t => `<button class="chip ${type === t[0] ? 'on' : ''}" data-tt="${t[0]}">${t[1]}</button>`).join('');
  return `<div class="ph" style="margin-bottom:6px"><h3 style="margin:0">Budget vs spend, FY ${esc(tr.fy_label)}</h3><div class="chips" style="margin:0">${chips}</div></div>
    <svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Running total of budget, committed and actual spend by month">${grid}${xl}${hasBud ? `<path d="${line(bud, 12)}" fill="none" stroke="#111" stroke-width="2" stroke-dasharray="6 4"/><path d="M${x(0).toFixed(1)} ${y(bud[11]).toFixed(1)} L${x(11).toFixed(1)} ${y(bud[11]).toFixed(1)}" fill="none" stroke="#7c3aed" stroke-width="2"/><text x="${x(11).toFixed(1)}" y="${(y(bud[11]) - 6).toFixed(1)}" text-anchor="end" font-size="11" fill="#7c3aed">Total budget ${poShort(bud[11])}</text>` : ''}${area}<path d="${line(com, shown)}" fill="none" stroke="#B5532D" stroke-width="2.5" stroke-linejoin="round"/><path d="${line(act, shown)}" fill="none" stroke="${DG}" stroke-width="2.5" stroke-linejoin="round"/>${dots(com, shown, '#B5532D', 'Committed')}${dots(act, shown, DG, 'Actual')}</svg>
    <div class="leg"><span><i style="background:#111"></i> Budget, month by month</span>${hasBud ? '<span><i style="background:#7c3aed"></i> Total budget for the year</span>' : ''}<span><i style="background:#B5532D"></i> Committed (PO / WO)</span><span><i style="background:${DG}"></i> Actual (approved bills)</span></div>
    <p class="mute" style="margin:6px 0 0">Running totals from April. ${note}</p>`;
}
function poHealthHtml(bs) {
  const ps = dProjStats(bs).filter(p => p.budget > 0).map(p => ({ ...p, pct: 100 * p.committed / p.budget })).sort((a, b) => b.pct - a.pct);
  const nb = dProjStats(bs).filter(p => p.noBudget > 0 && p.budget === 0), nbAmt = dProjStats(bs).reduce((n, p) => n + p.noBudget, 0);
  const row = p => { const c = p.pct > 100 ? DR : p.pct >= 80 ? DA : DG; return `<div class="bh"><div class="bhn" title="${esc(p.name)}">${esc(p.name)}</div><div class="bht"><div class="bhf" style="width:${Math.min(100, p.pct).toFixed(1)}%;background:${c}"></div></div><div class="bhp" style="color:${c}">${Math.round(p.pct)}%</div><div class="bha">${poShort(p.committed)} of ${poShort(p.budget)}</div></div>`; };
  return `<div class="card"><div class="ph" style="margin-bottom:6px"><h3 style="margin:0">Budget health by project</h3><div class="pa"><a href="#/po/budget">Open budget</a></div></div>
    ${ps.length ? `<div style="max-height:340px;overflow:auto">${ps.map(row).join('')}</div><div class="leg"><span><i style="background:${DG}"></i> under 80%</span><span><i style="background:${DA}"></i> 80 to 100%</span><span><i style="background:${DR}"></i> over budget</span></div>` : '<p class="mute">No project has a yearly budget yet. Set budgets on the Budget page.</p>'}
    ${nbAmt > 0 ? `<p class="mute" style="margin:8px 0 0">${poShort(nbAmt)} is committed on ${nb.length || 'some'} project${nb.length === 1 ? '' : 's'} or orders with no budget.</p>` : ''}</div>`;
}
function poAttnHtml(c) {
  const { ds, ib, rd, r, dc } = c, dcn = (dc || []).filter(x => x.count > 0).length;
  const it = [['Approvals waiting for me', (ib || []).length, '#/po/inbox', '', DA],
    ['Data checks that need attention', dcn, '#/po/check', '', DR, dcn ? 'Open Data check to see which records' : ''],
    ['RFQs past their due date', (rd || []).length, '#/po/rfqs', '', DR, (rd || []).slice(0, 3).map(x => x.rfq_no).join(', ')],
    ['Indents approved, waiting for RFQ2', dN(ds.order_pending), '#/po/indents', '', ''],
    ['Orders waiting for approval', dN(ds.order_approval), '#/po/docs', 'submitted', ''],
    ['Orders approved, to issue', dN(r.awaiting_issue), '#/po/docs', 'approved', ''],
    ['Drafts not yet submitted', dN(r.drafts), '#/po/docs', 'draft', ''],
    ['Payment certificates pending', dN(ds.cert_pending), '#/po/invoices', '', ''],
    ['Payments pending', dN(ds.pay_pending), '#/po/invoices', '', ''],
    ['Deliveries pending', dN(ds.delivery_pending), '#/po/receipts', '', ''],
    ['Installations pending', dN(ds.install_pending), '#/po/installs', '', '']].filter(x => x[1] > 0);
  return `<div class="card"><h3 style="margin-top:0">Needs attention</h3>${it.length ? it.map(x => `<div class="att clk" data-go2="${x[2]}" data-st2="${x[3]}"><span class="atn">${x[1]}</span><span class="atl">${x[0]}${x[5] ? `<small>${esc(x[5])}</small>` : ''}</span></div>`).join('') : '<p class="mute">Nothing needs attention right now.</p>'}</div>`;
}


/* Integration API: switch, keys and how to call it (read only) */
async function poApiCard(box, can_) {
  const on = PO.settings.api_enabled === 'on', U = (window.APP_CONFIG || {}).SUPABASE_URL || '', AK = (window.APP_CONFIG || {}).SUPABASE_ANON_KEY || '';
  let keys = [], newKey = '';
  if (can_) { const r = await sb.from('po_api_keys').select('id,name,key_prefix,active,created_at,last_used_at,revoked_at,created_by_name').order('created_at', { ascending: false }); keys = r.error ? [] : (r.data || []); }
  const when = d => d ? new Date(d).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'never';
  box.innerHTML = `<h3 style="margin-top:0">Integration API (read only)</h3><p class="mute">Lets another system (for example Cribb or an accounts tool) read orders, invoices, vendors, projects and RFQs. Every caller needs its own key. It cannot change any data.</p>
    <select id="ap1" ${can_ ? '' : 'disabled'}><option value="off" ${on ? '' : 'selected'}>Off</option><option value="on" ${on ? 'selected' : ''}>On</option></select>${can_ ? ' <button class="btn" id="apsave">Save</button>' : ''}
    ${can_ ? `<h4>Keys</h4><div class="tw"><table><thead><tr><th>Name</th><th>Key starts with</th><th>Created</th><th>Last used</th><th>Status</th><th></th></tr></thead><tbody>${keys.map(k => `<tr><td>${esc(k.name)}</td><td><code>${esc(k.key_prefix)}...</code></td><td>${esc(when(k.created_at))}</td><td>${esc(when(k.last_used_at))}</td><td>${k.active ? 'Active' : 'Revoked'}</td><td>${k.active ? `<button class="btn sec sm" data-rev="${k.id}">Revoke</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="6" class="mute">No keys yet.</td></tr>'}</tbody></table></div><p><button class="btn" id="apnew">New key</button></p>` : ''}
    <h4>How to call it</h4><p class="mute">Send a POST request. The key goes in <code>p_key</code>. Resources: orders, invoices, vendors, projects, rfqs. Optional filters in <code>p_params</code>: limit (up to 1000), offset, status, from and to (dates), project_id, and latest_only (orders; default true).</p>
    <pre style="white-space:pre-wrap;word-break:break-all;background:#f4eee4;padding:10px;border-radius:8px;font-size:12px">POST ${esc(U)}/rest/v1/rpc/api_v1
apikey: ${esc(AK)}
Content-Type: application/json

{"p_key": "YOUR_KEY", "p_resource": "orders", "p_params": {"limit": 100, "from": "2026-04-01"}}</pre>`;
  const sv = $('#apsave'); if (sv) sv.onclick = async () => { const { error } = await sb.from('po_settings').upsert([{ key: 'api_enabled', value: mval('ap1') }]); if (error) return fail(error); await poLoad(true); toast('Saved'); };
  const nw = $('#apnew'); if (nw) nw.onclick = () => modal({ title: 'New API key', save: 'Create key', body: '<label>Name (who or what will use it)</label><input id="akn" placeholder="Cribb">',
    onSave: async () => { newKey = await rpc('api_key_create', { p_name: mval('akn') }); },
    after: () => { modal({ title: 'Copy your key now', body: `<p class="err" style="display:block">This is the only time the key is shown. Store it safely.</p><input readonly value="${esc(newKey)}" onfocus="this.select()">` }); poApiCard(box, can_); } });
  box.querySelectorAll('[data-rev]').forEach(b => { b.onclick = async () => { try { if (!(await confirmBox('Revoke this key? Anything using it stops working straight away.', 'Revoke'))) return; await rpc('api_key_revoke', { p_id: b.dataset.rev }); toast('Key revoked'); poApiCard(box, can_); } catch (e) { fail(e); } }; });
}
