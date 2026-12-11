// 词缀参考表（离线示例）。zh 为词条核心描述，zhAlt 为游戏内常见中文写法变体，chaos 为示例单价占位值。
// 真实数值需接入行情源后覆盖，见 README 第 5 节。
export const AFFIXES = [
  { id: "life_", en: "to maximum Life", zh: "到最大生命值", zhAlt: ["最大生命值", "最大生命"], prefix: true, chaos: 0.9, tier: 1, note: "生命类前缀，按数值分档" },
  { id: "res_all_", en: "to all Elemental Resistances", zh: "到全部元素抗性", zhAlt: ["全部元素抗性", "所有元素抗性"], prefix: true, chaos: 12, tier: 1 },
  { id: "res_fire_", en: "to Fire Resistance", zh: "到火焰抗性", zhAlt: ["火焰抗性"], prefix: true, chaos: 1.2, tier: 2 },
  { id: "res_cold_", en: "to Cold Resistance", zh: "到冰冷抗性", zhAlt: ["冰冷抗性"], prefix: true, chaos: 1.2, tier: 2 },
  { id: "res_light_", en: "to Lightning Resistance", zh: "到闪电抗性", zhAlt: ["闪电抗性"], prefix: true, chaos: 1.5, tier: 2 },
  { id: "chaos_res_", en: "to Chaos Resistance", zh: "到混沌抗性", zhAlt: ["混沌抗性"], prefix: true, chaos: 6, tier: 1 },
  { id: "armour_", en: "to Armour", zh: "到护甲值", zhAlt: ["护甲值"], prefix: true, chaos: 0.5, tier: 3 },
  { id: "evasion_", en: "to Evasion Rating", zh: "到闪避值", zhAlt: ["闪避值"], prefix: true, chaos: 0.5, tier: 3 },
  { id: "es_", en: "to maximum Energy Shield", zh: "到最大能量护盾", zhAlt: ["最大能量护盾", "能量护盾"], prefix: true, chaos: 1.1, tier: 2 },
  { id: "attack_speed_", en: "increased Attack Speed", zh: "攻击速度", prefix: true, chaos: 3, tier: 1 },
  { id: "cast_speed_", en: "increased Cast Speed", zh: "施放速度", prefix: true, chaos: 3.5, tier: 1 },
  { id: "cast_speed_greater", en: "significantly increased Cast Speed", zh: "显著提高施放速度", zhAlt: ["极大级施放速度", "大幅提高施放速度"], prefix: true, chaos: 40, tier: 1, note: "T1 法系核心词缀" },
  { id: "spell_dmg", en: "Spell Damage", zh: "法术伤害", prefix: true, chaos: 2.2, tier: 1 },
  { id: "spell_dmg_greater", en: "Significantly increased Spell Damage", zh: "显著提高法术伤害", prefix: true, chaos: 30, tier: 1 },
  { id: "ele_dmg", en: "to Elemental Damage", zh: "到元素伤害", zhAlt: ["元素伤害"], prefix: true, chaos: 1.6, tier: 2 },
  { id: "proj_dmg", en: "Damage with Projectile Attacks", zh: "投射物攻击伤害", prefix: true, chaos: 2.5, tier: 2 },
  { id: "minion_dmg", en: "to minimum and maximum Damage", zh: "到最小和最大伤害", zhAlt: ["最小和最大伤害"], prefix: true, chaos: 1.4, tier: 3 },
  { id: "movement_speed_", en: "to Movement Speed", zh: "移动速度", zhAlt: ["移动速度"], suffix: true, chaos: 22, tier: 1 },
  { id: "atk_speed_suffix", en: "to Attack Speed", zh: "攻击速度提高", suffix: true, chaos: 2.8, tier: 2 },
  { id: "proj_speed_", en: "to Projectile Speed", zh: "投射物速度", prefix: true, chaos: 0.8, tier: 3 },
  { id: "crit_multi_", en: "to Critical Multiplier Bonus", zh: "暴击加成", zhAlt: ["暴击加成", "暴击倍率"], suffix: true, chaos: 1.8, tier: 2 },
  { id: "crit_chance_", en: "to Critical Strike Chance", zh: "暴击率", zhAlt: ["暴击率", "暴击几率"], suffix: true, chaos: 1.2, tier: 3 },
  { id: "mana_", en: "to maximum Mana", zh: "最大魔力值", zhAlt: ["最大魔力"], suffix: true, chaos: 0.7, tier: 3 },
  { id: "mana_regen_", en: "of Mana Regeneration per second", zh: "每秒魔力回复", zhAlt: ["魔力回复"], suffix: true, chaos: 1.5, tier: 3 },
  { id: "life_recov_rate", en: "to Life and Mana Recovery Rate", zh: "生命与魔力回复速率", zhAlt: ["回复速率"], suffix: true, chaos: 18, tier: 1 },
  { id: "stun_res_", en: "to Stun Threshold", zh: "眩晕阈值", zhAlt: ["眩晕阈值", "晕厥阈值"], suffix: true, chaos: 1.0, tier: 3 },
  { id: "area_", en: "of Area of Effect", zh: "范围效果", zhAlt: ["范围效果"], suffix: true, chaos: 4, tier: 2 },
  { id: "duration_", en: "of Effect Duration", zh: "持续时间", zhAlt: ["持续时间"], suffix: true, chaos: 1.3, tier: 3 },
  { id: "physical_dmg_", en: "adds Physical Damage", zh: "附加物理伤害", zhAlt: ["物理伤害"], prefix: true, chaos: 2.0, tier: 2 },
  { id: "chaos_dmg_", en: "adds Chaos Damage", zh: "附加混沌伤害", zhAlt: ["混沌伤害"], prefix: true, chaos: 2.4, tier: 2 },
  { id: "light_dmg_", en: "adds Lightning Damage", zh: "附加闪电伤害", zhAlt: ["闪电伤害"], prefix: true, chaos: 1.9, tier: 2 },
  { id: "accuracy_", en: "to Accuracy Rating", zh: "命中值", zhAlt: ["命中值", "精准"], prefix: true, chaos: 0.3, tier: 4 },
  { id: "str_dex_", en: "to Strength and Dexterity", zh: "力量和敏捷", zhAlt: ["力量与敏捷"], suffix: true, chaos: 1.1, tier: 3 },
  { id: "int_all_", en: "to all Attributes", zh: "全部属性", zhAlt: ["所有属性", "全部属性"], suffix: true, chaos: 2.6, tier: 2 },
  { id: "defences_global", en: "increased Global Defences", zh: "全局防御", zhAlt: ["防御"], prefix: true, chaos: 1.5, tier: 3 }
];

// 连线价值（示例占位）：PoE1 中六连是价值分水岭
export const LINK_VALUE = {
  0: 0, 1: 0, 2: 0, 3: 0.4, 4: 3, 5: 25, 6: 130
};

export const FRAGMENT_KEYWORDS = [
  ["simulacrum|幻影", "幻影"],
  ["breach|裂痕", "裂痕"],
  ["harbinger|预言", "预言"],
  ["blight|丰饶", "丰饶"],
  ["delirium|谵妄", "谵妄"],
  ["ultimatum|决意", "决意"],
  ["expedition|探险", "探险"],
  ["anomaly|异象", "异象"],
  ["map|地图", "地图"]
];
