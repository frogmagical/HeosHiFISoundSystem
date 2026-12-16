# MODEL M1 Stream Deckプラグイン

v0.3.1.0。個人利用の機能実装を優先する。既存音量機能を維持し、入力・再生・楽曲情報・利用可能な本体設定を追加した。HEOS TCPと任意利用のUPnPはSDKのNodeプロセス内で動く。追加の常駐アプリは不要。

## アクション

| 用途 | 公開アクション | 対応 |
| --- | --- | --- |
| 音量 | Volume | ダイヤル回転で増減（ticks×操作幅、集約送信）、押下でミュート |
| 音量 | Mute / Volume Up / Volume Down | キー |
| 入力 | Optical / HDMI / Analog / HEOS Queue | キー。HEOS Queueは既存キュー再開 |
| 入力 | Input Selector | ダイヤル回転で入力順送り/逆送り |
| 再生 | Play / Pause / Play-Pause / Previous Track / Next Track | キー。アクション一覧では切替は「Play / Pause」 |
| 表示 | Now Playing / Current Input / Volume Limit | キー・ダイヤル。表示専用、回転/押下/タッチの制御なし |
| 本体設定 | Bass / Treble / Sound Mode / Digital Filter | キー・ダイヤル。Bass/Trebleダイヤルは押下で0 dB |
| 本体設定 | Direct / Bass Boost | キー |

アクション一覧から用途別に直接配置する。各機能に簡易文字アイコンがあり、操作種別を選ぶ必要はない。接続先と操作有効は共有する。Property Inspectorは該当機能の設定だけを表示し、キーのBass/Trebleは指定値、ダイヤルは増減幅、キーのモード操作は選択値を設定する。アクション固有設定は変更時に自動保存し、共通の接続設定は「接続設定」を開いて保存する。保存ではアンプへ変更を送らない。

旧volume/control/nowplayingのUUIDは維持。旧M1 Volume / Muteと汎用M1 Controlは一覧から隠して配置済みの操作を維持する。旧Volumeはキーにも置けたため、新規ダイヤル専用Volumeには別UUIDを使用する。Now Playingは既存UUIDのまま表示専用へ変更し、従来の再生/曲送り操作は個別の再生アクションへ配置する。既存配置の移動やプロファイルの書換えはしない。

キーのアイコンは透過背景の線画で文字を含まず、名称・現在値はStream Deckのタイトルで表示する。状態連動キー（ミュート、再生/一時停止、入力、設定値等）は実機状態で描き替え、それ以外はmanifestかStream Deckで設定したアイコンを表示する。状態連動キーでも、PIの「カスタムアイコンを使う」をオンにすると動的表示を止めてユーザー設定のアイコンとタイトルを使う。

表示する本体設定は配置時/接続後に読み取る。外部変更を再取得したい場合はPIの更新ボタン（接続設定内の「本体状態を読む」）を使う。Volume Limitは読み取りだけで、通常音量0〜100とは独立。EQ等の書込は引き続き実機未検証。Input SelectorやSound Mode/Digital Filterダイヤルの押下には操作を割り当てない。

Volumeダイヤルは回転中の目標音量を暫定表示し、set_volume後のHEOSイベントで確定する（前後のget_volumeは行わない）。通知が1.5秒届かない場合・外部操作・切断時は暫定値を破棄して機器状態を表示する。

## 対応範囲・既知の問題

- 光デジタル、HDMI（inputs/tv）、アナログを実機が列挙。Bluetoothは列挙されず、切替未対応。
- HEOSは独立した物理入力ではない。「HEOSキュー再開」はキュー内の現在曲、なければ先頭曲を再生する。空のキューではHEOSアプリから曲を選ぶ。任意の直前サービスへ戻る機能ではない。
- 再生/一時停止、次/前はソース依存。物理入力や一部ストリーミングでは対応しない場合がある。
- 本体設定はBass/Treble（-5〜+5 dB）、Direct、Bass Boost、列挙済みサウンドモード/フィルターを実装。読み取りは実機成功、変更はモックのみ。現在の機器が列挙したサウンドモードはSTEREOのみ。Virtual等を推測して送らない。
- Volume Limitは読取/表示のみ。SCPDはui1だが許容範囲・実際の意味が確定せず、設定変更は未対応。通常音量操作の前提にしない。
- 電源/スタンバイはM1固有の確実なコマンドを確認できず未対応。ampPowerやrebootをスタンバイの代用にしない。EQプリセット、Dialog/Night Modeも変更方法の検証が不足しているため未対応。
- EQ等の外部変更は「入力・本体状態を読む」または本体設定操作後に再取得する。音量/ミュート/再生/曲情報はHEOSイベントと既存の補助読取で同期する。
- 外部操作との競合や切断中の操作は破棄する。入力切替中は一時的に確認中表示になる。高速回転は全tickを実行せずまとめる。
- アートがない/取得失敗の場合は標準画像。機器が返す画像URLを取得するため、音源によってインターネット接続が必要。通信を音量機能の前提にしない。
- 小さいボタンの曲情報は文字数を制限する。完全なUI調整・長時間耐久・詳細な通信断試験は今回の対象外。

## ビルド・導入

承認済みのプロジェクト内依存を使用する。UPnP XML解析にsaxes 6.0.0とxmlcharsを追加。グローバル導入は不要。

このディレクトリで npm ci（依存未導入時）、npm test、npm run validate、npm run pack を実行する。npm testは型検査・設定画面JS構文検査・ビルドを含む。テストはローカルの模擬HEOS/SOAP/Stream Deckで動く。共通HEOS試験はルートで node --test tests/heos-events.test.cjs tests/heos-readonly.test.cjs。全体をまとめる場合は scripts/Test-M1Plugin.ps1 を使用する。

生成物は dist/com.frogmagical.heosm1.streamDeckPlugin。標準関連付けで開き、Stream Deckの更新ダイアログが表示されれば「はい」を選ぶ。通常ボタン/ダイヤルへ上記アクションを配置する。起動・更新・保存・再接続ではアンプを操作しない。実機の永続設定変更や再生を伴う一括確認は承認範囲内で行う。

## 障害ログ

公式SDKのローカルログを使用する。最新は %APPDATA%/Elgato/StreamDeck/Plugins/com.frogmagical.heosm1.sdPlugin/logs/com.frogmagical.heosm1.0.log。SDKが自動ローテーションする。

日時、発生箇所、エラー内容、関連コマンド、可能ならスタックを記録する。HEOSの対象ID/アドレスは可能な範囲で伏せるが、スタックや画像URL等にローカル情報が含まれ得るためログは公開しない。障害があれば発生時刻と操作内容を添えて調査する。独自の監視基盤は設けない。

ソースと設定テンプレートだけをGit管理し、dist、node_modules、実機情報、設定、生ログを除外する。第三者ライセンスはパッケージのTHIRD_PARTY_NOTICES.txtへ含める。
