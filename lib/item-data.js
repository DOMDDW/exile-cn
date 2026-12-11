// 物品数据更新接口（需求：让装备基底/暗金名单等随游戏补丁更新，不必重打包 App）
//
// ── 数据源事实（2026-12-11 实测，见 README 第 5 节）────────────────
//   ExileData 静态站 data.exiledata.dev 提供 PoE1 逐补丁数据导出：
//     · GET /index.json                      → 已知游戏与最新版本号
//     · GET /poe1/latest/manifest.json       → 文件清单（path / bytes / sha256 / records）
//     · GET /poe1/{ver}/base_items/{部位}.json → 按部位拆分的基底表（单个 3KB～310KB）
//     · GET /poe1/{ver}/uniques.min.json     → 暗金名单（约 400KB）
//   实测响应头 Access-Control-Allow-Origin: *，**无需 API key**，
//   因此浏览器直连和 Capacitor 原生包都能直接拉取（与官方 trade2 接口被
//   Cloudflare 403 拦截的情况不同）。
//
// ── 它给不了什么 ───────────────────────────────────────────
//   1. 不含价格。所以更新只刷新「有哪些基底、什么类别、隐式词条、是否暗金」，
//      base_chaos 仍走本地估算权重，并在 meta.price_note 里明确标注非市价。
//   2. 不含中文。官方 i18n CSV 实测 404，拿不到；中文类别靠本地映射表，
//      基底名保留英文原名（zh 为 null 时界面按英文显示）。
//
// ── 设计 ─────────────────────────────────────────────────
//   可注入 fetchImpl / store，便于在 Node 里跑测试（不依赖浏览器 IndexedDB）。
//   下载失败一律保留上一份可用数据，绝不让界面变空白。

export const DEFAULT_SOURCE = "https://data.exiledata.dev";
export const GAME = "poe1";
export const STORE_VERSION_KEY = "itemdata:version";
export const STORE_BASES_KEY = "itemdata:bases";
export const STORE_TIME_KEY = "itemdata:updated_at";

/** 装备部位预设：手机端默认只拉这些，避免一次下载几十 MB */
export const CLASS_PRESETS = {
  gear: [
    "Amulet", "Belt", "Ring", "Quiver", "Jewel", "AbyssJewel",
    "Body Armour", "Boots", "Gloves", "Helmet", "Shield",
    "Bow", "Claw", "Dagger", "Wand", "Staff",
    "One Hand Sword", "Two Hand Sword", "Thrusting One Hand Sword",
    "One Hand Axe", "Two Hand Axe", "One Hand Mace", "Two Hand Mace",
    "LifeFlask", "ManaFlask", "HybridFlask"
  ],
  jewellery: ["Amulet", "Belt", "Ring", "Quiver", "Jewel", "AbyssJewel"],
  weapons: [
    "Bow", "Claw", "Dagger", "Wand", "Staff",
    "One Hand Sword", "Two Hand Sword", "Thrusting One Hand Sword",
    "One Hand Axe", "Two Hand Axe", "One Hand Mace", "Two Hand Mace"
  ],
  armour: ["Body Armour", "Boots", "Gloves", "Helmet", "Shield"],
  flasks: ["LifeFlask", "ManaFlask", "HybridFlask"]
};

/**
 * ExileData itemClass → 本工具内部 category。
 * zh_category 为本地中文叫法；未覆盖的类按原名保留。
 */
export const CLASS_META = {
  Amulet: { category: "amulet", zh: "项链" },
  Belt: { category: "belt", zh: "腰带" },
  Ring: { category: "ring", zh: "戒指" },
  Quiver: { category: "quiver", zh: "箭袋" },
  Jewel: { category: "jewel", zh: "珠宝" },
  AbyssJewel: { category: "jewel", zh: "深渊珠宝" },
  "Body Armour": { category: "body", zh: "胸甲" },
  Boots: { category: "boots", zh: "鞋子" },
  Gloves: { category: "gloves", zh: "手套" },
  Helmet: { category: "helmet", zh: "头盔" },
  Shield: { category: "shield", zh: "盾牌" },
  Bow: { category: "bow", zh: "弓" },
  Claw: { category: "claw", zh: "爪" },
  Dagger: { category: "dagger", zh: "匕首" },
  Wand: { category: "wand", zh: "魔杖" },
  Staff: { category: "staff", zh: "长杖" },
  "One Hand Sword": { category: "sword_onehand", zh: "单手剑" },
  "Two Hand Sword": { category: "sword_twohand", zh: "双手剑" },
  "Thrusting One Hand Sword": { category: "sword_onehand", zh: "穿刺剑" },
  "One Hand Axe": { category: "axe_onehand", zh: "单手斧" },
  "Two Hand Axe": { category: "axe_twohand", zh: "双手斧" },
  "One Hand Mace": { category: "mace_onehand", zh: "单手锤" },
  "Two Hand Mace": { category: "mace_twohand", zh: "双手锤" },
  LifeFlask: { category: "flask", zh: "生命药剂" },
  ManaFlask: { category: "flask", zh: "法力药剂" },
  HybridFlask: { category: "flask", zh: "混合药剂" },
  ActiveSkillGem: { category: "gem", zh: "技能石" },
  "Support Skill Gem": { category: "gem", zh: "辅助宝石" },
  Gem: { category: "gem", zh: "宝石" },
  Map: { category: "map", zh: "地图" },
  MapFragment: { category: "fragment", zh: "地图碎片" },
  Currency: { category: "currency", zh: "通货" },
  StackableCurrency: { category: "currency", zh: "通货" },
  OddsAndEnds: { category: "other", zh: "其他" }
};

/**
 * 按类别的量级权重（混沌）。
 * ⚠️ 这是本工具自定义的**估算权重**，不是任何市场的成交价，仅用于让估价公式
 *    在离线/未接入行情代理时给出一个可读的量级。真实价格必须走自建代理。
 */
export const CATEGORY_WEIGHT = {
  amulet: 25, belt: 12, ring: 15, quiver: 10, jewel: 8,
  body: 6, boots: 5, gloves: 5, helmet: 4, shield: 6,
  bow: 20, claw: 12, dagger: 12, wand: 30, staff: 28,
  sword_onehand: 18, sword_twohand: 20,
  axe_onehand: 16, axe_twohand: 18,
  mace_onehand: 16, mace_twohand: 18,
  flask: 8, gem: 3, map: 5, fragment: 6, currency: 1, other: 2
};

// ── URL 构造 ────────────────────────────────────────────
const trim = (s) => String(s || DEFAULT_SOURCE).replace(/\/+$/, "");

export function indexUrl(source) { return trim(source) + "/index.json"; }
export function manifestUrl(source, version) {
  return trim(source) + "/" + GAME + "/" + encodeURIComponent(version || "latest") + "/manifest.json";
}
export function fileUrl(source, version, path) {
  return trim(source) + "/" + GAME + "/" + encodeURIComponent(version || "latest") + "/" +
    String(path).split("/").map(encodeURIComponent).join("/");
}

// ── 存储：默认 IndexedDB，无则回落 localStorage ───────────
export function memoryStore(initial = {}) {
  const m = new Map(Object.entries(initial));
  return {
    kind: "memory",
    async get(k) { return m.has(k) ? m.get(k) : null; },
    async set(k, v) { m.set(k, v); },
    async del(k) { m.delete(k); },
    _dump: () => Object.fromEntries(m)
  };
}

export function localStorageStore() {
  const PREFIX = "eccn:";
  return {
    kind: "localStorage",
    async get(k) {
      try { const raw = localStorage.getItem(PREFIX + k); return raw == null ? null : JSON.parse(raw); }
      catch { return null; }
    },
    async set(k, v) { localStorage.setItem(PREFIX + k, JSON.stringify(v)); },
    async del(k) { try { localStorage.removeItem(PREFIX + k); } catch { /* 忽略 */ } }
  };
}

export function idbStore() {
  const DB = "eccn-item-data", OS = "kv";
  let dbp = null;
  const open = () => (dbp ||= new Promise((res, rej) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(OS)) req.result.createObjectStore(OS); };
    req.onsuccess = () => res(req.result);
    req.onerror = () => rej(req.error || new Error("IndexedDB 打开失败"));
  }));
  const tx = (mode, fn) => open().then(db => new Promise((res, rej) => {
    const t = db.transaction(OS, mode), r = fn(t.objectStore(OS));
    t.oncomplete = () => res(r && r.result !== undefined ? r.result : undefined);
    t.onerror = () => rej(t.error || new Error("IndexedDB 事务失败"));
  }));
  return {
    kind: "indexedDB",
    async get(k) { const r = await tx("readonly", s => s.get(k)); return r === undefined ? null : r; },
    async set(k, v) { await tx("readwrite", s => s.put(v, k)); },
    async del(k) { await tx("readwrite", s => s.delete(k)); }
  };
}

export function defaultStore() {
  if (typeof indexedDB !== "undefined" && indexedDB) { try { return idbStore(); } catch { /* 落回 */ } }
  if (typeof localStorage !== "undefined" && localStorage) return localStorageStore();
  return memoryStore();
}

// ── 网络 ────────────────────────────────────────────────
async function defaultFetch(url) {
  const res = await fetch(url, {
    headers: { accept: "application/json" },
    signal: typeof AbortSignal !== "undefined" && AbortSignal.timeout ? AbortSignal.timeout(30000) : undefined
  });
  if (!res.ok) throw new Error(url.replace(/^https?:\/\//, "").slice(0, 48) + " 返回 " + res.status);
  return await res.json();
}

/** 取原始字节：校验和必须基于原始字节计算，不能先解析成 JSON */
async function defaultFetchBuffer(url) {
  const res = await fetch(url, {
    headers: { accept: "application/json" },
    signal: typeof AbortSignal !== "undefined" && AbortSignal.timeout ? AbortSignal.timeout(30000) : undefined
  });
  if (!res.ok) throw new Error(url.replace(/^https?:\/\//, "").slice(0, 48) + " 返回 " + res.status);
  return new Uint8Array(await res.arrayBuffer());
}

function decodeJson(buf) {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  return JSON.parse(new TextDecoder("utf-8").decode(bytes));
}

// ── 校验：manifest 提供逐文件 sha256 ──────────────────────
export async function sha256Hex(buf) {
  const subtle = (typeof crypto !== "undefined" && crypto.subtle) ? crypto.subtle
    : (typeof globalThis.crypto !== "undefined" && globalThis.crypto.subtle) ? globalThis.crypto.subtle : null;
  if (!subtle) return null; // 环境不支持则跳过校验，不阻断更新
  const h = await subtle.digest("SHA-256", buf instanceof Uint8Array ? buf : new Uint8Array(buf));
  return [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, "0")).join("");
}

// ── 转换：ExileData 记录 → 本工具 bases 条目 ──────────────
/**
 * ExileData 记录 → 本工具 bases 条目。
 *
 * ⚠️ 不要在这里用 uniques 名单判定 unique：实测（2026-12-11，版本 3.30.0.6）
 *    uniques.json 的 name 是暗金名（Headhunter），base_items 的 name 是基底名
 *    （Two-Stone Ring），两者永不相等，1569 条名单命中 0 条。
 *    暗金身份属于「装备名」而非「基底」，用 uniqueNameSet / matchUniqueName 判定。
 */
export function toBaseEntry(rec, itemClass) {
  const meta = CLASS_META[itemClass] || {};
  const category = meta.category || String(itemClass).toLowerCase();
  const name = rec.name || rec.id;
  // 两种导出形态：raw 记录字段平铺在记录上，normalized 记录字段收在 ext 里
  const ext = rec.ext && typeof rec.ext === "object" ? rec.ext : rec;
  const dropLevel = typeof ext.drop_level === "number" ? ext.drop_level : null;
  const releaseState = typeof ext.release_state === "string" ? ext.release_state : null;
  return {
    id: "exd:" + (rec.id || (itemClass + "/" + name)),
    en: name,
    zh: null, // 官方中文词条表不可达，保留英文原名
    category,
    zh_category: meta.zh || itemClass,
    base_chaos: CATEGORY_WEIGHT[category] || 2,
    price_source: "estimated",
    // drop_level 是该基底开始出现的等级，作为估价等级门槛的近似值
    ilvl_min: dropLevel,
    drop_level: dropLevel,
    implicit_text: Array.isArray(ext.implicit_text) ? ext.implicit_text : [],
    tags: Array.isArray(ext.tags) ? ext.tags : [],
    // 部分导出（如 normalized 记录）不带 release_state，缺失时按可用处理
    released: releaseState === null ? true : releaseState === "released"
  };
}

function normalizeUniqueList(raw) {
  // uniques.min.json 形如 {"0":{id,name,item_class,...}, "1":{...}}
  if (!raw) return [];
  const arr = Array.isArray(raw) ? raw : Object.values(raw);
  return arr
    .filter(x => x && (x.name || x.id))
    .map(x => ({ name: x.name || x.id, itemClass: x.item_class || x.itemClass || null }));
}

/** 暗金名集合（小写），供装备名称判定用 */
export function uniqueNameSet(payload) {
  const s = new Set();
  for (const u of ((payload && payload.uniques) || [])) {
    if (u && u.name) s.add(String(u.name).toLowerCase());
  }
  return s;
}

/**
 * 装备名是否命中暗金名单。
 * 用途：OCR 文本常丢失暗金的引号/等号，光看格式判不出稀有度，靠名单兜底。
 */
export function matchUniqueName(payload, name) {
  const key = String(name || "").toLowerCase().trim();
  if (!key) return null;
  const list = (payload && payload.uniques) || [];
  return list.find(u => u && String(u.name).toLowerCase() === key) || null;
}

// ── 主流程 ──────────────────────────────────────────────

/** 拉版本索引，返回 { latest, versions[], updatedAt, updatedAt } */
export async function listVersions(opt = {}) {
  const f = opt.fetchImpl || defaultFetch;
  const j = await f(indexUrl(opt.source));
  const g = j && j.games && j.games[GAME];
  if (!g || !g.latest) throw new Error("版本索引缺少 " + GAME);
  return { latest: g.latest, versions: (g.versions || []).map(v => v.gameVersion), updatedAt: j.updatedAt || null };
}

/** 拉某版本文件清单 */
export async function loadManifest(source, version, opt = {}) {
  const f = opt.fetchImpl || defaultFetch;
  const m = await f(manifestUrl(source, version));
  if (!m || !Array.isArray(m.files)) throw new Error("清单格式不符");
  return m;
}

function pickFile(manifest, wantedPath, preferMin) {
  const hit = manifest.files.find(x => x.path === wantedPath);
  if (!hit) return null;
  if (preferMin && hit.min) return { path: hit.min.path, sha256: hit.min.sha256, bytes: hit.min.bytes };
  return { path: hit.path, sha256: hit.sha256, bytes: hit.bytes };
}

/**
 * 下载并写入本地。
 * @param {{source?,version?,classes?,includeUniques?,store?,fetchImpl?,onProgress?,verify?}} opt
 * @returns {Promise<{ok,version,bases,basesFile,counts,bytes,warnings,finishedAt}>}
 */
export async function applyUpdate(opt = {}) {
  const source = opt.source || DEFAULT_SOURCE;
  const version = opt.version || "latest";
  const store = opt.store || defaultStore();
  const f = opt.fetchImpl || defaultFetch;
  const fb = opt.fetchBufferImpl || defaultFetchBuffer;
  const onProgress = opt.onProgress || (() => {});
  const classes = Array.isArray(opt.classes) && opt.classes.length
    ? opt.classes : CLASS_PRESETS.gear;
  const warnings = [];
  let bytes = 0;

  onProgress({ step: "manifest", done: 0, total: classes.length + 1, label: "读取文件清单" });
  const manifest = await loadManifest(source, version, { fetchImpl: f });
  const realVersion = manifest.gameVersion || version;

  // 1) 暗金名单（可选，约 400KB）。
  //    注意：这是「暗金名 → 部位」名单，与基底表是两套名字，不能用来给基底打 unique 标。
  let uniques = [];
  if (opt.includeUniques !== false) {
    const uf = pickFile(manifest, "uniques.json", true);
    if (uf) {
      try {
        onProgress({ step: "uniques", done: 0, total: classes.length + 1, label: "下载暗金名单" });
        const raw = decodeJson(await fb(fileUrl(source, realVersion, uf.path)));
        uniques = normalizeUniqueList(raw);
        bytes += uf.bytes || 0;
      } catch (e) {
        warnings.push("暗金名单下载失败，已跳过：" + msg(e));
      }
    } else warnings.push("清单中没有 uniques.json");
  }

  // 2) 逐部位基底
  const bases = [];
  let got = 0;
  for (let i = 0; i < classes.length; i++) {
    const cls = classes[i];
    const wanted = "base_items/" + cls + ".json";
    const entry = pickFile(manifest, wanted, true);
    if (!entry) { warnings.push("清单中缺少部位 " + cls); continue; }
    onProgress({ step: cls, done: i + 1, total: classes.length + 1, label: cls, bytes: entry.bytes });
    let buf;
    try {
      buf = await fb(fileUrl(source, realVersion, entry.path));
    } catch (e) {
      warnings.push("部位 " + cls + " 下载失败：" + msg(e));
      continue;
    }
    if (opt.verify !== false && entry.sha256) {
      const sum = await sha256Hex(buf);
      if (sum && sum !== entry.sha256) { warnings.push("部位 " + cls + " 校验和不一致，已跳过"); continue; }
    }
    let raw;
    try {
      raw = decodeJson(buf);
    } catch (e) {
      warnings.push("部位 " + cls + " 解析失败：" + msg(e));
      continue;
    }
    const recs = Array.isArray(raw) ? raw : Object.entries(raw || {}).map(([k, v]) => Object.assign({ id: k }, v));
    let n = 0;
    for (const rec of recs) {
      if (!rec || !rec.name) continue;
      const e = toBaseEntry(rec, cls);
      if (!e.released) continue;
      bases.push(e);
      n++;
    }
    got++;
    bytes += entry.bytes || 0;
    if (!n) warnings.push("部位 " + cls + " 无可用基底");
  }

  if (!bases.length) return { ok: false, error: "一个基底都没拿到，保留原有数据", warnings };

  bases.sort((a, b) => (a.category === b.category ? String(a.en).localeCompare(String(b.en)) : a.category.localeCompare(b.category)));

  const payload = {
    meta: {
      source: trim(source),
      game: GAME,
      gameVersion: realVersion,
      schemaVersion: manifest.schemaVersion || null,
      sourceGeneratedAt: manifest.generatedAt || null,
      fetchedAt: new Date().toISOString(),
      classes: classes.slice(),
      sample: false,
      price_note: "基底价格为按类别的估算权重，不是成交价；本数据源不提供价格。"
    },
    bases,
    // 暗金名单：按装备名判定稀有度用（OCR 丢失引号时尤其有用）
    uniques
  };

  await store.set(STORE_BASES_KEY, payload);
  await store.set(STORE_VERSION_KEY, realVersion);
  await store.set(STORE_TIME_KEY, payload.meta.fetchedAt);

  return {
    ok: true,
    version: realVersion,
    basesFile: manifest.archive ? manifest.archive.path : null,
    counts: { bases: bases.length, uniques: uniques.length, classes: got, classesRequested: classes.length },
    bytes,
    warnings,
    finishedAt: payload.meta.fetchedAt
  };
}

/** 读取已下载的数据；没有则返回 null */
export async function loadLocalData(store) {
  const s = store || defaultStore();
  const data = await s.get(STORE_BASES_KEY);
  if (!data || !Array.isArray(data.bases) || !data.bases.length) return null;
  return data;
}

/** 当前本地数据状态，用于设置面板显示 */
export async function getStatus(store) {
  const s = store || defaultStore();
  const [version, at, data] = await Promise.all([
    s.get(STORE_VERSION_KEY), s.get(STORE_TIME_KEY), s.get(STORE_BASES_KEY)
  ]);
  const has = !!(data && Array.isArray(data.bases) && data.bases.length);
  return {
    has,
    version: has ? version : null,
    fetchedAt: has ? at : null,
    count: has ? data.bases.length : 0,
    storeKind: s.kind || "unknown"
  };
}

export async function clearLocalData(store) {
  const s = store || defaultStore();
  await s.del(STORE_BASES_KEY);
  await s.del(STORE_VERSION_KEY);
  await s.del(STORE_TIME_KEY);
  return true;
}

/**
 * 与内置示例表合并：在线数据优先，内置表里有中文名的条目补 zh。
 * 内置表始终是回落兜底，不会被删除。
 */
export function mergeBases(online, builtin) {
  if (!online) return Object.assign({}, builtin || { bases: [] }, { meta: Object.assign({}, builtin && builtin.meta, { live: false }) });
  const zhMap = new Map();
  for (const b of (builtin && builtin.bases) || []) {
    if (b.en && b.zh) zhMap.set(String(b.en).toLowerCase(), b.zh);
    if (b.en && typeof b.base_chaos === "number" && b.price_source !== "estimated") {
      zhMap.set("__price__" + String(b.en).toLowerCase(), b.base_chaos);
    }
  }
  const bases = online.bases.map(b => {
    const key = String(b.en).toLowerCase();
    const known = zhMap.get(key);
    const knownPrice = zhMap.get("__price__" + key);
    return Object.assign({}, b,
      known ? { zh: known } : null,
      typeof knownPrice === "number" ? { base_chaos: knownPrice, price_source: "sample" } : null);
  });

  // 内置表里标记 unique 的条目是「暗金名」，与导出站的基底名不同源，
  // 在线表里不会有它们；若不保留，更新后这些暗金会认不出来。
  const seen = new Set(bases.map(b => String(b.en).toLowerCase()));
  let keptUnique = 0;
  for (const b of (builtin && builtin.bases) || []) {
    if (!b || !b.unique || !b.en) continue;
    const key = String(b.en).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    bases.push(Object.assign({}, b, { price_source: "sample" }));
    keptUnique++;
  }

  return Object.assign({}, online, {
    bases,
    meta: Object.assign({}, online.meta, {
      live: true,
      merged_from_builtin: ((builtin && builtin.bases) || []).length,
      named: bases.filter(b => b.zh).length,
      kept_unique: keptUnique
    })
  });
}

const msg = e => (e && e.message ? e.message : String(e)).slice(0, 80);
