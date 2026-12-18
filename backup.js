/* backup.js: one-click backup of the main tables to an Excel file (Settings > App settings > Backup) */
const BACKUP_TABLES = ['properties', 'floors', 'room_types', 'rooms', 'asset_categories', 'asset_items', 'assets', 'movements', 'asset_notes',
  'po_projects', 'po_companies', 'po_vendors', 'po_vendor_bank', 'po_items', 'po_indents', 'po_indent_items', 'po_rfqs', 'po_rfq_items', 'po_rfq_vendors', 'po_quotes',
  'po_rfq_awards', 'po_vendor_quotes', 'po_documents', 'po_doc_items', 'po_receipts', 'po_receipt_lines', 'po_invoices', 'po_invoice_lines', 'po_payments',
  'po_advance_certs', 'po_installs', 'po_install_lines', 'po_discards', 'po_mtos', 'po_mto_lines', 'po_stock', 'po_stock_moves', 'po_budget_months',
  'po_flow_rules', 'po_flow_steps', 'po_requests', 'po_request_actions', 'po_roles', 'acc_roles', 'po_settings', 'po_terms', 'po_events', 'po_log', 'profiles'];

/* Reads one table in pages of 1000 rows (the most Supabase returns per request). */
async function backupRead(table) {
  const rows = [];
  for (let from = 0; ; from += 1000) {
    let r = await sb.from(table).select('*').order('id').range(from, from + 999);
    if (r.error) r = await sb.from(table).select('*').range(from, from + 999); // tables with no id column
    if (r.error) return { rows, err: r.error.message };
    rows.push(...r.data);
    if (r.data.length < 1000) return { rows };
  }
}
/* Excel cells hold plain values only: objects become text, and very long text is cut at Excel's cell limit. */
const backupCell = v => (v !== null && typeof v === 'object') ? JSON.stringify(v).slice(0, 32000) : (typeof v === 'string' ? v.slice(0, 32000) : v);

function poBackupCard(box, can_) {
  box.innerHTML = `<h3 style="margin-top:0">Backup</h3>
    <p class="mute">Downloads one Excel file with a sheet for each main table (assets, movements, orders, vendors, invoices and so on). The free Supabase plan has no automatic backup, so download one every week and keep it somewhere safe, for example a Drive folder only you can open. It contains vendor bank details, so do not share it.</p>
    ${can_ ? '<button class="btn" id="bkgo">Download backup</button> <span class="mute" id="bkst"></span>' : '<p class="mute">Only an Admin can download a backup.</p>'}`;
  const go_ = $('#bkgo'); if (!go_) return;
  go_.onclick = async () => {
    go_.disabled = true; const st = $('#bkst'), wb = XLSX.utils.book_new(), skipped = [];
    try {
      for (let i = 0; i < BACKUP_TABLES.length; i++) {
        const t = BACKUP_TABLES[i]; st.textContent = 'Reading ' + t + ' (' + (i + 1) + ' of ' + BACKUP_TABLES.length + ')...';
        const { rows, err } = await backupRead(t);
        if (err && !rows.length) { skipped.push(t); continue; } // table missing or not readable: leave it out
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows.map(r => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, backupCell(v)])))), t.slice(0, 31));
      }
      st.textContent = 'Building the file...';
      XLSX.writeFile(wb, 'backup-' + today() + '.xlsx');
      st.textContent = 'Done.' + (skipped.length ? ' Not included (empty or unreadable): ' + skipped.join(', ') + '.' : '');
    } catch (e) { fail(e); st.textContent = ''; } finally { go_.disabled = false; }
  };
}
