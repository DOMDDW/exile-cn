/**
 * 流放助手 · 行情代理（Cloudflare Worker）
 *
 * 为什么必须有这一层：
 *   1. pathofexile.com/trade2 前置 Cloudflare，要求带 User-Agent 标识，且不返回 CORS 头，
 *      浏览器直连 100% 失败；poe.ninja 的接口同样没有 CORS。
 *   2. 官方对未授权请求做 IP 级限流，把请求集中在一个可控出口（Worker）里，才能做
 *      缓存 + 退避，避免把用户 IP 打进黑名单。
 *
 * 端点：
 *   GET  /health                        → 自检
 *   GET  /leagues                       → 当前赛季列表（转发 poe.ninja getindexstate）
 *   GET  /currency?league=xxx           → 通货换算（神圣石/混沌石等）
 *   GET  /uniques?league=xxx&type=all   → 暗金行情（默认合并护甲/武器/饰品/药剂/珠宝）
 *   POST /trade/search                  → 官方交易搜索（body: {league, query}）
 *   GET  /pob/:code                     → pobb.in 短码 → 完整导出码（绕开 CORS）
 *
 * 鉴权：设置环境变量 PROXY_TOKEN 后，所有请求需带 Authorization: Bearer <token>。
 * 缓存：isolate 内 Map + Cache-Control，按端点给不同 TTL，命中缓存不打上游。
 */

const UA = "ExileCompanionCN/1.0 (personal PoE price helper; contact: owner)";
const NINJA = "https://poe.ninja/api/data";
const TRADE = "https://www.pathofexile.com/api/trade";

const UNIQUE_TYPES = [
  "UniqueArmour", "UniqueWeapon", "UniqueAccessory",
  "UniqueFlask", "UniqueJewel", "UniqueTincture"
];

const cache = new Map(); // key -> { at, ttl, data }

function now() { return Date.now(); }

function withCache(key, ttl, producer) {
  const hit = cache.get(key);
  if (hit && now() - hit.at < hit.ttl) return Promise.resolve(hit.data);
  return producer().then((data) => {
    cache.set(key, { at: now(), ttl, data });
    if (cache.size > 200) {
      // 简单淘汰：删掉最旧的一半，Worker 内存很小
      const entries = [...cache.entries()].sort((a, b) => a[1].at - b[1].at);
      for (const [k] of entries.slice(0, 100)) cache.delete(k);
    }
    return data;
  });
}

function cors(env) {
  return {
    "Access-Control-Allow-Origin": env.ALLOW_ORIGIN || "*",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type,Authorization",
    "Access-Control-Max-Age": "86400"
  };
}

function json(data, status, env, extra = {}) {
  return new Response(JSON.stringify(data), {
    status: status || 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": extra.cacheControl || "no-store",
      ...cors(env)
    }
  });
}

async function upstream(url, init = {}) {
  const res = await fetch(url, {
    ...init,
    headers: {
      "User-Agent": UA,
      "Accept": "application/json",
      ...(init.headers || {})
    },
    cf: { cacheTtl: 0 }
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  if (!res.ok) {
    const err = new Error("upstream " + res.status);
    err.status = res.status;
    err.body = typeof data === "string" ? data.slice(0, 300) : data;
    err.retryAfter = res.headers.get("Retry-After");
    throw err;
  }
  return data;
}

function pickLeague(request, env) {
  const u = new URL(request.url);
  const q = (u.searchParams.get("league") || "").trim();
  return q || env.DEFAULT_LEAGUE || "";
}

/** 通货换算：poe.ninja 的 pay 字段是「1 单位该通货 = pay 个 chaos」的倒数口径 */
async function currencyOverview(league) {
  const q = league ? `?league=${encodeURIComponent(league)}&type=Currency` : "?type=Currency";
  const data = await upstream(`${NINJA}/currencyoverview${q}`);
  const lines = (data.lines || []).map((l) => ({
    name: l.currencyTypeName,
    chaos: l.chaosEquivalent ?? null,
    pay: l.pay?.value ?? null,
    receive: l.receive?.value ?? null,
    sample: l.pay?.count ?? l.receive?.count ?? 0
  }));
  const get = (n) => lines.find((l) => l.name === n) || null;
  return {
    league: data.league || league,
    divine: get("Divine Orb"),
    chaos: get("Chaos Orb"),
    mirror: get("Mirror of Kalandra"),
    exalted: get("Exalted Orb"),
    lines,
    updated: new Date(now()).toISOString()
  };
}

function priceOf(line) {
  // poe.ninja 暗金行：chaosValue / divineValue / lowConfidenceSparkline
  return {
    name: line.name,
    baseType: line.baseType || "",
    chaos: line.chaosValue ?? null,
    divine: line.divineValue ?? null,
    count: line.count ?? 0,
    levelRequired: line.levelRequired ?? null,
    links: line.links ?? null,
    variant: line.variant || line.mapTier || "",
    lowConfidence: !!line.lowConfidenceSparkline
  };
}

async function uniqueOverview(league, type) {
  const q = (league ? `league=${encodeURIComponent(league)}&` : "") + `type=${encodeURIComponent(type)}`;
  const data = await upstream(`${NINJA}/itemoverview?${q}`);
  return (data.lines || []).map(priceOf);
}

/** 合并多个暗金类别，输出 name → 最低价与样本数（同名不同变体取中位） */
async function uniquesMerged(league, type) {
  const types = type && type !== "all" ? [type] : UNIQUE_TYPES;
  const settled = await Promise.allSettled(types.map((t) => uniqueOverview(league, t)));
  const rows = [];
  for (const s of settled) if (s.status === "fulfilled") rows.push(...s.value);

  const byName = new Map();
  for (const r of rows) {
    if (!r.name || !Number.isFinite(r.chaos)) continue;
    const list = byName.get(r.name) || [];
    list.push(r);
    byName.set(r.name, list);
  }
  const items = {};
  for (const [name, list] of byName) {
    const sorted = [...list].sort((a, b) => a.chaos - b.chaos);
    const mid = sorted[Math.floor(sorted.length / 2)];
    items[name] = {
      chaos: mid.chaos,
      divine: mid.divine,
      low: sorted[0].chaos,
      high: sorted[sorted.length - 1].chaos,
      variants: sorted.length,
      sample: sorted.reduce((n, x) => n + (x.count || 0), 0),
      lowConfidence: sorted.every((x) => x.lowConfidence)
    };
  }
  return {
    league: league || null,
    items,
    rows: rows.length,
    updated: new Date(now()).toISOString()
  };
}

/** 官方交易搜索：先 search 拿 id 列表，再 fetch 前 20 条挂单 */
async function tradeSearch(body) {
  const { league, query } = body || {};
  if (!league) throw Object.assign(new Error("缺少 league"), { status: 400 });
  if (!query || typeof query !== "object") throw Object.assign(new Error("缺少 query"), { status: 400 });

  const search = await upstream(`${TRADE}/search/${encodeURIComponent(league)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(query)
  });
  const ids = (search.result || []).slice(0, 20);
  const total = search.total || 0;
  if (!ids.length) return { league, total: 0, listings: [], updated: new Date(now()).toISOString() };

  const got = await upstream(`${TRADE}/fetch/${ids.join(",")}?query=${search.id}`, { method: "GET" });
  const listings = (got.result || []).map((r) => {
    const p = r.listing?.price;
    return {
      name: r.item?.name || r.item?.typeLine || "",
      typeLine: r.item?.typeLine || "",
      price: p ? { amount: p.amount, currency: p.currency } : null,
      ilvl: r.item?.ilvl ?? null,
      corrupted: !!r.item?.corrupted,
      seller: r.listing?.account?.name || "",
      indexed: r.listing?.indexed || "",
      whisper: r.listing?.whisper || ""
    };
  });
  return { league, total, listings, updated: new Date(now()).toISOString() };
}

/** pobb.in 短码 → 完整导出码 */
async function pobFull(code) {
  if (!/^[A-Za-z0-9_-]{3,20}$/.test(code)) throw Object.assign(new Error("短码格式不合法"), { status: 400 });
  const res = await fetch(`https://pobb.in/api/v2/build/${code}/full`, {
    headers: { "User-Agent": UA, Accept: "text/plain" }
  });
  if (!res.ok) throw Object.assign(new Error("pobb.in 返回 " + res.status), { status: 502 });
  const text = (await res.text()).trim();
  if (!text) throw Object.assign(new Error("pobb.in 未返回导出码"), { status: 502 });
  return { code: text };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors(env) });
    }

    // 鉴权（PROXY_TOKEN 未设置时跳过，方便本地 wrangler dev 调试）
    if (env.PROXY_TOKEN) {
      const auth = request.headers.get("Authorization") || "";
      if (auth !== "Bearer " + env.PROXY_TOKEN) {
        return json({ error: "unauthorized" }, 401, env);
      }
    }

    try {
      if (path === "/health") {
        return json({ ok: true, ts: new Date(now()).toISOString(), ua: UA }, 200, env);
      }

      if (path === "/leagues") {
        const data = await withCache("leagues", 10 * 60e3, () => upstream(`${NINJA}/getindexstate`));
        const leagues = (data.economyLeagues || []).map((l) => ({
          name: l.name,
          url: l.url,
          indexable: !!l.indexed
        }));
        return json({ leagues, updated: new Date(now()).toISOString() }, 200, env, { cacheControl: "public, max-age=600" });
      }

      if (path === "/currency") {
        const league = pickLeague(request, env);
        const data = await withCache("currency:" + league, 10 * 60e3, () => currencyOverview(league));
        return json(data, 200, env, { cacheControl: "public, max-age=300" });
      }

      if (path === "/uniques") {
        const league = pickLeague(request, env);
        const type = url.searchParams.get("type") || "all";
        const data = await withCache("uniques:" + league + ":" + type, 20 * 60e3, () => uniquesMerged(league, type));
        return json(data, 200, env, { cacheControl: "public, max-age=600" });
      }

      if (path === "/trade/search") {
        if (request.method !== "POST") return json({ error: "请用 POST" }, 405, env);
        const body = await request.json().catch(() => null);
        const key = "trade:" + (body?.league || "") + ":" + JSON.stringify(body?.query || {}).slice(0, 200);
        const data = await withCache(key, 30e3, () => tradeSearch(body));
        return json(data, 200, env);
      }

      if (path.startsWith("/pob/")) {
        const code = path.slice(5);
        const data = await withCache("pob:" + code, 60 * 60e3, () => pobFull(code));
        return json(data, 200, env, { cacheControl: "public, max-age=3600" });
      }

      return json({ error: "未知端点", path }, 404, env);
    } catch (e) {
      const status = e.status && e.status >= 400 && e.status < 600 ? e.status : 502;
      return json({
        error: e.message || "上游请求失败",
        upstreamStatus: e.status || null,
        retryAfter: e.retryAfter || null,
        detail: e.body || null
      }, status, env);
    }
  }
};
