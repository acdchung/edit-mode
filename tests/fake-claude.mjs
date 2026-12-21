#!/usr/bin/env node
// A stand-in for the `claude` CLI, for tests that shouldn't start a real run
// (set EDIT_MODE_CLAUDE to this file). For the EDITMODE.md draft it writes a
// small file, and misbehaves on purpose (edits App.jsx, adds a stray file) so
// tests can check that only EDITMODE.md survives. FAKE_CLAUDE=edit | fail | fail-edit
// (failpush.mjs) changes src/app.css and/or fails; slow | slow-edit (cancelpush.mjs) runs until stopped. Anything else: does nothing.
import { appendFileSync, writeFileSync } from 'node:fs';
const prompt = process.argv[process.argv.indexOf('-p') + 1] || '';
if (prompt.includes('You are writing `EDITMODE.md`')) {
  writeFileSync('EDITMODE.md', '# Edit Mode conventions\n\n## Styling\nPlain CSS files next to components (check).\n');
  appendFileSync('src/App.jsx', '\n// stray edit\n');
  writeFileSync('src/stray.css', '.x {}\n');
  console.log(JSON.stringify({ result: 'Found plain CSS next to components; the token file is a guess (check).', is_error: false }));
} else if (process.env.FAKE_CLAUDE === 'edit') { // applies something and succeeds
  appendFileSync('src/app.css', '/* applied */\n');
  console.log(JSON.stringify({ result: 'Applied (fake).', is_error: false }));
} else if (process.env.FAKE_CLAUDE?.startsWith('fail')) { // stops partway (fail-edit) or before touching anything (fail)
  if (process.env.FAKE_CLAUDE === 'fail-edit') appendFileSync('src/app.css', '/* half-applied */\n');
  console.log(JSON.stringify({ result: 'Ran out of turns (fake).', is_error: true }));
  process.exit(1);
} else if (process.env.FAKE_CLAUDE?.startsWith('slow')) { // keeps working until stopped: slow-edit changes a file first (cancelpush.mjs)
  if (process.env.FAKE_CLAUDE === 'slow-edit') appendFileSync('src/app.css', '/* half-applied */\n');
  setTimeout(() => console.log(JSON.stringify({ result: 'Finished slowly (fake).', is_error: false })), 20000);
} else {
  console.log(JSON.stringify({ result: 'Nothing to do (fake).', is_error: false }));
}
