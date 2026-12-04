import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";

// Exercise the production model directly without adding a frontend test runtime.
const source = readFileSync(new URL("../src/analyticsModel.ts", import.meta.url), "utf8");
const output = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 } }).outputText;
const model = await import("data:text/javascript;base64," + Buffer.from(output).toString("base64"));
const time = text => new Date(text).getTime() / 1000;
const file = (added, deleted, extra = {}) => ({ path: "src/app.ts", old: null, added, deleted, binary: false, category: "code", excluded: false, ...extra });
const commit = (id, at, extra = {}) => ({ id, parents: ["parent"], subject: "change", author: "Ada", email: "ada@example.test", time: time(at), files: [file(5, 2)], ...extra });
const result = (factors = 3, analyzedLines = 7) => ({ status: "done", result: {
  key: "fixture", model: "deepseek-flash", ruleVersion: "git-effort-v1", analyzedAt: 1_700_000_000,
  cached: false, points: 3, difficulty: "medium", kind: "fix", summary: "改善可见的状态处理",
  factors: typeof factors === "number" ? { logic: factors, scope: factors, risk: factors, validation: factors } : factors,
  evidence: [{ path: "src/app.ts", reason: "增加输入状态校验" }], confidence: "medium",
  limitations: ["未运行测试"], tokens: 100, analyzedLines, omittedLines: 0, analyzedFiles: 1, omittedFiles: 0,
} });
const closeTo = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-10, `${actual} != ${expected}`);

test("inclusive dates reject invalid calendars and end at the next local midnight", () => {
  assert.equal(model.dateRange("2026-02-30", "2026-03-01"), null);
  assert.equal(model.dateRange("2026-12-03", "2026-12-02"), null);
  const range = model.dateRange("2026-12-02", "2026-12-03");
  assert.equal(range.since, time("2026-12-02T00:00:00"));
  assert.equal(range.until, time("2026-12-04T00:00:00"));
});

test("effective changes preserve deletions, exclude generated/binary files and count merges", () => {
  const rows = [commit("a", "2026-12-02T10:00:00", { files: [file(1, 8), file(100, 0, { path: "dist/app.js", excluded: true, category: "generated" }), file(0, 0, { path: "logo.png", binary: true })] }),
    commit("merge", "2026-12-02T11:00:00", { parents: ["a", "b"], files: [] })];
  const totals = model.totals(rows);
  assert.equal(totals.effective, 9);
  assert.equal(totals.deleted, 8);
  assert.equal(totals.rawAdded, 101);
  assert.equal(totals.binaries, 1);
  assert.equal(totals.merges, 1);
  assert.equal(totals.files, 3);
  assert.equal(model.groupCommits(rows).length, 1);
});

test("candidate grouping follows canonical author/day and is stable under commit ordering", () => {
  const rows = [commit("b", "2026-12-02T11:00:00"), commit("a", "2026-12-02T10:00:00"), commit("c", "2026-12-03T10:00:00"), commit("d", "2026-12-02T10:00:00", { author: "Bo", email: "bo@example.test" })];
  const groups = model.groupCommits(rows);
  assert.equal(groups.length, 3);
  const combined = groups.find(g => g.commits.length === 2);
  assert.equal(combined.id, "a:b");
  assert.equal(combined.time, rows[0].time);
  assert.deepEqual(model.groupCommits([...rows].reverse()), groups);
});

test("alias chains merge member totals without changing AI group ownership", () => {
  const rows = [commit("a", "2026-12-02T10:00:00"), commit("b", "2026-12-02T11:00:00", { email: "ada+work@example.test" })];
  const groups = model.groupCommits(rows);
  const aliases = { "ada+work@example.test": "old@example.test", "old@example.test": "ada@example.test" };
  assert.equal(groups.length, 2);
  const people = model.members(rows, groups, {}, aliases);
  assert.equal(people.length, 1);
  assert.equal(people[0].effective, 14);
  assert.equal(people[0].groups, 2);
  assert.equal(model.identity(rows[0], { "ada@example.test": "other", other: "ada@example.test" }), "ada@example.test");
});

test("all grains preserve raw totals and assign score samples once at group completion", () => {
  const rows = [commit("a", "2026-11-30T23:15:00"), commit("b", "2026-12-01T09:30:00"), commit("c", "2026-12-02T10:00:00")];
  const groups = model.groupCommits(rows), analyses = Object.fromEntries(groups.map(g => [g.id, result(3)]));
  const since = time("2026-11-30T00:00:00"), until = time("2026-12-04T00:00:00");
  for (const grain of ["hour", "day", "week", "month"]) {
    const bins = model.buckets(rows, groups, analyses, {}, since, until, grain, "difficulty");
    assert.equal(bins.reduce((n, b) => n + b.commits, 0), 3, grain);
    assert.equal(bins.reduce((n, b) => n + b.effective, 0), 21, grain);
    assert.equal(bins.reduce((n, b) => n + b.analyzed, 0), 3, grain);
    assert.equal(bins.reduce((n, b) => n + (b.difficulty ?? 0) * b.analyzed, 0) / 3, 60, grain);
    assert.ok(bins.filter(b => b.analyzed).every(b => b.members["ada@example.test"] === 60), grain);
  }
  assert.equal(new Date(model.bucketStart(time("2026-12-06T10:00:00"), "week") * 1000).getDay(), 1);
});

test("zero buckets exist and range boundaries are half open", () => {
  const since = time("2026-12-01T00:00:00"), until = time("2026-12-04T00:00:00");
  const rows = [commit("inside", "2026-12-01T00:00:00"), commit("outside", "2026-12-04T00:00:00")];
  const bins = model.buckets(rows, [], {}, {}, since, until, "day", "commits");
  assert.deepEqual(bins.map(b => b.commits), [1, 0, 0]);
});

test("analysis coverage keeps errors and pending work out of completed totals", () => {
  const groups = model.groupCommits([commit("a", "2026-12-01T10:00:00"), commit("b", "2026-12-02T10:00:00", { files: [file(21, 0)] })]);
  const analyses = { a: result(2), b: { status: "error", error: "timeout" } };
  const coverage = model.coverage(groups, analyses);
  assert.equal(coverage.done, 1);
  assert.equal(coverage.groups, 0.5);
  assert.equal(coverage.lines, 0.25);
  assert.equal(model.members(groups.flatMap(g => g.commits), groups, analyses, {})[0].difficulty, 40);
});

test("local calendar days handle daylight saving without losing hours", () => {
  const previous = process.env.TZ;
  process.env.TZ = "America/New_York";
  try {
    for (const [day, hours] of [["2026-03-08", 23], ["2026-11-01", 25]]) {
      const { since, until } = model.dateRange(day, day);
      assert.equal((until - since) / 3600, hours);
      assert.equal(model.buckets([], [], {}, {}, since, until, "hour", "commits").length, hours);
      assert.equal(model.buckets([], [], {}, {}, since, until, "day", "commits").length, 1);
    }
  } finally { if (previous === undefined) delete process.env.TZ; else process.env.TZ = previous; }
});


test("unusual Git identities never collide with object prototypes", () => {
  for (const email of ["constructor", "toString", "__proto__"]) {
    const row = commit("special", "2026-12-02T10:00:00", { email });
    const since = time("2026-12-02T00:00:00"), until = time("2026-12-03T00:00:00");
    const key = email.toLowerCase();
    assert.equal(model.identity(row, {}), key);
    assert.equal(model.buckets([row], [], {}, {}, since, until, "day", "effective")[0].members[key], 7);
  }
});

test("partial AI inputs lower effective-line coverage even when the group completed", () => {
  const groups = model.groupCommits([commit("a", "2026-12-02T10:00:00")]);
  const coverage = model.coverage(groups, { a: result(2, 3) });
  assert.equal(coverage.groups, 1);
  assert.equal(coverage.lines, 3 / 7);
});


test("reanalysis errors and cancellation preserve the last successful contribution", () => {
  const rows = [commit("a", "2026-12-02T10:00:00")], groups = model.groupCommits(rows);
  for (const status of ["running", "error"]) {
    const analyses = { a: { ...result(3), status, error: "retry cancelled" } };
    assert.equal(model.members(rows, groups, analyses, {})[0].difficulty, 60);
    assert.equal(model.coverage(groups, analyses).done, 1);
    assert.equal(model.scoreSummary(groups, analyses).difficulty, 60);
    const chart = model.buckets(rows, groups, analyses, {}, time("2026-12-02T00:00:00"), time("2026-12-03T00:00:00"), "day", "difficulty");
    assert.equal(chart[0].difficulty, 60);
    assert.equal(chart[0].analyzed, 1);
  }
});


test("half-hour daylight saving and the following midnight preserve every commit", () => {
  const previous = process.env.TZ;
  process.env.TZ = "Australia/Lord_Howe";
  try {
    for (const [day, nextDay, hours] of [["2026-10-04", "2026-10-05", 23.5], ["2026-04-05", "2026-04-06", 24.5]]) {
      const single = model.dateRange(day, day);
      assert.equal((single.until - single.since) / 3600, hours);
      const range = model.dateRange(day, nextDay);
      const rows = [commit("a", day + "T03:15:00"), commit("b", day + "T23:45:00"), commit("c", nextDay + "T00:15:00")];
      for (const grain of ["hour", "day", "week", "month"]) {
        const bins = model.buckets(rows, [], {}, {}, range.since, range.until, grain, "commits");
        assert.equal(bins.reduce((n, b) => n + b.commits, 0), 3, day + " " + grain);
        assert.equal(bins.reduce((n, b) => n + b.effective, 0), 21, day + " " + grain);
      }
    }
  } finally { if (previous === undefined) delete process.env.TZ; else process.env.TZ = previous; }
});

test("percentage scores preserve the four factor anchors and ignore legacy effort points", () => {
  const analysis = result({ logic: 1, scope: 2, risk: 4, validation: 5 }).result;
  assert.deepEqual(model.scoresOf(analysis), { logic: 20, scope: 40, risk: 80, validation: 100 });
  assert.equal(model.difficultyOf(analysis), 60);
  assert.equal(model.difficultyOf(result(1).result), 20);
  assert.equal(model.difficultyOf(result(5).result), 100);
  assert.equal(model.difficultyOf({ ...analysis, points: 999 }), 60);
  assert.equal(model.factorLabels.risk, "风险处理复杂度");
  for (const key of model.factorKeys) {
    assert.equal(model.factorAnchors[key].length, 5);
    assert.equal(model.isScoreMetric(key), true);
    assert.ok(model.metricLabels[key].startsWith("平均"));
  }
  assert.equal(model.metricLabels.difficulty, "平均改动难度");
  assert.equal(model.isScoreMetric("difficulty"), true);
  for (const key of ["effective", "added", "deleted", "commits"]) assert.equal(model.isScoreMetric(key), false);
  assert.ok(!Object.hasOwn(model.metricLabels, "points"));
});

test("score summaries average original factors without premature rounding or line weighting", () => {
  const rows = [commit("a", "2026-12-01T10:00:00"), commit("b", "2026-12-02T10:00:00", { files: [file(1000, 0)] }), commit("c", "2026-12-03T10:00:00")];
  const groups = model.groupCommits(rows);
  const analyses = {
    a: result({ logic: 1, scope: 2, risk: 3, validation: 4 }),
    b: result({ logic: 2, scope: 3, risk: 4, validation: 5 }),
    c: result({ logic: 2, scope: 1, risk: 1, validation: 1 }),
  };
  const summary = model.scoreSummary(groups, analyses);
  assert.equal(summary.count, 3);
  closeTo(summary.factors.logic, 5 / 3 * 20);
  assert.equal(summary.factors.scope, 40);
  closeTo(summary.factors.risk, 8 / 3 * 20);
  closeTo(summary.factors.validation, 10 / 3 * 20);
  closeTo(summary.difficulty, 29 / 12 * 20);
  const person = model.members(rows, groups, analyses, {})[0];
  assert.equal(person.analyzed, 3);
  assert.deepEqual(person.scores, summary.factors);
  assert.equal(person.difficulty, summary.difficulty);
  assert.ok(!Object.hasOwn(person, "points"));
});

test("unanalysed scores remain null while raw metrics and empty buckets remain zero", () => {
  const rows = [commit("pending", "2026-12-02T10:00:00"), commit("failed", "2026-12-03T10:00:00")];
  const groups = model.groupCommits(rows), analyses = { failed: { status: "error", error: "network unavailable" } };
  assert.deepEqual(model.scoreSummary(groups, analyses), { count: 0, difficulty: null, factors: null });
  assert.deepEqual(model.scoreSummary([], analyses), { count: 0, difficulty: null, factors: null });
  const person = model.members(rows, groups, analyses, {})[0];
  assert.equal(person.difficulty, null); assert.equal(person.scores, null); assert.equal(person.analyzed, 0);
  const bins = model.buckets(rows, groups, analyses, {}, time("2026-12-01T00:00:00"), time("2026-12-04T00:00:00"), "day", "logic");
  assert.deepEqual(bins.map(b => b.commits), [0, 1, 1]);
  assert.deepEqual(bins.map(b => b.effective), [0, 7, 7]);
  for (const bucket of bins) {
    assert.equal(bucket.analyzed, 0);
    for (const key of ["difficulty", ...model.factorKeys]) assert.equal(bucket[key], null);
    assert.equal(Object.keys(bucket.members).length, 0);
    assert.ok(!Object.hasOwn(bucket, "points"));
  }
});

test("member aliases and chart comparisons average each analysed group equally", () => {
  const rows = [commit("a", "2026-12-02T10:00:00"),
    commit("b", "2026-12-02T10:15:00", { email: "ada+work@example.test" }),
    commit("c", "2026-12-02T10:30:00", { author: "Bo", email: "bo@example.test" })];
  const groups = model.groupCommits(rows), analyses = { a: result(1), b: result(5), c: result(2) };
  const aliases = { "ada+work@example.test": "ada@example.test" };
  const people = model.members(rows, groups, analyses, aliases);
  const ada = people.find(person => person.key === "ada@example.test");
  assert.equal(ada.groups, 2); assert.equal(ada.analyzed, 2); assert.equal(ada.difficulty, 60);
  assert.deepEqual(ada.scores, { logic: 60, scope: 60, risk: 60, validation: 60 });
  const range = model.dateRange("2026-12-02", "2026-12-02");
  for (const metric of ["difficulty", ...model.factorKeys]) {
    const [bucket] = model.buckets(rows, groups, analyses, aliases, range.since, range.until, "day", metric);
    assert.equal(bucket.members["ada@example.test"], 60);
    assert.equal(bucket.members["bo@example.test"], 40);
    closeTo(bucket[metric], 160 / 3);
    assert.equal(bucket.analyzed, 3);
  }
  const [raw] = model.buckets(rows, groups, analyses, aliases, range.since, range.until, "day", "effective");
  assert.equal(raw.members["ada@example.test"], 14); assert.equal(raw.members["bo@example.test"], 7);
});

test("cross-grain score means conserve samples and require count-weighted rollups", () => {
  const rows = [commit("a", "2026-12-01T10:00:00"),
    commit("b", "2026-12-01T10:30:00", { author: "Bo", email: "bo@example.test" }),
    commit("c", "2026-12-02T11:00:00"), commit("pending", "2026-12-03T12:00:00")];
  const groups = model.groupCommits(rows), analyses = { a: result(1), b: result(1), c: result(5) };
  const since = time("2026-12-01T00:00:00"), until = time("2026-12-04T00:00:00");
  const overall = model.scoreSummary(groups, analyses);
  assert.equal(overall.count, 3); closeTo(overall.difficulty, 140 / 3);
  for (const grain of ["hour", "day", "week", "month"]) {
    const bins = model.buckets(rows, groups, analyses, {}, since, until, grain, "difficulty");
    const count = bins.reduce((sum, bucket) => sum + bucket.analyzed, 0);
    assert.equal(count, 3, grain);
    for (const metric of ["difficulty", ...model.factorKeys]) {
      closeTo(bins.reduce((sum, bucket) => sum + (bucket[metric] ?? 0) * bucket.analyzed, 0) / count, metric === "difficulty" ? overall.difficulty : overall.factors[metric]);
    }
    assert.equal(bins.reduce((sum, bucket) => sum + bucket.commits, 0), 4);
  }
  const days = model.buckets(rows, groups, analyses, {}, since, until, "day", "difficulty");
  assert.deepEqual(days.map(bucket => bucket.difficulty), [20, 100, null]);
  assert.notEqual((days[0].difficulty + days[1].difficulty) / 2, overall.difficulty);
});

test("group boundaries replace their score samples instead of adding obsolete analyses", () => {
  const rows = [commit("a", "2026-12-02T10:00:00"), commit("b", "2026-12-02T11:00:00")];
  const singles = rows.map(row => model.makeGroup([row])), merged = model.makeGroup(rows);
  const analyses = { a: result(1), b: result(5) };
  assert.equal(model.scoreSummary(singles, analyses).difficulty, 60);
  assert.deepEqual(model.scoreSummary([merged], analyses), { count: 0, difficulty: null, factors: null });
  const person = model.members(rows, [merged], analyses, {})[0];
  assert.equal(person.groups, 1); assert.equal(person.analyzed, 0); assert.equal(person.difficulty, null);
  analyses[merged.id] = result(4);
  assert.equal(model.scoreSummary([merged], analyses).difficulty, 80);
  const [bucket] = model.buckets(rows, [merged], analyses, {}, time("2026-12-02T00:00:00"), time("2026-12-03T00:00:00"), "day", "difficulty");
  assert.equal(bucket.difficulty, 80); assert.equal(bucket.analyzed, 1);
  const hours = model.buckets(rows, [merged], analyses, {}, time("2026-12-02T00:00:00"), time("2026-12-03T00:00:00"), "hour", "difficulty");
  assert.equal(hours.find(bucket => bucket.start === model.bucketStart(rows[0].time, "hour")).difficulty, null);
  assert.equal(hours.find(bucket => bucket.start === model.bucketStart(rows[1].time, "hour")).difficulty, 80);
});

test("large-team comparison exposes canonical sample counts for weighted other-member means", () => {
  const rows = Array.from({ length: 9 }, (_, index) => commit(`member-${index}`, "2026-12-02T10:00:00", { author: `Member ${index}`, email: `member${index}@example.test` }));
  rows.push(commit("member-7-alias", "2026-12-02T10:30:00", { author: "Member 7", email: "member7+work@example.test" }));
  const groups = rows.map(row => model.makeGroup([row]));
  const analyses = Object.fromEntries(rows.map((row, index) => [row.id, result(index === 7 ? 1 : index === 8 ? 5 : 3)]));
  const aliases = { "member7+work@example.test": "member7@example.test" };
  const since = time("2026-12-02T00:00:00"), until = time("2026-12-03T00:00:00");
  for (const metric of ["difficulty", ...model.factorKeys]) {
    const bins = model.buckets(rows, groups, analyses, aliases, since, until, "hour", metric);
    const bucket = bins.find(item => item.analyzed);
    assert.equal(bucket.analyzed, 10);
    assert.equal(Object.keys(bucket.memberSamples).length, 9);
    assert.equal(bucket.memberSamples["member7@example.test"], 2);
    assert.equal(bucket.memberSamples["member8@example.test"], 1);
    assert.equal(bucket.memberSamples["member7+work@example.test"], undefined);
    assert.equal(Object.values(bucket.memberSamples).reduce((sum, count) => sum + count, 0), bucket.analyzed);
    const other = ["member7@example.test", "member8@example.test"];
    const samples = other.reduce((sum, key) => sum + bucket.memberSamples[key], 0);
    const weighted = other.reduce((sum, key) => sum + bucket.members[key] * bucket.memberSamples[key], 0) / samples;
    assert.equal(weighted, 60);
    assert.notEqual(weighted, other.reduce((sum, key) => sum + bucket.members[key], 0));
    assert.notEqual(weighted, other.reduce((sum, key) => sum + bucket.members[key], 0) / other.length);
    assert.ok(bins.filter(item => !item.analyzed).every(item => Object.keys(item.memberSamples).length === 0));
  }
  const [raw] = model.buckets(rows, groups, analyses, aliases, since, until, "day", "effective");
  assert.equal(raw.members["member7@example.test"], 14);
  assert.equal(Object.keys(raw.memberSamples).length, 0);
});
