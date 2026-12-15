-- =====================================================================
-- v28: every indent goes through RFQ2; budget trend for the dashboard.
-- Run in the Supabase SQL editor. Safe to run twice.
-- Rollback: see the note at the bottom.
-- =====================================================================

-- 1. Direct order from an indent is no longer allowed (the button is gone; this closes the server route too).
--    New PO / WO without an indent (po_create) is not affected.
create or replace function public.indent_create_po(p_id uuid, p_type text) returns uuid
language plpgsql security definer set search_path to 'public' as $$
begin
  perform po_need(array['procurement','admin']);
  raise exception 'Every indent must go through RFQ2 (quotes) before an order is made. Use "Get quotes (RFQ2)" on the indent.';
end $$;

-- 2. Monthly budget, committed and actual for one financial year (the page adds them up as a running total).
create or replace function public.po_budget_trend(p_fy integer, p_project uuid default null) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare s date := make_date(p_fy, 4, 1); e date := make_date(p_fy + 1, 4, 1); m int; cur boolean; res jsonb;
begin
  perform po_need(array['user','procurement','admin']);
  cur := current_date >= s and current_date < e;
  m := case when current_date < s then 0 when current_date >= e then 12 else ((extract(month from current_date)::int + 8) % 12) + 1 end;
  with grid as (select n, et from generate_series(1, 12) n, unnest(array['CAPEX','OPEX','Not set']) et),
  bud as (select month_no n, expense_type et, sum(amount) v from po_budget_months
            where fy = p_fy and (p_project is null or project_id = p_project) group by 1, 2),
  latest as (select distinct on (base_no) * from po_documents where status = 'issued' order by base_no, amend_no desc),
  com as (select ((extract(month from doc_date)::int + 8) % 12) + 1 n, coalesce(nullif(btrim(expense_type), ''), 'Not set') et, sum(grand_total) v
            from latest where doc_date >= s and doc_date < e and (p_project is null or project_id = p_project) group by 1, 2),
  act as (select ((extract(month from i.inv_date)::int + 8) % 12) + 1 n, coalesce(nullif(btrim(d.expense_type), ''), 'Not set') et, sum(i.total) v
            from po_invoices i join po_documents d on d.id = i.document_id
            where i.status in ('approved','part_paid','paid') and i.inv_date >= s and i.inv_date < e and (p_project is null or d.project_id = p_project) group by 1, 2)
  select jsonb_agg(jsonb_build_object('n', g.n, 'et', g.et, 'budget', coalesce(b.v, 0), 'committed', coalesce(c.v, 0), 'actual', coalesce(a.v, 0)) order by g.n, g.et)
    into res
    from grid g left join bud b on b.n = g.n and b.et = g.et left join com c on c.n = g.n and c.et = g.et left join act a on a.n = g.n and a.et = g.et;
  return jsonb_build_object('fy', p_fy, 'fy_label', p_fy || '-' || right((p_fy + 1)::text, 2), 'month_no', m, 'current', cur, 'rows', coalesce(res, '[]'::jsonb));
end $$;
revoke all on function public.po_budget_trend(integer, uuid) from anon;
grant execute on function public.po_budget_trend(integer, uuid) to authenticated;

notify pgrst, 'reload schema';

-- Rollback: put the old indent_create_po back (it created a draft PO / WO from the indent) and:
--   drop function if exists public.po_budget_trend(integer, uuid);
-- Original indent_create_po, for rollback:
-- create or replace function public.indent_create_po(p_id uuid, p_type text) returns uuid language plpgsql security definer set search_path to 'public' as $f$
-- declare d po_indents; nid uuid;
-- begin perform po_need(array['procurement','admin']); select * into d from po_indents where id = p_id;
--   if d.id is null then raise exception 'Indent not found.'; end if;
--   if d.status not in ('approved','sourcing') then raise exception 'The indent must be approved first.'; end if;
--   nid := po_create(p_type, d.project_id);
--   update po_documents set indent_id = p_id, narration = left(d.title, 200), expense_type = coalesce(nullif(btrim(d.expense_type), ''), expense_type) where id = nid;
--   insert into po_doc_items (document_id, line_no, item_code, item_name, description, hsn, unit, qty, rate, gst) select nid, line_no, item_code, item_name, description, hsn, unit, qty, est_rate, gst from po_indent_items where indent_id = p_id order by line_no;
--   perform po_recalc(nid); update po_indents set status = 'ordered', updated_at = now() where id = p_id;
--   perform po_ev('indent', p_id, 'ordered', (select base_no from po_documents where id = nid)); return nid; end $f$;
