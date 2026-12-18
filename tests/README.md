# Tests

Browser smoke tests for the app, run with a mocked Supabase (no live data is touched).

Run all: `PLAYWRIGHT_PATH=/path/to/node_modules/playwright ./run.sh`
(leave PLAYWRIGHT_PATH out if `npm i playwright` is already done in this folder).

- `ui15.js` dashboard groups and Reports page
- `ui16.js` users and roles menus
- `ui17.js` RFQ award screen and editor
- `ui18.js`, `ui19.js` Budget page charts and groups, Asset summary groups
- `ui20.js` PO document page
- `ui21.js` Backup card and download (stand-in Excel library)
- `lib.js` check() and finish() helpers; known mock-data gaps are listed there
- `unit.js` prints advance-recovery and receive-quantity results for a few cases. Compare by eye.

What they catch: page crashes, unexpected browser errors, and wrong results where a check() line says what to expect (each script ends with a PASS/FAIL summary and a non-zero exit code on failure).
What they do not cover: the real database, vendor form submit with a file, real emails, the Excel library.
Fixtures sit at the top of each script (`window.__fx` = tables, `window.__rpc` = function results).
Screenshots go to the system temp folder.
