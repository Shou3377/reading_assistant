import {
  getAllWords, getWord, putWord, deleteWord, renameWord, createEntry, normalizeEntry, normalize, isWeak, addContext, keyOf,
} from './lib/store.js';

const $ = (id) => document.getElementById(id);

// 出典リンク。パソコン内の PDF（file:）は拡張機能のページから直接開けないので、PDF ビューアで開く
function sourceHref(url) {
  return /^file:/i.test(url) ? chrome.runtime.getURL('pdfviewer.html') + '?file=' + encodeURIComponent(url) : url;
}

let words = [];
let editing = null; // { original: 元の単語 | null, entry }

function fmtDate(t) {
  if (!t) return '-';
  const d = new Date(t);
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
}

function el(tag, props = {}, ...children) {
  const e = document.createElement(tag);
  Object.assign(e, props);
  e.append(...children.filter((c) => c != null));
  return e;
}

async function load() {
  words = await getAllWords();
  render();
}

function errorRate(w) {
  const s = w.stats || {};
  const n = (s.correct || 0) + (s.wrong || 0);
  return n ? (s.wrong || 0) / n : -1;
}

function render() {
  const q = $('q').value.trim().toLowerCase();
  const filter = $('filter').value;
  const sort = $('sort').value;

  let list = words.filter((w) => {
    if (filter === 'weak' && !isWeak(w)) return false;
    if (filter === 'untested' && ((w.stats?.correct || 0) + (w.stats?.wrong || 0)) > 0) return false;
    if (filter === 'nomeaning' && w.meaning?.trim()) return false;
    if (!q) return true;
    return (
      w.word.toLowerCase().includes(q) ||
      (w.meaning || '').toLowerCase().includes(q) ||
      (w.note || '').toLowerCase().includes(q) ||
      (w.contexts || []).some((c) => c.sentence.toLowerCase().includes(q))
    );
  });

  const sorters = {
    added: (a, b) => b.addedAt - a.addedAt,
    weak: (a, b) => errorRate(b) - errorRate(a) || (b.stats?.wrong || 0) - (a.stats?.wrong || 0),
    lookup: (a, b) => (b.lookupCount || 0) - (a.lookupCount || 0),
    alpha: (a, b) => a.word.localeCompare(b.word, 'en', { sensitivity: 'base' }),
  };
  list.sort(sorters[sort]);

  $('summary').textContent = list.length === words.length ? `${words.length} 語` : `${list.length} / ${words.length} 語`;

  const container = $('list');
  container.replaceChildren();
  if (!list.length) {
    container.append(
      el('div', { className: 'empty' }, words.length ? '条件に合う単語がありません' : 'まだ単語がありません。英語のページで単語をダブルクリックして保存してみてください。')
    );
    return;
  }

  for (const w of list) {
    const s = w.stats || {};
    const tested = (s.correct || 0) + (s.wrong || 0);
    const editBtn = el('button', { textContent: '編集', onclick: () => openEditor(w) });
    const delBtn = el('button', {
      textContent: '削除',
      className: 'danger',
      onclick: async () => {
        if (confirm(`「${w.word}」を削除しますか？`)) await deleteWord(w.word);
      },
    });
    const ctx = w.contexts?.[0];
    const item = el(
      'div',
      { className: 'item' },
      el('div', { className: 'pair' }, el('div', { className: 'w', textContent: w.word }), el('div', { className: 'm', textContent: w.meaning || '（意味なし）' })),
      el('div', { className: 'acts' }, editBtn, delBtn),
      ctx ? el('div', { className: 'ctx' }, highlight(ctx.sentence, w.word), w.contexts.length > 1 ? ` (+${w.contexts.length - 1})` : null) : null,
      el(
        'div',
        { className: 'meta' },
        tested
          ? el('span', { className: 'tag ' + (isWeak(w) ? 'ng' : 'ok'), textContent: `○${s.correct || 0} ×${s.wrong || 0}` })
          : el('span', { className: 'tag', textContent: '未テスト' }),
        (w.lookupCount || 0) > 1 ? el('span', { className: 'tag', textContent: `検索 ${w.lookupCount} 回` }) : null,
        el('span', { textContent: `追加 ${fmtDate(w.addedAt)}` })
      )
    );
    container.append(item);
  }
}

function highlight(sentence, word) {
  const frag = document.createDocumentFragment();
  const esc = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`\\b${esc}\\w*`, 'gi');
  let last = 0;
  for (const m of sentence.matchAll(re)) {
    frag.append(sentence.slice(last, m.index), el('mark', { textContent: m[0] }));
    last = m.index + m[0].length;
  }
  frag.append(sentence.slice(last));
  return frag;
}

// ---- 追加・編集ダイアログ ----

const form = $('form');

function renderContexts() {
  const ul = $('ctx-list');
  ul.replaceChildren();
  const ctxs = editing.entry.contexts || [];
  $('ctx-field').hidden = !ctxs.length;
  ctxs.forEach((c, i) => {
    const li = el('li', {}, el('span', { textContent: c.sentence }));
    if (c.url) li.append(el('a', { href: sourceHref(c.url), target: '_blank', rel: 'noopener', textContent: '出典', title: c.title || c.url }));
    li.append(
      el('button', {
        type: 'button',
        className: 'link',
        textContent: '削除',
        onclick: () => {
          editing.entry.contexts.splice(i, 1);
          renderContexts();
        },
      })
    );
    ul.append(li);
  });
}

function renderStats() {
  const s = editing.entry.stats || {};
  $('stats-field').hidden = !editing.original;
  $('stats-text').textContent = `正解 ${s.correct || 0} 回・不正解 ${s.wrong || 0} 回・最終テスト ${fmtDate(s.lastTested)}`;
}

function openEditor(w) {
  editing = w
    ? { original: w.word, entry: structuredClone(w) }
    : { original: null, entry: createEntry({ word: '' }) };
  $('dlg-title').textContent = w ? '単語を編集' : '単語を追加';
  form.word.value = editing.entry.word;
  form.meaning.value = editing.entry.meaning || '';
  form.note.value = editing.entry.note || '';
  $('dlg-status').textContent = '';
  renderContexts();
  renderStats();
  $('dlg').showModal();
  (w ? form.meaning : form.word).focus();
}

$('reset-stats').addEventListener('click', () => {
  editing.entry.stats = { correct: 0, wrong: 0, streak: 0, lastTested: null, lastResult: null };
  renderStats();
});

$('cancel').addEventListener('click', () => $('dlg').close());

// 意味を DeepL で補完する。空ならそのまま入れ、書いてあれば次の行に足す（ボタンを押したときだけ呼ぶ）
$('fill-meaning').addEventListener('click', async () => {
  const btn = $('fill-meaning');
  const word = form.word.value.replace(/\s+/g, ' ').trim();
  if (!word) {
    $('dlg-status').textContent = '先に単語を入力してください';
    return form.word.focus();
  }
  btn.disabled = true;
  btn.textContent = '翻訳中…';
  $('dlg-status').textContent = '';
  try {
    const context = editing.entry.contexts?.[0]?.sentence || '';
    const res = await chrome.runtime.sendMessage({ type: 'translate', text: word, context });
    if (!res?.ok) {
      $('dlg-status').textContent =
        res?.error === 'NO_KEY' ? '設定画面で DeepL APIキーを入力してください' : res?.error || '翻訳できませんでした';
      return;
    }
    const tr = String(res.translation || '').trim();
    if (!tr) {
      $('dlg-status').textContent = '訳が返ってきませんでした';
      return;
    }
    const cur = form.meaning.value.trim();
    form.meaning.value = cur ? `${cur}\n${tr}` : tr;
    form.meaning.focus();
  } catch (e) {
    $('dlg-status').textContent = e.message || '翻訳できませんでした';
  } finally {
    btn.disabled = false;
    btn.textContent = 'DeepLで補完';
  }
});

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const word = form.word.value.replace(/\s+/g, ' ').trim();
  if (!word) {
    $('dlg-status').textContent = '単語を入力してください';
    return;
  }
  const renamed = !editing.original || normalize(editing.original) !== normalize(word);
  if (renamed && (await getWord(word))) {
    $('dlg-status').textContent = `「${word}」はすでに単語帳にあります`;
    return;
  }
  const entry = editing.entry;
  entry.word = word;
  entry.meaning = form.meaning.value.trim();
  entry.note = form.note.value.trim();
  if (editing.original) await renameWord(editing.original, entry);
  else await putWord(entry);
  $('dlg').close();
});

// ---- 書き出し・読み込み ----

function download(filename, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = el('a', { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function stamp() {
  const d = new Date();
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
}

function setIO(text, kind = '') {
  $('io-status').textContent = text;
  $('io-status').className = 'status ' + kind;
}

$('export-json').addEventListener('click', () => {
  const data = { app: 'reading-assistant', version: 1, exportedAt: new Date().toISOString(), words };
  download(`reading-assistant-${stamp()}.json`, JSON.stringify(data, null, 2), 'application/json');
});

$('export-csv').addEventListener('click', () => {
  // Excel などで数式として実行されないよう、= + - @ タブ CR で始まるセルは先頭に ' を付ける
  const q = (v) => {
    let s = String(v ?? '');
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return `"${s.replace(/"/g, '""')}"`;
  };
  const rows = [['word', 'meaning', 'context', 'note', 'correct', 'wrong', 'lookups', 'added'].join(',')];
  for (const w of words) {
    rows.push(
      [w.word, w.meaning, w.contexts?.[0]?.sentence, w.note, w.stats?.correct || 0, w.stats?.wrong || 0, w.lookupCount || 0, new Date(w.addedAt).toISOString()]
        .map(q)
        .join(',')
    );
  }
  // Excel で文字化けしないよう BOM を付ける
  download(`reading-assistant-${stamp()}.csv`, '﻿' + rows.join('\r\n'), 'text/csv');
});

$('import').addEventListener('click', () => $('import-file').click());

$('import-file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const json = JSON.parse(await file.text());
    const incoming = (Array.isArray(json) ? json : json.words || []).map(normalizeEntry).filter(Boolean);
    let added = 0;
    let updated = 0;
    for (const inc of incoming) {
      const cur = await getWord(inc.word);
      if (!cur) {
        await chrome.storage.local.set({ [keyOf(inc.word)]: inc });
        added++;
        continue;
      }
      // 新しい方を基準にして、文脈は両方を合わせる
      const base = (inc.updatedAt || 0) > (cur.updatedAt || 0) ? inc : cur;
      const other = base === inc ? cur : inc;
      for (const c of [...(other.contexts || [])].reverse()) addContext(base, c);
      base.lookupCount = Math.max(inc.lookupCount || 0, cur.lookupCount || 0);
      await putWord(base);
      updated++;
    }
    setIO(`読み込みました（追加 ${added} 語・更新 ${updated} 語）`, 'ok');
  } catch (err) {
    setIO('読み込めませんでした: ' + err.message, 'err');
  }
});

// ---- 起動 ----

for (const id of ['q', 'sort', 'filter']) $(id).addEventListener('input', render);
$('add').addEventListener('click', () => openEditor(null));

let reloadTimer;
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !Object.keys(changes).some((k) => k.startsWith('w:'))) return;
  clearTimeout(reloadTimer);
  reloadTimer = setTimeout(load, 100);
});

const params = new URLSearchParams(location.search);
if (params.get('filter')) $('filter').value = params.get('filter');
load();
