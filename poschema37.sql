-- poschema37: edit an OPEN RFQ (due date, notes, quantities, lines) while negotiating
alter table public.po_rfq_items add column if not exists changed_at timestamptz;

create or replace function public.rfq_edit_open(p_id uuid, p_head jsonb, p_items jsonb) returns void
language plpgsql security definer set search_path to 'public' as $$
declare d po_rfqs; it jsonb; iid uuid; old po_rfq_items; n int := 0; keep uuid[] := '{}'; chg int := 0; added int := 0; gone int := 0; has_q boolean;
begin
  perform po_need(array['procurement','admin']);
  select * into d from po_rfqs where id = p_id;
  if d.id is null then raise exception 'RFQ not found.'; end if;
  if d.status <> 'open' then raise exception 'Only an open RFQ can be edited here.'; end if;
  if jsonb_typeof(coalesce(p_items, 'null'::jsonb)) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'An RFQ needs at least one item.'; end if;
  update po_rfqs set title = coalesce(nullif(trim(p_head ->> 'title'), ''), title),
         due_date = nullif(p_head ->> 'due_date', '')::date, notes = nullif(trim(p_head ->> 'notes'), '') where id = p_id;
  for it in select * from jsonb_array_elements(p_items) loop
    n := n + 1;
    if coalesce(trim(it ->> 'item_name'), '') = '' then raise exception 'Line % has no item name.', n; end if;
    if coalesce((it ->> 'qty')::numeric, 0) <= 0 then raise exception 'Line % needs a quantity above 0.', n; end if;
    iid := nullif(it ->> 'id', '')::uuid;
    if iid is not null then
      select * into old from po_rfq_items where id = iid and rfq_id = p_id;
      if old.id is null then raise exception 'Line % does not belong to this RFQ.', n; end if;
      select exists (select 1 from po_quotes where rfq_item_id = iid) into has_q;
      if has_q and (old.item_name is distinct from trim(it ->> 'item_name') or old.unit is distinct from nullif(trim(it ->> 'unit'), '') or old.qty is distinct from (it ->> 'qty')::numeric or old.gst is distinct from (it ->> 'gst')::numeric) then
        chg := chg + 1; update po_rfq_items set changed_at = now() where id = iid;
      end if;
      update po_rfq_items set item_name = trim(it ->> 'item_name'), description = nullif(trim(it ->> 'description'), ''), unit = nullif(trim(it ->> 'unit'), ''),
             qty = (it ->> 'qty')::numeric, gst = coalesce((it ->> 'gst')::numeric, gst), line_no = n where id = iid;
    else
      iid := gen_random_uuid(); added := added + 1;
      insert into po_rfq_items (id, rfq_id, line_no, item_code, item_name, description, hsn, unit, qty, gst)
      values (iid, p_id, n, nullif(it ->> 'item_code', ''), trim(it ->> 'item_name'), nullif(trim(it ->> 'description'), ''), nullif(it ->> 'hsn', ''), nullif(trim(it ->> 'unit'), ''), (it ->> 'qty')::numeric, coalesce((it ->> 'gst')::numeric, 18));
    end if;
    keep := keep || iid;
  end loop;
  select count(*) into gone from po_rfq_items where rfq_id = p_id and id <> all (keep);
  delete from po_rfq_awards where rfq_id = p_id and rfq_item_id <> all (keep);
  delete from po_quotes where rfq_id = p_id and rfq_item_id <> all (keep);
  delete from po_rfq_items where rfq_id = p_id and id <> all (keep);
  perform po_ev('rfq', p_id, 'edited while open', concat_ws(', ', case when added > 0 then added || ' line(s) added' end, case when gone > 0 then gone || ' removed' end, case when chg > 0 then chg || ' changed after quotes' end, 'due date / notes saved'));
end $$;
revoke execute on function public.rfq_edit_open(uuid, jsonb, jsonb) from public, anon;
grant execute on function public.rfq_edit_open(uuid, jsonb, jsonb) to authenticated;
