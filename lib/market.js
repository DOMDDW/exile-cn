// 行情客户端：把「代理端点」包装成带缓存、带降级的取数层。
//
// 约定：
//   - 没配代理端点 → 一律返回 null，调用方走离线口径，绝不伪造成实时价。
//   - 配了代理但请求失败 → 抛出错误，界面显示原文，仍可用离线估价。
//   - 缓存写在 localStorage（按联赛分开），避免每次切页都打请求。
//   - 所有价格单位为 chaos，神圣石换算比来自 /currency 的 Divine Orb。

import { loadSettings } from "./http.js";

const CACHE_KEY = "eccn:market:v1";
const TTL = { currency: 30 * 60e3, uniques: 60 * 60e3, leagues: 12 * 3600e3 };

function readCache() {
  try { return JSON.parse(localStorage.getItem(CACHE_KEY) || "{}"); } catch { return {}; }
}
function writeCache(obj) {
  try { localStorage.setItem(CACHE_KEY, JSON.stringify(obj)); } catch { /* 配额满就放弃缓存 */ }
}

export function marketEnabled() {
  const s = loadSettings();
  return !!String(s.proxyBase || "").trim();
}

export function currentLeague() {
  return String(loadSettings().league || "").trim();
}

function endpoint(path) {
  const s = loadSettings();
  const base = String(s.proxyBase || "").replace(/\/+$/, "");
  if (!base) throw new Error("未配置行情代理端点");
  return base + path;
}

async function call(path, { method = "GET", body, timeout = 15000 } = {}) {
  const s = loadSettings();
  const headers = { Accept: "application/json" };
  if (body) headers["Content-Type"] = "application/json";
  if (s.proxyToken) headers.Authorization = "Bearer " + s.proxyToken;

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetch(endpoint(path), {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      signal: ctrl.signal
    });
    const text = await res.text();
    let data;
    try { data = JSON.parse(text); } catch { data = { error: text.slice(0, 200) }; }
    if (!res.ok) {
      const msg = data && data.error ? data.error : "HTTP " + res.status;
      throw new Error(msg + (data && data.upstreamStatus ? "（上游 " + data.upstreamStatus + "）" : ""));
    }
    return data;
  } catch (e) {
    if (e.name === "AbortError") throw new Error("请求超时，请检查代理是否可达");
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/** 带 TTL 的缓存读取；force=true 时强制回源 */
function cached(kind, key, ttl, producer, force) {
  const all = readCache();
  const slot = all[kind] && all[kind][key];
  if (!force && slot && Date.now() - slot.at < ttl) return Promise.resolve(slot.data);
  return producer().then((data) => {
    const next = readCache();
    next[kind] = next[kind] || {};
    next[kind][key] = { at: Date.now(), data };
    // 单个缓存分区最多留 6 个联赛，够切换用
    const keys = Object.keys(next[kind]);
    if (keys.length > 6) keys.sort((a, b) => next[kind][a].at - next[kind][b].at).slice(0, keys.length - 6).forEach((k) => delete next[kind][k]);
    writeCache(next);
    return data;
  });
}

/** 通货换算：返回 { divineInChaos, ... } */
export async function getCurrency({ force = false } = {}) {
  const league = currentLeague();
  const data = await cached("currency", league || "_default", TTL.currency,
    () => call("/currency" + (league ? "?league=" + encodeURIComponent(league) : "")), force);
  const divineInChaos = data.divine && Number.isFinite(data.divine.chaos) ? data.divine.chaos : null;
  return {
    league: data.league || league,
    divineInChaos,
    mirrorInChaos: data.mirror ? data.mirror.chaos : null,
    updated: data.updated,
    lines: data.lines || []
  };
}

/** 暗金行情：返回 { items: {name: {...}}, updated } */
export async function getUniques({ force = false, type = "all" } = {}) {
  const league = currentLeague();
  return cached("uniques", (league || "_default") + ":" + type, TTL.uniques,
    () => call("/uniques?league=" + encodeURIComponent(league) + "&type=" + encodeURIComponent(type)), force);
}

const norm = (s) => String(s || "").toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, " ").trim();

/** 按装备名/基底名找同款暗金价 */
export async function findUniquePrice(item) {
  if (!item) return null;
  const book = await getUniques();
  const items = book.items || {};
  const idx = new Map(Object.keys(items).map((k) => [norm(k), k]));
  const candidates = [item.name].filter(Boolean);
  if (item.base) candidates.push(item.base.en, item.base.zh);
  for (const c of candidates) {
    const hit = idx.get(norm(c));
    if (hit) return { key: hit, ...items[hit], updated: book.updated };
  }
  // 名称里带变体后缀（"Kaom's Heart, Replica"）时退一步按前缀匹配
  const n = norm(item.name);
  if (n) {
    const fuzzy = Object.keys(items).find((k) => norm(k) && n.includes(norm(k)));
    if (fuzzy) return { key: fuzzy, ...items[fuzzy], updated: book.updated, fuzzy: true };
  }
  return null;
}

/** 官方交易搜索（按词缀精确查，返回挂单量价） */
export async function searchTrade(query) {
  const s = loadSettings();
  const league = s.league || "";
  return call("/trade/search", { method: "POST", body: { league, query } });
}

/** pobb.in 短码 → 完整 PoB 导出码 */
export async function resolveShortCode(code) {
  const data = await call("/pob/" + encodeURIComponent(code));
  if (!data || !data.code) throw new Error("代理没有返回导出码");
  return data.code;
}

/** 联赛列表（用于设置里的下拉提示） */
export async function getLeagues() {
  return cached("leagues", "_all", TTL.leagues, () => call("/leagues"));
}

/** 界面用的时效文案 */
export function freshness(iso) {
  if (!iso) return "未知时间";
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return String(iso);
  const mins = Math.max(0, Math.round((Date.now() - t) / 60000));
  if (mins < 1) return "刚刚";
  if (mins < 60) return mins + " 分钟前";
  const h = Math.round(mins / 60);
  return h < 24 ? h + " 小时前" : Math.round(h / 24) + " 天前";
}
