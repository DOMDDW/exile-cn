// Path of Building 分享码解码与解析。
//
// 已核实事实：PoB 分享码 = base64( zlib( 导出体 ) )。导出体有两代格式：
//   - 旧版：XML（<Stream id="..." ...><Block name="Character" ...>）
//   - 新版（pobb.in / PoB2 导出）：JSON（{"build":{...},"items":[...]}）
// 因此本模块先解压，再按首字符判断是 '<' 还是 '{'，分别解析，不做单一假设。
//
// 解码本身零依赖：浏览器/新 Node 用 DecompressionStream('zlib')，
// 老环境或测试可注入自定义 inflate（见 options.inflate）。

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** base64 → Uint8Array，容忍换行、空白与 URL-safe 变体 */
export function base64ToBytes(b64) {
  const clean = String(b64).replace(/[-_]/g, (c) => (c === "-" ? "+" : "/")).replace(/[^A-Za-z0-9+/]/g, "");
  const pad = clean.length % 4;
  const s = pad ? clean + "=".slice(0, 4 - pad) : clean;
  const bin = typeof atob === "function" ? atob(s) : Buffer.from(s, "base64").toString("binary");
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** zlib 解压（浏览器 DecompressionStream，或注入的 inflate） */
export async function inflate(bytes, inflate) {
  if (typeof inflate === "function") return inflate(bytes);
  if (typeof DecompressionStream === "function") {
    // 0x78 = zlib header。若传入 raw deflate，先补 zlib 头再解。
    const src = bytes[0] === 0x78 ? bytes : (() => { const b = new Uint8Array(bytes.length + 2); b[0] = 0x78; b[1] = 0x9c; b.set(bytes, 2); return b; })();
    const stream = new Blob([src]).stream().pipeThrough(new DecompressionStream("zlib"));
    const buf = await new Response(stream).arrayBuffer();
    return new TextDecoder("utf-8").decode(buf);
  }
  throw new Error("当前环境缺少 zlib 解压能力");
}

/** 从用户粘贴的任意文本里把分享码挑出来（可能是裸码，也可能是 pobb.in 链接） */
export function extractCode(input) {
  const text = String(input || "").trim();
  if (!text) return { kind: "empty" };
  const link = text.match(/https?:\/\/(?:www\.)?(?:pobb\.in|pobbin\.cc)\/([A-Za-z0-9]{4,12})/i);
  if (link) return { kind: "short", code: link[1], host: link[1].length <= 10 ? new URL(text).hostname : "" };
  const long = text.match(/[A-Za-z0-9+\/=_-]{200,}/);
  if (long) return { kind: "export", code: long[0].replace(/[^A-Za-z0-9+\/=_-]/g, "") };
  if (/^[A-Za-z0-9]{4,12}$/.test(text)) return { kind: "short", code: text };
  return { kind: "unknown", sample: text.slice(0, 60) };
}

// ---------- 导出体解析 ----------

/** 极简 XML 遍历：只取节点名与属性，不依赖 DOMParser */
function* walkXml(xml) {
  const re = /<([A-Za-z][\w:-]*)((?:\s+[\w:-]+\s*=\s*"[^"]*")*)\s*\/?>/g;
  let m;
  while ((m = re.exec(xml))) {
    const attrs = {};
    const ar = /([\w:-]+)\s*=\s*"([^"]*)"/g;
    let a;
    while ((a = ar.exec(m[2]))) attrs[a[1]] = a[2];
    yield { tag: m[1], attrs };
  }
}

function parseXmlBuild(xml) {
  const build = { format: "PoB XML", mainSkill: "", ascendancies: [], items: [], notes: [], stats: {}, passives: [] };
  for (const { tag, attrs } of walkXml(xml)) {
    if (tag === "Stream") {
      if (attrs.title) build.title = attrs.title;
      if (attrs.class) build.className = attrs.class;
      if (attrs.ascendancy) build.ascendancies = attrs.ascendancy.split(",").map((s) => s.trim()).filter(Boolean);
      if (attrs.level) build.level = Number(attrs.level);
      if (attrs.abyssalJewelSlotCount) build.abyssJewels = Number(attrs.abyssalJewelSlotCount);
    }
    if (tag === "MainSkill" && attrs.spec) build.mainSkill = attrs.spec;
    if (tag === "Skill" && attrs.spec) (build.skills ||= []).push(attrs.spec);
    if (tag === "Infernalist" || tag === "Item") { if (attrs.name) build.items.push(attrs.name); }
    if (tag === "Gem") { if (attrs.name) build.gemNames = (build.gemNames || new Set()).add(attrs.name); }
    if (tag === "Node" && attrs.type === "SKILL" && attrs.sk) build.passives.push(Number(attrs.sk));
    if (tag === "Notes") build.notes.push(attrs.notes || "");
    if (tag === "Stats" || tag === "Stat") { /* 统计值由 PoB 运行时算出，导出里通常不含；见 resolveStats */ }
  }
  if (build.gemNames) build.gemNames = [...build.gemNames];
  build.rawPassiveCount = build.passives.length;
  return build;
}

function parseJsonBuild(obj) {
  const b = obj.build || obj;
  const out = {
    format: "PoB JSON",
    title: b.title || b.name || "",
    className: (b.mainGeneric && b.mainGeneric.baseTypeName) || b.className || b.class || "",
    level: Number(b.level || b.mainGeneric?.level || 0) || undefined,
    ascendancies: (b.mainGeneric?.ascendancyName ? [b.mainGeneric.ascendancyName] : b.ascendancyName ? [b.ascendancyName] : []),
    mainSkill: b.mainSkill?.skill || b.mainSkill || "",
    skills: Array.isArray(b.skills) ? b.skills.map((s) => s.skill || s).filter(Boolean) : [],
    passives: Array.isArray(b.tree?.skills) ? b.tree.skills.map((s) => (typeof s === "object" ? s.skill : s)).filter(Number.isFinite) : [],
    items: Array.isArray(obj.items || b.items) ? (obj.items || b.items).map((it) => it.name || it._name || (typeof it === "string" ? it : "")).filter(Boolean) : [],
    gemNames: Array.isArray(b.skills) ? [...new Set(b.skills.flatMap((s) => (s.supports || []).map((x) => x.name)).filter(Boolean))] : [],
    rawPassiveCount: 0,
    notes: b.notes ? [b.notes] : []
  };
  out.rawPassiveCount = out.passives.length;
  return out;
}

/**
 * 解码分享码 → 结构化构筑。
 * @param {string} code 裸导出码（非短链）
 * @param {{inflate?:function}} options
 */
export async function decodeExportCode(code, options = {}) {
  let bytes;
  try { bytes = base64ToBytes(code); } catch { return { ok: false, error: "分享码不是有效的 base64" }; }
  if (bytes.length < 8) return { ok: false, error: "分享码过短，可能被截断" };

  let text;
  try { text = await inflate(bytes, options.inflate); }
  catch (e) { return { ok: false, error: "解压失败：" + (e?.message || e) }; }

  const head = text.replace(/^\s+/, "");
  try {
    if (head.startsWith("{")) return { ok: true, build: parseJsonBuild(JSON.parse(head)) };
    if (head.startsWith("<") || head.startsWith("ï»¿")) return { ok: true, build: parseXmlBuild(text) };
    return { ok: false, error: "解压后不是可识别的 PoB 导出体（首字符：" + head.slice(0, 1) + "）" };
  } catch (e) {
    return { ok: false, error: "解析导出体失败：" + (e?.message || e) };
  }
}

/** 短码（pobb.in/xxxx）需要向 pobb.in 换取导出码，浏览器端会被 CORS 拦，故单列 */
export function shortCodeUrl(host, code) {
  return `https://${host || "pobb.in"}/api/v2/build/${code}/full`;
}
