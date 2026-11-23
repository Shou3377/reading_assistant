// 拡張機能内の PDF ビューア。PDF.js（lib/pdfjs）で表示し、テキストレイヤーの上で
// content.js（Web ページ用と同じポップアップ）を動かして単語を調べられるようにする。
//
// 開き方: pdfviewer.html?file=<PDF の URL>（http / https / file）
//         または「ファイルを開く」・ドラッグ＆ドロップ
// 他サイトの PDF を読むには、そのサイトへのアクセス許可（optional_host_permissions）を
// 初回だけユーザーに求める。

import * as pdfjsLib from './lib/pdfjs/build/pdf.min.mjs';

// pdf_viewer.mjs は globalThis.pdfjsLib を参照するので、先に置いてから読み込む
globalThis.pdfjsLib = pdfjsLib;
const { EventBus, PDFLinkService, PDFViewer, LinkTarget } = await import('./lib/pdfjs/web/pdf_viewer.mjs');

const asset = (path) => chrome.runtime.getURL('lib/pdfjs/' + path);
pdfjsLib.GlobalWorkerOptions.workerSrc = asset('build/pdf.worker.min.mjs');

const $ = (id) => document.getElementById(id);
const container = $('viewerContainer');
const panel = $('panel');

const eventBus = new EventBus();
const linkService = new PDFLinkService({
  eventBus,
  externalLinkTarget: LinkTarget.BLANK,
  externalLinkRel: 'noopener noreferrer nofollow',
});
const viewer = new PDFViewer({
  container,
  viewer: $('viewer'),
  eventBus,
  linkService,
  // リンクは使えるようにするが、フォーム入力やスクリプトは動かさない
  annotationMode: pdfjsLib.AnnotationMode.ENABLE,
  imageResourcesPath: asset('web/images/'),
});
linkService.setViewer(viewer);

// 文脈と一緒に保存する出典。url は元の PDF の URL（ファイルを選んで開いたときは空）
const source = { url: '', title: '' };
let initialPage = 0;
let loadingTask = null;

// content.js に渡す情報（content.js の embed() を参照）
window.READING_ASSISTANT_EMBED = {
  container,
  tabId: null,
  source(node) {
    const el = node?.nodeType === 1 ? node : node?.parentElement;
    const page = el?.closest?.('.page')?.dataset.pageNumber;
    // Chrome の PDF ビューアは #page=N でそのページを開くので、出典リンクに付けておく
    const url = source.url && page ? `${source.url.split('#')[0]}#page=${page}` : source.url;
    return { url, title: source.title };
  },
};
chrome.tabs.getCurrent((tab) => {
  window.READING_ASSISTANT_EMBED.tabId = tab?.id ?? null;
});

// ---- 表示まわり ----

function el(tag, props = {}, ...children) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children.filter((c) => c != null));
  return e;
}

function button(text, onClick, primary = false) {
  return el('button', { type: 'button', className: primary ? 'primary' : '', textContent: text, onclick: onClick });
}

function showPanel(...children) {
  panel.replaceChildren(...children);
  panel.hidden = false;
}

function hidePanel() {
  panel.hidden = true;
  panel.replaceChildren();
}

function setTitle(title) {
  source.title = title || 'PDF';
  $('title').textContent = source.title;
  $('title').title = source.title;
  document.title = `${source.title} - Reading Assistant`;
}

function setOriginal(url) {
  // file: のリンクは拡張機能のページからは開けないので出さない
  const show = /^https?:/.test(url);
  $('original').hidden = !show;
  $('original').href = show ? url : '#';
}

function setControlsEnabled(on) {
  for (const id of ['page', 'zoom', 'zoom-in', 'zoom-out']) $(id).disabled = !on;
}

const pickFileButton = () => button('ファイルを選んで開く', () => $('file').click());

function showWelcome() {
  showPanel(
    el('h2', { textContent: 'PDF を開く' }),
    el('p', { textContent: '「ファイルを開く」で PDF を選ぶか、この画面に PDF をドラッグしてください。' }),
    el('p', { textContent: 'Web 上の PDF を見ているときは、ツールバーの Reading Assistant から「このPDFを開く」を押すとここで開けます。' }),
    el('div', { className: 'actions' }, button('ファイルを開く', () => $('file').click(), true))
  );
}

function showError(message, url) {
  const children = [
    el('h2', { textContent: 'PDF を開けませんでした' }),
    el('p', { className: 'err', textContent: message }),
  ];
  if (url) children.push(el('p', { className: 'src', textContent: url }));
  const actions = el('div', { className: 'actions' }, pickFileButton());
  if (/^https?:/.test(url || '')) {
    actions.append(button('元のビューアで開く', () => chrome.tabs.create({ url })));
  }
  children.push(actions);
  showPanel(...children);
}

function errorMessage(e) {
  switch (e?.name) {
    case 'InvalidPDFException':
      return 'PDF として読み込めませんでした。ファイルが壊れているか、PDF ではない可能性があります。';
    case 'MissingPDFException':
      return 'ファイルが見つかりませんでした。';
    case 'UnexpectedResponseException':
      return `サーバーからエラーが返されました（${e.status}）。ログインが必要なページの PDF は、一度ダウンロードしてから「ファイルを開く」で開いてください。`;
    case 'PasswordException':
      return 'パスワードが入力されなかったため開けませんでした。';
    default:
      return e?.message || String(e);
  }
}

// ---- 読み込み ----

function originPattern(u) {
  return u.protocol === 'file:' ? 'file:///*' : `${u.protocol}//${u.hostname}/*`;
}

function titleFromUrl(u) {
  const name = u.pathname.split('/').filter(Boolean).pop() || u.hostname;
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}

async function openDocument(params, fallbackTitle) {
  hidePanel();
  setControlsEnabled(false);
  if (loadingTask) {
    const old = loadingTask;
    loadingTask = null;
    await old.destroy().catch(() => {});
  }
  viewer.setDocument(null);
  linkService.setDocument(null);

  const task = pdfjsLib.getDocument({
    ...params,
    cMapUrl: asset('cmaps/'),
    cMapPacked: true,
    standardFontDataUrl: asset('standard_fonts/'),
    isEvalSupported: false, // 拡張機能のページでは eval が使えない
  });
  loadingTask = task;
  let passwordCancelled = false;
  task.onPassword = (update, reason) => {
    const again = reason === pdfjsLib.PasswordResponses.INCORRECT_PASSWORD;
    const pw = prompt(again ? 'パスワードが違います。もう一度入力してください。' : 'この PDF はパスワードで保護されています。パスワードを入力してください。');
    if (pw == null) {
      passwordCancelled = true;
      task.destroy().catch(() => {});
      return;
    }
    update(pw);
  };

  let doc;
  try {
    doc = await task.promise;
  } catch (e) {
    if (loadingTask !== task) return; // 別の PDF を開き直したので、古い読み込みの失敗は無視する
    if (passwordCancelled) {
      const err = new Error('cancelled');
      err.name = 'PasswordException';
      throw err;
    }
    throw e;
  }
  if (loadingTask !== task) return;

  // テキストレイヤー（選択用の透明な文字）の言語を、PDF.js が文字幅を測る canvas と揃える。
  // PDF.js は「PDF の言語（無ければ空）」を付けた canvas で幅を測って span を伸縮させるが、
  // span は <html lang="ja"> を継承するため、sans-serif / serif などの汎用フォントが日本語フォントに
  // 置き換わり、実際の幅が測った幅と合わずに選択範囲がずれる（serif で 2 割ほど）。
  const lang = await doc
    .getPage(1)
    .then((page) => page.getTextContent())
    .then((tc) => tc.lang || '')
    .catch(() => '');
  if (loadingTask !== task) return;
  $('viewer').lang = lang;

  viewer.setDocument(doc);
  linkService.setDocument(doc, null);

  const meta = await doc.getMetadata().catch(() => null);
  const metaTitle = typeof meta?.info?.Title === 'string' ? meta.info.Title.trim() : '';
  setTitle(metaTitle || fallbackTitle);
}

async function loadUrl(raw) {
  let u;
  try {
    u = new URL(raw);
  } catch {
    return showError('URL が正しくありません。', raw);
  }
  if (!['http:', 'https:', 'file:'].includes(u.protocol)) {
    return showError('この種類の URL の PDF は開けません（http / https / file のみ）。', raw);
  }

  source.url = u.href;
  initialPage = Number(new URLSearchParams(u.hash.slice(1)).get('page')) || 0;
  const fallbackTitle = titleFromUrl(u);
  setTitle(fallbackTitle);
  setOriginal(u.href);

  if (u.protocol === 'file:' && !(await chrome.extension.isAllowedFileSchemeAccess())) {
    return showFileAccessHelp(u);
  }

  const origins = [originPattern(u)];
  if (!(await chrome.permissions.contains({ origins }))) {
    return showPermissionRequest(u, origins);
  }

  try {
    await openDocument({ url: u.href, withCredentials: true }, fallbackTitle);
  } catch (e) {
    showError(errorMessage(e), u.href);
  }
}

function showPermissionRequest(u, origins) {
  const where = u.protocol === 'file:' ? 'パソコン内のファイル' : u.hostname;
  showPanel(
    el('h2', { textContent: 'アクセスの許可が必要です' }),
    el('p', { textContent: `この PDF を読み込むには「${where}」へのアクセスを許可してください。許可は次回以降も有効です（拡張機能の詳細画面から取り消せます）。` }),
    el('p', { className: 'src', textContent: u.href }),
    el(
      'div',
      { className: 'actions' },
      button(
        '許可して開く',
        async () => {
          // permissions.request はクリックの直後に呼ぶ必要がある
          const granted = await chrome.permissions.request({ origins }).catch(() => false);
          if (granted) loadUrl(u.href);
        },
        true
      ),
      pickFileButton()
    )
  );
}

function showFileAccessHelp(u) {
  showPanel(
    el('h2', { textContent: 'パソコン内の PDF を開くには設定が必要です' }),
    el(
      'ol',
      {},
      el('li', { textContent: '下の「拡張機能の設定を開く」を押します。' }),
      el('li', { textContent: '「ファイルの URL へのアクセスを許可する」をオンにします。' }),
      el('li', { textContent: 'このタブを再読み込みします。' })
    ),
    el('p', { textContent: '設定を変えずに、「ファイルを選んで開く」から同じ PDF を選んでも読めます（この場合、単語帳の出典リンクは付きません）。' }),
    el('p', { className: 'src', textContent: u.href }),
    el(
      'div',
      { className: 'actions' },
      button('拡張機能の設定を開く', () => chrome.tabs.create({ url: `chrome://extensions/?id=${chrome.runtime.id}` }), true),
      pickFileButton()
    )
  );
}

async function openFile(file) {
  if (!file) return;
  if (file.type && file.type !== 'application/pdf' && !/\.pdf$/i.test(file.name)) {
    return showError('PDF ファイルを選んでください。', file.name);
  }
  // 選んだファイルには URL が無いので出典リンクは付けない（題名はファイル名）
  source.url = '';
  initialPage = 0;
  setOriginal('');
  history.replaceState(null, '', location.pathname);
  const title = file.name.replace(/\.pdf$/i, '');
  setTitle(title);
  try {
    await openDocument({ data: new Uint8Array(await file.arrayBuffer()) }, title);
  } catch (e) {
    showError(errorMessage(e), file.name);
  }
}

// ---- ツールバー ----

eventBus.on('pagesinit', () => {
  viewer.currentScaleValue = 'page-width';
  if (initialPage >= 1 && initialPage <= viewer.pagesCount) viewer.currentPageNumber = initialPage;
  $('page').max = viewer.pagesCount;
  $('pages').textContent = `/ ${viewer.pagesCount}`;
  setControlsEnabled(true);
  container.focus({ preventScroll: true });
});

eventBus.on('pagechanging', (e) => {
  $('page').value = e.pageNumber;
});

eventBus.on('scalechanging', (e) => {
  const select = $('zoom');
  const preset = e.presetValue || String(e.scale);
  const match = [...select.options].find((o) => o.value === preset && o.value !== 'custom');
  const custom = select.querySelector('option[value="custom"]');
  if (match) {
    custom.hidden = true;
    select.value = match.value;
  } else {
    custom.hidden = false;
    custom.textContent = `${Math.round(e.scale * 100)}%`;
    select.value = 'custom';
  }
});

$('page').addEventListener('change', (e) => {
  const n = Math.min(Math.max(1, Number(e.target.value) || 1), viewer.pagesCount || 1);
  viewer.currentPageNumber = n;
  e.target.value = n;
});
$('zoom').addEventListener('change', (e) => {
  if (e.target.value !== 'custom') viewer.currentScaleValue = e.target.value;
});
$('zoom-in').addEventListener('click', () => viewer.increaseScale());
$('zoom-out').addEventListener('click', () => viewer.decreaseScale());

$('open-file').addEventListener('click', () => $('file').click());
$('file').addEventListener('change', (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  openFile(file);
});

// ドラッグ＆ドロップで開く
container.addEventListener('dragover', (e) => {
  if (![...e.dataTransfer.types].includes('Files')) return;
  e.preventDefault();
  container.classList.add('dropping');
});
container.addEventListener('dragleave', () => container.classList.remove('dropping'));
container.addEventListener('drop', (e) => {
  e.preventDefault();
  container.classList.remove('dropping');
  openFile(e.dataTransfer.files[0]);
});
panel.addEventListener('dragover', (e) => e.preventDefault());
panel.addEventListener('drop', (e) => {
  e.preventDefault();
  openFile(e.dataTransfer.files[0]);
});

// ---- 開始 ----

const fileParam = new URLSearchParams(location.search).get('file');
if (fileParam) loadUrl(fileParam);
else showWelcome();
