-- v54: automatic project code, automatic item code, OPEX component list, CAPEX line budget, savings figure.
-- Order numbers (project code + PO/WO + 3-digit running number, growing past 999) already work in po_next_base: not changed.

-- 1. Project code: letters from the project name plus a running digit (for example CLAMT2). Used only when the code is left empty.
create or replace function public.po_next_project_code(p_name text) returns text
language plpgsql security definer set search_path to 'public' as $$
declare w text[]; wd text; pref text := ''; n int; cand text;
begin
  w := regexp_split_to_array(upper(regexp_replace(coalesce(p_name, ''), '[^A-Za-z0-9 ]', '', 'g')), '\s+');
  foreach wd in array w loop
    if wd <> '' and length(pref) < 3 then pref := pref || left(wd, 1); end if;
  end loop;
  if length(pref) < 3 then pref := left(regexp_replace(upper(coalesce(p_name, '')), '[^A-Z0-9]', '', 'g'), 3); end if;
  if pref = '' then pref := 'PRJ'; end if;
  perform pg_advisory_xact_lock(hashtext('po_project_code'));
  select coalesce(max((substring(code from length(pref) + 1))::int), 0) + 1 into n
    from po_projects where left(upper(code), length(pref)) = pref and substring(code from length(pref) + 1) ~ '^[0-9]{1,6}$';
  loop
    cand := pref || n;
    exit when not exists (select 1 from po_projects where upper(code) = cand);
    n := n + 1;
  end loop;
  return cand;
end $$;
revoke all on function public.po_next_project_code(text) from public, anon;
grant execute on function public.po_next_project_code(text) to authenticated;

create or replace function public.po_projects_code_t() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if new.code is null or btrim(new.code) = '' then new.code := po_next_project_code(new.name); end if;
  return new;
end $$;
drop trigger if exists po_projects_code_trg on public.po_projects;
create trigger po_projects_code_trg before insert on public.po_projects for each row execute function public.po_projects_code_t();

-- the code must stay unique (skipped, not failed, if old data already has duplicates)
do $$ begin
  create unique index if not exists po_projects_code_uq on public.po_projects (upper(code));
exception when others then raise notice 'project code index not created: %', sqlerrm;
end $$;

-- 2. Item code: 0001, 0002, ... when the code is left empty (only all-digit codes are counted)
create or replace function public.po_items_code_t() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare mx bigint;
begin
  if new.code is null or btrim(new.code) = '' then
    perform pg_advisory_xact_lock(hashtext('po_item_code'));
    select coalesce(max(code::bigint), 0) into mx from po_items where code ~ '^[0-9]{1,12}$';
    new.code := lpad((mx + 1)::text, 4, '0');
  end if;
  return new;
end $$;
drop trigger if exists po_items_code_trg on public.po_items;
create trigger po_items_code_trg before insert on public.po_items for each row execute function public.po_items_code_t();

-- 3. OPEX components (names only; amounts are not stored here)
create table if not exists public.po_opex_components (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  kind text not null check (kind in ('Fixed', 'Variable')),
  sort_no int not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now());
alter table public.po_opex_components enable row level security;
drop policy if exists opex_comp_read on public.po_opex_components;
create policy opex_comp_read on public.po_opex_components for select to authenticated using (true);
insert into public.po_opex_components (name, kind, sort_no) values
  ('Rentals', 'Fixed', 1), ('Manpower Cost', 'Fixed', 2), ('Electricity (common area)', 'Fixed', 3), ('Heavy Equipment AMCs', 'Fixed', 4), ('Pest Control', 'Fixed', 5), ('Other Fixed Cost', 'Fixed', 6),
  ('Wi-fi', 'Variable', 7), ('Laundry', 'Variable', 8), ('Room Utility', 'Variable', 9), ('Water', 'Variable', 10), ('R&M', 'Variable', 11), ('Housekeeping Material', 'Variable', 12),
  ('Event', 'Variable', 13), ('F&B', 'Variable', 14), ('Misc', 'Variable', 15), ('Marketing', 'Variable', 16), ('Renovation', 'Variable', 17), ('Incentives', 'Variable', 18)
on conflict (name) do nothing;

create or replace function public.po_opex_save(p_id uuid, p_name text, p_kind text, p_active boolean) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare nid uuid;
begin
  perform po_need(array['procurement', 'admin']);
  if btrim(coalesce(p_name, '')) = '' then raise exception 'Type the component name.'; end if;
  if p_kind not in ('Fixed', 'Variable') then raise exception 'Choose Fixed or Variable.'; end if;
  if p_id is null then
    insert into po_opex_components (name, kind, sort_no, active)
    values (btrim(p_name), p_kind, coalesce((select max(sort_no) from po_opex_components), 0) + 1, coalesce(p_active, true)) returning id into nid;
  else
    update po_opex_components set name = btrim(p_name), kind = p_kind, active = coalesce(p_active, active) where id = p_id returning id into nid;
    if nid is null then raise exception 'Component not found.'; end if;
  end if;
  return nid;
exception when unique_violation then raise exception 'A component with that name already exists.';
end $$;
revoke all on function public.po_opex_save(uuid, text, text, boolean) from public, anon;
grant execute on function public.po_opex_save(uuid, text, text, boolean) to authenticated;

-- 4. CAPEX budget by line item (per project and financial year)
create table if not exists public.po_capex_lines (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.po_projects(id),
  fy integer not null,
  item_id uuid references public.po_items(id),
  item_name text not null,
  qty numeric not null default 1 check (qty >= 0),
  amount numeric not null check (amount >= 0),
  created_at timestamptz not null default now());
create index if not exists po_capex_lines_pf on public.po_capex_lines (project_id, fy);
alter table public.po_capex_lines enable row level security;
drop policy if exists capex_lines_read on public.po_capex_lines;
create policy capex_lines_read on public.po_capex_lines for select to authenticated using (true);

-- replaces the lines of one project and year; the yearly CAPEX budget becomes their total (shared equally over 12 months, like the Budget page)
create or replace function public.po_capex_save(p_project uuid, p_fy integer, p_lines jsonb) returns numeric
language plpgsql security definer set search_path to 'public' as $$
declare x jsonb; tot numeric := 0; m numeric[]; i int; each_ numeric;
begin
  perform po_need(array['procurement', 'admin']);
  if p_project is null or p_fy is null then raise exception 'Choose the project and year.'; end if;
  delete from po_capex_lines where project_id = p_project and fy = p_fy;
  for x in select * from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) loop
    if btrim(coalesce(x ->> 'item_name', '')) = '' then raise exception 'Every line needs an item.'; end if;
    if coalesce((x ->> 'amount')::numeric, -1) < 0 then raise exception 'Every line needs an amount.'; end if;
    insert into po_capex_lines (project_id, fy, item_id, item_name, qty, amount)
    values (p_project, p_fy, nullif(x ->> 'item_id', '')::uuid, btrim(x ->> 'item_name'), coalesce((x ->> 'qty')::numeric, 1), (x ->> 'amount')::numeric);
    tot := tot + (x ->> 'amount')::numeric;
  end loop;
  each_ := round(tot / 12, 2); m := array_fill(each_, array[12]);
  m[12] := tot - each_ * 11;
  perform po_budget_save(p_project, p_fy, 'CAPEX', m);
  return tot;
end $$;
revoke all on function public.po_capex_save(uuid, integer, jsonb) from public, anon;
grant execute on function public.po_capex_save(uuid, integer, jsonb) to authenticated;

-- each line with what is already committed on it (latest issued CAPEX orders of the project, dated inside the year, before GST)
create or replace function public.po_capex_status(p_project uuid, p_fy integer) returns jsonb
language sql security definer set search_path to 'public' stable as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'item_id', l.item_id, 'item_name', l.item_name, 'qty', l.qty, 'amount', l.amount,
    'committed', coalesce((select sum(di.qty * di.rate) from po_doc_items di join po_documents d on d.id = di.document_id
        where d.project_id = l.project_id and d.expense_type = 'CAPEX' and d.id = po_latest_issued(d.base_no)
          and d.doc_date >= make_date(l.fy, 4, 1) and d.doc_date < make_date(l.fy + 1, 4, 1)
          and ((l.item_id is not null and di.item_code = (select code from po_items where id = l.item_id)) or lower(di.item_name) = lower(l.item_name))), 0))
    order by l.created_at, l.item_name), '[]'::jsonb)
  from po_capex_lines l where l.project_id = p_project and l.fy = p_fy
$$;
revoke all on function public.po_capex_status(uuid, integer) from public, anon;
grant execute on function public.po_capex_status(uuid, integer) to authenticated;

-- 5. Savings: for each awarded item quoted by 2 or more vendors, (highest quote - awarded quote) x quantity
create or replace function public.po_savings(p_project uuid default null) returns jsonb
language plpgsql security definer set search_path to 'public' stable as $$
declare res jsonb;
begin
  perform po_need(array['user', 'procurement', 'admin']);
  with q as (
    select rfq_id, rfq_item_id, vendor_id, coalesce(nullif(negotiated_rate, 0), rate) r, qty from po_quotes where coalesce(nullif(negotiated_rate, 0), rate) > 0),
  hi as (select rfq_id, rfq_item_id, max(r) hi, count(distinct vendor_id) n from q group by 1, 2),
  s as (
    select aw.rfq_id, (hi.hi - q.r) * coalesce(q.qty, ri.qty, 0) amt
    from po_rfq_awards aw
    join po_rfqs r on r.id = aw.rfq_id
    join q on q.rfq_id = aw.rfq_id and q.rfq_item_id = aw.rfq_item_id and q.vendor_id = aw.vendor_id
    join hi on hi.rfq_id = aw.rfq_id and hi.rfq_item_id = aw.rfq_item_id and hi.n >= 2
    left join po_rfq_items ri on ri.id = aw.rfq_item_id
    where p_project is null or r.project_id = p_project)
  select jsonb_build_object('saved', coalesce(sum(amt), 0), 'items', count(*), 'rfqs', count(distinct rfq_id)) into res from s;
  return res;
end $$;
revoke all on function public.po_savings(uuid) from public, anon;
grant execute on function public.po_savings(uuid) to authenticated;

notify pgrst, 'reload schema';
