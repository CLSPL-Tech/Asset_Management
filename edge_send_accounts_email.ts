// Supabase Edge Function: send-accounts-email
// Emails the Accounts team one private payment link for a batch of bills (made by acc_batch_create).
// Uses the same Gmail / Google Workspace account as the RFQ emails (Test or Live, chosen in App settings).
// Test mode sends only to the test inbox. Deploy with "Verify JWT" ON (the default).
import { createClient } from 'npm:@supabase/supabase-js@2';
import nodemailer from 'npm:nodemailer@6.9.14';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const out = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
const money = (v: unknown) => 'Rs. ' + (Math.round((Number(v) || 0) * 100) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const kindName = (k: string) => k === 'ra' ? 'RA bill' : k === 'final' ? 'Final certificate' : k === 'advance' ? 'Advance' : 'Bill';
// Test mode: the Test inbox holds a list of tester addresses. A message goes only to the tester it concerns (their own address, when it is in the list), otherwise to the first address.
const pickTest = (list: string, want?: string | null) => { const a = String(list || '').split(/[,;\s]+/).filter(Boolean), w = String(want || '').trim().toLowerCase(); return a.find((x) => x.toLowerCase() === w) || a[0] || ''; };

const fromHeader = (name: string | null, addr: string) => (name ? `"${name.replace(/"/g, '')}" <${addr}>` : addr);

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const url = Deno.env.get('SUPABASE_URL')!, anon = Deno.env.get('SUPABASE_ANON_KEY')!, svc = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const user = createClient(url, anon, { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } });
    const admin = createClient(url, svc);
    const body = await req.json();
    const me = (await user.auth.getUser((req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, ''))).data.user?.email ?? null;
    if (body.action !== 'batch') return out({ ok: false, error: 'Unknown action.' }, 400);
    const prep = await user.rpc('acc_batch_prepare', { p_batch: body.batch, p_base: String(body.base || '') });
    if (prep.error) return out({ ok: false, error: prep.error.message });
    const c = prep.data;
    if (!c.configured) return out({ ok: true, skipped: true, mode: c.mode, need: c.need });
    const pw = await admin.rpc('email_secret', { p_which: c.mode });
    if (pw.error || !pw.data) return out({ ok: false, error: 'The app password could not be read.' });
    const test = c.mode === 'test', total = (c.lines || []).reduce((s: number, l: any) => s + (Number(l.due) || 0), 0);
    const lines = (c.lines || []).map((l: any, i: number) => `${i + 1}. ${l.vendor || '-'} | ${l.project || '-'} | ${kindName(l.kind)} ${l.inv_no || l.base_no || ''} | ${money(l.due)}`).join('\n');
    const text = (test ? `TEST MODE. In Live mode this message would go to ${c.accounts_email || '(Accounts email not set)'}.\n\n` : '') +
      `Dear Accounts team,\n\nPlease release the payments below and then enter the amount, UTR number and date on the page at this private link:\n\n${c.link}\n\n` +
      `${lines}\n\nTotal due: ${money(total)}\n${c.note ? '\nNote: ' + c.note + '\n' : ''}\nThe link needs no login. It can be submitted once; after that it stops working. If you pay only part of a bill, we will send a new link for the balance.\n\nSent by ${c.sent_by || 'Procurement'}.`;
    const subject = (test ? '[TEST] ' : '') + `Payment request: ${(c.lines || []).length} bill${(c.lines || []).length === 1 ? '' : 's'}, ${money(total)}`;
    try {
      await nodemailer.createTransport({ host: 'smtp.gmail.com', port: 465, secure: true, auth: { user: c.from_addr, pass: pw.data } })
        .sendMail({ from: fromHeader(c.from_name, c.from_addr), to: c.mode === 'test' ? pickTest(c.to, me) : c.to, replyTo: c.from_addr, subject, text });
    } catch (e) {
      const m = String((e as Error).message || e).slice(0, 200);
      await user.rpc('acc_batch_done', { p_batch: body.batch, p_mode: c.mode, p_ok: false, p_note: m });
      return out({ ok: false, error: 'The mail server refused the message: ' + m });
    }
    await user.rpc('acc_batch_done', { p_batch: body.batch, p_mode: c.mode, p_ok: true, p_note: null });
    return out({ ok: true, mode: c.mode, to: c.to });
  } catch (e) {
    return out({ ok: false, error: String((e as Error).message || e) }, 500);
  }
});
