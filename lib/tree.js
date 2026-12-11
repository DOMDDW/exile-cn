// 天赋树引擎：加载官方导出数据，提供坐标换算、分配校验、属性汇总。
//
// 数据来自 Grinding Gear Games 官方公开导出仓库 grindinggear/skilltree-export，
// 3.30.0 已随应用离线打包在 web/data/tree/；其他版本走 jsDelivr CDN 按需下载。
// 导出结构（实测 3.30.0）：
//   { tree, classes[], groups{id:{x,y,orbits[],nodes[]}}, nodes{id:{name,icon,group,orbit,orbitIndex,stats[],isKeystone,out[],in[],...}}, min_x,max_x,min_y,max_y, constants, sprites, imageZoomLevels }
//   classes[i] = { name, base_str, base_dex, base_int, ascendancies[{id,name,...}] }

export const LOCAL_TREES = ["3.30.0"];
const CDN = (ver) => `https://cdn.jsdelivr.net/gh/grindinggear/skilltree-export@${ver}/data.json`;

export async function loadTree(version, localFetch) {
  if (localFetch) {
    try {
      const r = await fetch(localFetch);
      if (r.ok) return normalize(await r.json(), version);
    } catch { /* 回落 CDN */ }
  }
  const r = await fetch(CDN(version));
  if (!r.ok) throw new Error("天赋树数据获取失败（" + version + "，HTTP " + r.status + "）");
  return normalize(await r.json(), version);
}

/**
 * 单个节点的坐标换算：group 原点 + 轨道半径/角度。
 *
 * 约定经实测校验（脚本枚举 2×4×4×2 组参数，比较连线长度与坐标重合数后取最优）：
 *   - orbitRadii / skillsPerOrbit 按 orbit **直接索引**（orbitRadii[0]=0 占位），
 *     若误用 orbit-1 会造成 318 个节点坐标完全重合；
 *   - 所有轨道统一以 90° 为起始角基准；
 *   - 屏幕 y 轴向下，故取 -sin。
 * 分组缺失或轨道参数异常时返回 null，由调用方跳过该节点。
 */
function placeNode(node, groups, constants) {
  const g = groups.get(node.group);
  if (!g || !Number.isFinite(g.x) || !Number.isFinite(g.y)) return null;
  if (node.orbit === 0) return { x: g.x, y: g.y };
  const radii = constants.orbitRadii || [];
  const per = (constants.skillsPerOrbit || [])[node.orbit];
  const r = radii[node.orbit];
  if (!Number.isFinite(r) || !Number.isFinite(per) || !per) return null;
  const ang = ((90 - (360 / per) * node.orbitIndex) * Math.PI) / 180;
  return { x: g.x + r * Math.cos(ang), y: g.y - r * Math.sin(ang) };
}

function normalize(raw, version) {
  // 先建分组表：3.30.0 导出里有 403 个节点没有 group 字段（notable/ Mastery/ 少量普通节点），
  // 它们不被任何有坐标的节点引用，属于导出遗留条目。这类节点拿不到坐标、也无法参与
  // 连通判断，直接在加载阶段丢弃，否则界面上会画出错位节点和错误连线。
  const groups = new Map();
  for (const [id, g] of Object.entries(raw.groups)) {
    groups.set(String(id), { id: String(id), x: g.x, y: g.y, orbits: g.orbits || [], nodes: (g.nodes || []).map(String) });
  }

  const nodes = new Map();
  let dropped = 0;
  for (const [id, n] of Object.entries(raw.nodes)) {
    const gid = n.group === undefined || n.group === null ? "" : String(n.group);
    const g = groups.get(gid);
    if (!g || !Number.isFinite(g.x) || !Number.isFinite(g.y)) { dropped++; continue; }
    nodes.set(String(id), {
      id: String(id),
      name: n.name || "",
      icon: n.icon || "",
      group: gid,
      orbit: n.orbit ?? 0,
      orbitIndex: n.orbitIndex ?? 0,
      stats: n.stats || [],
      isKeystone: !!n.isKeystone,
      isAscendancyStart: !!n.isAscendancyStart,
      isMasteryEffect: !!n.isMasteryEffect,
      isJewelSocket: !!n.isJewelSocket,
      isProxy: !!n.isProxy,
      isBlastRadius: !!n.isBlastRadius,
      ascendancyName: n.ascendancyName || "",
      out: (n.out || []).map(String),
      in: (n.in || []).map(String)
    });
  }
  // 预算坐标：一次性算完存到节点上，渲染每帧直接读取
  const constants = raw.constants || {};
  for (const [id, n] of [...nodes]) {
    const pos = placeNode(n, groups, constants);
    if (!pos) { nodes.delete(id); dropped++; continue; }
    n.pos = pos;
  }
  // 相邻表：out ∪ in，双向并集（官方 out 已双向，这里做鲁棒处理）
  const adj = new Map();
  for (const n of nodes.values()) {
    const set = new Set([...n.out, ...n.in]);
    set.delete(n.id);
    adj.set(n.id, [...set].filter((x) => nodes.has(x)));
  }
  return {
    version,
    nodes,
    groups,
    adj,
    droppedOrphans: dropped,
    classes: raw.classes || [],
    bounds: { minX: raw.min_x, maxX: raw.max_x, minY: raw.min_y, maxY: raw.max_y },
    constants: raw.constants || {},
    sprites: raw.sprites || {},
    raw
  };
}

/**
 * 职业起点解析。
 *
 * 已核实：3.30.0 官方导出里**没有**直接标注职业起点的字段（isAscendancyStart 只用于 37 个
 * 升华/统帅起点；中心组只有 7 个节点，其余 3 组各 3 个轨道 1 节点按角度聚为 3 个方向，
 * 与 7 职业不一一对应）。因此这里不猜测映射，改为返回 null，由界面让用户
 * 「首次点击设起点」——这与游戏内从本职业起点向外扩展的实际用法一致，
 * 且对任意树版本都成立。升华起点可以精确解析，仍优先使用。
 */
export function startNodeFor(tree, className, ascendancyName) {
  if (ascendancyName) {
    const lc = String(ascendancyName).toLowerCase();
    const exact = [...tree.nodes.values()].find((n) => n.isAscendancyStart && n.ascendancyName === ascendancyName);
    if (exact) return exact.id;
    const fuzzy = [...tree.nodes.values()].find((n) => n.isAscendancyStart && n.ascendancyName && lc.includes(n.ascendancyName.toLowerCase()));
    if (fuzzy) return fuzzy.id;
  }
  return null; // 交由用户点击设定
}

/** 节点在树坐标系下的位置；加载阶段已算好并缓存，这里只做兜底。 */
export function nodePosition(tree, node) {
  if (!node) return null;
  if (node.pos) return node.pos;
  return placeNode(node, tree.groups, tree.constants);
}

/**
 * 已分配集合是否全部与起点连通；返回 {reachable:Set, orphaned:string[]}
 * 起点即使没有被算在 allocated 里，也允许作为路径枢纽参与遍历（界面里起点总在集合内，
 * 这里放宽是为了让调用方可以传入「不含起点」的候选集做预演判断）。
 */
export function validateAllocation(tree, startId, allocated) {
  const set = new Set(allocated);
  const seen = new Set();
  if (startId && tree.nodes.has(startId)) {
    const q = [startId];
    seen.add(startId);
    while (q.length) {
      const cur = q.shift();
      for (const nb of tree.adj.get(cur) || []) {
        if (!seen.has(nb) && (set.has(nb) || nb === startId)) { seen.add(nb); q.push(nb); }
      }
    }
  }
  const orphaned = [...set].filter((id) => !seen.has(id));
  return { reachable: seen, orphaned };
}

const STAT_PATTERNS = [
  [/\+(\d+) to Strength/g, "str", 1],
  [/\+(\d+) to Dexterity/g, "dex", 1],
  [/to (?:all )?Attributes/g, "all", 0],
  [/to maximum (?:Life|Energy Shield|Evasion)/g, "def", 0],
  [/Critical/g, "crit", 0],
  [/Spell/g, "spell", 0],
  [/Attack/g, "attack", 0],
  [/Minion/g, "minion", 0],
  [/Resistance/g, "res", 0],
  [/Armou?r/g, "armour", 0]
];

/** 粗粒度属性汇总：只做统计口径，不做 PoB 级数值计算（见 README「能力边界」） */
export function summarize(tree, allocated) {
  const tally = { str: 0, dex: 0, int: 0, all: 0, life: 0, es: 0, res: 0, crit: 0, spell: 0, attack: 0, minion: 0, keystone: 0, jewel: 0, misc: 0 };
  const keystones = [];
  for (const id of allocated) {
    const n = tree.nodes.get(id);
    if (!n) continue;
    if (n.isKeystone) { tally.keystone++; keystones.push(n.name); }
    if (n.isJewelSocket) tally.jewel++;
    if (!n.stats.length && !n.isKeystone) { tally.misc++; continue; }
    for (const s of n.stats) {
      const mLife = s.match(/\+(\d+) to maximum Life/); if (mLife) { tally.life += +mLife[1]; continue; }
      const mEs = s.match(/\+(\d+) to maximum Energy Shield/); if (mEs) { tally.es += +mEs[1]; continue; }
      const mStr = s.match(/\+(\d+) to Strength/); if (mStr) { tally.str += +mStr[1]; continue; }
      const mDex = s.match(/\+(\d+) to Dexterity/); if (mDex) { tally.dex += +mDex[1]; continue; }
      const mInt = s.match(/\+(\d+) to Intelligence/); if (mInt) { tally.int += +mInt[1]; continue; }
      if (/to all Attributes/.test(s)) { tally.all++; continue; }
      if (/Resistan/.test(s)) { tally.res++; continue; }
      if (/Critical/.test(s)) { tally.crit++; continue; }
      if (/Spell/.test(s)) { tally.spell++; continue; }
      if (/Attack/.test(s)) { tally.attack++; continue; }
      if (/Minion/.test(s)) { tally.minion++; continue; }
      tally.misc++;
    }
  }
  return { tally, keystones };
}

/** 升华路径过滤：给定职业+升华，返回允许分配的节点 id 集合（职业区 + 该区升华区） */
export function allowedFor(tree, className, ascendancyName) {
  if (!ascendancyName) return null; // 未选升华 = 全树（除升华区）
  const asc = new Set();
  for (const n of tree.nodes.values()) {
    if (!n.ascendancyName) continue;
    if (n.ascendancyName === ascendancyName) asc.add(n.id);
  }
  return asc.size ? asc : null;
}
