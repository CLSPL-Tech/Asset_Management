-- =====================================================================
-- v36: quote form and award redesign.
--  * vendor can change the quantity per item, add extra lines and attach a PDF or Word quote
--  * award item by item (different vendors can win different items); no "3 vendors" rule
--  * one PO / WO per awarded vendor from the same RFQ
-- Run once in the Supabase SQL editor. Safe to run twice. Nothing is deleted.
-- Rollback: see the note at the bottom.
-- =====================================================================

alter table public.po_quotes add column if not exists qty numeric;                       -- quantity the vendor offered (null = as asked)
alter table public.po_rfq_items add column if not exists added_by_vendor uuid references public.po_vendors(id);   -- extra line added by a vendor
alter table public.po_vendor_quotes add column if not exists extras jsonb not null default '[]'::jsonb;
alter table public.po_vendor_quotes add column if not exists file_path text;
alter table public.po_vendor_quotes add column if not exists file_name text;

create table if not exists public.po_rfq_awards (
  rfq_id uuid not null references public.po_rfqs(id) on delete cascade,
  rfq_item_id uuid not null references public.po_rfq_items(id) on delete cascade,
  vendor_id uuid not null references public.po_vendors(id),
  primary key (rfq_id, rfq_item_id));
alter table public.po_rfq_awards enable row level security;
revoke all on public.po_rfq_awards from anon;
drop policy if exists po_rfq_awards_sel on public.po_rfq_awards;
create policy po_rfq_awards_sel on public.po_rfq_awards for select to authenticated using (po_role() is not null);
revoke insert, update, delete on public.po_rfq_awards from authenticated;

-- ---------- file storage for vendor quote attachments ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('vendor-quotes', 'vendor-quotes', false, 5242880,
  array['application/pdf', 'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'])
on conflict (id) do update set file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types, public = false;

create or replace function public.vq_token_ok(p_token text) returns boolean
language plpgsql security definer set search_path to 'public' as $$
begin
  return coalesce((vq_check(p_token) ->> 'ok')::boolean, false);
end $$;
revoke execute on function public.vq_token_ok(text) from public;
grant execute on function public.vq_token_ok(text) to anon, authenticated;

drop policy if exists vq_files_ins on storage.objects;
create policy vq_files_ins on storage.objects for insert to anon, authenticated
  with check (bucket_id = 'vendor-quotes' and public.vq_token_ok((storage.foldername(name))[1]));
drop policy if exists vq_files_sel on storage.objects;
create policy vq_files_sel on storage.objects for select to authenticated
  using (bucket_id = 'vendor-quotes' and po_role() in ('procurement', 'admin'));

-- ---------- vendor side ----------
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
                       from po_rfq_items i where i.rfq_id = d.id and i.added_by_vendor is null), '[]'::jsonb),
    'last', case when lq.id is null then null else jsonb_build_object('version', lq.version, 'submitted_at', lq.submitted_at, 'quote_date', lq.quote_date, 'contact', lq.contact, 'quote_ref', lq.quote_ref, 'payment_terms', lq.payment_terms, 'validity_days', lq.validity_days, 'remarks', lq.remarks, 'lines', lq.lines, 'extras', lq.extras, 'file_name', lq.file_name) end);
end $$;

drop function if exists public.vq_submit(text, jsonb, jsonb);
create or replace function public.vq_submit(p_token text, p_info jsonb, p_lines jsonb, p_extras jsonb default '[]'::jsonb, p_file jsonb default null) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare c jsonb := vq_check(p_token); rid uuid; vid uuid; q jsonb; clean jsonb := '[]'::jsonb; cx jsonb := '[]'::jsonb; r numeric; ld int; ver int; n int; qv numeric; g numeric;
  fpath text; fname text; nm text;
begin
  if not (c ->> 'ok')::boolean then raise exception '%', coalesce(c ->> 'reason', 'This link is not valid.'); end if;
  rid := (c ->> 'rfq_id')::uuid; vid := (c ->> 'vendor_id')::uuid;
  if jsonb_typeof(coalesce(p_lines, 'null'::jsonb)) <> 'array' or jsonb_array_length(p_lines) > 500 then raise exception 'The quote lines are not valid.'; end if;
  for q in select * from jsonb_array_elements(p_lines) loop
    if not exists (select 1 from po_rfq_items where id = (q ->> 'item_id')::uuid and rfq_id = rid and added_by_vendor is null) then raise exception 'Unknown item in the quote.'; end if;
    begin r := nullif(btrim(coalesce(q ->> 'rate', '')), '')::numeric; exception when others then raise exception 'A rate is not a number.'; end;
    if r is null then continue; end if;
    if r <= 0 or r > 1000000000 then raise exception 'Rates must be more than 0.'; end if;
    begin ld := nullif(btrim(coalesce(q ->> 'lead_days', '')), '')::int; exception when others then raise exception 'Delivery days must be a whole number.'; end;
    if ld is not null and (ld < 0 or ld > 3650) then raise exception 'Delivery days look wrong.'; end if;
    begin qv := nullif(btrim(coalesce(q ->> 'qty', '')), '')::numeric; exception when others then raise exception 'A quantity is not a number.'; end;
    if qv is not null and (qv <= 0 or qv > 1000000000) then raise exception 'Quantities must be more than 0.'; end if;
    clean := clean || jsonb_build_object('item_id', q ->> 'item_id', 'rate', r, 'qty', qv, 'lead_days', ld, 'note', left(nullif(btrim(coalesce(q ->> 'note', '')), ''), 500));
  end loop;
  if jsonb_typeof(coalesce(p_extras, '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_extras, '[]'::jsonb)) > 30 then raise exception 'The extra lines are not valid.'; end if;
  for q in select * from jsonb_array_elements(coalesce(p_extras, '[]'::jsonb)) loop
    nm := left(btrim(coalesce(q ->> 'item_name', '')), 200);
    if nm = '' then continue; end if;
    begin r := nullif(btrim(coalesce(q ->> 'rate', '')), '')::numeric; qv := nullif(btrim(coalesce(q ->> 'qty', '')), '')::numeric; g := coalesce(nullif(btrim(coalesce(q ->> 'gst', '')), '')::numeric, 18);
    exception when others then raise exception 'An extra line has a quantity, rate or GST that is not a number.'; end;
    if r is null or r <= 0 or r > 1000000000 then raise exception 'Enter a rate for the extra line "%".', nm; end if;
    if qv is null or qv <= 0 or qv > 1000000000 then raise exception 'Enter a quantity for the extra line "%".', nm; end if;
    if g < 0 or g > 100 then raise exception 'GST for "%" must be between 0 and 100.', nm; end if;
    cx := cx || jsonb_build_object('item_name', nm, 'description', left(nullif(btrim(coalesce(q ->> 'description', '')), ''), 300), 'unit', left(nullif(btrim(coalesce(q ->> 'unit', '')), ''), 30),
      'qty', qv, 'rate', r, 'gst', g, 'note', left(nullif(btrim(coalesce(q ->> 'note', '')), ''), 300));
  end loop;
  if jsonb_array_length(clean) = 0 and jsonb_array_length(cx) = 0 then raise exception 'Enter a rate for at least one item.'; end if;
  if p_file is not null and jsonb_typeof(p_file) = 'object' and nullif(p_file ->> 'path', '') is not null then
    fpath := p_file ->> 'path'; fname := left(coalesce(nullif(p_file ->> 'name', ''), 'quotation'), 200);
    if split_part(fpath, '/', 1) <> p_token or length(fpath) > 400 then raise exception 'The attached file is not valid.'; end if;
  end if;
  select count(*), coalesce(max(version), 0) + 1 into n, ver from po_vendor_quotes where rfq_id = rid and vendor_id = vid;
  if n >= 50 then raise exception 'Too many submissions for this request. Please contact the procurement team.'; end if;
  insert into po_vendor_quotes (rfq_id, vendor_id, version, quote_date, contact, quote_ref, payment_terms, validity_days, remarks, lines, extras, file_path, file_name)
  values (rid, vid, ver,
    case when nullif(p_info ->> 'quote_date', '') is null then null else (p_info ->> 'quote_date')::date end,
    left(nullif(btrim(coalesce(p_info ->> 'contact', '')), ''), 200), left(nullif(btrim(coalesce(p_info ->> 'quote_ref', '')), ''), 100),
    left(nullif(btrim(coalesce(p_info ->> 'payment_terms', '')), ''), 300),
    case when nullif(btrim(coalesce(p_info ->> 'validity_days', '')), '') is null then null else least(greatest((p_info ->> 'validity_days')::int, 0), 3650) end,
    left(nullif(btrim(coalesce(p_info ->> 'remarks', '')), ''), 1000), clean, cx, fpath, fname);
  return jsonb_build_object('ok', true, 'version', ver, 'lines', jsonb_array_length(clean), 'extras', jsonb_array_length(cx));
end $$;
revoke execute on function public.vq_submit(text, jsonb, jsonb, jsonb, jsonb) from public;
grant execute on function public.vq_submit(text, jsonb, jsonb, jsonb, jsonb) to anon, authenticated;

-- ---------- procurement side ----------
create or replace function public.rfq_save_quotes(p_rfq uuid, p_vendor uuid, p_quotes jsonb) returns void
language plpgsql security definer set search_path to 'public' as $$
declare d po_rfqs; q jsonb;
begin
  perform po_need(array['procurement','admin']);
  select * into d from po_rfqs where id = p_rfq;
  if d.id is null then raise exception 'RFQ not found.'; end if;
  if d.status <> 'open' then raise exception 'Quotes can be entered only while the RFQ is open.'; end if;
  if not exists (select 1 from po_rfq_vendors where rfq_id = p_rfq and vendor_id = p_vendor) then raise exception 'That vendor was not invited.'; end if;
  for q in select * from jsonb_array_elements(coalesce(p_quotes, '[]'::jsonb)) loop
    if not exists (select 1 from po_rfq_items where id = (q ->> 'item_id')::uuid and rfq_id = p_rfq) then raise exception 'Unknown item.'; end if;
    if coalesce((q ->> 'rate')::numeric, 0) <= 0 then
      delete from po_quotes where rfq_id = p_rfq and vendor_id = p_vendor and rfq_item_id = (q ->> 'item_id')::uuid;
      delete from po_rfq_awards where rfq_id = p_rfq and vendor_id = p_vendor and rfq_item_id = (q ->> 'item_id')::uuid;
    else
      insert into po_quotes (rfq_id, vendor_id, rfq_item_id, rate, negotiated_rate, lead_days, note)
      values (p_rfq, p_vendor, (q ->> 'item_id')::uuid, (q ->> 'rate')::numeric, nullif(q ->> 'negotiated', '')::numeric, nullif(q ->> 'lead_days', '')::int, q ->> 'note')
      on conflict (rfq_id, vendor_id, rfq_item_id) do update set rate = excluded.rate, negotiated_rate = excluded.negotiated_rate, lead_days = excluded.lead_days, note = excluded.note;
    end if;
  end loop;
  perform po_ev('rfq', p_rfq, 'quotes saved', (select name from po_vendors where id = p_vendor));
end $$;

create or replace function public.rfq_vq_accept(p_rfq uuid, p_vendor uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare d po_rfqs; s po_vendor_quotes; q jsonb; me text; later boolean; r numeric; iid uuid; ex po_quotes; qv numeric; iq numeric; ln int; xi po_rfq_items;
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
    qv := nullif(q ->> 'qty', '')::numeric; select qty into iq from po_rfq_items where id = iid;
    if qv is not null and qv = iq then qv := null; end if;     -- same as asked: nothing to flag
    select * into ex from po_quotes where rfq_id = p_rfq and vendor_id = p_vendor and rfq_item_id = iid;
    if later and ex.rfq_item_id is not null then
      update po_quotes set negotiated_rate = case when r = ex.rate then null else r end, qty = qv,
        lead_days = coalesce(nullif(q ->> 'lead_days', '')::int, lead_days), note = coalesce(nullif(q ->> 'note', ''), note)
      where rfq_id = p_rfq and vendor_id = p_vendor and rfq_item_id = iid;
    else
      insert into po_quotes (rfq_id, vendor_id, rfq_item_id, rate, negotiated_rate, qty, lead_days, note)
      values (p_rfq, p_vendor, iid, r, null, qv, nullif(q ->> 'lead_days', '')::int, nullif(q ->> 'note', ''))
      on conflict (rfq_id, vendor_id, rfq_item_id) do update set rate = excluded.rate, negotiated_rate = null, qty = excluded.qty, lead_days = excluded.lead_days, note = excluded.note;
    end if;
  end loop;
  -- extra lines the vendor added become items of this RFQ that only this vendor quoted
  for q in select * from jsonb_array_elements(coalesce(s.extras, '[]'::jsonb)) loop
    select * into xi from po_rfq_items where rfq_id = p_rfq and added_by_vendor = p_vendor and lower(item_name) = lower(q ->> 'item_name') limit 1;
    if xi.id is null then
      select coalesce(max(line_no), 0) + 1 into ln from po_rfq_items where rfq_id = p_rfq;
      insert into po_rfq_items (rfq_id, line_no, item_name, description, unit, qty, gst, added_by_vendor)
      values (p_rfq, ln, q ->> 'item_name', q ->> 'description', q ->> 'unit', (q ->> 'qty')::numeric, coalesce((q ->> 'gst')::numeric, 18), p_vendor) returning id into iid;
    else
      iid := xi.id;
      update po_rfq_items set description = q ->> 'description', unit = q ->> 'unit', qty = (q ->> 'qty')::numeric, gst = coalesce((q ->> 'gst')::numeric, 18) where id = iid;
    end if;
    insert into po_quotes (rfq_id, vendor_id, rfq_item_id, rate, negotiated_rate, qty, lead_days, note)
    values (p_rfq, p_vendor, iid, (q ->> 'rate')::numeric, null, null, null, nullif(q ->> 'note', ''))
    on conflict (rfq_id, vendor_id, rfq_item_id) do update set rate = excluded.rate, negotiated_rate = null, note = excluded.note;
  end loop;
  update po_rfq_vendors set
    quote_date = coalesce(s.quote_date, (s.submitted_at at time zone 'Asia/Kolkata')::date),
    contact = coalesce(s.contact, contact), quote_ref = coalesce(s.quote_ref, quote_ref), payment_terms = coalesce(s.payment_terms, payment_terms),
    remarks = nullif(btrim(case when s.validity_days is not null then 'Valid ' || s.validity_days || ' days. ' else '' end || coalesce(s.remarks, '')), '')
  where rfq_id = p_rfq and vendor_id = p_vendor;
  select email into me from auth.users where id = auth.uid();
  update po_vendor_quotes set accepted_at = now(), accepted_by_name = me where id = s.id;
end $$;

-- item-wise award: p_awards = [{"item_id": "...", "vendor_id": "..."}, ...]
create or replace function public.rfq_award_items(p_id uuid, p_awards jsonb, p_note text default null) returns text
language plpgsql security definer set search_path to 'public' as $$
declare d po_rfqs; a jsonb; amt numeric; res text; iid uuid; vid uuid; vn int; only_v uuid; rv po_rfq_vendors; names text;
begin
  perform po_need(array['procurement','admin']);
  select * into d from po_rfqs where id = p_id;
  if d.id is null then raise exception 'RFQ not found.'; end if;
  if d.status <> 'open' then raise exception 'The RFQ must be open to award it.'; end if;
  if jsonb_typeof(coalesce(p_awards, 'null'::jsonb)) <> 'array' or jsonb_array_length(p_awards) = 0 then raise exception 'Choose a vendor for at least one item.'; end if;
  delete from po_rfq_awards where rfq_id = p_id;
  for a in select * from jsonb_array_elements(p_awards) loop
    iid := (a ->> 'item_id')::uuid; vid := (a ->> 'vendor_id')::uuid;
    if not exists (select 1 from po_rfq_items where id = iid and rfq_id = p_id) then raise exception 'Unknown item.'; end if;
    if not exists (select 1 from po_quotes where rfq_id = p_id and vendor_id = vid and rfq_item_id = iid) then raise exception 'A chosen vendor has not quoted one of the items.'; end if;
    insert into po_rfq_awards (rfq_id, rfq_item_id, vendor_id) values (p_id, iid, vid) on conflict (rfq_id, rfq_item_id) do update set vendor_id = excluded.vendor_id;
  end loop;
  for vid in select distinct vendor_id from po_rfq_awards where rfq_id = p_id loop
    select * into rv from po_rfq_vendors where rfq_id = p_id and vendor_id = vid;
    if rv.quote_date is null then raise exception 'Enter the quote date for % (Vendor details).', (select name from po_vendors where id = vid); end if;
  end loop;
  select coalesce(sum(coalesce(q.qty, i.qty) * coalesce(q.negotiated_rate, q.rate)), 0) into amt
    from po_rfq_awards w join po_rfq_items i on i.id = w.rfq_item_id join po_quotes q on q.rfq_item_id = i.id and q.vendor_id = w.vendor_id where w.rfq_id = p_id;
  select count(distinct vendor_id), (array_agg(distinct vendor_id))[1] into vn, only_v from po_rfq_awards where rfq_id = p_id;
  select string_agg(name, ', ' order by name) into names from po_vendors where id in (select vendor_id from po_rfq_awards where rfq_id = p_id);
  update po_rfqs set status = 'submitted', awarded_vendor = case when vn = 1 then only_v else null end, exception_reason = null, recommend_note = nullif(btrim(coalesce(p_note, '')), '') where id = p_id;
  res := po_flow_start('award', 'rfq', p_id, d.project_id, amt, d.rfq_no || ' award to ' || names);
  if res = 'auto' then perform po_flow_apply('rfq', p_id, 'Auto-approved (no approver set)'); end if;
  return res;
end $$;
revoke execute on function public.rfq_award_items(uuid, jsonb, text) from public, anon;
grant execute on function public.rfq_award_items(uuid, jsonb, text) to authenticated;

-- the old one-vendor call now awards every item that vendor quoted, with no 3-vendor rule
create or replace function public.rfq_award(p_id uuid, p_vendor uuid, p_reason text default null, p_note text default null) returns text
language plpgsql security definer set search_path to 'public' as $$
begin
  return rfq_award_items(p_id, (select coalesce(jsonb_agg(jsonb_build_object('item_id', q.rfq_item_id, 'vendor_id', p_vendor)), '[]'::jsonb) from po_quotes q where q.rfq_id = p_id and q.vendor_id = p_vendor), p_note);
end $$;

-- one PO / WO per awarded vendor
drop function if exists public.rfq_create_po(uuid, text);
create or replace function public.rfq_create_po(p_id uuid, p_type text, p_vendor uuid default null) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare d po_rfqs; nid uuid; et text; v uuid; legacy boolean; remaining int;
begin
  perform po_need(array['procurement','admin']);
  select * into d from po_rfqs where id = p_id;
  if d.id is null then raise exception 'RFQ not found.'; end if;
  if d.status <> 'awarded' then raise exception 'The award must be approved first.'; end if;
  legacy := not exists (select 1 from po_rfq_awards where rfq_id = p_id);
  if legacy then v := d.awarded_vendor;
  else
    v := p_vendor;
    if v is null then
      select a.vendor_id into v from po_rfq_awards a where a.rfq_id = p_id
        and not exists (select 1 from po_documents x where x.rfq_id = p_id and x.vendor_id = a.vendor_id and x.status <> 'void') order by a.vendor_id limit 1;
    end if;
    if v is null or not exists (select 1 from po_rfq_awards where rfq_id = p_id and vendor_id = v) then raise exception 'No awarded items for that vendor.'; end if;
  end if;
  if exists (select 1 from po_documents x where x.rfq_id = p_id and x.vendor_id = v and x.status <> 'void') then raise exception 'An order for this vendor already exists from this RFQ.'; end if;
  nid := po_create(p_type, d.project_id);
  select expense_type into et from po_indents where id = d.indent_id;
  update po_documents set vendor_id = v, indent_id = d.indent_id, rfq_id = p_id, narration = left(coalesce(d.title, d.rfq_no), 200), expense_type = coalesce(nullif(btrim(et), ''), expense_type) where id = nid;
  insert into po_doc_items (document_id, line_no, item_code, item_name, description, hsn, unit, qty, rate, gst)
    select nid, row_number() over (order by i.line_no), i.item_code, i.item_name, i.description, i.hsn, i.unit, coalesce(q.qty, i.qty), coalesce(q.negotiated_rate, q.rate), i.gst
      from po_rfq_items i join po_quotes q on q.rfq_item_id = i.id and q.vendor_id = v
     where i.rfq_id = p_id and (legacy or exists (select 1 from po_rfq_awards w where w.rfq_id = p_id and w.rfq_item_id = i.id and w.vendor_id = v)) order by i.line_no;
  perform po_recalc(nid);
  if legacy then remaining := 0;
  else select count(distinct a.vendor_id) into remaining from po_rfq_awards a where a.rfq_id = p_id
    and not exists (select 1 from po_documents x where x.rfq_id = p_id and x.vendor_id = a.vendor_id and x.status <> 'void'); end if;
  if remaining = 0 then
    update po_rfqs set status = 'ordered' where id = p_id;
    if d.indent_id is not null then update po_indents set status = 'ordered', updated_at = now() where id = d.indent_id; end if;
  end if;
  perform po_ev('rfq', p_id, case when remaining = 0 then 'ordered' else 'order created, others still to create' end, (select base_no from po_documents where id = nid));
  return nid;
end $$;
revoke execute on function public.rfq_create_po(uuid, text, uuid) from public, anon;
grant execute on function public.rfq_create_po(uuid, text, uuid) to authenticated;

-- Rollback (only if needed): restore rfq_create_po(uuid, text), vq_submit(text, jsonb, jsonb), rfq_vq_accept, rfq_save_quotes, vq_get from poschema29/32.
-- The new columns and po_rfq_awards table can stay; they do no harm.
