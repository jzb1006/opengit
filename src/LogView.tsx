import { useEffect, useRef, useState, useMemo, useLayoutEffect, type ReactNode, type CSSProperties } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  Commit,
  RefItem,
  RefKind,
  keyOf,
  Filters,
  emptyFilters,
  dateText,
  layout,
  GraphRow,
} from "./logModel";
import { BranchPicker, AuthorPicker } from "./LogPickers";
import { CommitDetails } from "./CommitDetails";
import { Glyph, Tool } from "./Glyph";

const groups: [RefKind, string][] = [
  ["local", "本地"],
  ["remote", "远程"],
  ["tag", "标签"],
];
const ROW = 50;
function Graph({ row, width }: { row: GraphRow; width: number }) {
  const x = (n: number) => 9 + n * 10;
  return (
    <svg aria-hidden="true" width={width} height={ROW} className="laneGraph">
      {row.top.map((e, i) => (
        <path key={"t" + i} d={`M${x(e.from)} 0 L${x(e.to)} 25`} stroke={e.color} />
      ))}
      {row.bottom.map((e, i) => (
        <path
          key={"b" + i}
          d={`M${x(e.from)} 25 C${x(e.from)} 37 ${x(e.to)} 39 ${x(e.to)} 50`}
          stroke={e.color}
        />
      ))}
      <circle cx={x(row.lane)} cy="25" r="3.6" fill={row.color} stroke="white" strokeWidth=".9" />
    </svg>
  );
}
function FilterBox({
  label,
  value,
  setValue,
}: {
  label: string;
  value: string;
  setValue: (x: string) => void;
}) {
  return (
    <label className={"filterBox" + (value ? " inUse" : "")}>
      <span>{label}</span>
      <input
        aria-label={label + "筛选"}
        placeholder={label}
        value={value}
        onChange={(e) => setValue(e.target.value)}
      />
    </label>
  );
}
type Props = {
  root: string;
  head: string | null;
  branch: string;
  email: string | null;
  version: number;
  navigation: ReactNode;
};
export function LogView({ root, head, branch, email, version, navigation }: Props) {
  const [refs, setRefs] = useState<RefItem[]>([]),
    [refError, setRefError] = useState("");
  const [picked, setPicked] = useState(branch.startsWith("分离 HEAD · ") ? "HEAD" : "local:" + branch),
    [refText, setRefText] = useState(""),
    [refLimit, setRefLimit] = useState(180);
  const [fold, setFold] = useState<Record<RefKind, boolean>>({
    local: false,
    remote: true,
    tag: false,
  });
  const [draft, setDraft] = useState<Filters>(emptyFilters),
    [filters, setFilters] = useState<Filters>(emptyFilters),
    [wanted, setWanted] = useState<string | null>(null);
  const [data, setData] = useState<{ rows: Commit[]; more: boolean }>({ rows: [], more: false }),
    [pending, setPending] = useState(false),
    [fault, setFault] = useState(""),
    [moreBusy, setMoreBusy] = useState(false);
  const [side, setSide] = useState(true),
    [info, setInfo] = useState(false);
  const box = useRef<HTMLDivElement>(null),
    search = useRef<HTMLInputElement>(null);
  const [scroll, setScroll] = useState(0),
    [viewHeight, setViewHeight] = useState(650);
  const ref = refs.find((r) => keyOf(r) === picked);
  const tip = picked === "ALL" ? "ALL" : picked === "HEAD" || picked === "local:" + branch ? head : ref?.tip ?? null;
  const name = picked === "ALL" ? "全部分支" : picked === "HEAD" ? "HEAD" : ref?.name ?? branch;
  const epoch = useRef(0),
    pageLock = useRef(false);
  const lastBranch = useRef(branch);
  useEffect(() => {
    const previous = lastBranch.current;
    lastBranch.current = branch;
    if (previous !== branch) setPicked(key => key === "local:" + previous ? "local:" + branch : key);
  }, [branch]);
  useEffect(() => {
    let live = true;
    setRefError("");
    invoke<RefItem[]>("log_refs", { root })
      .then((items) => {
        if (live) {
          setRefs(items);
          setPicked(current => current === "ALL" || current === "HEAD" || items.some(r => keyOf(r) === current)
            ? current : "HEAD");
        }
      })
      .catch((e) => {
        if (live) setRefError(String(e));
      });
    return () => {
      live = false;
    };
  }, [root, version]);
  useEffect(() => {
    const t = window.setTimeout(() => setFilters(draft), 200);
    return () => clearTimeout(t);
  }, [draft]);
  const previousScope = useRef("");
  const loadedTip = useRef<string | null>(null);
  const latest = useRef({ data, wanted, info });
  latest.current = { data, wanted, info };
  const restoreOffset = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (restoreOffset.current === null || !box.current) return;
    box.current.scrollTop = restoreOffset.current;
    setScroll(box.current.scrollTop);
    restoreOffset.current = null;
  }, [data]);
  useEffect(() => {
    const n = ++epoch.current;
    const scope = JSON.stringify([root, picked, filters]);
    const preserve = previousScope.current === scope && !!tip;
    previousScope.current = scope;
    pageLock.current = true;
    setMoreBusy(false);
    setFault("");
    if (!preserve) {
      setData({ rows: [], more: false });
      setInfo(false);
      setWanted(null);
      setScroll(0);
      if (box.current) box.current.scrollTop = 0;
    }
    setPending(Boolean(tip));
    async function reload() {
      if (!tip) return;
      const old = latest.current.data.rows;
      const readPage = (offset: number, query = filters) =>
        invoke<typeof data>("log_page", { root, tip, offset, filters: query });
      const next = await readPage(0);
      if (n !== epoch.current) return;
      if (preserve && tip !== "ALL" && tip === loadedTip.current && !filters.days && next.more
          && old.length >= next.rows.length && next.rows.every((r, i) => r.id === old[i].id) && latest.current.data.more) {
        return;
      }
      if (preserve && old.length) {
        const top = box.current?.scrollTop ?? 0;
        const anchor = old[Math.floor(top / ROW)]?.id;
        const keep = [anchor, latest.current.wanted].filter((id): id is string => !!id);
        let stillReachable: string[] | undefined;
        while (next.more) {
          if (next.rows.length >= old.length) {
            const missing = keep.filter(id => !next.rows.some(c => c.id === id));
            if (!missing.length) break;
            // A rewritten branch may have dropped the reviewed commit. Check before paging further.
            if (!stillReachable) {
              stillReachable = [];
              for (const id of missing) {
                const match = await readPage(0, { ...filters, text: id, regex: false, author: "", authorEmail: "" });
                if (n !== epoch.current) return;
                if (match.rows.some(c => c.id === id)) stillReachable.push(id);
              }
            }
            if (!missing.some(id => stillReachable!.includes(id))) break;
          }
          const page = await readPage(next.rows.length);
          if (n !== epoch.current) return;
          next.rows.push(...page.rows);
          next.more = page.more && !!page.rows.length;
        }
        const offset = box.current?.scrollTop ?? 0;
        const topRow = old[Math.floor(offset / ROW)]?.id;
        const index = next.rows.findIndex(c => c.id === topRow);
        restoreOffset.current = index >= 0 ? index * ROW + offset % ROW : offset;
        const selection = latest.current.wanted;
        if (selection && !next.rows.some(c => c.id === selection)) { setInfo(false); setWanted(null); }
      }
      loadedTip.current = tip;
      setData(next);
    }
    reload().catch(e => { if (n === epoch.current) setFault(String(e)); }).finally(() => {
      if (n === epoch.current) { setPending(false); pageLock.current = false; }
    });
    return () => { epoch.current++; };
  }, [root, picked, tip, filters, version]);
  async function more() {
    if (!tip || pageLock.current || !data.more) return;
    pageLock.current = true;
    setMoreBusy(true);
    const n = epoch.current;
    try {
      const d = await invoke<{ rows: Commit[]; more: boolean }>("log_page", {
        root,
        tip,
        offset: data.rows.length,
        filters,
      });
      if (n === epoch.current) {
        setFault("");
        setData((p) => ({ rows: [...p.rows, ...d.rows], more: d.more }));
      }
    } catch (e) {
      if (n === epoch.current) setFault(String(e));
    } finally {
      if (n === epoch.current) {
        pageLock.current = false;
        setMoreBusy(false);
      }
    }
  }
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setViewHeight(el.clientHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const filtered = !!(filters.text || filters.author || filters.path || filters.days);
  const graph = useMemo(() => layout(data.rows, filtered), [data.rows, filtered]);
  const rowWidth = useMemo(
    () =>
      Math.max(
        29,
        Math.min(
          110,
          graph.reduce((v, r) => Math.max(v, 10 * r.width + 10), 0)
        )
      ),
    [graph]
  );
  const decorations = useMemo(() => {
    const m = new Map<string, RefItem[]>();
    for (const r of refs) {
      const a = m.get(r.tip);
      if (a) a.push(r);
      else m.set(r.tip, [r]);
    }
    const rank = { remote: 0, local: 1, tag: 2 };
    for (const items of m.values()) items.sort((a, b) => rank[a.kind] - rank[b.kind]);
    return m;
  }, [refs]);
  const selected = Math.max(0, data.rows.findIndex(commit => commit.id === wanted));
  const activeCommit = info ? data.rows[selected] : undefined;
  const start = Math.min(data.rows.length, Math.max(0, Math.floor(scroll / ROW) - 5));
  const end = Math.min(data.rows.length, Math.ceil((scroll + viewHeight) / ROW) + 5);
  function closeDetails() {
    setInfo(false);
    box.current?.focus({ preventScroll: true });
  }
  useEffect(() => {
    if (!info) return;
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape" && !event.defaultPrevented) {
        event.preventDefault();
        closeDetails();
      }
    }
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [info]);
  const focusRow = useRef(false);
  useLayoutEffect(() => {
    if (!focusRow.current || !box.current) return;
    focusRow.current = false;
    const el = box.current;
    const top = selected * ROW;
    if (top < el.scrollTop || top + ROW > el.scrollTop + el.clientHeight) el.scrollTop = top;
    el.focus({ preventScroll: true });
  }, [selected, info]);
  function pick(k: string) {
    setPicked(k);
    setInfo(false);
    const target = refs.find(r => keyOf(r) === k);
    if (target) setFold(prev => ({ ...prev, [target.kind]: false }));
    setWanted(null);
  }
  function filter<K extends keyof Filters>(k: K, value: Filters[K]) {
    setDraft((p) => ({ ...p, [k]: value }));
  }
  function keyMove(e: React.KeyboardEvent) {
    if ((e.key === "Enter" || e.key === " ") && e.target === box.current && data.rows.length) {
      e.preventDefault();
      setWanted(data.rows[selected].id);
      setInfo(true);
      return;
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const next = Math.max(0, Math.min(data.rows.length - 1, selected + (e.key === "ArrowDown" ? 1 : -1)));
    if (!data.rows[next] || next === selected) return;
    focusRow.current = true;
    setWanted(data.rows[next].id);
  }
  function row(index: number) {
    const c = data.rows[index];
    const labels = decorations.get(c.id) ?? [];
    const first = labels[0];
    const atHead = head === c.id;
    const count = labels.length + Number(atHead);
    const title = [...labels.map(r => r.name), ...(atHead ? ["HEAD"] : [])].join(" · ");
    const initials = Array.from(c.author.trim())[0]?.toUpperCase() || "·";
    return <div key={c.id} className="timelineItem">
      <div className="graphTrack">
        <Graph row={graph[index]} width={rowWidth} />
      </div>
      <div className="commitCard">
        <button className={"logRow commitGrid" + (selected === index ? " selected" : "")}
          aria-pressed={selected === index} title={c.subject + " · " + c.id} onClick={() => {
            box.current?.focus({ preventScroll: true });
            setWanted(c.id);
            setInfo(true);
          }}>
          <code className="shortId">{c.id.slice(0, 8)}</code>
          <span className="summaryCell">
            <span className="subject">{c.subject || "（无标题）"}</span>
            {count > 0 && <span className={"rowRef ref-" + (first?.kind ?? "head")} title={title} aria-label={title}>
              <Glyph name={first?.kind === "remote" ? "refPair" : "tag"} />
              <span className="refName">{first?.name ?? "HEAD"}</span>
              {count > 1 && <small>+{count - 1}</small>}
            </span>}
          </span>
          <span className="authorCell">
            <i className={"avatar tint" + ((c.author.codePointAt(0) ?? 0) % 5)}>{initials}</i>
            <strong>{c.author}</strong>
          </span>
          <time title={dateText(c.time)}>{dateText(c.time).split(" ")[0]}</time>
          <Glyph name="right" />
        </button>
      </div>
    </div>;
  }
  return (
    <>
      <aside className="repoSidebar">
        {navigation}
        {side && <section className="refPane" aria-label="分支与标签">
          <h2>分支与标签</h2>
          <label className="refSearch">
            <Glyph name="search" />
            <input
              aria-label="查找分支或标签"
              placeholder="查找分支或标签"
              value={refText}
              onChange={(e) => {
                setRefText(e.target.value);
                setRefLimit(180);
              }}
            />
          </label>
          <div className="refScroll">
            <button
              className={"headRef" + (picked === "HEAD" ? " chosen" : "")}
              onClick={() => pick("HEAD")}
            >
              HEAD（当前分支）
            </button>
            {refError && <p role="alert">{refError}</p>}
            {groups.map(([kind, label]) => {
              const hits = refs.filter(
                (r) => r.kind === kind && r.name.toLowerCase().includes(refText.toLowerCase())
              );
              const shut = !refText && fold[kind];
              return (
                <section key={kind}>
                  <button
                    className="refGroup"
                    aria-expanded={!shut}
                    onClick={() => setFold((p) => ({ ...p, [kind]: !p[kind] }))}
                  >
                    <Glyph name={shut ? "right" : "down"} />
                    {label}
                  </button>
                  {!shut && (
                    <>
                      {hits.slice(0, refLimit).map((r) => (
                        <button
                          key={r.name}
                          aria-pressed={picked === keyOf(r)}
                          className={"refItem" + (picked === keyOf(r) ? " chosen" : "")}
                          onClick={() => pick(keyOf(r))}
                          title={r.name}
                        >
                          <i className={kind === "local" && r.name === branch ? "headTag" : kind}>
                            <Glyph
                              name={
                                kind === "tag" || (kind === "local" && r.name === branch)
                                  ? "tag"
                                  : "branch"
                              }
                            />
                          </i>
                          <span>{r.name}</span>
                        </button>
                      ))}
                      {!hits.length && (
                        <small className="emptyRef">
                          无{label}
                          {kind === "tag" ? "" : "分支"}
                        </small>
                      )}
                      {hits.length > refLimit && (
                        <button className="more" onClick={() => setRefLimit((n) => n + 180)}>
                          显示更多
                        </button>
                      )}
                    </>
                  )}
                </section>
              );
            })}
          </div>
        </section>}
      </aside>
      <section className="page logPane" style={{ "--graph-width": rowWidth + "px", "--row-height": ROW + "px" } as CSSProperties}>
        <div className="pageHeading"><h1>提交记录</h1>
          <div className="viewActions">
            <Tool icon="panel" title="显示或隐藏引用栏" active={side} onClick={() => setSide(!side)} />
            <Tool icon="eye" title="显示或隐藏提交详情" active={!!activeCommit} onClick={() => { if (info) closeDetails(); else if (data.rows[selected]) { setWanted(data.rows[selected].id); setInfo(true); } }} />
          </div>
        </div>
        <div className="logTools">
          <BranchPicker root={root} refs={refs} name={name} selected={picked} error={refError} pick={pick} />
          <label className="textQuery">
            <Glyph name="search" />
            <input
              ref={search}
              value={draft.text}
              placeholder="搜索提交说明或哈希"
              aria-label="文本或哈希"
              onChange={(e) => filter("text", e.target.value)}
            />
            <button
              type="button"
              aria-label="正则表达式"
              aria-pressed={draft.regex}
              className={draft.regex ? "on" : ""}
              onClick={() => filter("regex", !draft.regex)}
            >
              .*
            </button>
            <button
              type="button"
              aria-label="区分大小写"
              aria-pressed={draft.matchCase}
              className={draft.matchCase ? "on" : ""}
              onClick={() => filter("matchCase", !draft.matchCase)}
            >
              Cc
            </button>
          </label>
          <AuthorPicker root={root} email={email} version={version} value={draft.author}
            select={author => setDraft(previous => ({ ...previous, ...author }))} />
          <select
            className={draft.days ? "inUse" : ""}
            aria-label="日期筛选"
            value={draft.days}
            onChange={(e) => filter("days", +e.target.value)}
          >
            <option value={0}>日期</option>
            <option value={7}>7 天内</option>
            <option value={30}>30 天内</option>
            <option value={365}>一年内</option>
          </select>
          <FilterBox label="路径" value={draft.path} setValue={(v) => filter("path", v)} />
          {filtered && (
            <button className="clearFilters" onClick={() => setDraft(emptyFilters)}>
              清除
            </button>
          )}

        </div>
        <div className="columnHead commitGrid" aria-hidden="true">
          <span>提交</span><span>提交说明</span><span>作者</span><span>日期</span><span />
        </div>
        <div
          className="logScroll"
          ref={box}
          tabIndex={0}
          aria-label="提交列表"
          onKeyDown={keyMove}
          onScroll={(e) => setScroll(e.currentTarget.scrollTop)}
        >
          {fault && <p role="alert">{fault}</p>}
          {!data.rows.length && !fault && (
            <p className="emptyLine">
              {pending ? "读取提交…" : filtered ? "没有匹配的提交" : "暂无提交"}
            </p>
          )}
          <div aria-hidden="true" style={{ height: start * ROW }} />
          {data.rows.slice(start, end).map((_, i) => row(start + i))}
          <div aria-hidden="true" style={{ height: (data.rows.length - end) * ROW }} />
          {data.more && (
            <button className="more" disabled={moreBusy} onClick={() => void more()}>
              {moreBusy ? "读取中…" : "加载更早的提交"}
            </button>
          )}
        </div>
      </section>
      {activeCommit && <CommitDetails key={activeCommit.id} root={root} commit={activeCommit}
        refs={decorations.get(activeCommit.id) ?? []} head={head} onClose={closeDetails} />}
    </>
  );
}
