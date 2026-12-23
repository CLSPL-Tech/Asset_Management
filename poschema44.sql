-- v60: files can be attached to an indent (quotation, drawings, photos). The RFQ shows the indent's files read-only.
-- Same po_files table and po-files storage bucket as the other records; only the record type 'indent' is new.
create or replace function public.po_file_add(p_entity text, p_id uuid, p_label text, p_path text, p_size bigint default null)
returns uuid language plpgsql security definer set search_path to 'public' as $function$
declare b text; nid uuid;
begin
  perform po_need(array['user','procurement','admin']);
  if btrim(coalesce(p_path, '')) = '' then raise exception 'No file was uploaded.'; end if;
  if p_entity = 'document' then select base_no into b from po_documents where id = p_id;
  elsif p_entity = 'invoice' then select base_no into b from po_invoices where id = p_id;
  elsif p_entity = 'receipt' then select base_no into b from po_receipts where id = p_id;
  elsif p_entity = 'install' then select d.base_no into b from po_installs i join po_documents d on d.id = i.document_id where i.id = p_id;
  elsif p_entity = 'indent' then select indent_no into b from po_indents where id = p_id;
  elsif p_entity = 'mto' then b := null;
  else raise exception 'Unknown record type.'; end if;
  if p_entity <> 'mto' and b is null then raise exception 'Record not found.'; end if;
  insert into po_files (entity, entity_id, base_no, label, path, size_bytes, by_name)
    values (p_entity, p_id, b, coalesce(nullif(btrim(p_label), ''), 'File'), p_path, p_size, po_uname()) returning id into nid;
  perform po_ev(p_entity, p_id, 'file added', p_label);
  return nid;
end $function$;

-- Rollback: put back the same function without the 'indent' line (copy from poschema-earlier po_file_add).
