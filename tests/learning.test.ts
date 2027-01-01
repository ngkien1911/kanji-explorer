import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import type { IndexPayload, KanjiDetail, LexSearchTuple } from '../src/lib/types.ts';
import type { PhoneticFamilyTuple, SimilarPayload } from '../src/lib/learn/types.ts';
import {
  computeStrokeDiffChips, getFamiliesForChar, getLookalikesForChar,
  loadPhoneticFamilies, loadSimilarData,
} from '../src/lib/learn/data.ts';
import {
  createNewCard, DAY_MS, formatIntervalVi, MINUTE_MS, previewIntervals, reviewCard,
} from '../src/lib/learn/fsrs.ts';
import {
  analyzeJapaneseText, buildReaderIndex, computeVocabUnlocks,
} from '../src/lib/learn/reader.ts';
import { STARTER_PACKS, SAMPLE_PASSAGES } from '../src/lib/learn/starters.ts';
import {
  matchStroke, polylineLength, resamplePolyline, sampleSvgPathD, sampleSvgPathElement,
} from '../src/lib/learn/strokes.ts';

// Vite resolves search.ts's existing extensionless import. Limit Node's equivalent
// resolution to this dependency, and remove the hook as soon as quiz.ts is loaded.
const hook = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === './vocabulary' && context.parentURL?.endsWith('/lib/search.ts')) {
      return next('./vocabulary.ts', context);
    }
    return next(specifier, context);
  },
});
const { checkReadingAnswer, normalizeReadingInput, selectContextWord, shouldSuggestWriting } =
  await import('../src/lib/learn/quiz.ts').finally(() => hook.deregister());

const dataDir = new URL('../public/data/', import.meta.url);
const data = (file: string) => readFileSync(new URL(file, dataDir));
const json = <T>(file: string): T => JSON.parse(data(file).toString());
const { kanji } = json<IndexPayload>('index.json');
const byChar = new Map(kanji.map(k => [k.k, k]));
const similar = json<SimilarPayload>('learn/similar.json');
const details = new Map<string, KanjiDetail>();
for (const file of readdirSync(new URL('chunks/', dataDir))) {
  for (const [char, detail] of Object.entries(json<Record<string, KanjiDetail>>('chunks/' + file))) {
    details.set(char, detail);
  }
}

test('phonetic families retain all members and count each reading once per kanji', () => {
  const families = json<PhoneticFamilyTuple[]>('learn/families.json');
  const { exact } = json<{ exact: Record<string, string> }>('components-meta.json');
  assert.ok(data('learn/families.json').length < 5000);
  assert.equal(families.length, 78);
  for (const [id, on, chars, count] of families) {
    const members = [...chars];
    assert.deepEqual(members.toSorted(), [...exact[id]].toSorted());
    const matches = members.filter(ch => byChar.get(ch)!.o.some(r => r.replace(/[-.]/g, '') === on));
    assert.equal(matches.length, count);
    assert.ok(count >= 3 && count / members.length >= 0.6 && members.length <= 45);
  }
});

test('similarity bundle is compact, with up to six distinct supported neighbors', t => {
  const raw = data('learn/similar.json');
  const compressed = gzipSync(raw, { level: 9 });
  t.diagnostic(raw.length + ' bytes raw, ' + compressed.length + ' bytes gzip');
  assert.equal(raw.toString(), JSON.stringify(similar));
  // The six-neighbor dataset exceeds 40 KB raw. Guard both its raw and transfer sizes.
  assert.ok(raw.length < 60_000 && compressed.length < 40_000);
  for (const [char, neighbors] of Object.entries(similar.pairs)) {
    const chars = [...neighbors];
    assert.ok(byChar.has(char) && chars.length > 0 && chars.length <= 6);
    assert.equal(new Set(chars).size, chars.length);
    assert.ok(chars.every(other => other !== char && byChar.has(other)));
  }
  const curated = JSON.parse(readFileSync(new URL('../scripts/confusables-overrides.json', import.meta.url), 'utf8'));
  for (const [a, b] of curated.pairs) {
    assert.ok(similar.pairs[a].includes(b) && similar.pairs[b].includes(a));
  }
  for (const [key, overrides] of Object.entries(similar.overrides)) {
    key.split('|').forEach((ch, i) => {
      assert.ok(overrides[i].every(n => Number.isInteger(n) && n >= 1 && n <= byChar.get(ch)!.n));
    });
  }
});

test('learning bundles retry after failure and share pending requests', async t => {
  const calls = new Set<string>();
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (calls.has(url)) return Response.json(json(url.slice('/data/'.length)));
    calls.add(url);
    return new Response(null, { status: 503 });
  });
  await assert.rejects(loadPhoneticFamilies());
  await assert.rejects(loadSimilarData());
  assert.equal(loadPhoneticFamilies(), loadPhoneticFamilies());
  assert.equal(loadSimilarData(), loadSimilarData());
  const families = getFamiliesForChar('清', await loadPhoneticFamilies());
  assert.ok(families.some(f => f.on === 'セイ' && f.ratio === f.matchCount / f.totalCount));
  assert.equal(getLookalikesForChar('未', await loadSimilarData())[0], '末');
  assert.deepEqual(getLookalikesForChar('未', null), []);
});

test('starter packs contain ten supported kanji each and passages have translations', () => {
  assert.equal(STARTER_PACKS.length, 3);
  for (const pack of STARTER_PACKS) {
    assert.equal(new Set(pack.chars).size, 10);
    assert.ok([...pack.chars].every(char => byChar.has(char)));
  }
  assert.deepEqual(SAMPLE_PASSAGES.map(p => p.level), ['N5', 'N4', 'N3']);
  assert.ok(SAMPLE_PASSAGES.every(p => p.translation && p.text.includes('。')));
});

test('stroke differences use directed overrides and named components', () => {
  const diff = (a: string, b: string) =>
    computeStrokeDiffChips(a, details.get(a)!, b, details.get(b)!, similar.overrides);
  assert.deepEqual(diff('未', '末').diffA?.ids, [1, 2]);
  assert.deepEqual(diff('末', '未').diffB?.ids, [1, 2]);
  assert.deepEqual(diff('目', '日').diffA?.ids, [3, 4]);
  assert.deepEqual(diff('目', '日').diffB?.ids, [3]);
  const { diffA, diffB, sharedLabels } = diff('清', '晴');
  assert.equal(diffA?.name, '氵');
  assert.equal(diffB?.name, '日');
  assert.deepEqual(sharedLabels, ['青']);
});

const now = Date.UTC(2026, 0, 1);
const fresh = createNewCard(now);
const good = reviewCard(fresh, 3, now);

test('FSRS initializes each grade and previews intervals without mutating cards', () => {
  const cards = ([1, 2, 3, 4] as const).map(g => reviewCard(fresh, g, now));
  assert.deepEqual(cards.map(c => c.stability), [0.40255, 1.18385, 3.173, 15.69105]);
  cards.forEach((c, i) => assert.equal(c.difficulty, 7.1949 - Math.exp(0.5345 * i) + 1));
  assert.ok(cards[0].difficulty > cards[3].difficulty);
  assert.equal(cards[0].state, 'learning');
  assert.equal(cards[0].lapses, 0);
  assert.equal(cards[3].status, 'known');
  assert.equal(cards[2].status, 'learning');
  assert.deepEqual(previewIntervals(fresh, now), {
    1: 10 * MINUTE_MS, 2: DAY_MS, 3: 3 * DAY_MS, 4: 16 * DAY_MS,
  });
  assert.deepEqual(fresh, createNewCard(now));
});

test('FSRS uses whole elapsed days and grade modifiers for recall', () => {
  const at = now + 3.5 * DAY_MS;
  const { stability: s, difficulty: d } = good;
  const r = (1 + 19 / 81 * (3 / s)) ** -0.5;
  const growth = Math.exp(1.54575) * (11 - d) * s ** -0.1192 * Math.expm1(1.01925 * (1 - r));
  for (const grade of [2, 3, 4] as const) {
    const card = reviewCard(good, grade, at);
    const modifier = grade === 2 ? 0.2315 : grade === 4 ? 2.9898 : 1;
    assert.equal(card.stability, s * (1 + growth * modifier));
    assert.ok(card.stability > s);
    assert.equal(card.due, at + Math.round(card.stability) * DAY_MS);
    assert.equal(card.lastReview, at);
    assert.equal(card.updatedAt, at);
    assert.equal(card.reps, 2);
  }
  const easy = reviewCard(good, 4, at);
  assert.ok(easy.difficulty < d);
  assert.equal(easy.status, 'known');
});

test('FSRS counts lapses only from review and updates stability on same-day retries', () => {
  const again = reviewCard(good, 1, good.due);
  assert.ok(again.difficulty > good.difficulty);
  assert.ok(again.stability < good.stability);
  assert.equal(again.state, 'relearning');
  assert.equal(again.due, good.due + 10 * MINUTE_MS);
  assert.equal(again.lapses, 1);
  const retry = reviewCard(again, 1, again.due);
  assert.equal(retry.lapses, 1);
  assert.equal(retry.state, 'learning');
  assert.equal(retry.stability, again.stability * Math.exp(0.51655 * (-2 + 0.6621)));
  assert.equal(reviewCard({ ...retry, stability: 0.01 }, 1, retry.due).stability, 0.01);
  assert.equal(reviewCard(good, 3, now + DAY_MS - 1).stability, good.stability * Math.exp(0.51655 * 0.6621));
});

test('Vietnamese intervals switch units at the specified boundaries', () => {
  assert.deepEqual([0, 60 * MINUTE_MS, DAY_MS, 14 * DAY_MS, 60 * DAY_MS, 365 * DAY_MS, 548 * DAY_MS]
    .map(formatIntervalVi), ['1 phút', '1 giờ', '1 ngày', '2 tuần', '2 tháng', '1 năm', '1.5 năm']);
});

test('quiz normalizes kana, romaji, apostrophes and full-width input, requiring exact answers', () => {
  for (const raw of ['gakusei', ' ＧＡＫＵＳＥＩ ', 'ガクセイ', 'がくせい', 'がく・せ.い']) {
    assert.equal(normalizeReadingInput(raw), 'がくせい');
  }
  assert.equal(normalizeReadingInput('mizu'), 'みず');
  assert.equal(normalizeReadingInput('konnichiwa'), 'こんにちわ');
  assert.equal(normalizeReadingInput("shin'you"), 'しんよう');
  const item = selectContextWord(byChar.get('水')!, null, new Set());
  assert.equal(item.isStandalone, true);
  assert.ok(checkReadingAnswer('mizu', item));
  assert.ok(!checkReadingAnswer('mi', item) && !checkReadingAnswer('', item));
  assert.ok(shouldSuggestWriting(null, 1) && shouldSuggestWriting({ ...good, lapses: 2 }, 3));
  assert.ok(!shouldSuggestWriting(good, 3));
});

test('context prioritizes fewer unknown kanji, then tag, Vietnamese and curated order', () => {
  const detail: KanjiDetail = { ...details.get('学')!, words: [
    [0, null, '学生', 'がくせい', 'Học sinh', true, ''],
    [1, null, '学校', 'がっこう', 'Trường', true, 'Hiếm'],
    [2, null, '学校', 'がっこう', 'School', false, ''],
    [3, null, '学校', 'がっこう', 'Trường học', true, ''],
    [4, null, '学校', 'がっこう', 'Trường', true, ''],
  ] };
  const item = selectContextWord(byChar.get('学')!, detail, new Set(['校']));
  assert.equal(item.meaning, 'Trường học');
  assert.ok(checkReadingAnswer('gakkou', item));
  assert.ok(!checkReadingAnswer('gaku', item));
  assert.equal(selectContextWord(byChar.get('学')!, detail, new Set()).word, '学生');
});

test('arc-length sampling handles repeated points, implicit commands and closed paths', () => {
  assert.deepEqual(resamplePolyline([{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 8, y: 0 }], 3),
    [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 8, y: 0 }]);
  assert.deepEqual(sampleSvgPathD('m1 1 2 0 v2 H1 z', 5), sampleSvgPathD('M1,1L3 1V3h-2Z', 5));
  const cubic = 'M0 0 C0 10 10 10 10 0 S20 -10 20 0';
  assert.deepEqual(sampleSvgPathD(cubic), sampleSvgPathD('M0 0c0 10 10 10 10 0s10-10 10 0'));
  assert.deepEqual(sampleSvgPathD(cubic), sampleSvgPathD('M0 0C0 10 10 10 10 0 10 -10 20 -10 20 0'));
  const el = { getAttribute: () => cubic } as unknown as SVGPathElement;
  assert.deepEqual(sampleSvgPathElement(el), sampleSvgPathD(cubic));
});

test('all shipped KanjiVG strokes yield 24 finite samples with positive length', () => {
  for (const detail of details.values()) {
    for (const d of detail.paths) {
      const points = sampleSvgPathD(d);
      assert.equal(points.length, 24);
      const length = polylineLength(points);
      assert.ok(Number.isFinite(length) && length > 0, d);
    }
  }
});

test('stroke matching accepts offsets and touch tolerance, rejecting taps, reversals and detours', () => {
  const ref = sampleSvgPathD('M20 30H80');
  const offset = (dy: number) => ref.map(({ x, y }) => ({ x, y: y + dy }));
  assert.deepEqual(matchStroke(ref, ref), { ok: true, score: 1 });
  assert.ok(matchStroke(offset(3), ref).ok);
  assert.equal(matchStroke(offset(10), ref).reason, 'distance');
  assert.ok(matchStroke(offset(10), ref, true).ok);
  assert.equal(matchStroke(ref.toReversed(), ref).reason, 'start');
  const short = sampleSvgPathD('M10 10 H20');
  assert.equal(matchStroke(short.toReversed(), short).reason, 'direction');
  assert.equal(matchStroke(ref.slice(0, 2), ref).reason, 'tap');
  assert.equal(matchStroke(sampleSvgPathD('M20 30H50'), ref).reason, 'end');
  assert.equal(matchStroke(sampleSvgPathD('M20 30H85H15H80'), ref).reason, 'length');
});

test('N5 unlocks against the complete lexicon use distinct unified ideographs', () => {
  const lex = json<LexSearchTuple[]>('lex-search.json');
  const known = new Set(kanji.filter(k => k.l === 5).map(k => k.k));
  const result = computeVocabUnlocks(buildReaderIndex(lex), lex, known);
  assert.equal(result.knownTotal, 354);
  assert.equal(result.iPlusOneTotal, 4091);
  assert.equal(result.knownWords.length, 120);
  assert.equal(result.iPlusOneWords.length, 120);
  assert.ok(result.knownWords.every(item => item.missingChar === null));
  assert.ok(result.iPlusOneWords.every(item => item.missingChar && !known.has(item.missingChar)));
});

test('reader preserves punctuation, greedily picks the first longest homograph, and deduplicates Han', () => {
  const lex: LexSearchTuple[] = [
    ['日', 'ひ', 'Ngày', true, 'N5', '', []],
    ['日本', 'にほん', 'Nhật Bản', true, 'N5', '', []],
    ['日本', 'にっぽん', 'Nhật Bản', true, 'N5', '', []],
    ['人人', 'ひとびと', 'Mọi người', true, null, '', []],
    ['は', 'は', '', false, null, '', []],
  ];
  const idx = buildReaderIndex(lex);
  assert.deepEqual(idx.bySurface.get('日本'), [1, 2]);
  assert.equal(computeVocabUnlocks(idx, lex, new Set()).iPlusOneTotal, 2);
  const text = '日本は、人。\n人人！𠮟🙂';
  const result = analyzeJapaneseText(text, byChar, idx, lex,
    ch => ch === '日' ? 'known' : ch === '本' ? 'learning' : 'unseen');
  assert.equal(result.tokens.map(t => t.text).join(''), text);
  assert.equal(result.tokens[0].reading, 'にほん');
  assert.equal(result.tokens[1].isWord, true);
  assert.equal(result.totalKanjiInstances, 6);
  assert.equal(result.uniqueKanji, 4);
  assert.equal(result.knownUniqueCount, 1);
  assert.equal(result.learningUniqueCount, 1);
  assert.equal(result.coveragePct, 25);
  assert.deepEqual(result.unknownChars, ['人', '𠮟']);
  assert.equal(analyzeJapaneseText('かな', byChar, idx, lex, () => 'unseen').coveragePct, 100);
  const unsupported = analyzeJapaneseText('曰', byChar, idx, lex, () => 'known');
  assert.deepEqual(unsupported.unknownChars, []);
  assert.equal(unsupported.tokens[0].chars[0].status, 'unsupported');
});

test('Svelte progress validates backups, persists changes and survives storage failures', async t => {
  // Compile the rune module in memory using the same installed compilers as the app.
  const { compileModule } = await import('svelte/compiler');
  const { transpileModule, ModuleKind, ScriptTarget } = await import('typescript');
  const progressURL = new URL('../src/lib/learn/progress.svelte.ts', import.meta.url);
  const loader = registerHooks({
    load(url, context, next) {
      if (url !== progressURL.href) return next(url, context);
      const { outputText } = transpileModule(readFileSync(progressURL, 'utf8'), {
        compilerOptions: { module: ModuleKind.ESNext, target: ScriptTarget.ESNext },
      });
      const { js } = compileModule(outputText, { filename: 'progress.svelte.ts', generate: 'client' });
      return { format: 'module', shortCircuit: true, source: js.code };
    },
  });
  const { learnProgress: store } = await import('../src/lib/learn/progress.svelte.ts')
    .finally(() => loader.deregister());
  t.mock.method(Date, 'now', () => now + DAY_MS);
  store.init();
  assert.equal(store.initialized, false);

  const saved = new Map([['ke_learn_v1', '{bad json']]);
  let full = false;
  let writes = 0;
  const browser = Object.assign(new EventTarget(), {
    localStorage: {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem(key: string, value: string) {
        writes++;
        if (full) throw new DOMException('Full', 'QuotaExceededError');
        saved.set(key, value);
      },
    },
  });
  Object.defineProperty(globalThis, 'window', { value: browser, configurable: true });
  t.after(() => {
    store.destroy();
    Reflect.deleteProperty(globalThis, 'window');
  });
  store.init();
  store.init();
  assert.equal(store.trackedCount, 0);
  assert.ok(store.storageError);
  assert.equal(store.enrollMany(['日', '日', '本', '日本'], now), 2);
  assert.equal(saved.get('ke_learn_due'), '2');
  assert.equal(saved.get('ke_learn_v1'), store.exportJSON());
  assert.equal(store.storageError, '');
  assert.equal(store.submitReview('日', 1, now).reps, 1);
  assert.deepEqual(store.dueChars, ['本', '日']);
  assert.equal(store.cycleStatus('本'), 'known');
  assert.equal(store.getCard('本')?.stability, 30);
  assert.ok(store.knownSet.has('本'));
  assert.equal(saved.get('ke_learn_due'), '1');
  assert.equal(store.cycleStatus('本'), 'unseen');
  assert.equal(store.getCard('本'), null);
  store.setNote('水', '  ');
  assert.equal(store.getCard('水'), null);
  store.setNote('水', '  ' + 'あ'.repeat(300));
  assert.equal(store.getCard('水')?.note?.length, 240);
  assert.ok(store.learningSet.has('水'));
  store.setShowDots(false);
  assert.equal(saved.get('ke_learn_show_dots'), '0');

  const backup = (cards: object) => JSON.stringify({ version: 1, cards });
  assert.ok(!store.importJSON('not json').ok);
  assert.ok(!store.importJSON(backup([])).ok);
  assert.ok(!store.importJSON('{"version":2,"cards":{}}').ok);
  const result = store.importJSON(backup({
    日: { ...good, updatedAt: now + 1, note: '  mới  ' },
    水: good, 本: { ...good, difficulty: 11 }, 国: { ...good, status: 'invalid' },
    𠮟: good, 火: good, 日本: good, 月: { ...good, reps: -1 },
  }), new Set(['日', '水', '本', '国', '𠮟', '日本', '月']));
  assert.deepEqual(result, { ok: true, imported: 2, skipped: 6 });
  assert.equal(store.getCard('日')?.note, 'mới');
  assert.equal(store.getCard('水')?.note?.length, 240);
  assert.equal(store.getStatus('𠮟'), 'learning');

  const previousWrites = writes;
  const remote = () => browser.dispatchEvent(Object.assign(new Event('storage'), {
    key: 'ke_learn_v1', newValue: backup({ 月: good }),
  }));
  remote();
  assert.equal(store.trackedCount, 1);
  assert.equal(store.getStatus('月'), 'learning');
  assert.equal(writes, previousWrites);
  full = true;
  store.setStatus('火', 'known');
  assert.ok(store.storageError);
  assert.equal(store.getStatus('火'), 'known');
  store.destroy();
  remote();
  assert.equal(store.getStatus('火'), 'known');
});
