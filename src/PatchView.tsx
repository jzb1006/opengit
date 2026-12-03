import { useMemo, useState } from "react";

export type Preview = { text: string; truncated: boolean };

// Git numbers the old and new sides independently at the start of each unified diff hunk.
function numberedLines(lines: string[], limit: number) {
  let oldLine = 0, newLine = 0, inHunk = false;
  return lines.slice(0, limit).map(text => {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(text);
    let old: number | undefined, next: number | undefined;
    let kind = "";
    if (hunk) {
      oldLine = Number(hunk[1]);
      newLine = Number(hunk[2]);
      kind = "hunk";
      inHunk = true;
    } else if (inHunk && text.startsWith("+")) {
      kind = "plus";
      next = newLine++;
    } else if (inHunk && text.startsWith("-")) {
      kind = "minus";
      old = oldLine++;
    } else if (inHunk && text.startsWith(" ")) {
      old = oldLine++;
      next = newLine++;
    } else if (!text.startsWith("\\")) {
      inHunk = false;
    }
    return { text, kind, old, next };
  });
}

export function PatchView({ preview }: { preview: Preview }) {
  const [visible, setVisible] = useState(500);
  const lines = useMemo(() => preview.text.split("\n"), [preview.text]);
  const rows = useMemo(() => numberedLines(lines, visible), [lines, visible]);
  return (
    <div className="patch">
      {preview.truncated && <p>预览已截断至 192 KiB</p>}
      <pre>{preview.text ? rows.map((row, i) =>
        <span key={i} className={"patchLine " + row.kind}>
          <i aria-hidden="true" className="oldNumber" data-number={row.old} />
          <i aria-hidden="true" className="newNumber" data-number={row.next} />
          <span className="patchCode">{row.text || "\u00a0"}</span>
        </span>
      ) : "没有文本差异"}</pre>
      {visible < lines.length && (
        <button onClick={() => setVisible(n => n + 500)}>继续显示差异</button>
      )}
    </div>
  );
}
