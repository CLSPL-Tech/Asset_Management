/* scan.js: QR scanning (split out of app.js) */
/* ---------- Scan ---------- */
function parseId(txt) {
  const m = String(txt).match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
  return m ? m[1] : null;
}
function viewScan() {
  view.innerHTML = `<div class="card"><h2>Scan asset QR</h2>
    <div id="reader"></div><p class="mute" id="smsg">Starting camera...</p>
    <h3>Or type the tag number</h3>
    <div class="row"><input id="tg" placeholder="e.g. 12 or AST-00012"></div><button class="btn sec" id="find">Open</button></div>`;
  $('#find').onclick = async () => {
    const n = parseInt(($('#tg').value.match(/\d+/) || [])[0], 10);
    if (!n) return toast('Type a tag number', true);
    const { data, error } = await sb.from('assets').select('id').eq('tag_no', n).maybeSingle();
    if (error) return fail(error);
    if (data) go('#/asset/' + data.id); else toast('No asset with that tag', true);
  };
  const sc = new Html5Qrcode('reader'); stopScanner.s = sc;
  sc.start({ facingMode: 'environment' }, { fps: 10, qrbox: { width: 240, height: 240 } },
    txt => { const id = parseId(txt); if (id) { stopScanner(); go('#/asset/' + id); } },
    () => {})
    .then(() => { $('#smsg').textContent = 'Point the camera at the QR label.'; })
    .catch(() => { $('#smsg').innerHTML = '<span class="err">Camera not available. Allow camera access, or type the tag number below.</span>'; });
}

