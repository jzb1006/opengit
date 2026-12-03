//! Read-only queries used by the log window. All revisions handed to diff/log are full object IDs.
use crate::git::{self, command, gx, Preview, R};
use serde::{Deserialize, Serialize};
use std::path::Path;

const PAGE: usize = 120;
const LIST_BYTES: usize = 4 * 1024 * 1024;

pub fn valid_oid(id: &str) -> bool {
    matches!(id.len(), 40 | 64) && id.bytes().all(|b| b.is_ascii_hexdigit())
}
fn query(root: &Path, args: &[&str]) -> R<String> {
    let result = command(root, args, None, false, LIST_BYTES)?;
    if result.truncated { return Err("Git 输出超过 4 MiB，请缩小查询范围。".into()); }
    Ok(result.text)
}

#[derive(Serialize)]
pub struct Reference { pub name: String, pub tip: String, pub kind: String }
pub fn references(root: &Path) -> R<Vec<Reference>> {
    let data = query(root, &["for-each-ref","--sort=refname",
        "--format=%(refname)%00%(objectname)%00%(objecttype)%00%(*objectname)%00%(*objecttype)%00%(symref)",
        "refs/heads","refs/remotes","refs/tags"])?;
    let mut out = vec![];
    for line in data.lines() {
        let f: Vec<_> = line.split('\0').collect();
        if f.len()!=6 || !f[5].is_empty() { continue; }
        let (kind,name) = if let Some(n)=f[0].strip_prefix("refs/heads/") { ("local",n) }
            else if let Some(n)=f[0].strip_prefix("refs/remotes/") { ("remote",n) }
            else if let Some(n)=f[0].strip_prefix("refs/tags/") { ("tag",n) }
            else { continue };
        let tip = if f[2]=="commit" { f[1] } else if f[4]=="commit" { f[3] } else { continue };
        out.push(Reference { name:name.into(), tip:tip.into(), kind:kind.into() });
    }
    Ok(out)
}

#[derive(Serialize)]
pub struct Author { pub name: String, pub email: String }

pub fn authors(root: &Path) -> R<Vec<Author>> {
    // With no revisions, shortlog enters stdin mode, which rejects format groups.
    let repo = gix::open(root).map_err(gx)?;
    if repo.head().map_err(gx)?.is_unborn() && query(root, &["for-each-ref", "--count=1", "--format=%(refname)"])?.is_empty() {
        return Ok(Vec::new());
    }
    // Group the raw author identity used by --author, including commits outside the current branch.
    let data = query(root, &["shortlog", "-ns", "--group=format:%an%x09%ae", "--all", "--"])?;
    data.lines().map(|line| {
        let (_, identity) = line.split_once('\t').ok_or("无法读取 Git 作者列表。")?;
        let (name, email) = identity.rsplit_once('\t').ok_or("无法读取 Git 作者邮箱。")?;
        Ok(Author { name: name.into(), email: email.into() })
    }).collect()
}

fn email_pattern(email: &str, regex: bool) -> String {
    let mut pattern = String::from("<");
    for c in email.chars() {
        if regex && r"\.^$*+?()[]{}|".contains(c) { pattern.push('\\'); }
        pattern.push(c);
    }
    pattern.push('>');
    pattern
}

#[derive(Default, Deserialize)]
#[serde(default, rename_all="camelCase")]
pub struct Filters { pub text:String, pub regex:bool, pub match_case:bool, pub author:String, pub author_email:String, pub days:u16, pub path:String }
#[derive(Serialize, Debug)]
pub struct Commit { pub id:String, pub parents:Vec<String>, pub subject:String, pub author:String, pub time:i64 }
#[derive(Serialize)]
pub struct Page { pub rows:Vec<Commit>, pub more:bool }

pub fn page(root: &Path, tip: &str, offset:u32, f:&Filters) -> R<Page> {
    if tip != "ALL" && !valid_oid(tip) { return Err("请选择有效的提交或分支。".into()); }
    if !f.path.is_empty() { git::checked_path(&f.path)?; }
    let mut args=vec!["log","--topo-order","--no-show-signature","-z","--format=%H%x00%P%x00%s%x00%an%x00%ct"];
    let skip=format!("--skip={offset}");
    let count=format!("--max-count={}",PAGE+1);
    let date=format!("--since={} days ago",f.days);
    let pattern = if f.author_email.is_empty() { f.author.clone() } else { email_pattern(&f.author_email, f.regex) };
    let author=format!("--author={pattern}");
    let grep=format!("--grep={}",f.text);
    args.extend([skip.as_str(),count.as_str()]);
    args.push(if f.regex {"--extended-regexp"} else {"--fixed-strings"});
    if !f.match_case { args.push("--regexp-ignore-case"); }
    if !pattern.is_empty() { args.push(&author); }
    if f.days>0 { args.push(&date); }
    // An unambiguous commit prefix can address a reachable ancestor directly, including old commits.
    let mut revision=if tip == "ALL" { "--all".to_owned() } else { tip.to_owned() };
    let mut hash_match=false;
    if !f.regex && (4..=64).contains(&f.text.len()) && f.text.bytes().all(|c| c.is_ascii_hexdigit()) {
        if let Ok(id)=query(root,&["rev-parse","--verify","--quiet",&format!("{}^{{commit}}",f.text)]) {
            let id=id.trim();
            let reachable = if tip == "ALL" {
                !query(root, &["for-each-ref", "--count=1", "--format=%(refname)", "--contains", id])?.is_empty()
                    || query(root, &["merge-base", "--is-ancestor", id, "HEAD"]).is_ok()
            } else {
                query(root, &["merge-base", "--is-ancestor", id, tip]).is_ok()
            };
            if valid_oid(id) && reachable {
                revision=id.into(); args.push("--no-walk"); hash_match=true;
            }
        }
    }
    if !f.text.is_empty() && !hash_match { args.push(&grep); }
    args.extend([&revision,"--"]);
    if !f.path.is_empty() { args.push(&f.path); }
    let data=query(root,&args)?;
    let fields:Vec<_>=data.split_terminator('\0').collect();
    let mut rows=vec![];
    for row in fields.chunks_exact(5) {
        rows.push(Commit {id:row[0].into(),parents:row[1].split_whitespace().map(str::to_owned).collect(),
            subject:row[2].into(),author:row[3].into(),time:row[4].parse().map_err(gx)?});
    }
    let more=rows.len()>PAGE;
    rows.truncate(PAGE);
    Ok(Page{rows,more})
}

#[derive(Serialize)]
pub struct ChangedFile {pub status:String, pub path:String, pub old:Option<String>}
#[derive(Serialize)]
pub struct Detail {pub body:String, pub email:String, pub parent:Option<String>, pub files:Vec<ChangedFile>}

// Merge commits show their changes relative to their first parent. diff-tree --root supplies
// the empty tree for an initial commit in either SHA-1 or SHA-256 repositories.
fn diff_args<'a>(id:&'a str, parent:Option<&'a str>, patch:bool) -> R<Vec<&'a str>> {
    if !valid_oid(id) || parent.is_some_and(|p|!valid_oid(p)) { return Err("提交 ID 无效。".into()); }
    let mut args=vec!["diff-tree","--root","--no-commit-id","-r","-M","--no-ext-diff","--no-textconv","--no-color"];
    if patch {args.push("-p");} else {args.extend(["--name-status","-z"]);}
    if let Some(p)=parent {args.push(p);}
    args.extend([id,"--"]);
    Ok(args)
}
pub fn detail(root:&Path,id:&str) -> R<Detail> {
    if !valid_oid(id) { return Err("提交 ID 无效。".into()); }
    // Path-limited history can simplify ancestry. Always diff against the stored parent.
    let meta=query(root,&["show","-s","--no-notes","--no-show-signature","--format=%P%x00%ae%x00%B",id,"--"])?;
    let mut fields=meta.splitn(3,'\0');
    let parent=fields.next().and_then(|p|p.split_whitespace().next()).map(str::to_owned);
    let email=fields.next().ok_or("无法读取作者。")?;
    let body=fields.next().ok_or("无法读取提交说明。")?;
    let files_data=query(root,&diff_args(id,parent.as_deref(),false)?)?;
    let mut parts=files_data.split_terminator('\0');
    let mut files=vec![];
    while let Some(kind)=parts.next() {
        let first=parts.next().ok_or("Git 返回了不完整的路径。")?;
        let (path,old)=if kind.starts_with(['R','C']) {
            (parts.next().ok_or("Git 返回了不完整的重命名记录。")?,Some(first.to_owned()))
        }else{(first,None)};
        files.push(ChangedFile{status:kind.into(),path:path.into(),old});
    }
    Ok(Detail {body:body.trim_end().into(),email:email.into(),parent,files})
}
pub fn patch(root:&Path,id:&str,parent:Option<&str>,path:&str,old:Option<&str>) -> R<Preview> {
    git::checked_path(path)?;
    let mut args=diff_args(id,parent,true)?;
    if let Some(old)=old {git::checked_path(old)?;args.push(old);}
    args.push(path);
    command(root,&args,None,false,192*1024)
}
