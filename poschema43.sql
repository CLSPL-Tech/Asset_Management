-- v57: an email when an approver raises a query, and when the requester answers it.
-- Query raised  -> the requester gets the question and a link into the app.
-- Query answered -> the approver who asked gets the answer, the whole order again, and Approve / Reject / Ask buttons.
-- Both use the same email settings (Test / Live) as the approval email. A failure to queue a mail never blocks the query itself.

create or replace function public.appr_prepare_note(p_act bigint) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare a po_request_actions; q po_requests; md text; fa text; fnm text; ib text; base text;
  rid uuid; rnm text; rem text; qn text; qby text; tok text;
begin
  select * into a from po_request_actions where id = p_act;
  if a.id is null or a.action not in ('query', 'reply') then return jsonb_build_object('skip', 'not a query or reply'); end if;
  select * into q from po_requests where id = a.request_id;
  if q.id is null or q.status <> 'pending' then return jsonb_build_object('skip', 'not pending'); end if;
  -- who gets it: the requester for a query, the approver who asked for a reply
  if a.action = 'query' then
    rid := q.submitted_by;
  else
    select x.user_id, x.user_name, x.note into rid, qby, qn from po_request_actions x
      where x.request_id = a.request_id and x.action = 'query' and x.id < a.id order by x.id desc limit 1;
  end if;
  if rid is null or rid = a.user_id then return jsonb_build_object('skip', 'no one to email'); end if;
  select email, coalesce(nullif(btrim(full_name), ''), email) into rem, rnm from profiles where id = rid;
  if rem is null then return jsonb_build_object('skip', 'no email address'); end if;
  select value into md from po_settings where key = 'email_mode'; md := case when md = 'live' then 'live' else 'test' end;
  select btrim(value) into fa from po_settings where key = 'email_' || md || '_from';
  select btrim(value) into fnm from po_settings where key = 'email_' || md || '_name';
  select btrim(value) into ib from po_settings where key = 'email_test_inbox';
  select btrim(value) into base from po_settings where key = 'app_url';
  if coalesce(fa, '') = '' or not exists (select 1 from vault.secrets where name = 'smtp_' || md) or (md = 'test' and coalesce(ib, '') = '') or coalesce(base, '') !~ '^https://' then
    return jsonb_build_object('configured', false, 'mode', md);
  end if;
  if right(base, 1) <> '/' then base := base || '/'; end if;
  if a.action = 'reply' then
    -- re-use a live link for this approver and level, otherwise make one
    select t.token into tok from po_approval_tokens t
      where t.request_id = q.id and t.user_id = rid and t.level = q.current_level and t.used_at is null and t.expires_at > now()
      order by t.notified_at desc nulls last limit 1;
    if tok is null then
      tok := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
      insert into po_approval_tokens (token, request_id, user_id, level, notified_at) values (tok, q.id, rid, q.current_level, now());
    end if;
  end if;
  return jsonb_build_object('configured', true, 'mode', md, 'from_addr', fa, 'from_name', nullif(fnm, ''), 'inbox', case when md = 'test' then ib else null end,
    'base', base, 'kind', a.action, 'request_id', q.id, 'entity', q.entity, 'entity_id', q.entity_id, 'to_name', rnm, 'to_email', rem, 'token', tok,
    'actor', a.user_name, 'note', a.note, 'query_note', qn, 'query_by', qby,
    'req', jsonb_build_object('step_label', (select label from po_flow_steps where step = q.step), 'title', q.title, 'amount', q.amount,
      'project', (select name from po_projects where id = q.project_id), 'by', q.submitted_by_name, 'level', q.current_level, 'levels', jsonb_array_length(q.levels)));
end $$;

create or replace function public.trg_act_notify() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare sec text;
begin
  if new.action not in ('query', 'reply') then return new; end if;
  begin
    select decrypted_secret into sec from vault.decrypted_secrets where name = 'appr_hook_secret';
    perform net.http_post(url := 'https://jgrdeytnvvucsuysemlx.supabase.co/functions/v1/approval-mail',
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-hook-secret', coalesce(sec, '')),
      body := jsonb_build_object('action', 'note', 'act', new.id));
  exception when others then null;   -- never block a query or reply because an email could not be queued
  end;
  return new;
end $$;
drop trigger if exists po_act_notify on public.po_request_actions;
create trigger po_act_notify after insert on public.po_request_actions
  for each row when (new.action in ('query', 'reply')) execute function public.trg_act_notify();

revoke execute on function public.appr_prepare_note(bigint), public.trg_act_notify() from public, anon, authenticated;
grant execute on function public.appr_prepare_note(bigint) to service_role;

-- Rollback:
--   drop trigger if exists po_act_notify on public.po_request_actions;
--   drop function public.trg_act_notify(), public.appr_prepare_note(bigint);
