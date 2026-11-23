import { getAllWords, getSettings, isWeak } from './lib/store.js';

const words = await getAllWords();
const startOfDay = new Date().setHours(0, 0, 0, 0);
document.getElementById('total').textContent = words.length;
document.getElementById('today').textContent = words.filter((w) => w.addedAt >= startOfDay).length;
document.getElementById('weak').textContent = words.filter(isWeak).length;

const settings = await getSettings();
document.getElementById('nokey').hidden = !!settings.deeplKey;

// 今のタブが PDF なら「このPDFを開く」を出す（activeTab でポップアップを開いたタブの URL が見える）
const PDF_VIEWER = chrome.runtime.getURL('pdfviewer.html');
const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
if (tab?.id != null && /^(https?|file):/.test(tab.url || '') && (await isPdfTab(tab))) {
  const btn = document.getElementById('open-pdf-here');
  btn.hidden = false;
  btn.addEventListener('click', async () => {
    await chrome.tabs.update(tab.id, { url: PDF_VIEWER + '?file=' + encodeURIComponent(tab.url) });
    window.close();
  });
}

async function isPdfTab(tab) {
  // まずタブ内の content.js に種類を聞く（URL が .pdf で終わらない PDF も判定できる）
  try {
    const res = await chrome.tabs.sendMessage(tab.id, { type: 'page-info' });
    if (res?.contentType) return res.contentType === 'application/pdf';
  } catch {
    /* content.js が動いていないタブ（拡張機能の導入前から開いていたタブなど） */
  }
  return /\.pdf($|[?#])/i.test(tab.url);
}

for (const btn of document.querySelectorAll('[data-page]')) {
  btn.addEventListener('click', async () => {
    const page = btn.dataset.page;
    if (page === 'options') await chrome.runtime.openOptionsPage();
    else await chrome.tabs.create({ url: chrome.runtime.getURL(page) });
    window.close();
  });
}
