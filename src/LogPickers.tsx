import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { invoke } from "@tauri-apps/api/core";
import { Glyph } from "./Glyph";
import { keyOf, type Filters, type RefItem } from "./logModel";

function useSavedList<T>(key: string, defaults: T[], valid: (item: unknown) => item is T) {
  const [items, setItems] = useState<T[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(key) ?? "null");
      return Array.isArray(saved) ? saved.filter(valid) : defaults;
    } catch {
      return defaults;
    }
  });
  function save(next: T[]) {
    setItems(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      // Preferences still work for this window when storage is unavailable.
    }
  }
  return [items, save] as const;
}

type Close = () => void;
function Picker({ label, value, clear, children }: {
  label: string; value: string; clear: Close; children: (close: Close) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ left: 0, top: 0 });
  const anchor = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const id = useId();
  function close() {
    setOpen(false);
    anchor.current?.focus({ preventScroll: true });
  }
  useLayoutEffect(() => {
    if (!open) return;
    function place() {
      if (!anchor.current || !panel.current) return;
      const rect = anchor.current.getBoundingClientRect();
      setPos({ left: Math.max(6, Math.min(rect.left, innerWidth - panel.current.offsetWidth - 6)), top: rect.bottom + 4 });
    }
    function outside(e: Event) {
      if (!(e.target instanceof Node) || panel.current?.contains(e.target) || anchor.current?.contains(e.target)) return;
      setOpen(false);
    }
    place();
    panel.current?.querySelector<HTMLElement>("button:enabled")?.focus({ preventScroll: true });
    window.addEventListener("resize", place);
    const bar = anchor.current?.closest(".logTools");
    bar?.addEventListener("scroll", place);
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    return () => {
      window.removeEventListener("resize", place);
      bar?.removeEventListener("scroll", place);
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
    };
  }, [open]);
  return (
    <div className="pickControl">
      <button className="pickTrigger" ref={anchor} aria-label={label + "筛选"} title={value ? label + " · " + value : label}
        aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)} onKeyDown={e => { if (e.key === "ArrowDown") { e.preventDefault(); setOpen(true); } }}>
        <span>{label}</span>{value && <b>{value}</b>}<Glyph name="down" />
      </button>
      {value && <button className="pickClear" aria-label={"清除" + label + "筛选"} onClick={() => { clear(); close(); }}>×</button>}
      {open && createPortal(
        <div id={id} className="pickPanel" role="dialog" aria-label={label + "选择器"} ref={panel} style={pos}
          onKeyDown={e => {
            if (e.key === "Escape") { e.preventDefault(); close(); return; }
            if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
            const options = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>("button:enabled:not(.starAction)"));
            if (!options.length) return;
            e.preventDefault();
            const active = options.indexOf(document.activeElement as HTMLButtonElement);
            const next = active < 0 ? (e.key === "ArrowDown" ? 0 : options.length - 1)
              : (active + (e.key === "ArrowDown" ? 1 : -1) + options.length) % options.length;
            options[next].focus();
          }}>{children(close)}</div>, document.body)}
    </div>
  );
}

function SearchHeader({ query, change, label, back }: {
  query: string; change: (s: string) => void; label: string; back: Close;
}) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { input.current?.focus(); }, []);
  return <div className="pickSearch">
    <button aria-label="返回选择菜单" onClick={back}><Glyph name="back" /></button>
    <input ref={input} aria-label={label} placeholder={label} value={query} onChange={e => change(e.target.value)} />
  </div>;
}

const defaults = ["HEAD", "local:main", "local:master", "remote:origin/main", "remote:origin/master"];
function refGroup(r: RefItem) {
  if (r.kind === "tag") return "标签";
  if (r.kind === "local") return "本地";
  return r.name.split("/")[0] + "/…";
}

function BranchMenu({ refs, selected, pick, favorites, save, error }: {
  refs: RefItem[]; selected: string; pick: (s: string) => void; favorites: string[];
  save: (ids: string[]) => void; error: string;
}) {
  const [group, setGroup] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(120);
  const options = useMemo(() => [
    { id: "HEAD", name: "HEAD", group: "" },
    ...refs.map(r => ({ id: keyOf(r), name: r.name, group: refGroup(r) })),
  ], [refs]);
  function row(o: typeof options[number]) {
    const star = favorites.includes(o.id);
    return <div key={o.id} className="pickRow">
      <button className={"starAction" + (star ? " starred" : "")} aria-label={(star ? "取消收藏 " : "收藏 ") + o.name}
        onClick={() => save(star ? favorites.filter(x => x !== o.id) : [...favorites, o.id])}>{star ? "★" : "☆"}</button>
      <button className="pickItem" aria-pressed={selected === o.id} title={o.name} onClick={() => pick(o.id)}>
        <span>{o.name}</span>{selected === o.id && <i>✓</i>}
      </button>
    </div>;
  }
  if (group !== null) {
    const needle = query.toLowerCase();
    const hits = options.filter(o => (!group || o.group === group) && o.name.toLowerCase().includes(needle));
    return <>
      <SearchHeader label={group ? "搜索" + group : "搜索分支或标签"} query={query} change={q => { setQuery(q); setLimit(120); }}
        back={() => { setGroup(null); setQuery(""); setLimit(120); }} />
      <div className="pickScroll">{hits.slice(0, limit).map(row)}
        {hits.length > limit && <button className="pickItem" onClick={() => setLimit(limit + 120)}>显示更多</button>}
        {!hits.length && <small>没有匹配的引用</small>}
      </div>
    </>;
  }
  const groups = [...new Set(options.map(o => o.group).filter(Boolean))];
  const starred = options.filter(o => favorites.includes(o.id));
  return <div className="pickScroll">
    <button className="pickItem" onClick={() => setGroup("")}>选择…</button>
    <button className="pickItem" aria-pressed={selected === "ALL"} onClick={() => pick("ALL")}>全部分支</button>
    {starred.length > 0 && <><div className="pickCaption">收藏夹</div>{starred.map(row)}</>}
    {groups.length > 0 && <div className="pickDivider" />}
    {groups.map(g => <button className="pickItem" key={g} onClick={() => setGroup(g)}>{g}<Glyph name="right" /></button>)}
    {error && <small role="alert">{error}</small>}
  </div>;
}
export function BranchPicker({ root, refs, selected, name, pick, error }: {
  root: string; refs: RefItem[]; selected: string; name: string; pick: (s: string) => void; error: string;
}) {
  const [favorites, save] = useSavedList("opengit.favorites:" + root, defaults, (s): s is string => typeof s === "string");
  return <Picker label="分支" value={selected === "ALL" ? "" : name} clear={() => pick("ALL")}>
    {close => <BranchMenu refs={refs} selected={selected} favorites={favorites} save={save} error={error}
      pick={id => { pick(id); close(); }} />}
  </Picker>;
}

type Author = { name: string; email: string };
type AuthorFilter = Pick<Filters, "author" | "authorEmail">;
function isAuthorFilter(item: unknown): item is AuthorFilter {
  return !!item && typeof item === "object" && "author" in item && typeof item.author === "string"
    && "authorEmail" in item && typeof item.authorEmail === "string";
}
function AuthorMenu({ email, recent, pick, load }: {
  email: string | null; recent: AuthorFilter[]; pick: (a: AuthorFilter) => void; load: () => Promise<Author[]>;
}) {
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState("");
  const [authors, setAuthors] = useState<Author[] | null>(null);
  const [error, setError] = useState("");
  const [limit, setLimit] = useState(120);
  useEffect(() => {
    if (!searching) return;
    let live = true;
    setError("");
    load().then(list => { if (live) setAuthors(list); }).catch(e => { if (live) setError(String(e)); });
    return () => { live = false; };
  }, [searching, load]);
  if (!searching) return <div className="pickScroll">
    <button className="pickItem" onClick={() => setSearching(true)}>选择…</button>
    <button className="pickItem" disabled={!email} title={email || "当前仓库未配置 user.email"}
      onClick={() => email && pick({ author: "我", authorEmail: email })}>我{!email && <small>未配置邮箱</small>}</button>
    {recent.length > 0 && <div className="pickCaption">最近</div>}
    {recent.map(a => <button className="pickItem" key={JSON.stringify(a)} title={a.authorEmail || a.author}
      onClick={() => pick(a)}><span>{a.author}</span><small>{a.authorEmail}</small></button>)}
  </div>;
  const needle = query.trim().toLowerCase();
  const hits = authors?.filter(a => (a.name + " " + a.email).toLowerCase().includes(needle)) ?? [];
  return <>
    <SearchHeader label="搜索姓名或邮箱" query={query} change={q => { setQuery(q); setLimit(120); }}
      back={() => setSearching(false)} />
    <div className="pickScroll">
      {error ? <small role="alert">{error}</small> : authors === null ? <small>读取仓库作者…</small> :
        !hits.length && <small>没有匹配的作者</small>}
      {hits.slice(0, limit).map(a => <button key={JSON.stringify(a)} className="pickItem" title={a.name + " <" + a.email + ">"}
        onClick={() => pick({ author: a.name || a.email, authorEmail: a.email })}><span>{a.name || a.email}</span><small>{a.email}</small></button>)}
      {hits.length > limit && <button className="pickItem" onClick={() => setLimit(limit + 120)}>显示更多</button>}
      {needle && <button className="pickItem" onClick={() => pick({ author: query.trim(), authorEmail: "" })}>
        <span>按文本筛选「{query.trim()}」</span>
      </button>}
    </div>
  </>;
}
export function AuthorPicker({ root, email, version, value, select }: {
  root: string; email: string | null; version: number; value: string; select: (a: AuthorFilter) => void;
}) {
  const [recent, save] = useSavedList("opengit.authors:" + root, [], isAuthorFilter);
  const load = useMemo(() => {
    let pending: Promise<Author[]> | undefined;
    return () => pending ??= invoke<Author[]>("log_authors", { root }).catch(e => { pending = undefined; throw e; });
  }, [root, version]);
  return <Picker label="用户" value={value} clear={() => select({ author: "", authorEmail: "" })}>
    {close => <AuthorMenu email={email} recent={recent} load={load} pick={a => {
      save([a, ...recent.filter(r => a.authorEmail ? r.authorEmail !== a.authorEmail : (r.author !== a.author || !!r.authorEmail))].slice(0, 8));
      select(a); close();
    }} />}
  </Picker>;
}
