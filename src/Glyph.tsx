const paths = {
  chart: "M2 2v12h12 M5 11V8 M8 11V4 M11 11V6",
  search: "M10.8 10.8 15 15 M12 7a5 5 0 1 1-10 0 5 5 0 0 1 10 0",
  branch:
    "M4 3v10 M4 10c0-4 8-1 8-6 M4 1a2 2 0 1 0 .01 0 M12 1a2 2 0 1 0 .01 0 M4 12a2 2 0 1 0 .01 0",
  refPair: "m1 9 6-7h3 M4 9l6-7h5v5l-6 7z M12.4 4.5h.1",
  tag: "m2 9 7-7h5v5l-7 7z M11.5 4.5h.1",
  folder: "M1.5 4h5l1.5 2h6v7h-12.5z",
  file: "M3 2h6l4 4v8H3z M9 2v4h4",
  refresh: "M13.5 7a5.5 5.5 0 0 0-10-2L2 7 M2 3v4h4 M2.5 9a5.5 5.5 0 0 0 10 2l1.5-2 M14 13V9h-4",
  eye: "M1 8s2.5-5 7-5 7 5 7 5-2.5 5-7 5-7-5-7-5z M10 8a2 2 0 1 1-4 0 2 2 0 0 1 4 0",
  open: "M1 13V4h5l2 2h6v2 M1 13l2.5-5H15l-2 5z",
  down: "m3 6 5 5 5-5",
  right: "m6 3 5 5-5 5",
  up: "m3 10 5-5 5 5",
  log: "M4 3v10 M4 2a1.4 1.4 0 1 0 .01 0 M4 7a1.4 1.4 0 1 0 .01 0 M4 12a1.4 1.4 0 1 0 .01 0 M8 3h6 M8 8h6 M8 13h6",
  clock: "M14 8a6 6 0 1 1-12 0 6 6 0 0 1 12 0 M8 4v4l3 2",
  layers: "m1 6 7-4 7 4-7 4z M1 10l7 4 7-4",
  console: "m2 4 4 4-4 4 M8 12h6",
  panel: "M1.5 2.5h13v11h-13z M6 2.5v11",
  filter: "M1 3h14l-5.5 6v4l-3 1V9z",
  close: "m4 4 8 8 M12 4l-8 8",
  chevrons: "m4 6 4-4 4 4 M4 10l4 4 4-4",
  back: "m7 3-5 5 5 5 M3 8h11",
};
export type Icon = keyof typeof paths;
export function Glyph({ name }: { name: Icon }) {
  return (
    <svg
      viewBox="0 0 16 16"
      width="15"
      height="15"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.15"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  );
}
export function Tool({
  icon,
  title,
  onClick,
  active = false,
}: {
  icon: Icon;
  title: string;
  onClick: () => void;
  active?: boolean;
}) {
  return (
    <button
      className={"tool" + (active ? " on" : "")}
      aria-label={title}
      title={title}
      onClick={onClick}
    >
      <Glyph name={icon} />
    </button>
  );
}
