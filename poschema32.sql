-- =====================================================================
-- v32: (1) a revised vendor quote goes into "negotiated"; (2) automatic RFQ emails
-- with a Test / Live sending account chosen in PO settings. Run once in the Supabase
-- SQL editor. Safe to run twice. Rollback: see the note at the bottom.
-- =====================================================================

-- ---------- (1) revised vendor quote -> negotiated rate ----------
create or replace function public.rfq_vq_accept(p_rfq uuid, p_vendor uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare d po_rfqs; s po_vendor_quotes; q jsonb; me text; later boolean; r numeric; iid uuid; ex po_quotes;
begin
  perform po_need(array['procurement','admin']);
  select * into d from po_rfqs where id = p_rfq;
  if d.id is null then raise exception 'RFQ not found.'; end if;
  if d.status <> 'open' then raise exception 'Quotes can be taken in only while the RFQ is open.'; end if;
  select * into s from po_vendor_quotes where rfq_id = p_rfq and vendor_id = p_vendor order by version desc limit 1;
  if s.id is null then raise exception 'This vendor has not submitted a quote.'; end if;
  -- an earlier version was already taken in: this one is a revision, so it goes in as the negotiated rate
  later := exists (select 1 from po_vendor_quotes where rfq_id = p_rfq and vendor_id = p_vendor and version < s.version and accepted_at is not null);
  for q in select * from jsonb_array_elements(s.lines) loop
    r := (q ->> 'rate')::numeric; iid := (q ->> 'item_id')::uuid;
    select * into ex from po_quotes where rfq_id = p_rfq and vendor_id = p_vendor and rfq_item_id = iid;
    if later and ex.rfq_item_id is not null then
      update po_quotes set negotiated_rate = case when r = ex.rate then null else r end,
        lead_days = coalesce(nullif(q ->> 'lead_days', '')::int, lead_days), note = coalesce(nullif(q ->> 'note', ''), note)
      where rfq_id = p_rfq and vendor_id = p_vendor and rfq_item_id = iid;
    else
      insert into po_quotes (rfq_id, vendor_id, rfq_item_id, rate, negotiated_rate, lead_days, note)
      values (p_rfq, p_vendor, iid, r, null, nullif(q ->> 'lead_days', '')::int, nullif(q ->> 'note', ''))
      on conflict (rfq_id, vendor_id, rfq_item_id) do update set rate = excluded.rate, negotiated_rate = null, lead_days = excluded.lead_days, note = excluded.note;
    end if;
  end loop;
  update po_rfq_vendors set
    quote_date = coalesce(s.quote_date, (s.submitted_at at time zone 'Asia/Kolkata')::date),
    contact = coalesce(s.contact, contact), quote_ref = coalesce(s.quote_ref, quote_ref), payment_terms = coalesce(s.payment_terms, payment_terms),
    remarks = nullif(btrim(case when s.validity_days is not null then 'Valid ' || s.validity_days || ' days. ' else '' end || coalesce(s.remarks, '')), '')
  where rfq_id = p_rfq and vendor_id = p_vendor;
  select email into me from auth.users where id = auth.uid();
  update po_vendor_quotes set accepted_at = now(), accepted_by_name = me where id = s.id;
end $$;
revoke execute on function public.rfq_vq_accept(uuid, uuid) from public, anon;
grant execute on function public.rfq_vq_accept(uuid, uuid) to authenticated;

-- ---------- (2) email sending ----------
-- Settings (not secret): email_mode (test or live), email_test_name / email_test_from / email_test_inbox,
-- email_live_name / email_live_from. Test is the default, so nothing reaches a real vendor until Live is chosen.
insert into public.po_settings (key, value) values ('email_mode', 'test') on conflict (key) do nothing;

-- The app password goes into Supabase Vault. It can be written (admin) but never read back by the app.
create or replace function public.email_pass_set(p_which text, p_pass text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare nm text; sid uuid; pw text;
begin
  perform po_need(array['admin']);
  if p_which not in ('test', 'live') then raise exception 'Choose test or live.'; end if;
  pw := regexp_replace(coalesce(p_pass, ''), '\s', '', 'g');
  if length(pw) < 8 then raise exception 'The app password looks too short.'; end if;
  nm := 'smtp_' || p_which;
  select id into sid from vault.secrets where name = nm;
  if sid is null then perform vault.create_secret(pw, nm, 'SMTP app password for RFQ emails (' || p_which || ')');
  else perform vault.update_secret(sid, pw, nm, 'SMTP app password for RFQ emails (' || p_which || ')'); end if;
end $$;

create or replace function public.email_pass_status() returns jsonb
language plpgsql security definer set search_path to 'public' as $$
begin
  perform po_need(array['procurement','admin']);
  return jsonb_build_object('test', exists (select 1 from vault.secrets where name = 'smtp_test'), 'live', exists (select 1 from vault.secrets where name = 'smtp_live'));
end $$;

-- The only way to read a password: the sending function, using the service role.
create or replace function public.email_secret(p_which text) returns text
language plpgsql security definer set search_path to 'public' as $$
declare pw text;
begin
  if p_which not in ('test', 'live') then raise exception 'Choose test or live.'; end if;
  select decrypted_secret into pw from vault.decrypted_secrets where name = 'smtp_' || p_which;
  return pw;
end $$;

-- Details for the "Send test email" button (admin only). No password here.
create or replace function public.email_test_prepare(p_which text) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare fa text; fnm text;
begin
  perform po_need(array['admin']);
  if p_which not in ('test', 'live') then raise exception 'Choose test or live.'; end if;
  select value into fa from po_settings where key = 'email_' || p_which || '_from';
  select value into fnm from po_settings where key = 'email_' || p_which || '_name';
  if coalesce(btrim(fa), '') = '' then raise exception 'Save the sender address for this account first.'; end if;
  if not exists (select 1 from vault.secrets where name = 'smtp_' || p_which) then raise exception 'Save the app password for this account first.'; end if;
  return jsonb_build_object('from_addr', btrim(fa), 'from_name', nullif(btrim(coalesce(fnm, '')), ''));
end $$;

-- Everything the sending function needs for one RFQ. Makes each vendor's private quote link. No password here.
create or replace function public.rfq_email_prepare(p_rfq uuid, p_base text) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare d po_rfqs; md text; fa text; fnm text; ib text; formon boolean; vs jsonb := '[]'::jsonb; r record; tok text; base text;
begin
  perform po_need(array['procurement','admin']);
  select * into d from po_rfqs where id = p_rfq;
  if d.id is null then raise exception 'RFQ not found.'; end if;
  if d.status <> 'open' then raise exception 'The RFQ is not open.'; end if;
  select value into md from po_settings where key = 'email_mode'; md := case when md = 'live' then 'live' else 'test' end;
  select btrim(value) into fa from po_settings where key = 'email_' || md || '_from';
  select btrim(value) into fnm from po_settings where key = 'email_' || md || '_name';
  select btrim(value) into ib from po_settings where key = 'email_test_inbox';
  if coalesce(fa, '') = '' or not exists (select 1 from vault.secrets where name = 'smtp_' || md) or (md = 'test' and coalesce(ib, '') = '') then
    return jsonb_build_object('configured', false, 'mode', md);
  end if;
  base := coalesce(p_base, '');
  if base !~ '^https://' then raise exception 'Bad page address.'; end if;
  formon := coalesce((select value from po_settings where key = 'vendor_form'), 'on') <> 'off' and not coalesce(d.vq_closed, false);
  for r in select v.id, v.name, v.contact, v.email from po_rfq_vendors rv join po_vendors v on v.id = rv.vendor_id where rv.rfq_id = p_rfq order by v.name loop
    tok := null;
    if formon then tok := rfq_link_create(p_rfq, r.id); end if;
    vs := vs || jsonb_build_object('id', r.id, 'name', r.name, 'contact', r.contact, 'email', nullif(btrim(coalesce(r.email, '')), ''),
      'link', case when tok is null then null else base || 'quote.html?t=' || tok end);
  end loop;
  return jsonb_build_object('configured', true, 'mode', md, 'from_addr', fa, 'from_name', nullif(fnm, ''), 'inbox', case when md = 'test' then ib else null end,
    'rfq', jsonb_build_object('rfq_no', d.rfq_no, 'title', d.title, 'due_date', d.due_date, 'notes', d.notes, 'project', (select name from po_projects where id = d.project_id)),
    'items', (select coalesce(jsonb_agg(jsonb_build_object('item_name', i.item_name, 'description', i.description, 'unit', i.unit, 'qty', i.qty) order by i.line_no), '[]'::jsonb) from po_rfq_items i where i.rfq_id = p_rfq),
    'vendors', vs);
end $$;

-- Writes one line in the RFQ history.
create or replace function public.rfq_email_done(p_rfq uuid, p_mode text, p_sent int, p_note text) returns void
language plpgsql security definer set search_path to 'public' as $$
begin
  perform po_need(array['procurement','admin']);
  if not exists (select 1 from po_rfqs where id = p_rfq) then raise exception 'RFQ not found.'; end if;
  perform po_ev('rfq', p_rfq, 'emailed', 'to ' || greatest(coalesce(p_sent, 0), 0) || ' vendor' || case when p_sent = 1 then '' else 's' end
    || ' (' || case when p_mode = 'live' then 'Live' else 'Test' end || ')' || coalesce('. ' || nullif(left(btrim(coalesce(p_note, '')), 300), ''), ''));
end $$;

revoke execute on function public.email_pass_set(text, text), public.email_pass_status(), public.email_secret(text), public.email_test_prepare(text),
  public.rfq_email_prepare(uuid, text), public.rfq_email_done(uuid, text, int, text) from public, anon, authenticated;
grant execute on function public.email_pass_set(text, text), public.email_pass_status(), public.email_test_prepare(text),
  public.rfq_email_prepare(uuid, text), public.rfq_email_done(uuid, text, int, text) to authenticated;
grant execute on function public.email_secret(text) to service_role;

-- Rollback (puts the v29 behaviour back for taking in quotes and removes the email pieces):
--   run poschema29.sql again for rfq_vq_accept, then:
--   drop function public.email_pass_set(text, text), public.email_pass_status(), public.email_secret(text), public.email_test_prepare(text),
--     public.rfq_email_prepare(uuid, text), public.rfq_email_done(uuid, text, int, text);
--   delete from public.po_settings where key like 'email\_%';
--   delete from vault.secrets where name in ('smtp_test', 'smtp_live');
