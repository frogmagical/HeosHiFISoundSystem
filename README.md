# HeosHiFISoundSystem

Marantz MODEL M1とKEF LS50 Metaを中心に、Windows PCからのネットワーク制御、Stream Deck連携、状態監視、自動化を育てるプロジェクトです。

音声経路（将来: PC → USB-DDC → TOSLINK → M1 → スピーカー）と制御経路（Stream Deck → PC → LAN → M1）を分離します。DDC未接続でもネットワーク調査は可能です。

## 現在の到達点

2026-12-16、MODEL M1専用の独自Stream DeckプラグインMVPを構築しました。TypeScriptと公式SDKを使い、HEOS通信をプラグイン内に内包します。HiFi Controlは導入しません。

v0.2.1.0を導入済みで、旧設定移行・操作無効時の拒否・iPhone同期・音量増減・ミュート・連続操作と、アプリ再起動後の設定保持をユーザー確認しました。音量変更時の不要な再接続を修正し、再試験ではスムーズな動作を確認しました。通信断の実機試験はユーザー指示で省略し、模擬試験と障害ログを採用します。[受入記録](docs/m1-acceptance.md)に結果をまとめています。

現在のソースは診断記録を補ったv0.2.2.0（未導入）で、46件の自動テストと公式パッケージ検証が成功しています。通常音量はHEOS値0〜100をそのまま扱い、本体Volume LimitはユーザーがiPhoneのHEOSアプリで管理します。UPnP・XML依存は追加しません。[音量モデルと調査](docs/m1-volume-model.md)を参照してください。

開発・導入前の確認は [プラグインREADME](streamdeck/m1/README.md)、採用方式と検証境界は [Phase 4設計](docs/streamdeck-mvp.md)を参照してください。従来の調査スクリプトは引き続き観測専用です。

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

全回帰・型検査・ビルド・パッケージ内容の確認をまとめて行う場合は、ルートで `.\scripts\Test-M1Plugin.ps1` を実行します。[実機受入手順](docs/m1-acceptance.md)には、新版導入の承認・HEOSアプリでの本体上限設定確認と未実施の試験項目をまとめています。

詳細は [実機調査](docs/heos-assessment.md)、[API](docs/heos-api.md)、[設計](docs/architecture.md)、[Stream Deck比較](streamdeck/README.md)、[ロードマップ](docs/roadmap.md)を参照してください。

Phase 3の成果は [イベント](docs/heos-events.md)、[状態管理](docs/state-management.md)、[HiFi Control評価](docs/hificontrol-assessment.md)、[A/B/C方式比較と推奨](docs/implementation-options.md)にまとめています。

## Git運用

ソース・設計・テスト・テンプレートのみ管理します。実IP、MAC、シリアル、認証情報、トークン、個人情報、環境設定、生ログはコミットしません。Conventional Commitsを基本とし、既存変更を破棄せず、force pushは禁止します。Pushにはユーザー承認が必要です。ライセンスは未選定です。
