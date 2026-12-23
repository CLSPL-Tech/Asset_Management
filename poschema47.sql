-- v67: merge duplicate companies (same name, state, GSTIN and PAN). Branch is a project, not a company.
-- The kept company is the default one if there is one, else any one of the group. Projects and indents are pointed at it first,
-- and only then are the extra rows removed. The branch column stays in the table (no data is dropped), the screens no longer show it.
begin;
create temp table co_map on commit drop as
  select id, first_value(id) over (partition by upper(btrim(name)), upper(btrim(coalesce(state, ''))), upper(btrim(coalesce(gstin, ''))), upper(btrim(coalesce(pan, '')))
                                    order by is_default desc, active desc, id) keep_id
  from po_companies;
update po_projects p set company_id = m.keep_id from co_map m where p.company_id = m.id and m.id <> m.keep_id;
update po_indents i set billing_company_id = m.keep_id from co_map m where i.billing_company_id = m.id and m.id <> m.keep_id;
delete from po_companies c using co_map m where c.id = m.id and m.id <> m.keep_id;
commit;
