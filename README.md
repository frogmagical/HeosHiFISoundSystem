# HeosHiFISoundSystem

Marantz MODEL M1専用のStream Deckプラグインを開発し、個人利用でのアンプ操作を便利にするプロジェクトです。将来はHEOS対応機器向けの汎用プラグインへの発展も検討しますが、現時点ではM1専用です（[ロードマップ](docs/roadmap.md)）。

## 現在地

- Version: v0.3.7.0（2026-12-17）
- プラグインは開発者のStream Deck / Stream Deck +へ導入済みで、日常利用中です。
- 初期の個人開発はv0.3.5.0で一区切り。次回の優先事項は [ロードマップ](docs/roadmap.md) のB節を参照してください。

## 利用環境

| 項目 | 内容 |
| --- | --- |
| アンプ / スピーカー | Marantz MODEL M1 / KEF LS50 Meta |
| PC / 操作 | Windows 11、Stream Deck / Stream Deck + |
| 音源 | Spotify / Spotify Connect、HEOS（Apple Musicは解約済み、Spotifyへ移行済み） |
| PC音声 | USB-DDC＋光デジタル（TOSLINK）で接続予定（DDC未着） |

音声経路（PC → USB-DDC → 光 → M1）と制御経路（Stream Deck → PC → LAN → M1）は分離しています。

## 技術構成

- TypeScript / Node.js、Elgato公式Stream Deck SDK
- HEOS CLI（TCP 1255）、SSDPによる機器検出、UPnP/SOAP（本体設定・Volume Limit読取）
- Spotify Web API（Spotify Connectの再生先切替のみ。PKCE認証）
- HEOSイベント購読による状態同期。MODEL M1を状態の正本とする
- 通信はプラグイン内で完結。別途常駐アプリやHiFi Controlは不要

## 機能（公開アクション24種類）

| 用途 | アクション |
| --- | --- |
| 音量制御 | Volume（ダイヤル）、Mute、Volume Up、Volume Down |
| 入力制御 | Optical、HDMI、Analog、HEOS Queue、Spotify Connect、Input Selector（ダイヤル） |
| 再生制御 | Play、Pause、Play / Pause、Previous Track、Next Track |
| 情報表示 | Now Playing、Current Input |
| 本体設定 | Bass、Treble、Bass / Treble（統合ダイヤル）、Direct、Bass Boost、Sound Mode、Digital Filter、Volume Limit |

旧汎用アクション（M1 Volume / M1 Control）は既存配置の互換用として非表示で残しています。

## 操作・UI仕様（v0.3.5.0）

- 通常音量はHEOS値0〜100を無変換で扱い、本体Volume Limitとは独立。
- ダイヤル回転量はticks×操作幅（1〜5）で一つの目標値へ集約し、最小送信間隔15msで送信。回転中は暫定表示し、HEOSイベントで確定。
- Volumeダイヤルは押下でミュート切替、タッチ表示はSDK標準レイアウト$B1。
- Bass/Trebleダイヤルは中央基準バー表示、押下で0 dBへリセット。Bass / Treble統合ダイヤルは押下で対象を切替し、見出しが操作中のトーン名に追従する。
- キーは背景透過・白線画アイコン。名称・現在値はStream Deckのタイトルに表示。状態連動表示（ミュート、再生状態、選択入力、ON/OFF、設定値等）。
- 状態連動キーはカスタムアイコンへ切替可能。固定アイコンのキーはmanifest標準またはユーザー設定アイコンを表示。
- Property Inspectorは必要項目のみ。アクション固有設定は変更時に自動保存、共通の接続設定は折りたたみ内で保存。
- 起動・導入・保存・再接続ではアンプを操作しない。既存UUIDと配置の互換性を維持。

## 検証状況

| 区分 | 内容 |
| --- | --- |
| 実機動作確認済み | M1検出・照合・接続、音量0〜100とミュートの操作、iPhone等の外部操作との同期（v0.2.1）、入力一覧と本体設定の読み取り、Stream Deck再起動後の設定保持 |
| 日常操作でユーザー確認 | Spotify Connectアクション（v0.3.6）、Digital Filter・Direct切替の書き込み（v0.3.6）、Spotify Connect再生中のHEOS Queue点灯（v0.3.5、v0.3.6で消灯に変更）、ダイヤル応答性（v0.3.2）、ダイヤルUI（v0.3.3）、キーアイコンの透過・状態連動表示（v0.3.4、配置したキーの範囲）、v0.3.5設定画面の初見確認 |
| 自動テスト・模擬試験のみ | 本体設定の書き込み（Bass Boost、Sound Mode、Volume Limit）、通信断・再接続時の操作破棄と非再送 |
| 未検証 | v0.3.5設定画面の継続的な使用感、長時間耐久 |

本体設定の書き込みは実機での動作を保証していません。

## 資料

- 導入・操作・既知の制約: [プラグインREADME](streamdeck/m1/README.md)
- 開発指示: [AGENTS.md](AGENTS.md)（Claude Codeは [CLAUDE.md](CLAUDE.md) から参照）
- 残作業・将来構想: [ロードマップ](docs/roadmap.md)
- 変更履歴: [CHANGELOG](CHANGELOG.md)
- 設計・調査（履歴を含む）: [アーキテクチャ](docs/architecture.md)、[HEOS API](docs/heos-api.md)、[イベント](docs/heos-events.md)、[状態管理](docs/state-management.md)、[音量モデル](docs/m1-volume-model.md)、[実機調査](docs/heos-assessment.md)、[方式比較](docs/implementation-options.md)、[HiFi Control評価](docs/hificontrol-assessment.md)、[MVP設計](docs/streamdeck-mvp.md)、[実機受入記録](docs/m1-acceptance.md)

## 構成

| パス | 責務 |
| --- | --- |
| `streamdeck/m1/` | プラグイン本体（ソース、manifest、設定画面、ビルド、テスト） |
| `src/` | 調査スクリプト用の共通通信・検出モジュール |
| `scripts/` | 調査・観測・一括検証の入口 |
| `tests/` | 実機に依存しない共通通信テスト |
| `docs/` | 設計、調査、ロードマップ |
| `config/` | 公開テンプレートとGit除外の実環境設定 |
| `logs/` | Git除外の生ログ・調査結果 |

## 検証コマンド

```powershell
# プラグイン（streamdeck/m1）: 型検査・ビルド・テスト・公式検証・パッケージ
npm test; npm run validate; npm run pack
# 共通通信テスト（ルート）
node --test tests/heos-events.test.cjs tests/heos-readonly.test.cjs
# 一括
.\scripts\Test-M1Plugin.ps1
```

すべてローカルの模擬サーバーで動き、アンプには接続しません。

## 調査・観測スクリプト

- `.\scripts\Test-HeosConnection.ps1`: SSDP検出とHEOS読み取り。VPNや複数NICでは `-LocalAddress`、候補が複数なら `-PlayerId` / `-ExpectedSerial` で絞り込む。結果は `logs/heos-assessment.local.json`（非公開）。
- `.\scripts\Watch-HeosEvents.ps1 -DurationSeconds 300`: イベント観測。`config/heos.example.json` を `config/heos.local.json` へコピーし `device.serial` を設定して使う。読み取り以外のコマンドは拒否する。

詳細は [実機調査](docs/heos-assessment.md)、[イベント](docs/heos-events.md)。

## Git運用

ソース・設計・テスト・テンプレートのみ管理します。実IP、MAC、シリアル、認証情報、個人情報、ローカル設定、生ログはコミットしません。Conventional Commits、force push禁止、Pushはユーザー承認後のみ。ソースはGitHubで公開していますが、ライセンスは未選定であり、第三者への利用・再配布は許諾していません。
