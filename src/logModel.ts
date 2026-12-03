export type RefKind = "local" | "remote" | "tag";
export type RefItem = { name: string; tip: string; kind: RefKind };
export const keyOf = (r: RefItem) => r.kind + ":" + r.name;
export type Commit = {
  id: string;
  parents: string[];
  subject: string;
  author: string;
  time: number;
};
export type ChangedFile = { status: string; path: string; old: string | null };
export type Detail = { body: string; email: string; parent: string | null; files: ChangedFile[] };
export type Filters = {
  text: string;
  regex: boolean;
  matchCase: boolean;
  author: string;
  authorEmail: string;
  days: number;
  path: string;
};
export const emptyFilters: Filters = {
  text: "",
  regex: false,
  matchCase: false,
  author: "",
  authorEmail: "",
  days: 0,
  path: "",
};
export const colors = ["#259b80", "#d16b78", "#6488cf", "#a982bc", "#b58839", "#628a54"];
type Lane = { id: string; color: string };
type Edge = { from: number; to: number; color: string };
export type GraphRow = { lane: number; color: string; top: Edge[]; bottom: Edge[]; width: number };
// A lane tracks a pending parent. Joining an occupied lane draws the merge edge
// to that parent instead of duplicating it in the next row.
export function layout(rows: Commit[], filtered: boolean): GraphRow[] {
  let pending: Lane[] = [];
  let sequence = 0;
  const laneFor = (id: string) => ({ id, color: colors[sequence++ % colors.length] });
  return rows.map((commit) => {
    if (filtered) return { lane: 0, color: colors[0], top: [], bottom: [], width: 1 };
    const before = pending.slice();
    let lane = pending.findIndex((l) => l.id === commit.id);
    if (lane < 0) {
      lane = pending.length;
      pending.push(laneFor(commit.id));
    }
    const current = pending[lane];
    const top = before.map((v, i) => ({ from: i, to: i, color: v.color }));
    const after = pending.filter((_, i) => i !== lane);
    commit.parents.forEach((id, i) => {
      if (!after.some((l) => l.id === id))
        after.splice(
          Math.min(lane + i, after.length),
          0,
          i === 0 ? { id, color: current.color } : laneFor(id)
        );
    });
    const bottom: Edge[] = [];
    pending.forEach((l, i) => {
      if (i !== lane)
        bottom.push({ from: i, to: after.findIndex((v) => v.id === l.id), color: l.color });
    });
    commit.parents.forEach((id, i) => {
      const at = after.findIndex((l) => l.id === id);
      bottom.push({ from: lane, to: at, color: i === 0 ? current.color : after[at].color });
    });
    pending = after;
    return {
      lane,
      color: current.color,
      top,
      bottom,
      width: Math.max(before.length, after.length, lane + 1),
    };
  });
}
export type Folder = {
  name: string;
  path: string;
  children: Map<string, Folder>;
  files: ChangedFile[];
  count: number;
};
export function fileTree(files: ChangedFile[]): Folder {
  const folder = (name: string, path: string): Folder => ({
    name,
    path,
    children: new Map(),
    files: [],
    count: 0,
  });
  const root = folder("", "");
  for (const f of files) {
    const parts = f.path.split("/");
    let dir = root;
    dir.count++;
    for (const name of parts.slice(0, -1)) {
      let next = dir.children.get(name);
      if (!next) {
        next = folder(name, dir.path + name + "/");
        dir.children.set(name, next);
      }
      dir = next;
      dir.count++;
    }
    dir.files.push(f);
  }
  return root;
}
export function dateText(time: number) {
  const d = new Date(time * 1000);
  return (
    d.getFullYear() +
    "/" +
    String(d.getMonth() + 1).padStart(2, "0") +
    "/" +
    String(d.getDate()).padStart(2, "0") +
    " " +
    String(d.getHours()).padStart(2, "0") +
    ":" +
    String(d.getMinutes()).padStart(2, "0")
  );
}
