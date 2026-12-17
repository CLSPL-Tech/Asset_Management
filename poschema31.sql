-- =====================================================================
-- v31: the advance recovery is calculated by the system and cannot be overridden.
--  * invoice_save (plain bill): advance adjusted = adv_default(...) whenever an advance is booked; any typed value is ignored.
--  * invoice_save_ra: same when an advance is booked. Orders with no advance booked keep the editable mobilisation recovery.
-- Run once in the Supabase SQL editor after poschema30.sql. Safe to run twice. Rollback: run poschema30.sql again.
-- =====================================================================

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
  -- the advance adjusted is worked out here, whatever the screen sent
  if k = 'bill' then
    st := bill_adv_state(bs, p_id);
    if (st ->> 'advance')::numeric > 0 then mob := adv_default(bs, p_id, tx + g); end if;
    if mob > 0 and tx + g - mob <= 0 then raise exception 'The net payable is zero or less after recovering the advance (%). Check the amounts.', round(mob, 2); end if;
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
  -- with an advance booked the recovery is worked out here and the screen value is ignored
  mob := case when (st ->> 'advance')::numeric > 0 then adv_default(d.base_no, p_id, gross + gs)
              when p_head ? 'mobil_amt' and coalesce(p_head ->> 'mobil_amt', '') <> '' then (p_head ->> 'mobil_amt')::numeric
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

