-- =====================================================================
-- v29: vendor quote form (private link per vendor per RFQ) and a read-only
-- integration API with keys. Run once in the Supabase SQL editor. Safe to run twice.
-- Rollback: see the note at the bottom.
-- =====================================================================

alter table public.po_rfqs add column if not exists vq_closed boolean not null default false;

create table if not exists public.po_rfq_links (
  rfq_id uuid not null references public.po_rfqs(id) on delete cascade,
  vendor_id uuid not null references public.po_vendors(id),
  token text not null unique,
  created_at timestamptz not null default now(),
  last_view timestamptz,
  primary key (rfq_id, vendor_id));

create table if not exists public.po_vendor_quotes (
  id uuid primary key default gen_random_uuid(),
  rfq_id uuid not null references public.po_rfqs(id) on delete cascade,
  vendor_id uuid not null references public.po_vendors(id),
  version int not null,
  submitted_at timestamptz not null default now(),
  quote_date date, contact text, quote_ref text, payment_terms text, validity_days int, remarks text,
  lines jsonb not null,
  accepted_at timestamptz, accepted_by_name text,
  unique (rfq_id, vendor_id, version));

create table if not exists public.po_api_keys (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  key_prefix text not null,
  key_hash text not null unique,
  active boolean not null default true,
  created_by_name text,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz);

alter table public.po_rfq_links enable row level security;
alter table public.po_vendor_quotes enable row level security;
alter table public.po_api_keys enable row level security;
drop policy if exists po_rfq_links_sel on public.po_rfq_links;
create policy po_rfq_links_sel on public.po_rfq_links for select using (po_role() in ('procurement','admin'));
drop policy if exists po_vendor_quotes_sel on public.po_vendor_quotes;
create policy po_vendor_quotes_sel on public.po_vendor_quotes for select using (po_role() in ('procurement','admin'));
drop policy if exists po_api_keys_sel on public.po_api_keys;
create policy po_api_keys_sel on public.po_api_keys for select using (po_role() = 'admin');
revoke all on public.po_rfq_links, public.po_vendor_quotes, public.po_api_keys from anon;
revoke insert, update, delete on public.po_rfq_links, public.po_vendor_quotes, public.po_api_keys from authenticated;

insert into public.po_settings (key, value) values ('vendor_form', 'on'), ('api_enabled', 'off') on conflict (key) do nothing;

-- ---------- vendor side (no login; the secret link is the key) ----------
create or replace function public.vq_check(p_token text) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare l po_rfq_links; d po_rfqs; s text; today date := (now() at time zone 'Asia/Kolkata')::date; why text;
begin
  select * into l from po_rfq_links where token = coalesce(p_token, '');
  if l.rfq_id is null then return jsonb_build_object('ok', false, 'known', false, 'reason', 'This link is not valid. Please ask the procurement team for a new one.'); end if;
  select * into d from po_rfqs where id = l.rfq_id;
  select value into s from po_settings where key = 'vendor_form';
  if coalesce(s, 'on') <> 'on' then why := 'The online quote form is switched off. Please contact the procurement team.';
  elsif d.status <> 'open' then why := 'This request for quotation is no longer open.';
  elsif d.vq_closed then why := 'The quote form for this request has been closed.';
  elsif d.due_date is not null and today > d.due_date then why := 'The due date for this request has passed.';
  end if;
  return jsonb_build_object('ok', why is null, 'known', true, 'reason', why, 'rfq_id', l.rfq_id, 'vendor_id', l.vendor_id);
end $$;

create or replace function public.vq_get(p_token text) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare c jsonb := vq_check(p_token); d po_rfqs; v po_vendors; pr po_projects; lq po_vendor_quotes;
begin
  if not (c ->> 'known')::boolean then return c; end if;
  select * into d from po_rfqs where id = (c ->> 'rfq_id')::uuid;
  select * into v from po_vendors where id = (c ->> 'vendor_id')::uuid;
  select * into pr from po_projects where id = d.project_id;
  update po_rfq_links set last_view = now() where token = p_token;
  select * into lq from po_vendor_quotes where rfq_id = d.id and vendor_id = v.id order by version desc limit 1;
  return jsonb_build_object('ok', c -> 'ok', 'known', true, 'reason', c -> 'reason',
    'rfq_no', d.rfq_no, 'title', d.title, 'due_date', d.due_date, 'notes', d.notes,
    'company', coalesce(pr.company_name, 'Curated Living Solutions'), 'project', pr.name, 'vendor', v.name,
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'line_no', i.line_no, 'item_name', i.item_name, 'description', i.description, 'hsn', i.hsn, 'unit', i.unit, 'qty', i.qty, 'gst', i.gst) order by i.line_no)
                       from po_rfq_items i where i.rfq_id = d.id), '[]'::jsonb),
    'last', case when lq.id is null then null else jsonb_build_object('version', lq.version, 'submitted_at', lq.submitted_at, 'quote_date', lq.quote_date, 'contact', lq.contact, 'quote_ref', lq.quote_ref, 'payment_terms', lq.payment_terms, 'validity_days', lq.validity_days, 'remarks', lq.remarks, 'lines', lq.lines) end);
end $$;

create or replace function public.vq_submit(p_token text, p_info jsonb, p_lines jsonb) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare c jsonb := vq_check(p_token); rid uuid; vid uuid; q jsonb; clean jsonb := '[]'::jsonb; r numeric; ld int; ver int; n int;
begin
  if not (c ->> 'ok')::boolean then raise exception '%', coalesce(c ->> 'reason', 'This link is not valid.'); end if;
  rid := (c ->> 'rfq_id')::uuid; vid := (c ->> 'vendor_id')::uuid;
  if jsonb_typeof(coalesce(p_lines, 'null'::jsonb)) <> 'array' or jsonb_array_length(p_lines) > 500 then raise exception 'The quote lines are not valid.'; end if;
  for q in select * from jsonb_array_elements(p_lines) loop
    if not exists (select 1 from po_rfq_items where id = (q ->> 'item_id')::uuid and rfq_id = rid) then raise exception 'Unknown item in the quote.'; end if;
    begin r := nullif(btrim(coalesce(q ->> 'rate', '')), '')::numeric; exception when others then raise exception 'A rate is not a number.'; end;
    if r is null then continue; end if;
    if r <= 0 or r >= 1000000000 then raise exception 'Rates must be more than 0.'; end if;
    begin ld := nullif(btrim(coalesce(q ->> 'lead_days', '')), '')::int; exception when others then raise exception 'Delivery days must be a whole number.'; end;
    if ld is not null and (ld < 0 or ld > 3650) then raise exception 'Delivery days look wrong.'; end if;
    clean := clean || jsonb_build_object('item_id', q ->> 'item_id', 'rate', r, 'lead_days', ld, 'note', left(nullif(btrim(coalesce(q ->> 'note', '')), ''), 500));
  end loop;
  if jsonb_array_length(clean) = 0 then raise exception 'Enter a rate for at least one item.'; end if;
  select count(*), coalesce(max(version), 0) + 1 into n, ver from po_vendor_quotes where rfq_id = rid and vendor_id = vid;
  if n >= 50 then raise exception 'Too many submissions for this request. Please contact the procurement team.'; end if;
  insert into po_vendor_quotes (rfq_id, vendor_id, version, quote_date, contact, quote_ref, payment_terms, validity_days, remarks, lines)
  values (rid, vid, ver,
    case when nullif(p_info ->> 'quote_date', '') is null then null else (p_info ->> 'quote_date')::date end,
    left(nullif(btrim(coalesce(p_info ->> 'contact', '')), ''), 200), left(nullif(btrim(coalesce(p_info ->> 'quote_ref', '')), ''), 100),
    left(nullif(btrim(coalesce(p_info ->> 'payment_terms', '')), ''), 300),
    case when nullif(btrim(coalesce(p_info ->> 'validity_days', '')), '') is null then null else least(greatest((p_info ->> 'validity_days')::int, 0), 3650) end,
    left(nullif(btrim(coalesce(p_info ->> 'remarks', '')), ''), 1000), clean);
  return jsonb_build_object('ok', true, 'version', ver, 'lines', jsonb_array_length(clean));
end $$;

-- ---------- procurement side ----------
create or replace function public.rfq_link_create(p_rfq uuid, p_vendor uuid) returns text
language plpgsql security definer set search_path to 'public' as $$
declare d po_rfqs; t text;
begin
  perform po_need(array['procurement','admin']);
  select * into d from po_rfqs where id = p_rfq;
  if d.id is null then raise exception 'RFQ not found.'; end if;
  if d.status <> 'open' then raise exception 'The quote link can be made only while the RFQ is open.'; end if;
  if not exists (select 1 from po_rfq_vendors where rfq_id = p_rfq and vendor_id = p_vendor) then raise exception 'That vendor was not invited.'; end if;
  select token into t from po_rfq_links where rfq_id = p_rfq and vendor_id = p_vendor;
  if t is null then
    t := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
    insert into po_rfq_links (rfq_id, vendor_id, token) values (p_rfq, p_vendor, t);
  end if;
  return t;
end $$;

create or replace function public.rfq_vq_close(p_rfq uuid, p_closed boolean) returns void
language plpgsql security definer set search_path to 'public' as $$
begin
  perform po_need(array['procurement','admin']);
  update po_rfqs set vq_closed = coalesce(p_closed, false) where id = p_rfq;
  if not found then raise exception 'RFQ not found.'; end if;
end $$;

create or replace function public.rfq_vq_accept(p_rfq uuid, p_vendor uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare d po_rfqs; s po_vendor_quotes; q jsonb; me text;
begin
  perform po_need(array['procurement','admin']);
  select * into d from po_rfqs where id = p_rfq;
  if d.id is null then raise exception 'RFQ not found.'; end if;
  if d.status <> 'open' then raise exception 'Quotes can be taken in only while the RFQ is open.'; end if;
  select * into s from po_vendor_quotes where rfq_id = p_rfq and vendor_id = p_vendor order by version desc limit 1;
  if s.id is null then raise exception 'This vendor has not submitted a quote.'; end if;
  for q in select * from jsonb_array_elements(s.lines) loop
    insert into po_quotes (rfq_id, vendor_id, rfq_item_id, rate, negotiated_rate, lead_days, note)
    values (p_rfq, p_vendor, (q ->> 'item_id')::uuid, (q ->> 'rate')::numeric, null, nullif(q ->> 'lead_days', '')::int, nullif(q ->> 'note', ''))
    on conflict (rfq_id, vendor_id, rfq_item_id) do update set rate = excluded.rate, negotiated_rate = null, lead_days = excluded.lead_days, note = excluded.note;
  end loop;
  update po_rfq_vendors set
    quote_date = coalesce(s.quote_date, (s.submitted_at at time zone 'Asia/Kolkata')::date),
    contact = coalesce(s.contact, contact), quote_ref = coalesce(s.quote_ref, quote_ref), payment_terms = coalesce(s.payment_terms, payment_terms),
    remarks = nullif(btrim(case when s.validity_days is not null then 'Valid ' || s.validity_days || ' days. ' else '' end || coalesce(s.remarks, '')), '')
  where rfq_id = p_rfq and vendor_id = p_vendor;
  select email into me from auth.users where id = auth.uid();
  update po_vendor_quotes set accepted_at = now(), accepted_by_name = me where id = s.id;
end $$;

-- ---------- integration API (read only) ----------
create or replace function public.api_key_create(p_name text) returns text
language plpgsql security definer set search_path to 'public' as $$
declare k text; me text;
begin
  perform po_need(array['admin']);
  if btrim(coalesce(p_name, '')) = '' then raise exception 'Give the key a name.'; end if;
  k := 'clspl_' || replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  select email into me from auth.users where id = auth.uid();
  insert into po_api_keys (name, key_prefix, key_hash, created_by_name)
  values (left(btrim(p_name), 100), left(k, 12), encode(sha256(convert_to(k, 'UTF8')), 'hex'), me);
  return k;
end $$;

create or replace function public.api_key_revoke(p_id uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
begin
  perform po_need(array['admin']);
  update po_api_keys set active = false, revoked_at = now() where id = p_id;
  if not found then raise exception 'Key not found.'; end if;
end $$;

create or replace function public.api_v1(p_key text, p_resource text, p_params jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare k po_api_keys; en text; lim int; ofs int; res jsonb; fromd date; tod date; pr jsonb := coalesce(p_params, '{}'::jsonb);
begin
  select value into en from po_settings where key = 'api_enabled';
  if coalesce(en, 'off') <> 'on' then raise exception 'The integration API is switched off.'; end if;
  select * into k from po_api_keys where key_hash = encode(sha256(convert_to(coalesce(p_key, ''), 'UTF8')), 'hex') and active and revoked_at is null;
  if k.id is null then raise exception 'Invalid API key.'; end if;
  update po_api_keys set last_used_at = now() where id = k.id;
  lim := least(greatest(coalesce(nullif(pr ->> 'limit', '')::int, 200), 1), 1000);
  ofs := greatest(coalesce(nullif(pr ->> 'offset', '')::int, 0), 0);
  fromd := nullif(pr ->> 'from', '')::date; tod := nullif(pr ->> 'to', '')::date;
  if p_resource = 'orders' then
    select coalesce(jsonb_agg(j order by dd desc, bn), '[]'::jsonb) into res from (
      select jsonb_build_object('id', d.id, 'doc_no', d.base_no, 'amend_no', d.amend_no, 'type', d.doc_type, 'project_id', d.project_id, 'project', p.name,
        'vendor_id', d.vendor_id, 'vendor', v.name, 'doc_date', d.doc_date, 'status', d.status, 'expense_type', d.expense_type,
        'subtotal', d.subtotal, 'grand_total', d.grand_total, 'issued_at', d.issued_at) j, d.doc_date dd, d.base_no bn
      from po_documents d left join po_projects p on p.id = d.project_id left join po_vendors v on v.id = d.vendor_id
      where d.is_test is not true
        and (nullif(pr ->> 'status', '') is null or d.status = pr ->> 'status')
        and (nullif(pr ->> 'project_id', '') is null or d.project_id = (pr ->> 'project_id')::uuid)
        and (fromd is null or d.doc_date >= fromd) and (tod is null or d.doc_date <= tod)
        and (coalesce(nullif(pr ->> 'latest_only', '')::boolean, true) = false or not exists (select 1 from po_documents d2 where d2.base_no = d.base_no and d2.amend_no > d.amend_no))
      order by d.doc_date desc, d.base_no limit lim offset ofs) t;
  elsif p_resource = 'invoices' then
    select coalesce(jsonb_agg(j order by dd desc, bn), '[]'::jsonb) into res from (
      select jsonb_build_object('id', i.id, 'doc_no', d.base_no, 'document_id', i.document_id, 'kind', i.kind, 'inv_no', i.inv_no, 'inv_date', i.inv_date,
        'taxable', i.taxable, 'gst', i.gst, 'total', i.total, 'status', i.status, 'ra_no', i.ra_no, 'vendor', v.name, 'project', p.name) j, i.inv_date dd, d.base_no bn
      from po_invoices i join po_documents d on d.id = i.document_id left join po_vendors v on v.id = d.vendor_id left join po_projects p on p.id = d.project_id
      where d.is_test is not true
        and (nullif(pr ->> 'status', '') is null or i.status = pr ->> 'status')
        and (fromd is null or i.inv_date >= fromd) and (tod is null or i.inv_date <= tod)
      order by i.inv_date desc, d.base_no limit lim offset ofs) t;
  elsif p_resource = 'vendors' then
    select coalesce(jsonb_agg(j order by nm), '[]'::jsonb) into res from (
      select jsonb_build_object('id', v.id, 'code', v.code, 'name', v.name, 'state', v.state, 'gstin', v.gstin, 'contact', v.contact, 'phone', v.phone, 'email', v.email, 'active', v.active) j, v.name nm
      from po_vendors v where (nullif(pr ->> 'active', '') is null or v.active = (pr ->> 'active')::boolean) order by v.name limit lim offset ofs) t;
  elsif p_resource = 'projects' then
    select coalesce(jsonb_agg(j order by nm), '[]'::jsonb) into res from (
      select jsonb_build_object('id', p.id, 'code', p.code, 'name', p.name, 'city', p.city, 'company', p.company_name, 'expense_type', p.expense_type, 'active', p.active) j, p.name nm
      from po_projects p order by p.name limit lim offset ofs) t;
  elsif p_resource = 'rfqs' then
    select coalesce(jsonb_agg(j order by dd desc, rn), '[]'::jsonb) into res from (
      select jsonb_build_object('id', r.id, 'rfq_no', r.rfq_no, 'project', p.name, 'title', r.title, 'due_date', r.due_date, 'status', r.status, 'awarded_vendor', v.name, 'created_at', r.created_at) j, r.created_at dd, r.rfq_no rn
      from po_rfqs r left join po_projects p on p.id = r.project_id left join po_vendors v on v.id = r.awarded_vendor
      where (nullif(pr ->> 'status', '') is null or r.status = pr ->> 'status')
      order by r.created_at desc limit lim offset ofs) t;
  else
    raise exception 'Unknown resource. Use orders, invoices, vendors, projects or rfqs.';
  end if;
  return jsonb_build_object('resource', p_resource, 'count', jsonb_array_length(res), 'offset', ofs, 'data', res);
end $$;

-- ---------- who may call what ----------
revoke execute on function public.vq_check(text) from public, anon, authenticated;
revoke execute on function public.vq_get(text), public.vq_submit(text, jsonb, jsonb), public.api_v1(text, text, jsonb) from public;
grant execute on function public.vq_get(text), public.vq_submit(text, jsonb, jsonb), public.api_v1(text, text, jsonb) to anon, authenticated;
revoke execute on function public.rfq_link_create(uuid, uuid), public.rfq_vq_close(uuid, boolean), public.rfq_vq_accept(uuid, uuid), public.api_key_create(text), public.api_key_revoke(uuid) from public, anon;
grant execute on function public.rfq_link_create(uuid, uuid), public.rfq_vq_close(uuid, boolean), public.rfq_vq_accept(uuid, uuid), public.api_key_create(text), public.api_key_revoke(uuid) to authenticated;

notify pgrst, 'reload schema';

-- ROLLBACK (only if needed):
-- drop function if exists public.vq_check(text), public.vq_get(text), public.vq_submit(text, jsonb, jsonb), public.rfq_link_create(uuid, uuid), public.rfq_vq_close(uuid, boolean),
--   public.rfq_vq_accept(uuid, uuid), public.api_key_create(text), public.api_key_revoke(uuid), public.api_v1(text, text, jsonb);
-- drop table if exists public.po_rfq_links, public.po_vendor_quotes, public.po_api_keys;
-- alter table public.po_rfqs drop column if exists vq_closed;
-- delete from public.po_settings where key in ('vendor_form', 'api_enabled');
