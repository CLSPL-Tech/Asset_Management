// Supabase Edge Function: approval-mail
// Called by a database trigger (through pg_net) when an approval request starts or moves to its next
// level. Emails that level's approvers a private link to approve.html. Deploy with "Verify JWT" OFF:
// the caller is the database, not a signed-in user, so this function checks the shared secret itself
// (the x-hook-secret header must match the Vault secret "appr_hook_secret"). It uses the same
// Test / Live sending account as the RFQ emails (PO settings > Email sending), port 465.
import { createClient } from 'npm:@supabase/supabase-js@2';
import nodemailer from 'npm:nodemailer@6.9.14';

const out = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });
// Test mode: the Test inbox holds a list of tester addresses. A message goes only to the tester it concerns (their own address, when it is in the list), otherwise to the first address.
const pickTest = (list: string, want?: string | null) => { const a = String(list || '').split(/[,;\s]+/).filter(Boolean), w = String(want || '').trim().toLowerCase(); return a.find((x) => x.toLowerCase() === w) || a[0] || ''; };

const okMail = (s: string) => /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(s);
const fromHeader = (name: string | null, addr: string) => (name ? `"${name.replace(/"/g, '')}" <${addr}>` : addr);
const rs = (n: unknown) => 'Rs. ' + Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });


// ---------- the order itself, so the approver can read all of it in the email ----------
// A "pack" is plain data: facts (label/value pairs), one optional table, totals, and notes.
// buildPack() fetches it; packHtml() and packText() turn the same pack into the HTML and text parts of the email.
const esc = (v: unknown) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const dt = (d: unknown) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d || '')); return m ? `${m[3]}-${m[2]}-${m[1]}` : String(d || ''); };
const num = (n: unknown) => Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
// An amount of 0 (or empty) means nobody has estimated it yet, so say that instead of showing a misleading "0".
const NOT_EST = 'Not estimated';
const amt = (n: unknown) => (Number(n || 0) ? rs(n) : NOT_EST);

type Pack = { title: string; facts: [string, string][]; cols?: string[]; rows?: string[][]; totals?: [string, string][]; notes?: [string, string][] };

// deno-lint-ignore no-explicit-any
export async function buildPack(admin: any, step: string, id: string): Promise<Pack | null> {
  if (!id) return null;
  const one = async (t: string, col = 'id') => (await admin.from(t).select('*').eq(col, id).maybeSingle()).data;
  const many = async (t: string, col: string, ord: string) => (await admin.from(t).select('*').eq(col, id).order(ord)).data || [];
  const nameOf = async (t: string, pid: string) => (pid ? (await admin.from(t).select('*').eq('id', pid).maybeSingle()).data : null);
  const keep = (a: [string, unknown][]) => a.filter(x => x[1] !== null && x[1] !== undefined && String(x[1]).trim() !== '').map(x => [x[0], String(x[1])] as [string, string]);
  if (step === 'indent') {
    const d = await one('po_indents'); if (!d) return null;
    const it = await many('po_indent_items', 'indent_id', 'line_no'); const pr = await nameOf('po_projects', d.project_id);
    let tot = 0; const rows = it.map((x: any) => { const a = Number(x.qty || 0) * Number(x.est_rate || 0); tot += a; return [String(x.line_no ?? ''), x.item_name + (x.description ? ' - ' + x.description : ''), x.unit || '', num(x.qty), Number(x.est_rate || 0) ? num(x.est_rate) : NOT_EST, num(x.gst), a ? num(a) : '-']; });
    return { title: 'Indent ' + d.indent_no, facts: keep([['Indent', d.indent_no], ['Title', d.title], ['Project', pr && pr.name], ['Type', d.indent_type], ['Expense type', d.expense_type], ['Needed by', dt(d.needed_by)], ['Requested by', d.requested_by_name], ['Budget', d.budget ? 'Rs. ' + num(d.budget) : '']]),
      cols: ['#', 'Item', 'Unit', 'Qty', 'Est. rate', 'GST %', 'Amount'], rows, totals: [['Estimated total (before GST)', tot ? 'Rs. ' + num(tot) : NOT_EST]], notes: keep([['Notes', d.notes]]) };
  }
  if (step === 'po') {
    const d = await one('po_documents'); if (!d) return null;
    const it = await many('po_doc_items', 'document_id', 'line_no'); const pr = await nameOf('po_projects', d.project_id); const ve = await nameOf('po_vendors', d.vendor_id);
    const rows = it.map((x: any) => [String(x.line_no ?? ''), x.item_name + (x.description ? ' - ' + x.description : ''), x.hsn || '', x.unit || '', num(x.qty), num(x.rate), num(x.gst), num(Number(x.qty || 0) * Number(x.rate || 0))]);
    const tt: [string, string][] = [['Sub total', 'Rs. ' + num(d.subtotal)]];
    if (Number(d.cgst)) tt.push(['CGST', 'Rs. ' + num(d.cgst)]); if (Number(d.sgst)) tt.push(['SGST', 'Rs. ' + num(d.sgst)]); if (Number(d.igst)) tt.push(['IGST', 'Rs. ' + num(d.igst)]);
    if (Number(d.round_off)) tt.push(['Round off', num(d.round_off)]); tt.push(['Grand total', 'Rs. ' + num(d.grand_total)]);
    return { title: d.doc_type + ' ' + d.base_no + (Number(d.amend_no) > 0 ? ' (amendment A' + d.amend_no + ')' : ''), facts: keep([['Number', d.base_no + (Number(d.amend_no) > 0 ? ' A' + d.amend_no : '')], ['Type', d.doc_type], ['Date', dt(d.doc_date)], ['Project', pr && pr.name], ['Company', pr && pr.company_name], ['Vendor', ve && ve.name], ['Vendor GSTIN', ve && ve.gstin], ['Vendor PAN', ve && ve.pan], ['Expense type', d.expense_type], ['Delivery / work place', d.delivery_place], ['Description', d.narration], ['Prepared by', d.prepared_by_name]]),
      cols: ['#', 'Item', 'HSN/SAC', 'Unit', 'Qty', 'Rate', 'GST %', 'Amount'], rows, totals: tt, notes: keep([['Payment terms', d.payment_terms], ['Lead / completion time', d.lead_time], ['Transportation', d.transportation], ['Loading', d.loading], ['Unloading', d.unloading], ['Warranty / DLP', d.warranty], ['Retention', d.retention], ['Additional terms', d.additional_terms], ['Change from previous version', Number(d.amend_no) > 0 ? 'Rs. ' + num(d.impact) : '']]) };
  }
  if (step === 'receipt') {
    const d = await one('po_receipts'); if (!d) return null; const it = await many('po_receipt_lines', 'receipt_id', 'item_name');
    return { title: 'Receipt ' + d.grn_no, facts: keep([['Receipt', d.grn_no], ['Against order', d.base_no], ['Received on', dt(d.received_date)], ['Entered by', d.created_by_name]]),
      cols: ['Item', 'Unit', 'Ordered', 'Received', 'Accepted', 'Note'], rows: it.map((x: any) => [x.item_name, x.unit || '', num(x.qty_ordered), num(x.qty_received), num(x.qty_accepted), x.note || '']), notes: keep([['Note', d.note]]) };
  }
  if (step === 'payment') {
    const d = await one('po_invoices'); if (!d) return null;
    return { title: (d.kind === 'ra' ? 'RA bill ' + (d.ra_no || '') : d.kind === 'final' ? 'Final certificate' : d.kind === 'advance' ? 'Advance' : 'Bill') + ' ' + d.inv_no,
      facts: keep([['Invoice number', d.inv_no], ['Kind', d.kind], ['Against order', d.base_no], ['Invoice date', dt(d.inv_date)], ['Entered by', d.created_by_name]]), totals: keep([['Taxable', 'Rs. ' + num(d.taxable)], ['GST', 'Rs. ' + num(d.gst)], ['Advance / mobilisation recovered', Number(d.mobil_amt) ? 'Rs. ' + num(d.mobil_amt) : ''], ['Retention held', Number(d.retention_amt) ? 'Rs. ' + num(d.retention_amt) : ''], ['Other deductions', Number(d.other_amt) ? 'Rs. ' + num(d.other_amt) : ''], ['Net payable', 'Rs. ' + num(d.total)]]), notes: keep([['Note', d.note]]) };
  }
  if (step === 'vendor') {
    const d = await one('po_vendors'); if (!d) return null;
    return { title: 'Vendor ' + d.name, facts: keep([['Name', d.name], ['Vendor ID', d.code], ['GSTIN', d.gstin], ['PAN', d.pan], ['State', d.state], ['Contact', d.contact], ['Phone', d.phone], ['Email', d.email], ['Address', d.address], ['Payment terms', d.payment_terms], ['GST document', d.gst_file ? 'attached' : 'not attached'], ['PAN document', d.pan_file ? 'attached' : 'not attached'], ['Cancelled cheque', d.cheque_file ? 'attached' : 'not attached']]) };
  }
  if (step === 'award') {
    const d = await one('po_rfqs'); if (!d) return null; const it = await many('po_rfq_items', 'rfq_id', 'line_no');
    const aw = await many('po_rfq_awards', 'rfq_id', 'rfq_item_id'); const ven = (await admin.from('po_vendors').select('id,name')).data || [];
    const vn = (v: string) => (ven.find((x: any) => x.id === v) || {}).name || '';
    return { title: 'Quotation award ' + d.rfq_no, facts: keep([['RFQ', d.rfq_no], ['Title', d.title], ['Due date', dt(d.due_date)], ['Raised by', d.created_by_name]]),
      cols: ['Item', 'Qty', 'Awarded to'], rows: it.map((x: any) => [(x.item_name || '') + (x.description ? ' - ' + x.description : ''), (x.qty != null ? num(x.qty) : '') + (x.unit ? ' ' + x.unit : ''), vn((aw.find((a: any) => a.rfq_item_id === x.id) || {}).vendor_id) || vn(d.awarded_vendor)]), notes: keep([['Recommendation', d.recommend_note], ['Exception reason', d.exception_reason], ['Notes', d.notes]]) };
  }
  return null;
}

export function packText(p: Pack): string {
  const L: string[] = ['', '----- ' + p.title + ' -----'];
  p.facts.forEach(([a, b]) => L.push(a + ': ' + b));
  if (p.cols && p.rows) { L.push('', p.cols.join(' | ')); p.rows.forEach(r => L.push(r.join(' | '))); }
  (p.totals || []).forEach(([a, b]) => L.push(a + ': ' + b));
  if ((p.notes || []).length) L.push('');
  (p.notes || []).forEach(([a, b]) => L.push(a + ': ' + b));
  return L.join('\n');
}

export function packHtml(p: Pack): string {
  const td = 'padding:6px 8px;border-bottom:1px solid #e7e0d6;font-size:13px;vertical-align:top;';
  const facts = p.facts.map(([a, b]) => `<tr><td style="${td}color:#6b6b6b;width:34%">${esc(a)}</td><td style="${td}"><b>${esc(b)}</b></td></tr>`).join('');
  const right = (c: string) => /^(Qty|Rate|Est\. rate|GST %|Amount|Ordered|Received|Accepted)$/.test(c);
  const table = p.cols && p.rows && p.rows.length ? `<table style="border-collapse:collapse;width:100%;margin-top:14px"><tr>${p.cols.map(c => `<th style="${td}background:#f6efe3;text-align:${right(c) ? 'right' : 'left'}">${esc(c)}</th>`).join('')}</tr>${p.rows.map(r => `<tr>${r.map((v, i) => `<td style="${td}text-align:${right(p.cols![i]) ? 'right' : 'left'}">${esc(v)}</td>`).join('')}</tr>`).join('')}</table>` : '';
  const totals = (p.totals || []).length ? `<table style="border-collapse:collapse;margin:10px 0 0 auto">${p.totals!.map(([a, b], i, arr) => `<tr><td style="padding:4px 10px;font-size:13px;color:#6b6b6b;text-align:right">${esc(a)}</td><td style="padding:4px 0 4px 10px;font-size:${i === arr.length - 1 ? 15 : 13}px;text-align:right"><b>${esc(b)}</b></td></tr>`).join('')}</table>` : '';
  const notes = (p.notes || []).length ? `<table style="border-collapse:collapse;width:100%;margin-top:14px">${p.notes!.map(([a, b]) => `<tr><td style="${td}color:#6b6b6b;width:34%">${esc(a)}</td><td style="${td}">${esc(b)}</td></tr>`).join('')}</table>` : '';
  return `<h3 style="margin:18px 0 6px;font-size:16px">${esc(p.title)}</h3><table style="border-collapse:collapse;width:100%">${facts}</table>${table}${totals}${notes}`;
}

// The whole email. The buttons are last: a link opens the private approve page, where the decision is recorded.
export function emailHtml(o: { name: string; by: string; label: string; title: string; project: string; amount: string; level: string; link: string; pack: Pack | null; test: string }): string {
  const btn = (t: string, bg: string, u: string) => `<a href="${esc(u)}" style="display:inline-block;padding:11px 26px;margin:0 8px 8px 0;background:${bg};color:#ffffff;text-decoration:none;border-radius:6px;font-weight:bold;font-size:14px">${esc(t)}</a>`;
  return `<div style="font-family:Arial,Helvetica,sans-serif;color:#222;max-width:720px;margin:auto;padding:16px">${o.test ? `<p style="background:#fff3cd;padding:8px">${esc(o.test)}</p>` : ''}
    <p>Dear ${esc(o.name)},</p><p>${esc(o.by || 'A colleague')} has sent a request for your approval. Please read the order below, then approve or reject at the end.</p>
    <p style="margin:0"><b>${esc(o.label)}</b>: ${esc(o.title)}<br>${o.project ? 'Project: ' + esc(o.project) + '<br>' : ''}Amount: <b>${esc(o.amount)}</b><br>Approval level: ${esc(o.level)}</p>
    ${o.pack ? packHtml(o.pack) : '<p style="color:#6b6b6b">The full details are on the approval page.</p>'}
    <hr style="border:0;border-top:1px solid #e7e0d6;margin:22px 0 14px"><p style="margin:0 0 10px"><b>Your decision</b></p>
    ${btn('Approve', '#15803d', o.link + '&do=approve')}${btn('Reject', '#b3261e', o.link + '&do=reject')}${btn('Ask a question', '#6b6b6b', o.link + '&do=query')}${btn('Put on hold', '#b7791f', o.link + '&do=hold')}
    <p style="font-size:12px;color:#6b6b6b;margin-top:14px">Each button opens your private page, where you confirm the decision. No login is needed. The link is personal to you and stays valid until the request is decided. Please do not forward this email.</p></div>`;
}

// ---------- query raised / query answered ----------
// A query is a note from an approver to the requester; the answer goes back to that approver. The database trigger on
// po_request_actions calls this with the action row id; appr_prepare_note() works out who gets the mail and why.
const ROUTES: Record<string, string> = { indent: 'indent', rfq: 'rfq', doc: 'doc', po: 'doc', wo: 'doc', receipt: 'receipt', invoice: 'invoice', install: 'install', discard: 'discard', mto: 'mto' };

// deno-lint-ignore no-explicit-any
async function sendNote(admin: any, actId: number) {
  const prep = await admin.rpc('appr_prepare_note', { p_act: actId });
  if (prep.error) return out({ ok: false, error: prep.error.message });
  const c = prep.data;
  if (!c || c.skip || !c.configured) return out({ ok: true, skipped: true, reason: c && (c.skip || 'email not set up') });
  if (!c.to_email || !okMail(c.to_email)) return out({ ok: true, skipped: true, reason: 'no email address' });
  const pw = await admin.rpc('email_secret', { p_which: c.mode });
  if (pw.error || !pw.data) return out({ ok: false, error: 'The app password could not be read.' });
  const tr = nodemailer.createTransport({ host: 'smtp.gmail.com', port: 465, secure: true, auth: { user: c.from_addr, pass: pw.data } });
  const r = c.req, test = c.mode === 'test', isReply = c.kind === 'reply';
  const label = r.step_label || 'Request';
  const testNote = test ? `TEST MODE. In Live mode this message would go to ${c.to_name} <${c.to_email}>.` : '';
  // the approver (who asked the question) gets the whole order again and the three buttons; the requester gets a link into the app
  const approveLink = c.token ? c.base + 'approve.html?t=' + c.token : '';
  const appLink = c.base + (ROUTES[c.entity] && c.entity_id ? '#/po/' + ROUTES[c.entity] + '/' + c.entity_id : '#/po/inbox');
  let pack: Pack | null = null;
  if (isReply) { const rq = await admin.from('po_requests').select('step,entity_id').eq('id', c.request_id).maybeSingle(); try { pack = await buildPack(admin, rq.data ? rq.data.step : '', rq.data ? rq.data.entity_id : ''); } catch (_) { pack = null; } }
  const head = isReply ? `${c.actor} has answered your query.` : `${c.actor} has a question on your request before approving it.`;
  const subject = (test ? '[TEST] ' : '') + (isReply ? 'Query answered: ' : 'Query on your request: ') + label + ' - ' + (r.title || '');
  const btn = (t: string, bg: string, u: string) => `<a href="${esc(u)}" style="display:inline-block;padding:11px 26px;margin:0 8px 8px 0;background:${bg};color:#ffffff;text-decoration:none;border-radius:6px;font-weight:bold;font-size:14px">${esc(t)}</a>`;
  const box = (t: string, who: string, n: string) => `<div style="margin:12px 0;padding:10px 12px;background:#f6efe3;border-left:4px solid #b4532a"><div style="font-size:12px;color:#6b6b6b">${esc(t)} (${esc(who)})</div><div style="font-size:14px;margin-top:4px;white-space:pre-wrap">${esc(n)}</div></div>`;
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;color:#222;max-width:720px;margin:auto;padding:16px">${testNote ? `<p style="background:#fff3cd;padding:8px">${esc(testNote)}</p>` : ''}
    <p>Dear ${esc(c.to_name)},</p><p>${esc(head)}</p>
    <p style="margin:0"><b>${esc(label)}</b>: ${esc(r.title || '')}<br>${r.project ? 'Project: ' + esc(r.project) + '<br>' : ''}Amount: <b>${esc(amt(r.amount))}</b></p>
    ${isReply && c.query_note ? box('Your question', c.query_by || 'you', c.query_note) : ''}${box(isReply ? 'Answer' : 'Question', c.actor, c.note)}
    ${isReply ? (pack ? packHtml(pack) : '') + `<hr style="border:0;border-top:1px solid #e7e0d6;margin:22px 0 14px"><p style="margin:0 0 10px"><b>Your decision</b></p>${btn('Approve', '#15803d', approveLink + '&do=approve')}${btn('Reject', '#b3261e', approveLink + '&do=reject')}${btn('Ask a question', '#6b6b6b', approveLink + '&do=query')}${btn('Put on hold', '#b7791f', approveLink + '&do=hold')}<p style="font-size:12px;color:#6b6b6b;margin-top:14px">Each button opens your private page, where you confirm the decision. No login is needed. The link is personal to you and stays valid until the request is decided. Please do not forward this email.</p>`
      : `<p style="margin-top:18px">${btn('Open the request', '#b4532a', appLink)}</p><p style="font-size:12px;color:#6b6b6b">Opening the request needs your login. Use Reply to query on the approval card to answer.</p>`}</div>`;
  const text = (testNote ? testNote + '\n\n' : '') + `Dear ${c.to_name},\n\n${head}\n\n${label}: ${r.title || ''}\n${r.project ? 'Project: ' + r.project + '\n' : ''}Amount: ${amt(r.amount)}\n\n`
    + (isReply && c.query_note ? `Your question (${c.query_by || 'you'}): ${c.query_note}\n` : '') + `${isReply ? 'Answer' : 'Question'} (${c.actor}): ${c.note}\n`
    + (isReply ? (pack ? packText(pack) + '\n' : '') + `\nTo approve, reject or ask again (no login needed, link stays valid until the request is decided, please do not forward):\n${approveLink}\n` : `\nOpen the request in the app (login needed):\n${appLink}\n`);
  try {
    await tr.sendMail({ from: fromHeader(c.from_name, c.from_addr), to: test ? pickTest(c.inbox, c.to_email) : c.to_email, replyTo: c.from_addr, subject, text, html });
    return out({ ok: true, mode: c.mode, sent: [c.to_name] });
  } catch (e) { return out({ ok: false, error: String((e as Error).message || e).slice(0, 200) }); }
}

Deno.serve(async (req) => {
  try {
    if (req.method !== 'POST') return out({ ok: false, error: 'POST only.' }, 405);
    const url = Deno.env.get('SUPABASE_URL')!, svc = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const admin = createClient(url, svc);
    const body = await req.json().catch(() => ({}));
    const chk = await admin.rpc('appr_hook_ok', { p_secret: req.headers.get('x-hook-secret') ?? '' });
    if (chk.error || chk.data !== true) return out({ ok: false, error: 'Not allowed.' }, 401);
    if (body.action === 'note' && body.act) return await sendNote(admin, Number(body.act));
    if (body.action !== 'notify' || !body.req) return out({ ok: false, error: 'Unknown action.' }, 400);

    const prep = await admin.rpc('appr_prepare', { p_req: body.req });
    if (prep.error) return out({ ok: false, error: prep.error.message });
    const c = prep.data;
    if (!c || c.skip || !c.configured || !(c.approvers || []).length) return out({ ok: true, skipped: true, reason: c && (c.skip || (c.configured === false ? 'email not set up' : 'nobody to email')) });
    const pw = await admin.rpc('email_secret', { p_which: c.mode });
    if (pw.error || !pw.data) return out({ ok: false, error: 'The app password could not be read.' });
    const tr = nodemailer.createTransport({ host: 'smtp.gmail.com', port: 465, secure: true, auth: { user: c.from_addr, pass: pw.data } });
    const r = c.req, test = c.mode === 'test', sent: string[] = [], failed: { name: string; reason: string }[] = [];
    // the request row says which record is being approved; the order is read once and used for every approver
    const rq = await admin.from('po_requests').select('step,entity_id,submitted_by').eq('id', body.req).maybeSingle();
    // Test mode: every approval mail goes to the tester who submitted the request, whoever the approver is
    let subEmail: string | null = null;
    if (test && rq.data && rq.data.submitted_by) { const pr = await admin.from('profiles').select('email').eq('id', rq.data.submitted_by).maybeSingle(); subEmail = pr.data ? pr.data.email : null; }
    let pack: Pack | null = null; try { pack = await buildPack(admin, rq.data ? rq.data.step : '', rq.data ? rq.data.entity_id : ''); } catch (_) { pack = null; }
    for (const a of c.approvers) {
      if (!a.email || !okMail(a.email)) { failed.push({ name: a.name, reason: 'no email address' }); continue; }
      const link = c.base + 'approve.html?t=' + a.token;
      const text = (test ? `TEST MODE. In Live mode this message would go to ${a.name} <${a.email}>.\n\n` : '')
        + `Dear ${a.name},\n\n${r.by || 'A colleague'} has sent a request for your approval.\n\n${r.step_label || 'Request'}: ${r.title || ''}\n${r.project ? 'Project: ' + r.project + '\n' : ''}Amount: ${amt(r.amount)}\nApproval level: ${r.level} of ${r.levels}\n\nOpen this private link to approve, reject, or ask a question. No login is needed:\n${link}\n\nThe link is personal to you and stays valid until the request is decided. Please do not forward this email.\n\nThank you.`;
      try {
        await tr.sendMail({ from: fromHeader(c.from_name, c.from_addr), to: test ? pickTest(c.inbox, subEmail) : a.email, replyTo: c.from_addr, subject: (test ? '[TEST] ' : '') + 'Approval needed (level ' + r.level + ' of ' + r.levels + (test ? ', for ' + a.name : '') + '): ' + (r.step_label || 'Request') + ' - ' + (r.title || ''),
          text: pack ? text.replace('\n\nOpen this private link', packText(pack) + '\n\nOpen this private link') : text,
          html: emailHtml({ name: a.name, by: r.by, label: r.step_label || 'Request', title: r.title || '', project: r.project || '', amount: amt(r.amount), level: r.level + ' of ' + r.levels, link, pack, test: test ? `TEST MODE. In Live mode this message would go to ${a.name} <${a.email}>.` : '' }) });
        sent.push(a.name);
      } catch (e) { failed.push({ name: a.name, reason: String((e as Error).message || e).slice(0, 200) }); }
    }
    return out({ ok: true, mode: c.mode, sent, failed });
  } catch (e) {
    return out({ ok: false, error: String((e as Error).message || e) }, 500);
  }
});
