import { getWord, bumpLookup, saveFromLookup, getSettings } from './lib/store.js';

// 同じ単語・同じ文脈の翻訳は使い回して DeepL の文字数を節約する
// （service worker が止まると消えるが、それで問題ない）
const cache = new Map();

chrome.runtime.onInstalled.addListener((details) => {
  chrome.contextMenus.create({
    id: 'ra-lookup',
    title: '「%s」を調べる',
    contexts: ['selection'],
  });
  if (details.reason === 'install') chrome.runtime.openOptionsPage();
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === 'ra-lookup' && tab?.id != null) {
    chrome.tabs.sendMessage(tab.id, { type: 'lookup-selection', text: info.selectionText || '' }).catch(() => {});
  }
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  handle(msg)
    .then((r) => sendResponse({ ok: true, ...r }))
    .catch((e) => sendResponse({ ok: false, error: e.message || String(e) }));
  return true; // 非同期で応答する
});

async function handle(msg) {
  switch (msg?.type) {
    case 'lookup': {
      const existing = await getWord(msg.word);
      if (existing) {
        // 保存済みの単語は保存した意味を出す（DeepL はボタンを押したときだけ呼ぶ）
        const saved = await bumpLookup(msg.word);
        return { saved };
      }
      try {
        const translation = await translate(msg.word, msg.context);
        return { saved: null, translation };
      } catch (e) {
        return { saved: null, translation: '', translateError: e.message };
      }
    }
    case 'translate':
      return { translation: await translate(msg.text, msg.context) };
    case 'save':
      return { entry: await saveFromLookup(msg) };
    case 'test-key':
      return { usage: await usage(msg.key) };
    case 'open-page':
      if (msg.page === 'options') await chrome.runtime.openOptionsPage();
      else await chrome.tabs.create({ url: chrome.runtime.getURL(msg.page) });
      return {};
    default:
      throw new Error('不明なメッセージです: ' + msg?.type);
  }
}

function endpoint(key) {
  // 無料プランのキーは末尾が ":fx"
  return key.endsWith(':fx') ? 'https://api-free.deepl.com' : 'https://api.deepl.com';
}

function deeplError(status) {
  const map = {
    400: 'リクエストの形式が正しくありません (400)',
    403: 'DeepL APIキーが正しくありません (403)',
    429: 'リクエストが多すぎます。少し待ってから試してください (429)',
    456: '今月の文字数上限に達しました (456)',
  };
  return new Error(map[status] || `DeepL エラー (${status})`);
}

async function translate(text, context) {
  const key = (await getSettings()).deeplKey.trim();
  if (!key) throw new Error('NO_KEY');
  const cacheKey = text + '\u0000' + (context || '');
  if (cache.has(cacheKey)) return cache.get(cacheKey);

  const body = { text: [text], source_lang: 'EN', target_lang: 'JA' };
  // context を渡すと、その文での意味に合った訳が返りやすくなる（context の文字数は課金されない）
  if (context && context !== text) body.context = context;

  const res = await fetch(endpoint(key) + '/v2/translate', {
    method: 'POST',
    headers: {
      Authorization: 'DeepL-Auth-Key ' + key,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw deeplError(res.status);
  const data = await res.json();
  const out = data.translations?.[0]?.text ?? '';
  cache.set(cacheKey, out);
  return out;
}

async function usage(keyArg) {
  const key = (keyArg ?? (await getSettings()).deeplKey).trim();
  if (!key) throw new Error('APIキーが入力されていません');
  const res = await fetch(endpoint(key) + '/v2/usage', {
    headers: { Authorization: 'DeepL-Auth-Key ' + key },
  });
  if (!res.ok) throw deeplError(res.status);
  return res.json();
}
