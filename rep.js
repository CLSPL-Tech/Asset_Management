/* ---------- Reports: one page. Pick a report, set its filters, Generate, read it here, Download Excel ---------- */
const RPT = { key: '', f: {}, res: null };
const rptPO = () => !!(S.mods && S.mods.po) && perm('reports', 'v') > 0;
const rptAsset = () => !!(S.mods && S.mods.asset) && perm('asset', 'v') > 0;
const rptProj = () => ((S.mods.po && PO.projects && PO.projects.length) ? PO.projects : (S.props || [])).map(p => [p.id, p.name]);
const rptMonths = ['Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec', 'Jan', 'Feb', 'Mar'];
const rptPct = (a, t) => Number(t) ? Math.round(1000 * Number(a) / Number(t)) / 10 : null;
const rptPageAll = async (build, max) => {   // read every page of a query (the server returns at most 1000 rows a time)
  let out = [];
  for (let from = 0; ; from += 1000) { const { data, error } = await build().range(from, from + 999); if (error) throw error; out = out.concat(data || []); if (!data || data.length < 1000 || out.length >= (max || 20000)) return out; }
};
const FP = { id: 'proj', t: 'Project', type: 'select', all: 'All projects', opts: () => rptProj() };
const FD = [{ id: 'from', t: 'From', type: 'date' }, { id: 'to', t: 'To', type: 'date' }];
const FY = { id: 'fy', t: 'Financial year', type: 'select', opts: () => [poFyNow() - 2, poFyNow() - 1, poFyNow(), poFyNow() + 1].map(y => [String(y), 'FY ' + y + '-' + String(y + 1).slice(2)]), def: () => String(poFyNow()) };
const FVEND = { id: 'vend', t: 'Vendor', type: 'select', all: 'All vendors', opts: () => PO.vendors.map(v => [v.id, v.name]) };
const FEXP = { id: 'exp', t: 'Expense type', type: 'select', all: 'Any expense type', opts: () => [...new Set([...PD_EXP, ...PO.projects.map(p => p.expense_type).filter(Boolean)])].map(x => [x, x]) };
const AUDF = { id: 'days', t: 'Counted as audited if', type: 'select', def: 'never', opts: () => [['never', 'audited at least once'], ['30', 'audited in the last 30 days'], ['90', 'audited in the last 90 days'], ['180', 'audited in the last 180 days'], ['365', 'audited in the last 365 days']] };
const rptSince = f => f.days === 'never' || !f.days ? null : new Date(Date.now() - Number(f.days) * 864e5).toISOString().slice(0, 10);
const rptAssetKind = (kind, daysOpts, daysDef, daysLabel) => ({ kind, filters: [{ ...FP, opts: () => (S.props || []).map(p => [p.id, p.name]) }, ...(daysOpts ? [{ id: 'days', t: daysLabel, type: 'select', def: daysDef, opts: () => daysOpts }] : [])],
  run: async f => { AR.kind = kind; AR.prop = f.proj || ''; if (f.days) AR.days = f.days; const r = await loadAssetReport();
    return { cols: r.cols.map(c => ({ k: c[0], t: c[1] })), rows: r.data.map(x => ({ ...x, _href: x.id ? '#/asset/' + x.id : '' })), note: r.capped ? 'Showing the first 5000 rows. Narrow the filters to see the rest.' : '' }; } });

const REPORTS = [
  { id: 'po_register', grp: 'Procurement', t: 'Order register (PO and WO)', desc: 'Every purchase and work order with its vendor, project, status and value.', ok: rptPO,
    filters: [{ id: 'st', t: 'Status', type: 'select', all: 'Any status', opts: () => Object.entries(POSTAT) }, { id: 'type', t: 'Type', type: 'select', all: 'PO and WO', opts: () => [['PO', 'PO'], ['WO', 'WO']] }, FP, FVEND, FEXP, ...FD, { id: 'latest', t: 'Latest version only', type: 'check', def: true }],
    run: async f => {
      const rows = await rptPageAll(() => { let q = sb.from('po_doc_list').select('*').order('doc_date', { ascending: false }).order('doc_no');
        if (f.st) q = q.eq('status', f.st); if (f.type) q = q.eq('doc_type', f.type); if (f.proj) q = q.eq('project_id', f.proj); if (f.vend) q = q.eq('vendor_id', f.vend);
        if (f.exp) q = q.eq('expense_type', f.exp); if (f.from) q = q.gte('doc_date', f.from); if (f.to) q = q.lte('doc_date', f.to); if (f.latest) q = q.eq('is_latest', true); return q; }, 10000);
      const live = rows.filter(r => r.status !== 'void'), tot = live.reduce((n, r) => n + Number(r.grand_total), 0);
      return { stats: [['Documents', rows.length], ['Total value (excluding void)', poShort(tot)]],
        cols: [{ k: 'no', t: 'Number' }, { k: 'type', t: 'Type' }, { k: 'project', t: 'Project' }, { k: 'vendor', t: 'Vendor' }, { k: 'date', t: 'Date' }, { k: 'exp', t: 'Expense type' }, { k: 'status', t: 'Status' }, { k: 'narr', t: 'Narration', x: 1 }, { k: 'sub', t: 'Sub total', num: 1, x: 1 }, { k: 'total', t: 'Value', num: 1 }, { k: 'impact', t: 'Amendment impact', num: 1, x: 1 }],
        rows: rows.map(r => ({ no: r.doc_no, type: r.doc_type, project: r.project_name, vendor: r.vendor_name, date: r.doc_date, exp: r.expense_type, status: POSTAT[r.status] || r.status, narr: r.narration, sub: Number(r.subtotal), total: Number(r.grand_total), impact: Number(r.impact), _href: '#/po/doc/' + r.id })),
        note: rows.length >= 10000 ? 'Showing the first 10,000 documents. Narrow the filters to see the rest.' : '' };
    } },
  { id: 'po_spend', grp: 'Procurement', t: 'Spend summary', desc: 'Approved and issued orders added up by vendor, project, expense type or month.', ok: rptPO,
    filters: [{ id: 'by', t: 'Group by', type: 'select', def: 'vendor', opts: () => [['vendor', 'Vendor'], ['project', 'Project'], ['exp', 'Expense type'], ['month', 'Month']] }, FP, FVEND, FEXP, ...FD],
    run: async f => {
      const rows = await rptPageAll(() => { let q = sb.from('po_doc_list').select('*').eq('is_latest', true).in('status', ['approved', 'issued']);
        if (f.proj) q = q.eq('project_id', f.proj); if (f.vend) q = q.eq('vendor_id', f.vend); if (f.exp) q = q.eq('expense_type', f.exp); if (f.from) q = q.gte('doc_date', f.from); if (f.to) q = q.lte('doc_date', f.to); return q.order('doc_no'); }, 20000);
      const key = r => f.by === 'project' ? r.project_name : f.by === 'exp' ? r.expense_type : f.by === 'month' ? String(r.doc_date || '').slice(0, 7) : r.vendor_name;
      const g = new Map(); rows.forEach(r => { const k = key(r) || '(none)'; const x = g.get(k) || { n: 0, v: 0 }; x.n++; x.v += Number(r.grand_total); g.set(k, x); });
      const tot = rows.reduce((n, r) => n + Number(r.grand_total), 0);
      let list = [...g.entries()].map(([k, x]) => ({ name: f.by === 'month' && k !== '(none)' ? poMonthLabel(k) : k, mk: k, n: x.n, v: Math.round(x.v * 100) / 100, p: rptPct(x.v, tot) }));
      list = f.by === 'month' ? list.sort((a, b) => a.mk.localeCompare(b.mk)) : list.sort((a, b) => b.v - a.v);
      const L = { vendor: 'Vendor', project: 'Project', exp: 'Expense type', month: 'Month' }[f.by || 'vendor'];
      return { stats: [['Orders counted', rows.length], ['Total value', poShort(tot)], [L + 's', list.length]], cols: [{ k: 'name', t: L }, { k: 'n', t: 'Orders', num: 1 }, { k: 'v', t: 'Value', num: 1 }, { k: 'p', t: 'Share %', num: 1 }], rows: list,
        total: { name: 'Total', n: rows.length, v: Math.round(tot * 100) / 100, p: 100 } };
    } },
  { id: 'po_budget', grp: 'Procurement', t: 'Budget vs committed vs actual', desc: 'Month by month for a financial year: budget, orders raised (committed) and approved bills (actual).', ok: rptPO,
    filters: [FY, FP, { id: 'et', t: 'Expense type', type: 'select', all: 'CAPEX and OPEX', opts: () => [['CAPEX', 'CAPEX'], ['OPEX', 'OPEX']] }],
    run: async f => {
      const tr = await rpc('po_budget_trend', { p_fy: Number(f.fy), p_project: f.proj || null });
      const m = rptMonths.map((n, i) => ({ month: n, b: 0, c: 0, a: 0, i: i + 1 }));
      ((tr && tr.rows) || []).forEach(r => { if (f.et && r.et !== f.et) return; const x = m[Number(r.n) - 1]; if (!x) return; x.b += Number(r.budget) || 0; x.c += Number(r.committed) || 0; x.a += Number(r.actual) || 0; });
      const T = m.reduce((s, x) => ({ b: s.b + x.b, c: s.c + x.c, a: s.a + x.a }), { b: 0, c: 0, a: 0 });
      return { stats: [['Budget', poShort(T.b)], ['Committed', poShort(T.c)], ['Actual', poShort(T.a)], ['Committed of budget', (rptPct(T.c, T.b) == null ? '-' : rptPct(T.c, T.b) + '%')]],
        cols: [{ k: 'month', t: 'Month' }, { k: 'b', t: 'Budget', num: 1 }, { k: 'c', t: 'Committed', num: 1 }, { k: 'a', t: 'Actual', num: 1 }, { k: 'bal', t: 'Budget less committed', num: 1 }, { k: 'pc', t: 'Committed %', num: 1 }],
        rows: m.map(x => ({ month: x.month, b: x.b, c: x.c, a: x.a, bal: x.b - x.c, pc: rptPct(x.c, x.b) })), total: { month: 'Total', b: T.b, c: T.c, a: T.a, bal: T.b - T.c, pc: rptPct(T.c, T.b) },
        note: (tr && tr.fy_label ? 'Financial year ' + tr.fy_label + '. ' : '') + 'Months run April to March.' };
    } },
  { id: 'po_invoices', grp: 'Procurement', t: 'Invoices and payments', desc: 'Every bill and certificate with what has been paid and what is still to pay.', ok: rptPO,
    filters: [{ id: 'st', t: 'Status', type: 'select', all: 'Any status', opts: () => [['draft', 'Draft'], ['submitted', 'Awaiting approval'], ['approved', 'Approved, unpaid'], ['part_paid', 'Part paid'], ['paid', 'Paid']] }, FP, FVEND, ...FD],
    run: async f => {
      const inv = await rptPageAll(() => { let q = sb.from('po_invoices').select('*, po_documents(base_no, vendor_id, project_id)').order('inv_date', { ascending: false }); if (f.st) q = q.eq('status', f.st); if (f.from) q = q.gte('inv_date', f.from); if (f.to) q = q.lte('inv_date', f.to); return q; }, 10000);
      const pays = await rptPageAll(() => sb.from('po_payments').select('invoice_id, amount').order('id'), 50000), paid = new Map(); pays.forEach(p => paid.set(p.invoice_id, (paid.get(p.invoice_id) || 0) + Number(p.amount)));
      const vn = id => (PO.vendors.find(v => v.id === id) || {}).name || '', pn = id => (PO.projects.find(p => p.id === id) || {}).name || '';
      const rows = inv.filter(i => (!f.proj || (i.po_documents || {}).project_id === f.proj) && (!f.vend || (i.po_documents || {}).vendor_id === f.vend)).map(i => { const d = i.po_documents || {}, p = paid.get(i.id) || 0;
        return { inv: i.inv_no, kind: i.kind, order: d.base_no || i.base_no, vendor: vn(d.vendor_id), project: pn(d.project_id), date: i.inv_date, taxable: Number(i.taxable), gst: Number(i.gst), total: Number(i.total), paid: p, bal: Math.max(0, Number(i.total) - p), status: i.status, flag: i.match_flag || '', _href: '#/po/invoice/' + i.id }; });
      const T = rows.filter(r => r.status !== 'draft').reduce((s, r) => ({ t: s.t + r.total, p: s.p + r.paid }), { t: 0, p: 0 });
      return { stats: [['Invoices', rows.length], ['Billed (excluding drafts)', poShort(T.t)], ['Paid', poShort(T.p)], ['To pay', poShort(Math.max(0, T.t - T.p))]],
        cols: [{ k: 'inv', t: 'Invoice' }, { k: 'kind', t: 'Kind' }, { k: 'order', t: 'Order' }, { k: 'vendor', t: 'Vendor' }, { k: 'project', t: 'Project' }, { k: 'date', t: 'Date' }, { k: 'taxable', t: 'Taxable', num: 1, x: 1 }, { k: 'gst', t: 'GST', num: 1, x: 1 }, { k: 'total', t: 'Total', num: 1 }, { k: 'paid', t: 'Paid', num: 1 }, { k: 'bal', t: 'To pay', num: 1 }, { k: 'status', t: 'Status' }, { k: 'flag', t: '3-way match', x: 1 }], rows };
    } },
  { id: 'po_indents', grp: 'Procurement', t: 'Indent register', desc: 'Every indent with its project, status and who raised it.', ok: rptPO,
    filters: [{ id: 'st', t: 'Status', type: 'select', all: 'Any status', opts: () => ['draft', 'submitted', 'approved', 'sourcing', 'ordered', 'rejected', 'cancelled'].map(x => [x, x]) }, FP, ...FD],
    run: async f => {
      const rows = await rptPageAll(() => { let q = sb.from('po_indents').select('*').order('created_at', { ascending: false }); if (f.st) q = q.eq('status', f.st); if (f.proj) q = q.eq('project_id', f.proj); if (f.from) q = q.gte('created_at', f.from); if (f.to) q = q.lte('created_at', f.to + 'T23:59:59'); return q; }, 10000);
      const pn = id => (PO.projects.find(p => p.id === id) || {}).name || '';
      return { stats: [['Indents', rows.length]], cols: [{ k: 'no', t: 'Indent' }, { k: 'title', t: 'Title' }, { k: 'project', t: 'Project' }, { k: 'by', t: 'Raised by' }, { k: 'date', t: 'Date' }, { k: 'status', t: 'Status' }],
        rows: rows.map(r => ({ no: r.indent_no, title: r.title, project: pn(r.project_id), by: r.created_by_name || '', date: String(r.created_at || '').slice(0, 10), status: r.status, _href: '#/po/indent/' + r.id })) };
    } },
  { id: 'po_rfqs', grp: 'Procurement', t: 'RFQ register', desc: 'Every request for quotation with its status and the vendor chosen.', ok: rptPO,
    filters: [{ id: 'st', t: 'Status', type: 'select', all: 'Any status', opts: () => ['draft', 'open', 'submitted', 'awarded', 'ordered', 'cancelled'].map(x => [x, x]) }, FP, ...FD],
    run: async f => {
      const rows = await rptPageAll(() => { let q = sb.from('po_rfqs').select('*').order('created_at', { ascending: false }); if (f.st) q = q.eq('status', f.st); if (f.proj) q = q.eq('project_id', f.proj); if (f.from) q = q.gte('created_at', f.from); if (f.to) q = q.lte('created_at', f.to + 'T23:59:59'); return q; }, 10000);
      const pn = id => (PO.projects.find(p => p.id === id) || {}).name || '', vn = id => (PO.vendors.find(v => v.id === id) || {}).name || '';
      return { stats: [['RFQs', rows.length]], cols: [{ k: 'no', t: 'RFQ' }, { k: 'title', t: 'Title' }, { k: 'project', t: 'Project' }, { k: 'due', t: 'Due' }, { k: 'vendor', t: 'Awarded vendor' }, { k: 'by', t: 'Created by' }, { k: 'status', t: 'Status' }],
        rows: rows.map(r => ({ no: r.rfq_no, title: r.title || '', project: pn(r.project_id), due: r.due_date || '', vendor: vn(r.awarded_vendor), by: r.created_by_name || '', status: r.status, _href: '#/po/rfq/' + r.id })) };
    } },
  { id: 'po_stock', grp: 'Procurement', t: 'Stock levels', desc: 'Quantity held of each stock item per project, with items at or below their minimum.', ok: () => rptPO() || rptAsset(),
    filters: [FP, { id: 'low', t: 'Only items at or below minimum', type: 'check', def: false }],
    run: async f => {
      const rows = await rptPageAll(() => sb.from('po_stock').select('*').order('item_id'), 20000), it = new Map(((S.mods.po && PO.items) || []).map(i => [i.id, i]));
      const list = rows.filter(s => (!f.proj || s.property_id === f.proj) && (!f.low || (numv(s.min_qty) > 0 && numv(s.qty) <= numv(s.min_qty)))).map(s => { const i = it.get(s.item_id) || {}, low = numv(s.min_qty) > 0 && numv(s.qty) <= numv(s.min_qty);
        return { item: i.name || '', code: i.code || '', unit: i.unit || '', project: propName(s.property_id), qty: numv(s.qty), min: numv(s.min_qty), status: low ? 'Low' : 'OK' }; }).sort((a, b) => a.item.localeCompare(b.item) || a.project.localeCompare(b.project));
      return { stats: [['Stock lines', list.length], ['At or below minimum', list.filter(x => x.status === 'Low').length]], cols: [{ k: 'item', t: 'Item' }, { k: 'code', t: 'Code' }, { k: 'unit', t: 'Unit' }, { k: 'project', t: 'Project' }, { k: 'qty', t: 'In stock', num: 1 }, { k: 'min', t: 'Minimum', num: 1 }, { k: 'status', t: 'Status' }], rows: list };
    } },
  { id: 'po_check', grp: 'Procurement', t: 'Data check', desc: 'Read-only checks on the procurement data and how many records need fixing.', ok: rptPO, filters: [],
    run: async () => { const r = (await rpc('po_data_check')).map(x => ({ check: x.check, n: Number(x.count) || 0, ex: String(x.detail || '') })).sort((a, b) => b.n - a.n);
      return { stats: [['Checks run', r.length], ['Need attention', r.filter(x => x.n > 0).length]], cols: [{ k: 'check', t: 'Check' }, { k: 'n', t: 'Records', num: 1 }, { k: 'ex', t: 'Examples' }], rows: r, note: 'Open Overview > Data check to jump to the records.' }; } },

  { id: 'a_audit_project', grp: 'Asset and stock', t: 'Audit report: by project', desc: 'How many assets in each project have been audited.', ok: rptAsset, filters: [{ ...FP, opts: () => (S.props || []).map(p => [p.id, p.name]) }, AUDF],
    run: async f => {
      const rows = await auditRows(rptSince(f)), g = new Map();
      rows.filter(r => !f.proj || r.property_id === f.proj).forEach(r => { const x = g.get(r.property_id) || { name: r.property_name, total: 0, audited: 0, last: '' }; x.total += Number(r.total); x.audited += Number(r.audited); if (r.last_audit && r.last_audit > x.last) x.last = r.last_audit; g.set(r.property_id, x); });
      const list = [...g.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })).map(x => ({ name: x.name, total: x.total, audited: x.audited, left: x.total - x.audited, p: rptPct(x.audited, x.total), last: x.last ? String(x.last).slice(0, 10) : '' }));
      const T = list.reduce((s, x) => ({ t: s.t + x.total, a: s.a + x.audited }), { t: 0, a: 0 });
      return { stats: [['Assets placed', T.t], ['Audited', T.a], ['Not audited', T.t - T.a], ['Audited %', rptPct(T.a, T.t) == null ? '-' : rptPct(T.a, T.t) + '%']],
        cols: [{ k: 'name', t: 'Project' }, { k: 'total', t: 'Assets', num: 1 }, { k: 'audited', t: 'Audited', num: 1 }, { k: 'left', t: 'Not audited', num: 1 }, { k: 'p', t: '% audited', num: 1 }, { k: 'last', t: 'Last audit' }], rows: list,
        total: { name: 'Total', total: T.t, audited: T.a, left: T.t - T.a, p: rptPct(T.a, T.t), last: '' }, note: 'Assets not assigned to a project cannot be audited and are not counted.' };
    } },
  { id: 'a_audit_room', grp: 'Asset and stock', t: 'Audit report: by room', desc: 'Audit progress room by room.', ok: rptAsset, filters: [{ ...FP, opts: () => (S.props || []).map(p => [p.id, p.name]) }, AUDF],
    run: async f => {
      const rows = (await auditRows(rptSince(f))).filter(r => (!f.proj || r.property_id === f.proj) && (Number(r.total) > 0 || (!r.in_store && r.room_name !== '(no room)')))
        .sort((x, y) => x.property_name.localeCompare(y.property_name, undefined, { numeric: true }) || (x.in_store - y.in_store) || x.room_name.localeCompare(y.room_name, undefined, { numeric: true }));
      return { stats: [['Rooms', rows.length]], cols: [{ k: 'project', t: 'Project' }, { k: 'room', t: 'Room / area' }, { k: 'total', t: 'Assets', num: 1 }, { k: 'audited', t: 'Audited', num: 1 }, { k: 'left', t: 'Not audited', num: 1 }, { k: 'p', t: '% audited', num: 1 }, { k: 'last', t: 'Last audit' }],
        rows: rows.map(r => ({ project: r.property_name, room: r.room_name, total: Number(r.total), audited: Number(r.audited), left: Number(r.total) - Number(r.audited), p: rptPct(r.audited, r.total), last: r.last_audit ? String(r.last_audit).slice(0, 10) : '' })) };
    } },
  { id: 'a_audit_pending', grp: 'Asset and stock', t: 'Audit report: assets not audited', desc: 'The assets still waiting for an audit.', ok: rptAsset, filters: [{ ...FP, opts: () => (S.props || []).map(p => [p.id, p.name]) }, AUDF],
    run: async f => {
      const d = rptSince(f), build = () => { let q = sb.from('assets').select('id,tag_no,item_type,name,size,property_id,room_id,in_store,status,last_audited_at').not('property_id', 'is', null).eq('active', true); if (f.proj) q = q.eq('property_id', f.proj);
        q = d ? q.or(`last_audited_at.is.null,last_audited_at.lt.${d}`) : q.is('last_audited_at', null); return q.order('tag_no'); };
      const map = a => ({ tag: tagOf(a), item: a.item_type, name: a.name || '', size: a.size || '', project: propName(a.property_id), room: roomLabel(a), status: a.status, last: a.last_audited_at ? String(a.last_audited_at).slice(0, 10) : 'never', _href: '#/asset/' + a.id });
      const first = await build().range(0, 999); if (first.error) throw first.error;
      const cols = [{ k: 'tag', t: 'Tag' }, { k: 'item', t: 'Item' }, { k: 'name', t: 'Name' }, { k: 'size', t: 'Size', x: 1 }, { k: 'project', t: 'Project' }, { k: 'room', t: 'Room' }, { k: 'status', t: 'Status' }, { k: 'last', t: 'Last audited' }];
      return { stats: [['Not audited (first page)', first.data.length + (first.data.length === 1000 ? '+' : '')]], cols, rows: first.data.map(map), note: first.data.length === 1000 ? 'The screen shows the first 1000. Download Excel for the full list.' : '',
        full: async () => (await rptPageAll(build, 120000)).map(map) };
    } },
  { id: 'a_register', grp: 'Asset and stock', t: 'Asset register', desc: 'Every active asset with its project, room and status.', ok: rptAsset,
    filters: [{ ...FP, opts: () => (S.props || []).map(p => [p.id, p.name]) }, { id: 'cat', t: 'Category', type: 'select', all: 'All categories', opts: () => (S.allCats || []).map(c => [c.name, c.name]) }, { id: 'st', t: 'Status', type: 'select', all: 'Any status', opts: () => [['working', 'Working'], ['repairable', 'Repairable'], ['damaged', 'Damaged']] }],
    run: async f => {
      const build = () => { let q = sb.from('assets').select('id,tag_no,item_type,name,size,category,status,property_id,room_id,in_store,vendor,last_audited_at').eq('active', true); if (f.proj) q = q.eq('property_id', f.proj); if (f.cat) q = q.eq('category', f.cat); if (f.st) q = q.eq('status', f.st); return q.order('tag_no'); };
      const map = a => ({ tag: tagOf(a), item: a.item_type, name: a.name || '', size: a.size || '', cat: a.category || '', project: a.property_id ? propName(a.property_id) : 'Unassigned', room: a.property_id ? roomLabel(a) : '', status: a.status, vendor: a.vendor || '', last: a.last_audited_at ? String(a.last_audited_at).slice(0, 10) : '', _href: '#/asset/' + a.id });
      let cq = sb.from('assets').select('id', { count: 'exact', head: true }).eq('active', true); if (f.proj) cq = cq.eq('property_id', f.proj); if (f.cat) cq = cq.eq('category', f.cat); if (f.st) cq = cq.eq('status', f.st);
      const [c, first] = await Promise.all([cq, build().range(0, 999)]); if (first.error) throw first.error;
      return { stats: [['Assets', c.count == null ? first.data.length : c.count]], note: (c.count || 0) > 1000 ? 'The screen shows the first 1000 of ' + c.count + '. Download Excel for all of them.' : '',
        cols: [{ k: 'tag', t: 'Tag' }, { k: 'item', t: 'Item' }, { k: 'name', t: 'Name' }, { k: 'size', t: 'Size', x: 1 }, { k: 'cat', t: 'Category' }, { k: 'project', t: 'Project' }, { k: 'room', t: 'Room' }, { k: 'status', t: 'Status' }, { k: 'vendor', t: 'Vendor', x: 1 }, { k: 'last', t: 'Last audited' }], rows: first.data.map(map), full: async () => (await rptPageAll(build, 120000)).map(map) };
    } },
  { id: 'a_warranty', grp: 'Asset and stock', t: 'Warranty', desc: 'Assets whose warranty has ended or is about to end.', ok: rptAsset, ...rptAssetKind('warranty', [['expired', 'already expired'], ['30', 'within 30 days'], ['60', 'within 60 days'], ['90', 'within 90 days'], ['180', 'within 180 days'], ['365', 'within 365 days']], '90', 'Warranty ends') },
  { id: 'a_service', grp: 'Asset and stock', t: 'Service due', desc: 'Services that are overdue or coming up.', ok: rptAsset, ...rptAssetKind('service', [['overdue', 'overdue'], ['7', 'within 7 days'], ['30', 'within 30 days'], ['90', 'within 90 days']], 'overdue', 'Due') },
  { id: 'a_out', grp: 'Asset and stock', t: 'Checked-out assets', desc: 'Assets that are out with someone and when they are due back.', ok: rptAsset, ...rptAssetKind('out') },
  { id: 'a_feed', grp: 'Asset and stock', t: 'Asset activity', desc: 'The latest 300 things done to assets (audits, moves, repairs).', ok: rptAsset, ...rptAssetKind('feed') }
];
const rptAvail = () => REPORTS.filter(r => r.ok());
const rptFilterVals = r => { const f = {}; (r.filters || []).forEach(x => { const el = document.getElementById('rf_' + x.id); f[x.id] = el ? (x.type === 'check' ? el.checked : el.value) : ''; }); return f; };
const rptFmt = (c, v) => v == null || v === '' ? '' : c.num ? (typeof v === 'number' ? (Number.isInteger(v) ? v.toLocaleString('en-IN') : v.toLocaleString('en-IN', { maximumFractionDigits: 2 })) : v) : (/^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? poDate(v) : v);

async function viewReports(key) {
  const av = rptAvail(); if (!av.length) { go(landing()); return; }
  if (S.mods.po) await poLoad();
  const cur = av.find(r => r.id === key) || av.find(r => r.id === RPT.key) || av[0]; RPT.key = cur.id;
  const groups = [...new Set(av.map(r => r.grp))];
  const field = (x, saved) => {
    const v = saved[x.id] !== undefined ? saved[x.id] : (typeof x.def === 'function' ? x.def() : x.def);
    if (x.type === 'select') return `<div class="rfl"><label>${esc(x.t)}</label><select id="rf_${x.id}">${x.all !== undefined ? `<option value="">${esc(x.all)}</option>` : ''}${x.opts().map(([a, b]) => `<option value="${esc(a)}" ${String(v) === String(a) ? 'selected' : ''}>${esc(b)}</option>`).join('')}</select></div>`;
    if (x.type === 'date') return `<div class="rfl"><label>${esc(x.t)}</label><input type="date" id="rf_${x.id}" value="${esc(v || '')}"></div>`;
    return `<div class="rfl rfc"><label class="chk"><input type="checkbox" id="rf_${x.id}" ${v ? 'checked' : ''}> ${esc(x.t)}</label></div>`;
  };
  const draw = () => {
    const saved = RPT.f[RPT.key] || {};
    $('#rfbox').innerHTML = (RPT.cur.filters || []).map(x => field(x, saved)).join('');
    $('#rdesc').textContent = RPT.cur.desc;
  };
  RPT.cur = cur; RPT.res = null;
  view.innerHTML = `${pageHead('Reports', '<button class="btn sec" id="rxl" disabled>Download Excel</button>')}
    <div class="card"><div class="rfl rsel"><label>Report</label><select id="rsel">${groups.map(g => `<optgroup label="${esc(g)}">${av.filter(r => r.grp === g).map(r => `<option value="${r.id}" ${r.id === cur.id ? 'selected' : ''}>${esc(r.t)}</option>`).join('')}</optgroup>`).join('')}</select></div>
      <p class="mute" id="rdesc" style="margin:6px 0 10px"></p><div class="filters rfs" id="rfbox"></div><button class="btn" id="rgen">Generate report</button></div><div id="rout"></div>`;
  draw();
  $('#rsel').onchange = () => { RPT.f[RPT.key] = rptFilterVals(RPT.cur); RPT.key = $('#rsel').value; RPT.cur = REPORTS.find(r => r.id === RPT.key); RPT.res = null; history.replaceState(null, '', '#/reports/' + RPT.key); draw(); $('#rout').innerHTML = ''; $('#rxl').disabled = true; };
  const show = () => {
    const r = RPT.res, c = RPT.cur, cols = r.cols.filter(x => !x.x), rows = r.rows, CAP = 1000, shown = rows.slice(0, CAP);
    const line = (row, tot) => `<tr class="${row._href ? 'clk' : ''} ${tot ? 'rtot' : ''}" ${row._href ? `data-h="${esc(row._href)}"` : ''}>${cols.map(x => `<td class="${x.num ? 'num' : ''}">${tot ? '<b>' + esc(rptFmt(x, row[x.k])) + '</b>' : esc(rptFmt(x, row[x.k]))}</td>`).join('')}</tr>`;
    $('#rout').innerHTML = `<div class="stats">${(r.stats || []).map(s => `<div class="stat"><b>${esc(s[1])}</b><span>${esc(s[0])}</span></div>`).join('')}</div>
      <div class="card"><h3 style="margin-top:0">${esc(c.t)}</h3>${r.note ? `<p class="mute">${esc(r.note)}</p>` : ''}${rows.length > CAP ? `<p class="mute">Showing the first ${CAP} of ${rows.length} rows. Download Excel for all of them.</p>` : ''}
      ${rows.length ? `<div class="tw"><table><thead><tr>${cols.map(x => `<th class="${x.num ? 'num' : ''}">${esc(x.t)}</th>`).join('')}</tr></thead><tbody>${shown.map(x => line(x)).join('')}${r.total ? line(r.total, true) : ''}</tbody></table></div>` : '<p class="mute">Nothing matches these filters.</p>'}</div>`;
    $('#rout').onclick = e => { const tr = e.target.closest('tr[data-h]'); if (tr) go(tr.dataset.h); };
    $('#rxl').disabled = false;
  };
  on3('rgen', async () => {
    const c = RPT.cur, f = RPT.f[c.id] = rptFilterVals(c); $('#rxl').disabled = true; $('#rout').innerHTML = '<p class="mute">Loading...</p>';
    try { RPT.res = await c.run(f); show(); } catch (e) { $('#rout').innerHTML = ''; throw e; }
  });
  on3('rxl', async () => {
    const r = RPT.res, c = RPT.cur; if (!r) return; const btn = $('#rxl'); btn.disabled = true; const was = btn.textContent; btn.textContent = 'Preparing...';
    try {
      let rows = r.rows; if (r.full) rows = await r.full();
      const cols = r.cols, f = RPT.f[c.id] || {}, fl = (c.filters || []).map(x => { const v = f[x.id]; if (v === '' || v == null || v === false) return null; const o = x.type === 'select' ? (x.opts().find(p => String(p[0]) === String(v)) || [])[1] : v === true ? 'Yes' : v; return [x.t, o == null ? v : o]; }).filter(Boolean);
      const aoa = [[c.t], ['Generated', new Date().toLocaleString('en-IN')], ...fl, [], cols.map(x => x.t), ...rows.map(row => cols.map(x => row[x.k] == null ? '' : row[x.k])), ...(r.total ? [cols.map(x => r.total[x.k] == null ? '' : r.total[x.k])] : [])];
      const ws = XLSX.utils.aoa_to_sheet(aoa); ws['!cols'] = cols.map(x => ({ wch: Math.min(40, Math.max(10, x.t.length + 2, ...rows.slice(0, 200).map(row => String(row[x.k] == null ? '' : row[x.k]).length + 1))) }));
      const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, c.t.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31));
      XLSX.writeFile(wb, c.id + '_' + today() + '.xlsx');
    } finally { btn.disabled = false; btn.textContent = was; }
  });
  if (key && av.some(r => r.id === key)) { $('#rgen').click(); }
}
