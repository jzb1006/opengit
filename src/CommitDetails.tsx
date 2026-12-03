import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ChangedFile, Commit, Detail, Folder, RefItem, fileTree, dateText } from "./logModel";
import { Glyph, Tool } from "./Glyph";
import { PatchView, type Preview } from "./PatchView";

function FolderRows({
  dir,
  name,
  depth,
  pick,
  selectedPath,
  collapsed,
  toggle,
}: {
  dir: Folder;
  name: string;
  depth: number;
  pick: (f: ChangedFile, trigger: HTMLButtonElement) => void;
  selectedPath?: string;
  collapsed: Set<string>;
  toggle: (k: string) => void;
}) {
  const shut = collapsed.has(dir.path);
  return (
    <>
      <button
        className="treeRow"
        style={{ paddingLeft: 8 + depth * 15 }}
        aria-expanded={!shut}
        onClick={() => toggle(dir.path)}
      >
        <Glyph name={shut ? "right" : "down"} />
        <Glyph name="folder" />
        <span>{name}</span>
        <small>{dir.count} 个文件</small>
      </button>
      {!shut && (
        <>
          {Array.from(dir.children.values()).map((d) => (
            <FolderRows
              key={d.path}
              dir={d}
              name={d.name}
              depth={depth + 1}
              pick={pick}
              selectedPath={selectedPath}
              collapsed={collapsed}
              toggle={toggle}
            />
          ))}
          {dir.files.map((f) => (
            <button
              key={f.path}
              className="treeRow fileRow"
              style={{ paddingLeft: 24 + (depth + 1) * 15 }}
              aria-pressed={selectedPath === f.path}
              onClick={e => pick(f, e.currentTarget)}
              title={f.old ? f.old + " → " + f.path : f.path}
            >
              <b className={"flag flag" + f.status[0]}>{f.status[0]}</b>
              <span>{f.path.split("/").pop()}</span>
            </button>
          ))}
        </>
      )}
    </>
  );
}
function FileDiff({ root, commit, parent, file }: {
  root: string; commit: Commit; parent: string | null; file: ChangedFile;
}) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let current = true;
    invoke<Preview>("log_patch", { root, id: commit.id, parent, path: file.path, old: file.old })
      .then(value => { if (current) setPreview(value); })
      .catch(reason => { if (current) setError(String(reason)); });
    return () => { current = false; };
  }, [root, commit.id, parent, file]);
  if (error) return <p role="alert">{error}</p>;
  return preview ? <PatchView preview={preview} /> : <p className="emptyLine" role="status">正在读取差异…</p>;
}

function DrawerResize() {
  const grip = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; width: number } | null>(null);
  const storageKey = "opengit.drawer.width";
  function resize(width: number, save: boolean) {
    const panel = grip.current?.parentElement;
    if (!panel || !Number.isFinite(width)) return;
    panel.style.setProperty("--drawer-size", Math.round(width) + "px");
    if (save) {
      const actual = Math.round(panel.getBoundingClientRect().width);
      panel.style.setProperty("--drawer-size", actual + "px");
      try { localStorage.setItem(storageKey, String(actual)); } catch { /* Optional storage. */ }
    }
  }
  useLayoutEffect(() => {
    try {
      const saved = Number(localStorage.getItem(storageKey));
      if (saved > 0) resize(saved, false);
    } catch { /* Optional storage. */ }
  }, []);
  return <div ref={grip} className="drawerResize" role="separator" aria-orientation="vertical"
    aria-label="调整详情栏宽度" title="拖动或用左右方向键调整宽度" tabIndex={0}
    onPointerDown={e => {
      if (e.button !== 0) return;
      drag.current = { x: e.clientX, width: e.currentTarget.parentElement!.getBoundingClientRect().width };
      e.currentTarget.setPointerCapture(e.pointerId);
    }}
    onPointerMove={e => { if (drag.current) resize(drag.current.width + drag.current.x - e.clientX, false); }}
    onLostPointerCapture={e => {
      if (drag.current) resize(e.currentTarget.parentElement!.getBoundingClientRect().width, true);
      drag.current = null;
    }}
    onKeyDown={e => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      e.preventDefault();
      resize(e.currentTarget.parentElement!.getBoundingClientRect().width + (e.key === "ArrowLeft" ? 24 : -24), true);
    }} />;
}

export function CommitDetails({
  root,
  commit,
  refs,
  head,
  onClose,
}: {
  root: string;
  commit: Commit;
  refs: RefItem[];
  head: string | null;
  onClose: () => void;
}) {
  const [detail, setDetail] = useState<Detail | null>(null),
    [error, setError] = useState(""),
    [file, setFile] = useState<ChangedFile | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const previewBody = useRef<HTMLDivElement>(null);
  const treeBox = useRef<HTMLDivElement>(null);
  function closeDiff() {
    setFile(null);
    const target = trigger.current?.isConnected ? trigger.current : treeBox.current?.querySelector("button");
    target?.focus({ preventScroll: true });
  }
  const [closed, setClosed] = useState(new Set<string>()),
    [count, setCount] = useState(300);
  const parent = detail?.parent ?? null;
  useEffect(() => {
    let live = true;
    invoke<Detail>("log_detail", { root, id: commit.id })
      .then((d) => {
        if (live) setDetail(d);
      })
      .catch((e) => {
        if (live) setError(String(e));
      });
    return () => {
      live = false;
    };
  }, [root, commit.id]);
  useEffect(() => {
    if (!file) return;
    previewBody.current?.focus({ preventScroll: true });
  }, [file]);
  const tree = useMemo(() => fileTree(detail?.files.slice(0, count) ?? []), [detail, count]);
  const body = detail?.body.trim() ?? "";
  const description = body.startsWith(commit.subject) ? body.slice(commit.subject.length).trim() : body;
  return (
    <aside className="commitDrawer" aria-label="提交详情">
      <DrawerResize />
      <div className="drawerHeading">
        <h2>提交详情 <code title={commit.id}>{commit.id.slice(0, 8)}</code></h2>
        <Tool icon="close" title="关闭提交详情" onClick={onClose} />
      </div>
      <div className="commitDetail">
        <h2 className="detailSubject">{commit.subject || "（无标题）"}</h2>
        <div className="commitByline">
          <strong>{commit.author}</strong>{detail?.email && <span>&lt;{detail.email}&gt;</span>}
          <span>·</span><time>{dateText(commit.time)}</time>
        </div>
        <div className="decors">
          {detail?.parent && <span title={detail.parent}><Glyph name="branch" />父提交 <code>{detail.parent.slice(0, 8)}</code></span>}
          {head === commit.id && <span className="head"><Glyph name="tag" />HEAD</span>}
          {refs.map(r => <span key={r.kind + r.name} className={r.kind}>
            <Glyph name={r.kind === "remote" ? "refPair" : "tag"} />{r.name}
          </span>)}
        </div>
        {description && <p className="messageBody">{description}</p>}
        {commit.parents.length > 1 && <small>合并提交 · 与第一父提交 {parent?.slice(0, 8)} 比较</small>}
        <div className="paneTools">
          <strong>变更文件{detail && <small>{detail.files.length}</small>}</strong>
          <Tool icon="chevrons" title={closed.has("") ? "展开文件树" : "折叠文件树"}
            onClick={() => setClosed(closed.has("") ? new Set() : new Set([""]))} />
        </div>
        <div className="treeArea" ref={treeBox}>
          {error ? (
            <p role="alert">{error}</p>
          ) : !detail ? (
            <p className="emptyLine">读取提交…</p>
          ) : (
            <>
              {detail.files.length ? (
                <FolderRows
                  dir={tree}
                  name={root.split(/[\\/]/).pop() || root}
                  selectedPath={file?.path}
                  pick={(next, button) => {
                    trigger.current = button;
                    setFile(next);
                  }}
                  depth={0}
                  collapsed={closed}
                  toggle={(k) =>
                    setClosed((prev) => {
                      const next = new Set(prev);
                      if (next.has(k)) next.delete(k);
                      else next.add(k);
                      return next;
                    })
                  }
                />
              ) : (
                <p className="emptyLine">此提交没有文件变更</p>
              )}
              {detail.files.length > count && (
                <button className="more" onClick={() => setCount((n) => n + 300)}>
                  显示更多文件（已显示 {count}/{detail.files.length}）
                </button>
              )}
            </>
          )}
        </div>
      </div>
      {file && <section className="filePreview" aria-label="文件差异">
          <div className="drawerFile">
            <div><span className={"flag flag" + file.status[0]}>{file.status}</span>
              <strong>{file.path}</strong>
              <Tool icon="close" title="关闭文件差异" onClick={closeDiff} /></div>
            {file.old && <small>原路径 {file.old}</small>}
          </div>
          <div key={file.path} className="drawerContent" ref={previewBody} role="region" aria-label={file.path + " 的差异"} tabIndex={0}>
            <FileDiff root={root} commit={commit} parent={parent} file={file} />
          </div>
        </section>}
    </aside>
  );
}
