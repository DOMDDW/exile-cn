// 本地持久化：构筑、装备收藏、最近查价记录，全部存 localStorage，不上传。

const K = { builds: "eccn:builds:v1", watch: "eccn:watch:v1", recent: "eccn:recent:v1", settings: "eccn:settings:v1" };

function read(key, fallback) {
  try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; } catch { return fallback; }
}
function write(key, val) { try { localStorage.setItem(key, JSON.stringify(val)); } catch { /* 配额满 */ } }

export const store = {
  builds: {
    all: () => read(K.builds, []),
    save(build) {
      const list = read(K.builds, []);
      const i = list.findIndex((b) => b.id === build.id);
      build.updatedAt = Date.now();
      if (i >= 0) list[i] = build; else { build.id = build.id || "b" + Date.now(); list.unshift(build); }
      write(K.builds, list.slice(0, 60));
      return build;
    },
    remove(id) { write(K.builds, read(K.builds, []).filter((b) => b.id !== id)); },
    get(id) { return read(K.builds, []).find((b) => b.id === id) || null; }
  },
  watch: {
    all: () => read(K.watch, []),
    toggle(item) {
      const list = read(K.watch, []);
      const key = item.name || (item.base && (item.base.zh || item.base.en));
      const i = list.findIndex((x) => x.key === key);
      if (i >= 0) list.splice(i, 1); else list.unshift({ key, item, addedAt: Date.now() });
      write(K.watch, list.slice(0, 40));
      return list;
    },
    has(item) {
      const key = item.name || (item.base && (item.base.zh || item.base.en));
      return read(K.watch, []).some((x) => x.key === key);
    }
  },
  recent: {
    all: () => read(K.recent, []),
    push(entry) {
      const list = read(K.recent, []);
      list.unshift({ ...entry, at: Date.now() });
      write(K.recent, list.slice(0, 30));
    }
  }
};
