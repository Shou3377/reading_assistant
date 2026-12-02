import { getSettings, saveSettings } from './lib/store.js';

const $ = (id) => document.getElementById(id);
const status = $('key-status');

function setStatus(text, kind = '') {
  status.textContent = text;
  status.className = 'status ' + kind;
}

const s = await getSettings();
$('key').value = s.deeplKey;
$('dbl').checked = s.autoLookupOnDblClick;
$('sel').checked = s.showButtonOnSelect;
$('pos').value = s.cardPosition;
$('suffix').value = s.searchSuffix;
$('alpha').value = s.cardTransparency;
$('alpha-val').textContent = s.cardTransparency + '%';

$('toggle').addEventListener('click', () => {
  const k = $('key');
  k.type = k.type === 'password' ? 'text' : 'password';
  $('toggle').textContent = k.type === 'password' ? '表示' : '隠す';
});

$('save-key').addEventListener('click', async () => {
  await saveSettings({ deeplKey: $('key').value.trim() });
  setStatus('保存しました', 'ok');
});

$('test-key').addEventListener('click', async () => {
  setStatus('確認中…');
  const res = await chrome.runtime.sendMessage({ type: 'test-key', key: $('key').value.trim() });
  if (!res?.ok) return setStatus(res?.error || '失敗しました', 'err');
  const { character_count: used, character_limit: limit } = res.usage;
  const fmt = (n) => Number(n).toLocaleString('ja-JP');
  setStatus(`接続できました。今月の使用量: ${fmt(used)} / ${fmt(limit)} 文字`, 'ok');
});

$('dbl').addEventListener('change', (e) => saveSettings({ autoLookupOnDblClick: e.target.checked }));
$('sel').addEventListener('change', (e) => saveSettings({ showButtonOnSelect: e.target.checked }));
$('pos').addEventListener('change', (e) => saveSettings({ cardPosition: e.target.value }));
$('suffix').addEventListener('change', (e) => saveSettings({ searchSuffix: e.target.value }));
$('alpha').addEventListener('input', (e) => { $('alpha-val').textContent = e.target.value + '%'; });
$('alpha').addEventListener('change', (e) => saveSettings({ cardTransparency: Number(e.target.value) }));
