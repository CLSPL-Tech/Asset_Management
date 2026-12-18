-- poschema38: Accounts payment link. The same bill can no longer be listed twice in one submission (which could pay it twice),
-- the form is limited to 500 rows, and a UTR is limited to 100 characters. Safe to run again. Grants are unchanged.

create or replace function acc_batch_submit(p_token text, p_rows jsonb) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare b po_acc_batches; seen uuid[] := '{}'; r jsonb; iid uuid; amt numeric; v_utr text; dt date; i po_invoices; paid numeric; n int := 0; tot numeric := 0;
begin
  select * into b from po_acc_batches where token = coalesce(p_token, '') for update;
  if b.id is null then raise exception 'This link is not valid.'; end if;
  if b.submitted_at is not null then raise exception 'This form has already been submitted.'; end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then raise exception 'Nothing to submit.'; end if;
  if jsonb_array_length(p_rows) > 500 then raise exception 'Too many rows in the form.'; end if;
  -- check everything first, so a mistake changes nothing
  for r in select * from jsonb_array_elements(p_rows) loop
    amt := coalesce(nullif(r->>'amount', '')::numeric, 0);
    if amt = 0 then continue; end if;
    iid := (r->>'invoice_id')::uuid;
    if iid = any (seen) then raise exception 'The same bill is listed twice in the form.'; end if;
    seen := seen || iid;
    if length(coalesce(r->>'utr', '')) > 100 then raise exception 'The UTR number is too long.'; end if;
    if not exists (select 1 from po_acc_lines where batch_id = b.id and invoice_id = iid) then raise exception 'A bill in the form does not belong to this link.'; end if;
    select * into i from po_invoices where id = iid;
    if amt < 0 then raise exception 'Amounts cannot be negative.'; end if;
    if i.status not in ('approved','part_paid') then raise exception 'Bill % can no longer be paid.', coalesce(i.inv_no, i.base_no); end if;
    if btrim(coalesce(r->>'utr', '')) = '' then raise exception 'Enter the UTR number for bill %.', coalesce(i.inv_no, i.base_no); end if;
    if coalesce(nullif(r->>'date', ''), '') = '' then raise exception 'Enter the payment date for bill %.', coalesce(i.inv_no, i.base_no); end if;
    dt := (r->>'date')::date;
    if dt > current_date + 1 then raise exception 'The payment date for bill % is in the future.', coalesce(i.inv_no, i.base_no); end if;
    if amt > acc_bal(iid) + 0.005 then raise exception 'The amount for bill % is more than its balance (%).', coalesce(i.inv_no, i.base_no), round(acc_bal(iid), 2); end if;
    n := n + 1;
  end loop;
  if n = 0 then raise exception 'Enter an amount, UTR number and date for at least one bill.'; end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    amt := coalesce(nullif(r->>'amount', '')::numeric, 0);
    if amt = 0 then continue; end if;
    iid := (r->>'invoice_id')::uuid; v_utr := btrim(r->>'utr'); dt := (r->>'date')::date;
    select * into i from po_invoices where id = iid for update;
    insert into po_payments (invoice_id, amount, paid_on, ref, by_name) values (iid, amt, dt, 'UTR ' || v_utr, 'Accounts (link)');
    select coalesce(sum(amount), 0) into paid from po_payments where invoice_id = iid;
    update po_invoices set status = case when paid >= i.total - 0.005 then 'paid' else 'part_paid' end where id = iid;
    update po_acc_lines set paid_amount = amt, utr = v_utr, paid_on = dt where batch_id = b.id and invoice_id = iid;
    begin perform po_ev('invoice', iid, 'payment', amt::text || ' ref UTR ' || v_utr || ' (Accounts link)'); exception when others then null; end;
    tot := tot + amt;
  end loop;
  update po_acc_batches set submitted_at = now() where id = b.id;
  return jsonb_build_object('ok', true, 'bills', n, 'total', tot);
end $$;

notify pgrst, 'reload schema';

-- Rollback: run the acc_batch_submit function from poschema35.sql again.
