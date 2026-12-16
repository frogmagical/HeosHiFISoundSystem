# HiFi Control要件評価

確認日: 2026-12-16。公式サイトとElgato掲載情報による机上評価。インストール、購入、M1でのHiFi Control操作は行っていない。

## 機能対応

| 要件 | 公式情報 | 本環境での評価 |
| --- | --- | --- |
| MODEL M1 | 対応機種一覧に明記 [1] | 候補として適合。全機能の実測保証ではない |
| Plusダイヤル | Amplifier Volume、回転調整・押下ミュート [2][3] | 操作要件に合う。実機未検証 |
| 音量表示 | ライブフィードバック、ダイヤル表示 [2] | 数値の単位・範囲・更新遅延を要確認 |
| 音量変更 | HEOS音量、デバイスごとの上限・書き込み直列化 [4][5] | M1のCLI levelと表示単位の対応、ダイヤルでの上限適用を要実測 |
| ミュート | キー/ダイヤル押下、表示反映 [2][3] | 機能あり。iPhone変更時の表示を要確認 |
| 入力 | キー選択、ダイヤルの入力選択 [2] | M1の物理入力列挙と無信号時の挙動を要確認 |
| 外部操作同期 | HEOSイベント受信を案内 [4] | 期待できる。M1からの通知は独自監視で確認するが、HiFi Control UI反映は未検証 |
| 電源/スタンバイ | HEOS CLI外のAVR制御に限定 [4] | M1対応は確認できない。適合判定に含めない |
| 再生/曲送り/情報 | プラグインの再生・Now Playing [2][3] | サービス依存。M1で要実測 |

M1はマルチゾーンAVRとして扱わない。公式のゾーン操作注意をM1の対応根拠に転用しない。また、HEOSの0〜100を独自にdBへ読み替えない。

## ライセンスと費用

公式価格ページ [6] の直接取得結果を優先する。通貨はEUR、税・日本円換算・購入時総額は未確認。

| エディション | 掲載価格 | 選定上の違い |
| --- | --- | --- |
| Essentials Lifetime | €14.99買い切り | 保存機器1、PC2台、基本Stream Deck操作、上限設定 |
| Advanced Monthly | €4.99/月 | 保存機器3、詳細操作・特定機器選択 |
| Premium Monthly | €9.99/月 | 保存機器無制限。M1単体では過剰と判断 |
| Advanced Lifetime | €199買い切り | 保存機器3、PC3台、詳細操作 |

新規の試用は14日間のEssentials相当。試用終了後は制御が停止する。既存のLegacy Freeは既存インストールに紐づくため、新規導入で利用できる前提にしない。買い切りは初回オンライン認証後にオフライン利用でき、v1.x更新を含む。将来のメジャー版は別扱いになり得る。[6][7]

価格ページ、検索結果の古いFree/Standard案内、Marketplace本文の無料・旧要件記述には不整合がある。Marketplace詳細欄と提供元の現行セットアップはStream Deck 7.4以上を示す。購入・導入時に再確認する。特定機器をアクションで明示指定する機能はAdvanced以上とされるため、Essentialsの「現在選択中の機器」運用で対象を確実に固定できるかが分岐点になる。[2][3][6]

## 常駐・外部依存・共存

HiFi ControlアプリとStream Deckアプリの両方の実行が必要。プラグインとアプリは別々に更新される。接続は同一PC上の連携とLANのHEOSが基本。通常のアンプ操作に新しいクラウド中継を設ける必要はないが、購入・初回認証・更新取得は外部サービスに依存する。[2][8]

有料音楽サービスのブラウズ等にはHEOSサインインが別途必要になる。これはLAN上の音量・ミュート監視とは区別する。外向き通信の完全な一覧や遮断時挙動は未測定で、「完全に外部通信しない」とは保証しない。[4]

独自監視とのTCPレベルの併用は実現可能と考えられるが、HiFi Controlを起動しての共存は未検証。独自側を読み取り専用にして操作主体をHiFi Controlに限定すれば、書き込み競合を避けやすい。両者が音量を変更する設計は採らない。独自監視の上限設定ではHiFi Controlの操作を制限できない。

HiFi ControlのローカルWebSocket連携を活用する案もあるが、外部開発向けのAPI安定性、ライセンス、認証、バージョン互換性は未確認。非公開API依存の連携を必須にしない。

## 導入後に判定する条件

上限設定が実際のダイヤル操作にも適用されること、対象M1を誤認しないこと、Windows音量が独立していること、iPhone変更時の表示と切断復旧が正しいことを優先する。すべてを満たせば既存製品だけで通常操作を行う案を採用する。インストール承認と操作承認は次段階で扱う。

## 参照

- [1 対応機種](https://hificontrol.com/supported-devices)
- [2 Stream Deck連携](https://hificontrol.com/kb/stream-deck)
- [3 Elgato Marketplace](https://marketplace.elgato.com/product/hifi-control-ec6f1d5c-35d9-4a10-83f3-f53f6679f46d)
- [4 HEOSプラグイン](https://hificontrol.com/kb/device-plugins/heos)
- [5 音量処理と安全性](https://hificontrol.com/kb/features/volume-control)
- [6 料金・エディション・認証](https://hificontrol.com/pricing)
- [7 セットアップと試用](https://hificontrol.com/kb/application/setup-wizard)
- [8 Stream Deckセットアップ](https://hificontrol.com/kb/stream-deck/setup)
