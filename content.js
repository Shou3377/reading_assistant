// 閲覧中のページで単語を調べるポップアップ
// ページ側の CSS と干渉しないよう Shadow DOM の中に UI を作る。
(() => {
  if (window.__readingAssistantLoaded) return;
  window.__readingAssistantLoaded = true;

  const settings = { autoLookupOnDblClick: true, showButtonOnSelect: true, cardTransparency: 30, cardPosition: 'near', searchSuffix: 'meaning' };
  try {
    chrome.storage.local.get('settings').then((r) => { Object.assign(settings, r.settings || {}); applyTransparency(); }, () => {});
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && changes.settings) {
        Object.assign(settings, changes.settings.newValue || {});
        applyTransparency();
        updateSearchLink();
      }
    });
  } catch {
    /* 拡張機能を再読み込みした直後は使えないことがある */
  }

  // 英単語〜8語程度のフレーズを対象にする（途中のカンマ・数字も可。先頭は英字）
  const WORD_RE = /^[A-Za-z][A-Za-z0-9'’\-]*(?:,? [A-Za-z0-9][A-Za-z0-9'’\-]*){0,7}$/;
  const MAX_PHRASE_LEN = 80;
  // 選択範囲の前後に付いてきた記号（引用符・括弧・句読点）
  const EDGE_PUNCT_RE = /^[\s"“”‘’'(\[\-]+|[\s"“”‘’'()\[\].,;:!?\-]+$/g;
  const CARD_WIDTH = 340;

  const CSS = `
    :host { all: initial; }
    * { box-sizing: border-box; }
    .wrap {
      --bg: #ffffff; --text: #1d1d1f; --muted: #6b6b70; --border: #e2e2df; --soft0: #f4f4f1;
      --accent: #2f6fde; --accent-text: #fff; --ok: #1f8a4c; --ng: #c7372f; --mark: #fff1a8;
      font: 14px/1.55 system-ui, -apple-system, "Segoe UI", "Hiragino Sans", "Yu Gothic UI", Meiryo, sans-serif;
      color: var(--text);
      --alpha: .7; /* 保存ウィンドウの不透明度（設定の「透明度」から計算） */
      --soft: color-mix(in srgb, var(--soft0) calc(var(--alpha) * 100%), transparent);
    }
    @media (prefers-color-scheme: dark) {
      .wrap {
        --bg: #26262a; --text: #ececee; --muted: #c9c9cf; --border: #3a3a40; --soft0: #2f2f34;
        --accent: #6c9cf0; --accent-text: #0d1320; --ok: #5fc48a; --ng: #f07a72; --mark: #5a4c12;
      }
    }
    [hidden] { display: none !important; }
    .trigger {
      position: absolute; width: 28px; height: 28px; border-radius: 14px;
      border: 1px solid var(--border); background: var(--accent); color: var(--accent-text);
      font-family: inherit; font-size: 13px; font-weight: 600; line-height: 1; cursor: pointer;
      box-shadow: 0 2px 8px rgba(0,0,0,.18); padding: 0;
    }
    .card {
      position: absolute; width: ${CARD_WIDTH}px; max-width: calc(100vw - 16px);
      background: color-mix(in srgb, var(--bg) calc(var(--alpha) * 100%), transparent);
      color: var(--text); border: 1px solid var(--border);
      border-radius: 12px; box-shadow: 0 10px 30px rgba(0,0,0,.18), 0 2px 6px rgba(0,0,0,.08);
      padding: 12px 14px 12px;
    }
    .card.docked { position: fixed; overflow: auto; }
    .head { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; }
    .word {
      flex: 1; min-width: 0; font-family: inherit; font-size: 18px; font-weight: 600; line-height: 1.3; color: var(--text);
      background: transparent; border: 1px solid transparent; border-radius: 6px; padding: 2px 4px; margin-left: -5px;
    }
    .word:hover { border-color: var(--border); }
    .word:focus { outline: none; border-color: var(--accent); background: var(--soft); }
    .badge { font-size: 11px; color: var(--muted); background: var(--soft); border-radius: 999px; padding: 2px 8px; white-space: nowrap; }
    .badge.saved { color: var(--ok); }
    .icon { border: 0; background: transparent; color: var(--muted); font-size: 18px; line-height: 1; cursor: pointer; padding: 2px 4px; border-radius: 6px; }
    .icon:hover { background: var(--soft); color: var(--text); }
    .label { display: block; font-size: 11px; color: var(--muted); margin: 8px 0 3px; letter-spacing: .02em; }
    .tr { font-size: 15px; min-height: 22px; }
    .tr .err { color: var(--ng); font-size: 13px; }
    .meaning {
      width: 100%; resize: vertical; min-height: 40px; font-family: inherit; font-size: 14px; line-height: 1.5; color: var(--text);
      background: var(--soft); border: 1px solid var(--border); border-radius: 8px; padding: 6px 8px;
    }
    .meaning:focus { outline: none; border-color: var(--accent); }
    .ctx { font-size: 13px; color: var(--muted); background: var(--soft); border-radius: 8px; padding: 6px 8px; max-height: 96px; overflow: auto; }
    .ctx mark { background: var(--mark); color: var(--text); border-radius: 3px; padding: 0 1px; }
    .ctx-tr { font-size: 13px; margin-top: 4px; padding: 0 2px; }
    .link { border: 0; background: none; color: var(--accent); cursor: pointer; font-family: inherit; font-size: 11px; padding: 0 0 0 6px; }
    a.link { text-decoration: none; }
    .search { float: right; }
    .link:hover { text-decoration: underline; }
    .msg { font-size: 12px; margin-top: 8px; color: var(--muted); }
    .msg.ok { color: var(--ok); }
    .msg.err { color: var(--ng); }
    .actions { display: flex; gap: 6px; margin-top: 10px; }
    .actions button { font-family: inherit; font-size: 13px; line-height: 1; border-radius: 8px; padding: 8px 12px; cursor: pointer; }
    .primary { background: var(--accent); color: var(--accent-text); border: 1px solid var(--accent); font-weight: 600 !important; }
    .primary:disabled { opacity: .6; cursor: default; }
    .ghost { background: transparent; color: var(--text); border: 1px solid var(--border); }
    .ghost:hover { background: var(--soft); }
    .spacer { flex: 1; }
    .hint { font-size: 11px; color: var(--muted); align-self: center; }
  `;

  const CARD_HTML = `
    <div class="head">
      <input class="word" spellcheck="false" title="見出し語（running → run のように直してから保存できます）">
      <span class="badge"></span>
      <button class="icon close" title="閉じる (Esc)">×</button>
    </div>
    <div class="tr-wrap">
      <span class="label">DeepL訳 <button class="link tr-btn" hidden>DeepL訳を表示</button><a class="link search" target="_blank" rel="noopener noreferrer" title="DeepL訳がおかしいときに、英語の意味を Google で調べる"></a></span>
      <div class="tr"></div>
    </div>
    <label class="label">意味（保存する内容・編集できます）</label>
    <textarea class="meaning" rows="2" placeholder="意味を入力"></textarea>
    <div class="ctx-wrap">
      <span class="label">文脈 <button class="link ctx-tr-btn">文を訳す</button></span>
      <div class="ctx"></div>
      <div class="ctx-tr" hidden></div>
    </div>
    <div class="msg" hidden></div>
    <div class="actions">
      <button class="primary save">保存</button>
      <button class="ghost open-book">単語帳</button>
      <button class="ghost open-test">テスト</button>
      <span class="spacer"></span>
      <span class="hint">Enterで保存</span>
    </div>
  `;

  let host, root, triggerEl, cardEl, ui;
  let pending = null; // ボタン表示中の選択
  let current = null; // カードに表示中の単語
  let token = 0; // 古い応答を捨てるための番号

  // ---- 拡張機能内の PDF ビューア（pdf/viewer.js）に読み込まれたときの切り替え ----
  // ビューアは window.READING_ASSISTANT_EMBED = { container, source(node), tabId } を用意する。
  //   container: ページがスクロールする要素（UI はこの中に置き、座標もこの要素基準にする）
  //   source(node): 文脈として保存する出典 { url, title }（元の PDF の URL）
  // 普通の Web ページでは未定義なので、従来どおり window 基準で動く。
  const embed = () => window.READING_ASSISTANT_EMBED || null;

  // 表示領域（UI を置く座標系での位置とサイズ）と、画面座標からの変換量
  function view() {
    const c = embed()?.container;
    if (!c) {
      return { ox: scrollX, oy: scrollY, left: scrollX, top: scrollY, width: document.documentElement.clientWidth, height: innerHeight };
    }
    const r = c.getBoundingClientRect();
    return {
      ox: c.scrollLeft - r.left - c.clientLeft,
      oy: c.scrollTop - r.top - c.clientTop,
      left: c.scrollLeft,
      top: c.scrollTop,
      width: c.clientWidth,
      height: c.clientHeight,
    };
  }

  function toUIRect(rect) {
    const v = view();
    return { top: rect.top + v.oy, bottom: rect.bottom + v.oy, left: rect.left + v.ox, right: rect.right + v.ox };
  }

  function pageSource(node) {
    const e = embed();
    return e ? e.source(node) : { url: location.href, title: document.title };
  }

  // 設定の透明度（0〜90%）を保存ウィンドウの背景に反映する。文字は透けさせない
  function applyTransparency() {
    const wrap = root?.querySelector('.wrap');
    if (!wrap) return;
    const t = Math.min(90, Math.max(0, Number(settings.cardTransparency)));
    wrap.style.setProperty('--alpha', String(1 - (Number.isFinite(t) ? t : 30) / 100));
  }

  function ensureUI() {
    if (host && host.isConnected) return;
    host = document.createElement('div');
    host.setAttribute('data-reading-assistant', '');
    host.style.cssText = 'all:initial;position:absolute;top:0;left:0;width:0;height:0;z-index:2147483647;';
    root = host.attachShadow({ mode: 'closed' });
    root.innerHTML = `<style>${CSS}</style><div class="wrap"><button class="trigger" hidden title="意味を調べる">訳</button><div class="card" hidden>${CARD_HTML}</div></div>`;
    triggerEl = root.querySelector('.trigger');
    cardEl = root.querySelector('.card');
    applyTransparency();
    ui = {
      word: cardEl.querySelector('.word'),
      badge: cardEl.querySelector('.badge'),
      tr: cardEl.querySelector('.tr'),
      trBtn: cardEl.querySelector('.tr-btn'),
      search: cardEl.querySelector('.search'),
      meaning: cardEl.querySelector('.meaning'),
      ctxWrap: cardEl.querySelector('.ctx-wrap'),
      ctx: cardEl.querySelector('.ctx'),
      ctxTr: cardEl.querySelector('.ctx-tr'),
      ctxTrBtn: cardEl.querySelector('.ctx-tr-btn'),
      msg: cardEl.querySelector('.msg'),
      save: cardEl.querySelector('.save'),
    };

    // ボタンを押しても選択が外れないようにする
    triggerEl.addEventListener('mousedown', (e) => e.preventDefault());
    triggerEl.addEventListener('click', () => {
      const info = pending;
      hideTrigger();
      if (info) openCard(info);
    });

    cardEl.querySelector('.close').addEventListener('click', closeCard);
    ui.save.addEventListener('click', save);
    ui.trBtn.addEventListener('click', fetchWordTranslation);
    ui.word.addEventListener('input', updateSearchLink);
    ui.ctxTrBtn.addEventListener('click', fetchSentenceTranslation);
    cardEl.querySelector('.open-book').addEventListener('click', () => send({ type: 'open-page', page: 'wordbook.html' }).catch(() => {}));
    cardEl.querySelector('.open-test').addEventListener('click', () => send({ type: 'open-page', page: 'test.html' }).catch(() => {}));

    // カード内での入力がページ側のショートカットキーに拾われないようにする
    for (const type of ['keydown', 'keyup', 'keypress']) {
      cardEl.addEventListener(type, (e) => {
        if (type === 'keydown') {
          if (e.key === 'Escape') {
            closeCard();
          } else if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && (e.target === ui.meaning || e.target === ui.word)) {
            e.preventDefault();
            save();
          }
        }
        e.stopPropagation();
      });
    }

    (embed()?.container || document.documentElement).appendChild(host);
  }

  function isInsideUI(e) {
    return !!host && e.composedPath().includes(host);
  }

  function isEditable(node) {
    const el = node?.nodeType === 1 ? node : node?.parentElement;
    return !!el?.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]');
  }

  // PDF.js のテキストレイヤー（1 ページ分）の文字列と、選択範囲の開始・終了位置を求める。
  // 行末は <br> で表されて textContent では前後の行がくっつくので、空白に置き換える。
  // 行末のハイフン（"devel-" + 改行 + "opment"）はつなげる。
  function textLayerText(layer, range) {
    let text = '';
    let start = -1;
    let end = -1;
    const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.nodeType === 1) {
        if (node.tagName === 'BR') {
          if (/[A-Za-z]-$/.test(text) && start < text.length - 1) text = text.slice(0, -1);
          else text += ' ';
        }
        continue;
      }
      if (node === range.startContainer) start = text.length + range.startOffset;
      if (node === range.endContainer) end = text.length + range.endOffset;
      text += node.data;
    }
    if (start < 0) return null;
    if (end < start) end = start + range.toString().length;
    return { text, offset: start, selLen: end - start };
  }

  // 選択範囲を含む 1 文を取り出す
  function extractSentence(range) {
    try {
      const startNode = range.startContainer;
      const el = startNode.nodeType === 1 ? startNode : startNode.parentElement;
      const layer = embed() && el.closest('.textLayer');
      const fromLayer = layer && textLayerText(layer, range);
      let text, offset, selLen;
      if (fromLayer) {
        ({ text, offset, selLen } = fromLayer);
      } else {
        const block = el.closest('p, li, dd, dt, td, th, blockquote, figcaption, h1, h2, h3, h4, h5, h6, pre, article, section, div') || el;
        const pre = document.createRange();
        pre.selectNodeContents(block);
        pre.setEnd(range.startContainer, range.startOffset);
        offset = pre.toString().length;
        text = block.textContent || '';
        selLen = range.toString().length;
      }

      let start = offset;
      while (start > 0) {
        if (/[.!?。]/.test(text[start - 1]) && /\s/.test(text[start] || ' ')) break;
        if (text[start - 1] === '\n' && text[start - 2] === '\n') break;
        start--;
      }
      let end = offset + selLen;
      while (end < text.length) {
        const ch = text[end];
        end++;
        if (/[.!?。]/.test(ch) && (end >= text.length || /[\s"”’')]/.test(text[end]))) break;
      }
      let sentence = text.slice(start, end).replace(/\s+/g, ' ').trim();
      if (sentence.length > 400) {
        const around = text.slice(Math.max(0, offset - 180), offset + selLen + 180).replace(/\s+/g, ' ').trim();
        sentence = '…' + around + '…';
      }
      return sentence;
    } catch {
      return '';
    }
  }

  function getSelectionInfo() {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null;
    const raw = sel.toString().replace(/\s+/g, ' ').trim();
    const word = raw.replace(EDGE_PUNCT_RE, '');
    if (!word || word.length > MAX_PHRASE_LEN || !WORD_RE.test(word)) return null;
    const range = sel.getRangeAt(0);
    if (isEditable(range.startContainer)) return null;
    const rect = range.getBoundingClientRect();
    if (!rect.width && !rect.height) return null;
    return {
      word,
      context: { sentence: extractSentence(range), ...pageSource(range.startContainer) },
      rect: toUIRect(rect),
    };
  }

  function showTrigger(info) {
    ensureUI();
    pending = info;
    const v = view();
    const left = Math.min(info.rect.right + 4, v.left + v.width - 34);
    triggerEl.style.left = left + 'px';
    triggerEl.style.top = info.rect.bottom + 4 + 'px';
    triggerEl.hidden = false;
  }

  function hideTrigger() {
    pending = null;
    if (triggerEl) triggerEl.hidden = true;
  }

  function closeCard() {
    token++;
    current = null;
    if (cardEl) cardEl.hidden = true;
  }

  function positionCard() {
    if (!current) return;
    const docked = settings.cardPosition === 'right';
    cardEl.classList.toggle('docked', docked);
    if (docked) return dockCard();
    cardEl.style.maxHeight = '';
    cardEl.style.right = '';
    const r = current.rect;
    const v = view();
    const width = Math.min(CARD_WIDTH, v.width - 16);
    const left = Math.max(v.left + 8, Math.min(r.left, v.left + v.width - width - 8));
    const h = cardEl.offsetHeight || 280;
    let top = r.bottom + 8;
    if (r.bottom + 8 + h > v.top + v.height && r.top - h - 8 > v.top) top = r.top - h - 8;
    cardEl.style.left = left + 'px';
    cardEl.style.top = top + 'px';
  }

  // 「画面の右端」：スクロールしても動かないよう、表示領域の右上に固定する（本文を隠しにくくするため）
  function dockCard() {
    const c = embed()?.container;
    // 右端・上端は right / top で指定し、ウィンドウの大きさが変わってもスクロールバーの内側の右上に付いたままにする
    const vw = document.documentElement.clientWidth;
    let top = 0;
    let right = 0;
    if (c) {
      const r = c.getBoundingClientRect();
      top = r.top + c.clientTop;
      right = vw - (r.left + c.clientLeft + c.clientWidth);
    }
    cardEl.style.left = 'auto';
    cardEl.style.right = Math.max(0, right) + 12 + 'px';
    cardEl.style.top = top + 12 + 'px';
    cardEl.style.maxHeight = `calc(100vh - ${top + 24}px)`;
  }

  // 「〇〇 meaning」（設定で「〇〇 意味」）を Google で検索するリンク（見出し語を編集したらそれに合わせる）
  function updateSearchLink() {
    if (!ui) return;
    const word = ui.word.value.replace(/\s+/g, ' ').trim();
    const suffix = settings.searchSuffix === '意味' ? '意味' : 'meaning';
    ui.search.hidden = !word;
    ui.search.textContent = word.length <= 20 ? `${word} ${suffix} を検索` : `${suffix} を検索`;
    ui.search.href = 'https://www.google.com/search?q=' + encodeURIComponent(`${word} ${suffix}`);
  }

  function setMsg(text, kind = '') {
    ui.msg.hidden = !text;
    ui.msg.className = 'msg ' + kind;
    ui.msg.replaceChildren();
    if (text) ui.msg.textContent = text;
  }

  function showNoKeyMsg() {
    ui.msg.hidden = false;
    ui.msg.className = 'msg err';
    ui.msg.replaceChildren(document.createTextNode('DeepL APIキーが設定されていません。'));
    const a = document.createElement('button');
    a.className = 'link';
    a.textContent = '設定を開く';
    a.addEventListener('click', () => send({ type: 'open-page', page: 'options' }).catch(() => {}));
    ui.msg.appendChild(a);
  }

  function renderSentence(container, sentence, word) {
    container.replaceChildren();
    const esc = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`\\b${esc}\\w*`, 'gi');
    let last = 0;
    for (const m of sentence.matchAll(re)) {
      container.append(sentence.slice(last, m.index));
      const mark = document.createElement('mark');
      mark.textContent = m[0];
      container.append(mark);
      last = m.index + m[0].length;
    }
    container.append(sentence.slice(last));
  }

  function setTranslation(text, isError = false) {
    ui.tr.replaceChildren();
    if (isError) {
      const s = document.createElement('span');
      s.className = 'err';
      s.textContent = text;
      ui.tr.append(s);
    } else {
      ui.tr.textContent = text;
    }
  }

  function setSavedState(entry) {
    if (entry) {
      ui.badge.textContent = `保存済み・${entry.lookupCount || 1}回目`;
      ui.badge.className = 'badge saved';
      ui.save.textContent = '更新';
    } else {
      ui.badge.textContent = '新規';
      ui.badge.className = 'badge';
      ui.save.textContent = '保存';
    }
  }

  async function openCard(info) {
    ensureUI();
    const my = ++token;
    current = { ...info, saved: null };

    ui.word.value = info.word;
    updateSearchLink();
    ui.meaning.value = '';
    setSavedState(null);
    ui.badge.textContent = '検索中…';
    setTranslation('…');
    ui.trBtn.hidden = true;
    ui.ctxWrap.hidden = !info.context.sentence;
    if (info.context.sentence) renderSentence(ui.ctx, info.context.sentence, info.word);
    ui.ctxTr.hidden = true;
    ui.ctxTrBtn.hidden = false;
    ui.save.disabled = false;
    setMsg('');
    cardEl.hidden = false;
    positionCard();

    let res;
    try {
      res = await send({ type: 'lookup', word: info.word, context: info.context.sentence });
    } catch (e) {
      if (my !== token) return;
      setSavedState(null);
      setTranslation('');
      setMsg(e.message, 'err');
      return;
    }
    if (my !== token) return;

    current.saved = res.saved;
    setSavedState(res.saved);
    if (res.saved) {
      ui.meaning.value = res.saved.meaning || '';
      setTranslation('');
      ui.trBtn.hidden = false;
    } else if (res.translateError === 'NO_KEY') {
      setTranslation('');
      showNoKeyMsg();
    } else if (res.translateError) {
      setTranslation(res.translateError, true);
    } else {
      setTranslation(res.translation);
      ui.meaning.value = res.translation;
    }
    positionCard();
    ui.meaning.focus({ preventScroll: true });
    ui.meaning.select();
  }

  async function fetchWordTranslation() {
    if (!current) return;
    const my = token;
    ui.trBtn.hidden = true;
    setTranslation('…');
    try {
      const res = await send({ type: 'translate', text: ui.word.value.trim() || current.word, context: current.context.sentence });
      if (my !== token) return;
      setTranslation(res.translation);
      if (!ui.meaning.value.trim()) ui.meaning.value = res.translation;
    } catch (e) {
      if (my !== token) return;
      if (e.message === 'NO_KEY') {
        setTranslation('');
        showNoKeyMsg();
      } else setTranslation(e.message, true);
    }
    positionCard();
  }

  async function fetchSentenceTranslation() {
    if (!current?.context.sentence) return;
    const my = token;
    ui.ctxTrBtn.hidden = true;
    ui.ctxTr.hidden = false;
    ui.ctxTr.textContent = '…';
    try {
      const res = await send({ type: 'translate', text: current.context.sentence });
      if (my !== token) return;
      ui.ctxTr.textContent = res.translation;
    } catch (e) {
      if (my !== token) return;
      if (e.message === 'NO_KEY') {
        ui.ctxTr.hidden = true;
        showNoKeyMsg();
      } else ui.ctxTr.textContent = e.message;
    }
    positionCard();
  }

  async function save() {
    if (!current) return;
    const word = ui.word.value.replace(/\s+/g, ' ').trim();
    const meaning = ui.meaning.value.trim();
    if (!word) return setMsg('単語を入力してください', 'err');
    if (!meaning) return setMsg('意味を入力してください（テストで使います）', 'err');
    const my = token;
    ui.save.disabled = true;
    try {
      const res = await send({ type: 'save', word, meaning, context: current.context });
      if (my !== token) return;
      current.saved = res.entry;
      setSavedState(res.entry);
      setMsg('保存しました ✓', 'ok');
    } catch (e) {
      if (my !== token) return;
      setMsg(e.message, 'err');
    } finally {
      if (my === token) ui.save.disabled = false;
    }
  }

  function send(msg) {
    return new Promise((resolve, reject) => {
      try {
        chrome.runtime.sendMessage(msg, (res) => {
          if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
          if (!res) return reject(new Error('拡張機能から応答がありません'));
          if (!res.ok) return reject(new Error(res.error));
          resolve(res);
        });
      } catch {
        reject(new Error('拡張機能が更新されました。ページを再読み込みしてください。'));
      }
    });
  }

  // ---- ページ上のイベント ----

  document.addEventListener(
    'dblclick',
    (e) => {
      if (isInsideUI(e) || !settings.autoLookupOnDblClick) return;
      const info = getSelectionInfo();
      if (info) {
        hideTrigger();
        openCard(info);
      }
    },
    true
  );

  document.addEventListener(
    'mouseup',
    (e) => {
      if (isInsideUI(e) || e.button !== 0) return;
      if (e.detail >= 2 && settings.autoLookupOnDblClick) return; // ダブルクリックは上で処理
      setTimeout(() => {
        if (!settings.showButtonOnSelect) return;
        const info = getSelectionInfo();
        if (info) showTrigger(info);
        else hideTrigger();
      }, 0);
    },
    true
  );

  document.addEventListener(
    'mousedown',
    (e) => {
      if (isInsideUI(e)) return;
      hideTrigger();
      closeCard();
    },
    true
  );

  document.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape') {
        hideTrigger();
        closeCard();
      }
    },
    true
  );

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    // ポップアップが「このタブは PDF か」を確かめるのに使う
    if (msg?.type === 'page-info') {
      if (!embed()) sendResponse({ contentType: document.contentType, url: location.href });
      return;
    }
    if (msg?.type !== 'lookup-selection') return;
    // PDF ビューアのタブには全体に送られてくるので、自分のタブ宛てのものだけ扱う
    if (msg.tabId != null && msg.tabId !== embed()?.tabId) return;
    let info = getSelectionInfo();
    if (!info) {
      const text = (msg.text || '').replace(/\s+/g, ' ').trim();
      if (!text) return;
      const sel = window.getSelection();
      const range = sel && sel.rangeCount ? sel.getRangeAt(0) : null;
      const rect = range?.getBoundingClientRect();
      const v = view();
      info = {
        word: text.slice(0, 80),
        context: { sentence: range ? extractSentence(range) : '', ...pageSource(range?.startContainer) },
        rect: rect && (rect.width || rect.height)
          ? toUIRect(rect)
          : { top: v.top + 40, bottom: v.top + 40, left: v.left + 40, right: v.left + 40 },
      };
    }
    hideTrigger();
    openCard(info);
  });
})();
