//! Read-only, complete-range statistics. Counts are changes, rather than a source-code census.
use crate::git::{command, gx, R};
use crate::log::valid_oid;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::Path;

const OUTPUT_LIMIT: usize = 32 * 1024 * 1024;
const COMMIT_LIMIT: usize = 50_000;
const BATCH: usize = 128;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Query {
    pub tip: String,
    pub since: i64,
    pub until: i64,
}

#[derive(Serialize)]
pub struct Report {
    pub commits: Vec<CommitStat>,
    pub shallow: bool,
    pub warnings: Vec<String>,
    pub scanned: u32,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct CommitStat {
    pub id: String,
    pub parents: Vec<String>,
    pub subject: String,
    pub author: String,
    pub email: String,
    pub time: i64,
    pub files: Vec<StatFile>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct StatFile {
    pub path: String,
    pub old: Option<String>,
    pub added: u64,
    pub deleted: u64,
    pub binary: bool,
    pub category: String,
    pub excluded: bool,
}

fn read(root: &Path, args: &[&str], input: Option<&str>) -> R<String> {
    let output = command(root, args, input, false, OUTPUT_LIMIT)?;
    if output.truncated {
        return Err("统计数据超过 32 MiB，请缩小日期范围；未返回不完整统计。".into());
    }
    Ok(output.text)
}

const FORMAT: &str = "--format=%H%x00%P%x00%s%x00%aN%x00%aE%x00%ct";

fn metadata(text: &str) -> R<Vec<CommitStat>> {
    let fields: Vec<_> = text.split_terminator('\0').collect();
    if fields.len() % 6 != 0 { return Err("Git 返回了不完整的提交统计。".into()); }
    fields.chunks_exact(6).map(|row| {
        if !valid_oid(row[0]) { return Err("Git 返回了无效的提交 ID。".into()); }
        let parents: Vec<String> = row[1].split_whitespace().map(str::to_owned).collect();
        if parents.iter().any(|id| !valid_oid(id)) { return Err("Git 返回了无效的父提交 ID。".into()); }
        Ok(CommitStat {
            id: row[0].into(), parents, subject: row[2].into(), author: row[3].into(),
            email: row[4].into(), time: row[5].parse().map_err(gx)?, files: Vec::new(),
        })
    }).collect()
}

fn shallow_boundaries(root: &Path) -> R<HashSet<String>> {
    if read(root, &["rev-parse", "--is-shallow-repository"], None)?.trim() != "true" {
        return Ok(HashSet::new());
    }
    let path = read(root, &["rev-parse", "--git-path", "shallow"], None)?;
    let contents = std::fs::read_to_string(root.join(path.trim())).map_err(gx)?;
    Ok(contents.lines().map(str::to_owned).collect())
}

fn git_date(seconds: i64) -> R<Option<String>> {
    // Git's approxidate silently substitutes other dates for small raw epochs and years >= 2100.
    // Optimize only within its reliable strict-ISO range; Rust always applies the exact interval.
    if !(0..4_102_444_800).contains(&seconds) { return Ok(None); }
    gix::date::Time::new(seconds, 0).format(gix::date::time::format::ISO8601_STRICT)
        .map(Some).map_err(gx)
}

pub fn query(root: &Path, q: &Query) -> R<Report> {
    if q.tip != "ALL" && !valid_oid(&q.tip) {
        return Err("请选择有效的统计分支。".into());
    }
    if q.since >= q.until { return Err("统计结束时间必须晚于开始时间。".into()); }
    let boundaries = shallow_boundaries(root)?;
    let shallow = !boundaries.is_empty();
    let mut warnings = vec!["按提交者时间统计；合并提交仅计提交数，其合并差异不重复计入，合并时独有的冲突解决改动也不计入。".into()];
    if shallow {
        warnings.push("当前为浅克隆，历史不完整；浅克隆边界缺少父提交，其变更量不计入。".into());
    }
    let repo = gix::open(root).map_err(gx)?;
    if repo.head().map_err(gx)?.is_unborn() && read(root, &["for-each-ref", "--count=1", "--format=%(refname)"], None)?.is_empty() {
        return Ok(Report { commits: Vec::new(), shallow, warnings, scanned: 0 });
    }
    // --since-as-filter visits the full ancestry, including a recent parent below an old-dated child.
    let since = git_date(q.since)?.map(|date| format!("--since-as-filter={date}"));
    let until = git_date(q.until - 1)?.map(|date| format!("--until={date}"));
    let count = format!("--max-count={}", COMMIT_LIMIT + 1);
    let revision = if q.tip == "ALL" { "--all" } else { &q.tip };
    let mut args = vec!["log", "--no-show-signature", "--no-notes", "--use-mailmap", "-z", FORMAT];
    if let Some(since) = &since { args.push(since); }
    if let Some(until) = &until { args.push(until); }
    // Never truncate a superset before Rust has filtered an unsupported date boundary.
    if since.is_some() && until.is_some() { args.push(&count); }
    args.extend([revision, "--"]);
    let raw = read(root, &args, None)?;
    let mut commits = metadata(&raw)?;
    let scanned = commits.len() as u32;
    commits.retain(|c| c.time >= q.since && c.time < q.until);
    if commits.len() > COMMIT_LIMIT {
        return Err("所选范围超过 50,000 条提交，请缩小日期范围；未返回不完整统计。".into());
    }
    fill_files(root, &mut commits, &boundaries)?;
    commits.sort_by(|a, b| b.time.cmp(&a.time).then_with(|| a.id.cmp(&b.id)));
    Ok(Report { commits, shallow, warnings, scanned })
}

/// Inspect immutable object IDs for AI analysis, using the same counting rules as the dashboard.
pub fn inspect(root: &Path, ids: &[String]) -> R<Vec<CommitStat>> {
    if ids.is_empty() || ids.len() > 500 {
        return Err("每次分析需要 1 至 500 条提交。".into());
    }
    if ids.iter().any(|id| !valid_oid(id)) { return Err("提交 ID 无效。".into()); }
    let boundaries = shallow_boundaries(root)?;
    let mut seen = HashSet::new();
    let ids: Vec<_> = ids.iter().filter(|id| seen.insert(id.as_str())).collect();
    let mut out = Vec::new();
    for batch in ids.chunks(BATCH) {
        let mut args = vec!["show", "--no-patch", "--no-show-signature", "--no-notes", "--use-mailmap", "-z", FORMAT];
        args.extend(batch.iter().map(|id| id.as_str()));
        args.push("--");
        out.extend(metadata(&read(root, &args, None)?)?);
    }
    fill_files(root, &mut out, &boundaries)?;
    out.sort_by(|a, b| a.time.cmp(&b.time).then_with(|| a.id.cmp(&b.id)));
    Ok(out)
}

fn fill_files(root: &Path, commits: &mut [CommitStat], boundaries: &HashSet<String>) -> R<()> {
    let indices: HashMap<_, _> = commits.iter().enumerate()
        .filter(|(_, c)| c.parents.len() < 2 && !boundaries.contains(&c.id))
        .map(|(i, c)| (c.id.clone(), i)).collect();
    let ids: Vec<_> = commits.iter().filter(|c| indices.contains_key(&c.id)).map(|c| c.id.as_str()).collect();
    let mut changes = HashMap::new();
    for batch in ids.chunks(BATCH) {
        let input = batch.join("\n") + "\n";
        let text = read(root, &["diff-tree", "--stdin", "--root", "-r", "-M", "--numstat", "-z", "--no-ext-diff", "--no-textconv", "--no-color"], Some(&input))?;
        for (id, files) in parse_numstat(&text)? {
            if !indices.contains_key(&id) { return Err("Git 返回了统计范围之外的差异。".into()); }
            changes.insert(id, files);
        }
    }
    for (id, index) in indices {
        commits[index].files = changes.remove(&id).unwrap_or_default();
    }
    Ok(())
}

fn parse_numstat(text: &str) -> R<HashMap<String, Vec<StatFile>>> {
    let mut out = HashMap::new();
    let mut current: Option<String> = None;
    let mut fields = text.split_terminator('\0');
    while let Some(field) = fields.next() {
        if valid_oid(field) {
            current = Some(field.to_owned());
            out.entry(field.to_owned()).or_insert_with(Vec::new);
            continue;
        }
        let id = current.as_ref().ok_or("Git 差异缺少提交 ID。")?;
        let mut pieces = field.splitn(3, '\t');
        let added = pieces.next().ok_or("Git 差异缺少新增行数。")?;
        let deleted = pieces.next().ok_or("Git 差异缺少删除行数。")?;
        let path = pieces.next().ok_or("Git 差异缺少文件路径。")?;
        let (path, old) = if path.is_empty() {
            let old = fields.next().ok_or("Git 返回了不完整的重命名路径。")?;
            let new = fields.next().ok_or("Git 返回了不完整的重命名路径。")?;
            (new, Some(old.to_owned()))
        } else { (path, None) };
        if path.is_empty() { return Err("Git 返回了空文件路径。".into()); }
        let binary = added == "-" && deleted == "-";
        let (added, deleted) = if binary { (0, 0) } else {
            (added.parse::<u64>().map_err(gx)?, deleted.parse::<u64>().map_err(gx)?)
        };
        let (category, excluded) = classify(path);
        let excluded = excluded || old.as_deref().is_some_and(|path| classify(path).1);
        out.get_mut(id).unwrap().push(StatFile { path: path.into(), old, added, deleted, binary, category: category.into(), excluded });
    }
    Ok(out)
}

fn classify(path: &str) -> (&'static str, bool) {
    let lower = path.to_lowercase();
    let parts: Vec<_> = lower.split('/').collect();
    let name = parts.last().copied().unwrap_or("");
    if parts.iter().any(|p| matches!(*p, "node_modules" | "vendor" | "third_party" | "third-party" | "pods")) {
        return ("vendor", true);
    }
    if matches!(name, "package-lock.json" | "npm-shrinkwrap.json" | "yarn.lock" | "pnpm-lock.yaml" | "cargo.lock" | "composer.lock" | "pipfile.lock" | "poetry.lock" | "gemfile.lock" | "packages.lock.json" | "uv.lock" | "bun.lock" | "bun.lockb" | "go.sum") {
        return ("lock", true);
    }
    if parts.iter().any(|p| matches!(*p, "dist" | "build" | "target" | "coverage" | ".next" | ".nuxt" | "__generated__" | "generated"))
        || name.ends_with(".min.js") || name.ends_with(".min.css") || name.ends_with(".map")
        || name.contains(".generated.") || name.contains(".pb.") || name.ends_with(".g.dart") {
        return ("generated", true);
    }
    if parts.iter().any(|p| matches!(*p, "test" | "tests" | "__tests__" | "spec" | "specs"))
        || name.contains(".test.") || name.contains(".spec.") || name.ends_with("_test.go") || name.starts_with("test_") {
        return ("test", false);
    }
    let extension = name.rsplit_once('.').map(|(_, e)| e).unwrap_or("");
    if parts.iter().any(|p| matches!(*p, "doc" | "docs")) || matches!(extension, "md" | "mdx" | "rst" | "txt" | "adoc") || matches!(name, "license" | "notice" | "readme") {
        return ("docs", false);
    }
    if matches!(extension, "json" | "yml" | "yaml" | "toml" | "ini" | "cfg" | "properties" | "xml") || name.starts_with(".env") || matches!(name, "dockerfile" | "makefile" | ".gitignore" | ".gitattributes") {
        return ("config", false);
    }
    if matches!(extension, "rs" | "ts" | "tsx" | "js" | "jsx" | "mjs" | "cjs" | "java" | "kt" | "kts" | "py" | "go" | "c" | "h" | "cc" | "cpp" | "hpp" | "cs" | "swift" | "m" | "mm" | "rb" | "php" | "vue" | "svelte" | "css" | "scss" | "less" | "html" | "sql" | "sh" | "bash" | "dart" | "ex" | "exs" | "erl" | "scala" | "clj" | "lua" | "r" | "pl" | "proto") {
        return ("code", false);
    }
    ("other", false)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::PathBuf;
    use std::process::Command;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::time::{SystemTime, UNIX_EPOCH};

    struct Fixture(PathBuf);
    impl Fixture {
        fn new() -> Self {
            static COUNTER: AtomicUsize = AtomicUsize::new(0);
            let stamp = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
            let path = std::env::temp_dir().join(format!("opengit-analytics-{}-{stamp}-{}", std::process::id(), COUNTER.fetch_add(1, Ordering::Relaxed)));
            fs::create_dir(&path).unwrap();
            let fixture = Self(path.canonicalize().unwrap());
            fixture.git(&["init", "-q", "--initial-branch=main"]);
            fixture
        }
        fn git(&self, args: &[&str]) -> String {
            self.git_at(args, 1_700_000_000, "Ada", "ada@example.test")
        }
        fn git_at(&self, args: &[&str], time: i64, author: &str, email: &str) -> String {
            let date = gix::date::Time::new(time, 0).format(gix::date::time::format::ISO8601_STRICT).unwrap();
            let output = Command::new("git").args(["-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false"])
                .arg("-c").arg(format!("core.hooksPath={}", self.0.join(".git/no-hooks").display()))
                .args(args).current_dir(&self.0)
                .env("GIT_CONFIG_NOSYSTEM", "1")
                .env("GIT_CONFIG_GLOBAL", if cfg!(windows) { "NUL" } else { "/dev/null" })
                .env("GIT_AUTHOR_NAME", author).env("GIT_AUTHOR_EMAIL", email)
                .env("GIT_COMMITTER_NAME", author).env("GIT_COMMITTER_EMAIL", email)
                .env("GIT_AUTHOR_DATE", &date)
                .env("GIT_COMMITTER_DATE", &date)
                .output().unwrap();
            assert!(output.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&output.stderr));
            String::from_utf8(output.stdout).unwrap().trim().into()
        }
        fn write(&self, path: &str, text: &str) {
            let full = self.0.join(path);
            fs::create_dir_all(full.parent().unwrap()).unwrap();
            fs::write(full, text).unwrap();
        }
        fn commit(&self, message: &str, time: i64) -> String {
            self.git(&["add", "--all"]);
            self.git_at(&["commit", "-qm", message], time, "Ada", "ada@example.test");
            self.git(&["rev-parse", "HEAD"])
        }
        fn all(&self) -> Report {
            query(&self.0, &Query { tip: "ALL".into(), since: 0, until: 2_000_000_000 }).unwrap()
        }
    }
    impl Drop for Fixture { fn drop(&mut self) { let _ = fs::remove_dir_all(&self.0); } }

    #[test]
    fn counts_root_changes_and_classifies_excluded_files() {
        let f = Fixture::new();
        f.write("src/main.rs", "one\ntwo\nthree\n");
        f.write("tests/flow.rs", "test\n");
        f.write("docs/guide.md", "documentation\n");
        f.write("package-lock.json", "generated lock\n");
        f.write("vendor/lib.js", "third party\n");
        f.write("dist/app.js", "generated bundle\n");
        f.write("config.yaml", "key: value\n");
        let id = f.commit("initial", 1_700_000_000);
        let report = f.all();
        assert_eq!(report.commits.len(), 1);
        assert_eq!(report.commits[0].id, id);
        let files = &report.commits[0].files;
        let source = files.iter().find(|x| x.path == "src/main.rs").unwrap();
        assert_eq!((source.added, source.deleted, source.category.as_str()), (3, 0, "code"));
        assert_eq!(files.iter().filter(|x| x.excluded).count(), 3);
        assert_eq!(files.iter().find(|x| x.path == "tests/flow.rs").unwrap().category, "test");
        assert_eq!(files.iter().find(|x| x.path == "docs/guide.md").unwrap().category, "docs");
        assert_eq!(files.iter().find(|x| x.path == "config.yaml").unwrap().category, "config");
        assert!(!report.shallow);
    }

    #[test]
    fn range_is_half_open_and_visits_non_monotonic_history() {
        let f = Fixture::new();
        f.write("a.rs", "one\n");
        let root = f.commit("root", 1_700_000_100);
        f.write("a.rs", "one\ntwo\n");
        f.commit("old-dated child", 1_600_000_000);
        f.write("a.rs", "one\ntwo\nthree\n");
        let newest = f.commit("at upper bound", 1_700_000_200);
        let report = query(&f.0, &Query { tip: newest, since: 1_700_000_100, until: 1_700_000_200 }).unwrap();
        assert_eq!(report.commits.len(), 1);
        assert_eq!(report.commits[0].id, root);
        assert_eq!(report.commits[0].files[0].added, 1);
    }

    #[test]
    fn epoch_zero_small_timestamps_and_extreme_boundaries_are_exact() {
        let f = Fixture::new();
        let mut ids = Vec::new();
        for (index, time) in [0, 1, 42, 86_400].into_iter().enumerate() {
            f.write("a.rs", &format!("version {index}\n"));
            ids.push(f.commit(&format!("epoch {time}"), time));
        }
        for (index, since) in [0, 1, 42, 86_400].into_iter().enumerate() {
            let report = query(&f.0, &Query { tip: "ALL".into(), since, until: since + 1 }).unwrap();
            assert_eq!(report.commits.len(), 1, "since={since}");
            assert_eq!(report.commits[0].id, ids[index]);
        }
        let full = query(&f.0, &Query { tip: "ALL".into(), since: i64::MIN, until: i64::MAX }).unwrap();
        assert_eq!(full.commits.len(), 4);
        assert!(query(&f.0, &Query { tip: "ALL".into(), since: i64::MAX - 1, until: i64::MAX }).unwrap().commits.is_empty());
        assert!(query(&f.0, &Query { tip: "ALL".into(), since: i64::MIN, until: i64::MIN + 1 }).unwrap().commits.is_empty());
    }

    #[test]
    fn modifications_deletions_and_empty_commits_use_parent_diffs() {
        let f = Fixture::new();
        f.write("a.rs", "one\ntwo\nthree\n");
        f.commit("root", 1_700_000_000);
        f.write("a.rs", "one\nfour\n");
        let modified = f.commit("modify", 1_700_000_010);
        f.git(&["rm", "-q", "a.rs"]);
        let deleted = f.commit("delete", 1_700_000_020);
        f.git_at(&["commit", "--allow-empty", "-qm", "empty"], 1_700_000_030, "Ada", "ada@example.test");
        let empty = f.git(&["rev-parse", "HEAD"]);
        let stats = inspect(&f.0, &[modified.clone(), deleted.clone(), empty.clone()]).unwrap();
        let changed = &stats.iter().find(|c| c.id == modified).unwrap().files[0];
        assert_eq!((changed.added, changed.deleted), (1, 2));
        let removed = &stats.iter().find(|c| c.id == deleted).unwrap().files[0];
        assert_eq!((removed.added, removed.deleted), (0, 2));
        assert!(stats.iter().find(|c| c.id == empty).unwrap().files.is_empty());
    }

    #[test]
    fn all_refs_deduplicate_commits_and_merges_do_not_duplicate_changes() {
        let f = Fixture::new();
        f.write("base.rs", "base\n");
        f.commit("base", 1_700_000_000);
        f.git(&["switch", "-qc", "side"]);
        f.write("side.rs", "side\n");
        f.commit("side", 1_700_000_010);
        f.git(&["switch", "-q", "main"]);
        f.write("main.rs", "main\n");
        f.commit("main", 1_700_000_020);
        f.git_at(&["merge", "--no-ff", "-qm", "merge", "side"], 1_700_000_030, "Ada", "ada@example.test");
        let report = f.all();
        assert_eq!(report.commits.len(), 4);
        let merge = report.commits.iter().find(|c| c.parents.len() > 1).unwrap();
        assert!(merge.files.is_empty());
        assert_eq!(report.commits.iter().flat_map(|c| &c.files).map(|file| file.added).sum::<u64>(), 3);
        assert!(inspect(&f.0, &[merge.id.clone()]).unwrap()[0].files.is_empty());
    }

    #[test]
    fn mailmap_renames_binary_and_literal_paths_are_preserved() {
        let f = Fixture::new();
        f.write(".mailmap", "Ada Canon <ada@example.test> Alias <alias@example.test>\n");
        f.write("odd\tname\nfile.rs", "same\n".repeat(8).as_str());
        f.git(&["add", "--all"]);
        f.git_at(&["commit", "-qm", "alias"], 1_700_000_000, "Alias", "alias@example.test");
        let first = f.git(&["rev-parse", "HEAD"]);
        f.git(&["mv", "odd\tname\nfile.rs", "new\tname\nfile.rs"]);
        fs::write(f.0.join("image.bin"), [0, 1, 2, 3, 0, 4]).unwrap();
        let second = f.commit("rename and binary", 1_700_000_010);
        let report = f.all();
        let alias = report.commits.iter().find(|c| c.id == first).unwrap();
        assert_eq!((alias.author.as_str(), alias.email.as_str()), ("Ada Canon", "ada@example.test"));
        let changed = &report.commits.iter().find(|c| c.id == second).unwrap().files;
        let renamed = changed.iter().find(|file| file.old.is_some()).unwrap();
        assert_eq!(renamed.old.as_deref(), Some("odd\tname\nfile.rs"));
        assert_eq!(renamed.path, "new\tname\nfile.rs");
        assert_eq!(renamed.added + renamed.deleted, 0);
        assert!(changed.iter().find(|file| file.path == "image.bin").unwrap().binary);
        let inspected = inspect(&f.0, &[first.clone(), second.clone(), first]).unwrap();
        assert_eq!(inspected.len(), 2);
        assert_eq!(inspected.iter().find(|c| c.id == second).unwrap().files.len(), changed.len());
    }

    #[test]
    fn empty_repositories_invalid_ranges_and_invalid_oids() {
        let f = Fixture::new();
        assert!(f.all().commits.is_empty());
        assert!(query(&f.0, &Query { tip: "--all".into(), since: 0, until: 10 }).is_err());
        assert!(query(&f.0, &Query { tip: "ALL".into(), since: 10, until: 10 }).is_err());
        assert!(inspect(&f.0, &["--help".into()]).is_err());
        assert!(inspect(&f.0, &[]).is_err());
    }

    #[test]
    fn all_refs_include_detached_head_history() {
        let f = Fixture::new();
        f.write("main.rs", "main\n");
        f.commit("main", 1_700_000_000);
        f.git(&["switch", "-q", "--detach"]);
        f.write("detached.rs", "detached\n");
        let detached = f.commit("detached", 1_700_000_010);
        let report = f.all();
        assert_eq!(report.commits.len(), 2);
        assert!(report.commits.iter().any(|commit| commit.id == detached));
    }

    #[test]
    fn renames_from_excluded_paths_keep_their_exclusion() {
        let f = Fixture::new();
        f.write("vendor/imported.rs", "imported\n".repeat(10).as_str());
        f.commit("import", 1_700_000_000);
        fs::create_dir(f.0.join("src")).unwrap();
        f.git(&["mv", "vendor/imported.rs", "src/imported.rs"]);
        let moved = f.commit("move imported code", 1_700_000_010);
        let stat = inspect(&f.0, &[moved]).unwrap();
        let file = &stat[0].files[0];
        assert_eq!(file.category, "code");
        assert_eq!(file.old.as_deref(), Some("vendor/imported.rs"));
        assert!(file.excluded);
    }

    #[test]
    fn shallow_boundary_is_not_miscounted_as_a_root_commit() {
        let f = Fixture::new();
        f.write("main.rs", "one\n");
        f.commit("root", 1_700_000_000);
        f.write("main.rs", "one\ntwo\n");
        let boundary = f.commit("shallow boundary", 1_700_000_010);
        fs::write(f.0.join(".git/shallow"), format!("{boundary}\n")).unwrap();
        let report = f.all();
        assert!(report.shallow);
        assert_eq!(report.commits.len(), 1);
        assert!(report.commits[0].files.is_empty());
        assert!(report.warnings.iter().any(|warning| warning.contains("浅克隆")));
        assert!(inspect(&f.0, &[boundary]).unwrap()[0].files.is_empty());
    }
}
