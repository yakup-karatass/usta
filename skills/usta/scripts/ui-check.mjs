#!/usr/bin/env node
// Optional. Run in a project that already has Playwright. No installation or clicks.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

export function localPage(value) {
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) ||
      !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) || url.username || url.password) {
    throw new Error('use a loopback development server with no credentials');
  }
  return url;
}

async function capture(browser, url, selector, dir, width, height) {
  const page = await browser.newPage({ viewport: { width, height }, serviceWorkers: 'block' });
  const issues = [];
  const blocked = new Set();
  page.on('pageerror', () => issues.push('uncaught page error'));
  try {
    await page.route('**/*', route => {
      const target = new URL(route.request().url());
      if (target.origin === url.origin) return route.continue();
      blocked.add(target.origin);
      return route.abort();
    });
    const response = await page.goto(url.href, { waitUntil: 'load', timeout: 15000 });
    if (!response?.ok()) issues.push(`HTTP ${response?.status() ?? 'unknown'}`);
    if (selector) {
      const main = page.locator(selector);
      try {
        await main.waitFor({ state: 'visible', timeout: 3000 });
        await main.click({ trial: true, timeout: 2000 });
      } catch { issues.push('primary control missing, ambiguous, disabled or obscured'); }
      await page.evaluate(() => window.scrollTo(0, 0));
    }
    const metrics = await page.evaluate(() => ({
      overflow: Math.max(0, document.documentElement.scrollWidth - innerWidth),
      missingAlt: document.querySelectorAll('img:not([alt])').length,
      empty: !document.body.innerText.trim() && !document.querySelector('svg, canvas, video, img'),
    }));
    if (metrics.overflow > 1) issues.push(`horizontal overflow ${metrics.overflow}px`);
    if (metrics.missingAlt) issues.push(`${metrics.missingAlt} images missing alt attribute`);
    if (metrics.empty) issues.push('empty page');
    const file = path.join(dir, width + '.png');
    await page.screenshot({ path: file, animations: 'disabled', timeout: 10000 });
    return { width, height, file, issues, blockedOrigins: blocked.size };
  } finally { await page.close(); }
}

export async function inspectUI(chromium, url, selector, useChrome = false) {
  const browser = await chromium.launch(useChrome ? { channel: 'chrome' } : {});
  try {
    const root = path.resolve('.usta', 'ui');
    fs.mkdirSync(root, { recursive: true });
    const dir = fs.mkdtempSync(path.join(root, 'check-'));
    return [await capture(browser, url, selector, dir, 390, 844), await capture(browser, url, selector, dir, 1440, 900)];
  } finally { await browser.close(); }
}

async function main(args) {
  if (args.includes('--help')) return console.log('ui-check.mjs <loopback-url> [primary-selector] [--chrome]');
  const values = args.filter(a => a !== '--chrome');
  if (!values[0] || values.length > 2) throw new Error('expected a local URL and optional primary selector');
  const url = localPage(values[0]);
  const requireProject = createRequire(path.resolve('package.json'));
  let playwright;
  for (const pkg of ['playwright', '@playwright/test']) {
    try { playwright = requireProject(pkg); break; } catch (e) { if (e.code !== 'MODULE_NOT_FOUND') throw e; }
  }
  if (!playwright) throw new Error('No local Playwright. Use your existing browser tools for manual checks.');
  const rows = await inspectUI(playwright.chromium, url, values[1], args.includes('--chrome'));
  console.log(JSON.stringify(rows, null, 2));
  if (rows.some(r => r.issues.length || r.blockedOrigins)) process.exitCode = 2;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(e => { console.error(e.message); process.exitCode = 1; });
}
