-- v55: OPEX budget by expense component (per project and financial year). The yearly OPEX budget becomes the total of the lines.
create table if not exists public.po_opex_lines (
  project_id uuid not null references public.po_projects(id),
  fy integer not null,
  component_id uuid not null references public.po_opex_components(id),
  amount numeric not null check (amount >= 0),
  primary key (project_id, fy, component_id));
alter table public.po_opex_lines enable row level security;
drop policy if exists opex_lines_read on public.po_opex_lines;
create policy opex_lines_read on public.po_opex_lines for select to authenticated using (true);

-- every active component (plus any inactive one that has an amount) with this project's amount
create or replace function public.po_opex_lines_get(p_project uuid, p_fy integer) returns jsonb
language sql security definer set search_path to 'public' stable as $$
  select coalesce(jsonb_agg(jsonb_build_object('component_id', c.id, 'name', c.name, 'kind', c.kind, 'amount', coalesce(l.amount, 0)) order by c.sort_no), '[]'::jsonb)
  from po_opex_components c left join po_opex_lines l on l.component_id = c.id and l.project_id = p_project and l.fy = p_fy
  where c.active or l.amount is not null
$$;
revoke all on function public.po_opex_lines_get(uuid, integer) from public, anon;
grant execute on function public.po_opex_lines_get(uuid, integer) to authenticated;

create or replace function public.po_opex_lines_save(p_project uuid, p_fy integer, p_lines jsonb) returns numeric
language plpgsql security definer set search_path to 'public' as $$
declare x jsonb; tot numeric := 0; m numeric[]; each_ numeric; a numeric;
begin
  perform po_need(array['procurement', 'admin']);
  if p_project is null or p_fy is null then raise exception 'Choose the project and year.'; end if;
  delete from po_opex_lines where project_id = p_project and fy = p_fy;
  for x in select * from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) loop
    a := coalesce((x ->> 'amount')::numeric, 0);
    if a < 0 then raise exception 'Amounts cannot be negative.'; end if;
    if a > 0 then
      insert into po_opex_lines (project_id, fy, component_id, amount) values (p_project, p_fy, (x ->> 'component_id')::uuid, a);
      tot := tot + a;
    end if;
  end loop;
  each_ := round(tot / 12, 2); m := array_fill(each_, array[12]); m[12] := round(tot - each_ * 11, 2);
  perform po_budget_save(p_project, p_fy, 'OPEX', m);
  return tot;
end $$;
revoke all on function public.po_opex_lines_save(uuid, integer, jsonb) from public, anon;
grant execute on function public.po_opex_lines_save(uuid, integer, jsonb) to authenticated;
notify pgrst, 'reload schema';
