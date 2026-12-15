# 英会話（自分専用の英会話練習アプリ）

iPhone のホーム画面から使う PWA です。サーバーはなく、ブラウザから直接 Azure Speech と Gemini API を呼びます。

- **フリートーク**: AI（アメリカ英語の男性の声）と日常会話。マイクボタンを長押ししている間だけ録音。最大10分。終了後に自分の発言を添削（間違いは赤の取り消し線、修正は緑）、発音を単語ごとに色分け。
- **瞬間英作文**: 20レベル × 30問（毎回ランダムに10問）。8問以上正解で次のレベルが開く。
- **復習**: 間違えた文を 1→3→7→14→30日後 に出し直す。

## 使い始めるまで

### 1. Azure Speech のキーを取る

1. https://portal.azure.com にサインイン（Microsoft アカウント。初回はクレジットカード登録あり）
2. 上の検索欄で「Speech」と入力し「音声サービス（Speech services）」→「作成」
3. 次のように入力して「確認と作成」→「作成」
   - リソースグループ: 新規作成（名前は何でもよい。例: `eikaiwa`）
   - リージョン: **Japan East**
   - 名前: 何でもよい（例: `eikaiwa-speech-自分の名前`）
   - 価格レベル: **Free F0**（音声認識 月5時間・読み上げ 月50万文字まで無料）
4. できたリソースを開き、左メニュー「キーとエンドポイント」の **キー1** と **場所/地域（japaneast）** を控える
5. （推奨）「コストの管理」→「予算」で月500円などの予算アラートを設定

### 2. Gemini の API キーを取る

1. https://aistudio.google.com/apikey に Google アカウントでサインイン
2. 「API キーを作成」→ 表示されたキーを控える

### 3. 公開する（GitHub Pages、無料）

1. GitHub のこのリポジトリを開き、Settings → General の一番下「Change repository visibility」で **Public** にする
   （キーはリポジトリに入っていないので公開しても安全です）
2. Settings → Pages → 「Build and deployment」の Source を **GitHub Actions** にする
3. Actions タブで「Deploy to GitHub Pages」を開き「Run workflow」→ 1〜2分で完了
4. `https://<GitHubユーザー名>.github.io/<リポジトリ名>/` が公開URL

### 4. iPhone に入れる

1. iPhone の Safari で公開URLを開く
2. 共有ボタン →「ホーム画面に追加」
3. ホーム画面のアイコンから開き、⚙️ 設定で Azure のキー・リージョンと Gemini のキーを入力
4. それぞれ「接続テスト」を押して ✓ が出ればOK（Azure は男性の声が流れます）

## 開発

```bash
npm install
npm run dev       # 開発サーバー
npm run build     # dist/ に出力
node scripts/build-questions.mjs   # data/*.txt から問題JSONを作り直す
```

- 問題は `data/questions-*.txt`（`日本語|英語` を1行1問）。編集したら上のスクリプトを実行。
- 会話用・添削用の Gemini モデル名は設定画面で変更できます（初期値: `gemini-flash-lite-latest` / `gemini-flash-latest`）。
- 学習データはブラウザ内（IndexedDB）にだけ保存されます。設定画面から JSON で書き出し・読み込みできます。
