/* Procurement system - part 3: shared pieces (approval panel, lists, pickers), My approvals, Indent and Source (RFQ).
   Loaded after po.js / po2.js and before app.js. It uses the shared helpers from app.js (sb, S, $, esc, modal, ...) only when a function runs. */
const rpc = async (name, args) => { const { data, error } = await sb.rpc(name, args || {}); if (error) throw error; return data; };
const STEP_LABEL = { indent: 'Indent', award: 'Quotation award', po: 'PO / WO', receipt: 'Receipt / work done', payment: 'Invoice and payment', install: 'Install', discard: 'Discard', vendor: 'Vendor onboarding', advance: 'Advance payment certificate' };
const ENT_LABEL = { indent: 'Indent', rfq: 'RFQ', po: 'PO / WO', receipt: 'Receipt', invoice: 'Invoice', install: 'Install', discard: 'Discard', vendor: 'Vendor' };
const ENT_ROUTE = { indent: '#/po/indent/', rfq: '#/po/rfq/', po: '#/po/doc/', receipt: '#/po/receipt/', invoice: '#/po/invoice/', install: '#/po/install/', discard: '#/po/discard/', vendor: '#/po/vendor/' };
const WFSTAT = { draft: 'Draft', submitted: 'Awaiting approval', approved: 'Approved', issued: 'Issued', void: 'Void', sourcing: 'Sourcing', ordered: 'Ordered', cancelled: 'Cancelled',
  open: 'Open', awarded: 'Awarded', sent: 'Sent to Accounts', part_paid: 'Part paid', paid: 'Paid', pending: 'Pending', rejected: 'Rejected' };
const wfBadge = s => `<span class="badge wf-${esc(s)}">${esc(WFSTAT[s] || s)}</span>`;
const wfStepper = (steps, cur) => { const i = steps.findIndex(s => s[0] === cur); return `<div class="stepper">${steps.map((s, n) => `<span class="stp ${n < i ? 'done' : n === i ? 'now' : ''}">${n + 1}. ${esc(s[1])}</span>`).join('<i></i>')}</div>`; };
const fmtWhen = d => d ? new Date(d).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
const numv = v => { const n = Number(v); return isFinite(n) ? n : 0; };
const poProjName = id => { const p = poProj(id); return p ? p.name : ''; };
const isAuto = r => r === 'auto';
const ACT_LABEL = { submitted: 'sent for approval', approved: 'approved', ultimate: 'approved (ultimate approver)', rejected: 'rejected', hold: 'put on hold', query: 'raised a query', reply: 'replied' };
const submitMsg = r => isAuto(r) ? 'Approved (no approver is set for this step)' : 'Sent for approval';

/* ---------- approval box on a record ---------- */
async function flowRender(entity, id, reload) {
  const box = $('#flowbox'); if (!box) return;
  const q = await rpc('po_request_for', { p_entity: entity, p_id: id });
  if (!q) { box.innerHTML = ''; return; }
  const head = q.status === 'pending' ? `Waiting for <b>${esc(q.waiting_for)}</b>${q.levels > 1 ? ` (step ${q.level} of ${q.levels})` : ''}. Sent by ${esc(q.submitted_by)} on ${esc(fmtWhen(q.created_at))}.`
    : q.status === 'approved' ? 'Approved.' : q.status === 'rejected' ? `<span class="err">Rejected: ${esc(q.reason)}</span>` : 'Withdrawn.';
  const flag = q.status === 'pending' && q.flag ? `<p class="flagnote ${esc(q.flag)}"><b>${q.flag === 'hold' ? 'On hold' : 'Query'}</b> (${esc(q.flag_by)}): ${esc(q.flag_note)}${q.flag === 'query' ? (q.can_reply ? '' : '<br><small>Waiting for the sender to reply.</small>') : ''}</p>` : '';
  const acts = (q.actions || []).map(a => `<div class="hist"><b>${esc(ACT_LABEL[a.action] || a.action)}</b> ${esc(a.user)}${a.note ? ' - ' + esc(a.note) : ''}<br><small class="mute">${esc(fmtWhen(a.at))}</small></div>`).join('');
  const btns = (q.can_decide ? `<button class="btn" data-fa="ap">Approved</button><button class="btn sec" data-fa="hd">Hold</button><button class="btn sec" data-fa="qr">Query</button><button class="btn red" data-fa="rj">Rejected</button>` : '') +
    (q.can_reply ? '<button class="btn" data-fa="rp">Reply to query</button>' : '') +
    (q.status === 'pending' && (q.mine || poCan('admin')) ? '<button class="btn sec" data-fa="wd">Withdraw</button>' : '');
  box.innerHTML = `<div class="card flow ${esc(q.status)}"><h3 style="margin-top:0">Approval</h3><p>${head}</p>${flag}${acts}${btns ? `<div class="pa" style="margin-top:8px">${btns}</div>` : ''}</div>`;
  const note = (title, label, save, fn, done) => modal({ title, danger: save === 'Rejected', body: `<label>${label}</label><textarea id="fnote" rows="3"></textarea>`, save, onSave: async () => { await fn(mval('fnote')); }, after: () => { toast(done); reload(); } });
  box.onclick = async e => {
    const b = e.target.closest('button[data-fa]'); if (!b) return;
    try {
      const k = b.dataset.fa;
      if (k === 'ap') { const r = await rpc('po_flow_decide', { p_req: q.id, p_approve: true, p_note: null }); toast(r === 'approved' ? 'Approved' : 'Approved, moved to the next level'); reload(); }
      else if (k === 'wd') { if (!(await confirmBox('Withdraw this request? It goes back to draft.', 'Withdraw', false))) return; await rpc('po_flow_withdraw', { p_entity: entity, p_id: id }); toast('Withdrawn'); reload(); }
      else if (k === 'hd') note('Hold', 'Why is it on hold? (required)', 'Put on hold', n => rpc('po_flow_mark', { p_req: q.id, p_action: 'hold', p_note: n }), 'Put on hold');
      else if (k === 'qr') note('Query', 'Your question for the sender (required)', 'Send query', n => rpc('po_flow_mark', { p_req: q.id, p_action: 'query', p_note: n }), 'Query sent');
      else if (k === 'rp') note('Reply to query', 'Your reply (required)', 'Send reply', n => rpc('po_flow_reply', { p_req: q.id, p_note: n }), 'Reply sent');
      else note('Rejected', 'Reason (required)', 'Rejected', n => rpc('po_flow_decide', { p_req: q.id, p_approve: false, p_note: n }), 'Rejected and sent back');
    } catch (er) { fail(er); }
  };
}
async function evRender(entity, id) {
  const box = $('#evbox'); if (!box) return;
  const { data, error } = await sb.from('po_events').select('*').eq('entity', entity).eq('entity_id', id).order('id', { ascending: false }).limit(40);
  if (error) { box.innerHTML = ''; return; }
  box.innerHTML = `<div class="card"><h3 style="margin-top:0">History</h3>${(data || []).map(l => `<div class="hist"><b>${esc(l.action)}</b> ${esc(l.detail || '')}<br><small class="mute">${esc(l.user_name)} - ${esc(fmtWhen(l.at))}</small></div>`).join('') || '<p class="mute">Nothing yet.</p>'}</div>`;
}
const sideBoxes = '<div id="flowbox"></div><div id="filesbox"></div><div id="evbox"></div>';

/* ---------- a standard list: search, status chips, table ---------- */
const WL = {};
async function wfList(o) {
  await poLoad();
  const { data, error } = await sb.from(o.table).select(o.select || '*').order(o.order || 'created_at', { ascending: false }).limit(1000);
  if (error) throw error;
  const st = WL[o.key] || (WL[o.key] = { s: 'open', q: '' });
  const wm = WF_MODKEY[o.key];
  const rows = (data || []).filter(r => !(wm && perm(wm, 'v') === 1 && r.created_by !== undefined && r.created_by !== S.userId)).map(o.map || (x => x));
  const isOpen = r => o.open.includes(r.status);
  const cnt = s => s === 'open' ? rows.filter(isOpen).length : s === 'all' ? rows.length : rows.filter(r => r.status === s).length;
  const draw = () => {
    const q = st.q.toLowerCase();
    const list = rows.filter(r => (st.s === 'all' || (st.s === 'open' ? isOpen(r) : r.status === st.s)) && (!o.pass || o.pass(r, st)) && (!q || o.cols.some(c => String(c[1](r)).toLowerCase().includes(q))));
    const defStats = l => { const keys = o.statuses.filter(s => !['cancelled', 'void'].includes(s)).slice(0, 4), n = s => l.filter(r => r.status === s).length, val = o.val ? l.reduce((t, r) => t + numv(o.val(r)), 0) : null;
      return `<div class="stats"><div class="stat"><b>${l.length}</b><span>${esc(o.unit || 'Shown')}</span></div>${val == null ? '' : `<div class="stat"><b>${poShort(val)}</b><span>${esc(o.valLabel || 'Value')}</span></div>`}${keys.map(s => `<div class="stat"><b>${n(s)}</b><span>${esc(WFSTAT[s] || s)}</span></div>`).join('')}</div>`; };
    $('#wlb').innerHTML = (o.stats ? o.stats(list) : defStats(list)) + (list.length ? `<div class="tw"><table><thead><tr>${o.sel ? '<th></th>' : ''}${o.cols.map(c => `<th class="${c[2] || ''}">${c[0]}</th>`).join('')}</tr></thead><tbody>${list.map(r => `<tr class="clk" data-id="${r.id}">${o.sel ? `<td>${o.sel(r) ? `<input type="checkbox" data-sel="${r.id}" ${(WL.picked || {})[r.id] ? 'checked' : ''}>` : ''}</td>` : ''}${o.cols.map(c => `<td class="${c[2] || ''}">${c[3] ? c[1](r) : esc(c[1](r))}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : `<p class="mute">${esc(o.empty || 'Nothing here.')}</p>`);
    document.querySelectorAll('#wlc .chip').forEach(c => c.classList.toggle('on', c.dataset.s === st.s));
  };
  const chips = [['all', 'All'], ['open', 'Open'], ...o.statuses.filter(s => s !== 'open' && s !== 'all').map(s => [s, WFSTAT[s] || s])];
  view.innerHTML = `${pageHead(o.title, (o.head || '') + (o.newBtn && !(wm && perm(wm, 'c') === 0) ? `<button class="btn" id="wlnew">${esc(o.newBtn)}</button>` : ''))}${o.hint ? `<p class="mute">${esc(o.hint)}</p>` : ''}
    <div class="filters"><input id="wlq" placeholder="Search" value="${esc(st.q)}">${o.bar ? o.bar(st, rows) : ''}</div>
    <div class="chips" id="wlc">${chips.map(c => `<button class="chip" data-s="${c[0]}">${esc(c[1])} <small>${cnt(c[0])}</small></button>`).join('')}</div><div id="wlb"></div>`;
  $('#wlq').oninput = e => { st.q = e.target.value; draw(); };
  view.querySelectorAll('[data-xf]').forEach(el => { el.onchange = () => { st[el.dataset.xf] = el.value; draw(); }; });
  $('#wlc').onclick = e => { const c = e.target.closest('.chip'); if (c) { st.s = c.dataset.s; draw(); } };
  $('#wlb').onclick = e => { if (e.target.closest('a[data-dl]')) return;   // a download link opens the print page itself, not the row
    const cb = e.target.closest('[data-sel]'); if (cb) { (WL.picked || (WL.picked = {}))[cb.dataset.sel] = cb.checked; return; } const tr = e.target.closest('tr.clk'); if (tr) go(o.route + tr.dataset.id); };
  if (o.onInit) o.onInit(rows);
  if (o.newBtn) $('#wlnew').onclick = o.onNew;
  draw();
}

/* ---------- pickers ---------- */
function itemPick(onPick) {
  const cats = [...new Set(PO.items.filter(i => i.active).map(i => i.category).filter(Boolean))].sort();
  modal({ title: 'Item master', wide: true, body: `<div class="filters"><input id="ipq" placeholder="Search name or code"><select id="ipc"><option value="">All categories</option>${cats.map(c => `<option>${esc(c)}</option>`).join('')}</select></div>
    <div class="tw" style="max-height:48vh;overflow:auto"><table><thead><tr><th>Code</th><th>Item</th><th>Category</th><th>Unit</th><th class="num">GST</th></tr></thead><tbody id="ipb"></tbody></table></div><p class="mute" id="ipn"></p>`,
    init: () => {
      const draw = () => {
        const q = mval('ipq').toLowerCase(), c = $('#ipc').value;
        const list = PO.items.filter(i => i.active && (!c || i.category === c) && (!q || i.name.toLowerCase().includes(q) || String(i.code).toLowerCase().includes(q)));
        $('#ipb').innerHTML = list.slice(0, 80).map(i => `<tr class="clk" data-id="${i.id}"><td>${esc(i.code)}</td><td><b>${esc(i.name)}</b><br><small class="mute">${esc(i.description)}</small></td><td>${esc(i.category)}</td><td>${esc(i.unit)}</td><td class="num">${esc(i.gst)}%</td></tr>`).join('');
        $('#ipn').textContent = `${list.length} items${list.length > 80 ? ' (first 80 shown, type to narrow)' : ''}. Click an item to add it; add several, then close.`;
      };
      $('#ipq').oninput = draw; $('#ipc').onchange = draw; draw();
      $('#ipb').onclick = e => { const tr = e.target.closest('tr.clk'); const i = tr && PO.items.find(x => x.id === tr.dataset.id); if (i) { onPick(i); toast('Added ' + i.name); } };
    } });
}
/* pick an issued PO / WO (latest version) */
function docPick(title, onPick) {
  modal({ title, wide: true, body: `<div class="filters"><input id="dpq" placeholder="Search number, vendor, project"></div><div class="tw" style="max-height:48vh;overflow:auto"><table><thead><tr><th>Number</th><th>Project</th><th>Vendor</th><th class="num">Value</th></tr></thead><tbody id="dpb"></tbody></table></div><p class="mute">Only issued documents (latest version) are listed.</p>`,
    init: () => {
      const draw = async () => {
        const t = mval('dpq').replace(/[%,()]/g, ' ');
        let q = sb.from('po_doc_list').select('id,doc_no,doc_type,project_name,vendor_name,grand_total').eq('status', 'issued').eq('is_latest', true).order('doc_date', { ascending: false }).limit(40);
        if (t) q = q.or(`doc_no.ilike.%${t}%,vendor_name.ilike.%${t}%,project_name.ilike.%${t}%`);
        const { data, error } = await q; if (error) return fail(error);
        $('#dpb').innerHTML = (data || []).map(r => `<tr class="clk" data-id="${r.id}"><td><b>${esc(r.doc_no)}</b> ${esc(r.doc_type)}</td><td>${esc(r.project_name)}</td><td>${esc(r.vendor_name)}</td><td class="num">${poMoney0(r.grand_total)}</td></tr>`).join('') || '<tr><td colspan="4" class="mute">None found.</td></tr>';
      };
      let t0; $('#dpq').oninput = () => { clearTimeout(t0); t0 = setTimeout(draw, 250); }; draw();
      $('#dpb').onclick = async e => { const tr = e.target.closest('tr.clk'); if (!tr) return; closeModal(true); try { await onPick(tr.dataset.id); } catch (er) { fail(er); } };
    } });
}
const projOptions = sel => PO.projects.filter(p => p.active).map(p => `<option value="${p.id}" ${sel && p.id === sel ? 'selected' : ''}>${esc(p.name)} (${esc(p.code)})</option>`).join('');
const on3 = (id, fn) => { const b = $('#' + id); if (b) b.onclick = async () => { try { await fn(); } catch (e) { fail(e); } }; };

/* ---------- My approvals ---------- */
const AI = { mode: 'todo' };
async function poInbox() {
  await poLoad();
  const rows = await rpc('po_inbox', { p_mode: AI.mode });
  const tabs = [['todo', 'Waiting for me'], ['mine', 'Sent by me'], ...(poCan('procurement', 'admin') ? [['all', 'Everything']] : [])];
  view.innerHTML = `${pageHead('My approvals')}<div class="chips" id="aic">${tabs.map(t => `<button class="chip ${AI.mode === t[0] ? 'on' : ''}" data-m="${t[0]}">${t[1]}</button>`).join('')}</div>
    ${rows.length ? `<div class="tw"><table><thead><tr><th>Step</th><th>What</th><th>Project</th><th class="num">Amount</th><th>Sent by</th><th>Sent</th><th>Status</th></tr></thead><tbody>${rows.map(r => `<tr class="clk" data-e="${esc(r.entity)}" data-i="${esc(r.entity_id)}">
      <td>${esc(STEP_LABEL[r.step] || r.step)}</td><td>${esc(poClean(r.title))}</td><td>${esc(r.project)}</td><td class="num">${poMoney0(r.amount)}</td><td>${esc(r.submitted_by)}</td><td class="nw">${esc(fmtWhen(r.created_at))}</td>
      <td>${r.status === 'pending' && r.flag ? `<span class="badge po-${r.flag === 'hold' ? 'draft' : 'submitted'}">${r.flag === 'hold' ? 'On hold' : 'Query'}</span> ` : ''}${r.status === 'pending' ? (r.can_decide ? '<span class="badge po-approved">Your turn</span>' : `<span class="mute">with ${esc(r.waiting_for)}</span>`) : wfBadge(r.status === 'cancelled' ? 'cancelled' : r.status)}${r.status === 'rejected' && r.reason ? `<br><small class="err">${esc(r.reason)}</small>` : ''}</td></tr>`).join('')}</tbody></table></div>`
      : `<p class="mute">${AI.mode === 'todo' ? 'Nothing is waiting for you.' : 'Nothing here.'}</p>`}`;
  $('#aic').onclick = e => { const b = e.target.closest('.chip'); if (b) { AI.mode = b.dataset.m; poInbox().catch(fail); } };
  view.querySelectorAll('tr.clk').forEach(tr => { tr.onclick = () => go(ENT_ROUTE[tr.dataset.e] + tr.dataset.i); });
}

/* ---------- Indent ---------- */
const IN = { d: null, items: [] };
const indEdit = d => d.status === 'draft' && (poCan('procurement', 'admin') || d.requested_by === S.userId);
const indOpts = (arr, cur, all) => `<option value="">${all}</option>` + arr.map(v => `<option value="${esc(v[0])}" ${cur === v[0] ? 'selected' : ''}>${esc(v[1])}</option>`).join('');
async function poIndents() {
  /* Final orders per indent, so the list itself offers the download: the latest ISSUED version of each PO / WO raised from an indent. */
  const orders = {};   // indent id -> array of orders
  const { data: od } = await sb.from('po_documents').select('id,indent_id,base_no,amend_no,doc_type').eq('status', 'issued').not('indent_id', 'is', null).limit(5000);
  const newest = {}; (od || []).forEach(x => { if (!newest[x.base_no] || x.amend_no > newest[x.base_no].amend_no) newest[x.base_no] = x; });   // keep only the highest amendment of each order number
  Object.values(newest).forEach(x => { (orders[x.indent_id] || (orders[x.indent_id] = [])).push(x); });
  const ICON = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12m0 0l-4-4m4 4l4-4M5 21h14"/></svg>';
  const dl = r => (orders[r.id] || []).map(x => { const nm = x.doc_type + ' ' + x.base_no + (x.amend_no > 0 ? ' A' + x.amend_no : ''); return `<a href="#/po/print/${x.id}" data-pdf="${x.id}" data-dl="1" class="dlic" title="Download ${esc(nm)}" aria-label="Download ${esc(nm)}">${ICON}</a>`; }).join('');
  return wfList({ key: 'indent', title: 'Indent', hint: 'A request for something to be bought or done: WRF (work at site) or MIS (finished goods). It is approved first, then sourced (quotes) or ordered directly.', table: 'po_indents', select: '*, po_indent_items(qty,est_rate)',
    open: ['draft', 'submitted', 'approved', 'sourcing'], statuses: ['draft', 'submitted', 'approved', 'sourcing', 'ordered', 'cancelled'], route: '#/po/indent/', newBtn: '+ New indent', empty: 'No indents yet.',
    map: r => ({ ...r, _val: (r.po_indent_items || []).reduce((s, i) => s + numv(i.qty) * numv(i.est_rate), 0), _n: (r.po_indent_items || []).length }),
    bar: (st, rows) => `<label class="inl">From <input type="date" data-xf="from" value="${esc(st.from || '')}"></label><label class="inl">To <input type="date" data-xf="to" value="${esc(st.to || '')}"></label>
      <select data-xf="type">${indOpts([['WRF', 'WRF'], ['MIS', 'MIS']], st.type, 'WRF and MIS')}</select>
      <select data-xf="proj">${indOpts(PO.projects.map(p => [p.id, p.name]), st.proj, 'All projects')}</select>
      <select data-xf="by">${indOpts([...new Set(rows.map(r => r.requested_by_name).filter(Boolean))].sort().map(m => [m, m]), st.by, 'All indenters')}</select>`,
    pass: (r, st) => (!st.from || String(r.created_at).slice(0, 10) >= st.from) && (!st.to || String(r.created_at).slice(0, 10) <= st.to) && (!st.type || r.indent_type === st.type)
      && (!st.proj || r.project_id === st.proj) && (!st.by || r.requested_by_name === st.by),
    stats: list => { const n = s => list.filter(r => r.status === s).length; return `<div class="stats"><div class="stat"><b>${list.length}</b><span>Indents shown</span></div><div class="stat"><b>${poShort(list.reduce((t, r) => t + r._val, 0))}</b><span>Estimated value</span></div><div class="stat"><b>${n('submitted')}</b><span>In approval</span></div><div class="stat"><b>${n('approved') + n('sourcing')}</b><span>To order</span></div><div class="stat"><b>${n('ordered')}</b><span>Ordered</span></div></div>`; },
    cols: [['Number', r => `<b>${esc(r.indent_no)}</b>`, 'nw', 1], ['Type', r => r.indent_type || 'WRF'], ['Project', r => poProjName(r.project_id)], ['What for', r => r.title || '-', 'cut'], ['Required by', r => r.needed_by ? poDate(r.needed_by) : '-', 'nw'], ['Requested by', r => r.requested_by_name || ''],
      ['CAPEX / OPEX', r => r.expense_type || '-'], ['Lines', r => r._n, 'num'], ['Est. value', r => poMoney0(r._val), 'num'], ['Status', r => wfBadge(r.status) + dl(r), '', 1]],
    onNew: () => modal({ title: 'New indent', body: `<label>Type</label><select id="nit"><option value="WRF">WRF - work at site</option><option value="MIS">MIS - finished goods</option></select><label>Project</label><select id="nip"><option value="">Choose project</option>${projOptions(PO.defProj)}</select><p class="mute">The number comes from the type and the project code, for example WRF-ABC-001.</p>`, save: 'Create draft',
      onSave: async () => { if (!mval('nip')) throw new Error('Choose a project.'); go('#/po/indent/' + await rpc('indent_create', { p_project: mval('nip'), p_type: mval('nit') })); } }) });
}
function indRows(edit) {
  if (!IN.items.length) return `<tr><td colspan="9" class="mute">No items yet.${edit ? ' Use "+ From item master" or "+ Free line".' : ''}</td></tr>`;
  return IN.items.map((it, i) => edit
    ? `<tr data-i="${i}"><td>${i + 1}</td><td><input data-f="item_name" value="${esc(it.item_name)}" placeholder="Item">${it.item_code ? `<small class="mute">${esc(it.item_code)}</small>` : ''}</td><td><input data-f="description" value="${esc(it.description)}"></td><td><input data-f="unit" value="${esc(it.unit)}" style="width:64px"></td><td class="num"><input class="num" data-f="qty" type="number" min="0" step="any" value="${esc(it.qty)}" style="width:80px"></td><td class="num"><input class="num" data-f="est_rate" type="number" min="0" step="any" value="${esc(it.est_rate)}" style="width:100px"></td><td class="num"><input class="num" data-f="gst" type="number" min="0" step="any" value="${esc(it.gst)}" style="width:64px"></td><td class="num amt">${poMoney(numv(it.qty) * numv(it.est_rate))}</td><td><button class="btn sec sm" data-del="${i}">&times;</button></td></tr>`
    : `<tr><td>${i + 1}</td><td><b>${esc(it.item_name)}</b></td><td>${esc(it.description)}</td><td>${esc(it.unit)}</td><td class="num">${esc(numv(it.qty))}</td><td class="num">${poMoney(it.est_rate)}</td><td class="num">${esc(numv(it.gst))}%</td><td class="num">${poMoney(numv(it.qty) * numv(it.est_rate))}</td><td></td></tr>`).join('');
}
const indTotal = () => IN.items.reduce((s, i) => s + numv(i.qty) * numv(i.est_rate), 0);
const indHead = d => ({ title: mval('intitle'), needed_by: mval('inneed'), notes: mval('innotes'), billing_company_id: mval('incomp'), cost_center: poProjName(d.project_id), expense_type: mval('inexp'), budget: mval('inbud') });
const indPayload = () => IN.items.map(i => ({ item_code: i.item_code || '', item_name: i.item_name, description: i.description || '', hsn: i.hsn || '', unit: i.unit || '', qty: numv(i.qty), est_rate: numv(i.est_rate), gst: numv(i.gst), note: i.note || '' }));
async function poIndent(id) {
  await poLoad();
  const [a, b] = await Promise.all([sb.from('po_indents').select('*').eq('id', id).maybeSingle(), sb.from('po_indent_items').select('*').eq('indent_id', id).order('line_no')]);
  if (a.error) throw a.error; if (b.error) throw b.error;
  const d = a.data; if (!d) { view.innerHTML = '<div class="card">Indent not found.</div>'; return; }
  IN.d = d; IN.items = (b.data || []).map(x => ({ ...x }));
  const edit = indEdit(d), proc = poCan('procurement', 'admin'), reload = () => poIndent(id).catch(fail);
  const acts = [];
  if (edit) acts.push('<button class="btn sec" id="insave">Save</button><button class="btn" id="insub">Submit for approval</button>');
  if ((d.status === 'draft' || d.status === 'approved') && (proc || d.requested_by === S.userId)) acts.push('<button class="btn sec" id="incan">Cancel indent</button>');
  if (['cancelled', 'approved', 'sourcing', 'ordered'].includes(d.status) && (proc || d.requested_by === S.userId)) acts.push('<button class="btn sec" id="inre">Re-initiate</button>');
  acts.unshift('<button class="btn" id="inprint">Print form</button>');   // Print stays the first button
  if (poCan('admin') && d.status !== 'draft') acts.push('<button class="btn sec" id="infix">Correct project / CAPEX-OPEX</button>');
  if (proc && ['approved', 'sourcing'].includes(d.status)) acts.push('<button class="btn" id="inrfq">Get quotes (RFQ2)</button>');
  const steps = [['draft', 'Draft'], ['submitted', 'Approval'], ['approved', 'Approved'], ['sourcing', 'Sourcing'], ['ordered', 'Ordered']];
  // what happened to this indent: its RFQs and the orders raised from it (the requester can open and download the PO here)
  const [rq, od] = await Promise.all([sb.from('po_rfqs').select('id,rfq_no,status').eq('indent_id', id).order('created_at'), sb.from('po_documents').select('id,base_no,amend_no,doc_type,vendor_id,status,grand_total').eq('indent_id', id).order('base_no').order('amend_no')]);
  const latest = {}; (od.data || []).forEach(x => { latest[x.base_no] = x; });          // later amendments overwrite earlier ones
  const ords = Object.values(latest);
  const trail = (rq.data || []).length || ords.length ? `<div class="card"><h3 style="margin-top:0">Where this indent stands</h3>
    ${(rq.data || []).map(r => `<div class="trow"><span>Quotes ${esc(r.rfq_no)}</span><span>${wfBadge(r.status)} <a href="#/po/rfq/${r.id}">Open</a></span></div>`).join('')}
    ${ords.map(x => `<div class="trow"><span><b>${esc(x.doc_type)} ${esc(x.base_no)}</b>${x.amend_no > 0 ? ' A' + x.amend_no : ''}<br><span class="mute">${esc((poVend(x.vendor_id) || {}).name || '')} - ${poMoney0(x.grand_total)}</span></span><span>${poBadge(x.status)} ${perm('procure', 'v') > 0 ? `<a href="#/po/doc/${x.id}">Open</a> ` : ''}${perm('procure', 'v') > 0 || x.status === 'issued' ? `<a href="#/po/print/${x.id}" data-pdf="${x.id}">Download</a>` : ''}</span></div>`).join('')}
    ${!ords.length ? '<p class="mute">No order has been raised yet.</p>' : ''}</div>` : '';
  view.innerHTML = `<p class="crumbs"><a id="icr">Indents</a> / ${esc(d.indent_no)}</p>${pageHead(`${esc(d.indent_no)} ${wfBadge(d.status)}`, acts.join(''))}
    ${d.status === 'cancelled' ? '<p class="err">Cancelled.</p>' : wfStepper(steps, d.status)}
    <div class="pdgrid"><div>
      <div class="card"><h3 style="margin-top:0">Request</h3><div class="kv2">
        <div><label>Project</label><div class="ro">${esc(poProjName(d.project_id))}</div></div>
        <div><label>Requested by</label><div class="ro">${esc(d.requested_by_name)}</div></div>
        <div class="wide2"><label>What is it for (required)</label>${edit ? `<input id="intitle" value="${esc(d.title)}">` : `<div class="ro">${esc(d.title) || '-'}</div>`}</div>
        <div><label>Required date</label>${edit ? `<input id="inneed" type="date" value="${esc(d.needed_by)}">` : `<div class="ro">${esc(d.needed_by ? poDate(d.needed_by) : '-')}</div>`}</div>
        <div><label>Type</label><div class="ro">${esc(d.indent_type === 'MIS' ? 'MIS - finished goods' : 'WRF - work at site')}</div></div>
        <div><label>Billing company</label>${edit ? `<select id="incomp"><option value="">Choose</option>${(PO.companies || []).filter(c => c.active || c.id === d.billing_company_id).map(c => `<option value="${c.id}" ${c.id === d.billing_company_id ? 'selected' : ''}>${esc(c.name)}${c.state ? ' - ' + esc(c.state) : ''}${c.gstin ? ' (' + esc(c.gstin) + ')' : ''}</option>`).join('')}</select>` : `<div class="ro">${esc(((PO.companies || []).find(c => c.id === d.billing_company_id) || {}).name) || '-'}</div>`}</div>
        <div><label>Cost center</label><div class="ro">${esc(poProjName(d.project_id)) || '-'}</div></div>
        <div><label>CAPEX or OPEX</label>${edit ? `<select id="inexp"><option value="">Choose</option>${['CAPEX', 'OPEX'].map(x => `<option ${d.expense_type === x ? 'selected' : ''}>${x}</option>`).join('')}</select>` : `<div class="ro">${esc(d.expense_type) || '-'}</div>`}</div>
        <div><label>Budget (Rs.)</label>${edit ? `<input id="inbud" type="number" min="0" step="any" value="${esc(d.budget)}">` : `<div class="ro">${d.budget == null ? '-' : poMoney0(d.budget)}</div>`}</div>
        <div class="wide2"><label>Site remarks</label>${edit ? `<textarea id="innotes" rows="2">${esc(d.notes)}</textarea>` : `<div class="ro">${esc(d.notes) || '-'}</div>`}</div></div></div>
      <div class="card"><div class="ph"><h3 style="margin:0">Items</h3>${edit ? '<div class="pa"><button class="btn sec sm" id="inpick">+ From item master</button><button class="btn sec sm" id="infree">+ Free line</button></div>' : ''}</div>
        <div class="tw"><table><thead><tr><th>#</th><th>Item</th><th>Description</th><th>Unit</th><th class="num">Qty</th><th class="num">Est. rate</th><th class="num">GST %</th><th class="num">Est. amount</th><th></th></tr></thead><tbody id="init">${indRows(edit)}</tbody></table></div>
        <p class="mute">Estimated value (before GST): <b id="intot">${poMoney(indTotal())}</b>${d.budget != null ? ` against a budget of ${poMoney0(d.budget)}` : ''}. Rates here are estimates; the real rates come from quotes or the order.</p><p class="err" id="inover"></p></div>
    </div><div>${trail}${sideBoxes}</div></div>`;
  $('#icr').onclick = () => go('#/po/indents');
  /* Budget fills itself: the budget still left (yearly budget less committed) for this project and the chosen CAPEX / OPEX, this financial year.
     It refills when the type changes, unless the person has typed their own figure. */
  const autoBud = async () => {
    const t = mval('inexp'), box = $('#inbud'); if (!edit || !t || !box || box.dataset.manual === '1') return;
    const s = await rpc('po_budget_summary', { p_fy: poFyNow(), p_project: d.project_id });
    const r = (s.rows || []).find(x => x.project_id === d.project_id && x.et === t);
    const left = r ? Math.round((pbN(r.budget_year) - pbN(r.committed_year)) * 100) / 100 : 0;
    if (!$('#inbud') || $('#inbud').dataset.manual === '1') return;
    box.value = left > 0 ? left : ''; box.title = left > 0 ? 'Filled in: budget left for this project this year. You can change it.' : 'No budget is set for this project and type.'; over();
  };
  const over = () => { const b = $('#inover'), bud = edit ? mval('inbud') : d.budget; if (b) b.textContent = bud !== '' && bud != null && indTotal() > numv(bud) ? 'The estimated value is above the budget.' : ''; };
  over();
  if (edit) {
    $('#inbud').oninput = () => { $('#inbud').dataset.manual = '1'; over(); };   // typing your own figure stops the auto-fill
    $('#inexp').onchange = () => autoBud().catch(() => { });
    if (!mval('inbud')) autoBud().catch(() => { });
    const fresh = () => { $('#init').innerHTML = indRows(true); $('#intot').textContent = poMoney(indTotal()); over(); };
    view.oninput = e => { const tr = e.target.closest('#init tr[data-i]'); if (tr && e.target.dataset.f) { IN.items[Number(tr.dataset.i)][e.target.dataset.f] = e.target.value; tr.querySelector('.amt').textContent = poMoney(numv(IN.items[Number(tr.dataset.i)].qty) * numv(IN.items[Number(tr.dataset.i)].est_rate)); $('#intot').textContent = poMoney(indTotal()); } if (e.target.id === 'inbud') over(); };
    $('#init').onclick = e => { const b = e.target.closest('[data-del]'); if (b) { IN.items.splice(Number(b.dataset.del), 1); fresh(); } };
    on3('infree', async () => { IN.items.push({ item_name: '', description: '', unit: '', qty: 1, est_rate: 0, gst: 18 }); fresh(); const l = document.querySelectorAll('#init tr[data-i]'); if (l.length) l[l.length - 1].querySelector('input').focus(); });
    on3('inpick', async () => itemPick(i => { IN.items.push({ item_code: i.code, item_name: i.name, description: i.description || '', hsn: i.hsn || '', unit: i.unit || '', qty: 1, est_rate: 0, gst: numv(i.gst) }); fresh(); }));
    const save = async () => rpc('indent_save', { p_id: d.id, p_head: indHead(d), p_items: indPayload() });
    on3('insave', async () => { await save(); toast('Saved'); reload(); });
    on3('insub', async () => { if (!mval('inexp')) throw new Error('Choose CAPEX or OPEX first. It cannot be changed after the indent is submitted.'); await save(); const r = await rpc('indent_submit', { p_id: d.id }); toast(submitMsg(r)); reload(); });
  }
  on3('inprint', async () => go('#/po/indentprint/' + d.id));
  on3('infix', async () => poAdminFix('indent', d.id, d.project_id, d.expense_type, d.indent_no, reload));
  on3('inre', async () => { if (!(await confirmBox('Make a new draft indent with the same details and items? The old one stays as it is.', 'Re-initiate', false))) return; go('#/po/indent/' + await rpc('indent_reinitiate', { p_id: d.id })); });
  on3('incan', async () => { if (!(await confirmBox('Cancel this indent?', 'Cancel indent'))) return; await rpc('indent_cancel', { p_id: d.id }); reload(); });
  on3('inrfq', async () => { const r = await rpc('rfq_create', { p_project: null, p_indent: d.id }); go('#/po/rfq/' + r); });
  flowRender('indent', d.id, reload).catch(() => { }); evRender('indent', d.id);
  poFilesBox('indent', d.id, d.status !== 'cancelled', { title: 'Attachments', empty: 'No files yet. Attach a quotation, drawings or photos for the approver and for procurement.' }).catch(() => { });
}

async function poIndentPrint(id) {
  await poLoad();
  const [a, b] = await Promise.all([sb.from('po_indents').select('*').eq('id', id).maybeSingle(), sb.from('po_indent_items').select('*').eq('indent_id', id).order('line_no')]);
  if (a.error) throw a.error; if (b.error) throw b.error;
  const d = a.data; if (!d) { view.innerHTML = '<div class="card">Indent not found.</div>'; return; }
  const pr = poProj(d.project_id) || {}, co = (PO.companies || []).find(c => c.id === d.billing_company_id) || {}, items = b.data || [];
  const { data: ev } = await sb.from('po_request_actions').select('user_name,action,at,request_id').in('request_id', (await sb.from('po_requests').select('id').eq('entity', 'indent').eq('entity_id', id)).data.map(x => x.id)).in('action', ['approved', 'ultimate']).order('at');
  const tot = items.reduce((s, i) => s + numv(i.qty) * numv(i.est_rate), 0);
  view.innerHTML = `<div class="ph noprint"><h2>${esc(d.indent_no)} ${wfBadge(d.status)}</h2><div class="pa"><button class="btn sec" id="pback">&larr; Back</button><button class="btn" id="pprint">Print / Save as PDF</button></div></div>
    <div class="podoc"><div class="ctr"><div class="big"><b>${esc(co.name || pr.company_name || 'Curated Living Solutions')}</b></div><div class="tag">${d.indent_type === 'MIS' ? 'MATERIAL INDENT SLIP (MIS)' : 'WORK REQUISITION FORM (WRF)'}</div></div>
      <table class="two"><tr><td><b>Indent No</b> : ${esc(d.indent_no)}<br><b>Project</b> : ${esc(pr.name)}<br><b>Raised by</b> : ${esc(d.requested_by_name)}</td>
        <td><b>Billing company</b> : ${esc(co.name)}<br><b>Cost center</b> : ${esc(pr.name)}<br><b>CAPEX / OPEX</b> : ${esc(d.expense_type)}<br><b>Required date</b> : ${esc(d.needed_by ? poDate(d.needed_by) : '')}</td></tr></table>
      <p><b>For</b> : ${esc(d.title)}<br><b>Budget</b> : ${d.budget == null ? '' : 'Rs. ' + poMoney0(d.budget)}<br><b>Site remarks</b> : ${esc(d.notes)}</p>
      <table><thead><tr><th>#</th><th>Item</th><th>Description</th><th>Unit</th><th class="r">Qty</th><th class="r">Est. rate</th><th class="r">Est. amount</th></tr></thead><tbody>${items.map((i, n) => `<tr><td>${n + 1}</td><td>${esc(i.item_name)}</td><td>${esc(i.description)}</td><td>${esc(i.unit)}</td><td class="r">${esc(numv(i.qty))}</td><td class="r">${poMoney(i.est_rate)}</td><td class="r">${poMoney(numv(i.qty) * numv(i.est_rate))}</td></tr>`).join('')}
        <tr><td colspan="4" class="r"><b>Estimated total (before GST)</b></td><td class="r"><b>${poMoney(tot)}</b></td></tr></tbody></table>
      <table class="sig"><tr><td>Raised by<br><br>${esc(d.requested_by_name)}</td><td>Approved by<br><br>${esc(d.approved_by_name || (ev || []).map(x => x.user_name).filter((v, i, a) => a.indexOf(v) === i).join(', '))}</td><td>Procurement</td></tr></table>
      <p class="mute">Printed ${esc(fmtWhen(new Date().toISOString()))}. Status: ${esc(WFSTAT[d.status] || d.status)}.</p></div>`;
  $('#pback').onclick = () => go('#/po/indent/' + id);
  $('#pprint').onclick = () => { const t = document.title; document.title = d.indent_no; window.onafterprint = () => { document.title = t; window.onafterprint = null; }; window.print(); };
}

/* comparison chart as a printable page (LT Panels format) */
async function poRfqPrint(id) {
  await poLoad();
  const [a, b, c, e, r] = await Promise.all([sb.from('po_rfqs').select('*').eq('id', id).maybeSingle(), sb.from('po_rfq_items').select('*').eq('rfq_id', id).order('line_no'),
    sb.from('po_rfq_vendors').select('*').eq('rfq_id', id), sb.from('po_quotes').select('*').eq('rfq_id', id), sb.from('po_requests').select('id').eq('entity', 'rfq').eq('entity_id', id)]);
  [a, b, c, e, r].forEach(x => { if (x.error) throw x.error; });
  const awq = await sb.from('po_rfq_awards').select('*').eq('rfq_id', id), aws = awq.error ? [] : (awq.data || []);
  const d = a.data; if (!d) { view.innerHTML = '<div class="card">RFQ not found.</div>'; return; }
  const items = b.data || [], vs = c.data || [], qs = e.data || [], eff = x => x.negotiated_rate != null ? numv(x.negotiated_rate) : numv(x.rate);
  const q = (v, i) => qs.find(x => x.vendor_id === v && x.rfq_item_id === i);
  const qn = (it, x) => x && x.qty != null ? numv(x.qty) : numv(it.qty), won = (v, i) => aws.some(w => w.vendor_id === v && w.rfq_item_id === i);
  const tot = v => items.reduce((s, it) => { const x = q(v, it.id); return s + (x ? qn(it, x) * eff(x) : 0); }, 0);
  const totG = v => items.reduce((s, it) => { const x = q(v, it.id); return s + (x ? qn(it, x) * eff(x) * (1 + numv(it.gst) / 100) : 0); }, 0);
  const wt = v => items.reduce((s, it) => { const x = q(v, it.id); return s + (x && won(v, it.id) ? qn(it, x) * eff(x) : 0); }, 0), wv = [...new Set(aws.map(w => w.vendor_id))];
  const { data: acts } = (r.data || []).length ? await sb.from('po_request_actions').select('level,user_name,action,at').in('request_id', r.data.map(x => x.id)).in('action', ['approved', 'ultimate']).order('at') : { data: [] };
  const nm = vid => { const v = poVend(vid); return v ? v.name : '?'; }, pr = poProj(d.project_id) || {};
  const sig = [['Prepared by', d.created_by_name], ['Approved by (VP / AVP)', (acts || []).filter(x => x.level === 1 || x.action === 'ultimate').map(x => x.user_name)[0] || ''], ['Approved by (Business Lead)', (acts || []).filter(x => x.level === 2).map(x => x.user_name)[0] || '']];
  view.innerHTML = `<div class="ph noprint"><h2>${esc(d.rfq_no)} ${wfBadge(d.status)}</h2><div class="pa"><button class="btn sec" id="pback">&larr; Back</button><button class="btn" id="pprint">Print / Save as PDF</button></div></div>
    <div class="podoc"><div class="ctr"><div class="big"><b>${esc(pr.company_name || 'Curated Living Solutions')}</b></div><div class="tag">COMPARATIVE STATEMENT OF QUOTATIONS</div></div>
      <p><b>RFQ</b> : ${esc(d.rfq_no)} &nbsp; <b>Project</b> : ${esc(pr.name)} &nbsp; <b>For</b> : ${esc(d.title)}</p>
      <table class="cmp"><thead><tr><th>#</th><th>Item and details</th><th>HSN</th><th>Unit</th><th class="r">Qty</th><th class="r">GST %</th>${vs.map(v => `<th class="r">${esc(nm(v.vendor_id))}${aws.some(w => w.vendor_id === v.vendor_id) || (!aws.length && d.awarded_vendor === v.vendor_id) ? '<br>(awarded)' : ''}</th>`).join('')}</tr></thead><tbody>
      ${items.map((it, n) => `<tr><td>${n + 1}</td><td><b>${esc(it.item_name)}</b>${it.description ? `<br>${esc(it.description)}` : ''}${it.item_code ? `<br><small>Code ${esc(it.item_code)}</small>` : ''}</td><td>${esc(it.hsn)}</td><td>${esc(it.unit)}</td><td class="r">${esc(numv(it.qty))}</td><td class="r">${esc(numv(it.gst))}</td>${vs.map(v => { const x = q(v.vendor_id, it.id); return `<td class="r">${x ? poMoney(x.rate) + (x.negotiated_rate != null ? `<br>negotiated ${poMoney(x.negotiated_rate)}` : '') + (x.qty != null && numv(x.qty) !== numv(it.qty) ? `<br>qty offered ${esc(numv(x.qty))}` : '') + (won(v.vendor_id, it.id) ? '<br><b>awarded</b>' : '') : '-'}</td>`; }).join('')}</tr>`).join('')}
      <tr><td colspan="6" class="r"><b>Total (before GST)</b></td>${vs.map(v => `<td class="r"><b>${poMoney(tot(v.vendor_id))}</b></td>`).join('')}</tr>
      <tr><td colspan="6" class="r">Total including GST</td>${vs.map(v => `<td class="r">${poMoney(totG(v.vendor_id))}</td>`).join('')}</tr>
      <tr><td colspan="6" class="r">Quote date</td>${vs.map(v => `<td class="r">${v.quote_date ? poDate(v.quote_date) : ''}</td>`).join('')}</tr>
      <tr><td colspan="6" class="r">Contact</td>${vs.map(v => `<td class="r">${esc(v.contact)}</td>`).join('')}</tr>
      <tr><td colspan="6" class="r">Quote reference</td>${vs.map(v => `<td class="r">${esc(v.quote_ref)}</td>`).join('')}</tr>
      <tr><td colspan="6" class="r">Payment terms</td>${vs.map(v => `<td class="r">${esc(v.payment_terms)}</td>`).join('')}</tr></tbody></table>
      <p><b>Awarded to</b> : ${wv.length ? wv.map(v => `${esc(nm(v))} (${poMoney(wt(v))} before GST)`).join(', ') : d.awarded_vendor ? esc(nm(d.awarded_vendor)) : 'not yet chosen'}${d.recommend_note ? ` &nbsp; <b>Note</b> : ${esc(d.recommend_note)}` : ''}</p>
      <table class="sig"><tr>${sig.map(s => `<td>${s[0]}<br><br>${esc(s[1])}</td>`).join('')}</tr></table>
      <p class="mute">Printed ${esc(fmtWhen(new Date().toISOString()))}. Status: ${esc(WFSTAT[d.status] || d.status)}.</p></div>`;
  $('#pback').onclick = () => go('#/po/rfq/' + id);
  $('#pprint').onclick = () => { const t = document.title; document.title = d.rfq_no; window.onafterprint = () => { document.title = t; window.onafterprint = null; }; window.print(); };
}

/* ---------- Source: RFQ, quotes, comparison, award ---------- */
const RF = { d: null, items: [], vendors: [], quotes: [], inv: [] };
/* Email a vendor: opens the user's own email app with the RFQ filled in. Nothing is sent by the app. */
const rfEmBtn = v => RF.d && RF.d.status !== 'cancelled' ? ` <a data-em="${v}" style="cursor:pointer;text-decoration:underline;font-size:12px" title="Open an email to this vendor">Email</a>${RF.d.status === 'open' && rfFormOn() && !RF.d.vq_closed ? ` <a data-ln="${v}" style="cursor:pointer;text-decoration:underline;font-size:12px" title="Copy this vendor's private quote link">Copy link</a>` : ''}` : '';
const rfFormOn = () => PO.settings.vendor_form !== 'off';
const rfLinkFor = async vid => { const t = await rpc('rfq_link_create', { p_rfq: RF.d.id, p_vendor: vid }); return location.origin + location.pathname.replace(/[^/]*$/, '') + 'quote.html?t=' + t; };
async function rfEmail(vid) {
  const d = RF.d, v = poVend(vid) || {}, pr = poProj(d.project_id) || {};
  if (!v.email) { toast('No email address for ' + (v.name || 'this vendor') + '. Add it in Masters > Vendors.'); return; }
  // open the Gmail tab straight away (inside the click) so the browser does not block it; fill it in once the link is ready
  let w = null; try { w = window.open('about:blank', '_blank'); } catch (e) { w = null; }
  let link = '';
  try { link = d.status === 'open' && rfFormOn() && !d.vq_closed ? await rfLinkFor(vid) : ''; } catch (e) { if (w) w.close(); throw e; }
  const lines = RF.items.map((it, i) => `${i + 1}. ${it.item_name}${it.description ? ' - ' + it.description : ''} | ${it.unit || '-'} | Qty ${numv(it.qty)}`);
  const body = `Dear ${v.contact || v.name || 'Sir / Madam'},\n\nPlease send your best quotation for the following.\n\nRFQ: ${d.rfq_no}\nProject: ${pr.name || ''}${d.title ? '\nFor: ' + d.title : ''}${d.due_date ? '\nPlease reply by: ' + poDate(d.due_date) : ''}\n\nItems:\n${lines.join('\n')}\n${d.notes ? '\nNotes: ' + d.notes + '\n' : ''}\n${link ? 'Please submit your quotation online using this private link (no login needed):\n' + link + '\n\nOr reply to this email with your rate for each item, GST, delivery time, and payment terms.' : 'Please mention your rate for each item, GST, delivery time, and payment terms.'}\n\nThank you.`;
  const subject = 'Request for quotation ' + d.rfq_no + (pr.name ? ' - ' + pr.name : '');
  const noLink = link ? '' : d.status !== 'open' ? 'this RFQ is no longer open' : !rfFormOn() ? 'the vendor quote form is switched off in PO settings' : d.vq_closed ? 'you closed the vendor form for this RFQ' : 'the link could not be made';
  const url = 'https://mail.google.com/mail/?view=cm&fs=1&tf=1&to=' + encodeURIComponent(v.email) + '&su=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(body);
  if (w) { w.location.href = url; if (noLink) toast('The email has no online quote link because ' + noLink + '.'); return; }
  // the browser blocked the new tab: show a link and a copy button instead
  modal({ title: 'Email to ' + esc(v.name || ''), body: `${noLink ? `<p class="mute">There is no online quote link in this message because ${noLink}.</p>` : ''}<p class="mute">Your browser blocked the Gmail window. Use the button below, or copy the message and paste it into any mail.</p><p><a class="btn" href="${esc(url)}" target="_blank" rel="noopener">Open Gmail</a></p><label>To</label><input readonly value="${esc(v.email)}"><label>Subject</label><input readonly value="${esc(subject)}"><label>Message</label><textarea id="emtxt" rows="10" readonly>${esc(body)}</textarea><p><button class="btn sec" type="button" id="emcopy">Copy message</button></p>` });
  const cb = $('#emcopy'); if (cb) cb.onclick = async () => { try { await navigator.clipboard.writeText(body); toast('Message copied'); } catch (e) { const t = $('#emtxt'); if (t) { t.select(); toast('Press Ctrl+C to copy'); } } };
}
async function poRfqs() {
  return wfList({ key: 'rfq', title: 'RFQ2 (RFQ and quotes)', hint: 'Ask vendors for rates, compare them side by side and award one vendor. Every approved indent goes through RFQ2 before an order is made.', table: 'po_rfqs', select: '*',
    open: ['draft', 'open', 'submitted', 'awarded'], statuses: ['draft', 'open', 'submitted', 'awarded', 'ordered', 'cancelled'], route: '#/po/rfq/', empty: 'No RFQs yet.',
    newBtn: poCan('procurement', 'admin') ? '+ New RFQ' : '',
    cols: [['Number', r => `<b>${esc(r.rfq_no)}</b>`, 'nw', 1], ['Project', r => poProjName(r.project_id)], ['Title', r => r.title || '-', 'cut'], ['Due', r => r.due_date ? poDate(r.due_date) : '-', 'nw'], ['Created by', r => r.created_by_name || ''], ['Status', r => wfBadge(r.status), '', 1]],
    onNew: async () => {
      const { data } = await sb.from('po_indents').select('id,indent_no,title,project_id').in('status', ['approved', 'sourcing']).order('created_at', { ascending: false });
      modal({ title: 'New RFQ', body: `<label>From an approved indent</label><select id="nri"><option value="">None: start blank</option>${(data || []).map(i => `<option value="${i.id}">${esc(i.indent_no)} - ${esc(i.title)}</option>`).join('')}</select>
        <label>Project (when blank)</label><select id="nrp"><option value="">Choose project</option>${projOptions()}</select>`, save: 'Create',
        onSave: async () => { if (!mval('nri') && !mval('nrp')) throw new Error('Choose an indent or a project.'); go('#/po/rfq/' + await rpc('rfq_create', { p_project: mval('nrp') || null, p_indent: mval('nri') || null })); } });
    } });
}
const rfDraftRows = (L = RF.items) => L.length ? L.map((it, i) => `<tr data-i="${i}"><td>${i + 1}</td><td><input data-f="item_name" value="${esc(it.item_name)}"></td><td><input data-f="description" value="${esc(it.description)}"></td><td><input data-f="unit" value="${esc(it.unit)}" style="width:64px"></td><td class="num"><input class="num" data-f="qty" type="number" min="0" step="any" value="${esc(it.qty)}" style="width:80px"></td><td class="num"><input class="num" data-f="gst" type="number" min="0" step="any" value="${esc(it.gst)}" style="width:64px"></td><td><button class="btn sec sm" data-del="${i}">&times;</button></td></tr>`).join('')
  : '<tr><td colspan="7" class="mute">No items yet.</td></tr>';
async function poRfq(id) {
  await poLoad();
  const [a, b, c, e] = await Promise.all([sb.from('po_rfqs').select('*').eq('id', id).maybeSingle(), sb.from('po_rfq_items').select('*').eq('rfq_id', id).order('line_no'),
    sb.from('po_rfq_vendors').select('*').eq('rfq_id', id), sb.from('po_quotes').select('*').eq('rfq_id', id)]);
  [a, b, c, e].forEach(r => { if (r.error) throw r.error; });
  const vqr = await sb.from('po_vendor_quotes').select('*').eq('rfq_id', id).order('version');
  RF.vq = vqr.error ? [] : (vqr.data || []);
  const awr = await sb.from('po_rfq_awards').select('*').eq('rfq_id', id); RF.aw = awr.error ? [] : (awr.data || []);
  const dcr = await sb.from('po_documents').select('id,doc_no,vendor_id,status,doc_type').eq('rfq_id', id); RF.docs = dcr.error ? [] : (dcr.data || []);
  const d = a.data; if (!d) { view.innerHTML = '<div class="card">RFQ not found.</div>'; return; }
  RF.d = d; RF.items = (b.data || []).map(x => ({ ...x })); RF.vendors = (c.data || []).map(x => x.vendor_id); RF.vinfo = Object.fromEntries((c.data || []).map(x => [x.vendor_id, x])); RF.quotes = e.data || [];
  const proc = poCan('procurement', 'admin'), draft = d.status === 'draft' && proc, reload = () => poRfq(id).catch(fail);
  RF.pick = {};
  const edOpen = d.status === 'open' && proc;
  RF.ed = RF.items.map(i => ({ ...i }));
  const acts = [];
  if (draft) acts.push('<button class="btn sec" id="rfsave">Save</button><button class="btn" id="rfopen">Open for quotes</button>');
  if (d.status === 'open' && proc) acts.push('<button class="btn sec" id="rfq-save">Save quotes</button><button class="btn" id="rfaward">Send award for approval</button>');
  if (d.status === 'open' && proc && rfFormOn()) acts.push(`<button class="btn sec" id="rfvqx">${d.vq_closed ? 'Reopen vendor form' : 'Close vendor form'}</button>`);
  if (['draft', 'open'].includes(d.status) && proc) acts.push('<button class="btn sec" id="rfcan">Cancel RFQ</button>');
  if (d.status !== 'draft') acts.unshift('<button class="btn" id="rfprint">Comparison chart (print)</button>');
  const steps = [['draft', 'Draft'], ['open', 'Quotes'], ['submitted', 'Award approval'], ['awarded', 'Awarded'], ['ordered', 'Ordered']];
  const vName = vid => { const v = poVend(vid); return v ? v.name : '?'; };
  const q = (vid, iid) => RF.quotes.find(x => x.vendor_id === vid && x.rfq_item_id === iid);
  const eff = x => x.negotiated_rate != null ? numv(x.negotiated_rate) : numv(x.rate);
  const qtyOf = (it, x) => x && x.qty != null ? numv(x.qty) : numv(it.qty);
  const asked = RF.items.filter(it => !it.added_by_vendor);
  const total = vid => RF.items.reduce((s, it) => { const x = q(vid, it.id); return s + (x ? qtyOf(it, x) * eff(x) : 0); }, 0);
  const complete = vid => asked.every(it => q(vid, it.id));
  const awardOf = iid => (RF.aw.find(w => w.rfq_item_id === iid) || {}).vendor_id || '';
  const lowVendor = it => { let b = null, br = null; RF.vendors.forEach(v => { const x = q(v, it.id); if (x && (br === null || eff(x) < br)) { br = eff(x); b = v; } }); return b; };
  const awardTotal = vid => RF.items.reduce((s, it) => { const x = q(vid, it.id); return s + (x && RF.pick[it.id] === vid ? qtyOf(it, x) * eff(x) : 0); }, 0);
  const picking = d.status === 'open' && proc;
  if (picking) RF.items.forEach(it => { RF.pick[it.id] = awardOf(it.id) || (it.added_by_vendor ? '' : lowVendor(it) || ''); });
  const vqLast = v => RF.vq.filter(x => x.vendor_id === v).slice(-1)[0];
  const vqRow = () => !(RF.vq.length || (d.status === 'open' && rfFormOn())) ? '' : `<tr class="vinfo"><td colspan="2" class="num"><small>Online quote from vendor</small></td>${RF.vendors.map(v => { const x = vqLast(v);
    return `<td>${x ? `<small>Version ${x.version}, ${esc(fmtWhen(x.submitted_at))} ${x.accepted_at ? '(taken in)' : '<b>new</b>'}</small><br><button class="btn sec sm" data-vq="${v}">${x.accepted_at || d.status !== 'open' ? 'View' : 'Review'}</button>` : '<small class="mute">-</small>'}</td>`; }).join('')}</tr>`;
  const awardBox = () => {
    if (!RF.aw.length || picking) return '';
    const vids = [...new Set(RF.aw.map(w => w.vendor_id))];
    return `<div class="card" style="margin:10px 0"><h3 style="margin-top:0">Award by vendor</h3><table><thead><tr><th>Vendor</th><th>Items</th><th class="num">Amount before GST</th><th></th></tr></thead><tbody>${vids.map(v => {
      const its = RF.items.filter(it => awardOf(it.id) === v), amt = its.reduce((t, it) => t + qtyOf(it, q(v, it.id)) * eff(q(v, it.id) || {}), 0), dc = RF.docs.find(z => z.vendor_id === v && z.status !== 'void');
      return `<tr><td><b>${esc(vName(v))}</b></td><td>${its.map(it => esc(it.item_name)).join(', ')}</td><td class="num">${poMoney(amt)}</td><td>${dc ? `<a href="#/po/doc/${dc.id}">${esc(dc.doc_no || dc.doc_type)}</a>` : d.status === 'awarded' && proc ? `<button class="btn sm" data-po="${v}">Create PO / WO</button>` : '<span class="mute">after approval</span>'}</td></tr>`; }).join('')}</tbody></table></div>`;
  };
  const compare = () => {
    if (!RF.vendors.length || !RF.items.length) return '<p class="mute">Add items and invite vendors first.</p>';
    const canEnter = d.status === 'open' && proc;
    const low = it => { const r = RF.vendors.map(v => q(v, it.id)).filter(Boolean).map(eff); return r.length ? Math.min(...r) : null; };
    const totals = RF.vendors.filter(complete).map(total), lowTot = totals.length ? Math.min(...totals) : null;
    const vi = (v, f) => (RF.vinfo[v] || {})[f];
    const infoRow = (label, f, type) => `<tr class="vinfo"><td colspan="2" class="num"><small>${label}</small></td>${RF.vendors.map(v => `<td>${canEnter ? `<input class="vin" data-v="${v}" data-f="${f}" type="${type || 'text'}" value="${esc(vi(v, f))}">` : `<small>${esc(f === 'quote_date' && vi(v, f) ? poDate(vi(v, f)) : vi(v, f)) || '-'}</small>`}</td>`).join('')}</tr>`;
    return `<div class="tw"><table class="cmp"><thead><tr><th>Item</th><th class="num">Qty</th>${RF.vendors.map(v => `<th class="num">${esc(vName(v))}${!picking && RF.aw.some(w => w.vendor_id === v) ? ' <span class="badge po-issued">awarded</span>' : ''}</th>`).join('')}</tr></thead><tbody>
      ${RF.items.map(it => { const lo = low(it); return `<tr><td><b>${esc(it.item_name)}</b>${it.added_by_vendor ? ` <span class="badge">added by ${esc(vName(it.added_by_vendor))}</span>` : ''}${it.changed_at ? ` <span class="badge po-submitted" title="Qty, unit or GST changed after quotes were entered. Check the rates.">changed ${esc(poDate(it.changed_at))}</span>` : ''}${it.description ? `<br><small>${esc(it.description)}</small>` : ''}<br><small class="mute">${[it.item_code, it.hsn ? 'HSN ' + it.hsn : '', 'Unit ' + (it.unit || '-'), 'GST ' + numv(it.gst) + '%'].filter(Boolean).map(esc).join(' | ')}</small></td><td class="num">${esc(numv(it.qty))}</td>${RF.vendors.map(v => { const x = q(v, it.id), diffq = x && x.qty != null && numv(x.qty) !== numv(it.qty), won = !picking && awardOf(it.id) === v;
        return `<td class="num ${x && lo !== null && eff(x) === lo && RF.vendors.length > 1 ? 'low' : ''} ${won ? 'won' : ''}">${diffq ? `<small class="qdiff">offers ${esc(numv(x.qty))}, asked ${esc(numv(it.qty))}</small>` : ''}${canEnter ? `<input class="qin" data-v="${v}" data-i="${it.id}" type="number" min="0" step="any" value="${x ? esc(x.rate) : ''}" placeholder="quoted rate"><input class="nin" data-v="${v}" data-i="${it.id}" type="number" min="0" step="any" value="${x && x.negotiated_rate != null ? esc(x.negotiated_rate) : ''}" placeholder="negotiated" title="Negotiated or recommended rate (leave empty if none)">` : x ? poMoney(x.rate) + (x.negotiated_rate != null ? `<br><small>negotiated <b>${poMoney(x.negotiated_rate)}</b></small>` : '') : '-'}${picking && x ? `<label class="awp"><input type="radio" name="aw_${it.id}" data-aw="${v}" data-i="${it.id}" ${RF.pick[it.id] === v ? 'checked' : ''}> Award</label>` : ''}${won ? '<br><small><b>awarded</b></small>' : ''}</td>`; }).join('')}</tr>`; }).join('')}
      <tr class="tot"><td colspan="2" class="num"><b>Total (before GST), at the negotiated rate where there is one</b></td>${RF.vendors.map(v => `<td class="num ${complete(v) && totals.length > 1 && total(v) === lowTot ? 'low' : ''}"><b>${complete(v) ? poMoney(total(v)) : '<span class="mute">incomplete</span>'}</b>${picking ? `<br><small>To award: <b data-awt="${v}">${poMoney(awardTotal(v))}</b></small>` : ''}</td>`).join('')}</tr>
      ${vqRow()}${infoRow('Quote date', 'quote_date', 'date')}${infoRow('Contact person and phone', 'contact')}${infoRow('Quote reference', 'quote_ref')}${infoRow('Payment terms', 'payment_terms')}
      </tbody></table></div>
      <p class="mute">The lowest effective rate in each row and the lowest complete total are shaded. Enter the quoted rate, and the negotiated rate if it changed.${picking ? ' Under each rate, choose which vendor gets that item. The lowest rate is chosen for you to start with; items a vendor added themselves are not chosen until you choose them. Any number of vendors may quote, and each awarded vendor needs a quote date.' : ''}</p>
      ${awardBox()}${d.recommend_note ? `<p class="mute"><b>Recommendation note:</b> ${esc(d.recommend_note)}</p>` : ''}`;
  };
  view.innerHTML = `<p class="crumbs"><a id="rcr">RFQs</a> / ${esc(d.rfq_no)}</p>${pageHead(`${esc(d.rfq_no)} ${wfBadge(d.status)}`, acts.join(''))}${d.status === 'cancelled' ? '<p class="err">Cancelled.</p>' : wfStepper(steps, d.status)}
    <div class="pdgrid"><div>
      <div class="card"><h3 style="margin-top:0">RFQ</h3><div class="kv2">
        <div><label>Project</label><div class="ro">${esc(poProjName(d.project_id))}</div></div>
        <div><label>Due date</label>${draft || edOpen ? `<input id="${edOpen ? 'edue' : 'rfdue'}" type="date" value="${esc(d.due_date)}">` : `<div class="ro">${esc(d.due_date ? poDate(d.due_date) : '-')}</div>`}</div>
        <div class="wide2"><label>Title (required)</label>${draft ? `<input id="rftitle" value="${esc(d.title)}">` : `<div class="ro">${esc(d.title) || '-'}</div>`}</div>
        <div class="wide2"><label>Notes to vendors</label>${draft || edOpen ? `<textarea id="${edOpen ? 'enotes' : 'rfnotes'}" rows="2">${esc(d.notes)}</textarea>` : `<div class="ro">${esc(d.notes) || '-'}</div>`}</div></div>
        ${d.indent_id ? `<p class="mute">From indent <a href="#/po/indent/${d.indent_id}">open</a></p>` : ''}</div>
      <div class="card"><div class="ph"><h3 style="margin:0">Vendors invited</h3></div>
        <div id="rfven">${RF.vendors.map(v => `<span class="chip on">${esc(vName(v))}${draft ? ` <b data-rv="${v}" style="cursor:pointer">&times;</b>` : ''}${rfEmBtn(v)}</span>`).join('') || '<span class="mute">None yet.</span>'}</div>
        ${draft ? `<div class="filters" style="margin-top:8px"><input id="rfvin" list="rfvl" placeholder="Type a vendor name and press Add"><datalist id="rfvl">${PO.vendors.filter(v => v.active).map(v => `<option value="${esc(v.name)}"></option>`).join('')}</datalist><button class="btn sec sm" id="rfvadd">Add</button></div>` : ''}</div>
      ${draft ? `<div class="card"><div class="ph"><h3 style="margin:0">Items</h3><div class="pa"><button class="btn sec sm" id="rfpick">+ From item master</button><button class="btn sec sm" id="rffree">+ Free line</button></div></div>
        <div class="tw"><table><thead><tr><th>#</th><th>Item</th><th>Description</th><th>Unit</th><th>Qty</th><th>GST %</th><th></th></tr></thead><tbody id="rfit">${rfDraftRows()}</tbody></table></div></div>`
      : `${edOpen ? `<div class="card"><div class="ph"><h3 style="margin:0">Change items while negotiating</h3><div class="pa"><button class="btn sec sm" id="epick">+ From item master</button><button class="btn sec sm" id="efree">+ Free line</button></div></div>
        <p class="mute" style="margin:4px 0 8px">Change the due date, notes, quantities or lines, then save. Quotes already entered stay; a changed line is marked in the comparison so you know to re-check it. A removed line loses its quotes. Vendors see the change on their quote form straight away, and you can email them again.</p>
        <div class="tw"><table><thead><tr><th>#</th><th>Item</th><th>Description</th><th>Unit</th><th>Qty</th><th>GST %</th><th></th></tr></thead><tbody id="eit">${rfDraftRows(RF.ed)}</tbody></table></div>
        <div style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap"><button class="btn" id="esave">Save changes</button><button class="btn sec" id="esavemail">Save and email vendors again</button></div></div>` : ''}<div class="card"><h3 style="margin-top:0">Quotes and comparison</h3>${compare()}</div>`}
    </div><div>${sideBoxes}</div></div>`;
  $('#rcr').onclick = () => go('#/po/rfqs');
  $('#rfven').addEventListener('click', ev => {
    const b = ev.target.closest('[data-em]'); if (b) { rfEmail(b.dataset.em).catch(fail); return; }
    const l = ev.target.closest('[data-ln]');
    if (l) rfLinkFor(l.dataset.ln).then(async u => { try { await navigator.clipboard.writeText(u); toast('Link copied'); } catch (e) { modal({ title: 'Vendor quote link', body: `<p class="mute">Select the link and copy it.</p><input readonly value="${esc(u)}" onfocus="this.select()">` }); } }).catch(fail);
  });
  if (draft) {
    const fresh = () => { $('#rfit').innerHTML = rfDraftRows(); };
    const venBox = () => { $('#rfven').innerHTML = RF.vendors.map(v => `<span class="chip on">${esc(vName(v))} <b data-rv="${v}" style="cursor:pointer">&times;</b>${rfEmBtn(v)}</span>`).join('') || '<span class="mute">None yet.</span>'; };
    view.oninput = e => { const tr = e.target.closest('#rfit tr[data-i]'); if (tr && e.target.dataset.f) RF.items[Number(tr.dataset.i)][e.target.dataset.f] = e.target.value; };
    $('#rfit').onclick = ev => { const b = ev.target.closest('[data-del]'); if (b) { RF.items.splice(Number(b.dataset.del), 1); fresh(); } };
    $('#rfven').onclick = ev => { const b = ev.target.closest('[data-rv]'); if (b) { RF.vendors = RF.vendors.filter(x => x !== b.dataset.rv); venBox(); } };
    on3('rfvadd', async () => { const v = PO.vendors.find(x => x.name === mval('rfvin')); if (!v) throw new Error('Pick a vendor from the vendor master.'); if (!RF.vendors.includes(v.id)) RF.vendors.push(v.id); $('#rfvin').value = ''; venBox(); });
    on3('rffree', async () => { RF.items.push({ item_name: '', description: '', unit: '', qty: 1, gst: 18 }); fresh(); });
    on3('rfpick', async () => itemPick(i => { RF.items.push({ item_code: i.code, item_name: i.name, description: i.description || '', hsn: i.hsn || '', unit: i.unit || '', qty: 1, gst: numv(i.gst) }); fresh(); }));
    const save = async () => rpc('rfq_save', { p_id: d.id, p_head: { title: mval('rftitle'), due_date: mval('rfdue'), notes: mval('rfnotes') }, p_vendors: RF.vendors,
      p_items: RF.items.map(i => ({ item_code: i.item_code || '', item_name: i.item_name, description: i.description || '', hsn: i.hsn || '', unit: i.unit || '', qty: numv(i.qty), gst: numv(i.gst) })) });
    on3('rfsave', async () => { await save(); toast('Saved'); reload(); });
    on3('rfopen', async () => { await save(); await rpc('rfq_open', { p_id: d.id }); toast('Open for quotes. Emailing the vendors...'); reload(); rfAutoMail(d.id); });
  }
  if (edOpen) {
    const fresh = () => { $('#eit').innerHTML = rfDraftRows(RF.ed); };
    $('#eit').addEventListener('input', e => { const tr = e.target.closest('tr[data-i]'); if (tr && e.target.dataset.f) RF.ed[Number(tr.dataset.i)][e.target.dataset.f] = e.target.value; });
    $('#eit').onclick = ev => { const b = ev.target.closest('[data-del]'); if (b) { if (RF.ed.length < 2) { toast('An RFQ needs at least one item.', true); return; } RF.ed.splice(Number(b.dataset.del), 1); fresh(); } };
    on3('efree', async () => { RF.ed.push({ item_name: '', description: '', unit: '', qty: 1, gst: 18 }); fresh(); });
    on3('epick', async () => itemPick(i => { RF.ed.push({ item_code: i.code, item_name: i.name, description: i.description || '', hsn: i.hsn || '', unit: i.unit || '', qty: 1, gst: numv(i.gst) }); fresh(); }));
    const esave = async () => rpc('rfq_edit_open', { p_id: d.id, p_head: { title: d.title, due_date: mval('edue'), notes: mval('enotes') },
      p_items: RF.ed.map(i => ({ id: i.id || null, item_code: i.item_code || '', item_name: i.item_name, description: i.description || '', hsn: i.hsn || '', unit: i.unit || '', qty: numv(i.qty), gst: numv(i.gst) })) });
    on3('esave', async () => { await esave(); toast('Saved. Vendors see the change on their quote form.'); reload(); });
    on3('esavemail', async () => { await esave(); toast('Saved. Emailing the vendors...'); reload(); rfAutoMail(d.id); });
  }
  const gather = () => RF.vendors.map(v => ({ v, quotes: [...document.querySelectorAll(`.qin[data-v="${v}"]`)].map(x => ({ item_id: x.dataset.i, rate: numv(x.value), negotiated: (document.querySelector(`.nin[data-v="${v}"][data-i="${x.dataset.i}"]`) || {}).value || '' })),
    info: Object.fromEntries([...document.querySelectorAll(`.vin[data-v="${v}"]`)].map(x => [x.dataset.f, x.value])) }));
  const saveAll = async () => { for (const g of gather()) { await rpc('rfq_save_quotes', { p_rfq: d.id, p_vendor: g.v, p_quotes: g.quotes }); await rpc('rfq_save_vendor_info', { p_rfq: d.id, p_vendor: g.v, p_info: g.info }); } };
  on3('rfq-save', async () => { await saveAll(); toast('Quotes saved'); reload(); });
  on3('rfvqx', async () => { await rpc('rfq_vq_close', { p_rfq: d.id, p_closed: !d.vq_closed }); toast(d.vq_closed ? 'Vendor quote form reopened' : 'Vendor quote form closed'); reload(); });
  view.querySelectorAll('[data-vq]').forEach(b => { b.onclick = () => {
    const x = vqLast(b.dataset.vq); if (!x) return; const can = d.status === 'open' && proc && !x.accepted_at;
    const prior = RF.vq.some(z => z.vendor_id === b.dataset.vq && z.version < x.version && z.accepted_at);
    const lines = x.lines || [], exs = x.extras || [], tot = lines.reduce((t, l) => { const it = RF.items.find(i => i.id === l.item_id); return t + (it ? (l.qty != null ? numv(l.qty) : numv(it.qty)) * numv(l.rate) : 0); }, 0) + exs.reduce((t, z) => t + numv(z.qty) * numv(z.rate), 0);
    modal({ title: vName(b.dataset.vq) + ' - online quote, version ' + x.version, wide: true, save: 'Use these rates', onSave: can ? async () => { await rpc('rfq_vq_accept', { p_rfq: d.id, p_vendor: b.dataset.vq }); toast('Rates taken into the comparison'); } : null, after: reload,
      body: `<p class="mute">Sent ${esc(fmtWhen(x.submitted_at))}${x.accepted_at ? '. Already taken into the comparison.' : '.'}${can ? (prior ? ' This is a revised quote. Using it puts these rates in as the negotiated rates and keeps the quoted rates already taken in.' : ' Using these rates replaces the rates now entered for this vendor, and clears any negotiated rate.') : ''}</p>
        <div class="tw"><table><thead><tr><th>Item</th><th class="num">Qty asked</th><th class="num">Qty offered</th><th class="num">Rate</th><th class="num">Days</th><th>Note</th></tr></thead><tbody>${RF.items.filter(it => !it.added_by_vendor).map(it => { const l = lines.find(z => z.item_id === it.id); return `<tr><td>${esc(it.item_name)}</td><td class="num">${esc(numv(it.qty))}</td><td class="num">${l && l.qty != null && numv(l.qty) !== numv(it.qty) ? `<b>${esc(numv(l.qty))}</b>` : l ? esc(numv(it.qty)) : ''}</td><td class="num">${l ? poMoney(l.rate) : '-'}</td><td class="num">${l && l.lead_days != null ? esc(l.lead_days) : ''}</td><td>${l ? esc(l.note) : ''}</td></tr>`; }).join('')}
        ${exs.map(z => `<tr><td>${esc(z.item_name)} <span class="badge">added by vendor</span>${z.description ? `<br><small>${esc(z.description)}</small>` : ''}</td><td class="num">-</td><td class="num">${esc(numv(z.qty))} ${esc(z.unit)}</td><td class="num">${poMoney(z.rate)}</td><td></td><td>${esc(z.note)}</td></tr>`).join('')}
        <tr><td colspan="3" class="num"><b>Total before GST</b></td><td class="num"><b>${poMoney(tot)}</b></td><td colspan="2"></td></tr></tbody></table></div>
        ${x.file_name ? `<p>Attached file: <a href="#" id="vqfile">${esc(x.file_name)}</a></p>` : ''}
        <p class="mute">${[x.quote_date ? 'Quote date ' + poDate(x.quote_date) : '', x.contact ? 'Contact ' + x.contact : '', x.quote_ref ? 'Ref ' + x.quote_ref : '', x.payment_terms ? 'Payment ' + x.payment_terms : '', x.validity_days != null ? 'Valid ' + x.validity_days + ' days' : '', x.remarks ? 'Remarks: ' + x.remarks : ''].filter(Boolean).map(esc).join(' | ')}</p>` });
    const fl = document.getElementById('vqfile'); if (fl) fl.onclick = async ev => { ev.preventDefault(); try { const { data, error } = await sb.storage.from('vendor-quotes').createSignedUrl(x.file_path, 300); if (error) throw error; window.open(data.signedUrl, '_blank'); } catch (er) { fail(er); } };
  }; });
  on3('rfprint', async () => go('#/po/rfqprint/' + d.id));
  view.addEventListener('change', ev => { const r = ev.target.closest('[data-aw]'); if (!r) return; RF.pick[r.dataset.i] = r.dataset.aw;
    RF.vendors.forEach(v => { const t = view.querySelector(`[data-awt="${v}"]`); if (t) t.textContent = poMoney(awardTotal(v)); }); });
  on3('rfaward', async () => {
    await saveAll();
    const { data: fresh, error: e1 } = await sb.from('po_quotes').select('vendor_id,rfq_item_id').eq('rfq_id', d.id); if (e1) throw e1;
    const awards = RF.items.filter(it => RF.pick[it.id]).map(it => ({ item_id: it.id, vendor_id: RF.pick[it.id] }));
    if (!awards.length) throw new Error('Choose a vendor for at least one item.');
    const bad = awards.find(a => !fresh.some(x => x.vendor_id === a.vendor_id && x.rfq_item_id === a.item_id)); if (bad) throw new Error('A chosen vendor has not quoted one of the items. Enter the rate first.');
    const left = RF.items.filter(it => !RF.pick[it.id] && !it.added_by_vendor).length, vids = [...new Set(awards.map(a => a.vendor_id))];
    modal({ title: 'Send the award for approval', save: 'Send for approval', body: `<p>${awards.length} item(s) to ${vids.length} vendor(s): <b>${vids.map(v => esc(vName(v))).join(', ')}</b>. Total before GST <b>${poMoney(vids.reduce((t, v) => t + awardTotal(v), 0))}</b>.</p>${left ? `<p class="flagnote">${left} item(s) are not awarded to anyone and will not be ordered from this RFQ.</p>` : ''}<label>Note for the approver (optional)</label><textarea id="awn" rows="2" placeholder="Why these vendors"></textarea><p class="mute">It goes for approval (set in Approval settings, step Quotation award). If no approver is set, it is approved at once.</p>`,
      onSave: async () => { const r = await rpc('rfq_award_items', { p_id: d.id, p_awards: awards, p_note: mval('awn') || null }); toast(submitMsg(r)); reload(); } });
  });
  on3('rfcan', async () => { if (!(await confirmBox('Cancel this RFQ?', 'Cancel RFQ'))) return; await rpc('rfq_cancel', { p_id: d.id }); reload(); });
  view.querySelectorAll('[data-po]').forEach(b => { b.onclick = () => modal({ title: 'Create the order for ' + vName(b.dataset.po), body: '<label>Type</label><select id="rpt"><option value="PO">Purchase Order (PO)</option><option value="WO">Work Order (WO)</option></select><p class="mute">A draft is created with the items awarded to this vendor, at the quoted rates and quantities.</p>', save: 'Create draft',
    onSave: async () => { go('#/po/doc/' + await rpc('rfq_create_po', { p_id: d.id, p_type: mval('rpt'), p_vendor: b.dataset.po })); } }); });
  if (d.status === 'awarded' && proc && !RF.aw.length) { const bx = document.createElement('div'); bx.className = 'card'; bx.innerHTML = '<button class="btn" id="rfpo">Create PO / WO</button> <span class="mute">for the awarded vendor</span>'; view.querySelector('.pdgrid > div').appendChild(bx);
    on3('rfpo', async () => modal({ title: 'Create the order', body: '<label>Type</label><select id="rpt"><option value="PO">Purchase Order (PO)</option><option value="WO">Work Order (WO)</option></select>', save: 'Create draft', onSave: async () => { go('#/po/doc/' + await rpc('rfq_create_po', { p_id: d.id, p_type: mval('rpt') })); } })); }
  flowRender('rfq', d.id, reload).catch(() => { }); evRender('rfq', d.id);
  if (d.indent_id) poFilesBox('indent', d.indent_id, false, { title: 'Files from the indent', empty: 'No files were attached to the indent.', readOnly: true }).catch(() => { });
}

/* ---------- Automatic RFQ email (needs the send-rfq-email function, see SETUP.md) ---------- */
async function rfAutoMail(rfqId) {
  const sh = (t, bad) => toast(t, bad);
  try {
    const { data, error } = await sb.functions.invoke('send-rfq-email', { body: { action: 'rfq', rfq: rfqId, base: location.origin + location.pathname.replace(/[^/]*$/, '') } });
    if (error) { sh('The RFQ is open, but the emails were not sent: the email function is not available. Use the Email buttons, or see SETUP.md.', true); return; }
    if (!data || data.ok === false) { sh('The RFQ is open, but the emails were not sent: ' + String((data && data.error) || 'unknown error').replace(/\.+$/, '') + '. Use the Email buttons.', true); return; }
    if (data.skipped) { sh('The RFQ is open. Automatic email is not set up for ' + (data.mode === 'live' ? 'Live' : 'Test') + ' in PO settings, so use the Email buttons.'); return; }
    const n = (data.sent || []).length, bad = (data.failed || []).length + (data.noMail || []).length;
    const msg = (n ? 'Emailed ' + n + ' vendor' + (n === 1 ? '' : 's') + (data.mode === 'test' ? ' (Test mode: sent to the test inbox ' + data.inbox + ')' : '') + '.' : 'No email was sent.');
    if (!bad) { sh(msg); return; }
    modal({ title: 'Vendor emails', body: `<p>${esc(msg)}</p>${(data.failed || []).length ? '<p class="err" style="display:block">Failed:</p><ul>' + data.failed.map(f => `<li>${esc(f.name)}: ${esc(f.reason)}</li>`).join('') + '</ul>' : ''}${(data.noMail || []).length ? '<p class="err" style="display:block">No email address (add it in Masters, Vendors):</p><ul>' + data.noMail.map(x => `<li>${esc(x)}</li>`).join('') + '</ul>' : ''}<p class="mute">You can use the Email button next to a vendor to send it by hand.</p>` });
  } catch (e) { sh('The RFQ is open, but the emails were not sent: ' + ((e && e.message) || e), true); }
}

/* ---------- PO settings card: email sending (Test and Live accounts) ---------- */
async function poEmailCard(box, can_) {
  const s = PO.settings, mode = s.email_mode === 'live' ? 'live' : 'test';
  let st = { test: false, live: false };
  try { st = await rpc('email_pass_status'); } catch (e) { /* not run yet */ }
  const acct = (k, title, extra) => `<h4>${title}</h4><label>Sender name</label><input id="em_${k}_n" value="${esc(s['email_' + k + '_name'] || '')}" ${can_ ? '' : 'disabled'} placeholder="Curated Living Solutions Procurement">
    <label>Sender address (Gmail or Google Workspace)</label><input id="em_${k}_f" value="${esc(s['email_' + k + '_from'] || '')}" ${can_ ? '' : 'disabled'} placeholder="procurement@yourcompany.com">
    ${extra}<label>App password ${st[k] ? '<b>(saved)</b>' : '<b>(not saved)</b>'}</label><input id="em_${k}_p" type="password" autocomplete="new-password" ${can_ ? '' : 'disabled'} placeholder="${st[k] ? 'Type a new one only to replace it' : '16-letter app password from Google'}">`;
  box.innerHTML = `<h3 style="margin-top:0">Email sending (RFQ emails to vendors)</h3>
    <p class="mute">This account sends two kinds of email. When an RFQ is opened for quotes, each invited vendor gets their own quote link. When something needs approval, the approvers of the current level get a link to approve, reject or ask a question without logging in. Test mode sends every email to the test inbox only, with [TEST] in the subject. Live mode sends to the vendors.</p>
    <label>App address (used in the approval email links)</label><input id="em_url" value="${esc(s.app_url || '')}" ${can_ ? '' : 'disabled'} placeholder="https://yourname.github.io/Asset_Management/">
    <label>Accounts team email (gets the payment link when bills are sent to Accounts)</label><input id="em_acc" value="${esc(s.accounts_email || '')}" ${can_ ? '' : 'disabled'} placeholder="accounts@yourcompany.com">
    <label>Mode in use</label><select id="em_mode" ${can_ ? '' : 'disabled'}><option value="test" ${mode === 'test' ? 'selected' : ''}>Test: send to the test inbox only</option><option value="live" ${mode === 'live' ? 'selected' : ''}>Live: send to the vendors</option></select>
    ${acct('test', 'Test account', `<label>Test inbox (where Test mode emails go). Testers: list each tester's login email, separated by commas. Each tester gets the emails their own actions create (RFQ, PO/WO, approval requests, payment requests), whoever the approver or vendor is. Anything else goes to the first address.</label><input id="em_test_i" value="${esc(s.email_test_inbox || '')}" ${can_ ? '' : 'disabled'} placeholder="one@company.com, two@company.com">`)}
    ${acct('live', 'Live account', '')}
    ${can_ ? '<p><button class="btn" id="em_save">Save</button></p>' : '<p class="mute">Only an admin can change these.</p>'}
    ${can_ ? `<h4>Check an account</h4><p class="mute">Save first, then send one message to an address you choose.</p><div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center"><select id="em_tw"><option value="test">Test account</option><option value="live">Live account</option></select><input id="em_tt" placeholder="Send the check message to" style="flex:1;min-width:200px"><button class="btn sec" id="em_tb">Send test email</button></div>
    <h4>How to get an app password</h4><p class="mute">Sign in to the Google account you send from. Turn on 2-step verification (Google Account, Security). Then open Google Account, Security, App passwords, create one named "Procurement", and paste the 16 letters above. The password is stored encrypted and is never shown again. Sending also needs the send-rfq-email function (see SETUP.md).</p>` : ''}`;
  const sv = $('#em_save'); if (sv) sv.onclick = async () => {
    try {
      const nm = mval('em_mode');
      if (nm === 'live' && mode !== 'live' && !(await confirmBox('Live mode sends real emails to your vendors when an RFQ is opened. Switch to Live?', 'Switch to Live'))) return;
      const bad = x => x && !/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(x);
      const tf = mval('em_test_f').trim(), lf = mval('em_live_f').trim(), ti = mval('em_test_i').split(/[,;\s]+/).filter(Boolean).join(', '); const ac = mval('em_acc').trim();
      if (bad(tf) || bad(lf) || ti.split(', ').some(bad) || bad(ac)) throw new Error('One of the email addresses is not valid.');
      if (mval('em_url').trim() && !/^https:\/\//.test(mval('em_url').trim())) throw new Error('The app address must start with https://');
      const { error } = await sb.from('po_settings').upsert([{ key: 'email_mode', value: nm }, { key: 'app_url', value: mval('em_url').trim() }, { key: 'accounts_email', value: ac }, { key: 'email_test_name', value: mval('em_test_n').trim() }, { key: 'email_test_from', value: tf }, { key: 'email_test_inbox', value: ti },
        { key: 'email_live_name', value: mval('em_live_n').trim() }, { key: 'email_live_from', value: lf }]); if (error) throw error;
      for (const k of ['test', 'live']) { const p = mval('em_' + k + '_p'); if (p && p.trim()) await rpc('email_pass_set', { p_which: k, p_pass: p }); }
      await poLoad(true); toast('Saved'); poEmailCard(box, can_).catch(fail);
    } catch (e) { fail(e); }
  };
  const tb = $('#em_tb'); if (tb) tb.onclick = async () => {
    tb.disabled = true;
    try {
      const { data, error } = await sb.functions.invoke('send-rfq-email', { body: { action: 'test', which: mval('em_tw'), to: mval('em_tt').trim() } });
      if (error) throw new Error('The send-rfq-email function is not available yet. See SETUP.md.');
      if (!data || !data.ok) throw new Error((data && data.error) || 'Sending failed.');
      toast('Test message sent. Check the inbox.');
    } catch (e) { fail(e); } finally { tb.disabled = false; }
  };
}
