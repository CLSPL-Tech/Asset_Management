-- =====================================================================
-- v33: approval emails with a no-login approve / reject / query page.
-- Run once in the Supabase SQL editor (after poschema32.sql). Safe to run twice.
-- How it works: when a request starts or moves to its next approval level, a trigger asks the
-- "approval-mail" Edge Function (through pg_net) to email that level's approvers. Each email has a
-- private link (approve.html?t=...). The link calls appr_decide, which acts as that approver and
-- runs the normal po_flow_decide, so levels, "any / everyone", ultimate approvers and the
-- "cannot approve your own request" rule all work exactly as in the app.
-- Rollback: see the note at the bottom.
-- =====================================================================

create extension if not exists pg_net with schema extensions;

insert into public.po_settings (key, value) values ('app_url', 'https://clspl-tech.github.io/Asset_Management/') on conflict (key) do nothing;

do $$ begin
  if not exists (select 1 from vault.secrets where name = 'appr_hook_secret') then
    perform vault.create_secret(replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 'appr_hook_secret', 'Shared secret for the approval email hook');
  end if;
end $$;

create table if not exists public.po_approval_tokens (
  token text primary key,
  request_id uuid not null references public.po_requests (id) on delete cascade,
  user_id uuid not null,
  level int not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  notified_at timestamptz,
  used_at timestamptz,
  used_action text
);
create index if not exists po_approval_tokens_req on public.po_approval_tokens (request_id);
alter table public.po_approval_tokens enable row level security;   -- no policies: only the functions below can touch it

-- Used by the Edge Function to prove a call came from the trigger.
create or replace function public.appr_hook_ok(p_secret text) returns boolean
language sql security definer set search_path to 'public' as $$
  select coalesce(p_secret, '') <> '' and exists (select 1 from vault.decrypted_secrets where name = 'appr_hook_secret' and decrypted_secret = p_secret)
$$;

-- Everything the Edge Function needs to email the approvers of the level that is now active.
-- Makes one private token per approver and remembers it, so a repeated call does not email twice.
create or replace function public.appr_prepare(p_req uuid) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare q po_requests; md text; fa text; fnm text; ib text; base text; lv jsonb; uid text; tok text; arr jsonb := '[]'::jsonb; r record;
begin
  select * into q from po_requests where id = p_req;
  if q.id is null or q.status <> 'pending' then return jsonb_build_object('skip', 'not pending'); end if;
  select value into md from po_settings where key = 'email_mode'; md := case when md = 'live' then 'live' else 'test' end;
  select btrim(value) into fa from po_settings where key = 'email_' || md || '_from';
  select btrim(value) into fnm from po_settings where key = 'email_' || md || '_name';
  select btrim(value) into ib from po_settings where key = 'email_test_inbox';
  select btrim(value) into base from po_settings where key = 'app_url';
  if coalesce(fa, '') = '' or not exists (select 1 from vault.secrets where name = 'smtp_' || md) or (md = 'test' and coalesce(ib, '') = '') or coalesce(base, '') !~ '^https://' then
    return jsonb_build_object('configured', false, 'mode', md);
  end if;
  if right(base, 1) <> '/' then base := base || '/'; end if;
  select e into lv from jsonb_array_elements(q.levels) e where (e ->> 'level')::int = q.current_level;
  if lv is null then return jsonb_build_object('skip', 'no level'); end if;
  for uid in select jsonb_array_elements_text(lv -> 'users') loop
    if exists (select 1 from po_approval_tokens where request_id = p_req and user_id = uid::uuid and level = q.current_level and notified_at is not null and used_at is null and expires_at > now()) then continue; end if;
    select email, coalesce(nullif(btrim(full_name), ''), email) as nm into r from profiles where id = uid::uuid;
    if r.email is null then continue; end if;
    tok := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
    insert into po_approval_tokens (token, request_id, user_id, level, notified_at) values (tok, p_req, uid::uuid, q.current_level, now());
    arr := arr || jsonb_build_object('name', r.nm, 'email', r.email, 'token', tok);
  end loop;
  return jsonb_build_object('configured', true, 'mode', md, 'from_addr', fa, 'from_name', nullif(fnm, ''), 'inbox', case when md = 'test' then ib else null end, 'base', base, 'approvers', arr,
    'req', jsonb_build_object('step_label', (select label from po_flow_steps where step = q.step), 'title', q.title, 'amount', q.amount, 'project', (select name from po_projects where id = q.project_id),
      'by', q.submitted_by_name, 'level', q.current_level, 'levels', jsonb_array_length(q.levels), 'mode', coalesce(lv ->> 'mode', 'any')));
end $$;

-- What the approve page shows. Read only, so an email scanner opening the link changes nothing.
create or replace function public.appr_view(p_token text) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare t po_approval_tokens; q po_requests; st text; nm text;
begin
  select * into t from po_approval_tokens where token = coalesce(p_token, '');
  if t.token is null then return jsonb_build_object('state', 'invalid'); end if;
  select * into q from po_requests where id = t.request_id;
  select coalesce(nullif(btrim(full_name), ''), email) into nm from profiles where id = t.user_id;
  st := case when t.used_at is not null then 'used' when t.expires_at < now() then 'expired' when q.status <> 'pending' then 'closed' when q.current_level <> t.level then 'closed' else 'open' end;
  return jsonb_build_object('state', st, 'who', nm, 'used_action', t.used_action, 'status', q.status,
    'step_label', (select label from po_flow_steps where step = q.step), 'entity', q.entity, 'entity_id', q.entity_id, 'title', q.title, 'amount', q.amount,
    'project', (select name from po_projects where id = q.project_id), 'by', q.submitted_by_name, 'level', t.level, 'levels', jsonb_array_length(q.levels),
    'flag', q.flag, 'flag_note', q.flag_note, 'flag_by', q.flag_by,
    'history', (select coalesce(jsonb_agg(jsonb_build_object('who', a.user_name, 'action', a.action, 'note', a.note, 'at', a.at) order by a.at), '[]'::jsonb) from po_request_actions a where a.request_id = q.id));
end $$;

-- Approve, reject or raise a query from the link. Acts as the approver the link was made for.
create or replace function public.appr_decide(p_token text, p_action text, p_note text) returns text
language plpgsql security definer set search_path to 'public' as $$
declare t po_approval_tokens; q po_requests; res text;
begin
  if p_action not in ('approve', 'reject', 'query') then raise exception 'Unknown action.'; end if;
  select * into t from po_approval_tokens where token = coalesce(p_token, '') for update;
  if t.token is null then raise exception 'This link is not valid.'; end if;
  if t.used_at is not null then raise exception 'This link has already been used.'; end if;
  if t.expires_at < now() then raise exception 'This link has expired. Please open the app to decide.'; end if;
  select * into q from po_requests where id = t.request_id;
  if q.status <> 'pending' then raise exception 'This request has already been decided.'; end if;
  if q.current_level <> t.level then raise exception 'This request has moved on to another approval level.'; end if;
  if p_action in ('reject', 'query') and btrim(coalesce(p_note, '')) = '' then raise exception 'Write a note.'; end if;
  -- act as this approver for the rest of this transaction only
  perform set_config('request.jwt.claims', json_build_object('sub', t.user_id, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', t.user_id::text, true);
  if p_action = 'query' then
    perform po_flow_mark(q.id, 'query', p_note);
    return 'query';
  end if;
  res := po_flow_decide(q.id, p_action = 'approve', coalesce(p_note, ''));
  update po_approval_tokens set used_at = now(), used_action = p_action where token = p_token;
  return coalesce(res, p_action);
end $$;

-- Tell the Edge Function when a request starts, or moves to its next level.
create or replace function public.trg_req_notify() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare sec text;
begin
  if new.status <> 'pending' then return new; end if;
  if tg_op = 'UPDATE' and old.status = 'pending' and old.current_level is not distinct from new.current_level then return new; end if;
  begin
    select decrypted_secret into sec from vault.decrypted_secrets where name = 'appr_hook_secret';
    perform net.http_post(url := 'https://jgrdeytnvvucsuysemlx.supabase.co/functions/v1/approval-mail',
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-hook-secret', coalesce(sec, '')),
      body := jsonb_build_object('action', 'notify', 'req', new.id));
  exception when others then null;   -- never block an approval because an email could not be queued
  end;
  return new;
end $$;
drop trigger if exists po_req_notify on public.po_requests;
create trigger po_req_notify after insert or update of status, current_level on public.po_requests for each row execute function public.trg_req_notify();

revoke execute on function public.appr_hook_ok(text), public.appr_prepare(uuid), public.appr_view(text), public.appr_decide(text, text, text), public.trg_req_notify() from public, anon, authenticated;
grant execute on function public.appr_hook_ok(text), public.appr_prepare(uuid) to service_role;
grant execute on function public.appr_view(text), public.appr_decide(text, text, text) to anon, authenticated;

-- Rollback:
--   drop trigger if exists po_req_notify on public.po_requests;
--   drop function public.trg_req_notify(), public.appr_decide(text, text, text), public.appr_view(text), public.appr_prepare(uuid), public.appr_hook_ok(text);
--   drop table public.po_approval_tokens;
--   delete from vault.secrets where name = 'appr_hook_secret';
--   delete from public.po_settings where key = 'app_url';
