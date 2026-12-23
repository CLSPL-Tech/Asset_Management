/* Procurement system - part 6: CAPEX budget by line item, OPEX component list, savings card.
   Uses helpers from po.js / po2.js / structure.js (sb, rpc, modal, mval, esc, poMoney0, poLoad, PO, PB, poFyLabel, poCan, confirmBox). */

/* ---------- CAPEX budget by line item ---------- */
/* One modal edits all lines of one project and financial year. The rows live in the array `rows`; every redraw rebuilds the table from it. */
async function poCapexLines(projId, fy, after) {
  await poLoad();
  const proj = PO.projects.find(p => p.id === projId) || {}, can_ = poCan('procurement', 'admin');
  const saved = await rpc('po_capex_status', { p_project: projId, p_fy: fy });
  let rows = (saved || []).map(l => ({ item_id: l.item_id || '', item_name: l.item_name, qty: Number(l.qty), amount: Number(l.amount), committed: Number(l.committed) || 0 }));
  const items = PO.items.filter(i => i.active);
  const total = () => rows.reduce((n, r) => n + (Number(r.amount) || 0), 0);
  const drawRows = () => {
    $('#cxb').innerHTML = rows.map((r, i) => {
      const left = (Number(r.amount) || 0) - r.committed;
      return `<tr><td><select data-i="${i}" data-f="item" ${can_ ? '' : 'disabled'}><option value="">Choose item...</option>${items.map(it => `<option value="${it.id}" ${it.id === r.item_id ? 'selected' : ''}>${esc(it.name)}${it.code ? ' (' + esc(it.code) + ')' : ''}</option>`).join('')}${r.item_id && !items.some(it => it.id === r.item_id) ? `<option value="${r.item_id}" selected>${esc(r.item_name)}</option>` : ''}</select></td>
        <td><input class="num" type="number" min="0" step="any" data-i="${i}" data-f="qty" value="${r.qty}" ${can_ ? '' : 'disabled'}></td>
        <td><input class="num" type="number" min="0" step="any" data-i="${i}" data-f="amount" value="${r.amount === 0 ? '' : r.amount}" ${can_ ? '' : 'disabled'}></td>
        <td class="num">${poMoney0(r.committed)}</td><td class="num ${left < 0 ? 'err' : ''}">${poMoney0(left)}</td>
        <td>${can_ ? `<button class="btn red sm" data-del="${i}" aria-label="Remove line">Remove</button>` : ''}</td></tr>`;
    }).join('') || '<tr><td colspan="6" class="mute">No lines yet. Add the items planned for this project.</td></tr>';
    $('#cxt').textContent = poMoney0(total());
  };
  modal({
    title: `CAPEX lines, ${proj.name || ''} (FY ${poFyLabel(fy)})`, wide: true, save: 'Save lines', after,
    body: `<p class="mute" style="margin-top:0">Amount is the planned spend on the item for the year, before GST. The project's CAPEX budget for the year becomes the total of these lines. Committed is the latest issued CAPEX orders that name the item.</p>
      <div class="tw"><table><thead><tr><th>Item</th><th class="num">Qty</th><th class="num">Amount (Rs.)</th><th class="num">Committed</th><th class="num">Left</th><th></th></tr></thead><tbody id="cxb"></tbody>
      <tfoot><tr><td><b>Total CAPEX budget</b></td><td></td><td class="num"><b id="cxt"></b></td><td></td><td></td><td></td></tr></tfoot></table></div>
      ${can_ ? '<button class="btn sec" id="cxadd" type="button">+ Add line</button>' : ''}`,
    init: () => {
      drawRows();
      const add = $('#cxadd'); if (add) add.onclick = () => { rows.push({ item_id: '', item_name: '', qty: 1, amount: 0, committed: 0 }); drawRows(); };
      const body = $('#cxb');
      body.onchange = e => {   // one listener for every input and select in the table (event delegation)
        const el = e.target.closest('[data-f]'); if (!el) return; const r = rows[Number(el.dataset.i)];
        if (el.dataset.f === 'item') { const it = items.find(x => x.id === el.value); r.item_id = el.value; r.item_name = it ? it.name : ''; }
        else r[el.dataset.f] = Number(el.value) || 0;
        drawRows();
      };
      body.onclick = e => { const d = e.target.closest('[data-del]'); if (d) { rows.splice(Number(d.dataset.del), 1); drawRows(); } };
    },
    onSave: can_ ? async () => {
      if (rows.some(r => !r.item_id)) throw new Error('Choose an item on every line, or remove the empty line.');
      const ids = rows.map(r => r.item_id); if (new Set(ids).size !== ids.length) throw new Error('An item appears on two lines. Combine them into one line.');
      await rpc('po_capex_save', { p_project: projId, p_fy: fy, p_lines: rows.map(r => ({ item_id: r.item_id, item_name: r.item_name, qty: r.qty, amount: r.amount })) });
      toast('CAPEX lines saved');
    } : null
  });
}

/* ---------- OPEX components (names only) ---------- */
async function poOpexCard(box, can_) {
  const { data, error } = await sb.from('po_opex_components').select('*').order('sort_no'); if (error) { box.innerHTML = '<p class="err" style="display:block">' + esc(error.message) + '</p>'; return; }
  const list = data || [];
  const group = k => list.filter(c => c.kind === k);
  const rowH = c => `<tr class="${c.active ? '' : 'off'}"><td>${esc(c.name)}</td><td>${c.active ? '' : '<span class="mute">Hidden</span>'}</td><td class="num">${can_ ? `<button class="btn sec sm" data-oe="${c.id}">Edit</button>` : ''}</td></tr>`;
  box.innerHTML = `<div class="ph"><h3 style="margin:0">OPEX components</h3><div class="pa">${can_ ? '<button class="btn" id="oeadd">+ Add component</button>' : ''}</div></div>
    <p class="mute">The expense heads used to plan and group OPEX. Only the names are kept here; amounts are not entered yet.</p>
    ${['Fixed', 'Variable'].map(k => `<h4>${k} cost</h4><div class="tw"><table><tbody>${group(k).map(rowH).join('') || '<tr><td class="mute">None</td></tr>'}</tbody></table></div>`).join('')}`;
  const form = c => modal({
    title: c ? 'Edit component' : 'Add component', save: 'Save', after: () => poOpexCard(box, can_),
    body: `<label>Name *</label><input id="oen" value="${esc(c ? c.name : '')}"><label>Type</label><select id="oek"><option ${!c || c.kind === 'Fixed' ? 'selected' : ''}>Fixed</option><option ${c && c.kind === 'Variable' ? 'selected' : ''}>Variable</option></select>
      ${c ? `<label class="chk"><input type="checkbox" id="oea" ${c.active ? 'checked' : ''}> Show in lists</label>` : ''}`,
    onSave: async () => { await rpc('po_opex_save', { p_id: c ? c.id : null, p_name: mval('oen'), p_kind: mval('oek'), p_active: c ? $('#oea').checked : true }); toast('Saved'); }
  });
  const add = $('#oeadd'); if (add) add.onclick = () => form(null);
  box.onclick = e => { const b = e.target.closest('[data-oe]'); if (b) form(list.find(x => x.id === b.dataset.oe)); };
}

/* ---------- Dashboard: money saved by comparing quotes ---------- */
const poSavedHtml = sv => {
  const n = sv ? Number(sv.saved) || 0 : 0;
  if (!sv || !Number(sv.items)) return '<div class="card"><h3 style="margin:0 0 4px">Saved by comparing quotes</h3><p class="mute" style="margin:0">Nothing yet. This fills in once an RFQ with two or more vendor quotes is awarded.</p></div>';
  return `<div class="card"><div class="stats"><div class="stat"><b>${poShort(n)}</b><span>Saved by comparing quotes</span></div><div class="stat"><b>${Number(sv.items)}</b><span>Items compared</span></div><div class="stat"><b>${Number(sv.rfqs)}</b><span>RFQs</span></div></div>
    <p class="mute" style="margin:8px 0 0">For each awarded item quoted by two or more vendors: the highest quote less the awarded quote, times the quantity.</p></div>`;
};

/* ---------- OPEX budget by expense component (yearly amount per component) ---------- */
async function poOpexLines(projId, fy, after) {
  await poLoad();
  const proj = PO.projects.find(p => p.id === projId) || {}, can_ = poCan('procurement', 'admin');
  const rows = (await rpc('po_opex_lines_get', { p_project: projId, p_fy: fy })).map(r => ({ ...r, amount: Number(r.amount) || 0 }));
  const budget = Number(await rpc('po_opex_budget_total', { p_project: projId, p_fy: fy })) || 0;   // the yearly OPEX budget already set
  const sum = k => rows.filter(r => !k || r.kind === k).reduce((n, r) => n + r.amount, 0);
  const section = k => `<h4>${k} cost</h4><div class="tw"><table><tbody>${rows.map((r, i) => r.kind !== k ? '' : `<tr><td>${esc(r.name)}</td><td style="width:180px"><input class="num" type="number" min="0" step="any" data-i="${i}" value="${r.amount || ''}" ${can_ ? '' : 'disabled'}></td></tr>`).join('')}</tbody></table></div>`;
  modal({
    title: `OPEX by expense line, ${proj.name || ''} (FY ${poFyLabel(fy)})`, wide: true, save: 'Save lines', after,
    body: `<p class="mute" style="margin-top:0">${budget > 0 ? 'Divide the yearly OPEX budget between the expense lines, before GST. What is left to assign is shown below. The lines cannot add up to more than the budget.' : 'No OPEX budget is set for this year yet, so the total of the lines you enter becomes the budget.'} Orders are not yet tagged to a component, so spend against each line is not shown yet.</p>
      <div class="stats"><div class="stat"><b>${budget > 0 ? poMoney0(budget) : 'Not set'}</b><span>OPEX budget for the year</span></div><div class="stat"><b id="oxt"></b><span>Assigned to lines</span></div><div class="stat"><b id="oxl"></b><span id="oxll">Left to assign</span></div></div>
      ${section('Fixed')}${section('Variable')}
      <p class="mute">Fixed <span id="oxf"></span>, Variable <span id="oxv"></span></p>`,
    init: () => {
      const show = () => {
        $('#oxt').textContent = poMoney0(sum()); $('#oxf').textContent = poMoney0(sum('Fixed')); $('#oxv').textContent = poMoney0(sum('Variable'));
        const left = budget - sum();   // can go negative when the lines are more than the budget
        $('#oxl').textContent = budget > 0 ? poMoney0(left) : '-'; $('#oxl').style.color = budget > 0 && left < 0 ? '#be123c' : '';
        $('#oxll').textContent = budget > 0 && left < 0 ? 'Over the budget by ' + poMoney0(-left) : 'Left to assign';
      };
      show();
      document.querySelectorAll('input[data-i]').forEach(inp => { inp.oninput = () => { rows[Number(inp.dataset.i)].amount = Number(inp.value) || 0; show(); }; });
    },
    onSave: can_ ? async () => { if (budget > 0 && sum() > budget) throw new Error('The lines add up to Rs. ' + poMoney0(sum()) + ', more than the OPEX budget of Rs. ' + poMoney0(budget) + '. Reduce the lines first.'); await rpc('po_opex_lines_save', { p_project: projId, p_fy: fy, p_lines: rows.map(r => ({ component_id: r.component_id, amount: r.amount })) }); toast('OPEX lines saved'); } : null
  });
}

/* ---------- Budget page tabs: CAPEX and OPEX by line item, with charts ---------- */
/* kind is 'capex' or 'opex'; b is the budget summary the page already loaded; reload redraws the page after a lines window is saved.
   Each chart is built from a plain array: group the rows into a Map, turn it into an array, sort it, cut it to the top few, then pass it to hbars() / donut(). */
const pbSum = (arr, f) => arr.reduce((n, x) => n + (Number(f(x)) || 0), 0);
function pbGroup(rows, keyOf, init, add) {   // group an array by a key into [{...}] using a Map
  const m = new Map();
  rows.forEach(r => { const k = keyOf(r); if (!m.has(k)) m.set(k, init(r)); add(m.get(k), r); });
  return [...m.values()];
}
async function poBudgetLineTab(kind, b, reload) {
  const box = $('#bres'), fy = PB.fy, can_ = poCan('procurement', 'admin');
  const scope = PB.proj ? ' for this project' : ' across all projects';
  if (kind === 'capex') {
    const rows = ((await rpc('po_capex_all', { p_fy: fy, p_project: PB.proj || null })) || []).map(r => ({ ...r, qty: Number(r.qty) || 0, amount: Number(r.amount) || 0, committed: Number(r.committed) || 0 }));
    if (!$('#bres')) return;
    if (!rows.length) { box.innerHTML = `<div class="card"><h3 style="margin-top:0">CAPEX by line item</h3><p class="mute">No CAPEX lines are set${scope} for FY ${esc(poFyLabel(fy))}. On the Overview tab, press Lines next to a project's CAPEX budget to add the items planned.</p></div>`; return; }
    const bud = pbSum(rows, r => r.amount), com = pbSum(rows, r => r.committed);
    const items = pbGroup(rows, r => r.item_name.toLowerCase(), r => ({ name: r.item_name, bud: 0, com: 0 }), (o, r) => { o.bud += r.amount; o.com += r.committed; }).sort((x, y) => y.bud - x.bud);
    const projs = pbGroup(rows, r => r.project_id, r => ({ id: r.project_id, name: r.project, bud: 0, com: 0 }), (o, r) => { o.bud += r.amount; o.com += r.committed; }).sort((x, y) => y.bud - x.bud);
    const top = items.slice(0, 12);
    const pie = projs.slice(0, 7).map((p, i) => [p.name, p.bud, PALETTE[i % PALETTE.length]]);
    if (projs.length > 7) pie.push(['Other projects', pbSum(projs.slice(7), p => p.bud), C_GREY]);
    box.innerHTML = `<div class="stats"><div class="stat"><b>${poShort(bud)}</b><span>CAPEX budget on lines</span></div><div class="stat"><b>${poShort(com)}</b><span>Committed on these items</span></div><div class="stat"><b>${poShort(bud - com)}</b><span>Left</span></div><div class="stat"><b>${rows.length}</b><span>Line items</span></div></div>
      <div class="dgrid"><div class="card"><h3 style="margin-top:0">Budget and committed, by item${items.length > top.length ? ' (top ' + top.length + ')' : ''}</h3>${hbars(top.map(o => ({ label: o.name, segs: [[Math.min(o.com, o.bud), o.com > o.bud ? C_BAD : C_OK, 'Committed'], [Math.max(0, o.bud - o.com), C_GREY, 'Left']], note: poShort(o.bud) })))}<p class="mute">Bar is the item budget. Red means committed is more than the budget.</p></div>
      <div class="card"><h3 style="margin-top:0">Budget share, by project</h3>${donut(pie, poShort(bud), 'budget', poShort)}</div></div>
      <div class="card"><h3 style="margin-top:0">CAPEX lines, FY ${esc(poFyLabel(fy))}</h3><div class="tw"><table><thead><tr><th>Project</th><th>Item</th><th class="num">Qty</th><th class="num">Budget</th><th class="num">Committed</th><th class="num">Left</th><th class="num">Used</th><th></th></tr></thead><tbody>${rows.map(r => { const left = r.amount - r.committed, used = r.amount > 0 ? Math.round(100 * r.committed / r.amount) : 0;
        return `<tr><td>${esc(r.project)}</td><td>${esc(r.item_name)}</td><td class="num">${r.qty}</td><td class="num">${poMoney0(r.amount)}</td><td class="num">${poMoney0(r.committed)}</td><td class="num${left < 0 ? ' err' : ''}">${poMoney0(left)}</td><td class="num"><span${pbCls(used, r.amount > 0)}>${r.amount > 0 ? used + '%' : '-'}</span></td><td>${can_ ? `<button class="btn sec sm" data-bl="${r.project_id}">Edit lines</button>` : ''}</td></tr>`; }).join('')}</tbody></table></div>
        <p class="mute">Committed is the latest issued CAPEX orders that name the item, before GST, dated inside the year.</p></div>`;
    box.querySelectorAll('[data-bl]').forEach(x => x.onclick = () => poCapexLines(x.dataset.bl, fy, reload).catch(fail));
    return;
  }
  /* OPEX */
  const rows = ((await rpc('po_opex_all', { p_fy: fy, p_project: PB.proj || null })) || []).map(r => ({ ...r, amount: Number(r.amount) || 0 }));
  if (!$('#bres')) return;
  const budget = pbSum((b.rows || []).filter(r => r.et === 'OPEX'), r => r.budget_year);   // the yearly OPEX budget already set, from the summary the page loaded
  if (!rows.length) { box.innerHTML = `<div class="card"><h3 style="margin-top:0">OPEX by expense line</h3><p class="mute">No OPEX lines are set${scope} for FY ${esc(poFyLabel(fy))}${budget > 0 ? '. The OPEX budget is ' + poShort(budget) + '; divide it between the expense lines with Lines on the Overview tab.' : '. Set the OPEX budget first, then divide it with Lines on the Overview tab.'}</p></div>`; return; }
  const asg = pbSum(rows, r => r.amount), fixed = pbSum(rows.filter(r => r.kind === 'Fixed'), r => r.amount), vari = asg - fixed;
  const comps = pbGroup(rows, r => r.component, r => ({ name: r.component, kind: r.kind, amt: 0 }), (o, r) => { o.amt += r.amount; }).sort((x, y) => y.amt - x.amt);
  const projs = pbGroup(rows, r => r.project_id, r => ({ id: r.project_id, name: r.project, asg: 0 }), (o, r) => { o.asg += r.amount; }).sort((x, y) => y.asg - x.asg);
  const bud = new Map((b.rows || []).filter(r => r.et === 'OPEX').map(r => [r.project_id, Number(r.budget_year) || 0]));   // project id to its yearly OPEX budget
  box.innerHTML = `<div class="stats"><div class="stat"><b>${budget > 0 ? poShort(budget) : 'Not set'}</b><span>OPEX budget for the year</span></div><div class="stat"><b>${poShort(asg)}</b><span>Assigned to lines</span></div><div class="stat"><b>${budget > 0 ? poShort(budget - asg) : '-'}</b><span>${budget > 0 && budget - asg < 0 ? 'Over the budget' : 'Left to assign'}</span></div><div class="stat"><b>${comps.length}</b><span>Expense lines in use</span></div></div>
    <div class="dgrid"><div class="card"><h3 style="margin-top:0">Assigned, by expense line${comps.length > 12 ? ' (top 12)' : ''}</h3>${hbars(comps.slice(0, 12).map(o => ({ label: o.name, segs: [[o.amt, o.kind === 'Fixed' ? C_BLUE : C_PUR, o.kind]], note: poShort(o.amt) })))}<p class="mute">Orange is a fixed cost, purple a variable cost.</p></div>
    <div><div class="card"><h3 style="margin-top:0">Fixed and variable cost</h3>${donut([['Fixed', fixed, C_BLUE], ['Variable', vari, C_PUR]], poShort(asg), 'assigned', poShort)}</div>
    <div class="card"><h3 style="margin-top:0">Budget assigned, by project</h3>${hbars(projs.slice(0, 8).map(p => { const t = bud.get(p.id) || 0; return { label: p.name, segs: [[Math.min(p.asg, t || p.asg), p.asg > t && t > 0 ? C_BAD : C_OK, 'Assigned'], [Math.max(0, t - p.asg), C_GREY, 'Left to assign']], note: t ? poShort(t) : 'no budget' }; }))}</div></div></div>
    <div class="card"><h3 style="margin-top:0">OPEX lines, FY ${esc(poFyLabel(fy))}</h3><div class="tw"><table><thead><tr><th>Project</th><th>Expense line</th><th>Kind</th><th class="num">Amount</th><th class="num">Share of assigned</th><th></th></tr></thead><tbody>${rows.map(r => `<tr><td>${esc(r.project)}</td><td>${esc(r.component)}</td><td>${esc(r.kind)}</td><td class="num">${poMoney0(r.amount)}</td><td class="num">${asg ? Math.round(100 * r.amount / asg) + '%' : '-'}</td><td>${can_ ? `<button class="btn sec sm" data-bo="${r.project_id}">Edit lines</button>` : ''}</td></tr>`).join('')}</tbody></table></div>
      <p class="mute">Orders are not yet tagged to an expense line, so spend against each line is not shown yet.</p></div>`;
  box.querySelectorAll('[data-bo]').forEach(x => x.onclick = () => poOpexLines(x.dataset.bo, fy, reload).catch(fail));
}
