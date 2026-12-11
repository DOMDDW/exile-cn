// 网络层：统一处理「浏览器直连会被 CORS 拦」的现实。
//
// 事实（2026-12 实测，见 README 第 5 节）：
//   1. 官方交易接口 pathofexile.com/trade2 前置 Cloudflare，且要求
//      User-Agent: OAuth {clientId} / Client-ID 标识头。浏览器直连必然失败
//      （跨域 + 反爬），官方目前已暂停新应用注册。
//   2. 因此本项目的网络层有两条通路，按优先级自动选择：
//      - native  ：Capacitor 打包后走原生 HTTP（CapacitorHttp），不受浏览器 CORS 限制
//      - proxy   ：用户在「设置」里填入自建/自托管的行情代理端点
//   两条都不可用时，全部功能回落到离线示例数据，并在界面上明确标注数据时效，绝不假装是实时价。
//
// 这里不内置任何第三方代理端点：把别人的服务写死进 App 等于把用户流量转给未经验证的第三方。

const SETTINGS_KEY = "eccn:settings:v1";

const DEFAULTS = {
  proxyBase: "",        // 例：https://my-own-proxy.example/workers/poe
  proxyToken: "",       // 若自建代理加了鉴权
  league: "",           // 留空则自动取当前活跃联赛
  region: "poe1",
  source: "auto",       // auto | ninja | watch | trade | offline
  itemDataSource: "",   // 物品数据导出站；留空时界面按 DEFAULT_SOURCE 展示
  itemDataScope: "gear" // 更新范围：gear | jewellery | weapons | armour | flasks
};

export function loadSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    return { ...DEFAULTS, ...(raw ? JSON.parse(raw) : {}) };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveSettings(patch) {
  const next = { ...loadSettings(), ...patch };
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
  return next;
}

export function isNative() {
  return typeof window !== "undefined" && !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
}

/** 原生环境用 CapacitorHttp，绕开浏览器 CORS；否则用 fetch */
async function rawFetch(url, opts = {}) {
  if (isNative() && window.Capacitor.Plugins && window.Capacitor.Plugins.Http) {
    const res = await window.Capacitor.Plugins.Http.request({
      url,
      method: opts.method || "GET",
      headers: opts.headers || {},
      data: opts.body || undefined,
      responseType: "json",
      connectTimeout: 15000,
      readTimeout: 20000
    });
    return { status: res.status, data: res.data, headers: res.headers };
  }
  const r = await fetch(url, { ...opts, signal: opts.signal || AbortSignal.timeout?.(20000) });
  const text = await r.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: r.status, data, headers: Object.fromEntries(r.headers.entries()) };
}

/**
 * 带兜底的请求。
 * @param {{path:string, headers?:object, body?:string, method?:string}} req
 * @param {string[]} sources  依次尝试的数据源标识
 * @returns {Promise<{data:any, source:string, note:string}>}
 */
export async function request(req, sources = ["proxy", "native", "offline"]) {
  const s = loadSettings();
  const errors = [];

  for (const src of sources) {
    try {
      if (src === "proxy") {
        if (!s.proxyBase) throw new Error("未配置行情代理");
        const url = s.proxyBase.replace(/\/$/, "") + req.path;
        const headers = { "Content-Type": "application/json", ...(req.headers || {}) };
        if (s.proxyToken) headers["Authorization"] = "Bearer " + s.proxyToken;
        const res = await rawFetch(url, { method: req.method || "GET", headers, body: req.body });
        if (res.status >= 400) throw new Error("代理返回 " + res.status);
        return { data: res.data, source: "proxy", note: "实时数据（自建代理）" };
      }
      if (src === "native") {
        if (!isNative()) throw new Error("当前为网页版，跨域受限");
        const res = await rawFetch(req.directUrl, {
          method: req.method || "GET",
          headers: { "User-Agent": "OAuth " + (s.clientId || "exile-companion-cn"), ...(req.headers || {}) },
          body: req.body
        });
        if (res.status >= 400) throw new Error("官方接口返回 " + res.status);
        return { data: res.data, source: "native", note: "实时数据（官方接口）" };
      }
      if (src === "offline") {
        return { data: null, source: "offline", note: "离线示例数据，非实时行情" };
      }
    } catch (e) {
      errors.push(src + ": " + (e && e.message ? e.message : String(e)));
    }
  }
  return { data: null, source: "offline", note: "所有数据源均不可用，已回落离线示例：" + errors.join("；") };
}

export const SOURCE_LABEL = {
  proxy: "自建代理 · 实时",
  native: "官方接口 · 实时",
  offline: "离线示例 · 非实时"
};
