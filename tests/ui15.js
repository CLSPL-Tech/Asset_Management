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
  await page.evaluate(() => { const V=(n,a)=>({name:n,amount:a}); window.__rpc.po_data_check=[]; window.__rpc.po_dashboard={spend:622600000,docs:340,vendors:48,projects:12,drafts:3,awaiting_issue:2,monthly:[{month:'2026-04',amount:12e7}],top_vendors:[V('A',2.1e8)],top_projects:[V('P',3e8)],high_value:[]};
    window.__rpc.po_dash_status={capex:5e8,opex:1e8,other_exp:0,quotation:1,order_pending:2,order_approval:0,cert_pending:3,pay_pending:4,delivery_pending:5,install_pending:6}; window.__rpc.po_dash_expense={by_project:[],by_year:[]};
    window.__rpc.po_budget_trend={fy_label:'2026-27',month_no:8,current:true,rows:[1,2,3,4,5,6,7,8,9,10,11,12].map(n=>({n,et:'CAPEX',budget:16666666,committed:n<=8?n*9e6:0,actual:n<=8?n*4e6:0}))}; });
  await page.evaluate(() => { window.__rpc.po_data_check=[{check:'Items with the same name (active)',count:220,detail:''},{check:'Documents with no items',count:48,detail:'A, B'},{check:'Steps with approvals on but nobody set (auto-approve)',count:9,detail:'Indent'},{check:'Invoices flagged by the 3-way match',count:1,detail:'X ra02'},{check:'Active projects with no code or no company GSTIN',count:23,detail:'P1'}]; });
  for (const [i, exp] of [[0,'#/po/masters/items'],[1,'#/po/docs'],[2,'#/po/flow'],[3,'#/po/invoices'],[4,'#/po/masters/projects']]) { await go('#/po/dash'); await go('#/po/check'); await page.waitForTimeout(500); const txt = await page.$$eval('.dccard', (c, k) => c.map(x => x.querySelector('.dct').textContent), 0); const idx = await page.$$eval('.dccard', (c) => c.map(x => x.dataset.go || 'none')); if (i === 0) console.log('cards:', JSON.stringify(idx)); }
  await go('#/po/dash'); await go('#/po/check'); await page.waitForTimeout(500); await page.click('.dccard >> nth=2'); await page.waitForTimeout(600); console.log('card click 3 ->', await page.evaluate(() => location.hash));
  await go('#/po/budget'); await go('#/po/dash'); await page.waitForTimeout(1500);
  console.log('legend:', await page.$$eval('.leg', e => e.map(x => x.textContent.trim().replace(/\s+/g,' ')).join(' || '))); await page.screenshot({ path: (require('os').tmpdir()+'/p6_dash.png') });
  await page.evaluate(() => { const V=(n,a)=>({name:n,amount:a});
    window.__rpc.po_dashboard={spend:622600000,docs:340,vendors:48,projects:12,drafts:3,awaiting_issue:2,concentration:61,monthly:[1,2,3,4,5,6,7,8].map(i=>({month:'2026-0'+i,amount:i*1e7})),top_vendors:[V('Ahuja',2.1e8),V('Bcim',1.3e8),V('Tata',6e7)],top_projects:[V('Alpha',3e8),V('Beta',2e8)],high_value:[]};
    window.__rpc.po_dash_status={capex:5e8,opex:1e8,other_exp:0,quotation:1,order_pending:2,order_approval:0,cert_pending:3,pay_pending:4,delivery_pending:5,install_pending:6};
    window.__rpc.po_dash_expense={by_project:[{name:'Alpha',capex:3e8,opex:1e8,other:0,total:4e8}],by_year:[{year:2026,capex:5e8,opex:1e8,other:0,total:6e8}]};
    window.__rpc.po_budget_trend={fy_label:'2026-27',month_no:8,current:true,rows:[1,2,3,4,5,6,7,8,9,10,11,12].map(n=>({n,et:n%2?'CAPEX':'OPEX',budget:1e7,committed:n<=8?n*4e6:0,actual:n<=8?n*2e6:0}))};
    window.__fx.po_doc_list=[{id:'d1',doc_no:'AHPLRSWO001',doc_type:'WO',project_id:'p1',project_name:'Alpha',vendor_id:'v1',vendor_name:'Ahuja',doc_date:'2026-11-02',expense_type:'CAPEX',status:'issued',grand_total:120000,subtotal:100000,impact:0,is_latest:true,narration:'x'},{id:'d2',doc_no:'AHPLRSPO002',doc_type:'PO',project_id:'p1',project_name:'Alpha',vendor_id:'v2',vendor_name:'Bcim',doc_date:'2026-12-02',expense_type:'OPEX',status:'approved',grand_total:50000,subtotal:42000,impact:0,is_latest:true}]; });
  await go('#/po/dash'); await page.waitForTimeout(1200);
  console.log('DASH groups:', await page.$$eval('details.dgr', e => e.map(d => d.querySelector('summary b').textContent + (d.open ? ' [open]' : ' [closed]') + ' :: ' + d.querySelector('summary .mute').textContent).join(' | ')));
  await page.screenshot({ path: (require('os').tmpdir()+'/p9_dash.png'), fullPage: true });
  await page.click('details.dgr summary >> nth=1'); await page.waitForTimeout(300); await page.screenshot({ path: (require('os').tmpdir()+'/p9_dash_open.png'), fullPage: true });
  console.log('nav Reports tab:', await page.$$eval('#hgroups .tg', e => e.map(x=>x.textContent.trim()).join('/')));
  await go('#/reports'); await page.waitForTimeout(800);
  console.log('REPORT select:', await page.$$eval('#rsel optgroup', g => g.map(x => x.label + ': ' + [...x.querySelectorAll('option')].map(o => o.textContent).join('; ')).join(' || ')));
  console.log('REPORT filters:', await page.$$eval('#rfbox label', e => e.map(x=>x.textContent.trim()).join(', ')));
  await page.click('#rgen'); await page.waitForTimeout(1200); console.log('REG:', (await page.$eval('#rout', e => e.innerText)).replace(/\n+/g,' | ').slice(0, 300), '| xl enabled:', await page.$eval('#rxl', e => !e.disabled));
  await page.screenshot({ path: (require('os').tmpdir()+'/p9_rep.png') });
  const dl = page.waitForEvent('download', { timeout: 8000 }).catch(e => null); await page.evaluate(() => { window.XLSX = window.XLSX || null; });
  for (const k of ['po_spend','po_budget','po_check','a_audit_project','a_audit_room','a_register','a_warranty','po_stock','po_invoices','po_indents','po_rfqs']) { await go('#/reports/' + k); await page.waitForTimeout(900); const t = (await page.$eval('#rout', e => e.innerText)).replace(/\n+/g,' | ').slice(0, 170); console.log(k, '->', t); }
  await go('#/report'); console.log('#/report ->', await page.evaluate(() => location.hash)); await go('#/areports/service'); console.log('#/areports/service ->', await page.evaluate(() => location.hash)); await go('#/po/reports'); console.log('#/po/reports ->', await page.evaluate(() => location.hash));
  await go('#/users'); console.log('USERS left:', await page.$$eval('.setnav .sni, .setnav .sntitle', e => e.map(x => x.textContent.trim() + (x.classList.contains('on') ? '*' : '')).join(' | ')), '| seg switch present:', await page.$$eval('.seg a[href="#/roles"]', e => e.length));
  await go('#/roles'); console.log('ROLES left:', await page.$$eval('.setnav .sni', e => e.map(x => x.textContent.trim() + (x.classList.contains('on') ? '*' : '')).join(' | ')));
  check('dashboard shows collapsed groups', (await go('#/po/dash'), await page.$$eval('details.dgr', e => e.length)) >= 3);
  await go('#/reports/po_spend'); check('reports dropdown lists many reports', await page.$$eval('#rsel option', e => e.length) >= 10);
  await page.click('#rgen'); await page.waitForTimeout(1200); check('Excel button enabled after generating', await page.$eval('#rxl', e => !e.disabled));
  finish(errs);
  await browser.close();
})();
