import { getAllWords, getSettings, isWeak } from './lib/store.js';

const words = await getAllWords();
const startOfDay = new Date().setHours(0, 0, 0, 0);
document.getElementById('total').textContent = words.length;
document.getElementById('today').textContent = words.filter((w) => w.addedAt >= startOfDay).length;
document.getElementById('weak').textContent = words.filter(isWeak).length;

const settings = await getSettings();
document.getElementById('nokey').hidden = !!settings.deeplKey;

for (const btn of document.querySelectorAll('[data-page]')) {
  btn.addEventListener('click', async () => {
    const page = btn.dataset.page;
    if (page === 'options') await chrome.runtime.openOptionsPage();
    else await chrome.tabs.create({ url: chrome.runtime.getURL(page) });
    window.close();
  });
}
