-- v68: OPEX lines divide a budget that is already set. The yearly OPEX budget (set with Set / Edit on the budget page) is the limit:
-- lines cannot add up to more than it, and saving lines no longer overwrites it. With no budget set yet, the lines still create one (as before).
create or replace function public.po_opex_budget_total(p_project uuid, p_fy integer) returns numeric
language sql security definer set search_path to 'public' stable as $$
  select coalesce(sum(amount), 0) from po_budget_months where project_id = p_project and fy = p_fy and expense_type = 'OPEX'
$$;
revoke all on function public.po_opex_budget_total(uuid, integer) from public, anon;
grant execute on function public.po_opex_budget_total(uuid, integer) to authenticated;

create or replace function public.po_opex_lines_save(p_project uuid, p_fy integer, p_lines jsonb) returns numeric
language plpgsql security definer set search_path to 'public' as $$
declare x jsonb; tot numeric := 0; m numeric[]; each_ numeric; a numeric; cur numeric;
begin
  perform po_need(array['procurement', 'admin']);
  if p_project is null or p_fy is null then raise exception 'Choose the project and year.'; end if;
  select coalesce(sum(amount), 0) into cur from po_budget_months where project_id = p_project and fy = p_fy and expense_type = 'OPEX';
  for x in select * from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) loop
    a := coalesce((x ->> 'amount')::numeric, 0);
    if a < 0 then raise exception 'Amounts cannot be negative.'; end if;
    tot := tot + a;
  end loop;
  if cur > 0 and tot > cur then raise exception 'The lines add up to % but the OPEX budget is %. Reduce the lines or raise the budget first.', tot, cur; end if;
  delete from po_opex_lines where project_id = p_project and fy = p_fy;
  for x in select * from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) loop
    a := coalesce((x ->> 'amount')::numeric, 0);
    if a > 0 then insert into po_opex_lines (project_id, fy, component_id, amount) values (p_project, p_fy, (x ->> 'component_id')::uuid, a); end if;
  end loop;
  if cur = 0 then
    each_ := round(tot / 12, 2); m := array_fill(each_, array[12]); m[12] := round(tot - each_ * 11, 2);
    perform po_budget_save(p_project, p_fy, 'OPEX', m);
  end if;
  return tot;
end $$;
revoke all on function public.po_opex_lines_save(uuid, integer, jsonb) from public, anon;
grant execute on function public.po_opex_lines_save(uuid, integer, jsonb) to authenticated;
notify pgrst, 'reload schema';
-- Rollback: run poschema42.sql again (it restores the old po_opex_lines_save), then drop function public.po_opex_budget_total(uuid, integer);
