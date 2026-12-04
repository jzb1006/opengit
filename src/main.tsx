import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import "./style.css";
import "./log.css";
import { RecentProjects } from "./RecentProjects";
import { BranchDialog } from "./BranchDialog";
import { LogView } from "./LogView";
import { AnalyticsView } from "./AnalyticsView";
import { PatchView, type Preview } from "./PatchView";
import { Glyph } from "./Glyph";

type Side = "staged" | "worktree";
type Kind = "added" | "modified" | "deleted" | "renamed" | "untracked" | "conflicted";
type FileRow = {
  path: string;
  staged: Kind | null;
  unstaged: Kind | null;
  renamedFrom: string | null;
};
type Tracking = { name: string; counts: [number, number] | null };
type Repo = { reference: string | null; indexToken: string | null; tracking: Tracking | null; root: string; branch: string; email: string | null; head: string | null; files: FileRow[] };
type Choice = { file: FileRow; side: Side };
type Action = "stage" | "unstage" | "commit" | "fetch" | "pull" | "push";
const labels: Record<Kind, string> = {
  added: "新增",
  modified: "修改",
  deleted: "删除",
  renamed: "重命名",
  untracked: "未跟踪",
  conflicted: "冲突",
};
const marks: Record<Kind, string> = {
  added: "A",
  modified: "M",
  deleted: "D",
  renamed: "R",
  untracked: "?",
  conflicted: "!",
};
const actions: Record<Action, string> = {
  stage: "暂存",
  unstage: "取消暂存",
  commit: "提交",
  fetch: "获取",
  pull: "拉取",
  push: "推送",
};
const operations = { ...actions, open: "打开仓库", refresh: "刷新", branch: "切换分支" };
type Operation = keyof typeof operations;
const recentKey = "opengit.recent.v1";
const base = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() || path;
const recentLimit = 20;
function readRecent(fallback: string[] = []): string[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(recentKey) || "[]");
    return Array.isArray(list)
      ? [...new Set(list.filter((p): p is string => typeof p === "string" && p.trim().length > 0))].slice(0, recentLimit)
      : [];
  } catch {
    return fallback;
  }
}
function Mark() {
  return (
    <span className="mark" aria-hidden="true">
      <i />
      <b />
      <em />
    </span>
  );
}
function App() {
  const [repo, setRepo] = useState<Repo | null>(null);
  const [recent, setRecent] = useState<string[]>(() => readRecent());
  const recentPaths = useRef(recent);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [errors, setErrors] = useState<Partial<Record<Operation, string>>>({});
  function reportError(operation: Operation, cause: unknown) {
    const message = String(cause);
    setErrors(previous => ({ ...previous, [operation]: message }));
    record(message);
  }
  function clearError(operation: Operation) {
    setErrors(previous => {
      if (!(operation in previous)) return previous;
      const next = { ...previous };
      delete next[operation];
      return next;
    });
  }
  const [notice, setNotice] = useState("");
  const [tab, setTab] = useState<"files" | "history" | "analytics" | "console">("history");
  const [analyticsOpened, setAnalyticsOpened] = useState(false);
  const [events, setEvents] = useState<{ time: string; note: string }[]>([]);
  function record(note: string) {
    setEvents((items) => [{ time: new Date().toLocaleTimeString(), note }, ...items].slice(0, 100));
  }
  const [choice, setChoice] = useState<Choice | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewError, setPreviewError] = useState("");
  const [message, setMessage] = useState("");
  const [confirmation, setConfirmation] = useState<{ action: Action; repo: Repo } | null>(null);
  const confirm = confirmation?.action;
  function setConfirm(action: Action | null) { setConfirmation(action && repo ? { action, repo } : null); }
  const [branchDialog, setBranchDialog] = useState<Repo | null>(null);
  const [focusRequest, setFocusRequest] = useState(0);
  const handledFocus = useRef(0);
  const [filter, setFilter] = useState("");
  const [limit, setLimit] = useState(120);
  const [version, setVersion] = useState(0);
  const root = repo?.root;
  async function run(operation: Operation, task: () => Promise<unknown>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    if (operation !== "refresh") setNotice("");
    try {
      await task();
    } catch (e) {
      reportError(operation, e);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  function saveRecent(paths: string[]) {
    recentPaths.current = paths;
    setRecent(paths);
    try { localStorage.setItem(recentKey, JSON.stringify(paths)); } catch { /* WebView storage is optional. */ }
  }
  useEffect(() => {
    function sync(e: StorageEvent) {
      if (e.key !== recentKey && e.key !== null) return;
      recentPaths.current = readRecent(recentPaths.current);
      setRecent(recentPaths.current);
    }
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);
  function openRecent(path: string) {
    void run("open", () => openProject(path, true));
  }
  async function openProject(path: string, fromHistory = false) {
    const opened = await read(path, false, fromHistory);
    clearError("open");
    saveRecent([opened, ...recentPaths.current.filter(p => p !== opened)].slice(0, recentLimit));
  }
  async function read(path: string, quiet = false, fromHistory = false) {
    const next = await invoke<Repo>("open_repo", { path });
    if (fromHistory && next.root !== path) throw new Error("该目录已不是原来的仓库，请重新选择仓库目录。");
    if (next.root !== root) {
      setErrors({});
      setNotice("");
      setChoice(null);
      setPreview(null);
      setEvents([]);
      setMessage("");
      setFilter("");
      setLimit(120);
      setTab("history");
      setAnalyticsOpened(false);
    } else {
      clearError("refresh");
      setChoice((previous) => {
        if (!previous || !("file" in previous)) return previous;
        const f = next.files.find((f) => f.path === previous.file.path);
        return f && (previous.side === "staged" ? f.staged : f.unstaged)
          ? { file: f, side: previous.side }
          : null;
      });
    }
    if (!quiet) record("读取工作区 · " + next.branch + " · " + next.files.length + " 个变更文件");
    setRepo(next);
    setVersion((v) => v + 1);
    return next.root;
  }
  useEffect(() => {
    let live = true;
    invoke<string | null>("launch_path")
      .then((path) => {
        if (live && path && !lock.current) void run("open", () => openProject(path));
      })
      .catch((e) => {
        if (live) reportError("open", e);
      });
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => {
    if (!root) return;
    let timer: number;
    function schedule() {
      clearTimeout(timer);
      if (document.visibilityState !== "hidden") timer = window.setTimeout(() => setFocusRequest(n => n + 1), 180);
    }
    window.addEventListener("focus", schedule);
    document.addEventListener("visibilitychange", schedule);
    return () => { clearTimeout(timer); window.removeEventListener("focus", schedule); document.removeEventListener("visibilitychange", schedule); };
  }, [root]);
  useEffect(() => {
    if (!root || busy || lock.current || handledFocus.current === focusRequest) return;
    handledFocus.current = focusRequest;
    void run("refresh", () => read(root, true));
  }, [focusRequest, busy, root]);
  function chooseRepo() {
    void run("open", async () => {
      const path = await invoke<string | null>("plugin:dialog|open", {
        options: { directory: true, multiple: false, title: "打开 Git 仓库" },
      });
      if (path) await openProject(path);
    });
  }
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (!(e.metaKey || e.ctrlKey) || confirm || branchDialog) return;
      if (e.key.toLowerCase() === "o") {
        e.preventDefault();
        chooseRepo();
      }
      if (e.key.toLowerCase() === "r" && root) {
        e.preventDefault();
        void run("refresh", () => read(root));
      }
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  useEffect(() => {
    setPreview(null);
    setPreviewError("");
    if (!root || !choice) return;
    let current = true;
    const result = invoke<Preview>("inspect_file", {
      root,
      path: choice.file.path,
      side: choice.side,
      untracked: choice.file.unstaged === "untracked",
      old: choice.file.renamedFrom,
    });
    result
      .then((p) => {
        if (current) setPreview(p);
      })
      .catch((e) => {
        if (current) setPreviewError(String(e));
      });
    return () => {
      current = false;
    };
  }, [root, choice, version]);
  async function perform(action: Action, file?: FileRow) {
    if (!repo) return;
    const approved = confirmation?.repo ?? repo;
    setConfirm(null);
    await run(action, async () => {
      record("开始" + actions[action] + (file ? " · " + file.path : ""));
      const expected = { reference: approved.reference, head: approved.head };
      try {
        if (action === "commit") {
          await invoke("commit_reviewed", { root: approved.root, expected, token: approved.indexToken, message });
        } else {
          await invoke("change", { root: approved.root, expected, action, path: file?.path || "", old: file?.renamedFrom || null });
        }
      } catch (e) {
        await read(approved.root, true).catch(reason => record("刷新失败 · " + String(reason)));
        throw e;
      }
      clearError(action);
      record(actions[action] + "完成");
      if (action === "commit") setMessage("");
      try {
        await read(repo.root);
        setNotice(actions[action] + "完成");
      } catch (e) {
        reportError("refresh", actions[action] + "已完成，刷新失败：" + String(e));
      }
    });
  }
  async function switchBranch(name: string, create: boolean) {
    if (!branchDialog || lock.current) throw new Error("请等待仓库操作完成");
    const { root, reference, head } = branchDialog;
    lock.current = true;
    setBusy(true);
    try {
      await invoke("switch_local", { root, expected: { reference, head }, name, create });
      clearError("branch");
      record((create ? "创建并切换到 " : "切换到 ") + name);
      setBranchDialog(null);
      try { await read(root); setNotice("当前分支 · " + name); }
      catch (e) { reportError("refresh", "已切换分支，刷新失败：" + String(e)); }
    } catch (e) {
      await read(root, true).catch(reason => record("刷新失败 · " + String(reason)));
      setBranchDialog(null);
      reportError("branch", e);
      throw e;
    } finally { lock.current = false; setBusy(false); }
  }
  const staged = repo?.files.filter((f) => f.staged) || [];
  const worktree = repo?.files.filter((f) => f.unstaged) || [];
  function list(files: FileRow[], side: Side) {
    const rows = files.filter((f) =>
      f.path.toLocaleLowerCase().includes(filter.toLocaleLowerCase())
    );
    return (
      <section className="group">
        <h3>
          {side === "staged" ? "已暂存" : "工作区"} <small>{files.length}</small>
        </h3>
        {rows.slice(0, limit).map((f) => {
          const kind = (side === "staged" ? f.staged : f.unstaged)!;
          const active =
            choice && "file" in choice && choice.side === side && choice.file.path === f.path;
          return (
            <div className={"entry" + (active ? " selected" : "")} key={f.path}>
              <button className="pick" onClick={() => setChoice({ file: f, side })} title={f.path}>
                <span className={"badge " + kind} title={labels[kind]}>
                  {marks[kind]}
                </span>
                <span className="path">{f.path}</span>
              </button>
              <button
                className="smallbtn"
                title={side === "staged" ? "取消暂存" : "暂存文件"}
                aria-label={(side === "staged" ? "取消暂存 " : "暂存 ") + f.path}
                disabled={busy}
                onClick={() => void perform(side === "staged" ? "unstage" : "stage", f)}
              >
                {side === "staged" ? "−" : "+"}
              </button>
            </div>
          );
        })}
        {rows.length === 0 && <p className="muted">{filter ? "没有匹配文件" : "无文件"}</p>}
        {rows.length > limit && <button onClick={() => setLimit((n) => n + 120)}>显示更多</button>}
      </section>
    );
  }
  const branch = repo?.branch || "";
  const selectedTitle = choice?.file.path || "差异预览";
  const pages = { history: "提交记录", files: "工作区", analytics: "贡献统计", console: "操作记录" } as const;
  const navigation = repo && <>
    <div className="repoIdentity">
      <span className="repoTile" aria-hidden="true">{Array.from(base(repo.root))[0]?.toUpperCase()}</span>
      <div><strong title={repo.root}>{base(repo.root)}</strong><button className="branchManage" title="管理本地分支" aria-label="管理本地分支" disabled={busy} onClick={() => setBranchDialog(repo)}><Glyph name="branch" /><span>{branch}</span><Glyph name="down" /></button></div>
    </div>
    <nav className="repoNav" aria-label="仓库导航">
      {(["files", "history", "analytics", "console"] as const).map(t =>
        <button key={t} aria-current={tab === t ? "page" : undefined} onClick={() => {
          if (t === "analytics") setAnalyticsOpened(true);
          setTab(t);
        }}>
          <Glyph name={t === "files" ? "file" : t === "history" ? "log" : t === "analytics" ? "chart" : "console"} />
          {pages[t]}{t === "files" && <small>{repo.files.length}</small>}
        </button>
      )}
    </nav>
  </>;
  return (
    <main>
      <header className="deskHeader">
        <strong className="brand"><Mark />opengit</strong>
        {repo && <div className="crumb"><span>本地仓库</span><Glyph name="right" />
          <span title={repo.root}>{base(repo.root)}</span><Glyph name="right" /><b>{pages[tab]}</b></div>}
        <div className="right">
          {repo && <button className="refreshButton" title="刷新仓库" aria-label="刷新仓库"
            disabled={busy} onClick={() => void run("refresh", () => read(repo.root))}><Glyph name="refresh" /></button>}
          <RecentProjects paths={recent} current={root} busy={busy} open={openRecent}
            forget={path => saveRecent(recentPaths.current.filter(p => p !== path))} />
          <button className="primary openButton" disabled={busy} onClick={chooseRepo}>
            <Glyph name="open" />打开仓库
          </button>
        </div>
      </header>
      {Object.keys(errors).length > 0 && (
        <aside className="error">
          {(Object.keys(errors) as Operation[]).map(operation => (
            <div key={operation} role="alert">
              <span>{operations[operation]} · {errors[operation]}</span>
              <button onClick={() => clearError(operation)} aria-label="关闭错误" title={"关闭" + operations[operation] + "提示"}>×</button>
            </div>
          ))}
        </aside>
      )}
      {!repo ? (
        <div className="welcome">
          <div className="welcomeBody">
            <Mark />
            <h1>打开 Git 仓库</h1>
            <p>查看本地更改、审阅差异并提交。</p>
            <button className="primary" disabled={busy} onClick={chooseRepo}>
              选择仓库目录
            </button>
            {recent.length > 0 && (
              <section className="recent">
                <h3>最近打开</h3>
                {recent.map((path) => (
                  <button disabled={busy} key={path} onClick={() => openRecent(path)}>
                    <strong>{base(path)}</strong>
                    <span>{path}</span>
                  </button>
                ))}
              </section>
            )}
          </div>
        </div>
      ) : <div className="appBody">
        {analyticsOpened && <div hidden={tab !== "analytics"}
          style={{ display: tab === "analytics" ? "flex" : "none", flex: 1, minWidth: 0, minHeight: 0 }}>
          <aside className="repoSidebar">{navigation}</aside>
          <AnalyticsView key={repo.root} root={repo.root} head={repo.head} branch={repo.branch}
            version={version} active={tab === "analytics"} />
        </div>}
        {tab === "analytics" ? null : tab === "history" ? (
        <LogView
          key={repo.root}
          root={repo.root}
          head={repo.head}
          branch={repo.branch}
          email={repo.email}
          version={version}
          navigation={navigation}
        />
      ) : <><aside className="repoSidebar">{navigation}</aside><section className="page">{tab === "console" ? (
        <><div className="pageHeading"><h1>操作记录</h1></div><section className="consoleView">
          {events.map((e, i) => (
            <div key={i}>
              <time>{e.time}</time>
              <span>{e.note}</span>
            </div>
          ))}
        </section></>
      ) : (
        <>
          <div className="pageHeading">
            <h1>工作区</h1>
            <div className="remote">
              <small className="syncState" title="相对本地最近获取的上游引用">
                {repo.tracking ? repo.tracking.name + (repo.tracking.counts
                  ? " · 领先 " + repo.tracking.counts[0] + " / 落后 " + repo.tracking.counts[1]
                  : " · 上游引用不存在") : repo.reference ? "未设置上游" : "分离 HEAD"}
              </small>
              {(["fetch", "pull", "push"] as const).map((a) => (
                <button
                  disabled={busy}
                  key={a}
                  onClick={() => (a === "fetch" ? void perform(a) : setConfirm(a))}
                >
                  {actions[a]}
                </button>
              ))}
            </div>
          </div>
          <div className="work">
            <aside className="files">
              <>
                <div className="filter">
                  <input
                    aria-label="筛选文件"
                    placeholder="筛选文件路径…"
                    value={filter}
                    onChange={(e) => {
                      setFilter(e.target.value);
                      setLimit(120);
                    }}
                  />
                </div>
                <div className="scroll">
                  {list(worktree, "worktree")}
                  {list(staged, "staged")}
                </div>
                <div className="commit">
                  <textarea
                    aria-label="提交说明"
                    placeholder="提交说明"
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                  />
                  <button
                    disabled={
                      busy ||
                      !message.trim() ||
                      !staged.length ||
                      worktree.some((f) => f.unstaged === "conflicted")
                    }
                    className="primary"
                    onClick={() => setConfirm("commit")}
                  >
                    提交已暂存的 {staged.length} 个文件
                  </button>
                </div>
              </>
            </aside>
            <section className="detail">
              <h2 title={selectedTitle}>{selectedTitle}</h2>
              {!choice ? (
                <div className="placeholder">
                  <span className="difficon" aria-hidden="true">
                    ±
                  </span>
                  <div>{repo.files.length === 0 ? "工作区干净" : "选择文件查看差异"}</div>
                </div>
              ) : previewError ? (
                <p role="alert" className="diffError">
                  {previewError}
                </p>
              ) : !preview ? (
                <p className="muted">正在读取…</p>
              ) : (
                <PatchView preview={preview} />
              )}
            </section>
          </div>
        </>
      )}</section></>}</div>}
      <footer>
        <span className={"dot" + (busy ? " busy" : "")} />
        <span role="status">{busy ? "正在处理…" : notice || "就绪"}</span>
        {repo && (
          <span className="footpath" title={repo.root}>
            {repo.root}
          </span>
        )}
      </footer>
      {branchDialog && <BranchDialog root={branchDialog.root} current={branchDialog.branch}
        apply={switchBranch} close={() => setBranchDialog(null)} />}
      {confirm && repo && confirmation && (
        <div
          className="backdrop"
          onKeyDown={(e) => {
            if (e.key === "Escape") setConfirm(null);
          }}
        >
          <section role="dialog" aria-modal="true" aria-label={actions[confirm]} className="modal">
            <h2>确认{actions[confirm]}</h2>
            <p>
              {confirm === "commit"
                ? "将已暂存的 " + confirmation.repo.files.filter(f => f.staged).length + " 个文件提交到 " + confirmation.repo.branch + "。"
                : confirm === "pull"
                ? "从配置的上游拉取，仅允许快进更新。"
                : "将当前分支推送到配置的远程仓库。"}
            </p>
            <code>{confirm === "commit" ? message : repo.root}</code>
            <div>
              <button autoFocus onClick={() => setConfirm(null)}>
                取消
              </button>
              <button className="primary" disabled={busy} onClick={() => void perform(confirm)}>
                {actions[confirm]}
              </button>
            </div>
          </section>
        </div>
      )}
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
