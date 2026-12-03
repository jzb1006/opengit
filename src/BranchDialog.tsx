import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { RefItem } from "./logModel";

export function BranchDialog({ root, current, close, apply }: {
  root: string; current: string; close: () => void; apply: (name: string, create: boolean) => Promise<void>;
}) {
  const [create, setCreate] = useState(false);
  const [name, setName] = useState("");
  const [branches, setBranches] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    invoke<RefItem[]>("log_refs", { root }).then(refs => {
      if (live) setBranches(refs.filter(r => r.kind === "local" && r.name !== current).map(r => r.name));
    }).catch(e => { if (live) setError(String(e)); });
    return () => { live = false; };
  }, [root, current]);
  const target = create ? name : name || branches[0] || "";
  return <div className="backdrop" onKeyDown={e => { if (!busy && e.key === "Escape") close(); }}>
    <form className="modal branchDialog" role="dialog" aria-modal="true" aria-label="本地分支" onSubmit={async e => {
      e.preventDefault();
      if (!target || busy) return;
      setBusy(true); setError("");
      try { await apply(target, create); close(); } catch (reason) { setError(String(reason)); }
      finally { setBusy(false); }
    }}>
      <h2>本地分支</h2><p>当前工作区 · {current}</p>
      <div className="branchModes">{[false, true].map(mode =>
        <button key={String(mode)} type="button" disabled={busy} aria-pressed={create === mode}
          onClick={() => { setCreate(mode); setName(""); setError(""); }}>
          {mode ? "新建分支" : "切换分支"}
        </button>)}</div>
      {create ? <input autoFocus aria-label="新分支名称" placeholder="新分支名称" value={name} disabled={busy}
        onChange={e => setName(e.target.value)} /> :
        <select autoFocus aria-label="目标本地分支" value={target} onChange={e => setName(e.target.value)} disabled={busy}>
          {!branches.length && <option value="">没有其他本地分支</option>}
          {branches.map(b => <option key={b}>{b}</option>)}
        </select>}
      {error && <p role="alert">{error}</p>}
      <div><button type="button" disabled={busy} onClick={close}>取消</button>
        <button className="primary" disabled={busy || !target.trim()}>{create ? "创建并切换" : "切换工作区分支"}</button></div>
    </form>
  </div>;
}
