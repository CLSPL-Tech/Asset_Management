-- v64: approval links no longer expire by time, and an approver can put a request on hold from the approval page.
-- (Links: A link stops working only when it is used, or when the request has been
-- decided, withdrawn or has moved to another approval level (appr_view / appr_decide already check those).)
alter table public.po_approval_tokens alter column expires_at set default 'infinity'::timestamptz;
update public.po_approval_tokens set expires_at = 'infinity'::timestamptz where used_at is null and expires_at <> 'infinity'::timestamptz;

-- An approver can also put the request on hold from the approval page, the same as in the app (po_flow_mark checks they are an approver).
create or replace function public.appr_decide(p_token text, p_action text, p_note text) returns text
language plpgsql security definer set search_path to 'public' as $$
declare t po_approval_tokens; q po_requests; res text;
begin
  if p_action not in ('approve', 'reject', 'query', 'hold') then raise exception 'Unknown action.'; end if;
  select * into t from po_approval_tokens where token = coalesce(p_token, '') for update;
  if t.token is null then raise exception 'This link is not valid.'; end if;
  if t.used_at is not null then raise exception 'This link has already been used.'; end if;
  if t.expires_at < now() then raise exception 'This link has expired. Please open the app to decide.'; end if;
  select * into q from po_requests where id = t.request_id;
  if q.status <> 'pending' then raise exception 'This request has already been decided.'; end if;
  if q.current_level <> t.level then raise exception 'This request has moved on to another approval level.'; end if;
  if p_action in ('reject', 'query', 'hold') and btrim(coalesce(p_note, '')) = '' then raise exception 'Write a note.'; end if;
  -- act as this approver for the rest of this transaction only
  perform set_config('request.jwt.claims', json_build_object('sub', t.user_id, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', t.user_id::text, true);
  if p_action in ('query', 'hold') then
    perform po_flow_mark(q.id, p_action, p_note);
    return p_action;
  end if;
  res := po_flow_decide(q.id, p_action = 'approve', coalesce(p_note, ''));
  update po_approval_tokens set used_at = now(), used_action = p_action where token = p_token;
  return coalesce(res, p_action);
end $$;
revoke execute on function public.appr_decide(text, text, text) from public;
grant execute on function public.appr_decide(text, text, text) to anon, authenticated;

-- Rollback:
--   alter table public.po_approval_tokens alter column expires_at set default now() + interval '7 days';
