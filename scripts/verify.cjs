/**
 * End-to-end verification for Kanji Explorer Web (Astro 5 + Svelte 5).
 * Starts `astro dev` inside the same process tree (Windows sandbox compatible),
 * verifies key pages, API validation, rail alignment, and captures screenshots.
 */
const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const { chromium } = require(path.join(process.env.TEMP, 'kanjitest', 'node_modules', 'playwright-core'));

function assert(cond, msg) {
  if (!cond) throw new Error('ASSERTION FAILED: ' + msg);
}

async function waitForServer(url, timeoutMs = 45000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(url);
      if (r.status < 500) return;
    } catch {}
    await new Promise((res) => setTimeout(res, 500));
  }
  throw new Error('Timed out waiting for dev server at ' + url);
}

(async () => {
  const port = 4399;
  const baseUrl = `http://127.0.0.1:${port}`;
  const server = spawn(
    process.platform === 'win32' ? 'npx.cmd' : 'npx',
    ['astro', 'dev', '--port', String(port), '--host', '127.0.0.1'],
    { cwd: path.resolve(__dirname, '..'), stdio: 'pipe', shell: true },
  );

  let serverLogs = '';
  server.stdout.on('data', (d) => (serverLogs += d.toString()));
  server.stderr.on('data', (d) => (serverLogs += d.toString()));

  let browser;
  try {
    await waitForServer(baseUrl + '/');

    // 1. Check HTTP endpoints
    const seoRes = await fetch(`${baseUrl}/kanji/${encodeURIComponent('日')}`);
    assert(seoRes.status === 200, `/kanji/日 expected 200, got ${seoRes.status}`);
    const seoHtml = await seoRes.text();
    assert(seoHtml.includes('DefinedTerm') && seoHtml.includes('Mặt trời'), '/kanji/日 missing SEO JSON-LD or meaning');

    const n5Res = await fetch(`${baseUrl}/jlpt/n5`);
    assert(n5Res.status === 200, `/jlpt/n5 expected 200, got ${n5Res.status}`);
    const n5Html = await n5Res.text();
    assert(n5Html.includes('80 chữ'), '/jlpt/n5 expected 80 chữ');

    const radRes = await fetch(`${baseUrl}/bo-thu/72`);
    assert(radRes.status === 200, `/bo-thu/72 expected 200, got ${radRes.status}`);

    const adminRes = await fetch(`${baseUrl}/admin`);
    assert(adminRes.status === 200, `/admin expected 200, got ${adminRes.status}`);

    const fbBad = await fetch(`${baseUrl}/api/feedback`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ category: 'meaning', message: '' }),
    });
    assert(fbBad.status === 400, `POST /api/feedback empty expected 400, got ${fbBad.status}`);

    // 2. Browser UI verification
    browser = await chromium.launch({ channel: 'chrome' });
    const errors = [];
    const page = await browser.newPage({ viewport: { width: 1536, height: 800 } });
    page.on('pageerror', (e) => errors.push(e.message));
    page.setDefaultTimeout(10000);

    // Home grid + scale switching
    await page.goto(`${baseUrl}/`);
    await page.waitForSelector('.grid .tile');
    const tileCount = await page.locator('.grid .tile').count();
    assert(tileCount === 42, `Expected 42 tiles on page 1, got ${tileCount}`);

    // Open 日 drawer
    await page.click('.tile:has(b:text-is("日"))');
    await page.waitForSelector('.drawer .paper svg path');
    const metaText = await page.locator('.drawer .read-meta').textContent();
    assert(metaText.includes('N5') && metaText.includes('WK 2') && metaText.includes('L1'), 'Unexpected 日 meta: ' + metaText);
    const vocabText = await page.locator('.drawer .vocab-block').textContent();
    assert(!vocabText.includes('Chưa xếp JLPT'), 'Must not show Chưa xếp JLPT badge');
    await page.waitForTimeout(250);
    await page.screenshot({ path: 'verify-home.png' });

    // Open Feedback modal
    await page.click('.drawer-util-links button:has-text("Góp ý")');
    await page.waitForSelector('.modal-card');
    await page.click('.modal-actions button:has-text("Đóng")');
    await page.waitForSelector('.modal-card', { state: 'hidden' });

    // Switch to Filter -> WaniKani -> Grade
    await page.click('.hdr-btn:has-text("Bộ lọc")');
    await page.waitForSelector('.menu-popover');
    await page.click('.menu-popover .choices.scales button:has-text("WaniKani")');
    await page.waitForTimeout(100);
    assert(await page.locator('.quick-pills:has-text("Ngoài WK")').count() === 1, 'Expected WK quick pills');
    await page.click('.menu-popover .quiet-btn');
    await page.waitForSelector('.menu-popover', { state: 'hidden' });

    // Meaning search rail alignment ("nhat")
    await page.click('.modes button:has-text("Nghĩa")');
    await page.fill('.search-box input', 'nhat');
    await page.waitForSelector('#dictionary .match');
    await page.waitForTimeout(200);
    const dictAlign = await page.evaluate(() => {
      const brand = document.querySelector('.app-header .brand').getBoundingClientRect();
      const actions = document.querySelector('.app-header .header-actions').getBoundingClientRect();
      const cols = [...document.querySelectorAll('#dictionary .dict-col')];
      const first = cols[0].getBoundingClientRect();
      const last = cols.at(-1).getBoundingClientRect();
      return {
        leftDiff: Math.abs(brand.left - first.left),
        rightDiff: Math.abs(actions.right - last.right),
      };
    });
    assert(dictAlign.leftDiff <= 2 && dictAlign.rightDiff <= 2, 'Dictionary rail misaligned: ' + JSON.stringify(dictAlign));

    // SEO kanji page
    await page.goto(`${baseUrl}/kanji/${encodeURIComponent('日')}`);
    await page.waitForSelector('h1');
    await page.waitForTimeout(250);
    await page.screenshot({ path: 'verify-kanji-seo.png' });

    // Admin dashboard preview mode
    await page.goto(`${baseUrl}/admin`);
    await page.waitForSelector('h1');
    const previewBtn = page.locator('button:has-text("Xem trước")');
    if (await previewBtn.count()) {
      await previewBtn.click();
      await page.waitForSelector('.kpi-card');
    }
    await page.waitForTimeout(250);
    await page.screenshot({ path: 'verify-admin.png' });

    assert(errors.length === 0, 'Page errors: ' + errors.join('; '));
    console.log('ALL WEB VERIFICATION ASSERTIONS PASSED', { tileCount, dictAlign, metaText });
  } catch (err) {
    console.error('SERVER LOGS:\n' + serverLogs.slice(-2000));
    throw err;
  } finally {
    if (browser) await browser.close();
    if (process.platform === 'win32') {
      spawn('taskkill', ['/pid', String(server.pid), '/T', '/F'], { stdio: 'ignore' });
    } else {
      server.kill('SIGTERM');
    }
  }
})();
