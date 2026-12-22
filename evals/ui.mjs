// Optional browser regression. Uses an ephemeral loopback fixture and the project's Playwright.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';

const script = fileURLToPath(new URL('../skills/usta/scripts/ui-check.mjs', import.meta.url));
let clicked = 0;
const site = createServer((req, res) => {
  if (req.url === '/clicked') clicked++;
  const bad = req.url === '/bad';
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end(`<!doctype html><meta name="viewport" content="width=device-width">
    <main style="width:${bad ? '880px' : 'auto'}">
    <h1>Sipariş özeti</h1>
    <button id="save" onclick="fetch('/clicked')" ${bad ? 'disabled' : ''}>Kaydet</button>
    ${bad ? '<img src="data:,">' : ''}</main>`);
});
await new Promise(resolve => site.listen(0, '127.0.0.1', resolve));
try {
  for (const variant of ['good', 'bad']) {
    const url = `http://127.0.0.1:${site.address().port}/${variant}`;
    const args = [script, url, '#save', ...process.argv.slice(2)];
    const result = await promisify(execFile)(process.execPath, args, { timeout: 60000 }).catch(e => e);
    assert.equal(result.code ?? 0, variant === 'good' ? 0 : 2, result.stderr);
    const [mobile, desktop] = JSON.parse(result.stdout);
    for (const row of [mobile, desktop]) assert.ok(fs.statSync(row.file).size > 0);
    if (variant === 'good') assert.deepEqual([...mobile.issues, ...desktop.issues], []);
    else {
      assert.ok(mobile.issues.some(x => x.includes('overflow')));
      assert.ok(!desktop.issues.some(x => x.includes('overflow')));
      for (const row of [mobile, desktop]) {
        assert.ok(row.issues.some(x => x.includes('disabled')));
        assert.ok(row.issues.some(x => x.includes('alt')));
      }
    }
    console.log(variant, mobile.issues, desktop.issues);
  }
  assert.equal(clicked, 0);
} finally { site.close(); }
