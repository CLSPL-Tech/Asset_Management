// Supabase Edge Function: send-rfq-email
// Sends the RFQ email to each invited vendor (action "rfq") or one check message (action "test"),
// through the Gmail / Google Workspace account chosen in PO settings. Port 465 is used because
// Supabase blocks the other mail ports. The app password is read from Vault with the service role
// and never leaves this function. Deploy with "Verify JWT" ON (the default).
import { createClient } from 'npm:@supabase/supabase-js@2';
import nodemailer from 'npm:nodemailer@6.9.14';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const out = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmtDate = (s: string | null) => { if (!s) return ''; const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s); return m ? `${parseInt(m[3], 10)} ${MON[parseInt(m[2], 10) - 1]} ${m[1]}` : s; };
const okMail = (s: string) => /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(s);
const num = (x: unknown) => { const n = Number(x); return Number.isFinite(n) ? String(Math.round(n * 1000) / 1000) : '0'; };

// Test mode: the Test inbox holds a list of tester addresses. A message goes only to the tester it concerns (their own address, when it is in the list), otherwise to the first address.
const pickTest = (list: string, want?: string | null) => { const a = String(list || '').split(/[,;\s]+/).filter(Boolean), w = String(want || '').trim().toLowerCase(); return a.find((x) => x.toLowerCase() === w) || a[0] || ''; };

const transport = (from: string, pass: string) => nodemailer.createTransport({ host: 'smtp.gmail.com', port: 465, secure: true, auth: { user: from, pass } });
const fromHeader = (name: string | null, addr: string) => (name ? `"${name.replace(/"/g, '')}" <${addr}>` : addr);

// Same wording as the Email button on the RFQ page.
function buildBody(rfq: any, items: any[], v: any): string {
  const lines = items.map((it, i) => `${i + 1}. ${it.item_name}${it.description ? ' - ' + it.description : ''} | ${it.unit || '-'} | Qty ${num(it.qty)}`);
  return `Dear ${v.contact || v.name || 'Sir / Madam'},\n\nPlease send your best quotation for the following.\n\nRFQ: ${rfq.rfq_no}\nProject: ${rfq.project || ''}${rfq.title ? '\nFor: ' + rfq.title : ''}${rfq.due_date ? '\nPlease reply by: ' + fmtDate(rfq.due_date) : ''}\n\nItems:\n${lines.join('\n')}\n${rfq.notes ? '\nNotes: ' + rfq.notes + '\n' : ''}\n${v.link ? 'Please submit your quotation online using this private link (no login needed):\n' + v.link + '\n\nOr reply to this email with your rate for each item, GST, delivery time, and payment terms.' : 'Please mention your rate for each item, GST, delivery time, and payment terms.'}\n\nThank you.`;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const url = Deno.env.get('SUPABASE_URL')!, anon = Deno.env.get('SUPABASE_ANON_KEY')!, svc = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const auth = req.headers.get('Authorization') ?? '';
    const user = createClient(url, anon, { global: { headers: { Authorization: auth } } });
    const admin = createClient(url, svc);
    const body = await req.json();
    const me = (await user.auth.getUser(auth.replace(/^Bearer\s+/i, ''))).data.user?.email ?? null;   // the logged-in person who pressed the button

    // ---- "Send test email" button ----
    if (body.action === 'test') {
      const which = body.which === 'live' ? 'live' : 'test', to = String(body.to || '').trim();
      if (!okMail(to)) return out({ ok: false, error: 'Type a valid address to send the test to.' });
      const p = await user.rpc('email_test_prepare', { p_which: which });
      if (p.error) return out({ ok: false, error: p.error.message });
      const pw = await admin.rpc('email_secret', { p_which: which });
      if (pw.error || !pw.data) return out({ ok: false, error: 'The app password could not be read.' });
      try {
        await transport(p.data.from_addr, pw.data).sendMail({
          from: fromHeader(p.data.from_name, p.data.from_addr), to, replyTo: p.data.from_addr,
          subject: '[TEST] Email check from the procurement system',
          text: `This is a test message from the CLSPL procurement system.\n\nAccount used: ${which === 'live' ? 'Live' : 'Test'} (${p.data.from_addr}).\nIf you can read this, RFQ emails can be sent from this account.`,
        });
      } catch (e) { return out({ ok: false, error: 'The mail server refused the message: ' + String((e as Error).message || e).slice(0, 300) }); }
      return out({ ok: true });
    }

    // ---- email the vendors of an open RFQ ----
    if (body.action === 'rfq') {
      const prep = await user.rpc('rfq_email_prepare', { p_rfq: body.rfq, p_base: String(body.base || '') });
      if (prep.error) return out({ ok: false, error: prep.error.message });
      const c = prep.data;
      if (!c.configured) return out({ ok: true, skipped: true, mode: c.mode });
      const pw = await admin.rpc('email_secret', { p_which: c.mode });
      if (pw.error || !pw.data) return out({ ok: false, error: 'The app password could not be read.' });
      const tr = transport(c.from_addr, pw.data);
      const sent: string[] = [], failed: { name: string; reason: string }[] = [], noMail: string[] = [];
      for (const v of c.vendors) {
        if (!v.email || !okMail(v.email)) { noMail.push(v.name); continue; }
        const test = c.mode === 'test';
        const text = (test ? `TEST MODE. In Live mode this message would go to ${v.name} <${v.email}>.\n\n` : '') + buildBody(c.rfq, c.items, v);
        const subject = (test ? '[TEST] ' : '') + 'Request for quotation ' + c.rfq.rfq_no + (c.rfq.project ? ' - ' + c.rfq.project : '');
        try {
          await tr.sendMail({ from: fromHeader(c.from_name, c.from_addr), to: test ? pickTest(c.inbox, me) : v.email, replyTo: c.from_addr, subject, text });
          sent.push(v.name);
        } catch (e) { failed.push({ name: v.name, reason: String((e as Error).message || e).slice(0, 200) }); }
      }
      const note = [failed.length ? 'Failed: ' + failed.map((f) => f.name).join(', ') : '', noMail.length ? 'No email address: ' + noMail.join(', ') : ''].filter(Boolean).join('. ');
      await user.rpc('rfq_email_done', { p_rfq: body.rfq, p_mode: c.mode, p_sent: sent.length, p_note: note || null });
      return out({ ok: true, mode: c.mode, inbox: c.inbox, sent, failed, noMail });
    }
    // ---- email an issued PO / WO to its vendor, PDF attached (the browser makes the PDF) ----
    if (body.action === 'po') {
      const pdf = String(body.pdf || '');
      if (!pdf || pdf.length > 14_000_000) return out({ ok: false, error: 'The PDF is missing or too large.' });
      const prep = await user.rpc('po_email_prepare', { p_doc: body.doc });
      if (prep.error) return out({ ok: false, error: prep.error.message });
      const c = prep.data;
      if (!c.configured) return out({ ok: true, skipped: true, mode: c.mode });
      if (!c.vendor.email || !okMail(c.vendor.email)) {
        await user.rpc('po_email_done', { p_doc: body.doc, p_mode: c.mode, p_sent: 0, p_note: 'The vendor has no valid email address.' });
        return out({ ok: true, noMail: true, vendor: c.vendor.name });
      }
      const pw = await admin.rpc('email_secret', { p_which: c.mode });
      if (pw.error || !pw.data) return out({ ok: false, error: 'The app password could not be read.' });
      const test = c.mode === 'test', kind = c.doc.doc_type === 'PO' ? 'Purchase Order' : 'Work Order';
      const text = (test ? `TEST MODE. In Live mode this message would go to ${c.vendor.name} <${c.vendor.email}>.\n\n` : '')
        + `Dear ${c.vendor.contact || c.vendor.name || 'Sir / Madam'},\n\nPlease find attached ${kind} ${c.doc.no}${c.doc.date ? ' dated ' + fmtDate(c.doc.date) : ''}${c.doc.project ? ' for ' + c.doc.project : ''}.\n\nKindly acknowledge receipt and confirm the delivery or start date.\n\nRegards`;
      const subject = (test ? '[TEST] ' : '') + kind + ' ' + c.doc.no + (c.doc.project ? ' - ' + c.doc.project : '');
      try {
        await transport(c.from_addr, pw.data).sendMail({
          from: fromHeader(c.from_name, c.from_addr), to: test ? pickTest(c.inbox, me) : c.vendor.email, replyTo: c.from_addr, subject, text,
          attachments: [{ filename: String(body.filename || (c.doc.no + '.pdf')).replace(/[^\w.-]+/g, '_'), content: pdf, encoding: 'base64', contentType: 'application/pdf' }],
        });
      } catch (e) {
        const why = String((e as Error).message || e).slice(0, 200);
        await user.rpc('po_email_done', { p_doc: body.doc, p_mode: c.mode, p_sent: 0, p_note: why });
        return out({ ok: false, error: 'The mail server refused the message: ' + why });
      }
      await user.rpc('po_email_done', { p_doc: body.doc, p_mode: c.mode, p_sent: 1, p_note: null });
      return out({ ok: true, mode: c.mode, inbox: c.inbox, vendor: c.vendor.name });
    }
    return out({ ok: false, error: 'Unknown action.' }, 400);
  } catch (e) {
    return out({ ok: false, error: String((e as Error).message || e) }, 500);
  }
});
