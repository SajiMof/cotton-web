# cotton-web

cottonの公開フォームです。裁定APIはミニPCで起動します。

## GitHub Pages

1. 公開用の `SajiMof/cotton-web` にこのフォルダーの内容を登録します。
2. リポジトリの **Settings → Pages** で **Deploy from a branch → main → /(root)** を選びます。
3. 既定の配信先は `https://sajimof.github.io/cotton-web/` です。ミニPCのcottonの `.env` には `WISDOM_PAGES_ORIGIN=https://sajimof.github.io` を設定します。

## 裁定APIに接続

`api-config.js` の空文字を、ミニPCの裁定APIに届くHTTPS URLに差し替えます。

```javascript
window.cottonApiUrl = "https://cotton-api.example.com/ask";
```

変更をpushしたら、公開フォームで試験用の状況を読み込み、「裁定を確認」を押します。URLが空の間も、フォームへの入力と質問文の作成は使えます。

## フォームを更新

隣の `cotton` リポジトリから生成します。既存の接続先を使う場合は `--api-url` を省略します。

```powershell
python wisdom_export_pages.py --faq data/faq.csv --cards data/cards.csv --output ..\cotton-web
```
