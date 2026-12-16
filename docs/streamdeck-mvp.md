# Phase 4 独自Stream Deck MVP

2026-12-16。ユーザー方針変更により、通常操作はHiFi ControlではなくMODEL M1専用の独自プラグイン（従来比較のB）を採用する。HiFi Controlの購入・導入は行わない。

## 採用方式と互換性

TypeScript 5.9.3、Node.js、公式SDK `@elgato/streamdeck` 3.0.8、net/dgram、イベント駆動の単一状態所有者を採用。開発用Nodeは24.18.0、Stream Deckは8.0.0.24582、付属Nodeは24.22.1を実測した。manifestはNode 24とStream Deck 7.1以上、Windowsを指定する。標準導入後に専用プロセス1つと実タッチ音量表示を確認し、回転/押下による操作は未検証。

[公式開始ガイド](https://docs.elgato.com/streamdeck/sdk/introduction/getting-started/)、[実行環境](https://docs.elgato.com/streamdeck/sdk/introduction/plugin-environment/)、[ダイヤルAPI](https://docs.elgato.com/streamdeck/sdk/guides/dials/)、[設定API](https://docs.elgato.com/streamdeck/sdk/guides/settings/)を確認した。ドキュメント表示版は3.0.6だったが、npm registryで3.0.8を確認して固定し、実際の型定義とビルドで互換性を検証した。

公式CLI 1.10.7、esbuild 0.28.2、Node型定義24.19.5は開発依存。ユーザー承認後にプロジェクト内へ導入し、lockfileを管理する。SDK 3系の標準decoratorを使用し、旧experimentalDecorators方式は使わない。SDKを含むバンドルを公式CLIでvalidate/packし、追加のランタイムnpm installを不要にする。[公式パッケージ化](https://docs.elgato.com/streamdeck/cli/commands/pack/)

## 責務と既存資産

```mermaid
flowchart LR
    PI[設定画面] -->|公式SDK・設定保存| Plugin[VolumeAction]
    Dial[ダイヤル回転・押下] --> Plugin
    Plugin --> Controller[M1Controller 音量ガード・保留制御]
    Controller --> Observer[Phase 3 Observer 状態・復旧]
    Observer --> Session[HEOS TCP Session]
    Observer --> Discovery[SSDP dgram]
    Session <-->|LAN| M1[MODEL M1 正本]
    Observer -->|観測スナップショット| Plugin
    Plugin -->|setFeedback| Screen[タッチ表示]
```

既存 `src/heos-events.cjs` のSSDP、JSON分割、イベント分配、初期/再接続時取得、シリアル照合、バックオフ、unknown処理を継承する。追加した拡張点はSessionの許可判定/送信直前フックとObserverのSessionファクトリー。既定Sessionの読み取り許可リストは維持し、観測スクリプトからアンプ操作はできない。型宣言を追加してTypeScript境界を明示した。

書き込み用Sessionはプラグイン内だけで生成し、厳密なset_volume/set_mute以外の操作を追加しない。最終送信時にはControllerが発行した接続世代付きの操作許可も必要。Property Inspectorへ任意HEOSコマンドの送信口を提供しない。

プラグインは対象一台・接続一系統を複数ダイヤルで共有する。設定の再読み込み/変更時は旧Controllerを停止して保留を消し、新しいControllerへ置き換える。別のHTTPサーバー、ローカルサービス、外部クラウドは設けない。

## MVP実装状況

| 必須項目 | ソフトウェア実装/模擬検証 | 実機受入 |
| --- | --- | --- |
| SSDP検出と対象固定 | 検出画面・シリアル保存・接続ごとの照合 | 設定画面からの検出・対象保存をユーザー確認 |
| TCP/音量取得 | 既存Observerを統合 | 導入後のタッチ表示と独立読取の音量が一致 |
| ダイヤル音量/押下ミュート | 公式SDKイベント、絶対値設定、事前/事後確認 | 未検証 |
| タッチ表示 | 独自レイアウト、確認済みlevel/mute、未確定は-- | MODEL M1・現在音量・操作無効をユーザー確認。MUTE表示は未試験 |
| 外部操作同期 | 既存イベント反映、補助ポーリング | Phase 3実測と旧版UIの追従をユーザー確認。新版は未検証 |
| 通常音量と本体上限 | HEOS値0〜100。独自上限なし。本体上限はHEOSアプリで管理 | v0.2.0.0導入済み。修正版は再確認待ち |
| 切断復旧/再購読 | 保留破棄、再検出・再照合・全取得 | Phase 3実測あり。操作併用未検証 |
| Stream Deck再起動 | 公式グローバル設定から復元し、起動時は読取だけ | 模擬プロセス再起動のみ |
| ビルド/パッケージ | 型検査、公式validate/pack成功 | 標準関連付けから導入済み |

通常音量・設定移行と回転処理の詳細、ビルド手順は [開発README](../streamdeck/m1/README.md)に記載する。実機操作承認は未取得で、実機への書き込みコマンドは今回送信していない。

v0.1.0.0時点の実機読み取りスモークではwritesEnabled=false、maximumVolume=nullに固定し、対象M1を検出・照合してreadyへ到達、音量/ミュートが既知になることを確認した。読み取り・購読等の要求18件、アンプ状態変更要求0件。結果はGit除外の `logs/phase4-readonly-smoke.local.json` に保存し、観測プロセスは終了した。v0.1.1.0の追加検証はオフラインのみ。

## 自動テスト

既存21件を含む共通HEOS試験23件を維持。v0.2.0.0のプラグイン試験21件は、旧設定の操作無効移行、0〜100の端点、20を超える操作、無変換の外部値表示、音量50でのミュート解除、切断復旧・保留破棄・非再送、競合・再同期失効、完全一致する1回の送信許可、設定保存と再起動を検証する。

SDK試験は実際のバンドル済み公式SDKをループバックWebSocketホストへ接続し、登録、willAppear、dialRotate/dialUp、設定保存/再読込、未知値表示を確認する。M1へは接続しない。新版プラグイン21件もStream Deck付属Node 24.22.1で成功した。共通HEOS側にも切断反復と安定後のバックオフ復帰2件を追加し、新版は23件と21件で合計44件。実機の再起動・長時間試験の代替にはならない。

v0.1.1.0の再同期失効と送信許可、切断反復の試験は修正前の失敗を確認してから修正後の成功を確認した。リリース確認は `scripts/Test-M1Plugin.ps1` でまとめて実施し、版・パッケージ内容・SHA-256のレポートをdistへ保存する。

送信直前のガードで拒否しただけの要求は通信断として扱わない。実際に送信許可を消費した後で結果不明となった場合に接続を閉じる。旧版の上限超過によるミュート解除拒否は廃止した。

## 制約と次の作業

HEOSはクライアント間の排他や原子的な読取後書込を提供しない。増加幅は直前の確認済み値を基準に制限するが、送信直後に別クライアントが操作した場合の実音量差を完全に保証できない。通常音量は0〜100を使用し、出力制限はM1本体へ委譲する。UPnPや本体上限の取得は操作条件に含めない。

送信後の確認に失敗した場合は予測値を出さず接続を作り直す。スムーズさより、要求の破棄と確認を優先するMVPである。固定1段階・最短200msの感度は、承認後の実機試験で評価する。長時間の再接続反復、NIC変更、スタンバイ、省電力、複数アクションの実用性は残件。

標準導入と操作無効の音量表示は確認済み。次は新版導入承認と、HEOSアプリで安全な本体上限を設定したとのユーザー確認を得て、無効時の操作・同期・小さな変更・復旧の受入試験。入力・再生・メディア表示はMVP安定化後に追加し、電源/EQは実現性調査から進める。実施範囲と未確認点は [受入記録](m1-acceptance.md)を参照する。

## v0.2.0.0の訂正

旧maximumVolume欄とHEOS値のソフトウェア上限を削除。設定schemaVersion=2へ移行し、旧値が保存されていれば対象とLAN設定を引き継ぎ、操作無効として保存する。新版で明示的に有効化すると0〜100を操作する。起動・保存・移行時はアンプへ設定を書き込まない。ネイティブVolume Limit・EQ等は将来調査へ分離し、XML依存は追加しない。[音量モデル](m1-volume-model.md)を参照。v0.2.0.0はその後承認を得て導入し、移行と基本操作をユーザー確認した。

## 受入で判明した競合の修正（v0.2.1.0）

音量変更ごとに確認中表示へ戻る報告を受け、送信後確認中の通知を送信前の競合と同じ扱いにしていた問題を模擬再現した。修正版は観測済みイベントを保持し、確認応答だけを捨てて接続を維持する。送信前の競合破棄と世代・再同期の失効は維持。追加1件を含む計45件が成功し、付属Nodeでもプラグイン22件が成功した。公式validate/pack済み。修正版は未導入で、連続操作・再起動・通信断の実機受入は保留中。[受入記録](m1-acceptance.md)を参照。
