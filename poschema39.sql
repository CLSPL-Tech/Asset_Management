-- =====================================================================
-- v39: fix "null value in column mobil_amt of relation po_invoices violates not-null constraint".
--  * invoice_save (plain bill / advance): stores 0 when no advance is adjusted, instead of null.
-- Run once in the Supabase SQL editor. Safe to run twice. Rollback: run the invoice_save function from poschema31.sql again.
-- =====================================================================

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
    values (p_doc, d.base_no, k, btrim(p_head ->> 'inv_no'), coalesce(nullif(p_head ->> 'inv_date', '')::date, current_date), tx, g, mob, tx + g - mob, p_head ->> 'note', auth.uid(), po_uname())
    returning id into nid;
    perform po_ev('invoice', nid, 'created', p_head ->> 'inv_no');
    return nid;
  end if;
  update po_invoices set kind = k, inv_no = btrim(p_head ->> 'inv_no'), inv_date = coalesce(nullif(p_head ->> 'inv_date', '')::date, inv_date),
    taxable = tx, gst = g, mobil_amt = mob, total = tx + g - mob, note = p_head ->> 'note' where id = p_id;
  perform po_ev('invoice', p_id, 'saved', null);
  return p_id;
end $function$;

notify pgrst, 'reload schema';
