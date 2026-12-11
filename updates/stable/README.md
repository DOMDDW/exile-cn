# 流放个人工具 · 固定更新源

程序默认更新清单：

`https://raw.githubusercontent.com/DOMDDW/exile-cn/main/updates/stable/update.json`

这个地址保持不变；每次发版只改 `update.json` 的文件内容。

## 发版流程

1. 构建新的 `流放个人工具-版本.exe`。
2. 把 exe 上传到临时文件地址，填入 `release-source.json` 的 `version`、`asset`、`url`。
3. 提交 `release-source.json`，GitHub Actions 会自动创建 `v版本` Release、上传 exe，并把 `update.json` 的 `app.version` / `app.file` 更新为 Release 资产地址和哈希。
4. 赛季内容变化时，手工更新 `update.json` 的 `content.poe1` / `content.poe2` 版本、剧情包、过滤器和音效条目。

Release 资产地址格式：

`https://github.com/DOMDDW/exile-cn/releases/download/v版本/文件名.exe`

`update.json` 可以继续指向任意 HTTPS 地址；程序只认清单地址，不依赖具体文件路径。
