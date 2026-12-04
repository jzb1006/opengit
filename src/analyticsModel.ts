export type Category = "code" | "test" | "docs" | "config" | "generated" | "lock" | "vendor" | "other";
export type StatFile = { path: string; old: string | null; added: number; deleted: number; binary: boolean; category: Category; excluded: boolean };
export type CommitStat = { id: string; parents: string[]; subject: string; author: string; email: string; time: number; files: StatFile[] };
export type Report = { commits: CommitStat[]; shallow: boolean; warnings: string[]; scanned: number };
export type Grain = "hour" | "day" | "week" | "month";
export type FactorKey = "logic" | "scope" | "risk" | "validation";
export type FactorScores = Record<FactorKey, number>;
export type ScoreMetric = "difficulty" | FactorKey;
export type Metric = "effective" | "added" | "deleted" | "commits" | ScoreMetric;
export type Aliases = Record<string, string>;
export type AiStatus = { configured: boolean; model: string; ruleVersion: string; persistent: boolean };
export type Analysis = {
  key: string; model: string; ruleVersion: string; analyzedAt: number; cached: boolean; points: number;
  difficulty: "low" | "medium" | "high" | "veryHigh";
  kind: "feature" | "fix" | "refactor" | "test" | "docs" | "maintenance";
  summary: string; evaluation?: string; factors: Record<FactorKey, number>;
  evidence: { path: string; reason: string }[]; confidence: "low" | "medium" | "high";
  limitations: string[]; tokens: number; analyzedLines: number; omittedLines: number; analyzedFiles: number; omittedFiles: number;
};
export type AnalysisState = { status: "running" | "done" | "error"; result?: Analysis; error?: string };
export type AnalysisMap = Record<string, AnalysisState>;
export type Group = { id: string; authorKey: string; author: string; email: string; time: number; commits: CommitStat[]; effective: number };
export type Totals = { added: number; deleted: number; effective: number; rawAdded: number; rawDeleted: number; commits: number; authors: number; files: number; merges: number; binaries: number; excluded: number };
export type ScoreSummary = { count: number; difficulty: number | null; factors: FactorScores | null };
export type Member = Totals & { key: string; name: string; emails: string[]; difficulty: number | null; scores: FactorScores | null; groups: number; analyzed: number; kinds: Partial<Record<Analysis["kind"], number>>; difficulties: Partial<Record<Analysis["difficulty"], number>> };
export type Bucket = { start: number; end: number; effective: number; added: number; deleted: number; commits: number; difficulty: number | null; logic: number | null; scope: number | null; risk: number | null; validation: number | null; analyzed: number; members: Record<string, number>; memberSamples: Record<string, number> };

export const categoryLabels: Record<Category, string> = { code: "业务代码", test: "测试", docs: "文档", config: "配置", generated: "生成文件", lock: "依赖锁文件", vendor: "第三方代码", other: "其他" };
export const factorKeys = ["logic", "scope", "risk", "validation"] as const;
export const factorLabels: Record<FactorKey, string> = { logic: "逻辑复杂度", scope: "影响范围", risk: "风险处理复杂度", validation: "验证成本" };
export const factorAnchors: Record<FactorKey, readonly [string, string, string, string, string]> = {
  logic: ["文案或机械调整", "简单局部逻辑", "多分支或算法", "复杂状态或并发", "大范围核心逻辑"],
  scope: ["局部函数", "文件内", "单模块", "跨模块", "跨系统或兼容性契约"],
  risk: ["静态展示", "局部行为变化", "业务状态校验", "并发或数据迁移", "核心安全或资金逻辑"],
  validation: ["直接检查", "局部单元测试", "多路径或集成验证", "跨层状态组合", "跨系统兼容或复杂迁移"],
};
export const metricLabels: Record<Metric, string> = { effective: "有效变更量", added: "新增行数", deleted: "删除行数", commits: "提交次数", difficulty: "平均改动难度", logic: "平均逻辑复杂度", scope: "平均影响范围", risk: "平均风险处理复杂度", validation: "平均验证成本" };
export const kindLabels: Record<Analysis["kind"], string> = { feature: "功能", fix: "修复", refactor: "重构", test: "测试", docs: "文档", maintenance: "维护" };
export const difficultyLabels: Record<Analysis["difficulty"], string> = { low: "较低", medium: "中等", high: "较高", veryHigh: "很高" };
export const confidenceLabels: Record<Analysis["confidence"], string> = { low: "低", medium: "中", high: "高" };
export const chartColors = ["#7360e8", "#28b8c0", "#e788a6", "#e7ad55", "#7695d9", "#81ad7b", "#b68bd2", "#9aa6b5"];
export const numberText = (value: number) => new Intl.NumberFormat("zh-CN").format(value);
export function isScoreMetric(metric: Metric): metric is ScoreMetric { return metric === "difficulty" || factorKeys.some(key => key === metric); }
export function scoresOf(result: Pick<Analysis, "factors">): FactorScores {
  return { logic: result.factors.logic * 20, scope: result.factors.scope * 20, risk: result.factors.risk * 20, validation: result.factors.validation * 20 };
}
export function difficultyOf(result: Pick<Analysis, "factors">): number {
  return (result.factors.logic + result.factors.scope + result.factors.risk + result.factors.validation) / 4 * 20;
}
export function scoreSummary(groups: Group[], analyses: AnalysisMap): ScoreSummary {
  const sums: FactorScores = { logic: 0, scope: 0, risk: 0, validation: 0 };
  let count = 0;
  for (const group of groups) {
    const result = analyses[group.id]?.result;
    if (!result) continue;
    count++;
    for (const key of factorKeys) sums[key] += result.factors[key];
  }
  if (!count) return { count: 0, difficulty: null, factors: null };
  const difficulty = factorKeys.reduce((sum, key) => sum + sums[key], 0) / (count * 4) * 20;
  return { count, difficulty, factors: { logic: sums.logic / count * 20, scope: sums.scope / count * 20, risk: sums.risk / count * 20, validation: sums.validation / count * 20 } };
}
export function dateInput(value: Date) { return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`; }
export function dateRange(from: string, to: string): { since: number; until: number } | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) return null;
  const start = new Date(from + "T00:00:00"), end = new Date(to + "T00:00:00");
  if (dateInput(start) !== from || dateInput(end) !== to || start > end) return null;
  end.setDate(end.getDate() + 1);
  return { since: start.getTime() / 1000, until: end.getTime() / 1000 };
}
export function recentRange(days: number) {
  const end = new Date(), start = new Date();
  start.setDate(start.getDate() - days + 1);
  return { from: dateInput(start), to: dateInput(end) };
}
export const rawIdentity = (commit: Pick<CommitStat, "email" | "author">) => commit.email.trim().toLowerCase() || "name:" + commit.author;
export function identity(commit: Pick<CommitStat, "email" | "author">, aliases: Aliases) {
  let key = rawIdentity(commit);
  const seen = new Set<string>();
  while (Object.hasOwn(aliases, key) && aliases[key] && !seen.has(key)) { seen.add(key); key = aliases[key]; }
  return seen.has(key) ? rawIdentity(commit) : key;
}
export function totals(commits: CommitStat[]): Totals {
  let added = 0, deleted = 0, rawAdded = 0, rawDeleted = 0, merges = 0, binaries = 0, excluded = 0;
  const authors = new Set<string>(), files = new Set<string>();
  for (const c of commits) {
    authors.add(rawIdentity(c));
    if (c.parents.length > 1) merges++;
    for (const f of c.files) {
      files.add(f.path); rawAdded += f.added; rawDeleted += f.deleted;
      if (f.binary) binaries++;
      if (f.excluded) excluded++;
      if (!f.excluded && !f.binary) { added += f.added; deleted += f.deleted; }
    }
  }
  return { added, deleted, effective: added + deleted, rawAdded, rawDeleted, commits: commits.length, authors: authors.size, files: files.size, merges, binaries, excluded };
}
export function eligible(commit: CommitStat) { return commit.parents.length <= 1 && commit.files.some(f => !f.excluded && !f.binary && f.added + f.deleted > 0); }
export function makeGroup(commits: CommitStat[]): Group {
  const sorted = [...commits].sort((a, b) => a.time - b.time || a.id.localeCompare(b.id));
  const last = sorted[sorted.length - 1];
  return { id: sorted.map(c => c.id).sort().join(":"), authorKey: rawIdentity(last), author: last.author, email: last.email, time: last.time, commits: sorted, effective: totals(sorted).effective };
}
export function groupCommits(commits: CommitStat[]): Group[] {
  const groups = new Map<string, CommitStat[]>();
  for (const commit of commits.filter(eligible)) {
    const key = JSON.stringify([rawIdentity(commit), dateInput(new Date(commit.time * 1000))]);
    const rows = groups.get(key) ?? []; rows.push(commit); groups.set(key, rows);
  }
  return [...groups.values()].map(makeGroup).sort((a, b) => b.time - a.time);
}
export function bucketStart(time: number, grain: Grain): number {
  const d = new Date(time * 1000);
  d.setHours(0, 0, 0, 0);
  // Midnight anchors both lookup and iteration across fractional DST changes.
  if (grain === "hour") { const midnight = d.getTime() / 1000; return midnight + Math.floor((time - midnight) / 3600) * 3600; }
  if (grain === "week") d.setDate(d.getDate() - (d.getDay() + 6) % 7);
  if (grain === "month") d.setDate(1);
  return d.getTime() / 1000;
}
export function bucketEnd(start: number, grain: Grain): number {
  const d = new Date(start * 1000);
  if (grain === "hour") {
    d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + 1);
    return Math.min(start + 3600, d.getTime() / 1000);
  }
  if (grain === "month") d.setMonth(d.getMonth() + 1);
  else d.setDate(d.getDate() + (grain === "week" ? 7 : 1));
  return d.getTime() / 1000;
}
export function bucketLabel(start: number, grain: Grain, full = false) {
  const d = new Date(start * 1000);
  if (grain === "month") return `${d.getFullYear()}/${d.getMonth() + 1}`;
  const day = `${full ? d.getFullYear() + "/" : ""}${d.getMonth() + 1}/${d.getDate()}`;
  return grain === "hour" ? `${day} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}` : grain === "week" ? day + " 起" : day;
}
export function buckets(commits: CommitStat[], groups: Group[], analyses: AnalysisMap, aliases: Aliases, since: number, until: number, grain: Grain, metric: Metric): Bucket[] {
  const list: Bucket[] = [], lookup = new Map<number, Bucket>();
  const scoredGroups = new Map<number, Group[]>();
  for (let start = bucketStart(since, grain); start < until; start = bucketEnd(start, grain)) {
    const item: Bucket = { start, end: bucketEnd(start, grain), effective: 0, added: 0, deleted: 0, commits: 0, difficulty: null, logic: null, scope: null, risk: null, validation: null, analyzed: 0, members: Object.create(null) as Record<string, number>, memberSamples: Object.create(null) as Record<string, number> };
    list.push(item); lookup.set(start, item);
  }
  for (const c of commits) {
    if (c.time < since || c.time >= until) continue;
    const bucket = lookup.get(bucketStart(c.time, grain)); if (!bucket) continue;
    const t = totals([c]); bucket.added += t.added; bucket.deleted += t.deleted; bucket.effective += t.effective; bucket.commits++;
    const key = identity(c, aliases);
    if (!isScoreMetric(metric)) bucket.members[key] = (bucket.members[key] ?? 0) + (metric === "commits" ? 1 : t[metric]);
  }
  for (const g of groups) {
    const result = analyses[g.id]?.result;
    if (!result || g.time < since || g.time >= until) continue;
    const start = bucketStart(g.time, grain);
    if (!lookup.has(start)) continue;
    const own = scoredGroups.get(start) ?? []; own.push(g); scoredGroups.set(start, own);
  }
  for (const bucket of list) {
    const own = scoredGroups.get(bucket.start) ?? [], summary = scoreSummary(own, analyses);
    bucket.analyzed = summary.count; bucket.difficulty = summary.difficulty;
    if (summary.factors) for (const key of factorKeys) bucket[key] = summary.factors[key];
    if (!isScoreMetric(metric)) continue;
    const byMember = new Map<string, Group[]>();
    for (const group of own) {
      const key = identity(group.commits[0], aliases), memberGroups = byMember.get(key) ?? [];
      memberGroups.push(group); byMember.set(key, memberGroups);
    }
    for (const [key, memberGroups] of byMember) {
      const member = scoreSummary(memberGroups, analyses);
      // Each member entry has at least one completed analysis; absent members stay absent.
      bucket.members[key] = metric === "difficulty" ? member.difficulty! : member.factors![metric];
      bucket.memberSamples[key] = member.count;
    }
  }
  return list;
}
export function members(commits: CommitStat[], groups: Group[], analyses: AnalysisMap, aliases: Aliases): Member[] {
  const rows = new Map<string, CommitStat[]>();
  for (const c of commits) { const key = identity(c, aliases), list = rows.get(key) ?? []; list.push(c); rows.set(key, list); }
  return [...rows].map(([key, items]) => {
    const ownGroups = groups.filter(g => identity(g.commits[0], aliases) === key);
    const done = ownGroups.filter(g => analyses[g.id]?.result);
    const summary = scoreSummary(ownGroups, analyses);
    const representative = items.find(c => rawIdentity(c) === key) ?? items[0];
    const kinds: Member["kinds"] = {}, difficulties: Member["difficulties"] = {};
    for (const g of done) { const r = analyses[g.id].result!; kinds[r.kind] = (kinds[r.kind] ?? 0) + 1; difficulties[r.difficulty] = (difficulties[r.difficulty] ?? 0) + 1; }
    return { ...totals(items), key, name: representative.author, emails: [...new Set(items.map(c => c.email))], difficulty: summary.difficulty, scores: summary.factors, groups: ownGroups.length, analyzed: summary.count, kinds, difficulties };
  });
}
export function coverage(groups: Group[], analyses: AnalysisMap) {
  const completed = groups.filter(g => analyses[g.id]?.result);
  const lines = groups.reduce((n, g) => n + g.effective, 0);
  return { done: completed.length, total: groups.length, groups: groups.length ? completed.length / groups.length : 0, lines: lines ? completed.reduce((n, g) => n + analyses[g.id].result!.analyzedLines, 0) / lines : 0 };
}
