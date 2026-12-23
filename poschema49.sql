-- v69: line-item data for the Budget page CAPEX and OPEX tabs (read only). One row per budget line, all projects or one.
create or replace function public.po_capex_all(p_fy integer, p_project uuid default null) returns jsonb
language plpgsql security definer set search_path to 'public' stable as $$
begin
  perform po_need(array['user', 'procurement', 'admin']);
  return (select coalesce(jsonb_agg(jsonb_build_object('project_id', l.project_id, 'project', p.name, 'item_name', l.item_name, 'qty', l.qty, 'amount', l.amount,
    'committed', coalesce((select sum(di.qty * di.rate) from po_doc_items di join po_documents d on d.id = di.document_id
        where d.project_id = l.project_id and d.expense_type = 'CAPEX' and d.id = po_latest_issued(d.base_no)
          and d.doc_date >= make_date(l.fy, 4, 1) and d.doc_date < make_date(l.fy + 1, 4, 1)
          and ((l.item_id is not null and di.item_code = (select code from po_items where id = l.item_id)) or lower(di.item_name) = lower(l.item_name))), 0))
    order by p.name, l.item_name), '[]'::jsonb)
  from po_capex_lines l join po_projects p on p.id = l.project_id where l.fy = p_fy and (p_project is null or l.project_id = p_project));
end $$;

create or replace function public.po_opex_all(p_fy integer, p_project uuid default null) returns jsonb
language plpgsql security definer set search_path to 'public' stable as $$
begin
  perform po_need(array['user', 'procurement', 'admin']);
  return (select coalesce(jsonb_agg(jsonb_build_object('project_id', l.project_id, 'project', p.name, 'component', c.name, 'kind', c.kind, 'amount', l.amount)
    order by p.name, c.sort_no), '[]'::jsonb)
  from po_opex_lines l join po_projects p on p.id = l.project_id join po_opex_components c on c.id = l.component_id
  where l.fy = p_fy and l.amount > 0 and (p_project is null or l.project_id = p_project));
end $$;
revoke all on function public.po_capex_all(integer, uuid), public.po_opex_all(integer, uuid) from public, anon;
grant execute on function public.po_capex_all(integer, uuid), public.po_opex_all(integer, uuid) to authenticated;
notify pgrst, 'reload schema';
-- Rollback: drop function public.po_capex_all(integer, uuid), public.po_opex_all(integer, uuid);
