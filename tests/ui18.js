const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const { check, finish } = require('./lib');
const BASE = 'http://localhost:8731/';
const DOC = 'aaaaaaaa-0000-0000-0000-000000000001', PODOC = 'aaaaaaaa-0000-0000-0000-000000000002';
const MODE = process.argv[2] || 'admin';
const full = {v:2,c:2,e:2,x:2}, none = {v:0,c:0,e:0,x:0};
const mods = ['indent','rfq','procure','receive','pay','install','discard','handover','inventory','mto','budget','reports','masters','users','asset'];
const permsAdmin = Object.fromEntries(mods.map(m=>[m,full]));
const permsReq = Object.fromEntries(mods.map(m=>[m,none])); permsReq.indent={v:1,c:1,e:1,x:0}; permsReq.rfq={v:2,c:0,e:0,x:0}; permsReq.reports={v:2,c:0,e:0,x:0};
const fake = `
window.__calls = [];
window.__fx = ${JSON.stringify({
  profiles: [{ id: 'u1', role: MODE==='admin' ? 'procurement' : 'pending', full_name: 'Tester', email: 't@x.in', blocked: false }],
  po_roles: [{ user_id: 'u1', role: MODE==='admin' ? 'admin' : 'user', default_project_id: null }],
  acc_roles: [{name:'Admin',builtin:true,po_level:'admin',asset_level:'procurement',perms:permsAdmin},{name:'Requester',builtin:true,po_level:'user',asset_level:'pending',perms:permsReq},{name:'Custom one',builtin:false,po_level:'user',asset_level:'pending',perms:permsReq}],
  po_indents: [{ id: 'in1', indent_no: 'IND-1', status: 'draft', project_id: 'p1', title: 'Laptop', requested_by_name: 'Tester', requested_by: 'u1', indent_type: 'WRF', cost_center: 'OLD CC', project_manager: 'PM Person', expense_type: 'CAPEX', needed_by: '2026-12-30', created_at: '2026-12-01T00:00:00Z' }],
  po_indent_items: [{ id: 'ii1', indent_id: 'in1', item_name: 'Laptop', qty: 1, est_rate: 50000, unit: 'NO' }],
  po_rfqs: [{ id: 'r1', rfq_no: 'RFQ-1', status: 'open', title: 'T', project_id: 'p1', created_at: '2026-12-01T00:00:00Z' }, { id: 'r2', rfq_no: 'RFQ-2', status: 'draft', title: 'U', project_id: 'p1', created_at: '2026-12-02T00:00:00Z' }],
  po_invoices: [{ id: 'i1', inv_no: 'INV-1', base_no: 'WO20', kind: 'bill', status: 'paid', total: 12000, created_at: '2026-12-01T00:00:00Z' }, { id: 'i2', inv_no: 'INV-2', base_no: 'WO20', kind: 'bill', status: 'draft', total: 3000, created_at: '2026-12-02T00:00:00Z' }],
  po_invoices: [{ id: 'i3', inv_no: 'INV-3', base_no: 'WO20', kind: 'bill', status: 'approved', total: 5000, created_at: '2026-12-02T00:00:00Z' }, { id: 'i4', inv_no: 'INV-4', base_no: 'WO20', kind: 'bill', status: 'approved', handed_at: '2026-12-03T00:00:00Z', handed_by_name: 'Tester', total: 7000, created_at: '2026-12-02T00:00:00Z' }, { id: 'i5', inv_no: 'INV-5', base_no: 'WO20', kind: 'bill', status: 'part_paid', handed_at: '2026-12-03T00:00:00Z', handed_by_name: 'Tester', total: 9000, created_at: '2026-12-02T00:00:00Z' }, { id: 'i1', inv_no: 'INV-1', base_no: 'WO20', kind: 'bill', status: 'paid', total: 12000, created_at: '2026-12-01T00:00:00Z' }],
  po_mtos: [{ id: 'm1', mto_no: 'MTO-0001', status: 'draft', from_property: 'p1', to_property: 'p1', created_by: 'u1', created_by_name: 'Tester', po_mto_lines: [{asset_id:null},{asset_id:'as1'}] }],
  po_mto_lines: [{ id: 'l1', mto_id: 'm1', item_id: 'it1', qty: 5, asset_id: null }, { id: 'l2', mto_id: 'm1', item_id: null, qty: 1, asset_id: 'as1' }],
  po_items: [{ id: 'it1', name: 'Cement', unit: 'bag', active: true, is_asset: false, code: 'C1', category: 'x', gst: 18 }],
  po_stock: [{ property_id: 'p1', item_id: 'it1', qty: 80 }],
  assets: [{ id: 'as1', tag_no: 12, item_type: 'Chair', property_id: 'p1', room_id: null, in_store: true, active: true }],
  po_discards: [], properties: [{id:'p1',name:'Proj',active:true,code:'P'}], rooms: [{id:'r1',property_id:'p1',name:'Room 1',active:true}], floors: [], room_types: [], 
  po_settings: [{key:'email_mode',value:'test'},{key:'email_test_from',value:'t@x.com'},{key:'email_test_inbox',value:'in@x.com'}],
  po_projects: [{ id: 'p1', name: 'Proj', code: 'P', active: true }],
  po_vendors: [{ id: 'v1', name: 'Vendor One', active: true }],
  po_doc_list: [
    { id: DOC, base_no: 'WO20', doc_type: 'WO', vendor_name: 'Vendor One', status: 'issued' },
    { id: PODOC, base_no: 'PO7', doc_type: 'PO', vendor_name: 'Vendor One', status: 'issued' }],
  po_documents: [{ id: DOC, gst_mode: 'none', import_note: null }, { id: PODOC, gst_mode: 'gst', import_note: null }],
})};
window.__rpc = ${JSON.stringify({
  acc_me: MODE==='admin' ? {role:'Admin',perms:permsAdmin,projects:null} : {role:'Site requester',perms:permsReq,projects:['p1']},
  acc_users: [{id:'u1',email:'t@x.in',full_name:'Tester',blocked:false,acc_role:'Admin',proj_ids:null,asset_role:'procurement',po_role:'admin'},{id:'u2',email:'b@x.in',full_name:'Bee Limited',blocked:false,acc_role:'Requester',proj_ids:['p1'],asset_role:'pending',po_role:'user'},{id:'u3',email:'n@x.in',full_name:'New Person',blocked:false,acc_role:null,proj_ids:null,asset_role:'pending',po_role:null}],
  po_sign_ins: [],
  email_pass_status: { test: true, live: false },
  ra_prepare: { doc_type: 'WO', gst_mode: 'none', terms: { retention_pct: 5, mobil_pct: 0, own: true }, ra_no: 1,
    adv: { advance: 275000, recovered: 0, ordered: 291125, billed_before: 0 },
    lines: [{ item_key: 'Lot A', item_name: 'Lot A', unit: 'nos', qty_ordered: 10, rate: 20000, gst: 0, prev_qty: 0, recv_qty: 10 },
            { item_key: 'Lot B', item_name: 'Lot B', unit: 'nos', qty_ordered: 1, rate: 91125, gst: 0, prev_qty: 0, recv_qty: 1 }] },
  po_match_WO20: { document_id: DOC, ordered: 291125, received: 291125, invoiced: 0, advance: 275000, paid: 275000, tolerance_pct: 2, recv_taxable: 291125, recv_gst: 0, inv_taxable: 0, inv_gst: 0, adv_recovered: 0, adv_left: 275000, unbilled_taxable: 291125, unbilled_gst: 0, balance_to_pay: 0, flags: [] },
  po_match_PO7: { document_id: PODOC, ordered: 118000, received: 70800, invoiced: 0, advance: 50000, paid: 50000, tolerance_pct: 2, recv_taxable: 60000, recv_gst: 10800, inv_taxable: 0, inv_gst: 0, adv_recovered: 0, adv_left: 50000, unbilled_taxable: 60000, unbilled_gst: 10800, balance_to_pay: 0, flags: [] },
})};
function mk(table){ const st={filters:[],rng:null,single:false};
  const b=new Proxy({}, {get(_,k){
    if(k==='then'){ return (res,rej)=>{ let rows=(window.__fx[table]||[]).filter(r=>st.filters.every(([c,v])=>r[c]===v)); if(st.rng) rows=rows.slice(st.rng[0],st.rng[1]+1); const out=st.single?{data:rows[0]||null,error:null}:{data:rows,error:null}; res(out); }; }
    return (...a)=>{ if(k==='eq') st.filters.push([a[0],a[1]]); if(k==='range') st.rng=a; if(k==='maybeSingle'||k==='single') st.single=true; if(['insert','update','delete','upsert'].includes(k)) window.__calls.push({w:table+'.'+k,a}); return b; };
  }}); return b; }
window.__rpc0 = (n,a)=>window.__sbc.__rpc0b(n,a); window.supabase = { createClient: () => (window.__sbc = {
  auth: { getSession: async()=>({data:{session:{user:{id:'u1'}}}}), getUser: async()=>({data:{user:{id:'u1'}}}), signOut: async()=>({}), onAuthStateChange: ()=>({data:{subscription:{unsubscribe(){}}}}) },
  from: mk,
  functions: { invoke: async (n,o)=>{ window.__calls.push({w:'fn.'+n,a:o.body}); const r=window.__fnres; if(r==='throw') return {data:null,error:{message:'x'}}; return {data:r,error:null}; } },
  rpc: (name,args)=>{ if(name==='audit_report'){ const ch=new Proxy({},{get(_,k){ if(k==='then') return (res)=>res({data:[{property_id:'p1',room_id:'r1',room_name:'Room 1',total:10,audited:4,in_store:false}],error:null}); return ()=>ch; }}); return ch; } return window.__rpc0(name,args); }, __rpc0b: async (name,args)=>{ window.__calls.push({w:'rpc.'+name,a:args}); let k=name; if(name==='po_match') k='po_match_'+args.p_base; const v=window.__rpc[k]; if(name==='invoice_save_ra'||name==='invoice_save') return {data:'new-id',error:null}; return {data:v===undefined?null:v,error:null}; },
  channel: ()=>({on(){return this;},subscribe(){return this;}}), removeChannel(){},
}) };
`;
(async () => {
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
  const errs = []; page.on('pageerror', e => errs.push('pageerror ' + e.message + ' @ ' + String(e.stack).split('\n').slice(1,3).join(' | '))); page.on('console', m => { if (m.type() === 'error') errs.push('console ' + m.text()); });
  await page.route('**/*', r => { const u = r.request().url(); if (u.startsWith(BASE)) return r.continue();
    if (u.includes('supabase-js')) return r.fulfill({ contentType: 'application/javascript', body: fake });
    if (u.includes('.supabase.co')) return r.fulfill({ contentType: 'application/json', body: '[]' });
    return r.fulfill({ contentType: 'application/javascript', body: '' }); });
  await page.goto(BASE + 'index.html'); await page.waitForTimeout(1500);
  const go = async h => { await page.evaluate(x => { location.hash = x; }, h); await page.waitForTimeout(1200); };
  const txt = async (sel='#view', n=500) => (await page.$eval(sel, e => e.innerText)).slice(0, n).replace(/\n+/g, ' | ');
  const calls = async w => JSON.stringify(await page.evaluate(w => window.__calls.filter(c => c.w === w), w));
  console.log('NAV groups:', await page.$$eval('#hgroups .tg', e => e.map(x => x.textContent.trim()).join(' / ')));
  for (const g of await page.$$('#hgroups .tg')) { }
  console.log('NAV panels:', await page.$$eval('#side .tp', e => e.map(p => [...p.querySelectorAll('a[data-v]')].map(a => a.textContent.trim()).join(',')).join(' || ')));
  await page.evaluate(() => {
    window.__rpc.po_budget_summary={fy:2026,fy_label:'2026-27',current:true,month_no:8,totals:[{et:'CAPEX',budget_year:1e7,committed_year:6e6,actual_year:3e6,budget_ytd:5e6,committed_ytd:6e6,actual_ytd:3e6,budget_mtd:1e6,committed_mtd:1e6,actual_mtd:0},{et:'OPEX',budget_year:4e6,committed_year:1e6,actual_year:5e5,budget_ytd:2e6,committed_ytd:1e6,actual_ytd:5e5,budget_mtd:0,committed_mtd:0,actual_mtd:0}],rows:[{project_id:'p1',name:'Alpha',et:'CAPEX',budget_year:1e7,committed_year:6e6,actual_year:3e6},{project_id:'p1',name:'Alpha',et:'OPEX',budget_year:4e6,committed_year:1e6,actual_year:5e5},{project_id:'p2',name:'Beta',et:'CAPEX',budget_year:2e6,committed_year:3e6,actual_year:0}]};
    window.__rpc.po_budget_trend={fy_label:'2026-27',month_no:8,current:true,rows:[1,2,3,4,5,6,7,8,9,10,11,12].map(n=>({n,et:n%2?'CAPEX':'OPEX',budget:1e6,committed:n<=8?n*3e5:0,actual:n<=8?n*1e5:0}))}; });
  await go('#/po/budget'); await page.waitForTimeout(1200);
  console.log('BUDGET groups:', await page.$$eval('details.dgr', e => e.map(d => d.querySelector('summary b').textContent + (d.open ? ' [open]' : ' [closed]')).join(' | ')), '| cards:', await page.$$eval('#bres .card h3', e => e.map(x=>x.textContent.slice(0,30)).join(' / ')));
  await page.screenshot({ path: (require('os').tmpdir()+'/p11_budget.png'), fullPage: true });
  await page.selectOption('#bpr', { index: 1 }).catch(()=>{}); await page.waitForTimeout(600);
  console.log('after project pick:', await page.$$eval('details.dgr', e => e.map(d => d.open).join(',')), await page.$eval('#bpr', e=>e.value));
  await page.evaluate(() => { window.__rpc.asset_summary={total:12,working:12,repairable:0,damaged:0,audited:4,cost:0,warranty_90:0,unassigned:{total:0,cost:0,working:0,repairable:0,damaged:0},by_item:[{item_type:'Chair',total:8,working:8,repairable:0,damaged:0},{item_type:'Table',total:4,working:4,repairable:0,damaged:0}],by_property:[{id:'p1',name:'Alpha',total:12,working:12,repairable:0,damaged:0,audited:4}],matrix:[{property_id:'p1',item_type:'Chair',n:8},{property_id:'p1',item_type:'Table',n:4}]}; });
  await go('#/summary'); await page.waitForTimeout(1000);
  console.log('SUMMARY groups:', await page.$$eval('details.dgr', e => e.map(d => d.querySelector('summary b').textContent).join(' | ')), '| stats:', await page.$$eval('.stats .stat', e => e.length), '| donuts:', await page.$$eval('.grid2 .card h3', e => e.map(x=>x.textContent).join(' / ')));
  await page.click('details.dgr summary >> nth=2'); await page.waitForTimeout(300);
  console.log('table rows after open:', await page.$$eval('details[open] tr.clk', e => e.length));
  await page.screenshot({ path: (require('os').tmpdir()+'/p11_sum.png'), fullPage: true });
  check('budget page has collapsed groups', (await go('#/po/budget'), await page.$$eval('details.dgr', e => e.length)) >= 1);
  check('asset summary has five groups', (await go('#/summary'), await page.waitForTimeout(1500), await page.$$eval('details.dgr', e => e.length)) === 5);
  finish(errs);
  await browser.close();
})();
