use crate::git::*;
use crate::status::ChangeKind;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};

struct Fixture(PathBuf);
impl Fixture {
    fn new() -> Self {
        let stamp = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        static COUNTER: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
        let seq = COUNTER.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let root = std::env::temp_dir().join(format!("opengit-test-{}-{stamp}-{seq}", std::process::id()));
        fs::create_dir(&root).unwrap();
        assert!(Command::new("git").args(["init","-q"]).arg(&root).status().unwrap().success());
        Self(root.canonicalize().unwrap())
    }
    fn root(&self) -> &Path { &self.0 }
}
impl Drop for Fixture { fn drop(&mut self) { let _ = fs::remove_dir_all(&self.0); } }

#[test]
fn unborn_stage_unstage_preserves_worktree_and_literal_paths() {
    let scratch = Fixture::new();
    let root = scratch.root();
    let path = ":(glob) *.txt";
    fs::write(root.join(path),"one\n").unwrap();
    fs::write(root.join("other.txt"),"other\n").unwrap();
    let initial = snapshot(root).unwrap();
    assert!(initial.position.head.is_none());
    assert!(crate::log::authors(root).unwrap().is_empty());
    assert!(crate::log::page(root, "ALL", 0, &Default::default()).unwrap().rows.is_empty());
    assert!(crate::log::references(root).unwrap().is_empty());
    assert!(initial.files.iter().any(|f|f.path==path && f.unstaged==Some(ChangeKind::Untracked)));
    assert!(file_diff(root,path,Side::Worktree,true,None).unwrap().text.contains("+one"));
    act(root,Action::Stage,path,None).unwrap();
    let staged = snapshot(root).unwrap();
    assert_eq!(staged.files.iter().filter(|f|f.staged.is_some()).count(),1);
    assert!(staged.files.iter().any(|f|f.path==path && f.staged==Some(ChangeKind::Added)));
    assert!(file_diff(root,path,Side::Staged,false,None).unwrap().text.contains("+one"));
    fs::write(root.join(path),"two\n").unwrap();
    let changed = snapshot(root).unwrap();
    assert!(changed.files.iter().any(|f|f.path==path && f.unstaged==Some(ChangeKind::Modified) && f.staged==Some(ChangeKind::Added)));
    let diff=file_diff(root,path,Side::Worktree,false,None).unwrap();
    assert!(diff.text.contains("+two") && diff.text.contains("-one"));
    assert!(act(root,Action::Unstage,path,None).is_err());
    fs::write(root.join(path),"one\n").unwrap();
    act(root,Action::Unstage,path,None).unwrap();
    assert_eq!(fs::read_to_string(root.join(path)).unwrap(),"one\n");
    assert!(snapshot(root).unwrap().files.iter().all(|f|f.staged.is_none()));
}

#[test]
fn bounded_preview_and_failed_actions() {
    let scratch=Fixture::new();
    let root=scratch.root();
    fs::write(root.join("big.txt"),"long text\n".repeat(40_000)).unwrap();
    let p=file_diff(root,"big.txt",Side::Worktree,true,None).unwrap();
    assert!(p.truncated && p.text.len()<=192*1024);
    assert!(act(root,Action::Stage,"../escape",None).is_err());
    assert!(commit_reviewed(root,&snapshot(root).unwrap().position,""," \n").is_err());
    assert!(crate::log::detail(root,"--help").is_err());
    assert!(act(root,Action::Stage,"absent",None).is_err());
}

#[test]
fn log_traverses_merges_and_inspects_one_revision() {
    use crate::log::{detail, page, patch, references, Filters};
    use std::io::Write;
    use std::process::Stdio;
    let scratch = Fixture::new();
    let root = scratch.root();
    // Import a private test object graph directly, including an annotated tag and a rename.
    let stream = "blob\nmark :1\ndata 6\nhello\n\ncommit refs/heads/main\nmark :2\ncommitter Ada <ada@example.test> 1700000000 +0000\ndata 4\nbase\nM 100644 :1 old.txt\n\ncommit refs/heads/side\nmark :3\ncommitter Bo <bo+dev@example.test> 1700000010 +0000\ndata 6\nrename\nfrom :2\nR old.txt new.txt\n\ncommit refs/heads/main\nmark :4\ncommitter Ada <ada@example.test> 1700000020 +0000\ndata 4\nmain\nfrom :2\nM 100644 :1 main.txt\n\ncommit refs/heads/main\nmark :5\ncommitter Ada <ada@example.test> 1700000030 +0000\ndata 5\nmerge\nfrom :4\nmerge :3\nR old.txt new.txt\n\ntag v1\nfrom :2\ntagger Ada <ada@example.test> 1700000040 +0000\ndata 3\ntag\nreset refs/remotes/origin/main\nfrom :5\n\ndone\n";
    let mut git=Command::new("git").current_dir(root).args(["fast-import","--quiet"]).stdin(Stdio::piped()).spawn().unwrap();
    git.stdin.take().unwrap().write_all(stream.as_bytes()).unwrap();
    assert!(git.wait().unwrap().success());
    let refs=references(root).unwrap();
    let tip=&refs.iter().find(|r|r.name=="main" && r.kind=="local").unwrap().tip;
    assert!(refs.iter().any(|r|r.kind=="remote" && r.name=="origin/main" && r.tip == *tip));
    let base=&refs.iter().find(|r|r.kind=="tag").unwrap().tip;
    let rows=page(root,tip,0,&Filters::default()).unwrap().rows;
    let authors = crate::log::authors(root).unwrap();
    assert_eq!(authors.len(), 2);
    assert!(authors.iter().any(|a| a.name == "Bo" && a.email == "bo+dev@example.test"));
    for regex in [false, true] {
        let f = Filters { author: "Bo".into(), author_email: "bo+dev@example.test".into(), regex,
            text: if regex { "^rena.*".into() } else { "rename".into() }, ..Default::default() };
        let matches = page(root, "ALL", 0, &f).unwrap().rows;
        assert_eq!(matches.len(), 1);
        assert_eq!(matches[0].subject, "rename");
    }
    assert_eq!(page(root, "ALL", 0, &Filters { text: base[..8].into(), ..Default::default() }).unwrap().rows[0].id, *base);
    assert_eq!(rows.len(),4);assert_eq!(rows[0].parents.len(),2);
    let parent=Some(rows[0].parents[0].as_str());
    let d=detail(root,tip).unwrap(); assert_eq!(d.body,"merge");assert_eq!(d.email,"ada@example.test");
    assert_eq!(d.files.len(),1);assert_eq!(d.files[0].old.as_deref(),Some("old.txt"));assert_eq!(d.files[0].path,"new.txt");
    assert!(patch(root,tip,parent,"new.txt",Some("old.txt")).unwrap().text.contains("rename to new.txt"));
    assert_eq!(detail(root,base).unwrap().files[0].status,"A");
    assert_eq!(page(root,tip,1,&Filters::default()).unwrap().rows.len(),3);
    for filter in [Filters{text:"RENAME".into(),..Default::default()},Filters{author:"Bo".into(),..Default::default()}] {
        assert_eq!(page(root,tip,0,&filter).unwrap().rows[0].subject,"rename");
    }
    assert_eq!(page(root,tip,0,&Filters{text:base[..8].into(),..Default::default()}).unwrap().rows[0].id,*base);
    assert!(page(root,tip,0,&Filters{path:"missing.txt".into(),..Default::default()}).unwrap().rows.is_empty());
}

fn fixture_identity(root: &Path) {
    for (key, value) in [("user.name", "OpenGit Test"), ("user.email", "test@example.invalid"),
        ("commit.gpgSign", "false"), ("core.hooksPath", "/dev/null")] {
        command(root, &["config", "--local", key, value], None, false, 4096).unwrap();
    }
}

#[test]
fn reviewed_commit_checks_index_contents_and_branch_identity() {
    let scratch = Fixture::new();
    let root = scratch.root();
    fixture_identity(root);
    fs::write(root.join("a"), "first").unwrap();
    act(root, Action::Stage, "a", None).unwrap();
    let first = snapshot(root).unwrap();
    fs::write(root.join("a"), "second").unwrap();
    act(root, Action::Stage, "a", None).unwrap();
    assert!(commit_reviewed(root, &first.position, first.index_token.as_ref().unwrap(), "stale").is_err());
    assert!(snapshot(root).unwrap().position.head.is_none());
    let next = snapshot(root).unwrap();
    commit_reviewed(root, &next.position, next.index_token.as_ref().unwrap(), "base").unwrap();
    let initial = snapshot(root).unwrap();
    switch_local(root, &initial.position, "review/next", true).unwrap();
    let branch = snapshot(root).unwrap();
    assert_eq!(branch.branch, "review/next");
    assert_eq!(branch.position.head, initial.position.head);
    assert!(verify_position(root, &initial.position).is_err());
    assert!(switch_local(root, &branch.position, "missing", false).is_err());
    assert!(switch_local(root, &branch.position, "@{-1}", false).is_err());
    assert!(switch_local(root, &branch.position, "review/next", true).is_err());
    switch_local(root, &branch.position, &initial.branch, false).unwrap();
    assert_eq!(snapshot(root).unwrap().position, initial.position);
}

#[test]
fn upstream_counts_with_local_remote_and_fast_forward() {
    let local = Fixture::new();
    let remote = Fixture::new();
    let root = local.root();
    fixture_identity(root);
    fixture_identity(remote.root());
    let run = |dir: &Path, args: &[&str]| command(dir, args, None, false, 4096).unwrap();
    run(remote.root(), &["config","receive.denyCurrentBranch","updateInstead"]);
    fs::write(root.join("base"), "base").unwrap();
    act(root, Action::Stage, "base", None).unwrap();
    let first = snapshot(root).unwrap();
    commit_reviewed(root, &first.position, first.index_token.as_ref().unwrap(), "base").unwrap();
    assert!(first.tracking.is_none());
    let branch = &first.branch;
    run(root, &["remote","add","origin",remote.root().to_str().unwrap()]);
    run(root, &["push","-u","origin",branch]);
    assert_eq!(snapshot(root).unwrap().tracking.unwrap().counts, Some((0,0)));
    run(remote.root(), &["commit","--allow-empty","-m","upstream"]);
    act(root, Action::Fetch, "", None).unwrap();
    assert_eq!(snapshot(root).unwrap().tracking.unwrap().counts, Some((0,1)));
    act(root, Action::Pull, "", None).unwrap();
    run(root, &["commit","--allow-empty","-m","local"]);
    assert_eq!(snapshot(root).unwrap().tracking.unwrap().counts, Some((1,0)));
    act(root, Action::Push, "", None).unwrap();
    assert_eq!(snapshot(root).unwrap().tracking.unwrap().counts, Some((0,0)));
    run(root, &["update-ref", "-d", &format!("refs/remotes/origin/{branch}")]);
    assert!(snapshot(root).unwrap().tracking.unwrap().counts.is_none());
}
