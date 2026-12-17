# MODEL M1 Stream Deckプラグイン

v0.3.7.0。Marantz MODEL M1専用。HEOS CLI（TCP 1255）、SSDP、UPnP/SOAPをSDKのNodeプロセス内で処理し、追加の常駐アプリは不要。

## アクション（24種類）

| 用途 | アクション | キー | ダイヤル |
| --- | --- | --- | --- |
| 音量 | Volume | – | 回転で増減（ticks×操作幅）、押下でミュート切替 |
| 音量 | Mute | ミュート切替 | – |
| 音量 | Volume Up / Volume Down | 操作幅分の増減 | – |
| 入力 | Optical / HDMI / Analog | 入力切替 | – |
| 入力 | HEOS Queue | キュー内の現在曲、なければ先頭曲を再生（空なら実行しない） | – |
| 入力 | Spotify Connect | Spotifyの再生先を選択済みデバイス（M1）へ切り替えて再生（Spotify Web API） | – |
| 入力 | Input Selector | – | 回転で入力を順送り/逆送り |
| 再生 | Play、Pause、Play / Pause、Previous Track、Next Track | 再生操作 | – |
| 表示 | Now Playing / Current Input | 表示専用 | 表示専用 |
| 本体設定 | Volume Limit | 現在値表示（押して再取得） | 回転で20〜95%を増減、押下でON/OFF |
| 本体設定 | Bass / Treble | 指定値（-5〜+5 dB）を設定 | 回転で増減、押下で0 dB |
| 本体設定 | Bass / Treble（統合） | — | 回転で選択中のトーンを増減、押下でBass/Treble切替（見出しが追従） |
| 本体設定 | Direct / Bass Boost | ON/OFF切替 | – |
| 本体設定 | Sound Mode | 選択値を設定（未選択なら順送り） | 回転で順送り |
| 本体設定 | Digital Filter | 選択値を設定（未選択なら順送り） | 右で順送り・左で逆送り（端で折り返し）、押下でDirect ON/OFF。タッチ表示は見出し「Sound Filter」、適用中フィルター（Direct時はDIRECT）を中央に表示 |

旧volume/control/nowplayingのUUIDは維持。旧M1 Volume / M1 Controlは一覧から隠し、配置済みの操作を維持する。新規ダイヤル専用Volumeは別UUID。既存配置の移動やプロファイルの書換えはしない。

## 操作と表示

- 通常音量はHEOS値0〜100を無変換で扱い、本体Volume Limitとは独立。
- ダイヤル回転はticks×操作幅（1〜5）で一つの目標値へ集約し、最初の送信は即時、以降は最小15ms間隔で送る。1回の書き込みの上昇は最大+10で、残りは次回へ持ち越す。
- 回転中は目標値を暫定表示し、set_volume後のHEOSイベントで確定する（前後のget_volumeは行わない）。通知が1.5秒届かない場合、外部操作、切断時は暫定値を破棄して機器状態を表示する。切断中の操作は破棄し、再送しない。
- Volumeのタッチ表示はSDK標準レイアウト$B1。Bass/Trebleは同じ配置の独自レイアウトで、中央基準バーを表示する。未接続・操作無効はタイトルを赤で表示。
- Bass/Treble/Volume Limitダイヤルの書き込み間隔はVolumeと同じ（前回送信から15ms経過で即送信、送信中の回転は集約）。
- ダイヤルのタッチ表示の見出しはSDKのtitle欄。Stream Deckで「タイトルを表示」をオフにしたダイヤルでは見出しが隠れる。

## アイコン

- キーは背景透過・白線画のSVG。アイコンは文字を含まず、名称・現在値はStream Deckのタイトル（下揃え）で表示する。
- 状態連動キー: Mute（ミュート時は赤×）、Play / Pause（次の操作を表示）、入力（選択中は白、他はグレー）、HEOS Queue（キュー項目の再生中だけ白）、Direct / Bass Boost（ON白 / OFFグレー）、Bass / Treble / Sound Mode / Digital Filter / Volume Limit / Current Input（現在値をタイトルに表示）、Now Playing（アート優先、なければ曲名）。
- Now Playingは光デジタル入力中、このPCのWindows再生中メディア情報（SMTC）を表示する（HEOSは光デジタルの曲情報を持たないため）。非表示のPowerShell子プロセスで1秒ごとに取得し、条件外では停止する。
- 固定アイコンのキー（音量±、再生、一時停止、曲送り）は描画せず、manifest標準またはユーザー設定のアイコン・タイトルを表示する。
- 状態連動キーで「カスタムアイコン」をオンにすると、動的表示を止めてユーザー設定のアイコンとタイトルを使う。表示中はプラグインの描画がユーザー設定より優先されるため、どちらかを選ぶ方式。

## 設定画面（Property Inspector）

- アクションごとに必要な項目だけを表示する: 操作幅スライダー（Volume、Volume Up/Down、Bass/Trebleダイヤル）、設定値スライダー（Bass/Trebleキー）、モード選択（Sound Mode/Digital Filterキー）、カスタムアイコン（状態連動キー）。項目のないアクションは接続設定だけを表示する。
- アクション固有設定は変更時に自動保存する。この保存は設定の書込みだけで、再接続やアンプへのコマンド送信はしない。
- 共通の接続設定（PCのLAN IPv4、M1の検出と選択、シリアル番号、操作の有効化）は折りたたみの「接続設定」に集約し、全アクションで共有する。「保存」ボタンで保存する。未設定時は自動で開き、見出しに未設定・未接続・操作無効を表示する。
- 本体設定は配置時・接続後に読み取る。外部変更を再取得するときは、モード/入力選択行の「更新」または接続設定内の「本体状態を読む」を使う。

## Spotify Connect

HEOS CLIではSpotify Connectを開始・再開できない（Spotify ConnectはHEOSキュー・履歴を残さず、音楽ソース一覧にもSpotifyが出ない）。そのためSpotify Web APIのTransfer Playbackで、再生先をM1へ移して再生する。

1. Spotify for Developers（developer.spotify.com）でアプリを作成し、Redirect URIに `http://127.0.0.1:47863/callback`、APIに「Web API」を指定する。
2. Spotify ConnectキーのPIへClient IDを入力し「ログイン」。ブラウザで許可すると完了する（PKCE、Client Secret不要）。
3. 「再生先」の一覧からM1のSpotify上の名前を選ぶ（変更時に自動保存）。一覧はSpotifyが認識しているデバイスのみ。

- キーはSpotify Connect再生中（HEOS sid=4）に白、それ以外はグレー。
- Client IDとリフレッシュトークンはStream Deckのグローバル設定にのみ保存し、PI・ログ・Gitへ出さない。「操作を有効化」がオフなら実行しない。
- 失敗時（未ログイン、再生先がSpotifyの一覧にない等）はキーに警告を出し、ログへ `HEOS spotify` として記録する。他入力へ切り替えた後もSpotify側の一覧にM1が残るかは未検証。

## 対応範囲・既知の制約

- 光デジタル、HDMI（inputs/tv）、アナログを実機が列挙。Bluetoothは列挙されず切替未対応。
- HEOSは独立した物理入力ではない。HEOS Queueは既存HEOSキューの再開専用で、Spotify Connectへは戻らない（Spotify Connectアクションを使う）。
- 再生/一時停止、次/前はソース依存。物理入力や一部ストリーミングでは効かない場合がある。
- 本体設定の読み取りは実機で成功。書き込みはDigital Filter切替とDirect切替をユーザーが実機確認（v0.3.6）、Bass/Treble（統合ダイヤル経由）とVolume Limitはユーザーがv0.3.7〜0.3.8で実機確認、Bass Boost・Sound Modeはモックのみ。現在の機器が列挙するサウンドモードはSTEREOのみ、フィルターはFILTER_1/FILTER_2。推測した値は送らない。
- Volume LimitはHEOSアプリと同じくON=20〜95%、OFF=100（実機読取で確認）。通常音量0〜100とは独立で、通常音量を制限・換算しない。
- 電源/スタンバイ、EQプリセット、Dialog Enhancer/Night Modeは制御方法が未確認のため未対応。
- EQ等の外部変更は自動同期せず、上記の更新操作か本体設定操作後に再取得する。音量/ミュート/再生/曲情報はHEOSイベントで同期する。
- アートは機器が返すURLから取得するため、音源によってはインターネット接続が必要。

## ビルド・パッケージ

このディレクトリで実行する。依存はプロジェクト内のみ（グローバル導入不要）。

```powershell
npm ci            # 依存未導入時
npm test          # 型検査・設定画面JS構文検査・ビルド・テスト（模擬HEOS/SOAP/Stream Deck）
npm run validate  # 公式CLIでの検証
npm run pack      # dist/com.frogmagical.heosm1.streamDeckPlugin を生成
```

ビルド結果は `dist/com.frogmagical.heosm1.sdPlugin/`。アイコンSVGは `src/icons.ts` からビルド時に生成する。

新しいアイコン・レイアウト等のファイルを追加したときは `plugin/.sdignore` のホワイトリスト（`!` 行）へ追加する。漏れるとフォルダコピーでは動いてもパッケージから欠落する（v0.3.2で `layouts/level.json` が欠落した）。validateが失敗しないことと、`.streamDeckPlugin`（zip）の中身を確認する。

## 導入・更新

初回導入は `dist/com.frogmagical.heosm1.streamDeckPlugin` を開き、Stream Deckのダイアログで導入する。

開発中の更新は、ダイアログを避けて次の手順で行っている（PowerShell、`streamdeck/m1` で実行）。

```powershell
Get-Process StreamDeck -ErrorAction SilentlyContinue | Stop-Process -Force
$dst = "$env:APPDATA\Elgato\StreamDeck\Plugins\com.frogmagical.heosm1.sdPlugin"
Copy-Item -Path "dist\com.frogmagical.heosm1.sdPlugin\*" -Destination $dst -Recurse -Force
Start-Process "C:\Program Files\Elgato\StreamDeck\StreamDeck.exe"
```

コピーは古いファイルを削除しない。ファイルの改名・削除（旧PNGアイコン、廃止レイアウト等）があった場合は、インストール先から該当ファイルを手動で削除する。フォルダコピーは `.sdignore` を通らないため、パッケージの検証は別途 `npm run validate` / `npm run pack` で行う。

起動・導入・保存・再接続ではアンプを操作しない。

## ログ

公式SDKのローカルログを使う: `%APPDATA%\Elgato\StreamDeck\Plugins\com.frogmagical.heosm1.sdPlugin\logs\com.frogmagical.heosm1.0.log`（SDKが自動ローテーション）。接続成功時は `"connection":"ready"` が記録される。WARN/ERRORを確認し、発生時刻と操作内容を添えて調査する。

ログには日時、発生箇所、エラー内容、関連コマンド、可能ならスタックを記録する。ローカル情報が含まれ得るためログは公開・コミットしない。

第三者ライセンスはパッケージの THIRD_PARTY_NOTICES.txt に含める。
