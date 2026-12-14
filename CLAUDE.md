# 英会話練習（2026-12-14 作り始め）

4月の海外旅行に向けた、旅行で使う英会話の練習ソフト。iPhone（Safari）と PC（Edge）のブラウザで使う。

## 決まったこと（ユーザーと決めた）
- 練習したいことを日本語で書く（単語・短い文・会話）→ AI が**日常の自然な英語**にする（教科書の英語にしない）
- **立ち止まって考える**流れ：日本語を見て考える（時間制限なし・ヒント）→ 英文・お手本の声・**ことばのしくみ**（簡単な文法の説明）→ 押している間だけ録音 → 判定 → 合格まで何度でも
- 発音は **Azure の発音評価で測り**（単語・音ごとの点）、**Gemini がその点数をもとに説明**する（Gemini だけだと当て推量になるため）
- 厳しさ3段階（`LEVELS`）：だいたい通じればOK（発音60・単語35）／ふつう（75・55）／先生レベル（88・72）
- 会話の練習は、相手は**こちらが押すまで待つ**。ヒント・日本語で言うと？・もう一度・ゆっくり
- 見本：`見本/画面の見本.html`（ユーザーが「この形で」と決めた）

## ファイル
```
index.html   入れ物（Azure の音声の部品 1.53.0 を jsDelivr から読む）
app.js       ぜんぶ（保存・録音・Azure・Gemini・画面）
style.css    見た目
icon.png     ホーム画面のアイコン
tools/serve.js  確認用のサーバー（http://localhost:8790/）
```

## 作りの要点
- 保存：localStorage `eikaiwa.v1`（設定とキー・練習）。**機器ごと**なので、設定の「写す／取り込む」で移す
- 録音：Web Audio で生の音を集め 16kHz・16bit に直し、Azure の push stream に入れて連続認識（区切りごとの結果を `mergeAssess` で1つに）。iPhone のため ScriptProcessor を使う
- 声：Azure の声（SSML、ゆっくりは rate −35%）を AudioContext で鳴らす（iPhone は通信のあとの audio.play() が止められるため）。作った声は覚えて使い回す
- Gemini：キーで使える型の一覧から、新しい Flash 3つと Flash-Lite 2つを候補にする（`geminiModels`・`geminiOrder`）。2.5秒で返事がなければ次の型にも同時に聞く。答えは JSON
- 版：直して公開するときは `app.js` の `VERSION` と `index.html` の `?v=` を一緒に上げる（Edge が古い app.js を使い続けたため）。設定の画面のいちばん下に「版：」が出る
- Gemini の無料の上限（2026-12 の AI Studio）：Flash は1日20回、Flash-Lite は1日500回。英文づくりは Flash、先生の説明は Flash-Lite を先に使い、上限・混雑・遅い型は休ませて次の型へ（型ごとの速さは設定に保存）
- 確認：`?demo` を付けて開くと、キーなしで流れだけ動く（点数と先生の言葉はでたらめ）

## まだ
- キーは 12/14 に作った（Azure：eikaiwa-speech-0923・F0・Japan East、Gemini：AI Studio の「英会話練習」）。PC の Edge で声・採点・先生の説明は動いた。iPhone はまだ
- 公開済み（2026-12-14、ユーザーの承認）：https://jm0923-beep.github.io/eikaiwa-renshu/ （GitHub jm0923-beep/eikaiwa-renshu・公開・GitHub Pages の main）。直したら commit・push すると1〜2分で変わる
- **続き**：足す練習方法を8つ提案した（`練習方法の提案.md`）。ユーザーがどれを作るか選ぶ所から。作る前に「保存して開き直すとこう見える」例で確かめる
