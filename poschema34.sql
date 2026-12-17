-- v34b: one role per user, access per module (View / Create / Edit / Cancel), per-user project limit.
-- Run once in the Supabase SQL editor. Safe to run again.
-- The old two roles stay in the database as the backend ceiling: they are worked out from the single role.

alter table profiles add column if not exists acc_role text;
alter table profiles add column if not exists proj_ids uuid[];        -- null = all projects

create table if not exists acc_roles(
  name text primary key,
  perms jsonb not null,
  po_level text not null default 'none',        -- user / procurement / admin / none  (backend ceiling for PO / WO)
  asset_level text not null default 'pending',  -- pending / auditor / projects / procurement (backend ceiling for Asset Manager)
  builtin boolean not null default false,
  created_at timestamptz default now());
alter table acc_roles enable row level security;
drop policy if exists acc_roles_sel on acc_roles;
create policy acc_roles_sel on acc_roles for select to authenticated using (true);

/* ---------- permission grid helpers ---------- */
-- perms = { module: { v: 0|1|2, c: .., e: .., x: .. } }   0 none, 1 own records, 2 all records
create or replace function acc_perms_from(po text, asset text) returns jsonb language plpgsql immutable as $$
declare r jsonb := '{}'::jsonb; m text; v int; c int; e int; x int;
begin
  foreach m in array array['indent','rfq','procure','receive','pay','install','discard','handover','inventory','mto','budget','reports','masters','users','asset'] loop
    v := 0; c := 0; e := 0; x := 0;
    if m = 'asset' then
      if asset in ('auditor','projects','procurement') then v := 2; end if;
      if asset in ('projects','procurement') then c := 2; e := 2; end if;
      if asset = 'procurement' then x := 2; end if;
    elsif po in ('user','procurement','admin') then
      v := 2;
      if m in ('indent','rfq','procure','receive','pay','install','discard','handover','mto') then
        if po = 'user' then c := 1; e := 1; x := 1; else c := 2; e := 2; x := 2; end if;
      elsif m in ('inventory','masters') and po in ('procurement','admin') then c := 2; e := 2; x := 2;
      elsif m = 'budget' and po in ('procurement','admin') then e := 2;
      elsif m = 'users' then v := 0; if po = 'admin' then v := 2; c := 2; e := 2; x := 2; end if;
      end if;
    end if;
    r := r || jsonb_build_object(m, jsonb_build_object('v', v, 'c', c, 'e', e, 'x', x));
  end loop;
  return r;
end $$;

create or replace function acc_po_level(p jsonb) returns text language plpgsql immutable as $$
declare m text; any_v boolean := false; wide boolean := false;
begin
  if coalesce((p->'users'->>'v')::int, 0) > 0 then return 'admin'; end if;
  foreach m in array array['indent','rfq','procure','receive','pay','install','discard','handover','inventory','mto','budget','reports','masters'] loop
    if coalesce((p->m->>'v')::int, 0) > 0 or coalesce((p->m->>'c')::int, 0) > 0 or coalesce((p->m->>'e')::int, 0) > 0 then any_v := true; end if;
    if m <> 'indent' and m <> 'reports' and (coalesce((p->m->>'c')::int, 0) = 2 or coalesce((p->m->>'e')::int, 0) = 2 or coalesce((p->m->>'x')::int, 0) = 2) then wide := true; end if;
  end loop;
  if wide then return 'procurement'; end if;
  if any_v then return 'user'; end if;
  return 'none';
end $$;

create or replace function acc_asset_level(p jsonb) returns text language sql immutable as $$
  select case when coalesce((p->'asset'->>'x')::int, 0) > 0 then 'procurement'
              when coalesce((p->'asset'->>'c')::int, 0) > 0 or coalesce((p->'asset'->>'e')::int, 0) > 0 then 'projects'
              when coalesce((p->'asset'->>'v')::int, 0) > 0 then 'auditor'
              else 'pending' end $$;

/* ---------- project limit ---------- */
create or replace function po_proj_unlimited() returns boolean language sql stable security definer set search_path to 'public' as $$
  select coalesce((select proj_ids is null from profiles where id = auth.uid()), true) or coalesce(po_role(), '') = 'admin' $$;

create or replace function po_proj_ok(p uuid) returns boolean language sql stable security definer set search_path to 'public' as $$
  select po_proj_unlimited() or (p is not null and p = any (coalesce((select proj_ids from profiles where id = auth.uid()), '{}'::uuid[]))) $$;

-- nobody can change their own role or project limit with a plain table update
create or replace function profiles_guard_acc() returns trigger language plpgsql as $$
begin
  if (new.acc_role is distinct from old.acc_role or new.proj_ids is distinct from old.proj_ids)
     and current_user not in ('postgres', 'supabase_admin', 'service_role') then
    raise exception 'Role and project limit can only be changed on the Users page.';
  end if;
  return new;
end $$;
drop trigger if exists profiles_guard_acc_t on profiles;
create trigger profiles_guard_acc_t before update on profiles for each row execute function profiles_guard_acc();

/* ---------- keep the old roles in step with the single role ---------- */
create or replace function acc_sync_user(p_user uuid) returns void language plpgsql security definer set search_path to 'public' as $$
declare r acc_roles; pr text;
begin
  select * into r from acc_roles a where a.name = (select acc_role from profiles where id = p_user);
  execute format('update profiles set role = %L where id = %L', coalesce(r.asset_level, 'pending'), p_user);
  if coalesce(r.po_level, 'none') = 'none' then
    delete from po_roles where user_id = p_user;
  else
    update po_roles set role = r.po_level where user_id = p_user;
    if not found then insert into po_roles(user_id, role) values (p_user, r.po_level); end if;
  end if;
end $$;

create or replace function acc_can_manage() returns boolean language sql stable security definer set search_path to 'public' as $$
  select coalesce(po_role(), '') = 'admin' or exists (select 1 from profiles where id = auth.uid() and role::text = 'procurement') $$;

create or replace function acc_users() returns table(id uuid, email text, full_name text, blocked boolean, acc_role text, proj_ids uuid[], asset_role text, po_role text)
language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not acc_can_manage() then raise exception 'You do not have access to the Users page.'; end if;
  return query select p.id, p.email, p.full_name, coalesce(p.blocked, false), p.acc_role, p.proj_ids, p.role::text, r.role
    from profiles p left join po_roles r on r.user_id = p.id order by p.created_at;
end $$;

create or replace function acc_me() returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare pf profiles; a acc_roles; pl text := po_role(); perms jsonb; nm text;
begin
  select * into pf from profiles where id = auth.uid();
  if not found then return null; end if;
  select * into a from acc_roles where name = pf.acc_role;
  if found then perms := a.perms; nm := a.name;
  else perms := acc_perms_from(coalesce(pl, 'none'), coalesce(pf.role::text, 'pending')); nm := null; end if;
  return jsonb_build_object('role', nm, 'perms', perms, 'projects', case when pl = 'admin' then null else to_jsonb(pf.proj_ids) end);
end $$;

create or replace function acc_set_user(p_user uuid, p_role text, p_projects uuid[]) returns void language plpgsql security definer set search_path to 'public' as $$
declare r acc_roles;
begin
  if not acc_can_manage() then raise exception 'You do not have access to change roles.'; end if;
  if p_user = auth.uid() then raise exception 'You cannot change your own role or projects.'; end if;
  if p_role is not null then
    select * into r from acc_roles where name = p_role;
    if not found then raise exception 'Unknown role.'; end if;
    if r.po_level = 'admin' and coalesce(po_role(), '') <> 'admin' then raise exception 'Only an Admin can give an Admin role.'; end if;
  end if;
  if p_projects is not null and coalesce(cardinality(p_projects), 0) = 0 then raise exception 'Choose at least one project, or All projects.'; end if;
  if exists (select 1 from po_roles where user_id = p_user and role = 'admin') and coalesce(po_role(), '') <> 'admin' then raise exception 'Only an Admin can change an Admin.'; end if;
  update profiles set acc_role = p_role, proj_ids = p_projects where id = p_user;
  perform acc_sync_user(p_user);
end $$;

create or replace function acc_role_save(p_name text, p_perms jsonb) returns void language plpgsql security definer set search_path to 'public' as $$
declare u uuid;
begin
  if coalesce(po_role(), '') <> 'admin' then raise exception 'Only an Admin can edit roles.'; end if;
  p_name := btrim(p_name);
  if p_name is null or p_name = '' then raise exception 'Type a role name.'; end if;
  if p_name = 'Admin' then raise exception 'The Admin role cannot be changed.'; end if;
  insert into acc_roles(name, perms, po_level, asset_level, builtin) values (p_name, p_perms, acc_po_level(p_perms), acc_asset_level(p_perms), false)
    on conflict (name) do update set perms = excluded.perms, po_level = excluded.po_level, asset_level = excluded.asset_level;
  for u in select id from profiles where acc_role = p_name loop perform acc_sync_user(u); end loop;
end $$;

create or replace function acc_role_delete(p_name text) returns void language plpgsql security definer set search_path to 'public' as $$
begin
  if coalesce(po_role(), '') <> 'admin' then raise exception 'Only an Admin can delete roles.'; end if;
  if exists (select 1 from acc_roles where name = p_name and builtin) then raise exception 'A ready-made role cannot be deleted.'; end if;
  if exists (select 1 from profiles where acc_role = p_name) then raise exception 'Some users still have this role. Move them to another role first.'; end if;
  delete from acc_roles where name = p_name;
end $$;

/* ---------- ready-made roles ---------- */
do $$
declare p jsonb; m text;
begin
  insert into acc_roles(name, perms, po_level, asset_level, builtin)
    values ('Admin', acc_perms_from('admin','procurement'), 'admin', 'procurement', true) on conflict (name) do nothing;
  insert into acc_roles(name, perms, po_level, asset_level, builtin)
    values ('Procurement', acc_perms_from('procurement','procurement'), 'procurement', 'procurement', true) on conflict (name) do nothing;
  insert into acc_roles(name, perms, po_level, asset_level, builtin)
    values ('Requester', acc_perms_from('user','pending'), 'user', 'pending', true) on conflict (name) do nothing;
  -- Accounts: sees everything, works on receipts view, payments and handover
  p := acc_perms_from('user','pending');
  foreach m in array array['indent','rfq','procure','receive','install','discard','mto'] loop p := jsonb_set(p, array[m], '{"v":2,"c":0,"e":0,"x":0}'); end loop;
  p := jsonb_set(p, '{pay}', '{"v":2,"c":2,"e":2,"x":2}'); p := jsonb_set(p, '{handover}', '{"v":2,"c":2,"e":2,"x":0}');
  insert into acc_roles(name, perms, po_level, asset_level, builtin) values ('Accounts', p, acc_po_level(p), acc_asset_level(p), true) on conflict (name) do nothing;
  -- Auditor: view only, everywhere
  p := acc_perms_from('user','auditor');
  foreach m in array array['indent','rfq','procure','receive','pay','install','discard','handover','inventory','mto','budget','reports','masters','users','asset'] loop
    p := jsonb_set(p, array[m], case when m = 'users' then '{"v":0,"c":0,"e":0,"x":0}'::jsonb else '{"v":2,"c":0,"e":0,"x":0}'::jsonb end);
  end loop;
  insert into acc_roles(name, perms, po_level, asset_level, builtin) values ('Auditor', p, acc_po_level(p), acc_asset_level(p), true) on conflict (name) do nothing;
end $$;

/* ---------- move existing users to a role that keeps today's access ---------- */
do $$
declare u record; po text; a text; nm text;
begin
  for u in select p.id, p.role::text as arole, r.role as prole from profiles p left join po_roles r on r.user_id = p.id where p.acc_role is null loop
    po := coalesce(u.prole, 'none'); a := coalesce(u.arole, 'pending');
    if po = 'none' and a = 'pending' then continue; end if;
    nm := case when po = 'admin' and a = 'procurement' then 'Admin'
               when po = 'procurement' and a = 'procurement' then 'Procurement'
               when po = 'user' and a = 'pending' then 'Requester'
               else 'Legacy: PO ' || po || ' / Asset ' || a end;
    insert into acc_roles(name, perms, po_level, asset_level, builtin) values (nm, acc_perms_from(po, a), po, a, false) on conflict (name) do nothing;
    update profiles set acc_role = nm where id = u.id;
  end loop;
end $$;

/* ---------- project limit on the data (read and write) ---------- */
do $$
declare t text;
begin
  foreach t in array array['po_documents','po_indents','po_rfqs','po_budget_months','po_requests'] loop
    if to_regclass('public.' || t) is not null then
      execute format('drop policy if exists proj_lim on %I', t);
      execute format('create policy proj_lim on %I as restrictive for all to authenticated using (po_proj_ok(project_id)) with check (po_proj_ok(project_id))', t);
    end if;
  end loop;
  if to_regclass('public.po_projects') is not null then
    drop policy if exists proj_lim on po_projects;
    create policy proj_lim on po_projects as restrictive for select to authenticated using (po_proj_ok(id));
  end if;
  -- rows that belong to an order: follow the order
  foreach t in array array['po_doc_items','po_invoices','po_receipts','po_advance_certs','po_log','po_installs'] loop
    if to_regclass('public.' || t) is not null then
      execute format('drop policy if exists proj_lim on %I', t);
      execute format('create policy proj_lim on %I as restrictive for select to authenticated using (po_proj_unlimited() or exists (select 1 from po_documents d where d.id = %I.document_id))', t, t);
    end if;
  end loop;
  foreach t in array array['po_indent_items'] loop
    if to_regclass('public.' || t) is not null then
      execute format('drop policy if exists proj_lim on %I', t);
      execute format('create policy proj_lim on %I as restrictive for select to authenticated using (po_proj_unlimited() or exists (select 1 from po_indents d where d.id = %I.indent_id))', t, t);
    end if;
  end loop;
  foreach t in array array['po_rfq_items','po_rfq_vendors','po_quotes','po_vendor_quotes','po_rfq_links'] loop
    if to_regclass('public.' || t) is not null then
      execute format('drop policy if exists proj_lim on %I', t);
      execute format('create policy proj_lim on %I as restrictive for select to authenticated using (po_proj_unlimited() or exists (select 1 from po_rfqs d where d.id = %I.rfq_id))', t, t);
    end if;
  end loop;
  if to_regclass('public.po_invoice_lines') is not null then
    drop policy if exists proj_lim on po_invoice_lines;
    create policy proj_lim on po_invoice_lines as restrictive for select to authenticated using (po_proj_unlimited() or exists (select 1 from po_invoices d where d.id = po_invoice_lines.invoice_id));
  end if;
  if to_regclass('public.po_payments') is not null then
    drop policy if exists proj_lim on po_payments;
    create policy proj_lim on po_payments as restrictive for select to authenticated using (po_proj_unlimited() or exists (select 1 from po_invoices d where d.id = po_payments.invoice_id));
  end if;
  if to_regclass('public.po_receipt_lines') is not null then
    drop policy if exists proj_lim on po_receipt_lines;
    create policy proj_lim on po_receipt_lines as restrictive for select to authenticated using (po_proj_unlimited() or exists (select 1 from po_receipts d where d.id = po_receipt_lines.receipt_id));
  end if;
end $$;

/* ---------- budget, dashboard, handover, inbox and home counts: add the project limit ---------- */
do $$
declare f text; d text; n text;
begin
  foreach f in array array['po_budget_summary','po_budget_trend','po_dash_expense','po_dash_status','po_dashboard','handover_list'] loop
    for d in select pg_get_functiondef(p.oid) from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public' and p.proname = f loop
      if d !~ 'po_proj_ok' then
        n := regexp_replace(d, '\(p_project is null or ([a-z_.]+) *= *p_project\)', '(p_project is null or \1 = p_project) and po_proj_ok(\1)', 'g');
        if n = d then raise exception 'project filter not found in %', f; end if;
        execute n;
      end if;
    end loop;
  end loop;

  for d in select pg_get_functiondef(p.oid) from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public' and p.proname = 'po_inbox' loop
    if d !~ 'po_proj_ok' then
      n := replace(d, 'left join po_projects p on p.id = r.project_id)', 'left join po_projects p on p.id = r.project_id where po_proj_ok(r.project_id))');
      if n = d then raise exception 'po_inbox: join not found'; end if;
      execute n;
    end if;
  end loop;

  for d in select pg_get_functiondef(p.oid) from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public' and p.proname = 'po_home_counts' loop
    if d !~ 'po_proj_ok' then
      n := d;
      n := replace(n, 'where po_can_decide(r))', 'where po_can_decide(r) and po_proj_ok(r.project_id))');
      n := replace(n, 'from po_indents where status', 'from po_indents where po_proj_ok(project_id) and status');
      n := replace(n, 'from po_rfqs where status', 'from po_rfqs where po_proj_ok(project_id) and status');
      n := replace(n, 'from po_documents where status', 'from po_documents where po_proj_ok(project_id) and status');
      n := replace(n, 'from po_receipts where status', 'from po_receipts where po_proj_ok((select d.project_id from po_documents d where d.id = po_receipts.document_id)) and status');
      n := replace(n, 'from po_invoices where status', 'from po_invoices where po_proj_ok((select d.project_id from po_documents d where d.id = po_invoices.document_id)) and status');
      n := replace(n, 'from po_installs where status', 'from po_installs where po_proj_ok((select d.project_id from po_documents d where d.id = po_installs.document_id)) and status');
      if n = d then raise exception 'po_home_counts: nothing to change'; end if;
      execute n;
    end if;
  end loop;
end $$;
