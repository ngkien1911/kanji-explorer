/**
 * End-to-end verification for Active Learning (/hoc) + learning hooks on the home grid.
 * Covers HTTP endpoints, zero-layout-shift / anchor stability at desktop and mobile,
 * layout-shift PerformanceObserver entries (including hadRecentInput=true), FSRS
 * persistence, lapse handling, corrupt storage, WritingPad stroke matching, network
 * families, adaptive reader, accessibility keyboard behavior and reduced motion.
 *
 * Run: node scripts/verify-learning.cjs
 */
const { spawn, spawnSync } = require('node:child_process');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require(path.join(process.env.TEMP, 'kanjitest', 'node_modules', 'playwright-core'));

const PORT = 4398;
const BASE = `http://127.0.0.1:${PORT}`;
const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;
const NOW = Date.now();

const DESKTOP = { viewport: { width: 1440, height: 900 } };
const MOBILE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
const VIEWPORTS = [
  ['desktop', DESKTOP],
  ['mobile', MOBILE],
];
const STARTER_CHARS = '日一国人年大十二本中';
const STARTER_LIST = [...STARTER_CHARS];

const failures = [];
const pageErrors = [];
let passCount = 0;
let browser = null;

async function step(name, fn) {
  const started = Date.now();
  try {
    const result = await fn();
    passCount += 1;
    console.log(`PASS  ${name} (${Date.now() - started}ms)`);
    return result;
  } catch (err) {
    const error = err instanceof Error ? err : new Error(String(err));
    failures.push({ name, error });
    console.log(`FAIL  ${name} (${Date.now() - started}ms)`);
    console.log(error.stack || error.message);
    return undefined;
  }
}

function normText(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function learningCard(char, { status = 'learning', state = 'new', due = NOW + 2 * DAY_MS, lastReview = null, stability = 0, difficulty = 0, reps = 0, lapses = 0, updatedAt = NOW } = {}) {
  return { due, lastReview, stability, difficulty, reps, lapses, state, status, updatedAt };
}

function seedWithCards(cards, extra = {}) {
  return {
    storage: {
      ke_learn_v1: JSON.stringify({ version: 1, cards }),
      ...extra,
    },
  };
}

function homeSeed() {
  return seedWithCards({
    一: learningCard('一', { due: NOW - 60_000 }),
  });
}

function readerSeed() {
  const cards = {};
  for (const ch of STARTER_LIST) {
    cards[ch] = learningCard(ch, { due: NOW + 2 * DAY_MS });
  }
  return seedWithCards(cards, { ke_learn_due: '0' });
}

/**
 * Installed on every document before page scripts:
 * - Records every layout-shift entry with value > 0 (regardless of hadRecentInput)
 *   with full precision value/start/sources and raw previous/current rects.
 * - Provides scroll-invariant document rect, raw viewport rect, and drawer-content
 *   relative rect helpers so anchor drift checks are comparable across phases.
 */
function lsInitFn() {
  try {
    const entries = [];
    window.__ls = entries;
    window.__lsReset = () => { entries.length = 0; };
    window.__lsError = '';
    window.__lsObserverCreated = false;

    const snapRect = (rect) => ({
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
      top: rect.top,
      right: rect.right,
      bottom: rect.bottom,
      left: rect.left,
    });
    const describeNode = (node) => {
      if (!node) return null;
      if (node.nodeType !== 1) return { tag: node.nodeName };
      const cls = typeof node.getAttribute === 'function' ? node.getAttribute('class') : null;
      return { tag: node.tagName.toLowerCase(), class: cls || null, id: node.id || null };
    };

    if (typeof PerformanceObserver !== 'undefined') {
      try {
        const observer = new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            if (!entry || entry.entryType !== 'layout-shift') continue;
            if (!(entry.value > 0)) continue;
            entries.push({
              v: entry.value,
              input: Boolean(entry.hadRecentInput),
              start: entry.startTime,
              src: (entry.sources || []).map((s) => ({
                node: describeNode(s.node),
                prev: snapRect(s.previousRect),
                curr: snapRect(s.currentRect),
              })),
            });
          }
        });
        observer.observe({ type: 'layout-shift', buffered: true });
        window.__lsObserverCreated = true;
      } catch (err) {
        window.__lsError = String((err && err.message) || err);
      }
    } else {
      window.__lsError = 'PerformanceObserver unavailable';
    }

    window.__docRect = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      const sx = window.scrollX;
      const sy = window.scrollY;
      return {
        x: r.x + sx,
        y: r.y + sy,
        left: r.left + sx,
        top: r.top + sy,
        right: r.right + sx,
        bottom: r.bottom + sy,
        width: r.width,
        height: r.height,
      };
    };
    window.__vpRect = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return {
        x: r.x,
        y: r.y,
        left: r.left,
        top: r.top,
        right: r.right,
        bottom: r.bottom,
        width: r.width,
        height: r.height,
      };
    };
    window.__drawerRect = (el) => {
      const drawer = document.querySelector('.drawer');
      if (!el || !drawer) return null;
      const r = el.getBoundingClientRect();
      const d = drawer.getBoundingClientRect();
      const sl = drawer.scrollLeft || 0;
      const st = drawer.scrollTop || 0;
      return {
        x: r.x - d.left + sl,
        y: r.y - d.top + st,
        left: r.left - d.left + sl,
        top: r.top - d.top + st,
        right: r.right - d.left + sl,
        bottom: r.bottom - d.top + st,
        width: r.width,
        height: r.height,
      };
    };
  } catch (err) {
    window.__lsError = String((err && err.message) || err);
  }
}

/**
 * Seeds localStorage once per fresh browser context (sessionStorage marker), before
 * any page script runs. Reloads keep whatever state the app has persisted since.
 */
function seedInitFn(seed) {
  try {
    const marker = '__ke_verify_seeded__';
    if (sessionStorage.getItem(marker)) return;
    if (seed && seed.storage) {
      for (const [key, value] of Object.entries(seed.storage)) {
        localStorage.setItem(key, String(value));
      }
    }
    sessionStorage.setItem(marker, '1');
  } catch {
    // Ignore storage access errors on non-page documents.
  }
}

function trackDetails(page) {
  const seen = [];
  const waiters = [];
  page.on('response', (res) => {
    try {
      const url = res.url();
      if (res.status() !== 200 || !url.includes('/data/detail/') || !url.endsWith('.json')) return;
      const match = /\/data\/detail\/([0-9a-f]+)\.json/.exec(url);
      if (!match) return;
      const hex = match[1];
      seen.push(hex);
      for (const waiter of [...waiters]) {
        if (waiter.hex !== hex) continue;
        clearTimeout(waiter.timer);
        waiters.splice(waiters.indexOf(waiter), 1);
        waiter.resolve();
      }
    } catch {
      // Ignore tracker parsing failures.
    }
  });
  return {
    seen,
    clear() {
      seen.length = 0;
    },
    waitFor(char, timeout = 20000) {
      const hex = char.codePointAt(0).toString(16);
      if (seen.includes(hex)) return Promise.resolve();
      return new Promise((resolve, reject) => {
        const waiter = {
          hex,
          resolve,
          timer: setTimeout(() => {
            const idx = waiters.indexOf(waiter);
            if (idx >= 0) waiters.splice(idx, 1);
            reject(new Error(`Timed out waiting for /data/detail/${hex}.json (${char}); seen=[${seen.join(',')}]`));
          }, timeout),
        };
        waiters.push(waiter);
        if (seen.includes(hex)) {
          clearTimeout(waiter.timer);
          waiters.splice(waiters.indexOf(waiter), 1);
          resolve();
        }
      });
    },
  };
}

async function withPage(label, opts, fn) {
  const context = await browser.newContext({
    viewport: opts.viewport,
    isMobile: Boolean(opts.isMobile),
    hasTouch: Boolean(opts.hasTouch),
    deviceScaleFactor: 1,
  });
  try {
    await context.route(/^https?:\/\/fonts\./, (route) => route.abort());
    await context.addInitScript(lsInitFn);
    if (opts.seed) await context.addInitScript(seedInitFn, opts.seed);
    const page = await context.newPage();
    page.setDefaultTimeout(opts.timeout || 30000);
    page.on('pageerror', (err) => pageErrors.push({ label, message: err.message }));
    page.detailTracker = trackDetails(page);
    return await fn(page, context);
  } finally {
    await context.close().catch(() => {});
  }
}

async function settle(page, ms = 350) {
  await page.evaluate((wait) => new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, wait)));
  }), ms);
}

async function resetLS(page) {
  await page.evaluate(() => {
    if (typeof window.__lsReset === 'function') window.__lsReset();
  });
}

async function readShift(page) {
  return page.evaluate(() => ({
    observer: Boolean(window.__lsObserverCreated),
    error: window.__lsError || '',
    entries: Array.isArray(window.__ls) ? window.__ls.slice() : [],
  }));
}

function shiftIssues(prefix, state) {
  const issues = [];
  if (!state.observer) issues.push(`${prefix}: layout-shift PerformanceObserver was not created (error=${JSON.stringify(state.error)})`);
  if (state.error) issues.push(`${prefix}: layout-shift observer error: ${state.error}`);
  if (state.entries.length) {
    issues.push(`${prefix}: ${state.entries.length} layout shift entr${state.entries.length === 1 ? 'y' : 'ies'} (all v>0 including hadRecentInput): ${JSON.stringify(state.entries)}`);
  }
  return issues;
}

async function overflowInfo(page) {
  return page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
    overflowing: document.documentElement.scrollWidth > window.innerWidth,
  }));
}

function overflowIssues(prefix, info) {
  if (info.scrollWidth > info.innerWidth) {
    return [`${prefix}: horizontal overflow scrollWidth=${info.scrollWidth} > innerWidth=${info.innerWidth}`];
  }
  return [];
}

const RECT_KEYS = ['x', 'y', 'left', 'top', 'right', 'bottom', 'width', 'height'];

function rectDriftProblems(prefix, baseline, current, maxDrift = 1) {
  const problems = [];
  if (!baseline || !current) {
    problems.push(`${prefix}: missing rect (baseline=${JSON.stringify(baseline)}, current=${JSON.stringify(current)})`);
    return problems;
  }
  for (const key of RECT_KEYS) {
    const a = baseline[key];
    const b = current[key];
    const delta = Math.abs(a - b);
    if (!(delta <= maxDrift)) {
      problems.push(`${prefix}: ${key} drift ${delta}px > ${maxDrift}px (baseline=${a}, current=${b}) rects=${JSON.stringify({ baseline, current })}`);
    }
  }
  return problems;
}

function compareHeightArrays(prefix, baseline, current, maxDrift = 1) {
  const problems = [];
  if (!Array.isArray(baseline) || !Array.isArray(current)) {
    problems.push(`${prefix}: heights not arrays baseline=${JSON.stringify(baseline)} current=${JSON.stringify(current)}`);
    return problems;
  }
  if (baseline.length !== current.length) {
    problems.push(`${prefix}: tile count changed ${baseline.length} -> ${current.length} baseline=${JSON.stringify(baseline)} current=${JSON.stringify(current)}`);
    return problems;
  }
  for (let i = 0; i < baseline.length; i++) {
    const delta = Math.abs(baseline[i] - current[i]);
    if (!(delta <= maxDrift)) {
      problems.push(`${prefix}: tile[${i}] height drift ${delta}px > ${maxDrift}px (${baseline[i]} -> ${current[i]}) baseline=${JSON.stringify(baseline)} current=${JSON.stringify(current)}`);
    }
  }
  return problems;
}

async function waitLoaderGone(page) {
  await page.waitForFunction(() => !document.documentElement.dataset.pageLoader, null, { timeout: 25000 });
}

async function waitFiniteAnimations(page, maxMs = 8000) {
  await page.evaluate(async (limit) => {
    const deadline = performance.now() + limit;
    while (performance.now() < deadline) {
      const animations = typeof document.getAnimations === 'function' ? document.getAnimations() : [];
      const running = animations.filter((animation) => {
        if (animation.playState !== 'running') return false;
        try {
          const timing = animation.effect && animation.effect.getComputedTiming
            ? animation.effect.getComputedTiming()
            : null;
          return !timing || timing.iterations !== Infinity;
        } catch {
          return true;
        }
      });
      if (running.length === 0) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }, maxMs).catch(() => {});
}

async function waitHomeReady(page) {
  await waitLoaderGone(page);
  await page.waitForSelector('.grid .tile');
  await page.waitForFunction(() => document.querySelectorAll('.grid .tile').length === 42, null, { timeout: 15000 });
  await waitFiniteAnimations(page);
  await settle(page, 500);
}

async function waitLearnReady(page, tab, { needData = true } = {}) {
  await waitLoaderGone(page);
  await page.waitForSelector('.learn-tabs');
  await page.waitForFunction(() => !document.querySelector('.learn-skeleton'), null, { timeout: 25000 });
  await page.waitForFunction((id) => {
    const btn = document.getElementById(`learn-tab-${id}`);
    return Boolean(btn && btn.getAttribute('aria-selected') === 'true' && document.getElementById(`learn-panel-${id}`));
  }, tab, { timeout: 15000 });
  if (tab === 'on-tap') {
    await page.waitForSelector('.cold-start, .quiz-card, .done-card');
  } else if (tab === 'mang-luoi') {
    await page.waitForSelector('.net-layout');
    await page.waitForFunction(() => document.querySelectorAll('.net-fam-row').length > 0 && !document.querySelector('.net-fam-skeleton'), null, { timeout: 25000 });
    if (needData) {
      await page.waitForFunction(() => {
        if (document.querySelectorAll('.net-vs-chip').length < 1) return false;
        const left = document.querySelector('.diff-left .paper svg path');
        const right = document.querySelector('.diff-right .paper svg path');
        return Boolean(left && right);
      }, null, { timeout: 25000 });
    }
  } else if (tab === 'doc') {
    await page.waitForSelector('.reader-shell');
    await page.waitForFunction(() => document.querySelectorAll('.k-tok').length > 0, null, { timeout: 20000 });
    if (needData) {
      await page.waitForFunction(() => {
        if (document.querySelector('.skeleton-list')) return false;
        return Boolean(document.querySelector('.unlock-cold, .unlock-row'));
      }, null, { timeout: 25000 });
    }
  }
  await settle(page, 350);
}

async function waitDrawerReady(page) {
  await page.waitForSelector('.drawer');
  await page.waitForFunction(() => {
    const drawer = document.querySelector('.drawer');
    if (!drawer) return false;
    if (drawer.classList.contains('opening') || drawer.classList.contains('closing')) return false;
    if (drawer.getAttribute('aria-busy') === 'true') return false;
    return document.querySelectorAll('.drawer .paper svg path').length > 0;
  }, null, { timeout: 25000 });
  await waitFiniteAnimations(page);
  await settle(page, 350);
}

async function waitTarget(page, char) {
  await page.waitForFunction((expected) => {
    const el = document.querySelector('.word-display .target-glyph');
    return Boolean(el && (el.textContent || '').trim() === expected);
  }, char, { timeout: 20000 });
}

async function waitCounter(page, text) {
  await page.waitForFunction((expected) => {
    const el = document.querySelector('[data-testid="quiz-counter"]');
    return Boolean(el && (el.textContent || '').replace(/\s+/g, ' ').trim() === expected);
  }, text, { timeout: 20000 });
}

async function waitNormalizedText(page, selector, expected, timeout = 20000) {
  await page.waitForFunction(({ selector: sel, expected: want }) => {
    const el = document.querySelector(sel);
    return Boolean(el && (el.textContent || '').replace(/\s+/g, ' ').trim() === want);
  }, { selector, expected }, { timeout });
}

async function revealWithSpace(page) {
  await page.evaluate(() => {
    const active = document.activeElement;
    if (active && typeof active.blur === 'function') active.blur();
  });
  await page.keyboard.press('Space');
  await page.waitForSelector('[data-testid="quiz-reveal-zone"][data-revealed="true"]', { timeout: 15000 });
}

async function drawGhostStroke(page, index, reverse = false) {
  const result = await page.evaluate(({ pathIndex, reversed }) => {
    const svg = document.querySelector('[data-testid="writing-svg"]');
    const ghostPaths = document.querySelectorAll('.ghost-layer path');
    const ghost = ghostPaths[pathIndex];
    if (!svg || !ghost) {
      return { ok: false, error: `missing svg=${Boolean(svg)} ghostPaths=${ghostPaths.length} index=${pathIndex}` };
    }
    const total = ghost.getTotalLength();
    const ctm = svg.getScreenCTM();
    if (!ctm) return { ok: false, error: 'missing screen CTM' };
    const count = 48;
    const points = [];
    for (let i = 0; i < count; i++) {
      const t = i / (count - 1);
      const length = total * (reversed ? 1 - t : t);
      const pt = ghost.getPointAtLength(length);
      const screen = new DOMPoint(pt.x, pt.y).matrixTransform(ctm);
      points.push({ x: screen.x, y: screen.y });
    }
    const fire = (type, point, buttons) => {
      const ev = new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        composed: true,
        pointerId: 717,
        pointerType: 'mouse',
        isPrimary: true,
        button: 0,
        buttons,
        clientX: point.x,
        clientY: point.y,
      });
      svg.dispatchEvent(ev);
    };
    fire('pointerdown', points[0], 1);
    for (let i = 1; i < points.length; i++) fire('pointermove', points[i], 1);
    fire('pointerup', points[points.length - 1], 0);
    return { ok: true, total, sampleCount: points.length, first: points[0], last: points[points.length - 1] };
  }, { pathIndex: index, reversed: reverse });
  if (!result.ok) throw new Error('drawGhostStroke failed: ' + JSON.stringify(result));
  await settle(page, 150);
  return result;
}

async function writingState(page) {
  return page.evaluate(() => {
    const status = document.querySelector('[data-testid="writing-status"]');
    return {
      text: (status?.textContent || '').trim(),
      tone: status?.getAttribute('data-tone') || '',
      done: document.querySelectorAll('.done-layer path').length,
      ghost: document.querySelectorAll('.ghost-layer path').length,
    };
  });
}

async function waitForServer(url, timeoutMs = 90000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.status < 500) return;
    } catch {
      // retry
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error('Timed out waiting for dev server at ' + url);
}

function check(problems, condition, message) {
  if (!condition) problems.push(message);
}

async function settingToggle(page, label) {
  const rows = page.locator('.menu-popover .setting-row');
  const count = await rows.count();
  for (let i = 0; i < count; i++) {
    const text = normText(await rows.nth(i).locator('span').first().innerText());
    if (text === label) return rows.nth(i).locator('.toggle input');
  }
  throw new Error(`Setting row not found for label: ${label}`);
}

async function waitDrawerPanel(page, id) {
  await page.waitForFunction((panelId) => {
    const selected = document.querySelector('.drawer-tabs .drawer-tab[aria-selected="true"]');
    if (!selected || selected.id !== `drawer-tab-${panelId}`) return false;
    const panel = document.getElementById(`drawer-panel-${panelId}`);
    if (!panel) return false;
    if (panel.querySelector('.drawer-placeholder, .drawer-similar-list[aria-hidden="true"]')) return false;
    if (panelId === 'similar') return Boolean(panel.querySelector('.drawer-similar-list, .drawer-empty-note'));
    if (panelId === 'phonetic') return Boolean(panel.querySelector('.drawer-phonetic-stack, .drawer-empty-note'));
    return Boolean(panel.querySelector('.results-grid, .drawer-empty-note'));
  }, id, { timeout: 25000 });
}

async function openHomeDrawer(page) {
  await page.click('.grid .tile:has(b:text-is("日"))');
  await waitDrawerReady(page);
}

async function testHttpAndHome() {
  await step('HTTP: /, /hoc and /kanji/日 return 200', async () => {
    const paths = ['/', '/hoc', `/kanji/${encodeURIComponent('日')}`];
    const results = [];
    for (const p of paths) {
      const res = await fetch(BASE + p);
      results.push({ path: p, status: res.status });
      assert.equal(res.status, 200, `${p} expected 200, got ${res.status}`);
    }
    console.log('      ' + JSON.stringify(results));
  });

  await step('Home fresh desktop: 42 tiles, no /data/learn requests, drawer 日 metadata', async () => {
    await withPage('home-fresh', DESKTOP, async (page) => {
      const requests = [];
      page.on('request', (req) => requests.push(req.url()));
      await page.goto(BASE + '/');
      await waitHomeReady(page);
      const tileCount = await page.locator('.grid .tile').count();
      assert.equal(tileCount, 42, `fresh home expected 42 .grid .tile, got ${tileCount}`);
      const learnRequests = requests.filter((url) => url.includes('/data/learn/'));
      assert.equal(learnRequests.length, 0, `fresh home must not request /data/learn/ initially; requests=${JSON.stringify(learnRequests)}`);
      await openHomeDrawer(page);
      const drawer = await page.evaluate(() => ({
        paths: document.querySelectorAll('.drawer .paper svg path').length,
        meta: (document.querySelector('.drawer .read-meta')?.textContent || '').replace(/\s+/g, ' ').trim(),
      }));
      assert.ok(drawer.paths > 0, `drawer 日 expected SVG paths, got ${drawer.paths}`);
      assert.ok(drawer.meta.includes('N5'), `drawer meta missing N5: ${JSON.stringify(drawer.meta)}`);
      assert.ok(drawer.meta.includes('WaniKani 2'), `drawer meta missing WaniKani 2: ${JSON.stringify(drawer.meta)}`);
      assert.ok(drawer.meta.includes('Lớp 1'), `drawer meta missing Lớp 1: ${JSON.stringify(drawer.meta)}`);
      console.log(`      drawer 日 paths=${drawer.paths} meta=${JSON.stringify(drawer.meta)}`);
    });
  });

  await step('Home meaning search nhat: dictionary rail aligned with header brand/actions <=2px', async () => {
    await withPage('meaning-align', DESKTOP, async (page) => {
      await page.goto(BASE + '/');
      await waitHomeReady(page);
      await page.click('.modes button:has-text("Nghĩa")');
      await page.fill('.search-box input', 'nhat');
      await page.waitForSelector('#dictionary .match');
      await settle(page, 250);
      const align = await page.evaluate(() => {
        const brand = document.querySelector('.app-header .brand').getBoundingClientRect();
        const actions = document.querySelector('.app-header .header-actions').getBoundingClientRect();
        const cols = [...document.querySelectorAll('#dictionary .dict-col')];
        const first = cols[0].getBoundingClientRect();
        const last = cols[cols.length - 1].getBoundingClientRect();
        return {
          colCount: cols.length,
          brandLeft: brand.left,
          firstLeft: first.left,
          leftDiff: Math.abs(brand.left - first.left),
          actionsRight: actions.right,
          lastRight: last.right,
          rightDiff: Math.abs(actions.right - last.right),
        };
      });
      assert.ok(align.colCount >= 2, `expected >=2 dict columns, got ${align.colCount}`);
      assert.ok(align.leftDiff <= 2 && align.rightDiff <= 2, `dictionary rail misaligned: ${JSON.stringify(align)}`);
      console.log('      alignment=' + JSON.stringify(align));
    });
  });
}

async function testHomeSettingsShift() {
  for (const [vpName, vp] of VIEWPORTS) {
    await step(`Zero shift [${vpName}] home settings: Âm Hán Việt off/on + Chấm trạng thái học off/on`, async () => {
      await withPage(`home-settings-${vpName}`, { ...vp, seed: homeSeed() }, async (page) => {
        await page.goto(BASE + '/');
        await waitHomeReady(page);
        const initialDots = await page.locator('.grid .study-dot').count();
        assert.ok(initialDots >= 1, `homeSeed expected initial .grid .study-dot >= 1, got ${initialDots}`);

        await page.click('button[aria-label="Cài đặt"]');
        await page.waitForSelector('.menu-popover.settings');
        await settle(page, 500);

        const snapshot = () => page.evaluate(() => ({
          heights: [...document.querySelectorAll('.grid .tile')].map((el) => el.getBoundingClientRect().height),
          win: window.__docRect(document.querySelector('.window')),
          bodyNohan: document.body.classList.contains('nohan'),
          spanVisibility: [...document.querySelectorAll('.tile span')].map((el) => getComputedStyle(el).visibility),
          spanCount: document.querySelectorAll('.tile span').length,
          dots: document.querySelectorAll('.grid .study-dot').length,
        }));

        const baseline = await snapshot();
        const problems = [];
        const hanToggle = await settingToggle(page, 'Âm Hán Việt');
        const dotsToggle = await settingToggle(page, 'Chấm trạng thái học');

        // --- Âm Hán Việt off ---
        check(problems, (await hanToggle.isChecked()) === true, `[${vpName}] Âm Hán Việt expected initially checked`);
        await resetLS(page);
        await hanToggle.click();
        await settle(page);
        const shiftHanOff = await readShift(page);
        const ovHanOff = await overflowInfo(page);
        const off = await snapshot();
        const checkedHanOff = await hanToggle.isChecked();
        problems.push(...shiftIssues(`[${vpName}] Âm Hán Việt off`, shiftHanOff));
        problems.push(...overflowIssues(`[${vpName}] Âm Hán Việt off`, ovHanOff));
        check(problems, checkedHanOff === false, `[${vpName}] Âm Hán Việt off expected input unchecked, got ${checkedHanOff}`);
        check(problems, off.bodyNohan === true, `[${vpName}] body.nohan expected after turning Âm Hán Việt off`);
        check(problems, off.spanCount > 0, `[${vpName}] expected .tile span elements`);
        const offHidden = off.spanVisibility.filter((v) => v === 'hidden').length;
        check(problems, offHidden === off.spanVisibility.length, `[${vpName}] body.nohan must hide all .tile span via computed visibility hidden; hidden=${offHidden}/${off.spanVisibility.length} styles=${JSON.stringify(off.spanVisibility)}`);
        problems.push(...compareHeightArrays(`[${vpName}] Âm Hán Việt off .tile heights`, baseline.heights, off.heights));
        problems.push(...rectDriftProblems(`[${vpName}] Âm Hán Việt off .window doc rect`, baseline.win, off.win));

        // --- Âm Hán Việt on ---
        await resetLS(page);
        await hanToggle.click();
        await settle(page);
        const shiftHanOn = await readShift(page);
        const ovHanOn = await overflowInfo(page);
        const on = await snapshot();
        const checkedHanOn = await hanToggle.isChecked();
        problems.push(...shiftIssues(`[${vpName}] Âm Hán Việt on`, shiftHanOn));
        problems.push(...overflowIssues(`[${vpName}] Âm Hán Việt on`, ovHanOn));
        check(problems, checkedHanOn === true, `[${vpName}] Âm Hán Việt on expected input checked, got ${checkedHanOn}`);
        check(problems, on.bodyNohan === false, `[${vpName}] body.nohan should be removed after turning Âm Hán Việt on`);
        const onVisible = on.spanVisibility.filter((v) => v !== 'hidden').length;
        check(problems, onVisible === on.spanVisibility.length, `[${vpName}] .tile span should be visible after turning Âm Hán Việt on; visible=${onVisible}/${on.spanVisibility.length}`);
        problems.push(...compareHeightArrays(`[${vpName}] Âm Hán Việt on .tile heights`, baseline.heights, on.heights));
        problems.push(...rectDriftProblems(`[${vpName}] Âm Hán Việt on .window doc rect`, baseline.win, on.win));

        // --- Chấm trạng thái học off ---
        check(problems, (await dotsToggle.isChecked()) === true, `[${vpName}] Chấm trạng thái học expected initially checked`);
        await resetLS(page);
        await dotsToggle.click();
        await settle(page);
        const shiftDotsOff = await readShift(page);
        const ovDotsOff = await overflowInfo(page);
        const dotsOff = await snapshot();
        const checkedDotsOff = await dotsToggle.isChecked();
        problems.push(...shiftIssues(`[${vpName}] Chấm trạng thái học off`, shiftDotsOff));
        problems.push(...overflowIssues(`[${vpName}] Chấm trạng thái học off`, ovDotsOff));
        check(problems, checkedDotsOff === false, `[${vpName}] Chấm trạng thái học off expected input unchecked, got ${checkedDotsOff}`);
        check(problems, dotsOff.dots === 0, `[${vpName}] Chấm trạng thái học off expected 0 .grid .study-dot, got ${dotsOff.dots}`);
        problems.push(...compareHeightArrays(`[${vpName}] Chấm trạng thái học off .tile heights`, baseline.heights, dotsOff.heights));
        problems.push(...rectDriftProblems(`[${vpName}] Chấm trạng thái học off .window doc rect`, baseline.win, dotsOff.win));

        // --- Chấm trạng thái học on ---
        await resetLS(page);
        await dotsToggle.click();
        await settle(page);
        const shiftDotsOn = await readShift(page);
        const ovDotsOn = await overflowInfo(page);
        const dotsOn = await snapshot();
        const checkedDotsOn = await dotsToggle.isChecked();
        problems.push(...shiftIssues(`[${vpName}] Chấm trạng thái học on`, shiftDotsOn));
        problems.push(...overflowIssues(`[${vpName}] Chấm trạng thái học on`, ovDotsOn));
        check(problems, checkedDotsOn === true, `[${vpName}] Chấm trạng thái học on expected input checked, got ${checkedDotsOn}`);
        check(problems, dotsOn.dots >= 1, `[${vpName}] Chấm trạng thái học on expected >=1 .grid .study-dot, got ${dotsOn.dots}`);
        problems.push(...compareHeightArrays(`[${vpName}] Chấm trạng thái học on .tile heights`, baseline.heights, dotsOn.heights));
        problems.push(...rectDriftProblems(`[${vpName}] Chấm trạng thái học on .window doc rect`, baseline.win, dotsOn.win));

        console.log(`      [${vpName}] home settings initialDots=${initialDots} dotsOff=${dotsOff.dots} dotsOn=${dotsOn.dots} hanOffHidden=${offHidden}/${off.spanVisibility.length} tileHeights=${JSON.stringify(baseline.heights.slice(0, 4))}...`);
        if (problems.length) throw new Error(`[${vpName}] home settings issues (${problems.length}):\n` + problems.join('\n'));
      });
    });
  }
}

async function testHomeDrawerShift() {
  for (const [vpName, vp] of VIEWPORTS) {
    await step(`Zero shift [${vpName}] home drawer 日: study cycle labels/status/width/drift`, async () => {
      await withPage(`drawer-cycle-${vpName}`, vp, async (page) => {
        await page.goto(BASE + '/');
        await waitHomeReady(page);
        await openHomeDrawer(page);
        await settle(page, 250);

        const readState = () => page.evaluate(() => {
          const btn = document.querySelector('.drawer-util-links .study-cycle-btn');
          if (!btn) return null;
          const labels = [...btn.querySelectorAll('.widest-label')].map((el) => {
            const cs = getComputedStyle(el);
            const rect = el.getBoundingClientRect();
            return {
              text: (el.textContent || '').trim(),
              visibility: cs.visibility,
              display: cs.display,
              width: rect.width,
              height: rect.height,
              hiddenAttr: el.hasAttribute('data-hidden'),
              ariaHidden: el.getAttribute('aria-hidden'),
            };
          });
          const visible = labels.filter((l) => l.visibility !== 'hidden' && l.display !== 'none' && l.width > 0 && l.height > 0);
          return {
            status: btn.getAttribute('data-status'),
            ariaPressed: btn.getAttribute('aria-pressed'),
            btnWidth: btn.getBoundingClientRect().width,
            utilRect: window.__drawerRect(document.querySelector('.drawer-util-links')),
            labels,
            visible,
          };
        });

        const baseline = await readState();
        const problems = [];
        const clicks = [];
        for (let i = 0; i < 3; i++) {
          await resetLS(page);
          await page.click('.drawer-util-links .study-cycle-btn');
          await settle(page);
          const shift = await readShift(page);
          const ov = await overflowInfo(page);
          const state = await readState();
          clicks.push({ state, shift, ov });
          problems.push(...shiftIssues(`[${vpName}] drawer study cycle click ${i + 1}`, shift));
          problems.push(...overflowIssues(`[${vpName}] drawer study cycle click ${i + 1}`, ov));
        }

        const expected = [
          { status: 'learning', label: 'Đang học' },
          { status: 'known', label: 'Đã thuộc' },
          { status: 'unseen', label: '+ Học' },
        ];
        check(problems, baseline && baseline.status === 'unseen', `[${vpName}] fresh drawer expected data-status="unseen", got ${JSON.stringify(baseline)}`);
        check(problems, baseline && baseline.visible.length === 1 && normText(baseline.visible[0].text) === '+ Học', `[${vpName}] fresh drawer expected exactly one visible label "+ Học", got ${JSON.stringify(baseline && baseline.visible)}`);
        check(problems, baseline && baseline.labels.length === 3, `[${vpName}] expected 3 .widest-label elements, got ${baseline && baseline.labels.length}`);
        check(problems, baseline && baseline.utilRect, `[${vpName}] baseline .drawer-util-links rect missing`);
        const observed = [];
        clicks.forEach((entry, i) => {
          const { state } = entry;
          observed.push({ status: state && state.status, visible: state && state.visible.map((l) => l.text), btnWidth: state && state.btnWidth });
          check(problems, state && state.status === expected[i].status, `[${vpName}] click ${i + 1} expected data-status="${expected[i].status}", got ${state && state.status}`);
          check(problems, state && state.visible.length === 1, `[${vpName}] click ${i + 1} expected exactly 1 visible .widest-label (computed visibility + positive rect), got ${JSON.stringify(state && state.visible)}`);
          if (state && state.visible.length === 1) {
            check(problems, normText(state.visible[0].text) === expected[i].label, `[${vpName}] click ${i + 1} expected visible label "${expected[i].label}", got ${JSON.stringify(state.visible[0].text)}`);
          }
          if (baseline && state) {
            const widthDelta = Math.abs(state.btnWidth - baseline.btnWidth);
            check(problems, widthDelta <= 1, `[${vpName}] click ${i + 1} .study-cycle-btn width drift ${widthDelta}px > 1px (${baseline.btnWidth} -> ${state.btnWidth})`);
            problems.push(...rectDriftProblems(`[${vpName}] click ${i + 1} .drawer-util-links drawer-content rect`, baseline.utilRect, state.utilRect));
          }
        });
        console.log(`      [${vpName}] study cycle observed=${JSON.stringify(observed)} baselineBtnWidth=${baseline && baseline.btnWidth}`);
        if (problems.length) throw new Error(`[${vpName}] drawer study cycle issues (${problems.length}):\n` + problems.join('\n'));
      });
    });

    await step(`Zero shift [${vpName}] home drawer 日 tabs: Thành phần → Dễ nhầm → Họ âm On → Thành phần`, async () => {
      await withPage(`drawer-tabs-${vpName}`, vp, async (page) => {
        await page.goto(BASE + '/');
        await waitHomeReady(page);
        await openHomeDrawer(page);
        await settle(page, 250);

        const readState = () => page.evaluate(() => {
          const tabs = document.querySelector('.drawer-tabs');
          const close = document.querySelector('.drawer-close');
          const selected = document.querySelector('.drawer-tabs .drawer-tab[aria-selected="true"]');
          const panels = [...document.querySelectorAll('.rel-panel [role="tabpanel"]')].map((el) => el.id);
          return {
            tabsRect: window.__drawerRect(tabs),
            tabsViewport: window.__vpRect(tabs),
            closeRect: window.__vpRect(close),
            selectedId: selected ? selected.id : null,
            selectedLabel: selected ? (selected.textContent || '').trim() : null,
            panels,
          };
        });

        const overlap = (a, b) => {
          if (!a || !b) return { w: 0, h: 0 };
          return {
            w: Math.min(a.right, b.right) - Math.max(a.left, b.left),
            h: Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top),
          };
        };

        const baseline = await readState();
        const problems = [];
        const specs = [
          { label: 'Thành phần', id: 'parts' },
          { label: 'Dễ nhầm', id: 'similar' },
          { label: 'Họ âm On', id: 'phonetic' },
          { label: 'Thành phần', id: 'parts' },
        ];
        const clicks = [];
        for (let i = 0; i < specs.length; i++) {
          const spec = specs[i];
          await resetLS(page);
          await page.click(`.drawer-tabs .drawer-tab[data-text="${spec.label}"]`);
          try {
            await waitDrawerPanel(page, spec.id);
          } catch (err) {
            problems.push(`[${vpName}] tab click ${i + 1} (${spec.label}) panel load issue: ${err.message}`);
          }
          await settle(page);
          const shift = await readShift(page);
          const ov = await overflowInfo(page);
          const state = await readState();
          const coll = overlap(state.tabsViewport, state.closeRect);
          clicks.push({ spec, state, shift, ov, coll });
          problems.push(...shiftIssues(`[${vpName}] drawer tab click ${i + 1} (${spec.label})`, shift));
          problems.push(...overflowIssues(`[${vpName}] drawer tab click ${i + 1} (${spec.label})`, ov));
          check(problems, state.selectedId === `drawer-tab-${spec.id}`, `[${vpName}] tab click ${i + 1} expected selected id drawer-tab-${spec.id}, got ${state.selectedId}`);
          check(problems, state.panels.includes(`drawer-panel-${spec.id}`), `[${vpName}] tab click ${i + 1} expected panel drawer-panel-${spec.id}, got ${JSON.stringify(state.panels)}`);
          check(problems, !(coll.w > 0 && coll.h > 0), `[${vpName}] tab click ${i + 1} .drawer-tabs collides with .drawer-close: overlapW=${coll.w} overlapH=${coll.h} tabsViewport=${JSON.stringify(state.tabsViewport)} close=${JSON.stringify(state.closeRect)}`);
          if (baseline) {
            problems.push(...rectDriftProblems(`[${vpName}] tab click ${i + 1} (${spec.label}) .drawer-tabs drawer-content rect`, baseline.tabsRect, state.tabsRect));
          }
        }
        const summary = clicks.map((c) => ({ label: c.spec.label, selected: c.state.selectedLabel, panels: c.state.panels, overlap: c.coll }));
        console.log(`      [${vpName}] drawer tabs=${JSON.stringify(summary)}`);
        if (problems.length) throw new Error(`[${vpName}] drawer tabs issues (${problems.length}):\n` + problems.join('\n'));
      });
    });
  }
}

async function testLearnTabsShift() {
  for (const [vpName, vp] of VIEWPORTS) {
    await step(`Zero shift [${vpName}] /hoc tabs: Ôn tập → Mạng lưới → Đọc thích ứng → Ôn tập`, async () => {
      await withPage(`learn-tabs-${vpName}`, vp, async (page) => {
        await page.goto(BASE + '/hoc');
        await waitLearnReady(page, 'on-tap');
        await settle(page, 200);

        const readState = () => page.evaluate(() => {
          const header = document.querySelector('.learn-header');
          const tabs = document.querySelector('.learn-tabs');
          const selected = document.querySelector('.learn-tabs .learn-tab[aria-selected="true"]');
          return {
            headerRect: window.__vpRect(header),
            tabsRect: window.__vpRect(tabs),
            scrollY: window.scrollY,
            active: tabs ? tabs.getAttribute('data-active') : null,
            selectedId: selected ? selected.id : null,
            selectedLabel: selected ? (selected.textContent || '').replace(/\s+/g, ' ').trim() : null,
            panels: [...document.querySelectorAll('[id^="learn-panel-"]')].map((el) => el.id),
          };
        });

        const baseline = await readState();
        const problems = [];
        const specs = [
          { id: 'on-tap', label: 'Ôn tập' },
          { id: 'mang-luoi', label: 'Mạng lưới' },
          { id: 'doc', label: 'Đọc thích ứng' },
          { id: 'on-tap', label: 'Ôn tập' },
        ];
        const clicks = [];
        for (let i = 0; i < specs.length; i++) {
          const spec = specs[i];
          await resetLS(page);
          await page.click(`#learn-tab-${spec.id}`);
          await waitLearnReady(page, spec.id);
          const shift = await readShift(page);
          const ov = await overflowInfo(page);
          const state = await readState();
          clicks.push({ spec, state, shift, ov });
          problems.push(...shiftIssues(`[${vpName}] /hoc tab click ${i + 1} (${spec.label})`, shift));
          problems.push(...overflowIssues(`[${vpName}] /hoc tab click ${i + 1} (${spec.label})`, ov));
          check(problems, state.active === spec.id, `[${vpName}] tab click ${i + 1} expected .learn-tabs data-active="${spec.id}", got ${state.active}`);
          check(problems, state.selectedId === `learn-tab-${spec.id}`, `[${vpName}] tab click ${i + 1} expected selected #learn-tab-${spec.id}, got ${state.selectedId}`);
          check(problems, state.panels.length === 1 && state.panels[0] === `learn-panel-${spec.id}`, `[${vpName}] tab click ${i + 1} expected sole panel learn-panel-${spec.id}, got ${JSON.stringify(state.panels)}`);
          if (baseline) {
            problems.push(...rectDriftProblems(`[${vpName}] tab click ${i + 1} (${spec.label}) .learn-header viewport rect`, baseline.headerRect, state.headerRect));
            problems.push(...rectDriftProblems(`[${vpName}] tab click ${i + 1} (${spec.label}) .learn-tabs viewport rect`, baseline.tabsRect, state.tabsRect));
            check(problems, state.scrollY === baseline.scrollY, `[${vpName}] tab click ${i + 1} scrollY changed ${baseline.scrollY} -> ${state.scrollY}`);
          }
        }
        const summary = clicks.map((c) => ({ clicked: c.spec.label, selected: c.state.selectedLabel, active: c.state.active, panels: c.state.panels, scrollY: c.state.scrollY }));
        console.log(`      [${vpName}] /hoc tabs=${JSON.stringify(summary)}`);
        if (problems.length) throw new Error(`[${vpName}] /hoc tabs issues (${problems.length}):\n` + problems.join('\n'));
      });
    });
  }
}

async function testQuizShift() {
  for (const [vpName, vp] of VIEWPORTS) {
    await step(`Zero shift [${vpName}] /hoc quiz: pack → Space reveal → grade 3`, async () => {
      await withPage(`quiz-shift-${vpName}`, vp, async (page) => {
        const problems = [];
        await page.goto(BASE + '/hoc');
        await waitLearnReady(page, 'on-tap');

        const readState = () => page.evaluate(() => {
          const card = document.querySelector('.quiz-card');
          const reveal = document.querySelector('[data-testid="quiz-reveal-zone"]');
          const top = document.querySelector('.card-top');
          const gradeBtns = [...document.querySelectorAll('.grade-btn')];
          const header = document.querySelector('.learn-header');
          const tabs = document.querySelector('.learn-tabs');
          const counterEl = document.querySelector('[data-testid="quiz-counter"]');
          const targetEl = document.querySelector('.word-display .target-glyph');
          return {
            card: window.__docRect(card),
            reveal: window.__docRect(reveal),
            top: window.__docRect(top),
            grades: gradeBtns.map((el) => window.__docRect(el)),
            header: window.__vpRect(header),
            tabs: window.__vpRect(tabs),
            counter: counterEl ? (counterEl.textContent || '').replace(/\s+/g, ' ').trim() : null,
            revealed: reveal ? reveal.getAttribute('data-revealed') : null,
            scrollY: window.scrollY,
            target: targetEl ? (targetEl.textContent || '').trim() : null,
          };
        });
        const compareAllRects = (label, base, next) => {
          problems.push(...rectDriftProblems(`${label} .quiz-card doc rect`, base.card, next.card));
          problems.push(...rectDriftProblems(`${label} .reveal-zone doc rect`, base.reveal, next.reveal));
          problems.push(...rectDriftProblems(`${label} .card-top doc rect`, base.top, next.top));
          check(problems, base.grades.length === 4, `${label} expected 4 grade buttons pre-reveal, got ${base.grades.length}`);
          check(problems, next.grades.length === 4, `${label} expected 4 grade buttons, got ${next.grades.length}`);
          const len = Math.min(base.grades.length, next.grades.length);
          for (let i = 0; i < len; i++) {
            problems.push(...rectDriftProblems(`${label} grade button ${i + 1} doc rect`, base.grades[i], next.grades[i]));
          }
        };

        // Phase 1: enroll starter pack (layout shift captured, asserted at the end).
        page.detailTracker.clear();
        await resetLS(page);
        await page.click('[data-testid="starter-pack-n5-core"]');
        await waitLearnReady(page, 'on-tap');
        await waitTarget(page, '日');
        await waitFiniteAnimations(page, 4000);
        await page.detailTracker.waitFor('日');
        await settle(page, 350);
        const packShift = await readShift(page);
        const packOverflow = await overflowInfo(page);
        problems.push(...shiftIssues(`[${vpName}] quiz pack click starter-pack-n5-core`, packShift));
        problems.push(...overflowIssues(`[${vpName}] quiz pack click`, packOverflow));
        const pre = await readState();
        check(problems, pre.counter === '1 / 10', `[${vpName}] quiz pre-reveal expected counter "1 / 10", got ${JSON.stringify(pre.counter)}`);
        check(problems, pre.revealed === 'false', `[${vpName}] quiz pre-reveal expected data-revealed="false", got ${pre.revealed}`);
        check(problems, pre.target === '日', `[${vpName}] quiz pre-reveal expected target 日, got ${pre.target}`);

        // Phase 2: Space reveal.
        await resetLS(page);
        await revealWithSpace(page);
        await settle(page);
        const revealShift = await readShift(page);
        const revealOverflow = await overflowInfo(page);
        problems.push(...shiftIssues(`[${vpName}] quiz Space reveal`, revealShift));
        problems.push(...overflowIssues(`[${vpName}] quiz Space reveal`, revealOverflow));
        const postReveal = await readState();
        check(problems, postReveal.revealed === 'true', `[${vpName}] quiz post-reveal expected data-revealed="true", got ${postReveal.revealed}`);
        check(problems, postReveal.counter === '1 / 10', `[${vpName}] quiz post-reveal expected counter "1 / 10", got ${JSON.stringify(postReveal.counter)}`);
        check(problems, postReveal.scrollY === pre.scrollY, `[${vpName}] quiz reveal scrollY changed ${pre.scrollY} -> ${postReveal.scrollY}`);
        compareAllRects(`[${vpName}] reveal`, pre, postReveal);
        problems.push(...rectDriftProblems(`[${vpName}] reveal .learn-header viewport rect`, pre.header, postReveal.header));
        problems.push(...rectDriftProblems(`[${vpName}] reveal .learn-tabs viewport rect`, pre.tabs, postReveal.tabs));

        // Phase 3: grade 3 (good).
        await resetLS(page);
        await page.click('[data-testid="quiz-grade-3"]');
        await waitCounter(page, '2 / 10');
        await waitTarget(page, '一');
        await settle(page);
        const gradeShift = await readShift(page);
        const gradeOverflow = await overflowInfo(page);
        problems.push(...shiftIssues(`[${vpName}] quiz grade 3`, gradeShift));
        problems.push(...overflowIssues(`[${vpName}] quiz grade 3`, gradeOverflow));
        const postGrade = await readState();
        check(problems, postGrade.counter === '2 / 10', `[${vpName}] quiz post-grade expected counter "2 / 10", got ${JSON.stringify(postGrade.counter)}`);
        check(problems, postGrade.target === '一', `[${vpName}] quiz post-grade expected target 一, got ${postGrade.target}`);
        problems.push(...rectDriftProblems(`[${vpName}] post-grade .card-top doc rect`, pre.top, postGrade.top));
        problems.push(...rectDriftProblems(`[${vpName}] post-grade .learn-header viewport rect`, pre.header, postGrade.header));
        problems.push(...rectDriftProblems(`[${vpName}] post-grade .learn-tabs viewport rect`, pre.tabs, postGrade.tabs));

        const counters = [pre.counter, postReveal.counter, postGrade.counter];
        check(problems, JSON.stringify(counters) === JSON.stringify(['1 / 10', '1 / 10', '2 / 10']), `[${vpName}] quiz counter sequence expected ["1 / 10","1 / 10","2 / 10"], got ${JSON.stringify(counters)}`);
        console.log(`      [${vpName}] quiz counters=${JSON.stringify(counters)} packShifts=${packShift.entries.length} revealShifts=${revealShift.entries.length} gradeShifts=${gradeShift.entries.length} revealScrollY=${pre.scrollY}->${postReveal.scrollY} gradeScrollY=${pre.scrollY}->${postGrade.scrollY}`);
        if (problems.length) throw new Error(`[${vpName}] quiz shift issues (${problems.length}):\n` + problems.join('\n'));
      });
    });
  }
}

async function testReaderShift() {
  for (const [vpName, vp] of VIEWPORTS) {
    await step(`Zero shift [${vpName}] /hoc reader: furigana first, then unlock tabs known → next → known`, async () => {
      await withPage(`reader-shift-${vpName}`, { ...vp, seed: readerSeed() }, async (page) => {
        const problems = [];
        await page.goto(BASE + '/hoc?tab=doc');
        await waitLearnReady(page, 'doc');
        await page.waitForFunction(() => document.querySelectorAll('.tok-rt').length > 0, null, { timeout: 20000 });
        await settle(page, 250);

        const readFuri = () => page.evaluate(() => {
          const passage = document.querySelector('[data-testid="reader-passage"]');
          const toggle = document.querySelector('[data-testid="reader-furigana-toggle"]');
          const rts = [...document.querySelectorAll('.tok-rt')];
          const rect = window.__docRect(passage);
          return {
            rect,
            height: rect ? rect.height : null,
            togglePressed: toggle ? toggle.getAttribute('aria-pressed') : null,
            hideAttr: passage ? passage.getAttribute('data-hide-furigana') : null,
            rtCount: rts.length,
            rtVisibility: rts.map((rt) => getComputedStyle(rt).visibility),
            rtAriaHidden: rts.map((rt) => rt.getAttribute('aria-hidden')),
            passageHiddenOnMobile: document.querySelector('.pane-passage')?.classList.contains('is-mobile-hidden') ?? null,
          };
        });

        const baseFuri = await readFuri();
        check(problems, baseFuri.passageHiddenOnMobile === false, `[${vpName}] furigana test must start with passage pane visible (is-mobile-hidden=${baseFuri.passageHiddenOnMobile})`);
        check(problems, baseFuri.togglePressed === 'true', `[${vpName}] furigana toggle expected aria-pressed="true" initially, got ${baseFuri.togglePressed}`);
        check(problems, baseFuri.hideAttr === 'false', `[${vpName}] passage expected data-hide-furigana="false" initially, got ${baseFuri.hideAttr}`);
        check(problems, baseFuri.rtCount > 0, `[${vpName}] expected >0 .tok-rt elements, got ${baseFuri.rtCount}`);
        check(problems, baseFuri.rtVisibility.every((v) => v === 'visible'), `[${vpName}] expected .tok-rt visible initially, got ${JSON.stringify(baseFuri.rtVisibility)}`);

        // Furigana off
        await resetLS(page);
        await page.click('[data-testid="reader-furigana-toggle"]');
        await settle(page);
        const shiftFuriOff = await readShift(page);
        const ovFuriOff = await overflowInfo(page);
        const furiOff = await readFuri();
        problems.push(...shiftIssues(`[${vpName}] furigana off`, shiftFuriOff));
        problems.push(...overflowIssues(`[${vpName}] furigana off`, ovFuriOff));
        check(problems, furiOff.togglePressed === 'false', `[${vpName}] furigana off expected aria-pressed="false", got ${furiOff.togglePressed}`);
        check(problems, furiOff.hideAttr === 'true', `[${vpName}] furigana off expected data-hide-furigana="true", got ${furiOff.hideAttr}`);
        check(problems, furiOff.rtVisibility.length > 0 && furiOff.rtVisibility.every((v) => v === 'hidden'), `[${vpName}] furigana off expected all .tok-rt visibility hidden, got ${JSON.stringify(furiOff.rtVisibility)}`);
        check(problems, furiOff.rtAriaHidden.every((v) => v === 'true'), `[${vpName}] furigana off expected all .tok-rt aria-hidden="true", got ${JSON.stringify(furiOff.rtAriaHidden)}`);
        check(problems, Math.abs(furiOff.height - baseFuri.height) <= 1, `[${vpName}] furigana off .reader-passage height delta ${Math.abs(furiOff.height - baseFuri.height)}px > 1px (${baseFuri.height} -> ${furiOff.height})`);
        problems.push(...rectDriftProblems(`[${vpName}] furigana off .reader-passage doc rect`, baseFuri.rect, furiOff.rect));

        // Furigana on
        await resetLS(page);
        await page.click('[data-testid="reader-furigana-toggle"]');
        await settle(page);
        const shiftFuriOn = await readShift(page);
        const ovFuriOn = await overflowInfo(page);
        const furiOn = await readFuri();
        problems.push(...shiftIssues(`[${vpName}] furigana on`, shiftFuriOn));
        problems.push(...overflowIssues(`[${vpName}] furigana on`, ovFuriOn));
        check(problems, furiOn.togglePressed === 'true', `[${vpName}] furigana on expected aria-pressed="true", got ${furiOn.togglePressed}`);
        check(problems, furiOn.hideAttr === 'false', `[${vpName}] furigana on expected data-hide-furigana="false", got ${furiOn.hideAttr}`);
        check(problems, furiOn.rtVisibility.every((v) => v === 'visible'), `[${vpName}] furigana on expected all .tok-rt visibility visible, got ${JSON.stringify(furiOn.rtVisibility)}`);
        check(problems, furiOn.rtAriaHidden.every((v) => v === 'false'), `[${vpName}] furigana on expected all .tok-rt aria-hidden="false", got ${JSON.stringify(furiOn.rtAriaHidden)}`);
        check(problems, Math.abs(furiOn.height - baseFuri.height) <= 1, `[${vpName}] furigana on .reader-passage height delta ${Math.abs(furiOn.height - baseFuri.height)}px > 1px (${baseFuri.height} -> ${furiOn.height})`);
        problems.push(...rectDriftProblems(`[${vpName}] furigana on .reader-passage doc rect`, baseFuri.rect, furiOn.rect));

        // Unlock tabs: on mobile switch to unlocks pane first, then scroll tabs into view.
        if (vpName === 'mobile') {
          await page.click('.mobile-switch .seg-btn:has-text("Từ mở khóa")');
          await page.waitForSelector('.pane-unlocks:not(.is-mobile-hidden)', { timeout: 10000 });
          await settle(page, 350);
        }
        await page.evaluate(() => {
          const tabs = document.querySelector('.unlock-tabs');
          if (tabs && typeof tabs.scrollIntoView === 'function') {
            tabs.scrollIntoView({ block: 'center', inline: 'nearest' });
          }
        });
        await settle(page, 350);

        const readUnlock = () => page.evaluate(() => {
          const tabs = document.querySelector('.unlock-tabs');
          const pane = document.querySelector('.pane-unlocks');
          const rows = [...document.querySelectorAll('.pane-unlocks .unlock-row')];
          const selected = document.querySelector('.unlock-tabs .u-tab[aria-selected="true"]');
          const paneRect = pane ? pane.getBoundingClientRect() : null;
          return {
            tabsRect: window.__docRect(tabs),
            tabsViewport: window.__vpRect(tabs),
            paneHidden: pane ? pane.classList.contains('is-mobile-hidden') : null,
            paneVisible: Boolean(paneRect && paneRect.width > 0 && paneRect.height > 0),
            rowCount: rows.length,
            rowVisibleCount: rows.filter((el) => {
              const r = el.getBoundingClientRect();
              return r.width > 0 && r.height > 0;
            }).length,
            selectedTestId: selected ? selected.getAttribute('data-testid') : null,
            selectedId: selected ? selected.id : null,
            scrollY: window.scrollY,
          };
        });

        const baseUnlock = await readUnlock();
        if (vpName === 'mobile') {
          check(problems, baseUnlock.paneHidden === false, `[${vpName}] unlocks pane must be visible before unlock tab test (is-mobile-hidden=${baseUnlock.paneHidden})`);
        } else {
          check(problems, baseUnlock.paneVisible === true, `[${vpName}] unlocks pane must be laid out/visible before unlock tab test (paneVisible=${baseUnlock.paneVisible})`);
        }
        check(problems, baseUnlock.selectedTestId === 'unlocks-tab-known', `[${vpName}] unlock tabs expected initial selection unlocks-tab-known, got ${baseUnlock.selectedTestId}`);
        check(problems, baseUnlock.rowCount > 0, `[${vpName}] unlock known tab expected rows > 0 initially, got ${baseUnlock.rowCount}`);
        const specs = [
          { testid: 'unlocks-tab-known' },
          { testid: 'unlocks-tab-next' },
          { testid: 'unlocks-tab-known' },
        ];
        const clicks = [];
        for (let i = 0; i < specs.length; i++) {
          const testid = specs[i].testid;
          await resetLS(page);
          await page.click(`[data-testid="${testid}"]`);
          await page.waitForFunction((id) => {
            const btn = document.querySelector(`[data-testid="${id}"]`);
            return Boolean(btn && btn.getAttribute('aria-selected') === 'true');
          }, testid, { timeout: 12000 });
          await page.waitForFunction(() => document.querySelectorAll('.pane-unlocks .unlock-row').length > 0, null, { timeout: 15000 }).catch(() => {});
          await settle(page);
          const shift = await readShift(page);
          const ov = await overflowInfo(page);
          const state = await readUnlock();
          clicks.push({ testid, state, shift, ov });
          problems.push(...shiftIssues(`[${vpName}] unlock tab click ${i + 1} (${testid})`, shift));
          problems.push(...overflowIssues(`[${vpName}] unlock tab click ${i + 1} (${testid})`, ov));
          check(problems, state.selectedTestId === testid, `[${vpName}] unlock tab click ${i + 1} expected selected ${testid}, got ${state.selectedTestId}`);
          check(problems, state.rowCount > 0, `[${vpName}] unlock tab click ${i + 1} (${testid}) expected .unlock-row > 0, got ${state.rowCount}`);
          check(problems, state.rowVisibleCount > 0, `[${vpName}] unlock tab click ${i + 1} (${testid}) expected visible .unlock-row > 0, got ${state.rowVisibleCount}`);
          problems.push(...rectDriftProblems(`[${vpName}] unlock tab click ${i + 1} (${testid}) .unlock-tabs doc rect`, baseUnlock.tabsRect, state.tabsRect));
        }
        const summary = clicks.map((c) => ({ tab: c.testid, rows: c.state.rowCount, visibleRows: c.state.rowVisibleCount, selected: c.state.selectedTestId }));
        console.log(`      [${vpName}] reader furigana height=${baseFuri.height}->${furiOff.height}->${furiOn.height} rt=${baseFuri.rtCount} unlocks=${JSON.stringify(summary)}`);
        if (problems.length) throw new Error(`[${vpName}] reader shift issues (${problems.length}):\n` + problems.join('\n'));
      });
    });
  }
}

const { isDeepStrictEqual } = require('node:util');

function approx(actual, expected, tol = 1e-9) {
  return typeof actual === 'number' && Number.isFinite(actual) && Math.abs(actual - expected) <= tol;
}

async function testFsrsAndLapse() {
  await step('FSRS persistence + lapse (shared context)', async () => {
    await withPage('fsrs-lapse', DESKTOP, async (page) => {
      await page.goto(BASE + '/hoc');
      await waitLearnReady(page, 'on-tap');

      page.detailTracker.clear();
      await page.click('[data-testid="starter-pack-n5-core"]');
      await waitLearnReady(page, 'on-tap');
      await waitTarget(page, '日');
      await page.detailTracker.waitFor('日');
      await settle(page, 250);

      const initial = await page.evaluate(() => ({
        raw: localStorage.getItem('ke_learn_v1'),
        dueRaw: localStorage.getItem('ke_learn_due'),
      }));

      // --- Nested: enrollment + four grades + reload ---
      await step('FSRS: enrollment, grades 3/1/2/4, due updates survive reload', async () => {
        const problems = [];
        const initialParsed = JSON.parse(initial.raw);
        check(problems, initialParsed.version === 1, `ke_learn_v1 expected version 1, got ${initialParsed.version}`);
        const initialKeys = Object.keys(initialParsed.cards);
        check(problems, initialKeys.length === 10, `enrollment expected 10 cards, got ${initialKeys.length}: ${JSON.stringify(initialKeys)}`);
        check(problems, JSON.stringify(initialKeys) === JSON.stringify(STARTER_LIST), `enrollment card keys expected ${JSON.stringify(STARTER_LIST)}, got ${JSON.stringify(initialKeys)}`);
        check(problems, initial.dueRaw === '10', `enrollment expected ke_learn_due="10", got ${JSON.stringify(initial.dueRaw)}`);
        for (const ch of STARTER_LIST) {
          const card = initialParsed.cards[ch];
          check(problems, card && card.status === 'learning' && card.state === 'new' && card.reps === 0 && card.lapses === 0 && card.lastReview === null && card.stability === 0 && card.difficulty === 0,
            `enrolled card ${ch} unexpected initial shape: ${JSON.stringify(card)}`);
        }

        // 日 → grade 3
        await revealWithSpace(page);
        await page.click('[data-testid="quiz-grade-3"]');
        await waitTarget(page, '一');
        await waitCounter(page, '2 / 10');

        // 一 → grade 1 (mandatory writing pad + skip)
        await page.detailTracker.waitFor('一');
        await revealWithSpace(page);
        await page.click('[data-testid="quiz-grade-1"]');
        await page.waitForSelector('[data-testid="writing-pad"]', { timeout: 15000 });
        await page.waitForSelector('[data-testid="writing-skip-btn"]');
        const mandatoryBanner = await page.evaluate(() => {
          const banner = document.querySelector('.writing-banner');
          return { visible: banner ? banner.getAttribute('data-visible') : null, text: (banner?.textContent || '').trim() };
        });
        check(problems, mandatoryBanner.visible === 'true', `grade 1 on 一 expected mandatory writing banner data-visible="true", got ${JSON.stringify(mandatoryBanner)}`);
        await page.click('[data-testid="writing-skip-btn"]');
        await page.waitForSelector('.prompt-word-mode', { timeout: 15000 });
        await waitTarget(page, '国');
        await waitCounter(page, '2 / 10');

        // 国 → grade 2
        await page.detailTracker.waitFor('国');
        await revealWithSpace(page);
        await page.click('[data-testid="quiz-grade-2"]');
        await waitTarget(page, '人');
        await waitCounter(page, '3 / 10');

        // 人 → grade 4
        await page.detailTracker.waitFor('人');
        await revealWithSpace(page);
        await page.click('[data-testid="quiz-grade-4"]');
        await waitTarget(page, '年');
        await waitCounter(page, '4 / 10');
        await settle(page, 200);

        const post = await page.evaluate(() => ({
          raw: localStorage.getItem('ke_learn_v1'),
          dueRaw: localStorage.getItem('ke_learn_due'),
        }));
        const parsed = JSON.parse(post.raw);
        const reviewed = {
          日: { grade: 3, state: 'review', status: 'learning', stability: 3.173, difficulty: 5.282434422319005, interval: 3 * DAY_MS },
          一: { grade: 1, state: 'learning', status: 'learning', stability: 0.40255, difficulty: 7.1949, interval: 10 * MINUTE_MS },
          国: { grade: 2, state: 'review', status: 'learning', stability: 1.18385, difficulty: 6.488305268471453, interval: 1 * DAY_MS },
          人: { grade: 4, state: 'review', status: 'known', stability: 15.69105, difficulty: 3.2245015893713678, interval: 16 * DAY_MS },
        };
        check(problems, Object.keys(parsed.cards).length === 10, `after grades expected 10 cards, got ${Object.keys(parsed.cards).length}`);
        for (const [ch, exp] of Object.entries(reviewed)) {
          const card = parsed.cards[ch];
          if (!card) {
            problems.push(`reviewed card ${ch} missing after grades`);
            continue;
          }
          check(problems, card.state === exp.state, `${ch} state expected ${exp.state}, got ${card.state}`);
          check(problems, card.status === exp.status, `${ch} status expected ${exp.status}, got ${card.status}`);
          check(problems, card.reps === 1, `${ch} reps expected 1, got ${card.reps}`);
          check(problems, card.lapses === 0, `${ch} lapses expected 0, got ${card.lapses}`);
          check(problems, approx(card.stability, exp.stability), `${ch} stability expected ${exp.stability}, got ${card.stability}`);
          check(problems, approx(card.difficulty, exp.difficulty), `${ch} difficulty expected ${exp.difficulty}, got ${card.difficulty}`);
          check(problems, typeof card.lastReview === 'number' && card.lastReview > 0, `${ch} lastReview expected timestamp, got ${card.lastReview}`);
          check(problems, card.lastReview === card.updatedAt, `${ch} lastReview ${card.lastReview} !== updatedAt ${card.updatedAt}`);
          check(problems, typeof card.due === 'number', `${ch} due expected number, got ${card.due}`);
          if (typeof card.due === 'number' && typeof card.lastReview === 'number') {
            check(problems, card.due - card.lastReview === exp.interval, `${ch} due-lastReview expected ${exp.interval} (grade ${exp.grade}), got ${card.due - card.lastReview}`);
          }
        }
        for (const ch of ['年', '大', '十', '二', '本', '中']) {
          const beforeCard = initialParsed.cards[ch];
          const card = parsed.cards[ch];
          check(problems, card && card.status === 'learning' && card.state === 'new' && card.reps === 0 && card.lapses === 0 && card.lastReview === null && card.stability === 0 && card.difficulty === 0 && card.due === beforeCard.due && card.updatedAt === beforeCard.updatedAt,
            `unreviewed card ${ch} changed unexpectedly: before=${JSON.stringify(beforeCard)} after=${JSON.stringify(card)}`);
        }
        check(problems, post.dueRaw === '6', `after four reviews expected ke_learn_due="6", got ${JSON.stringify(post.dueRaw)}`);

        // Reload: 6 due, counter 1 / 6, target 年, storage untouched.
        page.detailTracker.clear();
        await resetLS(page);
        await page.reload();
        await waitLearnReady(page, 'on-tap');
        await waitTarget(page, '年');
        await waitCounter(page, '1 / 6');
        await settle(page, 200);
        const afterReload = await page.evaluate(() => ({
          raw: localStorage.getItem('ke_learn_v1'),
          dueRaw: localStorage.getItem('ke_learn_due'),
          slot: (document.querySelector('#learn-tab-on-tap .learn-due-slot')?.textContent || '').trim(),
        }));
        check(problems, afterReload.raw === post.raw, `ke_learn_v1 raw changed across reload:\nbefore=${post.raw}\nafter=${afterReload.raw}`);
        check(problems, isDeepStrictEqual(JSON.parse(afterReload.raw), parsed), `ke_learn_v1 parsed changed across reload:\nbefore=${JSON.stringify(parsed)}\nafter=${afterReload.raw}`);
        check(problems, afterReload.dueRaw === '6', `reload expected ke_learn_due="6", got ${JSON.stringify(afterReload.dueRaw)}`);
        check(problems, afterReload.slot === '6', `reload due slot expected "6", got ${JSON.stringify(afterReload.slot)}`);

        console.log(`      FSRS cards=${JSON.stringify(Object.fromEntries(Object.entries(reviewed).map(([ch, exp]) => [ch, { stability: parsed.cards[ch]?.stability, difficulty: parsed.cards[ch]?.difficulty, state: parsed.cards[ch]?.state, status: parsed.cards[ch]?.status, dueMinusLast: parsed.cards[ch]?.due - parsed.cards[ch]?.lastReview }])))} afterReloadTarget=年 counter=1 / 6 due=${afterReload.dueRaw}`);
        if (problems.length) throw new Error(`FSRS persistence issues (${problems.length}):\n` + problems.join('\n'));
      });

      // --- Nested: lapse review on 日 ---
      await step('FSRS: lapse review schedules relearning, backup stats and survives reload', async () => {
        const problems = [];
        const mutated = await page.evaluate(({ dayMs }) => {
          const raw = localStorage.getItem('ke_learn_v1');
          if (!raw) return { error: 'no ke_learn_v1' };
          const data = JSON.parse(raw);
          const now = Date.now();
          for (const [ch, card] of Object.entries(data.cards)) {
            if (ch === '日') {
              card.due = now - 60000;
              card.lastReview = now - 3 * dayMs;
            } else if (['年', '大', '十', '二', '本', '中'].includes(ch)) {
              card.due = now + 2 * dayMs;
            }
          }
          if (!data.cards['日']) return { error: 'missing 日 card' };
          localStorage.setItem('ke_learn_v1', JSON.stringify(data));
          return { now, card: data.cards['日'] };
        }, { dayMs: DAY_MS });
        assert.ok(!mutated.error, `lapse seed mutation failed: ${JSON.stringify(mutated)}`);

        page.detailTracker.clear();
        await page.reload();
        await waitLearnReady(page, 'on-tap');
        await waitTarget(page, '日');
        await waitCounter(page, '1 / 1');
        await page.detailTracker.waitFor('日');
        await settle(page, 200);
        const dueSlot = await page.evaluate(() => ({
          slot: (document.querySelector('#learn-tab-on-tap .learn-due-slot')?.textContent || '').trim(),
          dueRaw: localStorage.getItem('ke_learn_due'),
        }));
        check(problems, dueSlot.slot === '1', `lapse reload expected due slot "1" (only 日 due), got ${JSON.stringify(dueSlot)}`);
        check(problems, dueSlot.dueRaw === '1', `lapse reload expected ke_learn_due="1", got ${JSON.stringify(dueSlot)}`);

        await revealWithSpace(page);
        await page.click('[data-testid="quiz-grade-1"]');
        await page.waitForSelector('[data-testid="writing-pad"]', { timeout: 15000 });
        await page.waitForSelector('[data-testid="writing-skip-btn"]');
        const banner = await page.evaluate(() => {
          const el = document.querySelector('.writing-banner');
          return { visible: el ? el.getAttribute('data-visible') : null, text: (el?.textContent || '').trim() };
        });
        check(problems, banner.visible === 'true', `lapse grade 1 expected mandatory writing banner data-visible="true", got ${JSON.stringify(banner)}`);
        await page.click('[data-testid="writing-skip-btn"]');
        await page.waitForSelector('.prompt-word-mode', { timeout: 15000 });
        await settle(page, 250);

        const afterReview = await page.evaluate(() => {
          const raw = localStorage.getItem('ke_learn_v1');
          return { raw, parsed: JSON.parse(raw), dueRaw: localStorage.getItem('ke_learn_due') };
        });
        const card = afterReview.parsed.cards['日'];
        if (!card) {
          problems.push('日 card missing after lapse review');
        } else {
          check(problems, card.reps === 2, `lapse card reps expected 2, got ${card.reps}`);
          check(problems, card.lapses === 1, `lapse card lapses expected 1, got ${card.lapses}`);
          check(problems, card.state === 'relearning', `lapse card state expected "relearning", got ${card.state}`);
          check(problems, card.status === 'learning', `lapse card status expected "learning", got ${card.status}`);
          check(problems, approx(card.stability, 1.0555610912864883), `lapse card stability expected 1.0555610912864883, got ${card.stability}`);
          check(problems, card.stability < 3.173, `lapse card stability expected < 3.173, got ${card.stability}`);
          check(problems, approx(card.difficulty, 6.796932579932991), `lapse card difficulty expected 6.796932579932991, got ${card.difficulty}`);
          check(problems, card.difficulty > 5.282, `lapse card difficulty expected > 5.282, got ${card.difficulty}`);
          check(problems, typeof card.due === 'number' && typeof card.lastReview === 'number' && card.due - card.lastReview === 10 * MINUTE_MS, `lapse card due-lastReview expected ${10 * MINUTE_MS}, got ${card.due - card.lastReview} (due=${card.due}, lastReview=${card.lastReview})`);
          check(problems, card.lastReview === card.updatedAt, `lapse card lastReview ${card.lastReview} !== updatedAt ${card.updatedAt}`);
        }
        check(problems, afterReview.dueRaw === '0', `after lapse review expected ke_learn_due="0", got ${JSON.stringify(afterReview.dueRaw)}`);

        // Backup stats: tracked=10, known=1.
        await page.click('.backup-anchor > button');
        await page.waitForSelector('#learn-backup-popover[data-open="true"]', { state: 'visible', timeout: 10000 });
        await settle(page, 250);
        const stats = await page.evaluate(() => [...document.querySelectorAll('.backup-stats strong')].map((el) => (el.textContent || '').trim()));
        check(problems, stats[0] === '10', `backup-stats first strong expected "10" (tracked), got ${JSON.stringify(stats)}`);
        check(problems, stats[1] === '1', `backup-stats second strong expected "1" (known), got ${JSON.stringify(stats)}`);
        await page.click('.backup-close');
        await page.waitForSelector('#learn-backup-popover[data-open="false"]', { state: 'attached', timeout: 10000 });

        // Snapshot cards, reload -> done-card, deep equal.
        const beforeReload = await page.evaluate(() => ({
          raw: localStorage.getItem('ke_learn_v1'),
          parsed: JSON.parse(localStorage.getItem('ke_learn_v1')),
          dueRaw: localStorage.getItem('ke_learn_due'),
        }));
        page.detailTracker.clear();
        await page.reload();
        await waitLearnReady(page, 'on-tap');
        await page.waitForSelector('.done-card', { timeout: 15000 });
        await settle(page, 200);
        const afterReload = await page.evaluate(() => ({
          raw: localStorage.getItem('ke_learn_v1'),
          parsed: JSON.parse(localStorage.getItem('ke_learn_v1')),
          dueRaw: localStorage.getItem('ke_learn_due'),
          doneTitle: (document.querySelector('#done-title')?.textContent || '').replace(/\s+/g, ' ').trim(),
          doneVisible: Boolean(document.querySelector('.done-card')),
        }));
        check(problems, afterReload.doneVisible && afterReload.doneTitle.includes('Không còn chữ đến hạn ôn'), `after lapse reload expected .done-card "Không còn chữ đến hạn ôn", got visible=${afterReload.doneVisible} title=${JSON.stringify(afterReload.doneTitle)}`);
        check(problems, afterReload.raw === beforeReload.raw, `lapse ke_learn_v1 raw changed across reload:\nbefore=${beforeReload.raw}\nafter=${afterReload.raw}`);
        check(problems, isDeepStrictEqual(afterReload.parsed, beforeReload.parsed), `lapse ke_learn_v1 parsed changed across reload:\nbefore=${JSON.stringify(beforeReload.parsed)}\nafter=${JSON.stringify(afterReload.parsed)}`);
        check(problems, afterReload.dueRaw === '0', `after lapse reload expected ke_learn_due="0", got ${JSON.stringify(afterReload.dueRaw)}`);

        console.log(`      lapse card=${JSON.stringify(card)} backupStats=${JSON.stringify(stats)} dueRaw=${JSON.stringify(afterReview.dueRaw)} doneTitle=${JSON.stringify(afterReload.doneTitle)}`);
        if (problems.length) throw new Error(`FSRS lapse issues (${problems.length}):\n` + problems.join('\n'));
      });
    });
  });
}

async function testCorruptStorage() {
  await step('Corrupt localStorage: /hoc renders cold start, zero new pageerror, backup warning', async () => {
    await withPage('corrupt-storage', { ...DESKTOP, seed: { storage: { ke_learn_v1: '{broken' } } }, async (page) => {
      const errorsBefore = pageErrors.length;
      await page.goto(BASE + '/hoc');
      await waitLearnReady(page, 'on-tap');
      await settle(page, 300);
      const info = await page.evaluate(() => ({
        tabs: document.querySelectorAll('.learn-tabs').length,
        cold: document.querySelectorAll('.cold-start').length,
        packs: document.querySelectorAll('.pack-card').length,
        raw: localStorage.getItem('ke_learn_v1'),
        overflow: document.documentElement.scrollWidth <= window.innerWidth,
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      assert.equal(info.tabs, 1, `corrupt storage expected .learn-tabs, got ${info.tabs}`);
      assert.equal(info.cold, 1, `corrupt storage expected .cold-start, got ${info.cold}`);
      assert.equal(info.packs, 3, `corrupt storage expected 3 .pack-card, got ${info.packs}`);
      assert.equal(info.raw, '{broken', `corrupt storage raw should stay "{broken" before any write, got ${JSON.stringify(info.raw)}`);
      assert.ok(info.scrollWidth <= info.innerWidth, `corrupt storage overflow ${info.scrollWidth} > ${info.innerWidth}`);

      await page.click('.backup-anchor > button');
      await page.waitForSelector('#learn-backup-popover[data-open="true"]', { state: 'visible', timeout: 10000 });
      await page.waitForSelector('.backup-warn[role="alert"]', { timeout: 10000 });
      await settle(page, 200);
      const warn = await page.evaluate(() => ({
        text: (document.querySelector('.backup-warn[role="alert"]')?.textContent || '').trim(),
        raw: localStorage.getItem('ke_learn_v1'),
      }));
      assert.ok(warn.text.includes('Dữ liệu học không hợp lệ.'), `backup warning expected "Dữ liệu học không hợp lệ.", got ${JSON.stringify(warn.text)}`);
      assert.equal(warn.raw, '{broken', `corrupt storage raw should remain "{broken" after opening backup, got ${JSON.stringify(warn.raw)}`);

      const newErrors = pageErrors.slice(errorsBefore);
      assert.equal(newErrors.length, 0, `corrupt storage expected zero new pageerror, got ${JSON.stringify(newErrors)}`);
      console.log(`      corrupt storage: tabs=${info.tabs} cold=${info.cold} packs=${info.packs} warn=${JSON.stringify(warn.text)} newPageErrors=0`);
    });
  });
}

async function testWritingPad() {
  await step('WritingPad: square bbox, forward/reversed strokes, hint stroke, skip exits', async () => {
    await withPage('writing-pad', DESKTOP, async (page) => {
      await page.goto(BASE + '/hoc');
      await waitLearnReady(page, 'on-tap');
      page.detailTracker.clear();
      await page.click('[data-testid="starter-pack-n5-core"]');
      await waitLearnReady(page, 'on-tap');
      await waitTarget(page, '日');
      await page.detailTracker.waitFor('日');
      await page.click('[data-testid="quiz-writing-toggle"]');
      await page.waitForSelector('[data-testid="writing-pad"]', { timeout: 15000 });
      await page.waitForSelector('[data-testid="writing-svg"]', { timeout: 15000 });
      await page.waitForFunction(() => document.querySelectorAll('.ghost-layer path').length >= 2, null, { timeout: 15000 });

      const bbox = await page.locator('[data-testid="writing-svg"]').boundingBox();
      assert.ok(bbox, 'writing-svg bounding box missing');
      assert.ok(bbox.width >= 150, `writing-svg bbox width expected >=150, got ${bbox.width}`);
      assert.ok(bbox.height >= 150, `writing-svg bbox height expected >=150, got ${bbox.height}`);
      assert.ok(Math.abs(bbox.width - bbox.height) <= 1, `writing-svg bbox not square: width=${bbox.width} height=${bbox.height} diff=${Math.abs(bbox.width - bbox.height)}`);

      const initial = await writingState(page);
      const total = initial.ghost;
      assert.ok(total >= 2, `WritingPad 日 expected >=2 ghost strokes, got ${total}`);
      assert.equal(initial.text, `Nét 0 / ${total}`, `WritingPad initial status expected "Nét 0 / ${total}", got ${JSON.stringify(initial)}`);
      assert.equal(initial.tone, 'idle', `WritingPad initial data-tone expected idle, got ${initial.tone}`);
      assert.equal(initial.done, 0, `WritingPad initial done-layer expected 0 paths, got ${initial.done}`);
      const ghostDs = await page.evaluate(() => [...document.querySelectorAll('.ghost-layer path')].map((el) => el.getAttribute('d')));

      // Forward stroke 0 -> Nét 1 / N
      await drawGhostStroke(page, 0, false);
      await page.waitForFunction((n) => (document.querySelector('[data-testid="writing-status"]')?.textContent || '').trim() === `Nét 1 / ${n}`, total, { timeout: 10000 });
      const st1 = await writingState(page);
      assert.equal(st1.text, `Nét 1 / ${total}`, `WritingPad after forward stroke 0 expected "Nét 1 / ${total}", got ${JSON.stringify(st1)}`);
      assert.equal(st1.tone, 'ok', `WritingPad after forward stroke 0 expected data-tone="ok", got ${st1.tone}`);
      assert.equal(st1.done, 1, `WritingPad after forward stroke 0 expected done-layer 1, got ${st1.done}`);

      // Reversed ghost path index 1 must not advance.
      await drawGhostStroke(page, 1, true);
      await page.waitForFunction(() => document.querySelector('[data-testid="writing-status"]')?.getAttribute('data-tone') === 'warn', null, { timeout: 10000 });
      const stWarn = await writingState(page);
      const warnMessages = [
        'Nét quá ngắn',
        'Chưa khớp điểm đầu',
        'Chưa khớp điểm cuối',
        'Viết đúng chiều nét',
        'Độ dài nét chưa khớp',
        'Chưa khớp nét — thử lại',
      ];
      assert.equal(stWarn.tone, 'warn', `WritingPad reversed stroke expected data-tone="warn", got ${stWarn.tone}`);
      assert.ok(warnMessages.includes(stWarn.text), `WritingPad reversed stroke expected warn message in ${JSON.stringify(warnMessages)}, got ${JSON.stringify(stWarn.text)}`);
      assert.equal(stWarn.done, 1, `WritingPad reversed stroke must not advance done-layer (expected 1, got ${stWarn.done})`);

      // Hint shows ghost path[1].d without advancing; then draw forward ghost path[1].
      await page.click('[data-testid="writing-hint-btn"]');
      await page.waitForSelector('.hint-stroke', { state: 'attached', timeout: 5000 });
      const hint = await page.evaluate(() => {
        const stroke = document.querySelector('.hint-stroke');
        return { d: stroke ? stroke.getAttribute('d') : null, done: document.querySelectorAll('.done-layer path').length };
      });
      assert.equal(hint.d, ghostDs[1], `writing-hint-btn .hint-stroke "d" expected ghost path[1] d=${JSON.stringify(ghostDs[1])}, got ${JSON.stringify(hint.d)}`);
      assert.equal(hint.done, 1, `writing-hint-btn must not advance done-layer (expected 1, got ${hint.done})`);

      await drawGhostStroke(page, 1, false);
      await page.waitForFunction((n) => (document.querySelector('[data-testid="writing-status"]')?.textContent || '').trim() === `Nét 2 / ${n}`, total, { timeout: 10000 });
      const st2 = await writingState(page);
      assert.equal(st2.text, `Nét 2 / ${total}`, `WritingPad after forward ghost path[1] expected "Nét 2 / ${total}", got ${JSON.stringify(st2)}`);
      assert.equal(st2.tone, 'ok', `WritingPad after forward ghost path[1] expected data-tone="ok", got ${st2.tone}`);
      assert.equal(st2.done, 2, `WritingPad after forward ghost path[1] expected done-layer 2, got ${st2.done}`);

      // Skip exits optional writing pad back to prompt word for the same target 日.
      await page.click('[data-testid="writing-skip-btn"]');
      await page.waitForSelector('.prompt-word-mode', { timeout: 10000 });
      await page.waitForFunction(() => Boolean(document.querySelector('.word-display .target-glyph')) && !document.querySelector('[data-testid="writing-pad"]'), null, { timeout: 10000 });
      const afterSkip = await page.evaluate(() => ({
        prompt: Boolean(document.querySelector('.prompt-word-mode')),
        target: (document.querySelector('.word-display .target-glyph')?.textContent || '').trim(),
        pressed: document.querySelector('[data-testid="quiz-writing-toggle"]')?.getAttribute('aria-pressed'),
        pad: Boolean(document.querySelector('[data-testid="writing-pad"]')),
      }));
      assert.equal(afterSkip.prompt, true, `writing-skip-btn expected .prompt-word-mode, got ${JSON.stringify(afterSkip)}`);
      assert.equal(afterSkip.target, '日', `writing-skip-btn expected target 日 unchanged, got ${JSON.stringify(afterSkip.target)}`);
      assert.equal(afterSkip.pressed, 'false', `writing-skip-btn expected quiz-writing-toggle aria-pressed="false", got ${JSON.stringify(afterSkip.pressed)}`);
      assert.equal(afterSkip.pad, false, `writing-skip-btn expected writing pad removed, got ${JSON.stringify(afterSkip)}`);
      console.log(`      WritingPad bbox=${JSON.stringify({ width: bbox.width, height: bbox.height })} strokes=${total} reverseMsg=${JSON.stringify(stWarn.text)} hintMatches=${hint.d === ghostDs[1]} skipTarget=${afterSkip.target}`);
    });
  });
}

async function testNetworkFunctional() {
  await step('Network /hoc?tab=mang-luoi: families, no Death Star, family + lookalike chip diff', async () => {
    await withPage('network-functional', DESKTOP, async (page) => {
      await page.goto(BASE + '/hoc?tab=mang-luoi');
      await waitLearnReady(page, 'mang-luoi');
      const initial = await page.evaluate(() => ({
        familyCount: document.querySelectorAll('.net-fam-row').length,
        hasDeathStar: document.body.innerText.includes('Death Star'),
        leftBig: (document.querySelector('.diff-left .net-kanji-big')?.textContent || '').trim(),
        rightBig: (document.querySelector('.diff-right .net-kanji-big')?.textContent || '').trim(),
        leftPaths: document.querySelectorAll('.diff-left .paper svg path').length,
        rightPaths: document.querySelectorAll('.diff-right .paper svg path').length,
      }));
      assert.ok(initial.familyCount >= 70, `network expected >=70 families, got ${initial.familyCount}`);
      assert.equal(initial.hasDeathStar, false, 'network innerText must not contain "Death Star"');

      const rows = page.locator('.net-fam-row');
      assert.ok((await rows.count()) >= 2, `network expected at least 2 .net-fam-row, got ${await rows.count()}`);
      const secondSmall = normText(await rows.nth(1).locator('.net-fam-body small').innerText());
      const expectedLeft = [...secondSmall][0];
      await rows.nth(1).click();
      await page.waitForFunction(({ expected, prev }) => {
        const allRows = [...document.querySelectorAll('.net-fam-row')];
        if (!allRows[1] || allRows[1].getAttribute('aria-current') !== 'true') return false;
        const big = (document.querySelector('.diff-left .net-kanji-big')?.textContent || '').trim();
        const leftPaths = document.querySelectorAll('.diff-left .paper svg path').length;
        const rightPaths = document.querySelectorAll('.diff-right .paper svg path').length;
        const chips = document.querySelectorAll('.net-vs-chip').length;
        return Boolean(big) && (big === expected || (expected && big !== prev)) && leftPaths > 0 && rightPaths > 0 && chips > 0;
      }, { expected: expectedLeft, prev: initial.leftBig }, { timeout: 25000 });

      const afterFamily = await page.evaluate(() => ({
        activeIndex: [...document.querySelectorAll('.net-fam-row')].findIndex((el) => el.getAttribute('aria-current') === 'true'),
        leftBig: (document.querySelector('.diff-left .net-kanji-big')?.textContent || '').trim(),
        leftPaths: document.querySelectorAll('.diff-left .paper svg path').length,
        rightPaths: document.querySelectorAll('.diff-right .paper svg path').length,
        chips: [...document.querySelectorAll('.net-vs-chip')].map((el) => ({
          char: (el.querySelector('b')?.textContent || '').trim(),
          pressed: el.getAttribute('aria-pressed'),
        })),
      }));
      assert.equal(afterFamily.activeIndex, 1, `second .net-fam-row expected aria-current="true", activeIndex=${afterFamily.activeIndex}`);

      let chosen = page.locator('.net-vs-chip[aria-pressed="false"]').first();
      if ((await chosen.count()) === 0) chosen = page.locator('.net-vs-chip').first();
      const chipChar = normText(await chosen.locator('b').first().innerText());
      assert.equal([...chipChar].length, 1, `chosen .net-vs-chip expected single kanji char, got ${JSON.stringify(chipChar)}`);
      await chosen.click();
      await page.waitForFunction((ch) => {
        const rightBig = (document.querySelector('.diff-right .net-kanji-big')?.textContent || '').trim();
        const pressedChip = [...document.querySelectorAll('.net-vs-chip[aria-pressed="true"]')]
          .some((el) => (el.querySelector('b')?.textContent || '').trim() === ch);
        const leftPaths = document.querySelectorAll('.diff-left .paper svg path').length;
        const rightPaths = document.querySelectorAll('.diff-right .paper svg path').length;
        return rightBig === ch && pressedChip && leftPaths > 0 && rightPaths > 0;
      }, chipChar, { timeout: 25000 });

      const final = await page.evaluate(() => ({
        leftPaths: document.querySelectorAll('.diff-left .paper svg path').length,
        rightPaths: document.querySelectorAll('.diff-right .paper svg path').length,
        leftBig: (document.querySelector('.diff-left .net-kanji-big')?.textContent || '').trim(),
        rightBig: (document.querySelector('.diff-right .net-kanji-big')?.textContent || '').trim(),
        pressedChips: [...document.querySelectorAll('.net-vs-chip[aria-pressed="true"]')].map((el) => (el.querySelector('b')?.textContent || '').trim()),
      }));
      assert.ok(final.leftPaths > 0, `diff-left expected SVG paths >0, got ${final.leftPaths}`);
      assert.ok(final.rightPaths > 0, `diff-right expected SVG paths >0, got ${final.rightPaths}`);
      assert.equal(final.rightBig, chipChar, `diff-right .net-kanji-big expected clicked chip char ${JSON.stringify(chipChar)}, got ${JSON.stringify(final.rightBig)}`);
      assert.ok(final.pressedChips.includes(chipChar), `expected clicked chip ${JSON.stringify(chipChar)} aria-pressed="true", pressed=${JSON.stringify(final.pressedChips)}`);

      console.log(`      network families=${initial.familyCount} deathStar=${initial.hasDeathStar} afterFamilyLeft=${initial.leftBig}->${afterFamily.leftBig} clickedChip=${JSON.stringify(chipChar)} leftPaths=${final.leftPaths} rightPaths=${final.rightPaths} rightBig=${JSON.stringify(final.rightBig)}`);
    });
  });
}

async function testReaderFunctional() {
  await step('Reader /hoc?tab=doc: unseen highlight, custom passage, popover focus, add-all, persist, unlock tabs', async () => {
    await withPage('reader-functional', DESKTOP, async (page) => {
      const problems = [];
      const lexResponsePromise = page.waitForResponse((res) => res.url().includes('/data/lex-search.json') && res.request().method() === 'GET', { timeout: 30000 });
      await page.goto(BASE + '/hoc?tab=doc');
      await waitLearnReady(page, 'doc');
      const lexRes = await lexResponsePromise;
      const lexStatus = lexRes.status();
      await lexRes.finished().catch(() => {});
      check(problems, lexStatus === 200, `lex-search.json expected HTTP 200, got ${lexStatus}`);
      await page.waitForSelector('.unlock-cold', { timeout: 15000 });
      await page.waitForFunction(() => document.querySelectorAll('.tok-rt').length > 0, null, { timeout: 20000 });
      await settle(page, 250);

      const cold = await page.evaluate(() => ({
        cold: document.querySelectorAll('.unlock-cold').length,
        coldVisible: Boolean(document.querySelector('.unlock-cold')?.getBoundingClientRect().width),
      }));
      check(problems, cold.cold === 1 && cold.coldVisible, `empty reader expected visible .unlock-cold, got ${JSON.stringify(cold)}`);

      const highlight = await page.evaluate(() => {
        const els = [...document.querySelectorAll('.k-tok[data-status="unseen"]')];
        if (!els.length) return { count: 0, highlighted: false };
        const cs = getComputedStyle(els[0]);
        const bg = cs.backgroundColor;
        const bgImage = cs.backgroundImage;
        const boxShadow = cs.boxShadow;
        const bgOpaque = bg && bg !== 'transparent' && bg !== 'rgba(0, 0, 0, 0)';
        const imagePresent = bgImage && bgImage !== 'none';
        const shadowPresent = boxShadow && boxShadow !== 'none';
        return {
          count: els.length,
          text: (els[0].textContent || '').trim(),
          boxShadow,
          backgroundColor: bg,
          backgroundImage: bgImage,
          highlighted: Boolean(bgOpaque || imagePresent || shadowPresent),
        };
      });
      check(problems, highlight.count > 0, 'sample passage expected >0 .k-tok[data-status="unseen"]');
      check(problems, highlight.highlighted, `unseen .k-tok expected highlighted boxShadow/background, got ${JSON.stringify(highlight)}`);

      const TEXT = '明日は新しい学校へ行きます';
      const EXPECTED_CHARS = ['明', '日', '新', '学', '校', '行'];
      const sortedExpected = [...EXPECTED_CHARS].sort();
      await page.fill('[data-testid="reader-textarea"]', TEXT);
      await waitNormalizedText(page, '.cov-new', '6 chữ mới');
      await waitNormalizedText(page, '.cov-main strong', '0%');
      await page.waitForFunction(() => document.querySelectorAll('[data-testid="reader-passage"] .k-tok').length === 6, null, { timeout: 15000 });
      const initialTokens = await page.evaluate(() => [...document.querySelectorAll('[data-testid="reader-passage"] .k-tok')].map((el) => ({
        text: (el.textContent || '').trim(),
        status: el.getAttribute('data-status'),
      })));
      const initialChars = initialTokens.map((t) => t.text);
      check(problems, initialTokens.length === 6 && new Set(initialChars).size === 6, `custom text expected 6 unique .k-tok, got ${JSON.stringify(initialTokens)}`);
      check(problems, JSON.stringify([...initialChars].sort()) === JSON.stringify(sortedExpected), `custom text expected chars ${JSON.stringify(EXPECTED_CHARS)}, got ${JSON.stringify(initialChars)}`);
      check(problems, initialTokens.every((t) => t.status === 'unseen'), `custom text with empty storage expected all unseen, got ${JSON.stringify(initialTokens)}`);

      // Popover: click 明, Escape closes and restores focus to trigger.
      const trigger = page.locator('[data-testid="reader-passage"] .k-tok').filter({ hasText: /^明$/ }).first();
      await trigger.click();
      await page.waitForSelector('[data-testid="reader-popover"][data-open="true"]', { timeout: 10000 });
      await page.waitForFunction(() => document.activeElement?.getAttribute('data-testid') === 'reader-popover', null, { timeout: 5000 }).catch(() => {});
      const popOpen = await page.evaluate(() => ({
        open: document.querySelector('[data-testid="reader-popover"]')?.getAttribute('data-open'),
        glyph: (document.querySelector('[data-testid="reader-popover"] .pop-glyph')?.textContent || '').trim(),
        focused: document.activeElement?.getAttribute('data-testid') || document.activeElement?.tagName,
      }));
      check(problems, popOpen.open === 'true', `popover expected data-open="true", got ${JSON.stringify(popOpen)}`);
      check(problems, popOpen.glyph === '明', `popover .pop-glyph expected 明, got ${JSON.stringify(popOpen.glyph)}`);
      await page.keyboard.press('Escape');
      await page.waitForSelector('[data-testid="reader-popover"][data-open="false"]', { state: 'attached', timeout: 10000 });
      const popClosed = await page.evaluate(() => {
        const pop = document.querySelector('[data-testid="reader-popover"]');
        const active = document.activeElement;
        return {
          open: pop ? pop.getAttribute('data-open') : null,
          activeTag: active ? active.tagName : null,
          activeClass: active ? active.getAttribute('class') : null,
          activeText: active ? (active.textContent || '').trim() : null,
        };
      });
      check(problems, popClosed.open === 'false', `Escape expected popover data-open="false", got ${JSON.stringify(popClosed)}`);
      check(problems, popClosed.activeTag === 'BUTTON' && String(popClosed.activeClass || '').includes('k-tok') && popClosed.activeText === '明', `Escape expected focus restored to 明 trigger, got ${JSON.stringify(popClosed)}`);

      // Add all unknowns.
      await page.click('[data-testid="reader-add-all-btn"]');
      await waitNormalizedText(page, '.cov-new', '0 chữ mới');
      await waitNormalizedText(page, '.cov-main strong', '0%');
      await page.waitForFunction(() => {
        const toks = [...document.querySelectorAll('[data-testid="reader-passage"] .k-tok')];
        return toks.length === 6 && toks.every((el) => el.getAttribute('data-status') === 'learning');
      }, null, { timeout: 15000 });
      await page.waitForFunction(() => {
        const btn = document.querySelector('[data-testid="reader-add-all-btn"]');
        return Boolean(btn && btn.disabled);
      }, null, { timeout: 10000 });
      const afterAdd = await page.evaluate(() => ({
        covNew: (document.querySelector('.cov-new')?.textContent || '').replace(/\s+/g, ' ').trim(),
        coverage: (document.querySelector('.cov-main strong')?.textContent || '').trim(),
        tokens: [...document.querySelectorAll('[data-testid="reader-passage"] .k-tok')].map((el) => ({ text: (el.textContent || '').trim(), status: el.getAttribute('data-status') })),
        disabled: Boolean(document.querySelector('[data-testid="reader-add-all-btn"]')?.disabled),
        raw: localStorage.getItem('ke_learn_v1'),
      }));
      const addedParsed = JSON.parse(afterAdd.raw || 'null');
      const addedKeys = addedParsed && addedParsed.cards ? Object.keys(addedParsed.cards) : [];
      check(problems, afterAdd.covNew === '0 chữ mới', `after add-all expected ".cov-new" = "0 chữ mới", got ${JSON.stringify(afterAdd.covNew)}`);
      check(problems, afterAdd.coverage === '0%', `after add-all expected coverage 0%, got ${JSON.stringify(afterAdd.coverage)}`);
      check(problems, afterAdd.tokens.length === 6 && afterAdd.tokens.every((t) => t.status === 'learning'), `after add-all expected 6 learning tokens, got ${JSON.stringify(afterAdd.tokens)}`);
      check(problems, [...afterAdd.tokens.map((t) => t.text)].sort().join('') === sortedExpected.join(''), `after add-all token chars expected ${JSON.stringify(EXPECTED_CHARS)}, got ${JSON.stringify(afterAdd.tokens)}`);
      check(problems, afterAdd.disabled === true, 'after add-all expected reader-add-all-btn disabled');
      check(problems, addedKeys.length === 6 && JSON.stringify([...addedKeys].sort()) === JSON.stringify(sortedExpected), `after add-all expected 6 cards ${JSON.stringify(EXPECTED_CHARS)} in ke_learn_v1, got ${JSON.stringify(addedKeys)}`);
      if (addedParsed && addedParsed.cards) {
        for (const ch of addedKeys) {
          const c = addedParsed.cards[ch];
          check(problems, c && c.status === 'learning' && c.state === 'new' && c.reps === 0 && c.lapses === 0, `added card ${ch} expected learning/new/unreviewed, got ${JSON.stringify(c)}`);
        }
      }

      // Reload + refill: learning tokens and 0 new persist, unlock tabs both render rows.
      await page.reload();
      await waitLearnReady(page, 'doc');
      await page.waitForSelector('.unlock-row', { state: 'attached', timeout: 15000 });
      await settle(page, 250);
      await page.fill('[data-testid="reader-textarea"]', TEXT);
      await waitNormalizedText(page, '.cov-new', '0 chữ mới');
      await waitNormalizedText(page, '.cov-main strong', '0%');
      await page.waitForFunction(() => {
        const toks = [...document.querySelectorAll('[data-testid="reader-passage"] .k-tok')];
        return toks.length === 6 && toks.every((el) => el.getAttribute('data-status') === 'learning');
      }, null, { timeout: 15000 });
      const persisted = await page.evaluate(() => ({
        covNew: (document.querySelector('.cov-new')?.textContent || '').replace(/\s+/g, ' ').trim(),
        coverage: (document.querySelector('.cov-main strong')?.textContent || '').trim(),
        tokens: [...document.querySelectorAll('[data-testid="reader-passage"] .k-tok')].map((el) => ({ text: (el.textContent || '').trim(), status: el.getAttribute('data-status') })),
        disabled: Boolean(document.querySelector('[data-testid="reader-add-all-btn"]')?.disabled),
      }));
      check(problems, persisted.covNew === '0 chữ mới', `after reload+refill expected ".cov-new" = "0 chữ mới", got ${JSON.stringify(persisted.covNew)}`);
      check(problems, persisted.coverage === '0%', `after reload+refill expected coverage 0%, got ${JSON.stringify(persisted.coverage)}`);
      check(problems, persisted.tokens.length === 6 && persisted.tokens.every((t) => t.status === 'learning'), `after reload+refill expected 6 learning tokens, got ${JSON.stringify(persisted.tokens)}`);
      check(problems, JSON.stringify([...persisted.tokens.map((t) => t.text)].sort()) === JSON.stringify(sortedExpected), `after reload+refill token chars expected ${JSON.stringify(EXPECTED_CHARS)}, got ${JSON.stringify(persisted.tokens)}`);
      check(problems, persisted.disabled === true, 'after reload+refill expected add-all button still disabled');

      const unlockCounts = {};
      await page.waitForSelector('[data-testid="unlocks-tab-known"][aria-selected="true"]', { timeout: 10000 });
      await page.waitForFunction(() => document.querySelectorAll('.pane-unlocks .unlock-row').length > 0, null, { timeout: 15000 });
      unlockCounts.knownInitial = await page.locator('.pane-unlocks .unlock-row').count();
      check(problems, unlockCounts.knownInitial > 0, `unlock known tab expected .unlock-row > 0, got ${unlockCounts.knownInitial}`);
      await page.click('[data-testid="unlocks-tab-next"]');
      await page.waitForSelector('[data-testid="unlocks-tab-next"][aria-selected="true"]', { timeout: 10000 });
      await page.waitForFunction(() => document.querySelectorAll('.pane-unlocks .unlock-row').length > 0, null, { timeout: 15000 });
      unlockCounts.next = await page.locator('.pane-unlocks .unlock-row').count();
      check(problems, unlockCounts.next > 0, `unlock next tab expected .unlock-row > 0, got ${unlockCounts.next}`);
      await page.click('[data-testid="unlocks-tab-known"]');
      await page.waitForSelector('[data-testid="unlocks-tab-known"][aria-selected="true"]', { timeout: 10000 });
      await page.waitForFunction(() => document.querySelectorAll('.pane-unlocks .unlock-row').length > 0, null, { timeout: 15000 });
      unlockCounts.knownAgain = await page.locator('.pane-unlocks .unlock-row').count();
      check(problems, unlockCounts.knownAgain > 0, `unlock known tab (again) expected .unlock-row > 0, got ${unlockCounts.knownAgain}`);

      console.log(`      Reader lexStatus=${lexStatus} cold=${JSON.stringify(cold)} unseenHighlight=${JSON.stringify({ count: highlight.count, text: highlight.text, boxShadow: highlight.boxShadow, backgroundColor: highlight.backgroundColor })} initialTokens=${JSON.stringify(initialChars)} popoverClick=${JSON.stringify(popOpen)} popoverClosed=${JSON.stringify(popClosed)} afterAdd=${JSON.stringify({ covNew: afterAdd.covNew, coverage: afterAdd.coverage, disabled: afterAdd.disabled, tokens: afterAdd.tokens })} unlockRows=${JSON.stringify(unlockCounts)}`);
      if (problems.length) throw new Error(`Reader functional issues (${problems.length}):\n` + problems.join('\n'));
    });
  });
}

async function readTabA11yState(page) {
  return page.evaluate(() => {
    const active = document.activeElement;
    const selected = document.querySelector('.learn-tabs .learn-tab[aria-selected="true"]');
    const panel = document.querySelector('[role="tabpanel"]');
    return {
      tabIds: [...document.querySelectorAll('.learn-tabs .learn-tab')].map((el) => ({ id: el.id, selected: el.getAttribute('aria-selected'), tabindex: el.getAttribute('tabindex') })),
      selectedId: selected ? selected.id : null,
      focusedId: active ? active.id : null,
      focusedTag: active ? active.tagName : null,
      panelId: panel ? panel.id : null,
      panelLabelledBy: panel ? panel.getAttribute('aria-labelledby') : null,
      panelCount: document.querySelectorAll('[role="tabpanel"]').length,
      hasNetLayout: Boolean(document.querySelector('.net-layout')),
      hasReaderShell: Boolean(document.querySelector('.reader-shell')),
      hasColdOrQuiz: Boolean(document.querySelector('.cold-start, .quiz-card, .done-card')),
    };
  });
}

async function testAccessibility() {
  await step('Accessibility: tablist ArrowRight navigation, popover Escape restores focus, furigana aria-pressed', async () => {
    await withPage('a11y-keyboard', DESKTOP, async (page) => {
      const problems = [];
      await page.goto(BASE + '/hoc');
      await waitLearnReady(page, 'on-tap');

      await page.focus('#learn-tab-on-tap');
      const focusedStart = await page.evaluate(() => document.activeElement?.id || null);
      check(problems, focusedStart === 'learn-tab-on-tap', `focus on #learn-tab-on-tap expected focusedId learn-tab-on-tap, got ${JSON.stringify(focusedStart)}`);
      const state0 = await readTabA11yState(page);
      check(problems, state0.selectedId === 'learn-tab-on-tap' && state0.focusedId === 'learn-tab-on-tap' && state0.panelId === 'learn-panel-on-tap' && state0.hasColdOrQuiz,
        `initial tab state unexpected: ${JSON.stringify(state0)}`);

      // ArrowRight -> mang-luoi
      await page.keyboard.press('ArrowRight');
      await waitLearnReady(page, 'mang-luoi');
      const stateNet = await readTabA11yState(page);
      check(problems, stateNet.selectedId === 'learn-tab-mang-luoi', `ArrowRight #1 expected selected learn-tab-mang-luoi, got ${JSON.stringify(stateNet)}`);
      check(problems, stateNet.focusedId === 'learn-tab-mang-luoi', `ArrowRight #1 expected focused learn-tab-mang-luoi, got ${JSON.stringify(stateNet)}`);
      check(problems, stateNet.focusedTag === 'BUTTON', `ArrowRight #1 expected focused BUTTON, got ${stateNet.focusedTag}`);
      check(problems, stateNet.panelId === 'learn-panel-mang-luoi' && stateNet.panelLabelledBy === 'learn-tab-mang-luoi' && stateNet.panelCount === 1,
        `ArrowRight #1 expected single panel learn-panel-mang-luoi, got ${JSON.stringify(stateNet)}`);
      check(problems, stateNet.hasNetLayout, `ArrowRight #1 expected network layout rendered, got ${JSON.stringify(stateNet)}`);
      check(problems, stateNet.tabIds.filter((t) => t.selected === 'true').length === 1, `ArrowRight #1 expected exactly one selected tab, got ${JSON.stringify(stateNet.tabIds)}`);

      // ArrowRight -> doc
      await page.keyboard.press('ArrowRight');
      await waitLearnReady(page, 'doc');
      const stateDoc = await readTabA11yState(page);
      const readerInfo = await page.evaluate(() => ({
        tokens: document.querySelectorAll('[data-testid="reader-passage"] .k-tok').length,
        furi: document.querySelector('[data-testid="reader-furigana-toggle"]')?.getAttribute('aria-pressed'),
      }));
      check(problems, stateDoc.selectedId === 'learn-tab-doc', `ArrowRight #2 expected selected learn-tab-doc, got ${JSON.stringify(stateDoc)}`);
      check(problems, stateDoc.focusedId === 'learn-tab-doc', `ArrowRight #2 expected focused learn-tab-doc, got ${JSON.stringify(stateDoc)}`);
      check(problems, stateDoc.focusedTag === 'BUTTON', `ArrowRight #2 expected focused BUTTON, got ${stateDoc.focusedTag}`);
      check(problems, stateDoc.panelId === 'learn-panel-doc' && stateDoc.panelLabelledBy === 'learn-tab-doc' && stateDoc.panelCount === 1,
        `ArrowRight #2 expected single panel learn-panel-doc, got ${JSON.stringify(stateDoc)}`);
      check(problems, stateDoc.hasReaderShell, `ArrowRight #2 expected reader shell, got ${JSON.stringify(stateDoc)}`);
      check(problems, readerInfo.tokens > 0, `ArrowRight #2 expected reader .k-tok tokens, got ${JSON.stringify(readerInfo)}`);
      check(problems, stateDoc.tabIds.filter((t) => t.selected === 'true').length === 1, `ArrowRight #2 expected exactly one selected tab, got ${JSON.stringify(stateDoc.tabIds)}`);

      // Click .k-tok -> popover opens; Escape closes and restores focus to trigger.
      const trigger = page.locator('[data-testid="reader-passage"] .k-tok').first();
      const triggerText = normText(await trigger.innerText());
      await trigger.click();
      await page.waitForSelector('[data-testid="reader-popover"][data-open="true"]', { timeout: 10000 });
      await page.waitForFunction(() => document.activeElement?.getAttribute('data-testid') === 'reader-popover', null, { timeout: 5000 }).catch(() => {});
      const popOpen = await page.evaluate(() => ({
        open: document.querySelector('[data-testid="reader-popover"]')?.getAttribute('data-open'),
        glyph: String(document.querySelector('[data-testid="reader-popover"] .pop-glyph')?.textContent || '').replace(/\s+/g, ' ').trim(),
        focusedTestId: document.activeElement?.getAttribute('data-testid') || null,
        focusedTag: document.activeElement?.tagName || null,
      }));
      check(problems, popOpen.open === 'true', `a11y popover expected data-open="true" after clicking .k-tok, got ${JSON.stringify(popOpen)}`);
      check(problems, popOpen.glyph === triggerText, `a11y popover .pop-glyph expected trigger char ${JSON.stringify(triggerText)}, got ${JSON.stringify(popOpen.glyph)}`);
      check(problems, popOpen.focusedTestId === 'reader-popover', `a11y popover expected focus moved to dialog, got ${JSON.stringify(popOpen)}`);

      await page.keyboard.press('Escape');
      await page.waitForSelector('[data-testid="reader-popover"][data-open="false"]', { state: 'attached', timeout: 10000 });
      const popClosed = await page.evaluate(() => {
        const active = document.activeElement;
        return {
          open: document.querySelector('[data-testid="reader-popover"]')?.getAttribute('data-open'),
          focusedTag: active ? active.tagName : null,
          focusedClass: active ? active.getAttribute('class') : null,
          focusedText: active ? (active.textContent || '').trim() : null,
          focusedAriaLabel: active ? active.getAttribute('aria-label') : null,
        };
      });
      check(problems, popClosed.open === 'false', `a11y Escape expected popover data-open="false", got ${JSON.stringify(popClosed)}`);
      check(problems, popClosed.focusedTag === 'BUTTON' && String(popClosed.focusedClass || '').includes('k-tok') && popClosed.focusedText === triggerText,
        `a11y Escape expected focus restored to trigger ${JSON.stringify(triggerText)}, got ${JSON.stringify(popClosed)}`);

      // Furigana aria-pressed true -> false -> true.
      const readFuri = () => page.evaluate(() => {
        const btn = document.querySelector('[data-testid="reader-furigana-toggle"]');
        const passage = document.querySelector('[data-testid="reader-passage"]');
        const rts = [...document.querySelectorAll('.tok-rt')];
        return {
          pressed: btn ? btn.getAttribute('aria-pressed') : null,
          hideAttr: passage ? passage.getAttribute('data-hide-furigana') : null,
          rtHidden: rts.length > 0 && rts.every((rt) => getComputedStyle(rt).visibility === 'hidden'),
          rtVisible: rts.length > 0 && rts.every((rt) => getComputedStyle(rt).visibility === 'visible'),
        };
      });
      const f0 = await readFuri();
      check(problems, f0.pressed === 'true' && f0.rtVisible, `a11y furigana initial expected aria-pressed="true" and visible rt, got ${JSON.stringify(f0)}`);
      await page.click('[data-testid="reader-furigana-toggle"]');
      await settle(page, 200);
      const f1 = await readFuri();
      check(problems, f1.pressed === 'false' && f1.rtHidden, `a11y furigana first click expected aria-pressed="false" and hidden rt, got ${JSON.stringify(f1)}`);
      await page.click('[data-testid="reader-furigana-toggle"]');
      await settle(page, 200);
      const f2 = await readFuri();
      check(problems, f2.pressed === 'true' && f2.rtVisible, `a11y furigana second click expected aria-pressed="true" and visible rt, got ${JSON.stringify(f2)}`);

      console.log(`      a11y tabs=${JSON.stringify([state0.selectedId, stateNet.selectedId, stateDoc.selectedId])} focused=${JSON.stringify([state0.focusedId, stateNet.focusedId, stateDoc.focusedId])} popOpen=${JSON.stringify(popOpen)} popClosed=${JSON.stringify(popClosed)} furigana=${JSON.stringify([f0.pressed, f1.pressed, f2.pressed])}`);
      if (problems.length) throw new Error(`Accessibility issues (${problems.length}):\n` + problems.join('\n'));
    });
  });
}

async function testReducedMotion() {
  const routes = [
    { name: 'home', path: '/', wait: (page) => waitHomeReady(page) },
    { name: 'learn-on-tap', path: '/hoc', wait: (page) => waitLearnReady(page, 'on-tap') },
    { name: 'learn-doc', path: '/hoc?tab=doc', wait: (page) => waitLearnReady(page, 'doc') },
    { name: 'learn-network', path: '/hoc?tab=mang-luoi', wait: (page) => waitLearnReady(page, 'mang-luoi') },
  ];
  for (const route of routes) {
    await step(`Reduced motion [${route.path}]: media query, zero overflow, zero new pageerror`, async () => {
      await withPage(`reduced-${route.name}`, DESKTOP, async (page) => {
        const problems = [];
        await page.emulateMedia({ reducedMotion: 'reduce' });
        const errorsBefore = pageErrors.length;
        await page.goto(BASE + route.path);
        await page.waitForFunction(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches, null, { timeout: 10000 });
        await route.wait(page);
        await settle(page, 250);
        const media = await page.evaluate(() => ({
          reduce: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
          noPreference: window.matchMedia('(prefers-reduced-motion: no-preference)').matches,
        }));
        const ov = await overflowInfo(page);
        const newErrors = pageErrors.slice(errorsBefore);
        check(problems, media.reduce === true, `reduced motion expected (prefers-reduced-motion: reduce) to match, got ${JSON.stringify(media)}`);
        check(problems, media.noPreference === false, `reduced motion expected no-preference NOT to match, got ${JSON.stringify(media)}`);
        problems.push(...overflowIssues('reduced motion ' + route.path, ov));
        check(problems, newErrors.length === 0, `reduced motion ${route.path} expected zero new pageerror, got ${JSON.stringify(newErrors)}`);
        console.log(`      reduced ${route.path}: reduce=${media.reduce} noPreference=${media.noPreference} scrollWidth=${ov.scrollWidth} innerWidth=${ov.innerWidth} newPageErrors=${newErrors.length}`);
        if (problems.length) throw new Error(`Reduced motion issues (${problems.length}):\n` + problems.join('\n'));
      });
    });
  }
}

// ==== RUNNER ====
(async () => {
  const server = spawn(
    process.execPath,
    [path.resolve(__dirname, '../node_modules/astro/astro.js'), 'dev', '--port', String(PORT), '--host', '127.0.0.1'],
    { cwd: path.resolve(__dirname, '..'), stdio: 'pipe', windowsHide: true },
  );

  let serverLogs = '';
  server.stdout.on('data', (d) => (serverLogs += d.toString()));
  server.stderr.on('data', (d) => (serverLogs += d.toString()));

  let fatal = null;
  try {
    await waitForServer(BASE + '/');
    browser = await chromium.launch({ channel: 'chrome' });

    await testHttpAndHome();
    await testHomeSettingsShift();
    await testHomeDrawerShift();
    await testLearnTabsShift();
    await testQuizShift();
    await testReaderShift();
    await testReaderFunctional();
    await testFsrsAndLapse();
    await testCorruptStorage();
    await testWritingPad();
    await testNetworkFunctional();
    await testAccessibility();
    await testReducedMotion();

    await step('Zero pageerror across whole verification run', async () => {
      assert.equal(pageErrors.length, 0, `expected zero pageerror across whole run, got ${pageErrors.length}: ${JSON.stringify(pageErrors)}`);
      console.log('      pageErrors=0');
    });
  } catch (err) {
    fatal = err;
    console.error('FATAL: ' + (err && err.stack ? err.stack : String(err)));
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (server && server.pid) {
      if (process.platform === 'win32') {
        spawnSync('taskkill', ['/pid', String(server.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
      } else {
        server.kill('SIGTERM');
      }
    }
  }

  const failed = Boolean(fatal) || failures.length > 0;
  if (failed) {
    console.log('--- server logs (tail) ---');
    console.log(serverLogs.slice(-8000));
  }
  console.log('');
  console.log(`SUMMARY: ${passCount} passed, ${failures.length} failed${fatal ? ' (FATAL)' : ''}`);
  if (fatal) console.log(`FATAL: ${fatal.stack || fatal.message || fatal}`);
  for (const failure of failures) {
    const firstLine = String(failure.error.message || failure.error).split('\n')[0];
    console.log(`  FAILED: ${failure.name} :: ${firstLine}`);
  }
  if (pageErrors.length) {
    console.log(`  PAGE ERRORS (${pageErrors.length}): ${JSON.stringify(pageErrors)}`);
  }
  process.exitCode = failed ? 1 : 0;
})();
