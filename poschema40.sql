-- =====================================================================
-- v40: advance certificates.
--  * po_save_advance: the advance certified to date cannot be more than the final contract value.
--  * po_delete_advance (new): procurement or admin can delete a certificate.
-- Run once in the Supabase SQL editor. Safe to run twice.
-- Rollback: drop function public.po_delete_advance(uuid); then run the old po_save_advance from the Supabase function list history.
-- =====================================================================
create or replace function public.po_save_advance(p_doc uuid, p_type text, p_input numeric, p_mode text, p_prev numeric, p_other numeric, p_inv text, p_inv_date date) returns uuid
language plpgsql security definer set search_path to 'public' as $function$
declare d po_documents; res jsonb; nid uuid;
begin
  perform po_need(array['procurement','admin']);
  select * into d from po_documents where id = p_doc;
  if d.status <> 'issued' then raise exception 'Advance certificates are made for issued documents.'; end if;
  if coalesce(p_input, 0) <= 0 then raise exception 'Enter the advance.'; end if;
  res := po_calc_advance(p_doc, p_type, p_input, p_mode, p_prev, p_other);
  -- the certified advance can never be more than the order value
  if (res ->> 'advance_total')::numeric > (res ->> 'final')::numeric + 0.005 then
    raise exception 'The advance (%) is more than the order value (%).', round((res ->> 'advance_total')::numeric, 2), round((res ->> 'final')::numeric, 2);
  end if;
  insert into po_advance_certs (document_id, advance_type, advance_input, gst_mode, prev_certified, other_deduction, invoice_no, invoice_date, result, created_by, created_by_name)
  values (p_doc, p_type, p_input, p_mode, coalesce(p_prev, 0), coalesce(p_other, 0), p_inv, p_inv_date, res, auth.uid(), po_uname()) returning id into nid;
  perform po_log_add(p_doc, 'advance certificate', (res ->> 'advance_total'));
  return nid;
end $function$;

create or replace function public.po_delete_advance(p_id uuid) returns void
language plpgsql security definer set search_path to 'public' as $function$
declare c po_advance_certs;
begin
  perform po_need(array['procurement','admin']);
  select * into c from po_advance_certs where id = p_id;
  if c.id is null then raise exception 'Certificate not found.'; end if;
  delete from po_advance_certs where id = p_id;
  perform po_log_add(c.document_id, 'advance certificate deleted', (c.result ->> 'advance_total'));
end $function$;

revoke execute on function public.po_delete_advance(uuid) from public, anon;
grant execute on function public.po_delete_advance(uuid) to authenticated;
notify pgrst, 'reload schema';
