// 界面交互：装备查价（可接实时行情）+ BD 规划（Canvas 天赋树）+ 收藏与构筑库
import { buildBaseIndex, parseItemText } from "./lib/item-parser.js";
import { estimate, tradeUrl } from "./lib/pricing.js";
import { loadTree, startNodeFor, nodePosition, validateAllocation, summarize, allowedFor } from "./lib/tree.js";
import { decodeExportCode, extractCode } from "./lib/pob-codec.js";
import { store, exportAll, importAll } from "./lib/store.js";
import { loadSettings, saveSettings, isNative, SOURCE_LABEL } from "./lib/http.js";
import {
  marketEnabled, getCurrency, findUniquePrice, searchTrade, resolveShortCode,
  freshness, currentLeague, getLeagues
} from "./lib/market.js";
import {
  DEFAULT_SOURCE, CLASS_PRESETS, listVersions, applyUpdate,
  loadLocalData, getStatus, clearLocalData, mergeBases, defaultStore
} from "./lib/item-data.js";

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const fmtNum = (n) => (Number.isFinite(n) ? Math.round(n).toLocaleString("zh-CN") : "—");

function toast(msg) {
  const t = $("#toast"); t.textContent = msg; t.classList.add("show");
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove("show"), 2400);
}

// ---------------- 数据加载 ----------------
// 内置示例表始终作为回落兜底；本机若已有在线更新数据，则合并后优先使用。
let builtinBases = null;
let basesJson = null;
try {
  builtinBases = await (await fetch("./data/bases.json")).json();
} catch { toast("基底数据加载失败，估价将以通用口径计算"); }

const itemDataStore = defaultStore();
async function reloadBasesIndex() {
  basesJson = mergeBases(await loadLocalData(itemDataStore), builtinBases);
  buildBaseIndex(basesJson);
  return basesJson;
}
await reloadBasesIndex();

// ---------------- 标签页 ----------------
document.querySelectorAll(".tab").forEach((b) => b.addEventListener("click", () => {
  document.querySelectorAll(".tab").forEach((x) => x.classList.toggle("active", x === b));
  document.querySelectorAll(".view").forEach((v) => v.classList.toggle("active", v.id === "view-" + b.dataset.view));
  if (b.dataset.view === "build") requestAnimationFrame(() => fitCanvas());
  if (b.dataset.view === "watch") { renderWatch(); renderBuilds(); renderRecent(); }
}));

// ---------------- 装备查价 ----------------
const SAMPLE = `Item Class: Body Armour
Rarity: Unique
Kaom's Heart
Glorious Plate
--------
Quality: +20% (augmented)
Armour: 1245 (augmented)
--------
Requirements:
Level: 67
--------
Sockets: R-R-R-R-R-R
--------
+500 to maximum Life
--------
10% increased Strength
--------
Corrupted`;

$("#btn-sample").onclick = () => { $("#item-input").value = SAMPLE; doParse(); };
$("#btn-paste").onclick = async () => {
  try { $("#item-input").value = await navigator.clipboard.readText(); toast("已粘贴"); }
  catch { toast("浏览器不允许读取剪贴板，请长按输入框粘贴"); }
};
$("#btn-parse").onclick = doParse;

/** 生成官方交易搜索查询体（暗金按名字，稀有按基底 + 等级） */
function buildTradeQuery(item) {
  const q = { status: { option: "online" }, stats: [{ type: "and", filters: [] }] };
  const isUnique = item.rarity === "unique_or_imitated" || item.rarity === "unique" || (item.base && item.base.unique);
  if (item.base && item.base.en) q.type = item.base.en;
  if (isUnique) {
    const namePart = String(item.name || "").split(/[·・,]/)[0].trim();
    if (namePart) q.name = namePart;
  } else if (item.ilvl) {
    q.filters = { misc_filters: { filters: { ilvl: { min: Math.max(1, item.ilvl - 2) } } } };
  }
  return { query: q, sort: { price: "asc" } };
}

let lastItem = null, lastEstimate = null;

async function doParse() {
  const box = $("#price-result");
  const raw = $("#item-input").value;
  if (!raw.trim()) { box.innerHTML = `<div class="card"><div class="flag err">请先粘贴装备文本</div></div>`; return; }

  const item = parseItemText(raw, basesJson);
  if (item.error) { box.innerHTML = `<div class="card"><div class="flag err">${esc(item.error)}</div></div>`; return; }
  lastItem = item;

  box.innerHTML = `<div class="card"><p class="hint">正在解析…</p></div>`;

  // 实时行情（配了代理才走；失败不影响离线口径）
  let market = null, marketError = "";
  if (marketEnabled()) {
    try {
      const currency = await getCurrency();
      const wantsUnique = item.rarity === "unique_or_imitated" || item.rarity === "unique" || (item.base && item.base.unique);
      const unique = wantsUnique ? await findUniquePrice(item) : null;
      market = { live: true, currency, unique };
    } catch (e) {
      marketError = e.message;
    }
  }

  const est = estimate(item, { market, divineRate: market?.currency?.divineInChaos || 150 });
  lastEstimate = est;
  const src = market ? "行情 · poe.ninja" : (SOURCE_LABEL[est.source] || "离线示例 · 非实时");
  const cls = { unique_or_imitated: "rarity-unique", rare_or_magic: "rarity-rare", unique: "rarity-unique", rare: "rarity-rare" }[item.rarity] || "";

  const affixRows = item.explicit.map((a) =>
    `<div class="affix">${a.match ? `<span class="hit">${esc(a.text)}</span>` : esc(a.text)}</div>`).join("")
    || `<div class="affix" style="color:var(--dim)">无显式词条</div>`;

  const implicitRows = item.implicit.length
    ? `<div class="hint" style="margin:8px 0 4px">隐式词条</div>${item.implicit.map((a) => `<div class="affix">${a.match ? `<span class="hit">${esc(a.text)}</span>` : esc(a.text)}</div>`).join("")}`
    : "";

  const bdRows = est.breakdown.map((b) => `<tr><td>${esc(b.label)}</td><td class="r">${fmtNum(b.chaos)}</td></tr>`).join("");
  const flags = est.flags.map((f) => `<div class="flag">⚠ ${esc(f)}</div>`).join("");
  const warn = item.warnings.map((w) => `<div class="flag">${esc(w)}</div>`).join("");
  const marketLine = market
    ? `行情更新于 ${esc(freshness(market.currency.updated))} · 1 神圣 ≈ ${fmtNum(market.currency.divineInChaos)} 混沌${market.unique ? " · 同款暗金样本 " + fmtNum(market.unique.sample) + " 条" : ""}`
    : marketError
      ? `实时行情不可用：${esc(marketError)}，以下为离线口径`
      : "未配置行情代理，以下为离线示例口径";

  box.innerHTML = `
  <div class="card">
    <div class="item-name ${cls}">${esc(item.name || "未命名装备")}${item.typeLine ? ` <small style="color:var(--dim);font-weight:400">${esc(item.typeLine)}</small>` : ""}</div>
    <div style="margin-bottom:8px">
      <span class="badge">${esc(item.zhCategory)}</span>
      ${item.ilvl ? `<span class="badge">物品等级 ${item.ilvl}</span>` : ""}
      ${item.links ? `<span class="badge">${item.socketCount || item.links} 孔 ${item.links} 连</span>` : ""}
      ${item.corrupted ? `<span class="badge" style="color:var(--err);border-color:#5c2f2c">已腐化</span>` : ""}
      <span class="badge ${market ? "live" : "offline"}">${esc(src)}</span>
    </div>
    <div class="price-hero"><span class="num">${esc(est.divine.text)}</span><span class="rng">参考区间 ${esc(est.divineLow || est.divine.text)} ~ ${esc(est.divineHigh || est.divine.text)}</span></div>
    <p class="hint">约 ${fmtNum(est.mid)} 混沌 · ${est.marketUnique ? "按同款暗金挂单中位数估算" : "量级参考，不是成交价"}</p>
    <div class="price-src">${marketLine}</div>
    ${affixRows}${implicitRows}
    <details style="margin-top:10px"><summary class="hint" style="cursor:pointer">价格构成（混沌）</summary>
      <table><thead><tr><th>来源</th><th class="r">混沌</th></tr></thead><tbody>${bdRows}</tbody></table>
    </details>
    ${flags}${warn}
    <div class="row">
      <button class="primary" id="btn-trade-live">拉取实时挂单</button>
      <button id="btn-trade">在交易站打开</button>
      <button id="btn-watch">收藏</button>
    </div>
    <div id="live-list"></div>
  </div>`;

  $("#btn-trade").onclick = () => { window.open(tradeUrl(item, loadSettings().league), "_blank"); };
  $("#btn-watch").onclick = () => {
    store.watch.toggle({ ...item, raw, priceText: est.divine.text });
    toast(store.watch.has(item) ? "已收藏" : "已取消收藏");
    renderWatch();
  };
  $("#btn-trade-live").onclick = () => loadLiveListings(item);
  if (!marketEnabled()) {
    $("#btn-trade-live").style.display = "none";
  }
  store.recent.push({ name: item.name, text: est.divine.text, at: Date.now() });
}

/** 拉取官方交易站挂单（走代理，最多 20 条，展示前 5 条） */
async function loadLiveListings(item) {
  const box = $("#live-list");
  const btn = $("#btn-trade-live");
  btn.disabled = true;
  box.innerHTML = `<p class="hint">正在查询官方挂单…</p>`;
  try {
    const data = await searchTrade(buildTradeQuery(item));
    if (!data.total) {
      box.innerHTML = `<div class="flag">没有匹配的在售挂单，可以放宽条件后到交易站手动筛</div>`;
      return;
    }
    const rows = data.listings.slice(0, 5).map((l) => {
      const p = l.price ? `${fmtNum(l.price.amount)} ${esc(l.price.currency)}` : "未标价";
      return `<tr><td>${esc(l.name || l.typeLine)}${l.corrupted ? "（腐化）" : ""}</td><td class="r">${p}</td><td class="r">${esc(l.seller)}</td></tr>`;
    }).join("");
    box.innerHTML = `<p class="hint">共 ${fmtNum(data.total)} 条在售，按价格升序前 5 条（更新于 ${esc(freshness(data.updated))}）</p>
      <table><thead><tr><th>物品</th><th class="r">标价</th><th class="r">卖家</th></tr></thead><tbody>${rows}</tbody></table>`;
  } catch (e) {
    box.innerHTML = `<div class="flag">查询失败：${esc(e.message)}。可以点「在交易站打开」用浏览器手动看。</div>`;
  } finally { btn.disabled = false; }
}

// ---------------- 收藏 / 构筑库 / 备份 ----------------
let watchQuery = "", buildQuery = "";

function renderWatch() {
  const q = watchQuery.trim().toLowerCase();
  const list = store.watch.all().filter((x) => !q || (x.key + " " + (x.note || "")).toLowerCase().includes(q));
  const box = $("#watch-list");
  if (!list.length) { box.innerHTML = `<div class="empty">${q ? "没有匹配的收藏" : "还没有收藏"}</div>`; return; }
  box.innerHTML = list.map((x) => `
    <div class="list-item" data-id="${esc(x.id)}">
      <div class="body">
        <div class="title">${esc(x.key)}</div>
        <div class="meta">${esc(x.item?.zhCategory || "")}${x.priceText ? " · " + esc(x.priceText) : ""} · ${new Date(x.addedAt).toLocaleDateString("zh-CN")}</div>
        <input class="note-input" data-note="${esc(x.id)}" placeholder="加备注，例如：已挂 3 神圣" value="${esc(x.note || "")}">
      </div>
      <div class="ops"><button data-reparse="${esc(x.id)}">再查</button><button data-remove="${esc(x.id)}">移除</button></div>
    </div>`).join("");

  box.querySelectorAll("[data-remove]").forEach((b) => b.onclick = () => { store.watch.removeById(b.dataset.remove); renderWatch(); toast("已移除"); });
  box.querySelectorAll("[data-note]").forEach((inp) => inp.onchange = () => { store.watch.note(inp.dataset.note, inp.value); });
  box.querySelectorAll("[data-reparse]").forEach((b) => b.onclick = () => {
    const rec = store.watch.all().find((x) => x.id === b.dataset.reparse);
    if (!rec) return;
    document.querySelector('.tab[data-view="price"]').click();
    $("#item-input").value = rec.item?.raw || rec.item?.name || "";
    if (rec.item?.raw) doParse(); else toast("这条收藏没有保存原文，请在游戏里重新复制");
  });
}

function renderBuilds() {
  const q = buildQuery.trim().toLowerCase();
  const list = store.builds.all().filter((b) => !q || `${b.title} ${b.className} ${b.ascendancies?.join(" ")}`.toLowerCase().includes(q));
  const box = $("#build-list");
  if (!list.length) { box.innerHTML = `<div class="empty">${q ? "没有匹配的构筑" : "构筑库是空的，导入 PoB 后点「保存到构筑库」"}</div>`; return; }
  box.innerHTML = list.map((b) => `
    <div class="list-item" data-bid="${esc(b.id)}">
      <div class="body">
        <div class="title">${esc(b.title || "未命名构筑")}</div>
        <div class="meta">${esc(b.className || "—")}${b.ascendancies?.length ? " · " + esc(b.ascendancies.join("/")) : ""}${b.level ? " · " + b.level + " 级" : ""} · ${(b.allocated || []).length} 点 · ${new Date(b.updatedAt || b.createdAt || Date.now()).toLocaleDateString("zh-CN")}</div>
      </div>
      <div class="ops"><button data-load="${esc(b.id)}">载入</button><button data-rename="${esc(b.id)}">改名</button><button data-export="${esc(b.id)}">导出</button><button data-del="${esc(b.id)}">删除</button></div>
    </div>`).join("");

  box.querySelectorAll("[data-load]").forEach((el) => el.onclick = () => loadBuild(el.dataset.load));
  box.querySelectorAll("[data-rename]").forEach((el) => el.onclick = () => {
    const b = store.builds.get(el.dataset.rename);
    const t = prompt("构筑名", b?.title || "");
    if (t != null) { store.builds.rename(el.dataset.rename, t.trim()); renderBuilds(); }
  });
  box.querySelectorAll("[data-del]").forEach((el) => el.onclick = () => {
    if (!confirm("删除这个构筑？")) return;
    store.builds.remove(el.dataset.del); renderBuilds(); toast("已删除");
  });
  box.querySelectorAll("[data-export]").forEach((el) => el.onclick = () => {
    const b = store.builds.get(el.dataset.export);
    downloadJson(b, `构筑-${(b.title || "未命名").replace(/[\\/:*?"<>|]/g, "_")}.json`);
  });
}

async function loadBuild(id) {
  const b = store.builds.get(id);
  if (!b) { toast("构筑不存在"); return; }
  document.querySelector('.tab[data-view="build"]').click();
  currentBuild = b;
  if (b.className && CLASS_ZH[b.className]) { currentClass = b.className; $("#sel-class").value = currentClass; fillAsc(); }
  const asc = b.ascendancies?.[0];
  if (asc) { currentAsc = asc; setTimeout(() => { $("#sel-asc").value = asc; }, 0); }
  await ensureTree(b.treeVersion || $("#sel-tree").value);
  refreshAscSet();
  startId = b.startId || startNodeFor(tree, currentClass, currentAsc);
  allocated = new Set((b.allocated || []).map(String));
  if (startId) allocated.add(startId);
  updateSummary(); fit(); draw();
  toast("已载入：" + (b.title || "构筑"));
}

function renderRecent() {
  const rec = store.recent.all();
  $("#recent-list").innerHTML = rec.length
    ? rec.slice(0, 12).map((r) => `<div class="kv"><b>${esc(r.name || "—")}</b><span>${esc(r.text || "")} · ${new Date(r.at).toLocaleString("zh-CN", { hour12: false })}</span></div>`).join("")
    : `<div class="empty">还没有查价记录</div>`;
}

$("#watch-search").oninput = (e) => { watchQuery = e.target.value; renderWatch(); };
$("#build-search").oninput = (e) => { buildQuery = e.target.value; renderBuilds(); };
$("#btn-recent-clear").onclick = () => { store.recent.clear(); renderRecent(); toast("已清空"); };

function downloadJson(obj, filename) {
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 3000);
}

$("#btn-export").onclick = () => {
  const stamp = new Date().toISOString().slice(0, 10);
  downloadJson(exportAll(), `流放助手备份-${stamp}.json`);
  toast("已导出备份");
};
$("#btn-import-file").onclick = () => $("#file-import").click();
$("#file-import").onchange = async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const text = await file.text();
  const r = importAll(text, { merge: true, withSettings: false });
  e.target.value = "";
  if (!r.ok) { toast("导入失败：" + r.error); return; }
  renderWatch(); renderBuilds(); renderRecent();
  toast(`已导入 ${r.counts.builds} 个构筑、${r.counts.watch} 条收藏`);
};

// ---------------- BD 规划 ----------------
const TREE_VERSIONS = ["3.30.0", "3.29.1", "3.28.0"];
let tree = null, allocated = new Set(), startId = null, view = { scale: 0.05, x: 0, y: 0 }, currentClass = "Witch", currentAsc = "";
let searchHits = new Set(), searchQuery = "";
const canvas = $("#tree-canvas"), ctx = canvas.getContext("2d");

const CLASS_ZH = { Marauder: "蛮族斗士", Ranger: "游侠", Witch: "女巫", Duelist: "决斗者", Templar: "圣堂武士", Shadow: "暗影", Scion: "兽杰" };

function fillClassSelect() {
  $("#sel-class").innerHTML = Object.entries(CLASS_ZH).map(([k, v]) => `<option value="${k}">${v}</option>`).join("");
  $("#sel-tree").innerHTML = TREE_VERSIONS.map((v) => `<option value="${v}">${v}</option>`).join("");
  fillAsc();
}
function fillAsc() {
  const c = tree?.classes.find((x) => x.name === currentClass);
  const list = c?.ascendancies || [];
  $("#sel-asc").innerHTML = `<option value="">不选升华</option>` + list.map((a) => `<option value="${a.name}">${esc(a.name)}</option>`).join("");
  currentAsc = "";
}
$("#sel-class").onchange = (e) => { currentClass = e.target.value; resetStart(); fillAsc(); };
$("#sel-asc").onchange = (e) => { currentAsc = e.target.value; refreshAscSet(); resetStart(); };
$("#sel-tree").onchange = async (e) => { await ensureTree(e.target.value); resetStart(); fit(); };

async function ensureTree(ver) {
  if (tree && tree.version === ver) return;
  $("#tree-status").textContent = "加载天赋树 " + ver + "…";
  try {
    tree = await loadTree(ver, ver === "3.30.0" ? "./data/tree/3.30.0.json" : null);
    $("#tree-status").textContent = `天赋树 ${ver} · ${tree.nodes.size} 节点 · GGG 官方导出`;
  } catch (e) {
    $("#tree-status").textContent = "天赋树加载失败：" + e.message;
  }
}

let currentAscSet = null;
function refreshAscSet() { currentAscSet = tree && currentAsc ? allowedFor(tree, currentClass, currentAsc) : null; }

/** 起点未定时不自动跳转，保留当前视野，让用户自行点击设起点 */
function resetStart() {
  if (!tree) return;
  startId = startNodeFor(tree, currentClass, currentAsc);
  allocated = new Set();
  if (startId) { allocated.add(startId); fit(); }
  else {
    setHint(`${CLASS_ZH[currentClass] || currentClass}：请先点击一个天赋点作为你的起点`);
    draw();
  }
  updateSummary();
}

let _hint = "";
function setHint(msg) { _hint = msg || ""; const el = $("#tree-hint"); if (el) el.textContent = _hint; }

function fitCanvas() {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (canvas.width !== w * dpr || canvas.height !== h * dpr) { canvas.width = w * dpr; canvas.height = h * dpr; }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function fit() {
  if (!tree) return;
  const sp = startId ? nodePosition(tree, tree.nodes.get(startId)) : null;
  if (sp) {
    view.scale = 0.16;
    view.x = canvas.clientWidth / 2 - sp.x * view.scale;
    view.y = canvas.clientHeight / 2 - sp.y * view.scale;
  } else {
    const b = tree.bounds || { minX: -12000, maxX: 12000, minY: -11000, maxY: 11000 };
    const cw = canvas.clientWidth || 320, ch = canvas.clientHeight || 400;
    view.scale = Math.min(cw / (b.maxX - b.minX + 1200), ch / (b.maxY - b.minY + 1200));
    view.x = cw / 2 - ((b.minX + b.maxX) / 2) * view.scale;
    view.y = ch / 2 + ((b.minY + b.maxY) / 2) * view.scale;
  }
  draw();
}

const W = (x) => x * view.scale + view.x;
const H = (y) => -y * view.scale + view.y; // 导出 y 向上为正

function draw() {
  if (!tree) return;
  fitCanvas();
  const cw = canvas.clientWidth, ch = canvas.clientHeight;
  ctx.clearRect(0, 0, cw, ch);
  ctx.fillStyle = "#0e0c0a"; ctx.fillRect(0, 0, cw, ch);

  // 只绘制视口内节点，保证 3000+ 节点在手机上流畅
  const pad = 60, inView = [];
  for (const n of tree.nodes.values()) {
    const p = nodePosition(tree, n);
    if (!p) continue;
    const sx = W(p.x), sy = H(p.y);
    if (sx < -pad || sx > cw + pad || sy < -pad || sy > ch + pad) continue;
    inView.push({ n, sx, sy });
  }

  // 连线
  ctx.lineWidth = Math.max(1, 3 * view.scale);
  for (const { n, sx, sy } of inView) {
    for (const nb of tree.adj.get(n.id) || []) {
      if (nb < n.id) continue; // 去重
      const m = tree.nodes.get(nb); if (!m) continue;
      const q = nodePosition(tree, m);
      if (!q) continue;
      const ex = W(q.x), ey = H(q.y);
      const on = allocated.has(n.id) && allocated.has(nb);
      ctx.strokeStyle = on ? "#c8a45c" : "rgba(200,180,150,.18)";
      ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(ex, ey); ctx.stroke();
    }
  }

  for (const { n, sx, sy } of inView) {
    const r = (n.isKeystone ? 13 : n.isNotable ? 10 : 7) * Math.max(0.6, Math.min(2.2, view.scale * 10));
    const isStart = n.id === startId;
    const on = allocated.has(n.id);
    ctx.beginPath(); ctx.arc(sx, sy, r, 0, 7);
    ctx.fillStyle = isStart ? "#8a6c33" : on ? "#e5c37a" : n.isKeystone ? "#4a3b22" : n.isNotable ? "#3b3226" : "#2c2620";
    ctx.fill();
    ctx.lineWidth = 1.5; ctx.strokeStyle = on ? "#f0d9a0" : "rgba(220,200,160,.35)"; ctx.stroke();
    if (on && !isStart) { ctx.fillStyle = "#12100d"; ctx.beginPath(); ctx.arc(sx, sy, r * 0.35, 0, 7); ctx.fill(); }
    // 搜索命中：蓝色外环 + 节点名
    if (searchHits.has(n.id)) {
      ctx.beginPath(); ctx.arc(sx, sy, r + 4, 0, 7);
      ctx.strokeStyle = "#6ea8ff"; ctx.lineWidth = 2; ctx.stroke();
      if (searchQuery && searchHits.size <= 15) {
        ctx.fillStyle = "#dfe8f6"; ctx.font = "12px -apple-system,PingFang SC,sans-serif";
        ctx.fillText(n.name || "", sx + r + 6, sy + 4);
      }
    }
  }

  $("#alloc-count").textContent = "已点 " + allocated.size;
}

// 手势：拖动平移 / 双指缩放 / 单击增删
let pts = new Map(), panStart = null, pinchStart = null, moved = false;
canvas.addEventListener("pointerdown", (e) => {
  pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
  canvas.setPointerCapture(e.pointerId);
  moved = false;
  if (pts.size === 1) panStart = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y };
  if (pts.size === 2) { const [a, b] = [...pts.values()]; pinchStart = { d: Math.hypot(a.x - b.x, a.y - b.y), s: view.scale }; panStart = null; }
});
canvas.addEventListener("pointermove", (e) => {
  if (!pts.has(e.pointerId)) return;
  pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pts.size === 2 && pinchStart) {
    const [a, b] = [...pts.values()];
    const d = Math.hypot(a.x - b.x, a.y - b.y);
    view.scale = Math.min(1.2, Math.max(0.03, pinchStart.s * (d / pinchStart.d)));
    moved = true; draw(); return;
  }
  if (panStart) {
    const dx = e.clientX - panStart.x, dy = e.clientY - panStart.y;
    if (Math.abs(dx) + Math.abs(dy) > 6) moved = true;
    view.x = panStart.vx + dx; view.y = panStart.vy + dy; draw();
  }
});
canvas.addEventListener("pointerup", (e) => {
  pts.delete(e.pointerId);
  if (pts.size < 2) pinchStart = null;
  if (!moved && tree) toggleAt(e);
  panStart = null;
});
canvas.addEventListener("pointercancel", (e) => { pts.delete(e.pointerId); panStart = null; pinchStart = null; });

function nearestNode(cx, cy, radius = 26) {
  let best = null, bd = radius * radius;
  for (const n of tree.nodes.values()) {
    const p = nodePosition(tree, n);
    if (!p) continue;
    const sx = W(p.x), sy = H(p.y);
    const d = (sx - cx) ** 2 + (sy - cy) ** 2;
    if (d < bd) { bd = d; best = n; }
  }
  return best;
}

function showNodeInfo(node) {
  const box = $("#node-info");
  if (!node) { box.innerHTML = ""; return; }
  const tags = [node.isKeystone ? "核心天赋" : "", node.isNotable ? "重要天赋" : "", node.isJewelSocket ? "珠宝孔" : "", node.isMasteryEffect ? "天赋专精" : "", node.ascendancyName || ""].filter(Boolean);
  const stats = (node.stats || []).join("\n");
  box.innerHTML = `<b>${esc(node.name || "节点 " + node.id)}</b>${tags.length ? ` <span style="color:var(--dim)">· ${esc(tags.join(" · "))}</span>` : ""}
    ${stats ? `<div class="node-stats">${esc(stats)}</div>` : `<div class="node-stats" style="color:var(--dim)">该节点没有直接词条（多为路径或珠宝孔）</div>`}`;
}

function toggleAt(e) {
  const rect = canvas.getBoundingClientRect();
  const cx = e.clientX - rect.left, cy = e.clientY - rect.top;
  const best = nearestNode(cx, cy, 26);
  if (!best) return;
  showNodeInfo(best);

  if (!startId) {
    startId = best.id;
    allocated = new Set([best.id]);
    setHint(`起点已设为「${best.name || best.id}」，继续点击向外扩展`);
    updateSummary(); draw();
    return;
  }
  if (allocated.has(best.id)) {
    if (best.id === startId) { toast("起点不能取消，切换职业可重设起点"); return; }
    // 删除后是否会切断剩余节点的连通性
    const next = new Set(allocated); next.delete(best.id);
    const v = validateAllocation(tree, startId, [...next]);
    if (v.orphaned.length) { toast("取消后会有 " + v.orphaned.length + " 个点脱离路径"); return; }
    allocated = next;
  } else {
    if (best.isMasteryEffect) { toast("天赋轮盘节点请在 PoB 中规划"); return; }
    if (currentAscSet && !currentAscSet.has(best.id)) { toast("该点不属于当前升华区域"); return; }
    allocated.add(best.id);
    const v = validateAllocation(tree, startId, [...allocated]);
    if (v.orphaned.length) { allocated.delete(best.id); toast("该点与已点路径不连通"); draw(); return; }
  }
  updateSummary(); draw();
}

$("#btn-zin").onclick = () => { view.scale = Math.min(1.2, view.scale * 1.3); draw(); };
$("#btn-zout").onclick = () => { view.scale = Math.max(0.03, view.scale / 1.3); draw(); };
$("#btn-fit").onclick = fit;
$("#btn-clear").onclick = () => { allocated = new Set(); if (startId) allocated.add(startId); updateSummary(); draw(); };

// ---------------- 天赋点搜索 ----------------
// 天赋树导出是英文的（GGG 数据不含中文名），所以中文查询先过一层常用词映射，
// 免得用户搜「生命」一无所获。
const TREE_TERMS = [
  ["生命偷取", "life leech"], ["生命回复", "life regeneration"], ["生命", "life"],
  ["魔力", "mana"], ["能量护盾", "energy shield"], ["护甲", "armour|armor"],
  ["闪避", "evasion"], ["护盾", "shield"], ["抗性", "resistance"], ["格挡", "block"],
  ["暴击", "critical"], ["法术", "spell"], ["施法", "cast speed"], ["攻击", "attack"],
  ["攻击速度", "attack speed"], ["召唤", "minion"], ["投射物", "projectile"],
  ["移动速度", "movement speed"], ["范围", "area"], ["持续", "duration"],
  ["火焰", "fire"], ["冰冷", "cold"], ["冰霜", "cold"], ["闪电", "lightning"],
  ["混沌", "chaos"], ["物理", "physical"], ["元素", "elemental"], ["眩晕", "stun"],
  ["力量", "strength"], ["敏捷", "dexterity"], ["智慧", "intelligence"],
  ["吸血", "leech"], ["图腾", "totem"], ["陷阱", "trap"], ["地雷", "mine"], ["光环", "aura"]
];

function expandQuery(q) {
  const raw = q.toLowerCase();
  if (!/[\u4e00-\u9fa5]/.test(raw)) return [raw];
  const hits = TREE_TERMS.filter(([zh]) => raw.includes(zh)).flatMap(([, en]) => en.split("|"));
  return hits.length ? [...new Set(hits)] : [raw];
}

$("#tree-search").oninput = (e) => {
  const q = e.target.value.trim();
  searchQuery = q;
  searchHits = new Set();
  if (!tree || !q) { $("#tree-search-count").textContent = ""; draw(); return; }

  const terms = expandQuery(q);
  for (const n of tree.nodes.values()) {
    const hay = (n.name + " " + (n.stats || []).join(" ")).toLowerCase();
    if (terms.some((t) => t && hay.includes(t))) searchHits.add(n.id);
  }
  $("#tree-search-count").textContent = searchHits.size ? searchHits.size + " 个" : "无匹配";
  if (searchHits.size) {
    const first = tree.nodes.get([...searchHits][0]);
    const p = nodePosition(tree, first);
    if (p) {
      view.scale = Math.max(view.scale, 0.22);
      view.x = canvas.clientWidth / 2 - p.x * view.scale;
      view.y = canvas.clientHeight / 2 - p.y * view.scale;
      showNodeInfo(first);
    }
  }
  draw();
};

// ---------------- 构筑摘要 ----------------
let currentBuild = null;
function updateSummary() {
  const box = $("#build-summary");
  const detail = $("#build-detail");
  if (!currentBuild) {
    box.innerHTML = `<div class="card"><p class="hint">尚未选择构筑。导入分享码后这里会显示职业、升华、技能与装备。</p></div>`;
    detail.innerHTML = ""; return;
  }
  const b = currentBuild;
  const sum = tree ? summarize(tree, [...allocated]) : null;
  const orph = tree ? validateAllocation(tree, startId, [...allocated]) : null;
  box.innerHTML = `
  <div class="card">
    <div class="item-name">${esc(b.title || "未命名构筑")}</div>
    <div class="kv"><b>职业 / 升华</b><span>${esc(b.className || "—")} ${currentAsc ? "· " + esc(currentAsc) : ""}</span></div>
    ${b.level ? `<div class="kv"><b>等级</b><span>${b.level}</span></div>` : ""}
    ${b.mainSkill ? `<div class="kv"><b>主技能</b><span>${esc(shortSkill(b.mainSkill))}</span></div>` : ""}
    <div class="kv"><b>天赋点</b><span>${allocated.size}${b.rawPassiveCount ? "（导入码含 " + b.rawPassiveCount + "）" : ""}</span></div>
    ${sum ? `<div class="kv"><b>力量 / 敏捷 / 智力</b><span>${sum.tally.str} / ${sum.tally.dex} / ${sum.tally.int}${sum.tally.all ? " +全属性×" + sum.tally.all : ""}</span></div>
    <div class="kv"><b>最大生命 / 能量护盾</b><span>${sum.tally.life} / ${sum.tally.es}</span></div>
    ${sum.keystones.length ? `<div class="kv"><b>核心天赋</b><span>${sum.keystones.map(esc).join("、")}</span></div>` : ""}` : ""}
    ${!startId ? `<div class="flag">导入码里没有职业起点标记，请在下方天赋图点击你的起点，之后统计与连通判断才会准确</div>`
      : orph && orph.orphaned.length ? `<div class="flag">⚠ 有 ${orph.orphaned.length} 个点与当前起点不连通（跨区或坐标还原差异所致）</div>` : ""}
    ${b.ascendancies?.length && !currentAsc ? `<div class="flag">导入的升华为 ${esc(b.ascendancies.join(","))}，可在上方下拉框切换以显示对应升华区</div>` : ""}
    <p class="hint">数值为<b>粗粒度统计</b>，不做 PoB 级伤害计算。需要精确数值请回 PoB 查看。</p>
  </div>`;

  const skills = (b.skills || []).filter(Boolean);
  const gems = b.gemNames || (b.skills || []).flatMap((s) => s.supports?.map((x) => x.name) || []);
  detail.innerHTML = `
  ${(skills.length || b.mainSkill) ? `<div class="card"><h3>技能链接</h3>${[shortSkill(b.mainSkill), ...skills.map(shortSkill)].filter(Boolean).map((s) => `<div class="affix">${esc(s)}</div>`).join("")}</div>` : ""}
  ${gems.length ? `<div class="card"><h3>技能宝石</h3>${[...new Set(gems)].map((g) => `<div class="affix">${esc(g)}</div>`).join("")}</div>` : ""}
  ${b.items?.length ? `<div class="card"><h3>装备（${b.items.length}）</h3>${b.items.map((i) => `<div class="affix">${esc(i)}</div>`).join("")}<p class="hint">提示：把其中任意一件在游戏里 Ctrl+C 复制到「装备查价」可看价格。</p></div>` : ""}
  ${b.notes?.length ? `<div class="card"><h3>构筑备注</h3><div class="affix" style="white-space:pre-wrap">${esc(b.notes.join("\n"))}</div></div>` : ""}`;
}
const shortSkill = (s) => (s ? String(s).split("/").pop().replace(/([a-z])([A-Z])/g, "$1 $2") : "");

// ---------------- 导入 / 保存 ----------------
$("#btn-new").onclick = async () => {
  currentBuild = { title: "新建构筑", className: currentClass, level: 100, skills: [], items: [] };
  await ensureTree($("#sel-tree").value); resetStart(); updateSummary(); draw();
  toast("已创建空白构筑");
};

$("#btn-save-build").onclick = async () => {
  if (!currentBuild) { toast("先导入或新建一个构筑"); return; }
  const title = prompt("构筑名", currentBuild.title || "未命名构筑");
  if (title == null) return;
  const saved = store.builds.save({
    ...currentBuild,
    title: title.trim() || currentBuild.title,
    className: currentClass,
    ascendancies: currentAsc ? [currentAsc] : (currentBuild.ascendancies || []),
    allocated: [...allocated],
    startId,
    treeVersion: tree?.version
  });
  currentBuild = saved;
  renderBuilds();
  toast("已保存到构筑库");
};

$("#btn-import").onclick = async () => {
  const picked = extractCode($("#pob-input").value);
  if (picked.kind === "empty") { toast("请先粘贴分享码"); return; }
  if (picked.kind === "unknown") { toast("识别不了这段内容，请粘贴 PoB 导出的完整分享码"); return; }

  let code = picked.code;
  if (picked.kind === "short") {
    if (!marketEnabled()) {
      $("#build-summary").innerHTML = `<div class="card"><div class="flag">短码 <b>${esc(picked.code)}</b> 需要向 pobb.in 换取完整导出码，浏览器直连会被跨域拦截。<br>两种做法：<br>① 先在「设置」里配好行情代理，本工具会经由代理取码；<br>② 在 PoB 里「导出 → 分享码」复制完整长码直接粘贴。</div></div>`;
      toast("短码需要先配置代理");
      return;
    }
    try {
      toast("正在通过代理解析短码…");
      code = await resolveShortCode(picked.code);
    } catch (e) {
      $("#build-summary").innerHTML = `<div class="card"><div class="flag err">短码解析失败：${esc(e.message)}</div></div>`;
      return;
    }
  }

  const r = await decodeExportCode(code);
  if (!r.ok) {
    $("#build-summary").innerHTML = `<div class="card"><div class="flag err">导入失败：${esc(r.error)}</div><p class="hint">请确认粘贴的是 PoB「导出 → 分享码」的完整内容（通常数百至数千字符，不要截断）。</p></div>`;
    toast("导入失败"); return;
  }
  currentBuild = r.build;
  await ensureTree($("#sel-tree").value);
  if (r.build.className && CLASS_ZH[r.build.className]) { currentClass = r.build.className; $("#sel-class").value = currentClass; fillAsc(); }
  const asc = (r.build.ascendancies || [])[0];
  if (asc) { currentAsc = asc; setTimeout(() => { $("#sel-asc").value = asc; $("#sel-asc").dispatchEvent(new Event("change")); }, 0); }
  refreshAscSet();
  resetStart();
  allocated = new Set((r.build.passives || []).map(String));
  if (startId) allocated.add(startId);
  updateSummary(); draw();
  toast(`已导入：${r.build.title || r.build.className || "构筑"}（${r.build.format}）`);
};

// ---------------- 设置 ----------------
const drawer = $("#drawer");
$("#btn-settings").onclick = () => {
  const s = loadSettings();
  $("#set-proxy").value = s.proxyBase || "";
  $("#set-token").value = s.proxyToken || "";
  $("#set-league").value = s.league || "";
  $("#set-clientid").value = s.clientId || "";
  $("#set-itemdata-source").value = s.itemDataSource || "";
  $("#set-itemdata-source").placeholder = DEFAULT_SOURCE;
  $("#set-itemdata-scope").value = s.itemDataScope || "gear";
  $("#native-flag").textContent = isNative()
    ? "当前为 iOS 原生包：官方接口可直连（不受浏览器跨域限制）。"
    : "当前为网页版：官方接口与 poe.ninja 都会被浏览器跨域拦截，实时行情需要自建代理（worker/ 目录已带部署说明）。";
  $("#proxy-status").textContent = marketEnabled() ? "已配置代理端点。" : "未配置代理，当前全部为离线参考数据。";
  drawer.classList.add("open");
  renderItemDataStatus();
};
$("#btn-close-settings").onclick = () => drawer.classList.remove("open");
drawer.addEventListener("click", (e) => { if (e.target === drawer) drawer.classList.remove("open"); });

$("#btn-save-settings").onclick = () => {
  saveSettings({
    proxyBase: $("#set-proxy").value.trim(),
    proxyToken: $("#set-token").value.trim(),
    league: $("#set-league").value.trim(),
    clientId: $("#set-clientid").value.trim(),
    itemDataSource: $("#set-itemdata-source").value.trim(),
    itemDataScope: $("#set-itemdata-scope").value
  });
  drawer.classList.remove("open");
  toast("设置已保存");
  renderStatus();
};

/** 代理连通性测试：直接打 /currency，成功就顺便把换算比写进缓存 */
$("#btn-test-proxy").onclick = async () => {
  const el = $("#proxy-status");
  saveSettings({
    proxyBase: $("#set-proxy").value.trim(),
    proxyToken: $("#set-token").value.trim(),
    league: $("#set-league").value.trim()
  });
  el.className = "hint";
  el.textContent = "正在连接…";
  try {
    const c = await getCurrency({ force: true });
    el.className = "hint proxy-ok";
    el.textContent = `连接成功：${c.league || "默认赛季"} · 1 神圣 ≈ ${fmtNum(c.divineInChaos)} 混沌 · 更新于 ${freshness(c.updated)}`;
  } catch (e) {
    el.className = "hint proxy-bad";
    el.textContent = "连接失败：" + e.message;
  }
};

$("#btn-refresh-market").onclick = async () => {
  if (!marketEnabled()) { $("#proxy-status").textContent = "先填代理端点再刷新。"; return; }
  const el = $("#proxy-status");
  el.className = "hint";
  el.textContent = "刷新中…";
  try {
    const c = await getCurrency({ force: true });
    el.className = "hint proxy-ok";
    el.textContent = `已刷新：1 神圣 ≈ ${fmtNum(c.divineInChaos)} 混沌（${freshness(c.updated)}）`;
  } catch (e) {
    el.className = "hint proxy-bad";
    el.textContent = "刷新失败：" + e.message;
  }
};

// ---------------- 物品数据更新 ----------------
function itemDataScopeList() {
  const key = $("#set-itemdata-scope") ? $("#set-itemdata-scope").value : "gear";
  return CLASS_PRESETS[key] || CLASS_PRESETS.gear;
}

function itemDataSource() {
  const s = loadSettings();
  return (s.itemDataSource || "").trim() || DEFAULT_SOURCE;
}

function setProgress(text) {
  const el = $("#itemdata-progress");
  if (el) el.textContent = text || "";
}

function fmtTime(iso) {
  if (!iso) return "未知";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return String(iso);
  const p = (n) => String(n).padStart(2, "0");
  return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + " " + p(d.getHours()) + ":" + p(d.getMinutes());
}

async function renderItemDataStatus() {
  const el = $("#itemdata-status");
  if (!el) return;
  const st = await getStatus(itemDataStore);
  if (st.has) {
    el.innerHTML = "本机数据：<b>" + esc(st.version) + "</b> · " + st.count + " 条基底 · 更新于 " +
      esc(fmtTime(st.fetchedAt)) + "<br>来源：" + esc(itemDataSource()) + "（存储：" + esc(st.storeKind) + "）";
  } else {
    el.innerHTML = "当前使用<b>内置示例基底表</b>（" + (((builtinBases && builtinBases.bases) || []).length) +
      " 条）。点「立即更新」可拉取最新基底清单。";
  }
}

$("#btn-itemdata-check").onclick = async () => {
  const btn = $("#btn-itemdata-check");
  btn.disabled = true;
  setProgress("正在查询可用版本…");
  try {
    const v = await listVersions({ source: itemDataSource() });
    const st = await getStatus(itemDataStore);
    setProgress("最新补丁数据：" + v.latest + "（共 " + v.versions.length + " 个可用版本，发布于 " + fmtTime(v.updatedAt) + "）" +
      (st.has ? (st.version === v.latest ? " · 已是最新" : " · 本机为 " + st.version + "，可更新") : " · 本机尚未下载"));
  } catch (e) {
    setProgress("查询失败：" + e.message + "。若该站点不可达，可留空改用内置示例数据。");
  } finally { btn.disabled = false; }
};

$("#btn-itemdata-apply").onclick = async () => {
  const btn = $("#btn-itemdata-apply");
  const classes = itemDataScopeList();
  btn.disabled = true;
  setProgress("准备更新 " + classes.length + " 个部位…");
  try {
    const r = await applyUpdate({
      source: itemDataSource(),
      classes,
      store: itemDataStore,
      onProgress: (p) => setProgress("更新中 " + p.done + "/" + p.total + "：" + p.label)
    });
    if (!r.ok) { setProgress("更新失败：" + r.error); toast("更新失败，已保留原有数据"); return; }
    await reloadBasesIndex();
    saveSettings({ itemDataSource: $("#set-itemdata-source").value.trim(), itemDataScope: $("#set-itemdata-scope").value });
    setProgress("完成：" + r.counts.bases + " 条基底（" + r.counts.classes + "/" + r.counts.classesRequested +
      " 个部位）· 版本 " + r.version + " · 约 " + Math.round(r.bytes / 1024) + " KB" +
      (r.warnings.length ? " · " + r.warnings.length + " 条提示" : ""));
    await renderItemDataStatus();
    renderStatus();
    toast(r.warnings.length ? "已更新，但有 " + r.warnings.length + " 条提示" : "物品数据已更新");
    if (r.warnings.length) console.warn("物品数据更新提示：", r.warnings);
  } catch (e) {
    setProgress("更新失败：" + e.message + "，已保留原有数据。");
    toast("更新失败");
  } finally { btn.disabled = false; }
};

$("#btn-itemdata-reset").onclick = async () => {
  await clearLocalData(itemDataStore);
  await reloadBasesIndex();
  setProgress("");
  await renderItemDataStatus();
  renderStatus();
  toast("已恢复内置示例数据");
};

/** 首页数据源状态条：让用户清楚当前是实时还是离线口径 */
function renderStatus() {
  const s = loadSettings();
  const el = $("#data-status");
  if (!el) return;
  const mode = s.proxyBase ? "已配置代理：查价会走实时行情" : isNative() ? "原生包：可直连官方接口" : "未配置代理：使用离线参考数据";
  const m = (basesJson && basesJson.meta) || {};
  const itemNote = m.live
    ? "物品数据 " + (m.gameVersion || "?") + "（" + ((basesJson && basesJson.bases) || []).length + " 条，基底价为估算权重）"
    : "物品数据为内置示例表";
  el.innerHTML = '<div class="flag">' + esc(mode) + (s.league ? " · 赛季 " + esc(s.league) : "") + "</div>" +
    '<div class="flag">' + esc(itemNote) + "</div>";
}

// ---------------- 启动 ----------------
fillClassSelect();
await ensureTree(TREE_VERSIONS[0]);
refreshAscSet();
resetStart();
renderStatus();
renderItemDataStatus();
updateSummary();
renderWatch();
renderBuilds();
renderRecent();
window.addEventListener("resize", () => { draw(); });

// 离线缓存：只在安全上下文（https 或 localhost）注册。
// 局域网 http://192.168.x.x 调试地址不是安全上下文，这里会静默跳过，
// 不影响功能；部署到 https（GitHub Pages / Cloudflare Pages）后自动生效，
// 「添加到主屏幕」即成为断网可用的独立 App。
if ("serviceWorker" in navigator && window.isSecureContext) {
  navigator.serviceWorker.register("./sw.js").catch(() => {});
}
