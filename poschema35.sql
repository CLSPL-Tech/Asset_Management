-- v35: Accounts handover becomes part of Pay.
-- Sending bills to Accounts emails a private link (no login, no time limit). Accounts enters amount, UTR and date once; then the link stops working.
-- The payment lands in po_payments like a manual "Record payment". Safe to run again.

create table if not exists po_acc_batches(
  id uuid primary key default gen_random_uuid(),
  token text unique not null,
  created_at timestamptz default now(),
  created_by_name text,
  note text,
  submitted_at timestamptz);
create table if not exists po_acc_lines(
  batch_id uuid not null references po_acc_batches(id) on delete cascade,
  invoice_id uuid not null,
  due numeric,
  paid_amount numeric,
  utr text,
  paid_on date,
  primary key (batch_id, invoice_id));
alter table po_acc_batches enable row level security;   -- no policies: only the functions below touch these tables
alter table po_acc_lines enable row level security;

create or replace function acc_bal(p_inv uuid) returns numeric language sql stable security definer set search_path to 'public' as $$
  select coalesce((select total from po_invoices where id = p_inv), 0) - coalesce((select sum(amount) from po_payments where invoice_id = p_inv), 0) $$;

-- Send one or more approved bills to Accounts. Returns the batch (the app then asks the mail function to send it).
create or replace function acc_batch_create(p_ids uuid[], p_note text default null) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare i po_invoices; b po_acc_batches; iv uuid;
begin
  perform po_need(array['procurement','admin']);
  if p_ids is null or coalesce(cardinality(p_ids), 0) = 0 then raise exception 'Pick at least one bill.'; end if;
  for iv in select distinct x from unnest(p_ids) x loop
    select * into i from po_invoices where po_invoices.id = iv;
    if i.id is null then raise exception 'Bill not found.'; end if;
    if i.status not in ('approved','part_paid') then raise exception 'Only an approved bill with a balance can be sent to Accounts (%).', coalesce(i.inv_no, i.base_no); end if;
    if acc_bal(iv) <= 0.005 then raise exception 'Nothing is left to pay on %.', coalesce(i.inv_no, i.base_no); end if;
  end loop;
  insert into po_acc_batches(token, created_by_name, note)
    values (replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), po_uname(), nullif(btrim(coalesce(p_note, '')), '')) returning * into b;
  for iv in select distinct x from unnest(p_ids) x loop
    insert into po_acc_lines(batch_id, invoice_id, due) values (b.id, iv, acc_bal(iv));
    update po_invoices set handed_at = now(), handed_by_name = po_uname(), handover_note = nullif(btrim(coalesce(p_note, '')), '') where po_invoices.id = iv;
    perform po_ev('invoice', iv, 'handover', 'Sent to Accounts' || coalesce('. ' || nullif(btrim(coalesce(p_note, '')), ''), ''));
  end loop;
  return jsonb_build_object('id', b.id, 'token', b.token);
end $$;

-- Everything the mail function needs for one batch. No password here.
create or replace function acc_batch_prepare(p_batch uuid, p_base text) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare b po_acc_batches; md text; fa text; fnm text; ib text; ae text; base text;
begin
  perform po_need(array['procurement','admin']);
  select * into b from po_acc_batches where id = p_batch;
  if b.id is null then raise exception 'Batch not found.'; end if;
  select value into md from po_settings where key = 'email_mode'; md := case when md = 'live' then 'live' else 'test' end;
  select btrim(value) into fa from po_settings where key = 'email_' || md || '_from';
  select btrim(value) into fnm from po_settings where key = 'email_' || md || '_name';
  select btrim(value) into ib from po_settings where key = 'email_test_inbox';
  select btrim(value) into ae from po_settings where key = 'accounts_email';
  if coalesce(fa, '') = '' or not exists (select 1 from vault.secrets where name = 'smtp_' || md) or (md = 'test' and coalesce(ib, '') = '') or (md = 'live' and coalesce(ae, '') = '') then
    return jsonb_build_object('configured', false, 'mode', md, 'need', case when md = 'live' and coalesce(ae, '') = '' then 'accounts_email' else 'smtp' end);
  end if;
  base := coalesce(p_base, '');
  if base !~ '^https://' then raise exception 'Bad page address.'; end if;
  return jsonb_build_object('configured', true, 'mode', md, 'from_addr', fa, 'from_name', nullif(fnm, ''),
    'to', case when md = 'test' then ib else ae end, 'accounts_email', ae, 'link', base || 'accounts.html?t=' || b.token, 'note', b.note, 'sent_by', b.created_by_name,
    'lines', (select coalesce(jsonb_agg(jsonb_build_object('inv_no', i.inv_no, 'base_no', i.base_no, 'kind', i.kind, 'vendor', v.name, 'project', p.name, 'due', l.due) order by v.name, i.inv_no), '[]'::jsonb)
              from po_acc_lines l join po_invoices i on i.id = l.invoice_id join po_documents d on d.id = i.document_id
              left join po_vendors v on v.id = d.vendor_id left join po_projects p on p.id = d.project_id where l.batch_id = b.id));
end $$;

create or replace function acc_batch_done(p_batch uuid, p_mode text, p_ok boolean, p_note text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare l record;
begin
  perform po_need(array['procurement','admin']);
  for l in select invoice_id from po_acc_lines where batch_id = p_batch loop
    perform po_ev('invoice', l.invoice_id, 'emailed', case when p_ok then 'Payment request emailed to Accounts' else 'Payment request email failed' end
      || ' (' || case when p_mode = 'live' then 'Live' else 'Test' end || ')' || coalesce('. ' || nullif(left(btrim(coalesce(p_note, '')), 300), ''), ''));
  end loop;
end $$;

-- The open link of a bill (so you can copy it again). Null when none is open.
create or replace function acc_link_for(p_invoice uuid) returns text language plpgsql stable security definer set search_path to 'public' as $$
begin
  perform po_need(array['procurement','admin']);
  return (select b.token from po_acc_batches b join po_acc_lines l on l.batch_id = b.id where l.invoice_id = p_invoice and b.submitted_at is null order by b.created_at desc limit 1);
end $$;

-- What the Accounts page shows (no login). state: invalid / open / done.
create or replace function acc_batch_view(p_token text) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare b po_acc_batches;
begin
  select * into b from po_acc_batches where token = coalesce(p_token, '');
  if b.id is null then return jsonb_build_object('state', 'invalid'); end if;
  if b.submitted_at is not null then return jsonb_build_object('state', 'done', 'submitted_at', b.submitted_at); end if;
  return jsonb_build_object('state', 'open', 'note', b.note, 'sent_by', b.created_by_name, 'sent_at', b.created_at,
    'lines', (select coalesce(jsonb_agg(jsonb_build_object('invoice_id', i.id, 'inv_no', i.inv_no, 'base_no', i.base_no, 'kind', i.kind, 'ra_no', i.ra_no, 'inv_date', i.inv_date,
                'vendor', v.name, 'project', p.name, 'total', i.total, 'due', greatest(acc_bal(i.id), 0)) order by v.name, i.inv_no), '[]'::jsonb)
              from po_acc_lines l join po_invoices i on i.id = l.invoice_id join po_documents d on d.id = i.document_id
              left join po_vendors v on v.id = d.vendor_id left join po_projects p on p.id = d.project_id where l.batch_id = b.id));
end $$;

-- Accounts submits once. rows: [{ invoice_id, amount, utr, date }]. Bills left out stay outstanding.
create or replace function acc_batch_submit(p_token text, p_rows jsonb) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare b po_acc_batches; r jsonb; iid uuid; amt numeric; v_utr text; dt date; i po_invoices; paid numeric; n int := 0; tot numeric := 0;
begin
  select * into b from po_acc_batches where token = coalesce(p_token, '') for update;
  if b.id is null then raise exception 'This link is not valid.'; end if;
  if b.submitted_at is not null then raise exception 'This form has already been submitted.'; end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then raise exception 'Nothing to submit.'; end if;
  -- check everything first, so a mistake changes nothing
  for r in select * from jsonb_array_elements(p_rows) loop
    amt := coalesce(nullif(r->>'amount', '')::numeric, 0);
    if amt = 0 then continue; end if;
    iid := (r->>'invoice_id')::uuid;
    if not exists (select 1 from po_acc_lines where batch_id = b.id and invoice_id = iid) then raise exception 'A bill in the form does not belong to this link.'; end if;
    select * into i from po_invoices where id = iid;
    if amt < 0 then raise exception 'Amounts cannot be negative.'; end if;
    if i.status not in ('approved','part_paid') then raise exception 'Bill % can no longer be paid.', coalesce(i.inv_no, i.base_no); end if;
    if btrim(coalesce(r->>'utr', '')) = '' then raise exception 'Enter the UTR number for bill %.', coalesce(i.inv_no, i.base_no); end if;
    if coalesce(nullif(r->>'date', ''), '') = '' then raise exception 'Enter the payment date for bill %.', coalesce(i.inv_no, i.base_no); end if;
    dt := (r->>'date')::date;
    if dt > current_date + 1 then raise exception 'The payment date for bill % is in the future.', coalesce(i.inv_no, i.base_no); end if;
    if amt > acc_bal(iid) + 0.005 then raise exception 'The amount for bill % is more than its balance (%).', coalesce(i.inv_no, i.base_no), round(acc_bal(iid), 2); end if;
    n := n + 1;
  end loop;
  if n = 0 then raise exception 'Enter an amount, UTR number and date for at least one bill.'; end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    amt := coalesce(nullif(r->>'amount', '')::numeric, 0);
    if amt = 0 then continue; end if;
    iid := (r->>'invoice_id')::uuid; v_utr := btrim(r->>'utr'); dt := (r->>'date')::date;
    select * into i from po_invoices where id = iid for update;
    insert into po_payments (invoice_id, amount, paid_on, ref, by_name) values (iid, amt, dt, 'UTR ' || v_utr, 'Accounts (link)');
    select coalesce(sum(amount), 0) into paid from po_payments where invoice_id = iid;
    update po_invoices set status = case when paid >= i.total - 0.005 then 'paid' else 'part_paid' end where id = iid;
    update po_acc_lines set paid_amount = amt, utr = v_utr, paid_on = dt where batch_id = b.id and invoice_id = iid;
    begin perform po_ev('invoice', iid, 'payment', amt::text || ' ref UTR ' || v_utr || ' (Accounts link)'); exception when others then null; end;
    tot := tot + amt;
  end loop;
  update po_acc_batches set submitted_at = now() where id = b.id;
  return jsonb_build_object('ok', true, 'bills', n, 'total', tot);
end $$;

revoke execute on function acc_bal(uuid), acc_batch_create(uuid[], text), acc_batch_prepare(uuid, text), acc_batch_done(uuid, text, boolean, text), acc_link_for(uuid),
  acc_batch_view(text), acc_batch_submit(text, jsonb) from public, anon, authenticated;
grant execute on function acc_batch_create(uuid[], text), acc_batch_prepare(uuid, text), acc_batch_done(uuid, text, boolean, text), acc_link_for(uuid) to authenticated;
grant execute on function acc_batch_view(text), acc_batch_submit(text, jsonb) to anon, authenticated;


-- ===== One Transfer for stock and assets (approval for every transfer) =====
alter table po_mtos add column if not exists to_room uuid;
alter table po_mtos add column if not exists to_store boolean not null default false;
alter table po_mto_lines add column if not exists asset_id uuid;
alter table po_mto_lines alter column item_id drop not null;
alter table po_mto_lines drop constraint if exists po_mto_lines_one_kind;
alter table po_mto_lines add constraint po_mto_lines_one_kind check ((item_id is not null) <> (asset_id is not null));

-- p_head: from_property (needed for stock lines), to_property, to_room, to_store, note
-- p_lines: [{item_id, qty}] for stock, [{asset_id}] for an asset. The item type decides, nothing else.
create or replace function public.mto_save(p_id uuid, p_head jsonb, p_lines jsonb) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare m po_mtos; nid uuid; x jsonb;
begin
  perform po_need(array['user','procurement','admin']);
  if p_id is null then
    insert into po_mtos (mto_no, created_by, created_by_name) values (po_seq_next('MTO-', 'po_mtos', 'mto_no'), auth.uid(), po_uname()) returning id into nid;
    perform po_ev('mto', nid, 'created', null);
  else
    select * into m from po_mtos where id = p_id;
    if m.id is null then raise exception 'Transfer not found.'; end if;
    if m.status <> 'draft' then raise exception 'Only a draft can be edited.'; end if;
    if not po_own(m.created_by) then raise exception 'You can only edit your own drafts.'; end if;
    nid := p_id;
  end if;
  update po_mtos set from_property = nullif(p_head ->> 'from_property', '')::uuid, to_property = nullif(p_head ->> 'to_property', '')::uuid,
    to_room = case when coalesce((p_head ->> 'to_store')::boolean, false) then null else nullif(p_head ->> 'to_room', '')::uuid end,
    to_store = coalesce((p_head ->> 'to_store')::boolean, false), note = p_head ->> 'note' where id = nid;
  delete from po_mto_lines where mto_id = nid;
  for x in select * from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) loop
    if nullif(x ->> 'asset_id', '') is not null then
      insert into po_mto_lines (mto_id, asset_id, qty) values (nid, (x ->> 'asset_id')::uuid, 1) on conflict do nothing;
    elsif nullif(x ->> 'item_id', '') is not null and coalesce((x ->> 'qty')::numeric, 0) > 0 then
      insert into po_mto_lines (mto_id, item_id, qty) values (nid, (x ->> 'item_id')::uuid, (x ->> 'qty')::numeric);
    end if;
  end loop;
  return nid;
end $$;

create or replace function public.mto_submit(p_id uuid) returns text
language plpgsql security definer set search_path to 'public' as $$
declare m po_mtos; res text; n int; l record; have numeric; a assets; s int := 0; k int := 0;
begin
  perform po_need(array['user','procurement','admin']);
  select * into m from po_mtos where id = p_id;
  if m.id is null then raise exception 'Transfer not found.'; end if;
  if m.status <> 'draft' then raise exception 'Only a draft can be submitted.'; end if;
  if not po_own(m.created_by) then raise exception 'You can only submit your own drafts.'; end if;
  select count(*) into n from po_mto_lines where mto_id = p_id;
  if n = 0 then raise exception 'Add at least one item or asset.'; end if;
  if m.to_property is null then raise exception 'Choose where it is going (project).'; end if;
  if not m.to_store and m.to_room is not null and not exists (select 1 from rooms where id = m.to_room and property_id = m.to_property) then raise exception 'That room does not belong to the project.'; end if;
  for l in select * from po_mto_lines where mto_id = p_id loop
    if l.asset_id is not null then
      k := k + 1;
      select * into a from assets where id = l.asset_id;
      if a.id is null or not a.active then raise exception 'An asset in the list is not available.'; end if;
      if a.property_id is null then raise exception 'AST-% is not assigned to a project yet. Install it first.', lpad(a.tag_no::text, 5, '0'); end if;
      if a.property_id = m.to_property and coalesce(a.in_store, false) = m.to_store and (m.to_store or a.room_id is not distinct from m.to_room) then
        raise exception 'AST-% is already there.', lpad(a.tag_no::text, 5, '0'); end if;
      if not m.to_store and m.to_room is null and a.property_id = m.to_property then raise exception 'Choose a room or the store for the assets.'; end if;
      if exists (select 1 from po_mto_lines x join po_mtos y on y.id = x.mto_id where x.asset_id = l.asset_id and y.status in ('draft','submitted') and y.id <> p_id) then
        raise exception 'AST-% is already in another open transfer.', lpad(a.tag_no::text, 5, '0'); end if;
    else
      s := s + 1;
      if m.from_property is null then raise exception 'Choose the sending project for the stock items.'; end if;
      if m.from_property = m.to_property then raise exception 'Stock must go to a different project.'; end if;
      select coalesce(qty, 0) into have from po_stock where property_id = m.from_property and item_id = l.item_id;
      if coalesce(have, 0) < l.qty then raise exception 'Not enough stock at the sending project (has %, asked %).', coalesce(have, 0), l.qty; end if;
    end if;
  end loop;
  if k > 0 and not m.to_store and m.to_room is null then raise exception 'Choose a room or the store for the assets.'; end if;
  update po_mtos set status = 'submitted' where id = p_id;
  res := po_flow_start('mto', 'mto', p_id, null, 0, m.mto_no || ' ' || s || ' stock, ' || k || ' assets');
  if res = 'auto' then raise exception 'Transfers need approval, but no approver is set. Set the approvers for Transfer in Approval settings first.'; end if;
  return res;
end $$;

create or replace function public.po_mto_apply(p_id uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare m po_mtos; l record; a assets; who text;
begin
  select * into m from po_mtos where id = p_id;
  select coalesce(nullif(full_name, ''), email) into who from profiles where id = auth.uid();
  for l in select * from po_mto_lines where mto_id = p_id loop
    if l.asset_id is not null then
      select * into a from assets where id = l.asset_id for update;
      if a.id is null or not a.active then raise exception 'An asset in this transfer is no longer available.'; end if;
      insert into movements (asset_id, kind, from_property, from_room, from_store, to_property, to_room, to_store, note, done_by_name)
        values (l.asset_id, 'transfer', a.property_id, a.room_id, a.in_store, m.to_property, case when m.to_store then null else m.to_room end, m.to_store, coalesce(m.note, '') || ' (' || m.mto_no || ')', coalesce(who, po_uname()));
      update assets set property_id = m.to_property, room_id = case when m.to_store then null else m.to_room end, in_store = m.to_store, updated_at = now() where id = l.asset_id;
    else
      perform po_stock_post(m.from_property, l.item_id, -l.qty, 'mto_out', m.mto_no, null);
      perform po_stock_post(m.to_property, l.item_id, l.qty, 'mto_in', m.mto_no, null);
    end if;
  end loop;
  update po_mtos set status = 'approved' where id = p_id;
end $$;

-- Asset screens ask for a transfer instead of moving directly: create + submit in one step.
create or replace function public.mto_request_assets(p_assets uuid[], p_property uuid, p_room uuid, p_to_store boolean, p_note text) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare nid uuid; res text; ids jsonb;
begin
  perform po_need(array['user','procurement','admin']);
  select coalesce(jsonb_agg(jsonb_build_object('asset_id', x)), '[]'::jsonb) into ids from unnest(p_assets) x;
  nid := mto_save(null, jsonb_build_object('to_property', p_property, 'to_room', p_room, 'to_store', coalesce(p_to_store, false), 'note', p_note), ids);
  res := mto_submit(nid);
  return jsonb_build_object('id', nid, 'result', res, 'no', (select mto_no from po_mtos where id = nid));
end $$;

-- Assets can no longer be moved directly: every transfer goes through approval.
revoke execute on function public.transfer_asset(uuid, uuid, uuid, boolean, text, double precision, double precision) from public, anon, authenticated;
revoke execute on function public.mto_request_assets(uuid[], uuid, uuid, boolean, text) from public, anon;
grant execute on function public.mto_request_assets(uuid[], uuid, uuid, boolean, text) to authenticated;

-- ===== Discard also covers stock write-off =====
alter table po_discards alter column asset_id drop not null;
alter table po_discards add column if not exists property_id uuid;
alter table po_discards add column if not exists item_id uuid;
alter table po_discards add column if not exists qty numeric;
alter table po_discards drop constraint if exists po_discards_one_kind;
alter table po_discards add constraint po_discards_one_kind check ((asset_id is not null) <> (item_id is not null));

create or replace function public.discard_create_stock(p_property uuid, p_item uuid, p_qty numeric, p_method text, p_reason text, p_recovery numeric, p_note text) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare nid uuid; have numeric;
begin
  perform po_need(array['user','procurement','admin']);
  if p_property is null or p_item is null then raise exception 'Choose the project and the item.'; end if;
  if coalesce(p_qty, 0) <= 0 then raise exception 'Enter the quantity to write off.'; end if;
  if btrim(coalesce(p_reason, '')) = '' then raise exception 'Give the reason for discarding.'; end if;
  select coalesce(qty, 0) into have from po_stock where property_id = p_property and item_id = p_item;
  if coalesce(have, 0) < p_qty then raise exception 'Not enough stock (has %, asked %).', coalesce(have, 0), p_qty; end if;
  insert into po_discards (discard_no, property_id, item_id, qty, method, reason, recovery_value, note, created_by, created_by_name)
    values (po_seq_next('DIS-', 'po_discards', 'discard_no'), p_property, p_item, p_qty, p_method, btrim(p_reason), coalesce(p_recovery, 0), nullif(btrim(coalesce(p_note, '')), ''), auth.uid(), po_uname()) returning id into nid;
  perform po_ev('discard', nid, 'created', null);
  return nid;
end $$;

create or replace function public.discard_submit(p_id uuid) returns text
language plpgsql security definer set search_path to 'public' as $$
declare d po_discards; a assets; pj uuid; res text; have numeric; lbl text; amt numeric;
begin
  perform po_need(array['user','procurement','admin']);
  select * into d from po_discards where id = p_id;
  if d.id is null then raise exception 'Discard not found.'; end if;
  if d.status <> 'draft' then raise exception 'Only a draft can be submitted.'; end if;
  if not po_own(d.created_by) then raise exception 'You can only submit your own drafts.'; end if;
  if d.asset_id is not null then
    select * into a from assets where id = d.asset_id;
    pj := a.property_id; amt := coalesce(a.purchase_cost, 0);
    lbl := d.discard_no || ' AST-' || lpad(a.tag_no::text, 5, '0') || ' ' || a.item_type;
  else
    select coalesce(qty, 0) into have from po_stock where property_id = d.property_id and item_id = d.item_id;
    if coalesce(have, 0) < d.qty then raise exception 'Not enough stock any more (has %, asked %).', coalesce(have, 0), d.qty; end if;
    pj := null; amt := 0;
    lbl := d.discard_no || ' stock ' || d.qty || ' x ' || coalesce((select name from po_items where id = d.item_id), '');
  end if;
  update po_discards set status = 'submitted' where id = p_id;
  res := po_flow_start('discard', 'discard', p_id, pj, amt, lbl);
  if res = 'auto' then perform po_flow_apply('discard', p_id, 'Auto-approved (no approver set)'); end if;
  return res;
end $$;

create or replace function public.po_discard_apply(p_id uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare d po_discards;
begin
  select * into d from po_discards where id = p_id for update;
  if d.asset_id is not null then
    update assets set active = false, updated_at = now() where id = d.asset_id;
    insert into movements (asset_id, kind, note, done_by_name) values (d.asset_id, 'deactivate', 'Discarded (' || d.method || '): ' || d.reason, po_uname());
  else
    perform po_stock_post(d.property_id, d.item_id, -d.qty, 'issue', d.discard_no, 'Written off (' || d.method || '): ' || d.reason);
  end if;
  update po_discards set status = 'approved' where id = p_id;
end $$;

revoke execute on function public.discard_create_stock(uuid, uuid, numeric, text, text, numeric, text) from public, anon;
grant execute on function public.discard_create_stock(uuid, uuid, numeric, text, text, numeric, text) to authenticated;

-- Rollback: drop function acc_bal(uuid), acc_batch_create(uuid[], text), acc_batch_prepare(uuid, text), acc_batch_done(uuid, text, boolean, text), acc_link_for(uuid), acc_batch_view(text), acc_batch_submit(text, jsonb);
--           drop table po_acc_lines, po_acc_batches;
