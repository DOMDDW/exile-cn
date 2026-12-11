# 行情代理（Cloudflare Worker）

前端是纯静态页（GitHub Pages），浏览器直连官方交易接口和 poe.ninja 都会被跨域拦掉，
所以实时行情必须经过这一层中转。Worker 免费额度每天 10 万次请求，个人用绰绰有余。

## 部署（约 3 分钟）

```bash
cd worker
npm i -g wrangler        # 只需一次
wrangler login
wrangler deploy
```

部署完会拿到一个地址，形如 `https://exile-cn-proxy.<你的子域>.workers.dev`。

然后打开 [流放助手](https://domddw.github.io/exile-cn/) → 右上角 ⚙ → 填写：

- **行情代理端点**：`https://exile-cn-proxy.xxx.workers.dev`
- **联赛**：留空则由代理按设置里的默认赛季取，建议直接写 `Mercenaries` 这类当前赛季名

保存后首页状态条会从「未配置代理」变成「已配置代理」。查价时会自动去取神圣石换算比和同款暗金行情。

## 加访问口令（建议）

```bash
wrangler secret put PROXY_TOKEN
```

输入一串自己编的长口令，然后在 App 设置里的「代理鉴权 Token」填同一个值。
不加也能用，但端点公开，别人可以蹭你的请求额度。

## 端点

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/health` | 自检，返回时间戳 |
| GET | `/leagues` | 当前赛季列表 |
| GET | `/currency?league=` | 通货换算（神圣石、混沌石、镜子） |
| GET | `/uniques?league=&type=all` | 暗金行情，`items` 里按名字给中位价与样本数 |
| POST | `/trade/search` | 官方交易搜索，body `{league, query}`，返回前 20 条挂单 |
| GET | `/pob/:code` | pobb.in 短码 → 完整 PoB 导出码 |

## 缓存与限流

- 通货 10 分钟、暗金 20 分钟、交易搜索 30 秒、PoB 短码 1 小时，超时自动回源。
- 官方交易接口对未授权应用限流很严（约每分钟 5～10 次搜索），Worker 侧做了 30 秒缓存，
  前端也只在用户点「核对挂单」时才发起请求，不会自动轮询。
- 上游 429 会带 `retryAfter` 原样返回，前端提示稍后再试，不做自动重试。

## 数据来源

- 价格与通货比：poe.ninja 公开经济接口
- 交易挂单：pathofexile.com 官方 `/api/trade`
- 短码：pobb.in 公开 API

三家都不是官方合作方，接口可能随时变；Worker 里每个端点都有兜底错误返回，
上游挂了前端会退回离线口径并明确标注，不会显示假数据。
