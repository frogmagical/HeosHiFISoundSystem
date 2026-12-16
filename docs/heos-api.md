# HEOS API調査

確認日: 2026-12-16。

一次資料: [Denon公式 HEOS CLI仕様書](https://assets.denon.com/documentmaster/us/heos_cli_protocolspecification-version.pdf)。入力ソース記述の比較に [メーカー公式配信 v1.16](https://www.definitivetechnology.com/on/demandware.static/-/Library-Sites-definitive_northamerica_shared/default/dwddd37399/downloads/heos_cli_protocolspecification-version-116.pdf)も参照。これらはM1専用の機能保証表ではない。

## 実行済みの読み取り

以下は `heos://` を先頭に付けて送信。`PLAYER_ID` は毎回 `get_players` の実測pidに置換する。値は公開しない。

| コマンド | 仕様 | M1実測 |
| --- | --- | --- |
| `player/get_players` | §4.2.1 | success、1プレーヤー |
| `player/get_player_info?pid=PLAYER_ID` | §4.2.2 | success、識別情報取得 |
| `player/get_volume?pid=PLAYER_ID` | §4.2.6 | success、level取得 |
| `player/get_mute?pid=PLAYER_ID` | §4.2.10 | success、state取得 |
| `player/get_play_state?pid=PLAYER_ID` | §4.2.3 | success、state取得 |
| `player/get_now_playing_media?pid=PLAYER_ID` | §4.2.5 | success、楽曲メタデータ取得 |
| `browse/get_music_sources` | §4.4.1 | success、ソース一覧取得 |

## 将来の操作候補と監視（アンプ操作は未実行）

| 機能 | HEOS候補 | 留意点 |
| --- | --- | --- |
| 音量設定/増減 | `player/set_volume` / `volume_up` / `volume_down` | 0〜100の値域・変化幅を検査。MVPはset_volumeを使用し、本体上限によるクライアント側制限はしない |
| ミュート | `player/set_mute` / `toggle_mute` | 再送で反転しない設計 |
| 再生/一時停止 | `player/set_play_state` | ソース依存 |
| 次/前 | `player/play_next` / `play_previous` | ソースや曲種で可否が異なる |
| 入力取得 | now-playingのsid/mid + `browse/browse` による外部入力列挙 | `get_music_sources` は物理入力一覧ではない。Phase 3で選択入力の光/アナログ/TV識別子を実測。全入力列挙は未実施 |
| 入力切替 | `browse/play_input` | 入力名を実機の読み取りで確定してから実装 |
| 状態通知 | `system/register_for_change_events?enable=on` | Phase 3でon/off成功と外部操作の通知を実測 |
| 接続維持 | `system/heart_beat` | Phase 3で通知と並行した応答を実測。省電力への影響は未検証 |
| 電源/スタンバイ | 参照CLIに汎用電源コマンドを確認できず | rebootを電源OFFとして扱わない |

## 通信と実装境界

公式仕様はSSDPのST `urn:schemas-denon-com:device:ACT-Denon:1` とTCP 1255を定義する。現在の実装はCRLF終端コマンドと改行区切りJSONを扱い、UTF-8分割受信をStreamReaderで復元する。コマンドは厳密な読み取り許可リストに限定し、直列送信する。イベント等の別コマンド応答を読み飛ばし、完了応答と `result` を記録する。

接続・応答は既定4秒で期限切れにする。破損JSON、EOF、タイムアウト時にはセッションを閉じ、後続処理を止める。HEOSのfail応答は保存し、残りの読み取りも実施して調査全体を失敗扱いにする。自動再試行は現在未実装。大量の改行なしデータに対する厳密な受信バッファ制限は今後の常駐実装で追加する（現在の長さ検査は行受信後）。

Phase 3の別モジュールでは受信ループで応答とイベントを分配する。`player_volume_changed` は音量とミュートを含む。再生・メディア変更イベントをキャッシュへ反映し、不足フィールドは読み取りで補完する。外部操作通知の実測と入力遷移中のunknownは [イベント検証](heos-events.md)に記録した。初期PowerShell接続テストは引き続き単発の読み取り専用として残す。

## 電源・他インターフェース

2026-12-16追加調査（読み取りのみ）: HEOS CLIとUPnP（ACT、ZoneControl、GroupControl、RenderingControl等の全アクション名）に電源/スタンバイ操作はない。M1はTCP 23を開いており、Denon/Marantz AVRの制御プロトコルで問い合わせ `PW?<CR>` に `PWON<CR>` を返した（`ZM?` は無応答）。承認後の実機試験で `PWSTANDBY<CR>` を送ると `PWSTANDBY` を返してスタンバイへ移行し、10秒後・30秒後の `PW?` も `PWSTANDBY` を返した（1回目の試験は直後の音量ダイヤル操作で復帰したため無効）。スタンバイ中の音量操作で復帰し得る。`PWON` による復帰は未試験。AVRでは同時接続が1本に制限されるため、使う場合はコマンドごとに接続・切断する想定。ポート80は自己署名HTTPSへ転送、8080は無応答。

[M1公式の電源管理説明](https://manuals.marantz.com/ModelM1/ALL/EN/PCIRSYoxzxztxf.php)にはNetwork Standby、自動復帰、Deep Standbyが記載される。読み取りポーリングが省電力に与える影響を後で測る。

[HiFi ControlのHEOS説明](https://hificontrol.com/kb/device-plugins/heos)のTCP 23電源操作はAVレシーバー向けであり、M1対応の根拠にはしない。[M1製品ページ](https://www.marantz.com/en/product/amplifiers/model-m1/MODELM1.html)には外部制御システム対応の記載があるが、今回M1固有の公開IP電源コマンドは確定できていない。次段階で公式のカスタムインテグレーション資料・機器の公開UPnPサービス記述を確認する。未確認のAVRコマンドを試送信しない。

本体ACTサービスのGetVolumeLimit / SetVolumeLimitの発見は [音量モデル](m1-volume-model.md)へ記録した。読み取り成功と設定対応は区別する。UPnP最大音量・EQ等は将来調査であり、MVPの依存・操作条件にしない。

## v0.3.0で追加した実装と読み取り調査

2026-12-16、HEOS公式CLI仕様と実機のサービス記述を確認した。browse/browseのAUX仮想ソース1027から当該機器のサブソースを辿ると、inputs/tv、inputs/optical_in_1、inputs/line_in_1が得られた。これらをbrowse/play_inputで選択する実装を追加した。Bluetoothは列挙されず、推測したIDは送らない。player/set_play_state、play_next、play_previous、get_queue/play_queueを追加し、HEOSは既存キューの再開として扱う。入力・再生の書込は模擬試験のみで、ソースごとの実機動作は未確認。

楽曲情報はget_now_playing_mediaのsong/artist/album/image_urlを表示する。アートURLの取得は音源が指定した配信先へ行う。曲情報と再生状態は既存のイベント/補助読取を継承する。

| 本体API | 実機読み取り | 実装 | 留意点 |
| --- | --- | --- | --- |
| ACT GetVolumeLimit / SetVolumeLimit | Get成功 | 取得/表示のみ | ui1、範囲/意味が未確定。Set未実行 |
| RenderingControl X_GetBass / X_SetBass | Get成功 | -5〜+5 dBとAPI値0〜10の対応 | SCPDの範囲0〜10、既定5。Setは模擬のみ |
| RenderingControl X_GetTreble / X_SetTreble | Get成功 | 同上 | 同上 |
| ACT GetAudioConfig / SetAudioConfig | Get成功 | sourceDirect、bassBoost、soundMode、digitalFilterの更新 | 変更前に全体取得して他項目を保持。Setは模擬のみ |
| RenderingControl ListPresets / X_GetPreset | 一覧成功、現在プリセットは空 | プリセット切替は未対応 | 名前だけでM1での効果を断定しない |

実機のAudioConfigはavailableSoundModes=STEREO、availableDigitalFilter=FILTER_1,FILTER_2を返した。選択肢は機器が列挙した値だけを使う。ampPowerというフィールドはあるが、Network/Deep Standbyとの対応が分からず電源コマンドにしない。TvConfigにDialogue/Nightの情報はあるが、設定の意味・値域は未確認で変更しない。

公式製品情報はBass/Treble、Direct等の存在を示すが、SOAPフィールドの詳細保証ではない。[MODEL M1製品情報](https://www.marantz.com/en-eu/product/amplifiers/model-m1/MODELM1.html)、[電源管理](https://manuals.marantz.com/ModelM1/ALL/EN/PCIRSYoxzxztxf.php)を参照。記述・応答の生データはGit除外のlogs/へ保存し、実機の設定変更は行っていない。
