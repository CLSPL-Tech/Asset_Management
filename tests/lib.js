/* Tiny test helpers: check() records a pass or fail, finish() prints the summary and sets the exit code. */
let failed = 0, passed = 0;
function check(name, ok, detail) {
  if (ok) { passed++; console.log('PASS', name); }
  else { failed++; console.log('FAIL', name, detail === undefined ? '' : '-> ' + JSON.stringify(detail)); }
}
/* The mocks do not return every database result. These two messages are known gaps in the mock data, not app bugs.
   Everything else seen in the browser console or as a page error counts as a failure. */
const MOCK_GAPS = [/Cannot read properties of null \(reading 'top_vendors'\)/, /Cannot read properties of null \(reading 'totals'\)/];
const NETWORK_NOISE = [/accounts\.google/, /agent-proxy/, /ERR_(FAILED|CONNECTION|NAME)/, /Failed to load resource/];
function finish(errs) {
  const bad = errs.filter(e => ![...MOCK_GAPS, ...NETWORK_NOISE].some(r => r.test(e)));
  check('no unexpected browser errors', bad.length === 0, bad.map(b => b.slice(0, 200)));
  console.log(`RESULT ${passed} passed, ${failed} failed`);
  process.exitCode = failed ? 1 : 0;
}
module.exports = { check, finish };
