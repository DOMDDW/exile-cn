// 界面交互：装备查价 + BD 规划（含 Canvas 天赋树渲染）
import { buildBaseIndex, parseItemText } from "./lib/item-parser.js";
import { estimate, tradeUrl } from "./lib/pricing.js";
import { loadTree, startNodeFor, nodePosition, validateAllocation, summarize, allowedFor } from "./lib/tree.js";
import { decodeExportCode, extractCode } from "./lib/pob-codec.js";
import { store, } from "./lib/store.js";
import { loadSettings, saveSettings, isNative, SOURCE_LABEL } from "./lib/http.js";
import {
  DEFAULT_SOURCE, CLASS_PRESETS, listVersions, applyUpdate,
  loadLocalData, getStatus, clearLocalData, mergeBases, defaultStore
} from "./lib/item-data.js";

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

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
  if (b.dataset.view === "watch") renderWatch();
}));

// ---------------- 装备查价 ----------------
const SAMPLE = `"Kaom's Heart
Studded Belt
Requirements Level 70
Item Level: 83
--------
80 No Physical Damage taken from Hits
--------
Corrupted`;

$("#btn-sample").onclick = () => { $("#item-input").value = SAMPLE; doParse(); };
$("#btn-paste").onclick = async () => {
  try { $("#item-input").value = await navigator.clipboard.readText(); toast("已粘贴"); }
  catch { toast("浏览器不允许读取剪贴板，请长按输入框粘贴"); }
};
$("#btn-parse").onclick = doParse;

function doParse() {
  const box = $("#price-result");
  const raw = $("#item-input").value;
  if (!raw.trim()) { box.innerHTML = `<div class="card"><div class="flag err">请先粘贴装备文本</div></div>`; return; }
  const item = parseItemText(raw, basesJson);
  if (item.error) { box.innerHTML = `<div class="card"><div class="flag err">${esc(item.error)}</div></div>`; return; }

  const est = estimate(item, { divineRate: 150 });
  const src = SOURCE_LABEL[est.source] || est.source;
  const cls = { unique_or_imitated: "rarity-unique", rare_or_magic: "rarity-rare" }[item.rarity] || "";

  const affixRows = item.explicit.map((a) =>
    `<div class="affix">${a.match ? `<span class="hit">${esc(a.text)}</span>` : esc(a.text)}</div>`).join("") || `<div class="affix" style="color:var(--dim)">无显式词条</div>`;

  const bdRows = est.breakdown.map((b) => `<tr><td>${esc(b.label)}</td><td class="r">${Math.round(b.chaos)}</td></tr>`).join("");
  const flags = est.flags.map((f) => `<div class="flag">⚠ ${esc(f)}</div>`).join("");
  const warn = item.warnings.map((w) => `<div class="flag">${esc(w)}</div>`).join("");

  box.innerHTML = `
  <div class="card">
    <div class="item-name ${cls}">${esc(item.name || "未命名装备")}</div>
    <div style="margin-bottom:8px">
      <span class="badge">${esc(item.zhCategory)}</span>
      ${item.ilvl ? `<span class="badge">物品等级 ${item.ilvl}</span>` : ""}
      ${item.links ? `<span class="badge">${item.socketCount || item.links} 孔 ${item.links} 连</span>` : ""}
      <span class="badge ${est.source === "offline" ? "offline" : "live"}">${esc(src)}</span>
    </div>
    <div class="price-hero"><span class="num">${esc(est.divine.text)}</span><span class="rng">参考区间 ${esc(est.divineLow || est.divine.text)} ~ ${esc(est.divineHigh || est.divine.text)}</span></div>
    <p class="hint">约 ${Math.round(est.mid)} 混沌 · 这是<b>量级参考</b>，不是成交价</p>
    ${affixRows}
    <details style="margin-top:10px"><summary class="hint" style="cursor:pointer">价格构成（混沌）</summary>
      <table><thead><tr><th>来源</th><th class="r">混沌</th></tr></thead><tbody>${bdRows}</tbody></table>
    </details>
    ${flags}${warn}
    <div class="row">
      <button class="primary" id="btn-trade">在官方交易站核对</button>
      <button id="btn-watch">收藏</button>
    </div>
    <p class="hint" style="margin-top:8px">交易站会在浏览器打开，你可直接看真实挂单量价。</p>
  </div>`;

  $("#btn-trade").onclick = () => { window.open(tradeUrl(item, loadSettings().league), "_blank"); };
  $("#btn-watch").onclick = () => { store.watch.toggle(item); toast(store.watch.has(item) ? "已收藏" : "已取消收藏"); renderWatch(); };
  store.recent.push({ name: item.name, text: est.divine.text, at: Date.now() });
}

// ---------------- 收藏 / 最近 ----------------
function renderWatch() {
  const list = store.watch.all();
  $("#watch-list").innerHTML = list.length
    ? list.map((x, i) => `<div class="kv"><b>${esc(x.key)}</b><span><button data-unwatch="${i}" style="font-size:12px;padding:4px 8px">移除</button></span></div>`).join("")
    : `<div class="empty">还没有收藏</div>`;
  document.querySelectorAll("[data-unwatch]").forEach((b) => b.onclick = () => {
    const cur = store.watch.all()[+b.dataset.unwatch];
    store.watch.toggle(cur.item); renderWatch();
  });
  const rec = store.recent.all();
  $("#recent-list").innerHTML = rec.length
    ? rec.slice(0, 10).map((r) => `<div class="kv"><b>${esc(r.name || "—")}</b><span>${esc(r.text || "")} · ${new Date(r.at).toLocaleString("zh-CN", { hour12: false })}</span></div>`).join("")
    : `<div class="empty">还没有查价记录</div>`;
}

// ---------------- BD 规划 ----------------
const TREE_VERSIONS = ["3.30.0", "3.29.1", "3.28.0"];
let tree = null, allocated = new Set(), startId = null, view = { scale: 0.05, x: 0, y: 0 }, currentClass = "Witch", currentAsc = "";
const canvas = $("#tree-canvas"), ctx = canvas.getContext("2d");

const CLASS_ZH = { Marauder: "蛮族斗士", Ranger: "游侠", Witch: "女巫", Duelist: "决斗者", Templar: "圣堂武士", Shadow: "暗影", Scion: "兽杰" };

function fillClassSelect() {
  $("#sel-class").innerHTML = Object.entries(CLASS_ZH).map(([k, v]) => `<option value="${k}">${v} ${k}</option>`).join("");
  $("#sel-tree").innerHTML = TREE_VERSIONS.map((v) => `<option value="${v}">天赋树 ${v}</option>`).join("");
  fillAsc();
}
function fillAsc() {
  const c = tree?.classes.find((x) => x.name === currentClass);
  const list = c?.ascendancies || [];
  $("#sel-asc").innerHTML = `<option value="">（不选升华）</option>` + list.map((a) => `<option value="${a.name}">${esc(a.name)}</option>`).join("");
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

function toggleAt(e) {
  const rect = canvas.getBoundingClientRect();
  const cx = e.clientX - rect.left, cy = e.clientY - rect.top;
  let best = null, bd = 26 * 26;
  for (const n of tree.nodes.values()) {
    const p = nodePosition(tree, n);
    if (!p) continue;
    const sx = W(p.x), sy = H(p.y);
    const d = (sx - cx) ** 2 + (sy - cy) ** 2;
    if (d < bd) { bd = d; best = n; }
  }
  if (!best) return;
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

// ---------------- 导入 ----------------
$("#btn-new").onclick = async () => {
  currentBuild = { title: "新建构筑", className: currentClass, level: 100, skills: [], items: [] };
  await ensureTree($("#sel-tree").value); resetStart(); updateSummary(); draw();
  toast("已创建空白构筑");
};

$("#btn-import").onclick = async () => {
  const box = $("#price-result");
  const picked = extractCode($("#pob-input").value);
  if (picked.kind === "empty") { toast("请先粘贴分享码"); return; }
  if (picked.kind === "unknown") { toast("识别不了这段内容，请粘贴 PoB 导出的完整分享码"); return; }

  if (picked.kind === "short") {
    // 短码需向 pobb.in 换取导出码；浏览器直连受跨域限制，给出明确路径而非静默失败
    toast("短码需要联网换取导出码，网页版受跨域限制，请改用 PoB 导出的完整分享码");
    $("#build-summary").innerHTML = `<div class="card"><div class="flag">短码 <b>${esc(picked.code)}</b> 需向 pobb.in 换取导出码。浏览器直连该站点会被跨域策略拦截，两种可行做法：<br>① 在 PoB 里「导出 → 分享码」复制完整长码粘贴到这里；<br>② 打成 iOS 原生包后由原生网络层发起请求（见 README 第 5 节）。</div></div>`;
    return;
  }

  const r = await decodeExportCode(picked.code);
  if (!r.ok) {
    $("#build-summary").innerHTML = `<div class="card"><div class="flag err">导入失败：${esc(r.error)}</div><p class="hint">请确认粘贴的是 PoB「导出 → 分享码」的完整内容（通常数百至数千字符，不要截断）。</p></div>`;
    toast("导入失败"); return;
  }
  currentBuild = r.build;
  await ensureTree($("#sel-tree").value);
  if (r.build.className && CLASS_ZH[r.build.className]) { currentClass = r.build.className; $("#sel-class").value = currentClass; fillAsc(); }
  const asc = (r.build.ascendancies || [])[0];
  if (asc) { currentAsc = asc; setTimeout(() => { $("#sel-asc").value = asc; }); }
  resetStart();
  allocated = new Set((r.build.passives || []).map(String));
  if (startId) allocated.add(startId);
  store.builds.save({ id: "b" + Date.now(), ...r.build, allocated: [...allocated] });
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
    : "当前为网页版：浏览器跨域限制会拦截官方接口，实时数据需自建代理。物品数据源不受此限制。";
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
  const mode = s.proxyBase ? "已配置代理：优先走代理取实时行情" : isNative() ? "原生包：可直连官方接口" : "未配置代理：使用离线参考数据";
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
window.addEventListener("resize", () => { draw(); });

// 离线缓存：只在安全上下文（https 或 localhost）注册。
// 局域网 http://192.168.x.x 调试地址不是安全上下文，这里会静默跳过，
// 不影响功能；部署到 https（GitHub Pages / Cloudflare Pages）后自动生效，
// 「添加到主屏幕」即成为断网可用的独立 App。
if ("serviceWorker" in navigator && window.isSecureContext) {
  navigator.serviceWorker.register("./sw.js").catch(() => {});
}
