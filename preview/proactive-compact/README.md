# proactive-compact 右侧栏 tab 预览

- `client.js`：`sparkjokerben/dsh-proactive-compact` v0.2.6 的原文，未修改（SHA-256 `5cd2d7da09cc247f40e988ac3e9b2b741151a71dfb263029b163f59e9e842a24`）。
- `main.js`：最小 ctx 适配（locale / slots / configForms）、示例 projection 数据与状态切换。
- `index.html`、`styles.css`：本地预览壳。

## 运行

在仓库根目录：

```sh
no_proxy='*' ./node_modules/.bin/vite preview/proactive-compact --host 127.0.0.1 --port 54231
```

打开 `http://127.0.0.1:54231/`。也可以带参数：`?mode=empty`、`?mode=error`、`?lang=en`。

## 渲染后能看到的已知问题

`StatsTable` 表头有 4 列（`#`、`步骤`、`状态`、`备注`），但每行只有 3 个 `<td>`：
`turn:step` 落在 `#` 下，状态落在 `步骤` 下，备注落在 `状态` 下，最后一列没有内容。
这是上游 `client.js` 原文的行为，预览没有修。
