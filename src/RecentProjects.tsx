import { useEffect, useId, useRef, useState } from "react";
import { Glyph } from "./Glyph";

type Props = {
  paths: string[];
  current?: string;
  busy: boolean;
  open: (path: string) => void;
  forget: (path: string) => void;
};

export function RecentProjects({ paths, current, busy, open, forget }: Props) {
  const [visible, setVisible] = useState(false);
  const [query, setQuery] = useState("");
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const id = useId();

  function close() {
    setVisible(false);
    trigger.current?.focus({ preventScroll: true });
  }

  useEffect(() => {
    if (!visible) return;
    search.current?.focus();
    function outside(e: Event) {
      if (e.target instanceof Node && !container.current?.contains(e.target)) setVisible(false);
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
    };
  }, [visible]);

  const needle = query.trim().toLowerCase();
  const hits = paths.filter(path => path.toLowerCase().includes(needle));
  return <div className="recentProjects" ref={container} onKeyDown={e => {
    if (visible && e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  }}>
    <button ref={trigger} className="recentTrigger" aria-haspopup="dialog" aria-expanded={visible}
      aria-controls={visible ? id : undefined}
      onClick={() => { setQuery(""); setVisible(!visible); }}>
      <Glyph name="clock" />最近项目
    </button>
    {visible && <section id={id} role="dialog" aria-label="最近项目" className="recentPanel">
      <label className="recentSearch"><Glyph name="search" />
        <input ref={search} aria-label="搜索最近项目" placeholder="搜索项目名或路径" value={query}
          onChange={e => setQuery(e.target.value)} />
      </label>
      <div className="recentResults">
        {hits.map(path => <div key={path} className="recentEntry">
          <button disabled={busy} className="recentPick" aria-current={current === path ? "true" : undefined}
            title={path} onClick={() => { close(); if (path !== current) open(path); }}>
            <span><strong>{path.split(/[\\/]/).filter(Boolean).pop() || path}</strong>
              {path === current && <small>当前</small>}</span>
            <span className="recentPath">{path}</span>
          </button>
          <button className="recentForget" title="从最近项目中移除" aria-label={"从最近项目中移除 " + path}
            onClick={() => { forget(path); search.current?.focus(); }}><Glyph name="close" /></button>
        </div>)}
        {!hits.length && <p>{paths.length ? "没有匹配的项目" : "暂无最近打开的项目"}</p>}
      </div>
    </section>}
  </div>;
}
