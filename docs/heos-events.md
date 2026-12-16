# HEOSイベント実機検証

実施日: 2026-12-16（JST）。対象: Marantz MODEL M1、HEOS応答のファームウェア `3.139.175`。機器ID・生ログはGit除外。アンプの状態変更はユーザーがiPhoneから実施し、Codexからは読み取り・購読登録/解除・heartbeatのみ送信した。

## 根拠と実測範囲

一次資料は [Denon公式HEOS CLI仕様書](https://assets.denon.com/documentmaster/us/heos_cli_protocolspecification-version.pdf)の§4.1.1（購読）、§4.1.5（heartbeat）、§5（イベント）。仕様で定義されていることと、今回のM1で観測したことを分ける。

| 検証 | 実機結果 |
| --- | --- |
| `system/register_for_change_events?enable=on` | success、enable=onを確認 |
| `enable=off` | 正常終了時にsuccess、enable=offを確認 |
| TCP維持 | 同一接続で通知を受信しながらheartbeatとget応答を受信 |
| 非同期受信 | 要求を出していない時間にも通知を受信 |
| 応答とイベントの識別 | commandの `event/` 接頭辞で分離。通知にresultがなくても解析可能 |
| 再接続・再購読 | クライアントソケットのみ意図的に閉じ、SSDP再検出→ID照合→再購読→全読取の復旧を確認 |
| 重複 | 音量/ミュートの同じ内容が近接して複数届く例を観測 |
| 欠落 | 実LANで意図的な通知欠落は発生させていない。模擬試験では通知なしの値変更を補助取得で修復 |

切断試験は機器の電源やPCネットワーク設定を変更していない。実Wi-Fi障害・DHCP更新の耐久試験と同等ではない。購読解除の成功応答を確認したが、解除後に長時間操作して通知抑止を測る試験は行っていない。

修正後の18秒スモーク試験（クライアント切断を9秒時点に指定）では、接続/同期成功2回、heartbeat成功3回、正常終了時の購読解除1回を記録し、session_errorは0件だった。観測プロセスは終了済みで、自動起動や常駐登録は追加していない。

## 状態変化と観測イベント

| ユーザー操作 | 実測イベント | フィールド・処理 |
| --- | --- | --- |
| 音量変更 | `event/player_volume_changed` | pid、level、mute。値を代入 |
| ミュートON/OFF | 同じ `player_volume_changed` | mute=on/offを含む。別のmute専用通知を前提にしない |
| 一時停止/再生 | `event/player_state_changed` | pid、state=pause/play |
| 楽曲変更 | `event/player_now_playing_changed` | pidのみ。曲情報は再取得し、更新を確認 |
| 入力変更 | `event/player_now_playing_changed`、周辺でstate/queue通知も観測 | get_now_playing_mediaのsid/midで識別 |
| 電源/スタンバイ | 操作未実施、未検証 | ユーザーのアプリに該当ボタンが見つからず。通知が存在しないとは断定しない |
| EQ調整（追加操作） | 専用通知は独立同定できず | 他操作の間に行ったという申告あり。今回のログだけではEQとの因果を分離できない |

追加で `event/player_now_playing_progress`（pid、cur_pos、duration）、`event/player_queue_changed`（pid）を受信した。進捗は曲の切り替えや音量の確定情報として使わない。

物理入力の再取得結果はsid=1027で、midに `inputs/optical_in_1`、`inputs/line_in_1`、`inputs/tv` が現れた。元の音楽サービスへ戻ったことも取得結果で確認した。これは選択入力の識別であり、信号の有無・音声出力成功の証明ではない。M1の全入力一覧を網羅した調査でもない。

## 入力遷移中のunknownへの対応

初版モニターでは入力操作中の `get_play_state` がsuccessとともに `state=unknown` を返した。初版の3値検査がこれをエラーとして4回再接続した。これは機器の通信断と区別すべきクライアント側の検証不備だった。

修正後は機器の返した文字列をplayStateRawへ保持し、既知のplay/pause/stop以外はplayState=nullとして扱う。unknownをstop・pause・電源OFFへ推測変換しない。未知値を受け取っても他の観測を続け、後のイベントまたは定期取得で回復する。実測に基づく模擬回帰試験を追加した。入力切り替え中unknownの修正後再実機試験は未実施であり、修正後の接続維持・再接続スモーク試験と区別する。

## 再実行方法

既存のWindows PowerShell 5.1とNode.jsを使用し、追加パッケージをインストールしない。PowerShellはNICを列挙し、Node標準機能が非同期受信と状態ストアを単一イベントループで管理する。設定はGit除外の `config/heos.local.json` を読み、device.serialが必須。安全設定がどう設定されていてもアンプ操作コマンドは許可しない。

```powershell
# 5分間観測。通常は30秒heartbeat、60秒補助取得。
.\scripts\Watch-HeosEvents.ps1 -DurationSeconds 300

# クライアントTCPだけを閉じる復旧試験。
.\scripts\Watch-HeosEvents.ps1 -DurationSeconds 90 -RecycleAfterSeconds 30
```

ready表示後、iPhoneで操作を1つずつ行い、5〜10秒以上間隔を空ける。入力は10秒以上保持する。コンソールに操作ラベルを入力するとuser_markerを残せる。`stop` を入力すると購読解除して終了する。Ctrl+Cも終了ハンドラーが実行できる場合は解除を試すが、ホストの強制終了では保証しない。

生ログのデフォルトは `logs/heos-events.local.jsonl`。時刻、送信、応答、イベント、スナップショット、接続世代を含む。今回の個別ログは `logs/phase3-interactive.local.jsonl`、`logs/phase3-smoke.local.jsonl`、`logs/phase3-final-smoke.local.jsonl`。初期のインタラクティブログは修正前の挙動を含むため、ファイル名だけで最終版の結果とみなさない。

既存ファイルへ追記するため、observation_start/endで実行を区切る。1回の記録が50MiBに達すると強制停止する。ログは外部共有しない。JSONL全文をGit管理下へコピーしない。

## 自動検証

`node --test tests/heos-events.test.cjs tests/heos-readonly.test.cjs` で、応答/イベント混在、UTF-8分割、要求直列化、破損/巨大フレーム、EOF、期限、HEOS fail（pid省略の汎用エラーも含む）、ID不一致、重複、他pid、欠落後の収束、世代更新、再購読、初期取得競合、unknownと入力識別を検証する。既存読み取り試験も含め21件成功。

設計は [state-management.md](state-management.md)、方式選定は [implementation-options.md](implementation-options.md)を参照。
