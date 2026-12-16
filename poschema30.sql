-- =====================================================================
-- v30: bills follow Receive, and an advance is recovered on the bill.
--  * po_match also returns received (taxable, GST), billed (taxable, GST), advance recovered and advance left.
--    The "invoiced and advance together" warning now subtracts the advance already recovered on bills.
--  * invoice_save (plain bill): new optional "advance adjusted" (mobil_amt). Total = taxable + GST - advance adjusted.
--  * invoice_save_ra: advance recovery cannot be more than the advance left. When the box is left empty and the
--    order has an advance booked, the recovery is pro-rata (the last bill recovers what is left).
--  * ra_prepare: now returns the received quantity per item and the advance position.
-- Run once in the Supabase SQL editor. Safe to run twice. Rollback: poschema30_rollback.sql
-- =====================================================================

-- advance position of one order: advance booked, and recovered on other bills (any status except the bill being edited)
create or replace function public.bill_adv_state(p_base text, p_exclude uuid default null)
returns jsonb language sql stable security definer set search_path to 'public' as $$
  select jsonb_build_object(
    'advance', coalesce((select sum(total) from po_invoices where base_no = p_base and kind = 'advance' and status in ('submitted','approved','part_paid','paid')), 0),
    'recovered', coalesce((select sum(mobil_amt) from po_invoices where base_no = p_base and kind in ('bill','ra') and id is distinct from p_exclude), 0))
$$;

-- default recovery for a bill of value p_this (taxable + GST): pro-rata to the order value; the last bill takes what is left
create or replace function public.adv_default(p_base text, p_exclude uuid, p_this numeric)
returns numeric language plpgsql stable security definer set search_path to 'public' as $$
declare st jsonb; adv numeric; lft numeric; ord numeric; bef numeric;
begin
  st := bill_adv_state(p_base, p_exclude);
  adv := (st ->> 'advance')::numeric; lft := adv - (st ->> 'recovered')::numeric;
  if lft <= 0.004 or coalesce(p_this, 0) <= 0 then return 0; end if;
  select grand_total into ord from po_documents where id = po_latest_issued(p_base);
  select coalesce(sum(taxable + gst), 0) into bef from po_invoices
    where base_no = p_base and kind in ('bill','ra') and status in ('submitted','approved','part_paid','paid') and id is distinct from p_exclude;
  if coalesce(ord, 0) <= 0 or bef + p_this >= ord - 0.5 then return round(lft, 2); end if;
  return round(least(lft, adv * p_this / ord), 2);
end $$;

create or replace function public.po_match(p_base text) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $function$
declare did uuid; ordered numeric := 0; recv numeric := 0; inv numeric := 0; adv numeric := 0; paid numeric := 0; tol numeric; f numeric;
  rt numeric := 0; rg numeric := 0; it numeric := 0; ig numeric := 0; rec numeric := 0;
begin
  perform po_need(array['user','procurement','admin']);
  did := po_latest_issued(p_base);
  if did is null then return null; end if;
  select grand_total into ordered from po_documents where id = did;
  f := po_gst_factor(did);
  select coalesce(sum(l.qty_accepted * l.rate), 0), coalesce(sum(l.qty_accepted * l.rate * l.gst / 100.0 * f), 0) into rt, rg
    from po_receipt_lines l join po_receipts r on r.id = l.receipt_id where r.base_no = p_base and r.status = 'approved';
  recv := rt + rg;
  select coalesce(sum(taxable) filter (where kind in ('bill','ra')), 0), coalesce(sum(gst) filter (where kind in ('bill','ra')), 0),
         coalesce(sum(total) filter (where kind = 'advance'), 0), coalesce(sum(mobil_amt) filter (where kind in ('bill','ra')), 0)
    into it, ig, adv, rec from po_invoices where base_no = p_base and status in ('submitted','approved','part_paid','paid');
  inv := it + ig; rec := least(rec, adv);
  select coalesce(sum(p.amount), 0) into paid from po_payments p join po_invoices i on i.id = p.invoice_id where i.base_no = p_base;
  select coalesce((select value::numeric from po_settings where key = 'match_tolerance_pct'), 2) into tol;
  return jsonb_build_object('document_id', did, 'ordered', ordered, 'received', round(recv, 2), 'invoiced', inv, 'advance', adv, 'paid', paid,
    'tolerance_pct', tol,
    'recv_taxable', round(rt, 2), 'recv_gst', round(rg, 2), 'inv_taxable', it, 'inv_gst', ig,
    'adv_recovered', rec, 'adv_left', greatest(adv - rec, 0),
    'unbilled_taxable', round(greatest(rt - it, 0), 2), 'unbilled_gst', round(greatest(rg - ig, 0), 2),
    'balance_to_pay', round((select coalesce(sum(total), 0) from po_invoices where base_no = p_base and status in ('submitted','approved','part_paid','paid')) - paid, 2),
    'flags', to_jsonb(array_remove(array[
      case when recv > ordered * (1 + tol / 100) + 0.5 then 'Received value is more than the order value.' end,
      case when inv > recv * (1 + tol / 100) + 0.5 then 'Invoiced is more than the received value.' end,
      case when inv + adv - rec > ordered * (1 + tol / 100) + 0.5 then 'Invoiced and advance together are more than the order value.' end], null)));
end $function$;

-- plain bill / advance: bills can now deduct the advance already paid
create or replace function public.invoice_save(p_id uuid, p_doc uuid, p_head jsonb) returns uuid
language plpgsql security definer set search_path to 'public' as $function$
declare d po_documents; i po_invoices; nid uuid; tx numeric; g numeric; k text; mob numeric := 0; st jsonb; lft numeric; bs text;
begin
  perform po_need(array['user','procurement','admin']);
  tx := coalesce((p_head ->> 'taxable')::numeric, 0); g := coalesce((p_head ->> 'gst')::numeric, 0);
  k := case when p_head ->> 'kind' = 'advance' then 'advance' else 'bill' end;
  if btrim(coalesce(p_head ->> 'inv_no', '')) = '' then raise exception 'Enter the invoice number.'; end if;
  if tx + g <= 0 then raise exception 'Enter the invoice amount.'; end if;
  if k = 'bill' then mob := coalesce(nullif(p_head ->> 'mobil_amt', '')::numeric, 0); end if;
  if mob < 0 then raise exception 'The advance adjusted cannot be negative.'; end if;
  if p_id is null then
    select * into d from po_documents where id = p_doc;
    if d.id is null then raise exception 'Document not found.'; end if;
    if d.status <> 'issued' or po_latest_issued(d.base_no) <> p_doc then raise exception 'Invoices are booked against the latest issued version.'; end if;
    bs := d.base_no;
  else
    select * into i from po_invoices where id = p_id;
    if i.id is null then raise exception 'Invoice not found.'; end if;
    if i.status <> 'draft' then raise exception 'Only a draft invoice can be edited.'; end if;
    if not po_own(i.created_by) then raise exception 'You can only edit your own drafts.'; end if;
    bs := i.base_no;
  end if;
  if mob > 0 then
    st := bill_adv_state(bs, p_id);
    lft := (st ->> 'advance')::numeric - (st ->> 'recovered')::numeric;
    if (st ->> 'advance')::numeric <= 0 then raise exception 'No advance has been booked on this order, so there is nothing to adjust.'; end if;
    if mob > lft + 0.5 then raise exception 'The advance adjusted (%) is more than the advance left (%).', round(mob, 2), round(greatest(lft, 0), 2); end if;
    if tx + g - mob <= 0 then raise exception 'The net payable is zero or less. Reduce the advance adjusted.'; end if;
  end if;
  if p_id is null then
    insert into po_invoices (document_id, base_no, kind, inv_no, inv_date, taxable, gst, mobil_amt, total, note, created_by, created_by_name)
    values (p_doc, d.base_no, k, btrim(p_head ->> 'inv_no'), coalesce(nullif(p_head ->> 'inv_date', '')::date, current_date), tx, g, nullif(mob, 0), tx + g - mob, p_head ->> 'note', auth.uid(), po_uname())
    returning id into nid;
    perform po_ev('invoice', nid, 'created', p_head ->> 'inv_no');
    return nid;
  end if;
  update po_invoices set kind = k, inv_no = btrim(p_head ->> 'inv_no'), inv_date = coalesce(nullif(p_head ->> 'inv_date', '')::date, inv_date),
    taxable = tx, gst = g, mobil_amt = nullif(mob, 0), total = tx + g - mob, note = p_head ->> 'note' where id = p_id;
  perform po_ev('invoice', p_id, 'saved', null);
  return p_id;
end $function$;

-- RA bill: advance recovery limited to the advance left; blank box means pro-rata when an advance exists
create or replace function public.invoice_save_ra(p_id uuid, p_doc uuid, p_head jsonb, p_lines jsonb) returns uuid
language plpgsql security definer set search_path to 'public' as $function$
declare d po_documents; i po_invoices; nid uuid; x jsonb; di po_doc_items; prev numeric; q numeric; gross numeric := 0; gs numeric := 0; f numeric;
  tm jsonb; rp numeric; mp numeric; ret numeric; mob numeric; oth numeric; net numeric; n int := 0; ra int; acc jsonb := '[]'::jsonb;
  st jsonb; lft numeric;
begin
  perform po_need(array['user','procurement','admin']);
  if btrim(coalesce(p_head ->> 'inv_no', '')) = '' then raise exception 'Enter the bill number.'; end if;
  if p_id is null then
    select * into d from po_documents where id = p_doc;
  else
    select * into i from po_invoices where id = p_id;
    if i.id is null then raise exception 'Bill not found.'; end if;
    if i.status <> 'draft' then raise exception 'Only a draft bill can be edited.'; end if;
    if not po_own(i.created_by) then raise exception 'You can only edit your own drafts.'; end if;
    if i.kind <> 'ra' then raise exception 'This is not an RA bill.'; end if;
    select * into d from po_documents where id = i.document_id;
  end if;
  if d.id is null then raise exception 'Document not found.'; end if;
  if d.doc_type <> 'WO' then raise exception 'RA bills are for work orders.'; end if;
  if d.status <> 'issued' or po_latest_issued(d.base_no) <> d.id then raise exception 'Bills are booked against the latest issued version.'; end if;
  f := po_gst_factor(d.id);
  tm := ra_terms(d.base_no); rp := (tm ->> 'retention_pct')::numeric; mp := (tm ->> 'mobil_pct')::numeric;
  -- price the lines from the order, not from what the screen sent
  for x in select * from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) loop
    q := coalesce((x ->> 'this_qty')::numeric, 0);
    if q < 0 then raise exception 'Quantity cannot be negative.'; end if;
    if q = 0 then continue; end if;
    select * into di from po_doc_items where document_id = d.id and coalesce(nullif(item_code, ''), item_name) = x ->> 'item_key' limit 1;
    if di.id is null then raise exception 'Unknown item on the bill.'; end if;
    select coalesce(sum(il.this_qty), 0) into prev from po_invoice_lines il join po_invoices v on v.id = il.invoice_id
      where v.base_no = d.base_no and v.kind = 'ra' and v.status <> 'draft' and il.item_key = x ->> 'item_key' and v.id is distinct from p_id;
    if prev + q > di.qty + 0.0001 then raise exception '% : cumulative % is more than the ordered quantity %.', di.item_name, prev + q, di.qty; end if;
    acc := acc || jsonb_build_array(jsonb_build_object('line_no', di.line_no, 'item_key', x ->> 'item_key', 'item_name', di.item_name, 'unit', di.unit, 'qo', di.qty, 'rate', di.rate, 'gst', di.gst, 'prev', prev, 'this', q));
    gross := gross + round(q * di.rate, 2); gs := gs + round(q * di.rate * di.gst / 100.0 * f, 2); n := n + 1;
  end loop;
  if n = 0 then raise exception 'Enter the quantity done in this bill for at least one item.'; end if;
  ret := round(gross * rp / 100.0, 2);
  st := bill_adv_state(d.base_no, p_id);
  mob := case when p_head ? 'mobil_amt' and coalesce(p_head ->> 'mobil_amt', '') <> '' then (p_head ->> 'mobil_amt')::numeric
              when (st ->> 'advance')::numeric > 0 then adv_default(d.base_no, p_id, gross + gs)
              else round(gross * mp / 100.0, 2) end;
  oth := coalesce(nullif(p_head ->> 'other_amt', '')::numeric, 0);
  if mob < 0 or oth < 0 then raise exception 'Deductions cannot be negative.'; end if;
  if (st ->> 'advance')::numeric > 0 then
    lft := (st ->> 'advance')::numeric - (st ->> 'recovered')::numeric;
    if mob > lft + 0.5 then raise exception 'The advance recovered (%) is more than the advance left (%).', round(mob, 2), round(greatest(lft, 0), 2); end if;
  end if;
  net := gross + gs - ret - mob - oth;
  if net <= 0 then raise exception 'The net payable is zero or less. Check the deductions.'; end if;
  if p_id is null then
    select count(*) + 1 into ra from po_invoices where base_no = d.base_no and kind = 'ra';
    insert into po_invoices (document_id, base_no, kind, inv_no, inv_date, taxable, gst, total, note, created_by, created_by_name,
      ra_no, retention_pct, retention_amt, mobil_amt, other_amt, other_note, work_amt)
    values (d.id, d.base_no, 'ra', btrim(p_head ->> 'inv_no'), coalesce(nullif(p_head ->> 'inv_date', '')::date, current_date), gross, gs, net,
      p_head ->> 'note', auth.uid(), po_uname(), ra, rp, ret, mob, oth, p_head ->> 'other_note', gross)
    returning id into nid;
    perform po_ev('invoice', nid, 'created', 'RA bill ' || ra || ' ' || (p_head ->> 'inv_no'));
  else
    nid := p_id;
    update po_invoices set inv_no = btrim(p_head ->> 'inv_no'), inv_date = coalesce(nullif(p_head ->> 'inv_date', '')::date, inv_date),
      taxable = gross, gst = gs, total = net, note = p_head ->> 'note', retention_pct = rp, retention_amt = ret, mobil_amt = mob,
      other_amt = oth, other_note = p_head ->> 'other_note', work_amt = gross where id = p_id;
    delete from po_invoice_lines where invoice_id = p_id;
    perform po_ev('invoice', p_id, 'saved', null);
  end if;
  insert into po_invoice_lines (invoice_id, line_no, item_key, item_name, unit, qty_ordered, rate, gst, prev_qty, this_qty)
  select nid, z.line_no, z.item_key, z.item_name, z.unit, z.qo, z.rate, z.gst, z.prev, z.this
  from jsonb_to_recordset(acc) as z(line_no int, item_key text, item_name text, unit text, qo numeric, rate numeric, gst numeric, prev numeric, this numeric) order by z.line_no;
  return nid;
end $function$;

-- RA bill page data: received quantity per item and the advance position
drop function if exists public.ra_prepare(uuid);
create or replace function public.ra_prepare(p_doc uuid, p_exclude uuid default null) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $function$
declare d po_documents; res jsonb; st jsonb; bb numeric;
begin
  perform po_need(array['user','procurement','admin']);
  select * into d from po_documents where id = p_doc;
  if d.id is null then raise exception 'Document not found.'; end if;
  st := bill_adv_state(d.base_no, p_exclude);
  select coalesce(sum(taxable + gst), 0) into bb from po_invoices
    where base_no = d.base_no and kind in ('bill','ra') and status in ('submitted','approved','part_paid','paid') and id is distinct from p_exclude;
  select jsonb_build_object(
    'doc_type', d.doc_type, 'gst_mode', d.gst_mode, 'terms', ra_terms(d.base_no),
    'ra_no', (select count(*) + 1 from po_invoices where base_no = d.base_no and kind = 'ra'),
    'adv', jsonb_build_object('advance', st -> 'advance', 'recovered', st -> 'recovered', 'ordered', d.grand_total, 'billed_before', bb),
    'lines', coalesce((select jsonb_agg(jsonb_build_object('item_key', k, 'item_name', item_name, 'unit', unit, 'qty_ordered', qty, 'rate', rate,
      'gst', gst,
      'prev_qty', coalesce((select sum(il.this_qty) from po_invoice_lines il join po_invoices i on i.id = il.invoice_id
         where i.base_no = d.base_no and i.kind = 'ra' and i.status <> 'draft' and il.item_key = k), 0),
      'recv_qty', coalesce((select sum(l.qty_accepted) from po_receipt_lines l join po_receipts r on r.id = l.receipt_id
         where r.base_no = d.base_no and r.status = 'approved' and l.item_key = k), 0)) order by line_no)
      from (select line_no, coalesce(nullif(item_code, ''), item_name) k, item_name, unit, qty, rate, gst from po_doc_items where document_id = p_doc) x), '[]'::jsonb))
  into res;
  return res;
end $function$;

revoke execute on function public.bill_adv_state(text, uuid), public.adv_default(text, uuid, numeric) from public, anon, authenticated;
revoke execute on function public.ra_prepare(uuid, uuid) from public, anon;
grant execute on function public.ra_prepare(uuid, uuid) to authenticated;
