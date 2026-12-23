-- v66: email an issued PO / WO to the vendor as a PDF. Uses the same Test / Live email accounts as the RFQ emails.
-- In Test mode the message goes to the test inbox, not to the vendor.
create or replace function public.po_email_prepare(p_doc uuid) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare d po_documents; md text; fa text; fnm text; ib text; v po_vendors;
begin
  perform po_need(array['procurement','admin']);
  select * into d from po_documents where id = p_doc;
  if d.id is null then raise exception 'Document not found.'; end if;
  if d.status <> 'issued' then raise exception 'Only an issued document can be emailed to the vendor.'; end if;
  select value into md from po_settings where key = 'email_mode'; md := case when md = 'live' then 'live' else 'test' end;
  select btrim(value) into fa from po_settings where key = 'email_' || md || '_from';
  select btrim(value) into fnm from po_settings where key = 'email_' || md || '_name';
  select btrim(value) into ib from po_settings where key = 'email_test_inbox';
  if coalesce(fa, '') = '' or not exists (select 1 from vault.secrets where name = 'smtp_' || md) or (md = 'test' and coalesce(ib, '') = '') then
    return jsonb_build_object('configured', false, 'mode', md);
  end if;
  select * into v from po_vendors where id = d.vendor_id;
  return jsonb_build_object('configured', true, 'mode', md, 'from_addr', fa, 'from_name', nullif(fnm, ''), 'inbox', case when md = 'test' then ib else null end,
    'vendor', jsonb_build_object('name', v.name, 'contact', v.contact, 'email', nullif(btrim(coalesce(v.email, '')), '')),
    'doc', jsonb_build_object('doc_type', d.doc_type, 'no', case when d.amend_no > 0 then d.base_no || '-A' || d.amend_no else d.base_no end,
      'date', d.doc_date, 'total', d.grand_total, 'project', (select name from po_projects where id = d.project_id)));
end $$;

-- Writes one line in the document history.
create or replace function public.po_email_done(p_doc uuid, p_mode text, p_sent int, p_note text) returns void
language plpgsql security definer set search_path to 'public' as $$
begin
  perform po_need(array['procurement','admin']);
  if not exists (select 1 from po_documents where id = p_doc) then raise exception 'Document not found.'; end if;
  perform po_ev('po', p_doc, 'emailed', case when p_sent > 0 then 'emailed to the vendor' else 'not emailed to the vendor' end
    || ' (' || case when p_mode = 'live' then 'Live' else 'Test' end || ')' || coalesce('. ' || nullif(left(btrim(coalesce(p_note, '')), 300), ''), ''));
end $$;

revoke execute on function public.po_email_prepare(uuid), public.po_email_done(uuid, text, int, text) from public, anon;
grant execute on function public.po_email_prepare(uuid), public.po_email_done(uuid, text, int, text) to authenticated;
-- Rollback: drop function public.po_email_prepare(uuid), public.po_email_done(uuid, text, int, text);
