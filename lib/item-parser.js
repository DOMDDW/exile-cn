// 物品文本解析：把游戏里 Ctrl+C 复制出来的装备文本（或 OCR 结果）解析成结构化对象。
//
// PoE1 复制文本格式（行序固定，段间用 -------- 分隔）：
//   """
//   Runic Turmoil Whorl          <- 名称（带引号=独特/已刻印）
//   Vaal Regalia                 <- 基底类型行（无数字）
//   Armoured Gloves              <- 可能存在的类型续行
//   --------                     <- 第一段=隐式词条
//   +265 to maximum Life         <- 之后=显式词条
//   --------
//   Enchantment...               <- 附魔段
//   """
// 中文客户端词条为中文，故全部判定同时支持中英。

import { AFFIXES } from "./affix-data.js";

const ZH_TO_EN_BASE = new Map(); // 基底名（中/英）→ bases.json 条目

export function buildBaseIndex(basesJson) {
  ZH_TO_EN_BASE.clear();
  for (const b of basesJson.bases || []) {
    if (b.zh) ZH_TO_EN_BASE.set(norm(b.zh), b);
    if (b.en) ZH_TO_EN_BASE.set(norm(b.en), b);
  }
  return basesJson;
}

const norm = (s) => String(s).toLowerCase().replace(/\s+/g, " ").trim();
const firstNumber = (line) => {
  const m = String(line).replace(/,/g, "").match(/(-?\d+(?:\.\d+)?)/);
  return m ? Number(m[1]) : null;
};

// 结构化标签行（非词条）
const STRUCT_RE = new RegExp(
  [
    "^(-{3,}|_{3,})$",
    "^(Sockets|连线|插槽|Socket)[:：]",
    "^(Item Level|物品等级)[:：]",
    "^(Quality|品质)[:：]",
    "^(Requires|要求|需要)",
    "^(Armour|Evasion|Energy Shield|Armour Rating|护甲值|闪避值|能量护盾|护甲)[:：]",
    "^(Stack Size|Height|叠加|高度)[:：]",
    "^(Corrupted|已腐化|已被腐化)",
    "^(Unidentified|未鉴定)",
    "^(Scourged)",
    "^(Implicits?[:：]?|隐式[:：]?)$",
    "^(Note[:：]|备注)",
    "^\\d+%?$"
  ].join("|"),
  "i"
);

const AFFIX_HINT_RE = /^[-+%~]|^(?:\+\d|增加|提高|减少|到|至|每|有|使|你的|Your|Increases?|Decreases?|Adds?|to )|[增加提高降低附加]{2}/i;

/**
 * 解析装备文本。
 * @param {string} text 游戏复制文本或 OCR 文本
 * @param {object} basesJson data/bases.json 内容（需先 buildBaseIndex）
 */
export function parseItemText(text, basesJson) {
  const warnings = [];
  let lines = String(text || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return { error: "内容为空，请先复制装备文本" };

  if (/^"""?$/.test(lines[0])) lines.shift();
  if (/^"""?$/.test(lines[lines.length - 1])) lines.pop();

  const rawName = lines[0] || "";
  let rarity = "normal";
  if (/^"|"$/.test(rawName)) rarity = "unique_or_imitated";
  else if (/^=+$/.test(rawName)) rarity = "unique";
  const nameLine = rawName.replace(/^"+|"+$/g, "").replace(/^=+|\\?={3,}$/g, "").trim();

  // 基底识别：整名 → 「·」分段 → 包含式模糊
  let base = null;
  if (basesJson) {
    const idx = ZH_TO_EN_BASE;
    const segs = nameLine.split(/[·・]/).map((s) => s.trim()).filter(Boolean);
    base = idx.get(norm(nameLine)) || null;
    if (!base) for (let i = segs.length - 1; i >= 0 && !base; i--) base = idx.get(norm(segs[i])) || null;
    if (!base) {
      const hay = norm(nameLine);
      base = (basesJson.bases || []).find((b) => (b.en && hay.includes(norm(b.en))) || (b.zh && hay.includes(norm(b.zh)))) || null;
    }
    if (!base) warnings.push("未认出装备基底，估价按通用基底计算");
  }

  const out = {
    name: nameLine, rarity, base,
    category: base ? base.category : "unknown",
    zhCategory: base ? base.zh_category : "未知",
    ilvl: null, quality: null, links: 0, socketCount: 0, socketColors: [], reqLevel: null,
    explicit: [], implicit: [], enchant: [], corrupted: false, unidentified: false, warnings
  };

  let seensplit = 0, skippedType = false;
  for (const line of lines.slice(1)) {
    if (/^-{3,}|^_{3,}$/.test(line)) { seensplit++; continue; }
    if (STRUCT_RE.test(line)) {
      let m;
      if ((m = line.match(/^(?:Sockets|连线|插槽)[:：]\s*(.*)$/i))) {
        const groups = m[1].split(/\s+/).filter(Boolean);
        const lens = groups.map((g) => (g.match(/[RGBWAD]/gi) || []).length);
        out.links = lens.length ? Math.max(...lens) : 0;
        out.socketColors = (m[1].match(/[RGBWAD]/gi) || []).map((c) => ({ R: "红", G: "绿", B: "蓝", W: "白", A: "混沌", D: "深渊" }[c.toUpperCase()] || c));
        out.socketCount = out.socketColors.length;
      } else if ((m = line.match(/^(?:Item Level|物品等级)[:：]\s*(\d+)/i))) out.ilvl = Number(m[1]);
      else if ((m = line.match(/^(?:Quality|品质)[:：]\s*\+?(\d+)/i))) out.quality = Number(m[1]);
      else if ((m = line.match(/^(?:Requires|要求|需要)[^\d]*(?:Level|等级)[^\d]*(\d+)/i))) out.reqLevel = Number(m[1]);
      else if (/^(Corrupted|已腐化|已被腐化)/i.test(line)) out.corrupted = true;
      else if (/^(Unidentified|未鉴定)/i.test(line)) { out.unidentified = true; warnings.push("装备未鉴定，估价仅供参考"); }
      continue;
    }
    // 名称后的基底类型行（不含数字、不含词缀线索）跳过一次
    if (!skippedType && seensplit === 0 && !/\d/.test(line) && !AFFIX_HINT_RE.test(line)) { skippedType = true; continue; }
    skippedType = true;

    const entry = { text: line, value: firstNumber(line), match: matchAffix(line) };
    if (/^(Enchantment|附魔)/i.test(line)) out.enchant.push(entry);
    else if (seensplit === 0) out.implicit.push(entry);
    else out.explicit.push(entry);
    if (!entry.match && !AFFIX_HINT_RE.test(line)) warnings.push("无法识别的词条行：" + line.slice(0, 30));
  }

  // 无分隔符（常见于 OCR 文本）：implicit 全部并入 explicit
  if (seensplit === 0 && out.implicit.length) { out.explicit.push(...out.implicit); out.implicit = []; }
  out.totalAffixCount = out.explicit.length + out.implicit.length + out.enchant.length;
  return out;
}

/** 词条 → 词缀表匹配（中英双语，取最长命中以区分 T1） */
export function matchAffix(line) {
  const hay = norm(line);
  let best = null, bestLen = 0;
  for (const a of AFFIXES) {
    for (const key of [a.zh, ...(a.zhAlt || []), a.en].filter(Boolean)) {
      const k = norm(key).replace(/[-_]$/, "");
      if (k.length >= 2 && hay.includes(k) && k.length > bestLen) { best = a; bestLen = k.length; }
    }
  }
  return best;
}
