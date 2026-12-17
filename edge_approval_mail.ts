// Supabase Edge Function: approval-mail
// Called by a database trigger (through pg_net) when an approval request starts or moves to its next
// level. Emails that level's approvers a private link to approve.html. Deploy with "Verify JWT" OFF:
// the caller is the database, not a signed-in user, so this function checks the shared secret itself
// (the x-hook-secret header must match the Vault secret "appr_hook_secret"). It uses the same
// Test / Live sending account as the RFQ emails (PO settings > Email sending), port 465.
import { createClient } from 'npm:@supabase/supabase-js@2';
import nodemailer from 'npm:nodemailer@6.9.14';

const out = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });
const okMail = (s: string) => /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(s);
const fromHeader = (name: string | null, addr: string) => (name ? `"${name.replace(/"/g, '')}" <${addr}>` : addr);
const rs = (n: unknown) => 'Rs. ' + Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });

Deno.serve(async (req) => {
  try {
    if (req.method !== 'POST') return out({ ok: false, error: 'POST only.' }, 405);
    const url = Deno.env.get('SUPABASE_URL')!, svc = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const admin = createClient(url, svc);
    const body = await req.json().catch(() => ({}));
    const chk = await admin.rpc('appr_hook_ok', { p_secret: req.headers.get('x-hook-secret') ?? '' });
    if (chk.error || chk.data !== true) return out({ ok: false, error: 'Not allowed.' }, 401);
    if (body.action !== 'notify' || !body.req) return out({ ok: false, error: 'Unknown action.' }, 400);

    const prep = await admin.rpc('appr_prepare', { p_req: body.req });
    if (prep.error) return out({ ok: false, error: prep.error.message });
    const c = prep.data;
    if (!c || c.skip || !c.configured || !(c.approvers || []).length) return out({ ok: true, skipped: true, reason: c && (c.skip || (c.configured === false ? 'email not set up' : 'nobody to email')) });
    const pw = await admin.rpc('email_secret', { p_which: c.mode });
    if (pw.error || !pw.data) return out({ ok: false, error: 'The app password could not be read.' });
    const tr = nodemailer.createTransport({ host: 'smtp.gmail.com', port: 465, secure: true, auth: { user: c.from_addr, pass: pw.data } });
    const r = c.req, test = c.mode === 'test', sent: string[] = [], failed: { name: string; reason: string }[] = [];
    for (const a of c.approvers) {
      if (!a.email || !okMail(a.email)) { failed.push({ name: a.name, reason: 'no email address' }); continue; }
      const link = c.base + 'approve.html?t=' + a.token;
      const text = (test ? `TEST MODE. In Live mode this message would go to ${a.name} <${a.email}>.\n\n` : '')
        + `Dear ${a.name},\n\n${r.by || 'A colleague'} has sent a request for your approval.\n\n${r.step_label || 'Request'}: ${r.title || ''}\n${r.project ? 'Project: ' + r.project + '\n' : ''}Amount: ${rs(r.amount)}\nApproval level: ${r.level} of ${r.levels}\n\nOpen this private link to approve, reject, or ask a question. No login is needed:\n${link}\n\nThe link is personal to you and works for 7 days. Please do not forward this email.\n\nThank you.`;
      try {
        await tr.sendMail({ from: fromHeader(c.from_name, c.from_addr), to: test ? c.inbox : a.email, replyTo: c.from_addr, subject: (test ? '[TEST] ' : '') + 'Approval needed: ' + (r.step_label || 'Request') + ' - ' + (r.title || ''), text });
        sent.push(a.name);
      } catch (e) { failed.push({ name: a.name, reason: String((e as Error).message || e).slice(0, 200) }); }
    }
    return out({ ok: true, mode: c.mode, sent, failed });
  } catch (e) {
    return out({ ok: false, error: String((e as Error).message || e) }, 500);
  }
});
