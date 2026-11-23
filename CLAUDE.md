# CLAUDE.md

英文を読みながら単語・フレーズを調べて単語帳に保存し、テストで復習する Chrome / Edge 拡張機能（Manifest V3）。
ビルド工程や依存パッケージは無く、素の JavaScript をそのまま読み込む。
機能とファイル構成は README.md を参照。

## 最優先：保存データの互換性を壊さない

利用者はすでに単語を保存して使っている。保存形式を変える変更は、移行処理を用意して明示的に合意を取らない限り行わない。

- 単語は 1 語 = 1 キー `w:<normalize(word)>` で `chrome.storage.local` に保存する。設定は `settings` キーに保存する。
- `lib/store.js` の `normalize()`（trim・`’`→`'`・空白の連結・小文字化）を変えると、既存の単語のキーと一致しなくなる。変更しない。
- エントリの項目（`word`, `meaning`, `note`, `contexts[]`, `addedAt`, `updatedAt`, `lookupCount`, `lastLookedUp`, `stats{correct, wrong, streak, lastTested, lastResult}`）を削除・改名しない。項目を足すときは `normalizeEntry()` と `createEntry()` で既定値を補い、古いデータでも動くようにする。
- 単語帳の JSON 書き出し・読み込みは、以前書き出したファイルを読み込めるように保つ（読み込みは `normalizeEntry()` を通る）。
- 設定の項目を足すときは `DEFAULT_SETTINGS` に既定値を入れる。`content.js` にも既定値の複製がある（下記）。

## 構成上の注意

- `content.js` はコンテンツスクリプトなので ES モジュールにできず、`lib/store.js` を import できない。設定の既定値と `chrome.storage` の読み取りを独自に持っている。設定や保存まわりを変えるときは両方を揃える。
- 保存・DeepL 呼び出しは `background.js` が `chrome.runtime.onMessage` で受ける。`content.js` からは `send({ type: ... })` で依頼する。
- `test.html` / `test.js` は単語テストの画面であり、自動テストではない。

## PDF ビューア（pdfviewer.html / pdfviewer.js）

- ブラウザ標準の PDF ビューアには拡張機能が入り込めないので、PDF.js の `PDFViewer` で自前のビューアを作り、`content.js` を `<script>` で読み込んで再利用している。
- `content.js` との約束は `window.READING_ASSISTANT_EMBED = { container, source(node), tabId }`。未定義なら普通の Web ページとして動く。PDF 用の分岐は `embed()` があるときだけにし、Web ページでの動作を変えない。
  - `container`：スクロールする要素（`#viewerContainer`。`PDFViewer` は `position: absolute` を要求する）。UI はこの中に置き、座標もこの要素基準（`view()` / `toUIRect()`）。
  - `source(node)`：文脈の出典 `{ url, title }`。url は元の PDF の URL に `#page=N` を付けたもの。「ファイルを開く」で開いたときは空。
  - テキストレイヤーの行末は `<br>` なので、文脈の文は `textLayerText()` で行末を空白に置き換えて作る。
- 拡張機能のページにはコンテンツスクリプトが届かないため、右クリック「〜を調べる」は `chrome.runtime.sendMessage({ type: 'lookup-selection', tabId })` で全体に送り、`content.js` 側でタブ ID を照合する。
- ポップアップは `content.js` に `{ type: 'page-info' }` を送って `document.contentType` で PDF かどうかを判定する（届かなければ URL の `.pdf` で判定）。
- 他サイトの PDF は `optional_host_permissions` を、そのサイトの分だけ `chrome.permissions.request` で求める（ボタンのクリック直後に呼ぶ必要がある）。最初から全サイトの `host_permissions` を要求しない。
- 選択範囲のずれを防ぐための設定（どちらも外さない）:
  - `pdfviewer.html` の `:where(.pdfViewer, .pdfViewer *) { box-sizing: content-box; }`。`pages.css` の `* { border-box }` がページの枠線に効くと、絵だけ縮んでテキストレイヤーとずれる。
  - `pdfviewer.js` で `#viewer` に PDF の言語（無ければ `''`）を `lang` として付ける。PDF.js はその言語の canvas で文字幅を測るが、テキストレイヤーが `<html lang="ja">` を継承すると汎用フォントが日本語フォントになり、幅が合わない（serif で約 +21%、sans-serif で約 +4%。ヘッドレス Chrome で実測）。
- PDF は信頼できない入力として扱う。`annotationMode: ENABLE`（リンクのみ、フォーム・スクリプトなし）、`isEvalSupported: false`、外部リンクは `noopener`。開く URL は http / https / file だけ受け付ける。

## lib/pdfjs（同梱ライブラリ）

- `pdfjs-dist` 4.10.38 を npm のレジストリから取得し、`integrity`（sha512）を照合して未改変のまま置いている（`VERSION.txt`）。中のファイルは編集しない。
- `pdf.min.mjs` と `pdf_viewer.mjs` はバージョンが一致しないとエラーになる。更新するときは `build/`・`web/`・`cmaps/`・`standard_fonts/` をまとめて同じバージョンに差し替え、ハッシュを照合して `VERSION.txt` を更新する。
- 4.x は wasm を使わないので CSP は既定のまま。5.x に上げる場合は wasm と API の変更を確認する。

## セキュリティ上の約束

- Web ページ由来の文字列（選択語・文脈・訳）は `textContent` / `createElement` で表示する。`innerHTML` は固定の HTML / CSS にだけ使う。
- ページ上の UI は `attachShadow({ mode: 'closed' })` の中に作る。中の要素には `root` 変数経由でだけ触る（`host.shadowRoot` は null になる）。UI の内側かどうかの判定は `e.composedPath().includes(host)` を使う。
- CSV 書き出しでは、`= + - @` やタブ・CR で始まる値の先頭に `'` を付ける（数式の混入対策。`wordbook.js` の `q()`）。
- DeepL の API キーは設定画面で入力して `chrome.storage.local` に保存する。コードやリポジトリには絶対に書かない。
- 権限（`permissions` / `host_permissions`）は最小限に保つ。広い権限が必要なときは `optional_host_permissions` にして、使うときに求める。`externally_connectable` は追加しない。

## 選択できる語句の条件（content.js）

- `WORD_RE`：先頭は英字で、8 語まで。数字・`'` `’` `-`・語の間のカンマを使える。
- `MAX_PHRASE_LEN`：80 文字まで。
- `EDGE_PUNCT_RE`：前後の引用符・括弧・句読点は判定の前に取り除く。
- 9 語以上の文は対象外にしている（文章を選ぶたびに「訳」ボタンが出ないようにするため）。
- 条件を変えたら README の「ドラッグで選択（8語まで）」も直す。

## 開発環境と確認方法

- Windows。シェルは PowerShell 5.1 と Git Bash。
- **Node.js と Python は入っていない**。`node --check` などは使えない（`python` は Microsoft Store の案内が起動して止まるので呼ばない）。
- JS の構文チェックは、Chrome を `--headless=new --dump-dom` で起動し、ファイルを base64 で埋め込んだ HTML の中で `new Function()`（クラシックスクリプト）または `import('data:...')`（モジュール）で解析させる。モジュールの「Failed to resolve module specifier」は import 先が無いだけで、構文は通っている。
- PowerShell 5.1 は `’` などの全角引用符を文字列の区切りとして扱う。正規表現を PowerShell で試すときは `[char]0x2019` のように文字コードで書き、スクリプトファイルにして実行する（.NET の正規表現は、ここで使う範囲では JS と同じ挙動）。
- 動作確認は `chrome://extensions` で拡張機能を再読み込みし、実際のページで行う。自動テストは無いので、ブラウザで確認できていないときはその旨を伝える。

## Git

- リモート：`https://github.com/Shou3377/reading_assistant`（private）。SSH キーが無いので HTTPS で push する（`gh auth setup-git` を設定済み）。
- ブランチは `main`。改行コードの「LF will be replaced by CRLF」警告は無害。
- コミットメッセージは英語で、要点を箇条書きにする。保存形式に影響しないときは、そのことを本文に書く。
