// 単語データと設定の保存処理（background と各拡張ページで共有）
// 単語は 1 語 = 1 キー（"w:<小文字の単語>"）で chrome.storage.local に保存する。
// 1 つの大きなオブジェクトにまとめないことで、同時に更新しても上書きし合わないようにしている。

const WORD_PREFIX = 'w:';
const SETTINGS_KEY = 'settings';
const MAX_CONTEXTS = 5;

export const DEFAULT_SETTINGS = {
  deeplKey: '',
  autoLookupOnDblClick: true,
  showButtonOnSelect: true,
  cardTransparency: 30, // 保存ウィンドウ（訳を表示するカード）の背景の透明度 %（0〜90）
  cardPosition: 'near', // 保存ウィンドウの表示位置：'near'（選択した語の近く）/ 'right'（画面の右端に固定）
  searchSuffix: 'meaning', // 「〇〇 meaning を検索」リンクで語の後ろに付ける言葉：'meaning' / '意味'
};

export function normalize(word) {
  return String(word ?? '')
    .trim()
    .replace(/’/g, "'")
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

export function keyOf(word) {
  return WORD_PREFIX + normalize(word);
}

function emptyStats() {
  return { correct: 0, wrong: 0, streak: 0, lastTested: null, lastResult: null };
}

export function createEntry({ word, meaning = '', note = '' }) {
  const now = Date.now();
  return {
    word: String(word).trim(),
    meaning: String(meaning ?? '').trim(),
    note,
    contexts: [],
    addedAt: now,
    updatedAt: now,
    lookupCount: 1,
    lastLookedUp: now,
    stats: emptyStats(),
  };
}

// インポートしたデータや古いデータの欠けている項目を補う
export function normalizeEntry(e) {
  if (!e || typeof e.word !== 'string' || !e.word.trim()) return null;
  const now = Date.now();
  return {
    word: e.word.trim(),
    meaning: String(e.meaning ?? ''),
    note: String(e.note ?? ''),
    contexts: Array.isArray(e.contexts)
      ? e.contexts
          .filter((c) => c && c.sentence)
          .map((c) => ({
            sentence: String(c.sentence),
            url: String(c.url ?? ''),
            title: String(c.title ?? ''),
            addedAt: Number(c.addedAt) || now,
          }))
      : [],
    addedAt: Number(e.addedAt) || now,
    updatedAt: Number(e.updatedAt) || now,
    lookupCount: Number(e.lookupCount) || 0,
    lastLookedUp: Number(e.lastLookedUp) || null,
    stats: { ...emptyStats(), ...(e.stats || {}) },
  };
}

export async function getWord(word) {
  const k = keyOf(word);
  const r = await chrome.storage.local.get(k);
  return r[k] || null;
}

export async function getAllWords() {
  const all = await chrome.storage.local.get(null);
  return Object.entries(all)
    .filter(([k]) => k.startsWith(WORD_PREFIX))
    .map(([, v]) => v);
}

export async function putWord(entry) {
  entry.updatedAt = Date.now();
  await chrome.storage.local.set({ [keyOf(entry.word)]: entry });
  return entry;
}

export async function deleteWord(word) {
  await chrome.storage.local.remove(keyOf(word));
}

// 見出し語を変えたときは古いキーを消してから保存する
export async function renameWord(oldWord, entry) {
  if (normalize(oldWord) !== normalize(entry.word)) await deleteWord(oldWord);
  return putWord(entry);
}

export function addContext(entry, ctx) {
  if (!ctx || !ctx.sentence) return entry;
  const sentence = ctx.sentence.trim();
  if (!sentence) return entry;
  entry.contexts = entry.contexts || [];
  if (entry.contexts.some((c) => c.sentence === sentence)) return entry;
  entry.contexts.unshift({
    sentence,
    url: ctx.url || '',
    title: ctx.title || '',
    addedAt: Date.now(),
  });
  entry.contexts = entry.contexts.slice(0, MAX_CONTEXTS);
  return entry;
}

// ページ上のポップアップから保存（新規なら作成、既存なら意味と文脈を更新）
export async function saveFromLookup({ word, meaning, context }) {
  let entry = await getWord(word);
  if (!entry) {
    entry = createEntry({ word, meaning });
  } else if (meaning != null && String(meaning).trim() !== '') {
    entry.meaning = String(meaning).trim();
  }
  addContext(entry, context);
  return putWord(entry);
}

// 保存済みの単語をもう一度調べたら回数を増やす（覚えていないサインとしてテストで出やすくなる）
export async function bumpLookup(word) {
  const e = await getWord(word);
  if (!e) return null;
  e.lookupCount = (e.lookupCount || 0) + 1;
  e.lastLookedUp = Date.now();
  return putWord(e);
}

export async function recordResult(word, correct) {
  const e = await getWord(word);
  if (!e) return null;
  const s = (e.stats = { ...emptyStats(), ...(e.stats || {}) });
  if (correct) {
    s.correct += 1;
    s.streak = (s.streak || 0) + 1;
  } else {
    s.wrong += 1;
    s.streak = 0;
  }
  s.lastTested = Date.now();
  s.lastResult = correct ? 'correct' : 'wrong';
  return putWord(e);
}

export async function getSettings() {
  const r = await chrome.storage.local.get(SETTINGS_KEY);
  return { ...DEFAULT_SETTINGS, ...(r[SETTINGS_KEY] || {}) };
}

export async function saveSettings(patch) {
  const next = { ...(await getSettings()), ...patch };
  await chrome.storage.local.set({ [SETTINGS_KEY]: next });
  return next;
}

// 苦手判定：一度でも間違えていて、正解数が誤答数以下か直近が不正解
export function isWeak(w) {
  const s = w.stats || {};
  return (s.wrong || 0) > 0 && ((s.wrong || 0) >= (s.correct || 0) || s.lastResult === 'wrong');
}
