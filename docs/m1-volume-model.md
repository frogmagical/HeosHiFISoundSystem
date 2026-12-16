# M1本体の音量上限と通常音量

v0.3.0更新: 通常音量と本体設定の独立を維持し、本体設定用の任意UPnPクライアントを追加した。Volume Limitは取得/表示のみ。以下のv0.2系の制限・受入手順は履歴であり、現在の実装範囲は [プラグインREADME](../streamdeck/m1/README.md)を参照。


2026-12-16、ユーザー訂正に基づく設計変更。v0.1.1.0の `maximumVolume` はHEOS levelのソフトウェア上限であり、M1本体の最大音量設定ではなかった。この項目を本体側の上限として案内したのは誤り。

## 要求するモデル

- 本体のVolumeLimit: M1に保存する、出力上限に関わる設定。
- 通常音量: HEOSのget_volume/set_volumeで扱うlevel 0〜100。ダイヤルで実測値から相対的に増減する。
- 本体上限を20としても通常音量を0〜20へ制限せず、0〜100を使う。表示の単純な百分率換算も行わない。
- 音量の変化幅、連続操作の送信間隔、対象ID照合、再接続時の保留破棄は別の安全条件として維持する。

上限値から実音圧やdBへの換算式は今回確定していない。相対操作の100を実機level20へソフトウェア変換する方式は、ユーザーの指定する方式ではない。

## 読み取り専用の実機調査

SSDPで再検出し、HEOSのモデル/シリアルを照合したM1からUPnP記述を取得した。ルートdeviceのmodelNameとserialNumberも照合一致。機器が公開するサービス記述に以下を確認した。

| 項目 | 実測した定義 |
| --- | --- |
| サービス | `urn:schemas-denon-com:service:ACT:1` |
| SCPD | `/ACT/SCPD.xml` |
| Control | `/ACT/control` |
| 読み取り | `GetVolumeLimit`、入力引数なし、出力VolumeLimit |
| 設定 | `SetVolumeLimit`、入力引数VolumeLimit |
| 状態変数 | VolumeLimit、ui1、既定値100、sendEvents=no |

`GetVolumeLimit` をSOAPで実行し、正常な数値応答を取得した。実値はGit除外の `logs/m1-get-volume-limit.local.xml` に保存した。`SetVolumeLimit` は実行していない。20の設定可否、設定前後の通常音量・出音の変化、永続化の実測は未実施。

[HEOS CLI公式仕様](https://assets.denon.com/documentmaster/us/heos_cli_protocolspecification-version.pdf)の通常音量APIと、今回の本体ACTサービスを区別する。[M1公式製品情報](https://www.marantz.com/on/demandware.static/-/Library-Sites-marantz_europe_shared/default/dw62dcfb9d/archive-downloads/MODEL_M1_Infosheet.pdf)にはVolume Limitが80〜100%と記載されるが、取得したSCPDにはallowedValueRangeがない。カタログの記載から20の設定成功を保証したり、未検証の値を試送信したりしない。

## MVPの責務と移行

v0.2.0.0は通常音量0〜100とミュートだけを操作する。本体Volume Limitは当面ユーザーがiPhoneのHEOSアプリで設定する。プラグインには上限欄を設けず、UPnP通信、XML解析、本体上限の取得・一致確認をMVPに含めない。上限値による通常音量の制限や、ミュート解除の拒否も行わない。

設定schemaVersion=2へ移行する。旧版のmaximumVolumeが存在する設定、または旧スキーマは、対象シリアルとLAN設定だけを引き継ぎ、操作無効として保存する。上限値は破棄し、本体へ送信しない。ユーザーが新しい設定画面で明示的に操作を有効化した後、通常音量0〜100を使える。移行・起動・再接続による暗黙の音量変更は行わない。

実機試験前に、ユーザーがHEOSアプリで本体上限を安全な値に設定したことを確認する。これは試験手順であり、上限取得APIや追加の確認フラグを通常操作の実行条件にしない。

## 将来調査

GetVolumeLimitの取得・表示、SetVolumeLimitによる設定、EQ等の本体設定は将来拡張とする。APIの値域、単位と意味、通常音量や出音への影響、保存・復旧動作、ファームウェア差を確定するまでは設定変更機能を実装しない。sendEvents=noのため音量イベントだけから本体上限の変化を推測しない。今回の発見はサービスの存在と読み取り成功に限り、20の有効性を保証しない。
