# Ray-Ban Display Marker Demo - Focus UI Build

## この版の変更点

- `デモ位置` ボタンを削除しました。現在地は実GPSのみを使います。
- `GPS/IMU許可` を上部、`3人称マップ / 1人称HUD` 切替を下部に分けて配置しました。
- UIフォーカスを3段階に分離しました。
  - 上: GPS/IMU許可ボタン
  - 中央: 中央枠エリア
  - 下: モード切替ボタン
- ボタンにフォーカスしている間は、`← / →` でマーカー選択や視点回転をしません。
- 中央枠エリアにフォーカスしている時だけ、`← / →` が有効になります。
- 1人称HUDの `← / →` 選択を、登録順ではなく画面上の左右位置順に変更しました。
- 3人称マップのRay-Ban向けチラつき対策は維持しています。

## 操作

- `↑ / ↓`: GPSボタン / 中央枠 / モード切替ボタンのフォーカス移動
- `Enter` / `Space`: 現在フォーカスしている対象を実行
- 中央枠 + 1人称: `← / →` で画面上の左右位置に基づいてマーカー選択
- 中央枠 + 3人称: `← / →` は使いません。顔の向きで矢印方向が変わります
- `Esc`: 詳細を閉じる

Band入力も次を想定しています。

- `up` / `down`: フォーカス移動
- `left` / `right`: 中央枠中のみ有効
- `select` / `pinch`: フォーカス中の対象を実行
- `back`: 詳細を閉じる

## Apps Script連携

`config.js` の `window.APPS_SCRIPT_WEBAPP_URL` にApps Script Web Appの `/exec` URLを入れてください。
空の場合は `markers.js` のローカルデータを使います。

```js
window.APPS_SCRIPT_WEBAPP_URL = "https://script.google.com/macros/s/xxxxxxxx/exec";
```

## 重要設定

```js
window.THIRD_PERSON_BASE_MAP = "leaflet_osm";
window.THIRD_PERSON_MAP_RADIUS_METERS = 300;
window.THIRD_PERSON_MAP_ZOOM = 17;
window.RAYBAN_RENDER_INTERVAL_MS = 180;
```

Ray-Ban上で3人称マーカーがまだ点滅する場合は、`RAYBAN_RENDER_INTERVAL_MS` を `240` または `300` に上げてください。


## 追加修正

- 中央フォーカス枠を一回り以上広げました。
- 選択中マーカーを大きく表示し、重なった場合も前面に出るようにしました。
- 3人称マップの左右回転入力を反転しました。
- 3人称マップ上部に、選択中マーカーのタイトルと距離を表示します。

3人称の回転方向を戻したい場合は `config.js` の以下を変更してください。

```js
window.THIRD_PERSON_ROTATION_INVERTED = false;
```


## 2026-06-17 3人称の回転方向と向き矢印修正

- 3人称マップの方位計算を1人称HUDと同じ向き補正に寄せました。
- `window.THIRD_PERSON_HEADING_INVERTED = true` を既定にしています。逆に感じる場合は `false` にしてください。
- 3人称の左右入力は `window.THIRD_PERSON_ROTATION_INVERTED = false` を既定にし、右入力で右回転、左入力で左回転になるようにしました。
- 現在向き表示はLeafletの線ではなく、現在地の上に大きな青い矢印として表示します。


## 2026-06-17 3人称マップの方向修正

- 3人称マップの左右入力による手動回転を削除しました。
- 3人称マップは北固定の上面地図として表示します。
- 現在向いている方向は、現在地上の大きな青い矢印で表示します。
- マーカーは地図座標に固定されるため、顔を右に向けてもマーカー/地図が逆方向へ流れません。
- 3人称での選択対象は、顔の向きに近いマーカーへ自動的に寄せます。


## 変更: デバッグ表示を非表示

この版では、Ray-Ban上のデバッグパネルを表示しないようにしています。GPS、IMU、OpenStreetMap、Apps Script連携などの内部処理はそのまま残しています。

必要になった場合は `style.css` 末尾の `#debugPanel` / `.debug-panel` の `display: none` 指定を外すと再表示できます。
