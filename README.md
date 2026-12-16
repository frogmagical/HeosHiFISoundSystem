# HeosHiFISoundSystem

Marantz MODEL M1とKEF LS50 Metaを中心に、Windows PCからのネットワーク制御、Stream Deck連携、状態監視、自動化を育てるプロジェクトです。

音声経路（将来: PC → USB-DDC → TOSLINK → M1 → スピーカー）と制御経路（Stream Deck → PC → LAN → M1）を分離します。DDC未接続でもネットワーク調査は可能です。

## 現在の到達点

2026-12-16、Windows PowerShell 5.1でSSDP検出、TCP 1255接続、指定のHEOS読み取り7コマンドの成功を実機確認しました。現在の実装は読み取り専用です。操作・イベント同期・常駐監視・Stream Deck連携は設計段階です。

## 調査の再実行

Windows PowerShell 5.1と標準.NETを使用します。追加インストールは不要です。同じLANに接続したPCから、リポジトリルートで実行します。

```powershell
.\scripts\Test-HeosConnection.ps1
```

デフォルトゲートウェイを持つIPv4インターフェースからSSDPを送信します。VPNや複数NIC環境では `-LocalAddress '<PCのLAN側IPv4>'` で明示できます。SSDPが通らない場合のみ `-DeviceAddress '<確認済みの機器アドレス>'` を一時指定します。スクリプトは常にSSDPを試行し、明示アドレスがあれば問い合わせ先を置き換えます。

機種名は実機応答の `Marantz MODEL M1` と完全一致で検証します。候補が複数の場合は `-PlayerId '<実測値>' -ExpectedSerial '<実測値>'` で絞り込んでください。機器アドレスがCLI接続先と異なるプレーヤーが返る場合もあるため、将来の書き込みではシリアル番号を必須にします。

結果は `logs/heos-assessment.local.json` に上書き保存されます。IP、シリアル、機器名、サービス利用者名、楽曲情報を含み得るため非公開扱いです。成功セッションが1件以上なら終了コード0、それ以外は1です。各セッションの `Successful` と `Commands` で部分的失敗も確認してください。機器が検出されない場合、LAN接続・VPN・マルチキャスト経路を確認します。スクリプトはファイアウォールやWindows設定を変更しません。

`config/heos.example.json` は将来の制御設定の雛形です。実環境用は `config/heos.local.json` にコピーします。現スクリプトはJSONを読み込まず、引数で設定します。最大音量の `null` は未決定を表し、将来の実装は上限未設定なら書き込みを拒否する方針です。

## 構成

| パス | 責務 |
| --- | --- |
| `docs/` | アーキテクチャ、仕様と実測の区別、判断、ロードマップ |
| `src/` | 再利用可能な通信・検出モジュール |
| `scripts/` | 人が実行する調査・保守の入口 |
| `config/` | 公開テンプレートとGit除外の実環境設定 |
| `streamdeck/` | 連携比較、受入条件、将来のプラグイン |
| `tests/` | 実機に依存しない通信テスト |
| `logs/` | Git除外の生ログ・調査結果 |

## 検証

インストール済みのNode.js 24とWindows PowerShellを使用し、依存パッケージなしでローカル模擬サーバーを起動します。アンプには接続しません。

```powershell
node --test tests/heos-readonly.test.cjs
git diff --check
```

詳細は [実機調査](docs/heos-assessment.md)、[API](docs/heos-api.md)、[設計](docs/architecture.md)、[Stream Deck比較](streamdeck/README.md)、[ロードマップ](docs/roadmap.md)を参照してください。

## Git運用

ソース・設計・テスト・テンプレートのみ管理します。実IP、MAC、シリアル、認証情報、トークン、個人情報、環境設定、生ログはコミットしません。Conventional Commitsを基本とし、既存変更を破棄せず、force pushは禁止します。Pushにはユーザー承認が必要です。ライセンスは未選定です。
