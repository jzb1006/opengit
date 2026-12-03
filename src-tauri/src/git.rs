use crate::status::{self, File};
use serde::{Deserialize, Serialize};
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Stdio};

pub type R<T> = Result<T, String>;
pub fn gx(e: impl std::fmt::Display) -> String { e.to_string() }

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
pub struct Position { pub reference: Option<String>, pub head: Option<String> }

fn position(repo: &gix::Repository) -> R<Position> {
    let reference = repo.head_name().map_err(gx)?.map(|n| n.as_ref().as_bstr().to_string());
    let head = if repo.head().map_err(gx)?.is_unborn() { None }
        else { Some(repo.head_id().map_err(gx)?.to_string()) };
    Ok(Position { reference, head })
}

#[derive(Serialize)]
pub struct Tracking { pub name: String, pub counts: Option<(u64, u64)> }

fn tracking(repo: &gix::Repository, root: &Path, pos: &Position) -> R<Option<Tracking>> {
    let (Some(reference), Some(head)) = (&pos.reference, &pos.head) else { return Ok(None) };
    let data = command(root, &["for-each-ref", "--format=%(refname)%00%(upstream)%00%(upstream:short)", reference], None, false, 64*1024)?;
    let Some((upstream, name)) = data.text.lines().filter_map(|line| {
        let mut f = line.splitn(3, '\0');
        let matches = f.next()? == reference;
        let (full, short) = (f.next()?, f.next()?);
        (matches && !full.is_empty()).then_some((full, short))
    }).next() else { return Ok(None) };
    let counts = if let Some(mut target) = repo.try_find_reference(upstream).map_err(gx)? {
        let tip = target.peel_to_id().map_err(gx)?.to_string();
        if head == &tip { Some((0, 0)) } else {
            let range = format!("{head}...{tip}");
            let out = command(root, &["rev-list","--left-right","--count",&range,"--"], None,false,128)?;
            let (left, right) = out.text.trim().split_once('\t').ok_or("无法解析上游提交计数")?;
            Some((left.parse::<u64>().map_err(gx)?, right.parse::<u64>().map_err(gx)?))
        }
    } else { None };
    Ok(Some(Tracking { name: name.into(), counts }))
}

// Hash semantic index entries. A stat-cache refresh alone must not invalidate a review.
fn index_token(repo: &gix::Repository) -> R<String> {
    let index = repo.index_or_empty().map_err(gx)?;
    let mut hash = gix::hash::hasher(gix::hash::Kind::Sha256);
    for entry in index.entries() {
        hash.update(entry.path(&index).as_ref());
        hash.update(&[0]);
        hash.update(&entry.mode.bits().to_le_bytes());
        hash.update(&entry.stage_raw().to_le_bytes());
        hash.update(&[u8::from(entry.flags.contains(gix::index::entry::Flags::INTENT_TO_ADD))]);
        hash.update(entry.id.as_slice());
    }
    Ok(hash.try_finalize().map_err(gx)?.to_string())
}

#[derive(Serialize)]
#[serde(rename_all="camelCase")]
pub struct Snapshot {
    pub root: String, pub branch: String, pub email: Option<String>,
    #[serde(flatten)] pub position: Position,
    pub index_token: Option<String>, pub tracking: Option<Tracking>, pub files: Vec<File>,
}

pub fn snapshot(path: &Path) -> R<Snapshot> {
    let repo = gix::discover(path).map_err(|e| format!("无法打开 Git 仓库：{e}"))?;
    let root = repo.workdir().ok_or("请选择含工作区的仓库。")?.canonicalize().map_err(gx)?;
    let position = position(&repo)?;
    let branch = match &position.reference {
        Some(name) => name.strip_prefix("refs/heads/").unwrap_or(name).to_owned(),
        None => format!("分离 HEAD · {}", position.head.as_deref().unwrap_or("").chars().take(8).collect::<String>()),
    };
    let files = status::files(&repo)?;
    let index_token = if files.iter().any(|f| f.staged.is_some()) { Some(index_token(&repo)?) } else { None };
    let tracking = tracking(&repo, &root, &position)?;
    let email = repo.config_snapshot().string("user.email").map(|v| v.to_string());
    Ok(Snapshot { root: root.to_str().ok_or("仓库路径需要 UTF-8 编码。")?.into(), branch, email, position, index_token, tracking, files })
}

pub fn verify_position(root: &Path, expected: &Position) -> R<gix::Repository> {
    let repo = gix::open(root).map_err(gx)?;
    if position(&repo)? != *expected { return Err("分支或 HEAD 已变化，请核对刷新后的工作区再操作。".into()); }
    Ok(repo)
}

pub fn commit_reviewed(root: &Path, expected: &Position, token: &str, message: &str) -> R<()> {
    if message.trim().is_empty() || message.len() > 32*1024 { return Err("提交说明需要 1 至 32 KiB 以内的有效文本。".into()); }
    let repo = verify_position(root, expected)?;
    if index_token(&repo)? != token { return Err("暂存内容已变化，请重新审阅后提交。".into()); }
    command(root, &["commit","-F","-"], Some(message), false, 16*1024).map(|_| ())
}

pub fn switch_local(root: &Path, expected: &Position, name: &str, create: bool) -> R<()> {
    verify_position(root, expected)?;
    if name.is_empty() || name.starts_with('-') || name == "@" || name == "HEAD" || name.contains("@{") {
        return Err("请输入有效的本地分支名。".into());
    }
    command(root, &["check-ref-format","--branch",name], None, false, 4096)?;
    let args = if create { vec!["switch","-c",name] } else { vec!["switch","--no-guess","--",name] };
    command(root, &args, None, false, 16*1024).map(|_| ())
}

const PREVIEW_LIMIT: usize = 192 * 1024;

#[derive(Serialize)]
pub struct Preview { pub text: String, pub truncated: bool }

fn capture(input: impl Read, limit: usize) -> std::io::Result<(Vec<u8>, bool)> {
    let mut input = input;
    let mut bytes = Vec::new();
    input.by_ref().take(limit as u64 + 1).read_to_end(&mut bytes)?;
    let more = bytes.len() > limit;
    bytes.truncate(limit);
    std::io::copy(&mut input, &mut std::io::sink())?;
    Ok((bytes, more))
}

pub(crate) fn command(root: &Path, args: &[&str], input: Option<&str>, diff_exit: bool, limit: usize) -> R<Preview> {
    let mut child = Command::new("git").arg("--no-pager").arg("--literal-pathspecs")
        .args(args).current_dir(root).env("GIT_TERMINAL_PROMPT","0")
        .stdin(if input.is_some() { Stdio::piped() } else { Stdio::null() })
        .stdout(Stdio::piped()).stderr(Stdio::piped()).spawn()
        .map_err(|e| format!("启动系统 Git 失败：{e}"))?;
    let stderr = child.stderr.take().unwrap();
    let err = std::thread::spawn(move || capture(stderr, 16 * 1024));
    let input_result = if let Some(message) = input {
        child.stdin.take().unwrap().write_all(message.as_bytes())
    } else { Ok(()) };
    let output = capture(child.stdout.take().unwrap(), limit);
    let result = child.wait().map_err(gx)?;
    let (err, _) = err.join().map_err(|_| "读取 Git 错误输出失败")?.map_err(gx)?;
    if !(result.success() || diff_exit && result.code() == Some(1)) {
        let msg = String::from_utf8_lossy(&err);
        return Err(if msg.trim().is_empty() { format!("Git 退出：{result}") } else { msg.trim().into() });
    }
    input_result.map_err(gx)?;
    let (bytes,truncated) = output.map_err(gx)?;
    Ok(Preview { text:String::from_utf8_lossy(&bytes).into_owned(), truncated })
}

pub(crate) fn checked_path(path: &str) -> R<()> {
    let p = Path::new(path);
    if path.is_empty() || p.components().any(|c| !matches!(c,Component::Normal(_))) ||
        p.components().any(|c| c.as_os_str().eq_ignore_ascii_case(".git")) {
        return Err("需要仓库内的相对文件路径。".into());
    }
    Ok(())
}

#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all="camelCase")]
pub enum Side { Staged, Worktree }

pub fn file_diff(root: &Path, path: &str, side: Side, untracked: bool, old: Option<&str>) -> R<Preview> {
    checked_path(path)?;
    if let Some(old) = old { checked_path(old)?; }
    let mut args = vec!["diff","--no-ext-diff","--no-textconv","--no-color"];
    let new_file = untracked && matches!(side, Side::Worktree);
    if new_file {
        // Never descend into an untracked nested repository or a directory.
        let meta = std::fs::symlink_metadata(root.join(path)).map_err(gx)?;
        if meta.is_dir() { return Ok(Preview { text: "目录或嵌套仓库，请单独打开查看。".into(), truncated:false }); }
        if !(meta.is_file() || meta.is_symlink()) { return Err("无法预览特殊文件。".into()); }
        #[cfg(windows)] let empty = "NUL";
        #[cfg(not(windows))] let empty = "/dev/null";
        args.extend(["--no-index","--",empty,path]);
    } else {
        if matches!(side, Side::Staged) { args.push("--cached"); }
        args.push("--");
        if matches!(side, Side::Staged) { if let Some(old) = old { args.push(old); } }
        args.push(path);
    }
    command(root,&args,None,new_file,PREVIEW_LIMIT)
}

#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all="camelCase")]
pub enum Action { Stage, Unstage, Fetch, Pull, Push }

pub fn act(root: &Path, action: Action, path: &str, old: Option<&str>) -> R<()> {
    let mut args = Vec::new();
    match action {
        Action::Stage | Action::Unstage => {
            checked_path(path)?;
            match action {
                Action::Stage => args.extend(["add","--"]),
                _ => {
                    let repo = gix::open(root).map_err(gx)?;
                    if repo.head().map_err(gx)?.is_unborn() { args.extend(["rm","--cached","--"]); }
                    else { args.extend(["restore","--staged","--"]); }
                }
            }
            if matches!(action, Action::Unstage) { if let Some(old) = old { checked_path(old)?; args.push(old); } }
            args.push(path);
        }
        Action::Fetch => args.push("fetch"),
        Action::Pull => args.extend(["pull","--ff-only"]),
        Action::Push => args.push("push"),
    }
    command(root,&args,None,false,16*1024).map(|_| ())
}

pub fn active_root(root: &str) -> R<PathBuf> {
    let path = Path::new(root);
    let repo = gix::open(path).map_err(gx)?;
    let actual = repo.workdir().ok_or("仓库没有工作区。")?.canonicalize().map_err(gx)?;
    if actual != path { return Err("仓库路径已改变，请重新打开。".into()); }
    Ok(actual)
}
