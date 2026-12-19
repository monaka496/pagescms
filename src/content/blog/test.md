---
title: テスト記事
slug: test
pubDate: 2026-12-19
updatedDate: 2026-12-19
category: サバイバル
tags:
  - テスト
description: てすと2
draft: false
image: /images/uploads/Minecraft 2022_08_21 7_00_03.png
---
てすと

# 見出し1

## 見出し2

### 見出し3

- 箇条書き
- 箇条書き

1. 番号付きリスト
2. 番号付きリスト

![](/images/uploads/Minecraft%202022_08_21%207_00_03.png)

| テーブル | テーブル | テーブル |
| ---- | ---- | ---- |
| あ | い | う |
| あ | あ | あ |

> 引用文引用文引用文

```
<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>ダミーページタイトル</title>
  <style>
    body {
      font-family: system-ui, -apple-system, sans-serif;
      line-height: 1.7;
      max-width: 800px;
      margin: 2rem auto;
      padding: 0 1rem;
      color: #222;
    }
    header, footer { border-color: #ddd; }
    header { border-bottom: 1px solid #ddd; margin-bottom: 1.5rem; }
    footer { border-top: 1px solid #ddd; margin-top: 2rem; padding-top: 1rem; font-size: 0.9rem; color: #666; }
    table { width: 100%; border-collapse: collapse; margin: 1rem 0; }
    th, td { border: 1px solid #ccc; padding: 0.5rem 0.75rem; text-align: left; }
    form { display: grid; gap: 0.75rem; max-width: 420px; }
    input, textarea, button { padding: 0.5rem; font: inherit; }
  </style>
</head>
<body>
  <header>
    <h1>サンプル見出し（H1）</h1>
    <nav>
      <a href="#sec1">セクション1</a> /
      <a href="#sec2">セクション2</a> /
      <a href="#contact">フォーム</a>
    </nav>
  </header>

  <main>
    <section id="sec1">
      <h2>セクション見出し（H2）</h2>
      <p>これはレイアウト確認用のダミーテキストです。実際の原稿が入るまでの仮文章として使います。</p>
      <img src="https://placehold.jp" alt="ダミー画像">
      <ul>
        <li>リスト項目 1</li>
        <li>リスト項目 2</li>
        <li>リスト項目 3</li>
      </ul>
    </section>

    <section id="sec2">
      <h2>表のサンプル</h2>
      <table>
        <thead>
          <tr><th>項目</th><th>内容</th><th>備考</th></tr>
        </thead>
        <tbody>
          <tr><td>行A</td><td>ダミー値1</td><td>-</td></tr>
          <tr><td>行B</td><td>ダミー値2</td><td>テスト</td></tr>
        </tbody>
      </table>
    </section>

    <section id="contact">
      <h2>お問い合わせ（ダミー）</h2>
      <form action="#" method="post">
        <label>
          お名前
          <input type="text" name="name" placeholder="山田 太郎">
        </label>
        <label>
          メール
          <input type="email" name="email" placeholder="taro@example.com">
        </label>
        <label>
          本文
          <textarea name="message" rows="4" placeholder="ここにメッセージを入力"></textarea>
        </label>
        <button type="submit">送信</button>
      </form>
    </section>
  </main>

  <footer>
    <p>&copy; 2026 Example Inc.</p>
  </footer>
</body>
</html>
```