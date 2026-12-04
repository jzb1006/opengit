import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { CommitDetails } from "./CommitDetails";
import { Glyph } from "./Glyph";
import type { RefItem } from "./logModel";
import {
  type Aliases, type Analysis, type AnalysisMap, type AiStatus, type Bucket, type CommitStat, type FactorScores, type Grain, type Group, type Member, type Metric, type Report,
  bucketEnd, bucketLabel, bucketStart, buckets, categoryLabels, chartColors, confidenceLabels, coverage, dateRange, difficultyLabels,
  difficultyOf, factorAnchors, factorKeys, factorLabels, groupCommits, identity, isScoreMetric, kindLabels, makeGroup, members, metricLabels, numberText, rawIdentity, recentRange, scoresOf, scoreSummary, totals,
} from "./analyticsModel";
import "./analytics.css";

type Props = { root: string; head: string | null; branch: string; version: number; active?: boolean };
const blankStatus: AiStatus = { configured: false, model: "deepseek-flash", ruleVersion: "", persistent: false };
let requestSequence = 0;
const nextRequestId = () => `${Date.now().toString(36)}-${++requestSequence}-${Math.random().toString(36).slice(2)}`;
const percent = (value: number) => `${Math.round(value * 100)}%`;
const scoreText = (value: number) => new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 1 }).format(value);
const timeText = (time: number) => new Date(time * 1000).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
function loadAliases(root: string): Aliases {
  try {
    const value: unknown = JSON.parse(localStorage.getItem("opengit.analytics.aliases.v1:" + root) ?? "{}");
    return value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).filter(([key, target]) => key !== "__proto__" && typeof target === "string" && key !== target)) : {};
  } catch { return {}; }
}
function reconcileGroups(previous: Group[], commits: CommitStat[]) {
  const byId = new Map(commits.map(c => [c.id, c])), retained: Group[] = [], seen = new Set<string>();
  for (const group of previous) {
    if (group.commits.every(c => byId.has(c.id))) {
      retained.push(makeGroup(group.commits.map(c => byId.get(c.id)!)));
      group.commits.forEach(c => seen.add(c.id));
    }
  }
  return [...retained, ...groupCommits(commits.filter(c => !seen.has(c.id)))].sort((a, b) => b.time - a.time);
}
function Modal({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog ref={dialog} className="analyticsDialog" aria-label={title} onCancel={e => { e.preventDefault(); close(); }}>
    <div className="analyticsDialogHead"><h2>{title}</h2><button type="button" aria-label="关闭" onClick={close}><Glyph name="close" /></button></div>
    {children}
  </dialog>;
}
function AiSettings({ initial, changed, saved, pendingCount, close }: { initial: AiStatus; changed: (status: AiStatus) => void; saved: (status: AiStatus) => void; pendingCount?: number; close: () => void }) {
  const [status, setStatus] = useState(initial), [key, setKey] = useState(""), [remember, setRemember] = useState(initial.persistent);
  const [busy, setBusy] = useState(""), [error, setError] = useState(""), [notice, setNotice] = useState("");
  async function run(action: "save" | "test" | "forget") {
    setBusy(action); setError(""); setNotice("");
    try {
      if (action === "test") { await invoke("ai_test"); setNotice("连接成功，当前密钥可用。"); }
      else {
        const next = await invoke<AiStatus>(action === "save" ? "ai_configure" : "ai_forget", action === "save" ? { apiKey: key.trim(), remember } : {});
        setStatus(next); changed(next); setKey("");
        setNotice(action === "save" ? "配置已保存。" : "已清除 API Key。");
        if (action === "save") saved(next);
      }
    } catch (cause) { setError(String(cause)); }
    finally { setBusy(""); }
  }
  return <Modal title="DeepSeek 设置" close={close}>
    <p className="analyticsMuted">使用 DeepSeek V4.1 Flash · <code>deepseek-flash</code></p>
    {pendingCount !== undefined && <p className="analyticsWarning">保存后将分析 {pendingCount} 组已选改动，并将这些组的代码差异及必要上下文发送至 DeepSeek。</p>}
    <div className="aiConnection"><span className={status.configured ? "statusDot connected" : "statusDot"} />{status.configured ? (status.persistent ? "已配置 · 钥匙串保存" : "已配置 · 仅本次运行") : "尚未配置 API Key"}</div>
    <label className="analyticsField">API Key<input type="password" autoComplete="off" spellCheck={false} value={key} placeholder={status.configured ? "输入新的 API Key 以替换" : "输入 DeepSeek API Key"} onChange={e => setKey(e.target.value)} /></label>
    <label className="analyticsCheck"><input type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)} />保存到系统钥匙串，供下次启动使用</label>
    <p className="analyticsMuted">点击“开始分析”后，所选改动的代码差异和必要上下文将发送至 DeepSeek。基础代码统计始终在本地完成。</p>
    {error && <p role="alert" className="analyticsError">{error}</p>}
    {notice && <p role="status" className="analyticsSuccess">{notice}</p>}
    <div className="analyticsDialogActions"><button disabled={!!busy || !status.configured} onClick={() => void run("forget")}>清除密钥</button><span /><button disabled={!!busy || !status.configured} onClick={() => void run("test")}>{busy === "test" ? "正在测试…" : "测试连接"}</button><button className="analyticsPrimary" disabled={!!busy || !key.trim()} onClick={() => void run("save")}>{busy === "save" ? "保存中…" : pendingCount !== undefined ? "保存并开始分析" : "保存配置"}</button></div>
  </Modal>;
}
function AliasSettings({ commits, aliases, change, close }: { commits: CommitStat[]; aliases: Aliases; change: (value: Aliases) => void; close: () => void }) {
  const identities = [...new Map(commits.map(c => [rawIdentity(c), c])).entries()].sort((a, b) => a[1].author.localeCompare(b[1].author));
  const [from, setFrom] = useState(identities[0]?.[0] ?? ""), [to, setTo] = useState(identities[1]?.[0] ?? "");
  const [error, setError] = useState("");
  function merge() {
    const next = { ...aliases, [from]: to };
    const seen = new Set<string>();
    for (let key = from; Object.hasOwn(next, key) && next[key]; key = next[key]) {
      if (seen.has(key)) { setError("归并会形成循环，请选择其他成员。"); return; }
      seen.add(key);
    }
    change(next); setError("");
  }
  return <Modal title="归并成员身份" close={close}>
    <p className="analyticsMuted">仓库的 .mailmap 已自动生效。这里可将同一人的多个邮箱归并，用于筛选和团队汇总。</p>
    <label className="analyticsField">需要归并的身份<select value={from} onChange={e => setFrom(e.target.value)}>{identities.map(([key, c]) => <option key={key} value={key}>{c.author} · {c.email || "无邮箱"}</option>)}</select></label>
    <label className="analyticsField">归入成员<select value={to} onChange={e => setTo(e.target.value)}><option value="">请选择成员</option>{identities.map(([key, c]) => <option key={key} value={key}>{c.author} · {c.email || "无邮箱"}</option>)}</select></label>
    <button className="analyticsPrimary" disabled={!from || !to || from === to} onClick={merge}>归并身份</button>
    {error && <p role="alert">{error}</p>}
    <div className="aliasList">{Object.entries(aliases).length ? Object.entries(aliases).map(([source, target]) => <div key={source}><span>{source} → {target}</span><button onClick={() => { const next = { ...aliases }; delete next[source]; change(next); }}>撤销</button></div>) : <p className="analyticsMuted">没有额外归并规则</p>}</div>
    <p className="analyticsMuted">归并不会修改 Git 历史。不同原始作者的改动组分别分析，再汇总到同一成员。</p>
  </Modal>;
}
type ChartSeries = { key: string; name: string; color: string; values: (number | null)[] };
function chartSegments(values: (number | null)[]) {
  const runs: { index: number; value: number }[][] = [];
  let current: { index: number; value: number }[] = [];
  for (let index = 0; index < values.length; index++) {
    const value = values[index];
    if (value === null) { if (current.length) runs.push(current); current = []; }
    else current.push({ index, value });
  }
  if (current.length) runs.push(current);
  return runs;
}
function Trend({ data, grain, metric, compare, team, selected, pick }: { data: Bucket[]; grain: Grain; metric: Metric; compare: boolean; team: Member[]; selected: number | null; pick: (index: number | null) => void }) {
  const [hover, setHover] = useState<number | null>(null);
  const scoring = isScoreMetric(metric), top = team.slice(0, 7), extra = team.length > 7;
  const series: ChartSeries[] = compare ? [
    ...top.map((m, i) => ({ key: m.key, name: team.some(other => other.key !== m.key && other.name === m.name) ? `${m.name} · ${m.emails[0] || m.key}` : m.name, color: chartColors[i], values: data.map(b => b.members[m.key] ?? (scoring ? null : 0)) })),
    ...(extra ? [{ key: "other", name: scoring ? "其他成员均值" : "其他成员", color: chartColors[7], values: data.map(b => {
      const other = Object.entries(b.members).filter(([key]) => !top.some(m => m.key === key));
      if (!scoring) return other.reduce((sum, [, value]) => sum + value, 0);
      const samples = other.reduce((sum, [key]) => sum + (b.memberSamples[key] ?? 0), 0);
      return samples ? other.reduce((sum, [key, value]) => sum + value * (b.memberSamples[key] ?? 0), 0) / samples : null;
    }) }] : []),
  ] : [{ key: "total", name: metricLabels[metric], color: chartColors[0], values: data.map(b => b[metric]) }];
  const max = scoring ? 100 : series.reduce((maximum, s) => s.values.reduce<number>((n, value) => Math.max(n, value ?? 0), maximum), 4);
  const width = 900, height = 225, left = 55, right = 18, topPad = 14, bottom = 30;
  const x = (i: number) => left + (width - left - right) * (data.length > 1 ? i / (data.length - 1) : .5);
  const y = (value: number) => height - bottom - value / max * (height - bottom - topPad);
  const detail = data[hover ?? selected ?? -1];
  const ticks = [...new Set([0, Math.floor((data.length - 1) / 4), Math.floor((data.length - 1) / 2), Math.floor((data.length - 1) * .75), data.length - 1])].filter(i => i >= 0);
  function indexAt(e: { clientX: number; currentTarget: SVGSVGElement }) {
    const rect = e.currentTarget.getBoundingClientRect();
    return Math.max(0, Math.min(data.length - 1, Math.round(((e.clientX - rect.left) / rect.width * width - left) / (width - left - right) * Math.max(1, data.length - 1))));
  }
  return <>
    <div className="analyticsChartHint">{detail ? <><strong>{bucketLabel(detail.start, grain, true)}</strong><span>{metricLabels[metric]} {detail[metric] === null ? "未分析" : scoring ? `${scoreText(detail[metric])} / 100` : numberText(detail[metric])}{scoring && detail.analyzed > 0 ? ` · ${detail.analyzed} 组` : ""}</span></> : <span>{scoring ? "评分按已分析组取平均，未分析时段留空" : "点击时段，查看对应的提交与改动组"}</span>}</div>
    <svg className="analyticsTrend" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${metricLabels[metric]}趋势，${data.length}个时段${scoring ? "，百分制，未分析时段留空" : ""}`} onMouseMove={e => setHover(indexAt(e))} onMouseLeave={() => setHover(null)} onClick={e => data.length && pick(indexAt(e))}>
      <defs><linearGradient id="analyticsArea" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#8674ed" stopOpacity=".18" /><stop offset="100%" stopColor="#8674ed" stopOpacity="0" /></linearGradient></defs>
      {[0, .25, .5, .75, 1].map(t => <g key={t}><line x1={left} x2={width - right} y1={y(max * t)} y2={y(max * t)} stroke="#edf0f6" strokeDasharray={t ? "3 5" : undefined} /><text x={left - 10} y={y(max * t) + 4} textAnchor="end">{numberText(Math.round(max * t))}</text></g>)}
      {!compare && !scoring && data.length > 0 && <path d={`M${x(0)},${y(0)} ${series[0].values.map((v, i) => `L${x(i)},${y(v ?? 0)}`).join(" ")} L${x(data.length - 1)},${y(0)} Z`} fill="url(#analyticsArea)" />}
      {series.map(s => <g key={s.key} data-series={s.key}>{chartSegments(s.values).map((run, index) => run.length === 1
        ? <circle key={index} cx={x(run[0].index)} cy={y(run[0].value)} r="4" fill={s.color} />
        : <polyline key={index} points={run.map(point => `${x(point.index)},${y(point.value)}`).join(" ")} stroke={s.color} strokeWidth="2.5" strokeLinejoin="round" fill="none" vectorEffect="non-scaling-stroke" />)}</g>)}
      {selected !== null && data[selected] && <line x1={x(selected)} x2={x(selected)} y1={topPad} y2={height - bottom} stroke="#7860dc" strokeDasharray="4 4" />}
      {ticks.map(i => <text key={i} x={x(i)} y={height - 7} textAnchor={i === 0 ? "start" : i === data.length - 1 ? "end" : "middle"}>{bucketLabel(data[i].start, grain)}</text>)}
    </svg>
    <div className="analyticsChartLegend">{series.map(s => <span key={s.key}><i style={{ background: s.color }} />{s.name}</span>)}</div>
    {compare && scoring && extra && <p className="analyticsFootnote">其他成员均值按已分析改动组数加权，可通过成员筛选单独查看。</p>}
    {data.length > 0 && <label className="analyticsChartScrubber">选择时段<input type="range" min={0} max={data.length - 1} value={selected ?? 0} aria-valuetext={bucketLabel(data[selected ?? 0].start, grain, true)} onChange={e => pick(Number(e.target.value))} /></label>}
  </>;
}
function Composition({ commits, groups, analyses }: { commits: CommitStat[]; groups: Group[]; analyses: AnalysisMap }) {
  const [mode, setMode] = useState<"files" | "ai">("files");
  const values = new Map<string, number>();
  let done = 0;
  if (mode === "files") {
    for (const c of commits) for (const f of c.files) if (!f.excluded && !f.binary) values.set(f.category, (values.get(f.category) ?? 0) + f.added + f.deleted);
  } else {
    for (const g of groups) { const result = analyses[g.id]?.result; if (result) { done++; values.set(result.kind, (values.get(result.kind) ?? 0) + 1); } }
  }
  const sum = [...values.values()].reduce((a, b) => a + b, 0);
  let at = 0;
  const entries = [...values].filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
  const gradient = entries.map(([, n], i) => { const start = at; at += n / sum * 100; return `${chartColors[i % chartColors.length]} ${start}% ${at}%`; }).join(",");
  const labels: Record<string, string> = mode === "files" ? categoryLabels : kindLabels;
  return <section className="analyticsCard compositionCard"><div className="analyticsCardTitle"><h2>{mode === "files" ? "有效变更构成" : "AI 工作类型"}</h2></div><div className="analyticsSegments compositionSwitch"><button aria-pressed={mode === "files"} onClick={() => setMode("files")}>文件构成</button><button aria-pressed={mode === "ai"} onClick={() => setMode("ai")}>AI 工作类型</button></div><div className="analyticsDonut" role="img" aria-label={entries.map(([k, v]) => `${labels[k]}${percent(v / sum)}`).join("，") || "暂无分析数据"} style={{ background: sum ? `conic-gradient(${gradient})` : "#e8ecf4" }}><div><span>{mode === "files" ? "有效变更" : "已分析改动"}</span><strong>{numberText(sum)}</strong><small>{mode === "files" ? "新增 + 删除" : "改动组"}</small></div></div><div className="compositionLegend">{entries.length ? entries.map(([key, n], i) => <div key={key}><i style={{ background: chartColors[i] }} /><span>{labels[key]}</span><strong>{percent(n / sum)}</strong></div>) : <p className="analyticsMuted">{mode === "files" ? "当前范围没有可统计的文本变更" : "完成 AI 分析后查看工作类型分布"}</p>}</div>{mode === "ai" && <p className="analyticsFootnote">按改动组数量分布 · 已分析 {done}/{groups.length} 组</p>}</section>;
}
function FactorBars({ scores, levels, compact = false }: { scores: FactorScores | null; levels?: Analysis["factors"]; compact?: boolean }) {
  return <div className={"analyticsFactorBars" + (compact ? " compact" : "")}>
    {factorKeys.map(key => <div className="analyticsFactorRow" key={key} title={levels ? factorAnchors[key][levels[key] - 1] : undefined}>
      <div><span>{factorLabels[key]}</span><strong>{scores ? `${scoreText(scores[key])}/100` : "—"}</strong></div>
      {scores ? <meter aria-label={`${factorLabels[key]}评分`} min={0} max={100} value={scores[key]} /> : <div className="analyticsEmptyScore" />}
      {levels && !compact && <small>{factorAnchors[key][levels[key] - 1]}</small>}
    </div>)}
  </div>;
}
function FactorOverview({ scores, count }: { scores: FactorScores | null; count: number }) {
  return <section className="analyticsCard analyticsFactorOverview" aria-label="AI 四维评分">
    <div className="analyticsCardTitle"><div><h2>AI 四维画像</h2><p>已分析 {count} 组改动的平均评分 · 分数高表示对应处理复杂度或验证成本高</p></div><span>百分制</span></div>
    <div className="analyticsFactorCards">{factorKeys.map((key, index) => <div className="analyticsFactorCard" key={key}>
      <span><i style={{ background: chartColors[index] }} />{factorLabels[key]}</span>
      <strong>{scores ? scoreText(scores[key]) : "—"}{scores && <small>/100</small>}</strong>
      {scores ? <meter aria-label={`平均${factorLabels[key]}评分`} min={0} max={100} value={scores[key]} /> : <div className="analyticsEmptyScore" />}
      <p>{factorAnchors[key][0]} → {factorAnchors[key][4]}</p>
    </div>)}</div>
    <details className="analyticsFactorScale"><summary>查看各维度的评分档位</summary><div>{factorKeys.map(key => <section key={key}><h3>{factorLabels[key]}</h3><ol>{factorAnchors[key].map((description, index) => <li key={index}><strong>{(index + 1) * 20}</strong><span>{description}</span></li>)}</ol></section>)}</div></details>
  </section>;
}
function AnalysisDetails({ result }: { result: Analysis }) {
  return <div className="analysisDetails">
    <section className="analysisEvaluation" aria-label="AI 综合评价"><h3>AI 综合评价</h3>{result.evaluation?.trim()
      ? <p>{result.evaluation}</p>
      : <p className="analyticsMuted">旧版结果暂无综合评价，可重新分析生成。</p>}</section>
    <h3 className="analysisSectionTitle">工作摘要</h3><p className="analysisSummary">{result.summary}</p>
    <div className="analysisTags"><span>{kindLabels[result.kind]}</span><span>置信度：{confidenceLabels[result.confidence]}</span><strong>改动难度 {scoreText(difficultyOf(result))}/100</strong></div>
    <FactorBars scores={scoresOf(result)} levels={result.factors} />
    <h3 className="analysisSectionTitle">代码依据</h3><ul className="analysisEvidence">{result.evidence.map((item, i) => <li key={i}><code>{item.path}</code><span>{item.reason}</span></li>)}</ul>
    {result.limitations.length > 0 && <div className="analysisLimitations"><strong>评估边界</strong>{result.limitations.map((line, i) => <p key={i}>{line}</p>)}</div>}
    <p className="analyticsFootnote">实际分析 {numberText(result.analyzedLines)} 行有效变更、{numberText(result.analyzedFiles)} 次文件变更；排除 {numberText(result.omittedFiles)} 次文件变更{result.omittedLines ? `，其中 ${numberText(result.omittedLines)} 行有效变更未送入 AI` : ""}。</p>
    <small className="analyticsMuted">{result.model} · 规则 {result.ruleVersion} · {timeText(result.analyzedAt)} · {numberText(result.tokens)} tokens{result.cached ? " · 来自缓存" : ""}</small>
  </div>;
}

function MemberEvaluations({ member, groups, analyses, openGroup, close }: { member: Member; groups: Group[]; analyses: AnalysisMap; openGroup: (group: Group) => void; close: () => void }) {
  const [limit, setLimit] = useState(8);
  const evaluated = groups.filter(group => analyses[group.id]?.result);
  return <section className="analyticsCard memberEvaluationCard" aria-label={`${member.name}的AI评价`}>
    <div className="analyticsCardTitle"><div><h2>{member.name} · AI 评价</h2><p>以下为 {evaluated.length} 组已分析改动的原始评价，可继续查看代码依据</p></div><button aria-label="关闭成员评价" onClick={close}><Glyph name="close" /></button></div>
    {evaluated.slice(0, limit).map(group => { const result = analyses[group.id].result!; return <article className="memberEvaluationItem" key={group.id}>
      <div><span>{timeText(group.time)} · {kindLabels[result.kind]}</span><strong>{scoreText(difficultyOf(result))}/100</strong></div>
      <button className="memberEvaluationSource" onClick={() => openGroup(group)}>{result.summary}<Glyph name="right" /></button>
      <p>{result.evaluation?.trim() || "旧版结果暂无综合评价，可重新分析生成。"}</p>
    </article>; })}
    {!evaluated.length && <p className="analyticsMuted">该成员当前还没有已完成的 AI 分析。</p>}
    {evaluated.length > limit && <button className="analyticsTextButton" onClick={() => setLimit(n => n + 8)}>查看更多评价</button>}
  </section>;
}

export function AnalyticsView({ root, head, branch, version, active = true }: Props) {
  const initial = useMemo(() => recentRange(30), []);
  const [from, setFrom] = useState(initial.from), [to, setTo] = useState(initial.to), [preset, setPreset] = useState("30");
  const [grain, setGrain] = useState<Grain>("day"), [metric, setMetric] = useState<Metric>("effective"), [compare, setCompare] = useState(false);
  const [scope, setScope] = useState("CURRENT"), [refs, setRefs] = useState<RefItem[]>([]), [refError, setRefError] = useState("");
  const [retry, setRetry] = useState(0);
  const [report, setReport] = useState<Report | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [aliases, setAliases] = useState<Aliases>(() => loadAliases(root)), [aliasOpen, setAliasOpen] = useState(false);
  const [authors, setAuthors] = useState<string[]>([]), [authorSearch, setAuthorSearch] = useState("");
  const [groups, setGroups] = useState<Group[]>([]), [analyses, setAnalyses] = useState<AnalysisMap>({}), [checked, setChecked] = useState<Set<string>>(new Set());
  const [aiStatus, setAiStatus] = useState(blankStatus), [settingsOpen, setSettingsOpen] = useState(false), [aiError, setAiError] = useState("");
  const [pendingAnalysis, setPendingAnalysis] = useState<{ scope: string; groups: Group[] } | null>(null);
  const [batch, setBatch] = useState(false), [batchProgress, setBatchProgress] = useState({ done: 0, total: 0 }), [batchNotice, setBatchNotice] = useState("");
  const [inspect, setInspect] = useState<CommitStat | null>(null), [selectedBucket, setSelectedBucket] = useState<number | null>(null);
  const [reviewMember, setReviewMember] = useState<string | null>(null);
  const [sort, setSort] = useState<"effective" | "commits" | "difficulty" | "groups">("effective"), [expanded, setExpanded] = useState<Set<string>>(new Set()), [showCommits, setShowCommits] = useState(false), [rowLimit, setRowLimit] = useState(30);
  const epoch = useRef(0), lastScope = useRef(""), partition = useRef<Group[]>([]);
  const batchControl = useRef<{ cancelled: boolean; requestId: string | null } | null>(null);
  const pendingIntent = useRef<typeof pendingAnalysis>(null), alive = useRef(true);
  const range = useMemo(() => dateRange(from, to), [from, to]);
  const tip = scope === "CURRENT" ? head : scope === "ALL" ? "ALL" : refs.find(r => r.kind + ":" + r.name === scope)?.tip ?? null;
  const scopeKey = JSON.stringify([root, tip, range]);
  const liveScope = useRef(scopeKey); liveScope.current = scopeKey;
  function closeSettings() { pendingIntent.current = null; setPendingAnalysis(null); setSettingsOpen(false); }
  function openSettings() { pendingIntent.current = null; setPendingAnalysis(null); setSettingsOpen(true); }
  function settingsSaved(status: AiStatus) {
    const pending = pendingIntent.current;
    if (!pending || !alive.current) return;
    closeSettings();
    if (pending.scope !== liveScope.current) { setAiError("统计范围已变化，已取消继续分析。请重新选择改动组后开始分析。"); return; }
    if (!status.configured) { setAiError("密钥尚未配置成功，请检查配置后重新开始分析。"); return; }
    void analyze(pending.groups, status.configured);
  }
  function cancelBatch() {
    const control = batchControl.current;
    if (!control) return;
    control.cancelled = true;
    if (control.requestId) void invoke("ai_cancel", { requestId: control.requestId }).catch(cause => setAiError(String(cause)));
  }
  useEffect(() => {
    alive.current = true;
    let live = true;
    invoke<AiStatus>("ai_status").then(value => { if (live) setAiStatus(value); }).catch(cause => { if (live) setAiError(String(cause)); });
    return () => { live = false; alive.current = false; pendingIntent.current = null; const control = batchControl.current; if (control) { control.cancelled = true; if (control.requestId) void invoke("ai_cancel", { requestId: control.requestId }).catch(() => {}); } };
  }, [root]);
  useEffect(() => {
    if (!active) return;
    let live = true; setRefError("");
    invoke<RefItem[]>("log_refs", { root }).then(value => { if (live) { setRefs(value); setScope(current => current === "CURRENT" || current === "ALL" || value.some(r => r.kind + ":" + r.name === current) ? current : "CURRENT"); } }).catch(cause => { if (live) setRefError(String(cause)); });
    return () => { live = false; };
  }, [root, version, active, retry]);
  useEffect(() => {
    if (!active) return;
    const generation = ++epoch.current;
    const changed = lastScope.current !== scopeKey; lastScope.current = scopeKey;
    if (changed) { cancelBatch(); setReport(null); setGroups([]); setChecked(new Set()); setSelectedBucket(null); setInspect(null); setReviewMember(null); setRowLimit(30); }
    if (!range) { setError("请选择有效日期，开始日期不能晚于结束日期。"); setBusy(false); return; }
    if (!tip) { setReport({ commits: [], shallow: false, warnings: [], scanned: 0 }); setBusy(false); setError(""); return; }
    setBusy(true); setError("");
    const timer = window.setTimeout(() => {
      invoke<Report>("analytics_query", { root, query: { tip, ...range } }).then(value => {
        if (generation !== epoch.current) return;
        const next = reconcileGroups(partition.current, value.commits);
        setReport(value); setGroups(next); setChecked(previous => changed ? new Set(next.map(g => g.id)) : new Set(next.filter(g => previous.has(g.id)).map(g => g.id)));
        setAuthors(previous => previous.filter(key => value.commits.some(c => identity(c, aliases) === key)));
      }).catch(cause => { if (generation === epoch.current) setError(String(cause)); }).finally(() => { if (generation === epoch.current) setBusy(false); });
    }, 180);
    return () => { clearTimeout(timer); epoch.current++; };
  }, [root, tip, range, version, active, scopeKey, retry]);
  const commits = report?.commits ?? [];
  const allMembers = useMemo(() => members(commits, groups, analyses, aliases).sort((a, b) => b.effective - a.effective), [report, groups, analyses, aliases]);
  const visibleCommits = useMemo(() => authors.length ? commits.filter(c => authors.includes(identity(c, aliases))) : commits, [report, authors, aliases]);
  const visibleGroups = useMemo(() => groups.filter(g => !authors.length || authors.includes(identity(g.commits[0], aliases))), [groups, authors, aliases]);
  const team = useMemo(() => members(visibleCommits, visibleGroups, analyses, aliases).sort((a, b) => (b[sort] ?? -1) - (a[sort] ?? -1) || a.name.localeCompare(b.name)), [visibleCommits, visibleGroups, analyses, aliases, sort]);
  const total = useMemo(() => totals(visibleCommits), [visibleCommits]);
  const covered = useMemo(() => coverage(visibleGroups, analyses), [visibleGroups, analyses]);
  const score = useMemo(() => scoreSummary(visibleGroups, analyses), [visibleGroups, analyses]);
  const chartLimit = useMemo(() => {
    if (!range) return false;
    let n = 0;
    for (let start = bucketStart(range.since, grain); start < range.until; start = bucketEnd(start, grain)) { if (++n > 10000) return true; }
    return false;
  }, [range, grain]);
  const chart = useMemo(() => range && !chartLimit ? buckets(visibleCommits, visibleGroups, analyses, aliases, range.since, range.until, grain, metric) : [], [visibleCommits, visibleGroups, analyses, aliases, range, grain, metric, chartLimit]);
  const selected = selectedBucket === null ? null : chart[selectedBucket] ?? null;
  const detailGroups = selected ? visibleGroups.filter(g => isScoreMetric(metric)
    ? g.time >= selected.start && g.time < selected.end
    : g.commits.some(c => c.time >= selected.start && c.time < selected.end)) : visibleGroups;
  const detailCommits = selected ? visibleCommits.filter(c => c.time >= selected.start && c.time < selected.end) : visibleCommits;
  const checkedGroups = detailGroups.filter(g => checked.has(g.id));
  const hours = Array.from({ length: 24 }, (_, hour) => visibleCommits.filter(c => new Date(c.time * 1000).getHours() === hour).length);
  const hourMax = Math.max(1, ...hours);
  const failed = visibleGroups.filter(g => analyses[g.id]?.status === "error").length;
  const failedWithoutResult = visibleGroups.filter(g => analyses[g.id]?.status === "error" && !analyses[g.id]?.result).length;
  function changeAliases(value: Aliases) {
    setAliases(value); setAuthors([]);
    try { localStorage.setItem("opengit.analytics.aliases.v1:" + root, JSON.stringify(value)); } catch { setAiError("成员归并仅在本次运行有效：无法保存本地设置。"); }
  }
  function replaceGroups(next: Group[]) {
    const defaults = new Set(groupCommits(commits).map(g => g.id));
    partition.current = next.filter(g => !defaults.has(g.id));
    setGroups(next); setChecked(new Set());
  }
  function splitGroups() {
    const selectedIds = new Set(checkedGroups.map(g => g.id));
    replaceGroups(groups.flatMap(g => selectedIds.has(g.id) ? g.commits.map(c => makeGroup([c])) : [g]).sort((a, b) => b.time - a.time));
  }
  function mergeGroups() {
    if (checkedGroups.length < 2 || new Set(checkedGroups.map(g => g.authorKey)).size !== 1) return;
    const selectedIds = new Set(checkedGroups.map(g => g.id));
    replaceGroups([...groups.filter(g => !selectedIds.has(g.id)), makeGroup(checkedGroups.flatMap(g => g.commits))].sort((a, b) => b.time - a.time));
  }
  async function analyze(list: Group[], configured = aiStatus.configured) {
    if (batchControl.current || !list.length) return;
    if (!configured) {
      const pending = { scope: liveScope.current, groups: [...list] };
      pendingIntent.current = pending; setPendingAnalysis(pending); setSettingsOpen(true); return;
    }
    const control = { cancelled: false, requestId: null as string | null }; batchControl.current = control;
    const startedScope = liveScope.current;
    setBatch(true); setAiError(""); setBatchNotice(""); setBatchProgress({ done: 0, total: list.length });
    let completed = 0, failures = 0;
    try {
      for (const group of list) {
        if (control.cancelled || liveScope.current !== startedScope) break;
        try {
          control.requestId = nextRequestId();
          setAnalyses(previous => ({ ...previous, [group.id]: { status: "running", result: previous[group.id]?.result } }));
          const result = await invoke<Analysis>("ai_analyze", { root, ids: group.commits.map(c => c.id), requestId: control.requestId });
          setAnalyses(previous => ({ ...previous, [group.id]: { status: "done", result } }));
          completed++;
        } catch (cause) {
          setAnalyses(previous => ({ ...previous, [group.id]: { status: "error", result: previous[group.id]?.result, error: control.cancelled ? "分析已取消，可重新分析。" : String(cause) } }));
          setExpanded(previous => new Set(previous).add(group.id));
          failures++;
        } finally { control.requestId = null; }
        setBatchProgress({ done: completed + failures, total: list.length });
      }
    } catch (cause) { setAiError("批次分析中断：" + String(cause)); }
    finally {
      batchControl.current = null; setBatch(false);
      setBatchNotice(`${control.cancelled ? "已取消后续分析。" : "分析结束。"}完成 ${completed} 组${failures ? `，失败 ${failures} 组` : ""}，结果已保留。`);
    }
  }
  function openEvaluatedGroup(group: Group) {
    setSelectedBucket(null); setShowCommits(false);
    setExpanded(previous => new Set(previous).add(group.id));
    setRowLimit(previous => Math.max(previous, visibleGroups.findIndex(g => g.id === group.id) + 1));
    requestAnimationFrame(() => document.getElementById("analytics-group-" + group.id)?.scrollIntoView({ behavior: "smooth", block: "center" }));
  }
  const reviewedMember = team.find(member => member.key === reviewMember);
  function pickBucket(index: number | null) { setSelectedBucket(index); setRowLimit(30); }
  return <div className="analyticsShell">
    <section className="analyticsPage" aria-label="研发贡献仪表盘">
      <div className="analyticsPageHeading"><div><span className="analyticsEyebrow">REPOSITORY INSIGHTS</span><h1>研发贡献仪表盘</h1><p>看见代码变化，理解团队的工作。</p></div><button className="analyticsSettingsButton" onClick={openSettings}><span className={aiStatus.configured ? "statusDot connected" : "statusDot"} />DeepSeek 设置</button></div>
      <div className="analyticsFilters">
        <label>统计范围<select aria-label="统计范围" value={scope} onChange={e => setScope(e.target.value)}><option value="CURRENT">当前分支 · {branch}</option><option value="ALL">全部分支（去重）</option>{refs.filter(r => r.kind !== "tag").map(r => <option key={r.kind + r.name} value={r.kind + ":" + r.name}>{r.kind === "remote" ? "远程 · " : "本地 · "}{r.name}</option>)}</select></label>
        <label>日期范围<select aria-label="日期范围" value={preset} onChange={e => { setPreset(e.target.value); if (e.target.value !== "custom") { const next = recentRange(Number(e.target.value)); setFrom(next.from); setTo(next.to); } }}><option value="7">最近 7 天</option><option value="30">最近 30 天</option><option value="90">最近 90 天</option><option value="365">最近一年</option><option value="custom">自定义</option></select></label>
        <div className="analyticsDateRange"><input type="date" aria-label="开始日期" value={from} onChange={e => { setFrom(e.target.value); setPreset("custom"); }} /><span>至</span><input type="date" aria-label="结束日期" value={to} onChange={e => { setTo(e.target.value); setPreset("custom"); }} /></div>
        <details className="analyticsAuthorPicker"><summary><Glyph name="filter" />{authors.length ? `已选 ${authors.length} 位成员` : "全部成员"}<Glyph name="down" /></summary><div className="analyticsAuthorPanel"><input type="search" aria-label="搜索成员" placeholder="搜索姓名或邮箱" value={authorSearch} onChange={e => setAuthorSearch(e.target.value)} /><button onClick={() => setAuthors([])}>选择全部成员</button>{allMembers.filter(m => (m.name + m.emails.join(" ")).toLowerCase().includes(authorSearch.toLowerCase())).map(m => <label key={m.key}><input type="checkbox" checked={authors.includes(m.key)} onChange={e => setAuthors(previous => e.target.checked ? [...previous, m.key] : previous.filter(k => k !== m.key))} /><span>{m.name}<small>{m.emails.join("、")}</small></span></label>)}{!allMembers.length && <p>当前范围没有成员</p>}<button onClick={() => setAliasOpen(true)}>归并成员身份…</button></div></details>
      </div>
      <div className="analyticsContext"><span>{Intl.DateTimeFormat().resolvedOptions().timeZone} · 按提交时间统计 · 周一为每周起点</span><span>{busy ? "正在读取完整统计范围…" : `${numberText(commits.length)} 个提交 · ${numberText(allMembers.length)} 位成员`}</span></div>
      {(error || refError) && <div className="analyticsError" role="alert">{error || refError}<button disabled={busy || !range} onClick={() => setRetry(n => n + 1)}>重试读取</button></div>}
      {report?.warnings.map((warning, i) => <p className="analyticsWarning" key={i}>{warning}</p>)}
      {report?.shallow && !report.warnings.some(w => w.includes("浅")) && <p className="analyticsWarning">这是浅克隆仓库，统计仅涵盖本地已有历史。</p>}
      {!error && !busy && report && !commits.length && <div className="analyticsEmpty"><Glyph name="layers" /><h2>这个范围还没有提交</h2><p>试试扩大日期范围或选择其他分支。</p></div>}
      <div className="analyticsKpis" aria-busy={busy}>
        <div className="analyticsKpi gradientViolet"><span>有效变更量 <Glyph name="layers" /></span><strong>{numberText(total.effective)}</strong><small>排除生成、锁文件及第三方代码</small><div>新增 +{numberText(total.added)} <i />删除 −{numberText(total.deleted)}</div></div>
        <div className="analyticsKpi gradientBlue"><span>平均改动难度 <Glyph name="clock" /></span><strong>{score.difficulty === null ? "—" : scoreText(score.difficulty)}{score.difficulty !== null && <em>/100</em>}</strong><small>{covered.done ? `已分析 ${covered.done} / ${covered.total} 组改动` : "选择改动组，开始理解工作内容"}</small><div>有效变更覆盖 {percent(covered.lines)}</div></div>
        <div className="analyticsKpi compact"><span>提交次数</span><strong>{numberText(total.commits)}</strong><small>{total.merges} 次合并提交单独计数</small></div>
        <div className="analyticsKpi compact"><span>活跃成员</span><strong>{numberText(team.length)}</strong><small>涉及 {numberText(total.files)} 个文件</small></div>
      </div>
      <FactorOverview scores={score.factors} count={score.count} />
      <div className="analyticsMainGrid"><div className="analyticsMainColumn">
        <section className="analyticsCard trendCard"><div className="analyticsCardTitle"><div><h2>贡献趋势</h2><p>在同一统计范围内，观察不同时间尺度的变化</p></div><div className="analyticsSegments" aria-label="统计粒度">{([["hour", "小时"], ["day", "每日"], ["week", "每周"], ["month", "每月"]] as const).map(([key, label]) => <button key={key} aria-pressed={grain === key} onClick={() => { setGrain(key); setSelectedBucket(null); }}>{label}</button>)}</div></div><div className="analyticsTrendControls"><select aria-label="趋势指标" value={metric} onChange={e => setMetric(e.target.value as Metric)}>{Object.entries(metricLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select><label className="analyticsCheck"><input type="checkbox" checked={compare} onChange={e => setCompare(e.target.checked)} />比较成员</label>{selected && <button onClick={() => pickBucket(null)}>清除时段筛选</button>}</div>{chartLimit ? <p className="analyticsWarning">当前时间范围超过 10,000 个图表时段，请选择更粗的粒度或缩短日期范围。汇总统计与明细仍包含完整范围。</p> : <Trend data={chart} grain={grain} metric={metric} compare={compare} team={team} selected={selectedBucket} pick={pickBucket} />}</section>
        <section className="analyticsCard teamCard">
          <div className="analyticsCardTitle"><div><h2>团队贡献</h2><p>平均难度与四维画像基于各成员已分析改动，点击成员查看详情</p></div><button onClick={() => setAliasOpen(true)}>身份归并</button></div>
          <div className="analyticsTableWrap"><table className="analyticsTeamTable"><thead><tr>
            <th>成员</th><th><button onClick={() => setSort("effective")}>有效变更 {sort === "effective" ? "↓" : ""}</button></th>
            <th><button onClick={() => setSort("commits")}>提交 {sort === "commits" ? "↓" : ""}</button></th>
            <th><button onClick={() => setSort("groups")}>改动组 {sort === "groups" ? "↓" : ""}</button></th>
            <th><button onClick={() => setSort("difficulty")}>平均难度 {sort === "difficulty" ? "↓" : ""}</button></th>
            <th>四维画像</th><th>工作类型 / 难度分布</th><th>分析覆盖</th><th>AI 评价</th>
          </tr></thead><tbody>{team.map((member, index) => <tr key={member.key}>
            <td><button className="analyticsMember" onClick={() => { setAuthors([member.key]); setSelectedBucket(null); setReviewMember(member.key); }}><span className="analyticsAvatar" style={{ background: chartColors[index % chartColors.length] + "1a", color: chartColors[index % chartColors.length] }}>{Array.from(member.name)[0] ?? "?"}</span><span><strong>{member.name}</strong><small title={member.emails.join("、")}>{member.emails.join("、")}</small></span></button></td>
            <td><strong>{numberText(member.effective)}</strong><small className="analyticsChanges">+{numberText(member.added)} / −{numberText(member.deleted)}</small></td>
            <td>{numberText(member.commits)}</td><td>{member.groups}</td>
            <td className="analyticsDifficulty">{member.difficulty === null ? "—" : <>{scoreText(member.difficulty)}<small>/100</small></>}</td>
            <td className="memberFactorProfile">{member.scores ? <FactorBars scores={member.scores} compact /> : <small className="analyticsMuted">待分析</small>}</td>
            <td className="memberAiDistribution">{member.analyzed ? <><div>{Object.entries(member.kinds).map(([key, count]) => <span key={key}>{kindLabels[key as Analysis["kind"]]} {count}</span>)}</div><small>{(["low", "medium", "high", "veryHigh"] as const).filter(key => member.difficulties[key]).map(key => `${difficultyLabels[key]} ${member.difficulties[key]}`).join(" · ")}</small></> : <small>待分析</small>}</td>
            <td><span>{member.analyzed}/{member.groups}</span><div className="analyticsMiniBar"><i style={{ width: percent(member.groups ? member.analyzed / member.groups : 0) }} /></div></td>
            <td><button className="memberEvaluationButton" disabled={!member.analyzed} onClick={() => setReviewMember(member.key)}>查看评价 {member.analyzed}</button></td>
          </tr>)}</tbody></table>{!team.length && <p className="analyticsMuted">暂无成员数据</p>}</div>
          {authors.length > 0 && <button className="analyticsTextButton" onClick={() => { setAuthors([]); setReviewMember(null); }}>恢复全部成员</button>}
        </section>
        {reviewedMember && <MemberEvaluations key={reviewedMember.key} member={reviewedMember} groups={groups.filter(group => identity(group.commits[0], aliases) === reviewedMember.key)} analyses={analyses} openGroup={openEvaluatedGroup} close={() => setReviewMember(null)} />}
      </div><aside className="analyticsSideColumn"><Composition commits={visibleCommits} groups={visibleGroups} analyses={analyses} /><section className="analyticsCard activityCard"><div className="analyticsCardTitle"><h2>24 小时提交分布</h2></div><p className="analyticsMuted">本地时区的提交节奏</p><div className="analyticsHourBars">{hours.map((n, hour) => <div key={hour} title={`${hour}:00—${hour + 1}:00 · ${n} 次提交`}><i style={{ height: `${Math.max(2, n / hourMax * 82)}px` }} /><small>{hour % 6 === 0 ? hour : ""}</small></div>)}</div><p className="analyticsFootnote">提交时间用于观察活动，不能推算实际编码工时。</p></section><section className="analyticsCard analysisCoverage"><div className="analyticsCardTitle"><h2>AI 分析覆盖</h2><span>DeepSeek Flash</span></div><div className="coverageNumber">{percent(covered.groups)}<span>改动组已分析</span></div><div className="coverageTrack"><i style={{ width: percent(covered.groups) }} /></div><p>{covered.done} 已完成 · {failedWithoutResult} 失败 · {Math.max(0, covered.total - covered.done - failedWithoutResult)} 待分析</p><p className="analyticsMuted">有效变更量覆盖 {percent(covered.lines)}。未分析与失败的改动不记为 0 分；重新分析时保留上次成功结果。</p><div className="analyticsExcluded"><span>单列变更</span><strong>{total.binaries} 二进制 · {total.excluded} 排除文件变更</strong><small>原始文本 +{numberText(total.rawAdded)} / −{numberText(total.rawDeleted)}</small></div></section></aside></div>
      <section className="analyticsCard changesCard"><div className="analyticsCardTitle"><div><h2>{selected ? bucketLabel(selected.start, grain, true) + " · " : ""}改动明细</h2><p>同一作者同一天的提交为候选改动组，可按实际工作调整</p></div><div className="analyticsSegments"><button aria-pressed={!showCommits} onClick={() => setShowCommits(false)}>改动组 {detailGroups.length}</button><button aria-pressed={showCommits} onClick={() => setShowCommits(true)}>全部提交 {detailCommits.length}</button></div></div>
        {!showCommits && <><div className="analyticsBatchTools"><label className="analyticsCheck"><input type="checkbox" aria-label="选择当前全部改动组" checked={detailGroups.length > 0 && detailGroups.every(g => checked.has(g.id))} disabled={batch} onChange={e => { const value = e.target.checked; setChecked(previous => { const next = new Set(previous); detailGroups.forEach(g => value ? next.add(g.id) : next.delete(g.id)); return next; }); }} />已选 {checkedGroups.length} 组</label><button disabled={batch || checkedGroups.length < 2 || new Set(checkedGroups.map(g => g.authorKey)).size !== 1} title="仅可合并同一原始作者的改动组" onClick={mergeGroups}>合并所选</button><button disabled={batch || !checkedGroups.some(g => g.commits.length > 1)} onClick={splitGroups}>拆成单提交</button><span />{batch ? <button onClick={cancelBatch}>取消分析</button> : <><button disabled={!failed} onClick={() => void analyze(visibleGroups.filter(g => analyses[g.id]?.status === "error"))}>重试失败项</button><button className="analyticsPrimary" disabled={busy || !checkedGroups.length} onClick={() => void analyze(checkedGroups)}>{aiStatus.configured ? `开始分析 · ${checkedGroups.length} 组` : "配置密钥并分析"}</button></>}</div>
          <p className="analyticsFootnote">分析会将所选组的代码差异及必要上下文发送至 DeepSeek。评分按组最后一条提交的时间归属，所选时段显示已分析组均值；改动组代表可见代码贡献，完成状态需结合实际交付判断。</p>
          {batch && <div role="status" className="analyticsBatchProgress"><progress value={batchProgress.done} max={batchProgress.total || 1} /><span>正在分析 {Math.min(batchProgress.done + 1, batchProgress.total)}/{batchProgress.total} 组</span></div>}
          {batchNotice && <p role="status" className="analyticsSuccess">{batchNotice}</p>}{aiError && <p role="alert" className="analyticsError">{aiError}</p>}
          <div className="analyticsGroupList">{detailGroups.slice(0, rowLimit).map(group => { const state = analyses[group.id], result = state?.result, open = expanded.has(group.id); return <article id={"analytics-group-" + group.id} key={group.id} className={"analyticsGroup" + (open ? " expanded" : "")}><div className="analyticsGroupHeading"><input type="checkbox" aria-label={`选择 ${group.author} ${timeText(group.time)} 的改动组`} checked={checked.has(group.id)} disabled={batch} onChange={e => { const value = e.target.checked; setChecked(previous => { const next = new Set(previous); value ? next.add(group.id) : next.delete(group.id); return next; }); }} /><button className="analyticsGroupToggle" aria-expanded={open} onClick={() => setExpanded(previous => { const next = new Set(previous); open ? next.delete(group.id) : next.add(group.id); return next; })}><Glyph name={open ? "down" : "right"} /><span><strong>{result?.summary || group.commits[group.commits.length - 1].subject || "无提交说明"}</strong><small>{group.author} · {timeText(group.time)} · {group.commits.length} 个提交 · {numberText(group.effective)} 行有效变更</small></span></button><span className={"analysisState " + (state?.status ?? "pending")}>{state?.status === "running" ? (result ? `重新分析中 · 保留 ${scoreText(difficultyOf(result))}/100` : "分析中…") : state?.status === "error" ? (result ? "本次失败，保留上次结果" : "分析失败") : result ? `难度 ${scoreText(difficultyOf(result))}/100` : "待分析"}</span></div>{open && <div className="analyticsGroupBody">{state?.error && <div className="analyticsError" role="alert">{result && "本次分析未完成，已保留上次成功结果。"}{state.error}</div>}{result && <AnalysisDetails result={result} />}<div className="analyticsGroupCommits">{group.commits.map(c => <button key={c.id} onClick={() => setInspect(c)}><code>{c.id.slice(0, 8)}</code><span>{c.subject}</span><Glyph name="right" /></button>)}</div>{!result && <p className="analyticsMuted">展开提交可审阅文件与代码差异。</p>}</div>}</article>; })}</div>
          {!detailGroups.length && <p className="analyticsMuted">当前范围没有可分析的文本改动组。合并、二进制和已排除文件可在“全部提交”中查看。</p>}
        </>}
        {showCommits && <div className="analyticsCommitList">{detailCommits.slice(0, rowLimit).map(c => <button key={c.id} onClick={() => setInspect(c)}><code>{c.id.slice(0, 8)}</code><span>{c.subject}<small>{c.author} · {timeText(c.time)}{c.parents.length > 1 ? " · 合并提交" : ""}</small></span><b>+{numberText(totals([c]).added)} / −{numberText(totals([c]).deleted)}</b><Glyph name="right" /></button>)}</div>}
        {(showCommits ? detailCommits.length : detailGroups.length) > rowLimit && <button className="analyticsTextButton" onClick={() => setRowLimit(n => n + 30)}>加载更多明细</button>}
      </section>
      <details className="analyticsScoringRules"><summary>百分制评分如何理解？</summary><p>AI 对逻辑复杂度、影响范围、风险处理复杂度、验证成本四项按五个档位判断，再换算为 20、40、60、80、100 分。单组改动难度为四项评分的算术平均值，成员和时段评分再按已分析改动组等权平均，不累计评分。</p><p>未分析组留空，重新分析失败时保留上次成功评分。每组对应最后一条提交所在时段，因此同一范围切换时间粒度不会重复计算样本。分组调整会改变样本边界，比较成员时请同时查看分析组数、类型和覆盖率。</p><p>默认档位需结合团队典型样本校准。高分反映复杂度、影响范围、处理或验证成本较高；实际工时、业务价值、代码质量和测试是否通过需要其他证据。</p></details>
      <p className="analyticsBottomNote">评分和综合评价基于可见代码差异与必要上下文。成员评分为其已分析改动的均值，成员评价列表展示每组的原始 AI 评价。{aiStatus.ruleVersion ? ` 当前评分规则：${aiStatus.ruleVersion}。` : ""}</p>
      {settingsOpen && <AiSettings initial={aiStatus} changed={setAiStatus} saved={settingsSaved} pendingCount={pendingAnalysis?.groups.length} close={closeSettings} />}
      {aliasOpen && <AliasSettings commits={commits} aliases={aliases} change={changeAliases} close={() => setAliasOpen(false)} />}
    </section>
    {inspect && <CommitDetails key={inspect.id} root={root} commit={inspect} refs={refs.filter(r => r.tip === inspect.id)} head={head} onClose={() => setInspect(null)} />}
  </div>;
}
