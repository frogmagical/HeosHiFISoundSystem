# HeosHiFISoundSystem

Marantz MODEL M1とKEF LS50 Metaを中心に、Windows PCからのネットワーク制御、Stream Deck連携、状態監視、自動化を育てるプロジェクトです。

音声経路（将来: PC → USB-DDC → TOSLINK → M1 → スピーカー）と制御経路（Stream Deck → PC → LAN → M1）を分離します。DDC未接続でもネットワーク調査は可能です。

## 現在の到達点

v0.3.1.0は、MODEL M1の日常操作をまとめた独自Stream Deckプラグインです。v0.3.0.0での導入・配置と接続は確認済みで、今回アクションの公開方式を用途別に変更しました。TypeScript・Elgato公式SDKを使い、通信をプラグイン内で処理します。別の常駐アプリやHiFi Controlは不要です。

| 機能 | 状態 |
| --- | --- |
| 音量0〜100・ミュート・iPhoneとの同期 | v0.2.1.0で実機確認済み。ボタン操作とダイヤル感度1〜5を追加 |
| 入力 | 実機が列挙した光デジタル・HDMI・アナログ、現在入力表示、順送り |
| HEOS | キュー内の現在曲または先頭曲を再開。空のキューでは実行しない |
| 再生 | 再生・一時停止・切替・次/前・状態表示。音源による制約あり |
| 曲情報 | 曲名・アーティスト・アルバム・アート。通常ボタン/ダイヤルに対応 |
| 本体設定 | Bass/Treble、Direct、Bass Boost、実機が列挙するサウンドモード/フィルター。書込は模擬確認のみ |
| 本体Volume Limit | 読み取り・表示。値域と意味が未確定のため変更は未対応。通常音量とは独立 |
| Bluetooth切替・電源/スタンバイ | M1で使える制御方法を確定できず未対応 |

入力列挙と本体設定の読み取りは実機でも成功しました。新機能の実機変更試験は行っていません。現在の実機ではサウンドモードにSTEREOのみ、フィルターにFILTER_1/FILTER_2が列挙されます。詳細と既知の問題は [プラグインREADME](streamdeck/m1/README.md)、API根拠は [API調査](docs/heos-api.md)を参照してください。

v0.3.1.0で23種類の用途別アクションを直接公開しました。表示専用アクションの再生操作を取り除き、設定画面は各機能の項目だけを表示します。既存UUIDと配置は維持し、旧汎用アクションは互換用として非表示で残します。

## 開発方針

個人利用を前提に、機能実装と基本動作・日常の操作性を優先します。KISS/YAGNIを重視し、完成済みの音量機能を不必要に再設計しません。型検査・ビルドと既存自動テストを維持し、重要な新規ロジックだけ模擬確認します。詳細な通信断・長時間耐久・機能ごとの受入を必須にせず、問題が起きたらローカルログから直します。

リポジトリ編集、合理的なプロジェクト内依存追加、ビルド、パッケージ、プラグイン更新・必要なStream Deck再起動、読み取り、ローカルコミットは包括承認済みです。Push、重要なWindows設定、購入/グローバル導入、ファームウェア、危険な再生/大音量、永続設定の実機変更試験、破壊的変更は別途承認を得ます。確認事項はまとめて扱います。

導入・使い方は [プラグインREADME](streamdeck/m1/README.md)、設計は [アーキテクチャ](docs/architecture.md)、変更履歴は [CHANGELOG](CHANGELOG.md)を参照してください。既存の調査・受入資料は履歴として保持し、現在の方針を優先します。

## 調査の再実行

Windows PowerShell 5.1と標準.NETを使用します。追加インストールは不要です。同じLANに接続したPCから、リポジトリルートで実行します。

```powershell
.\scripts\Test-HeosConnection.ps1
```

デフォルトゲートウェイを持つIPv4インターフェースからSSDPを送信します。VPNや複数NIC環境では `-LocalAddress '<PCのLAN側IPv4>'` で明示できます。SSDPが通らない場合のみ `-DeviceAddress '<確認済みの機器アドレス>'` を一時指定します。スクリプトは常にSSDPを試行し、明示アドレスがあれば問い合わせ先を置き換えます。

機種名は実機応答の `Marantz MODEL M1` と完全一致で検証します。候補が複数の場合は `-PlayerId '<実測値>' -ExpectedSerial '<実測値>'` で絞り込んでください。機器アドレスがCLI接続先と異なるプレーヤーが返る場合もあるため、将来の書き込みではシリアル番号を必須にします。

結果は `logs/heos-assessment.local.json` に上書き保存されます。IP、シリアル、機器名、サービス利用者名、楽曲情報を含み得るため非公開扱いです。成功セッションが1件以上なら終了コード0、それ以外は1です。各セッションの `Successful` と `Commands` で部分的失敗も確認してください。機器が検出されない場合、LAN接続・VPN・マルチキャスト経路を確認します。スクリプトはファイアウォールやWindows設定を変更しません。

`config/heos.example.json` を `config/heos.local.json` にコピーして実環境値を設定します。接続テストはJSONを読み込まず引数を使い、イベントモニターはJSON内のモデルとシリアル・接続/検出設定を読みます。このテンプレートは観測用で、プラグインの設定はStream Deck内に別途保存します。本体Volume Limitはどちらの設定にも含めません。

## イベント観測

PowerShellと既存Node.jsの標準機能を使用します。ローカル設定の `device.serial` が必須です。

```powershell
.\scripts\Watch-HeosEvents.ps1 -DurationSeconds 300
```

ready後にiPhoneで操作すると、通知と再取得した状態をGit除外のJSONLへ記録します。終了はコンソールに `stop` を入力します。イベント購読、heartbeat、読み取り以外のコマンドは拒否します。電源状態は不明値のまま保持します。入力切り替え時の `unknown` は不明な再生状態として扱います。詳しい実測範囲と再実行方法は [イベント検証](docs/heos-events.md)を参照してください。

## 構成

| パス | 責務 |
| --- | --- |
| `docs/` | アーキテクチャ、仕様と実測の区別、判断、ロードマップ |
| `src/` | 再利用可能な通信・検出モジュール |
| `scripts/` | 人が実行する調査・保守の入口 |
| `config/` | 公開テンプレートとGit除外の実環境設定 |
| `streamdeck/` | 独自プラグイン、型検査/ビルド/パッケージ、SDK模擬テスト、連携資料 |
| `tests/` | 実機に依存しない通信テスト |
| `logs/` | Git除外の生ログ・調査結果 |

## 検証

インストール済みのNode.js 24とWindows PowerShellを使用し、依存パッケージなしでローカル模擬サーバーを起動します。アンプには接続しません。

```powershell
node --test tests/heos-events.test.cjs tests/heos-readonly.test.cjs
git diff --check
```

独自プラグインは `streamdeck/m1` で `npm test`、`npm run validate`、`npm run pack` を実行します。承認済み開発依存をプロジェクト内へ導入し、グローバル導入は不要です。成果物はGit除外の `streamdeck/m1/dist/` に生成されます。

全回帰・型検査・ビルド・パッケージ内容の確認をまとめて行う場合は、ルートで `.\scripts\Test-M1Plugin.ps1` を実行します。[実機受入記録](docs/m1-acceptance.md)は音量機能の確認履歴です。今後の機能追加の必須手順ではありません。

詳細は [実機調査](docs/heos-assessment.md)、[API](docs/heos-api.md)、[設計](docs/architecture.md)、[Stream Deck比較](streamdeck/README.md)、[ロードマップ](docs/roadmap.md)を参照してください。

Phase 3の成果は [イベント](docs/heos-events.md)、[状態管理](docs/state-management.md)、[HiFi Control評価](docs/hificontrol-assessment.md)、[A/B/C方式比較と推奨](docs/implementation-options.md)にまとめています。

## Git運用

ソース・設計・テスト・テンプレートのみ管理します。実IP、MAC、シリアル、認証情報、トークン、個人情報、環境設定、生ログはコミットしません。Conventional Commitsを基本とし、既存変更を破棄せず、force pushは禁止します。Pushにはユーザー承認が必要です。ライセンスは未選定です。
