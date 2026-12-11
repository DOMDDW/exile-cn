/* 流放助手 · Service Worker
 * 作用：让「添加到主屏幕」后的独立 App 在断网时也能用。
 * 首次打开联网拉取并缓存全部随包资源，之后离线直接命中缓存。
 * 天赋树 6.7MB 只缓存一次；物品数据在线更新走网络、不进本缓存。
 */

const CACHE = "eccn-v4";

// 随包必缓存的核心资源（相对 SW 自身位置）
const CORE = [
  "./",
  "./index.html",
  "./style.css",
  "./app.js",
  "./manifest.json",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./lib/affix-data.js",
  "./lib/item-parser.js",
  "./lib/pricing.js",
  "./lib/pob-codec.js",
  "./lib/tree.js",
  "./lib/http.js",
  "./lib/store.js",
  "./lib/item-data.js",
  "./lib/market.js",
  "./data/bases.json",
  "./data/tree/3.30.0.json"
];

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches
      .open(CACHE)
      // 逐个缓存：个别文件缺失不会让整个安装流程失败
      .then((c) => Promise.allSettled(CORE.map((u) => c.add(u))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  // 只接管本机的静态资源；外部请求（物品数据源、官方交易站跳转）一律不拦截，
  // 保证在线更新永远走网络拿最新数据。
  if (url.origin !== self.location.origin) return;

  e.respondWith(
    caches.match(req).then(
      (hit) =>
        hit ||
        fetch(req)
          .then((res) => {
            // 成功响应回填缓存，下次离线可用
            if (res && res.status === 200 && res.type === "basic") {
              const copy = res.clone();
              caches.open(CACHE).then((c) => c.put(req, copy));
            }
            return res;
          })
          .catch(() => {
            // 离线且没缓存：导航类请求回落到已缓存的主文档
            if (req.mode === "navigate") return caches.match("./index.html");
            return new Response("离线且无缓存", { status: 503 });
          })
      )
    )
  );
});
