# 安全策略

## 支持范围

只维护最新一个 Release 的更新链路与清单。旧版本请先升级到最新版再复测。

## 私密报告漏洞

请使用本仓库的 GitHub 私密漏洞报告：

**Security → Advisories → Report a vulnerability**

不要先开公开 Issue，也不要在 Issue 里贴可利用细节、账号信息或完整利用代码。报告时请尽量附上：

- 受影响版本与文件名
- 复现步骤
- 影响范围（例如能否绕过更新校验、能否诱导客户端下载非预期文件）
- 你建议的修复方式（可选）

## 更新链路的安全约束

- `updates/stable/update.json` 是客户端唯一默认清单地址。
- `updates/stable/release-source.json` 必须同时提供 `url`、`size`、`sha256`；发布工作流会先校验再上传 Release。
- Release 资产使用 GitHub Releases 托管；客户端下载后再按清单里的 SHA-256 校验。
- 仓库不保存 PAT、Cookie、云厂商密钥或签名私钥。

## 范围外

- 流放之路游戏本体、官方交易站、poe.ninja 等第三方服务的问题
- 社会工程、钓鱼、账号被盗等非本项目代码问题
- 需要物理接触用户设备才能利用的问题

## 维护者

@DOMDDW
