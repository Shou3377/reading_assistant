import { getAllWords, recordResult, normalize, isWeak } from './lib/store.js';

const $ = (id) => document.getElementById(id);
const DAY = 24 * 60 * 60 * 1000;

let allWords = []; // 意味が入っている単語
let session = null;

// ---- 共通 ----

function show(view) {
  for (const id of ['setup', 'quiz', 'result']) $(id).hidden = id !== view;
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function radio(name) {
  return document.querySelector(`input[name="${name}"]:checked`).value;
}

function readOptions() {
  return {
    mode: radio('mode'),
    dir: radio('dir'),
    scope: radio('scope'),
    count: radio('count'),
    hint: $('hint').checked,
  };
}

// 例文の中の単語を強調（mode='mark'）または伏せ字（mode='blank'）にする
function renderSentence(container, sentence, word, mode) {
  container.replaceChildren();
  const esc = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`\\b${esc}\\w*`, 'gi');
  let last = 0;
  for (const m of sentence.matchAll(re)) {
    container.append(sentence.slice(last, m.index));
    if (mode === 'blank') {
      container.append('＿＿＿＿');
    } else {
      const mark = document.createElement('mark');
      mark.textContent = m[0];
      container.append(mark);
    }
    last = m.index + m[0].length;
  }
  container.append(sentence.slice(last));
}

// ---- 出題する単語の選び方 ----

function inScope(w, scope) {
  const s = w.stats || {};
  switch (scope) {
    case 'weak':
      return isWeak(w);
    case 'recent':
      return Date.now() - w.addedAt < 7 * DAY;
    case 'untested':
      return (s.correct || 0) + (s.wrong || 0) === 0;
    default:
      return true;
  }
}

// 間違えた・何度も調べた・しばらくテストしていない単語ほど重くする
function weightOf(w) {
  const s = w.stats || {};
  const c = s.correct || 0;
  const x = s.wrong || 0;
  let wt = (x + 1) / (c + x + 2);
  if (c + x === 0) wt += 0.5;
  if (s.lastResult === 'wrong') wt += 0.3;
  wt += Math.min(w.lookupCount || 0, 5) * 0.05;
  if (s.lastTested) wt += Math.min((Date.now() - s.lastTested) / DAY, 30) / 60;
  return Math.max(wt, 0.05);
}

// 重み付きの非復元抽出（Efraimidis–Spirakis）
function weightedSample(items, n) {
  return items
    .map((it) => ({ it, k: Math.pow(Math.random(), 1 / weightOf(it)) }))
    .sort((a, b) => b.k - a.k)
    .slice(0, n)
    .map((o) => o.it);
}

function answerOf(w, dir) {
  return dir === 'en2ja' ? w.meaning.trim() : w.word;
}

function distractorPool(dir, exclude) {
  const seen = new Set([normalize(exclude)]);
  const out = [];
  for (const o of shuffle(allWords)) {
    const a = answerOf(o, dir);
    const k = normalize(a);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(a);
  }
  return out;
}

function buildQuestion(w, opts) {
  const answer = answerOf(w, opts.dir);
  const q = {
    word: w.word,
    meaning: w.meaning.trim(),
    prompt: opts.dir === 'en2ja' ? w.word : w.meaning.trim(),
    answer,
    context: w.contexts?.[0]?.sentence || '',
  };
  if (opts.mode === 'choice') {
    q.choices = shuffle([answer, ...distractorPool(opts.dir, answer).slice(0, 3)]);
  }
  return q;
}

// ---- 設定画面 ----

function updateSetupInfo() {
  const opts = readOptions();
  const n = allWords.filter((w) => inScope(w, opts.scope)).length;
  const btn = $('start');
  let msg = `対象 ${n} 語`;
  let ok = n > 0;
  if (!allWords.length) {
    msg = 'テストできる単語がありません（意味が入っている単語が対象です）';
  } else if (opts.mode === 'choice' && distractorPool(opts.dir, '').length < 4) {
    msg = '4択には意味の違う単語が4語以上必要です（記述なら出題できます）';
    ok = false;
  } else if (!n) {
    msg = 'この範囲の単語はありません';
  }
  $('setup-info').textContent = msg;
  btn.disabled = !ok;
}

function startSession(words, opts, { sample = true } = {}) {
  const n = opts.count === 'all' ? words.length : Math.min(Number(opts.count), words.length);
  const picked = sample ? weightedSample(words, n) : shuffle(words);
  session = {
    opts,
    questions: picked.map((w) => buildQuestion(w, opts)),
    idx: 0,
    results: [],
    phase: 'question',
  };
  show('quiz');
  renderQuestion();
}

$('start').addEventListener('click', () => {
  const opts = readOptions();
  startSession(allWords.filter((w) => inScope(w, opts.scope)), opts);
});

for (const input of document.querySelectorAll('#setup input')) input.addEventListener('change', updateSetupInfo);

// ---- 出題画面 ----

function renderQuestion() {
  const { opts, questions, idx } = session;
  const q = questions[idx];
  session.phase = 'question';

  $('bar').style.width = `${(idx / questions.length) * 100}%`;
  $('progress-text').textContent = `${idx + 1} / ${questions.length}`;
  $('prompt-label').textContent = opts.dir === 'en2ja' ? 'この単語の意味は？' : 'この意味の英単語は？';
  const prompt = $('prompt');
  prompt.textContent = q.prompt;
  prompt.className = 'prompt' + (opts.dir === 'ja2en' ? ' ja' : '');

  const hintBox = $('hint-box');
  hintBox.hidden = !(opts.hint && q.context);
  if (!hintBox.hidden) renderSentence(hintBox, q.context, q.word, opts.dir === 'en2ja' ? 'mark' : 'blank');

  $('feedback').hidden = true;
  $('choices').hidden = opts.mode !== 'choice';
  $('written').hidden = opts.mode !== 'written';

  if (opts.mode === 'choice') {
    const box = $('choices');
    box.replaceChildren();
    q.choices.forEach((c, i) => {
      const b = document.createElement('button');
      b.className = 'choice';
      const num = document.createElement('span');
      num.className = 'num';
      num.textContent = i + 1;
      b.append(num, document.createTextNode(c));
      b.addEventListener('click', () => choose(i));
      box.append(b);
    });
  } else {
    const input = $('answer-input');
    input.value = '';
    input.readOnly = false;
    input.placeholder = opts.dir === 'en2ja' ? '意味を入力（空欄のままでもOK）' : '英単語を入力（空欄のままでもOK）';
    input.lang = opts.dir === 'en2ja' ? 'ja' : 'en';
    input.spellcheck = false;
    $('reveal-btn').hidden = false;
    $('reveal-btn').parentElement.hidden = false;
    $('reveal').hidden = true;
    input.focus();
  }
}

function record(correct) {
  const q = session.questions[session.idx];
  session.results.push({ q, correct });
  recordResult(q.word, correct).catch((e) => console.error(e));
}

function choose(i) {
  if (session.phase !== 'question') return;
  const q = session.questions[session.idx];
  const correct = q.choices[i] === q.answer;
  session.phase = 'answered';
  record(correct);

  const buttons = [...$('choices').children];
  buttons.forEach((b, j) => {
    b.disabled = true;
    if (q.choices[j] === q.answer) b.classList.add('correct');
    else if (j === i) b.classList.add('wrong');
  });

  const v = $('verdict');
  v.textContent = correct ? '○ 正解！' : `× 不正解　正解は「${q.answer}」`;
  v.className = 'verdict ' + (correct ? 'ok' : 'ng');
  const ctx = $('feedback-ctx');
  ctx.hidden = !q.context;
  if (q.context) renderSentence(ctx, q.context, q.word, 'mark');
  $('hint-box').hidden = true;
  $('feedback').hidden = false;
  $('next-btn').focus();
}

function reveal() {
  if (session.phase !== 'question') return;
  const q = session.questions[session.idx];
  const input = $('answer-input');
  const yours = input.value.trim();
  session.phase = 'revealed';
  input.readOnly = true;
  input.blur();

  $('reveal-btn').parentElement.hidden = true;
  $('reveal-answer').textContent = q.answer;
  $('reveal-yours').textContent = yours || '（未入力）';
  $('match-tag').hidden = !(yours && normalize(yours) === normalize(q.answer));
  const ctx = $('reveal-ctx');
  ctx.hidden = !q.context;
  if (q.context) renderSentence(ctx, q.context, q.word, 'mark');
  $('hint-box').hidden = true;
  $('reveal').hidden = false;
}

function grade(correct) {
  if (session.phase !== 'revealed') return;
  session.phase = 'graded';
  record(correct);
  next();
}

function next() {
  session.idx++;
  if (session.idx >= session.questions.length) finish();
  else renderQuestion();
}

$('next-btn').addEventListener('click', () => {
  if (session?.phase === 'answered') next();
});
$('reveal-btn').addEventListener('click', reveal);
$('grade-ok').addEventListener('click', () => grade(true));
$('grade-ng').addEventListener('click', () => grade(false));
$('quit').addEventListener('click', finish);

$('answer-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
    e.preventDefault();
    reveal();
  }
});

document.addEventListener('keydown', (e) => {
  if (!session || $('quiz').hidden || e.ctrlKey || e.metaKey || e.altKey) return;
  const { phase, opts } = session;
  if (phase === 'question' && opts.mode === 'choice' && /^[1-4]$/.test(e.key)) {
    e.preventDefault();
    choose(Number(e.key) - 1);
  } else if (phase === 'answered' && (e.key === 'Enter' || e.key === ' ')) {
    e.preventDefault();
    next();
  } else if (phase === 'revealed') {
    const k = e.key.toLowerCase();
    if (k === 'o' || k === '1') {
      e.preventDefault();
      grade(true);
    } else if (k === 'x' || k === '2') {
      e.preventDefault();
      grade(false);
    }
  }
});

// ---- 結果画面 ----

function finish() {
  const { results } = session;
  session.phase = 'done';
  const total = results.length;
  const ok = results.filter((r) => r.correct).length;
  const pct = total ? Math.round((ok / total) * 100) : 0;

  const score = $('score');
  score.replaceChildren(document.createTextNode(`${ok} / ${total}`));
  const small = document.createElement('small');
  small.textContent = total ? `正答率 ${pct}%` : '回答なし';
  score.append(small);

  const list = $('res-list');
  list.replaceChildren();
  // 間違えた単語を先に並べる
  for (const r of [...results].sort((a, b) => a.correct - b.correct)) {
    const li = document.createElement('li');
    const mk = document.createElement('span');
    mk.className = 'mk ' + (r.correct ? 'ok' : 'ng');
    mk.textContent = r.correct ? '○' : '×';
    const w = document.createElement('span');
    w.className = 'w';
    w.textContent = r.q.word;
    const m = document.createElement('span');
    m.className = 'm';
    m.textContent = r.q.meaning;
    li.append(mk, w, m);
    list.append(li);
  }

  const wrong = results.filter((r) => !r.correct);
  $('retry-wrong').hidden = !wrong.length;
  $('retry-wrong').onclick = async () => {
    await refreshWords();
    const names = new Set(wrong.map((r) => normalize(r.q.word)));
    const words = allWords.filter((w) => names.has(normalize(w.word)));
    startSession(words, { ...session.opts, count: 'all' }, { sample: false });
  };
  show('result');
}

$('again').addEventListener('click', async () => {
  await refreshWords();
  updateSetupInfo();
  show('setup');
});

// ---- 起動 ----

async function refreshWords() {
  allWords = (await getAllWords()).filter((w) => w.meaning && w.meaning.trim());
}

await refreshWords();
updateSetupInfo();
show('setup');
