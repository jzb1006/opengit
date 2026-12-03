//! Adapted from OpenIDEA crates/ide-vcs/src/status.rs, Apache-2.0.
//! Changes: read-only index, strict path decoding, bounded working set, no IDE-specific ignores.
use super::git::{R, gx};
use serde::Serialize;
use gix::status::index_worktree::Item as WtItem;
use gix::status::plumbing::index_as_worktree::{Change as WtChange, EntryStatus};
use std::collections::{BTreeMap, HashSet};

#[derive(Clone, Copy, PartialEq, Debug, Serialize)]
#[serde(rename_all="camelCase")]
pub enum ChangeKind { Added, Modified, Deleted, Renamed, Untracked, Conflicted }

#[derive(Default)]
struct Entry { staged: Option<ChangeKind>, unstaged: Option<ChangeKind>, renamed_from: Option<String> }

#[derive(Serialize, Debug)]
#[serde(rename_all="camelCase")]
pub struct File { pub path: String, pub staged: Option<ChangeKind>, pub unstaged: Option<ChangeKind>, pub renamed_from: Option<String> }

fn path_text(bytes: &[u8]) -> R<String> {
    std::str::from_utf8(bytes).map(str::to_owned).map_err(|_| "仓库包含非 UTF-8 文件名，无法安全标识文件。".into())
}

pub fn files(repo: &gix::Repository) -> R<Vec<File>> {
    let mut map: BTreeMap<String, Entry> = BTreeMap::new();
    let mut conflicts: HashSet<String> = HashSet::new();

    let platform = repo
        .status(gix::progress::Discard)
        .map_err(gx)?
        .untracked_files(gix::status::UntrackedFiles::Files)
        .index_worktree_rewrites(None)
        .index_worktree_submodules(gix::status::Submodule::AsConfigured { check_dirty: true })
        .tree_index_track_renames(gix::status::tree_index::TrackRenames::Given(gix::diff::Rewrites::default()));
    let mut iter = platform.into_iter(Vec::<gix::bstr::BString>::new()).map_err(gx)?;
    for item in iter.by_ref() {
        if map.len() >= 12_000 { return Err("工作区变更超过 12,000 项，请缩小仓库或排除生成文件再刷新。".into()); }
        let item = item.map_err(gx)?;
        match item {
            gix::status::Item::IndexWorktree(wt) => match wt {
                WtItem::Modification { rela_path, status, .. } => {
                    let path = path_text(rela_path.as_ref())?;
                    let kind = match status {
                        EntryStatus::Conflict { .. } => {
                            conflicts.insert(path.clone());
                            ChangeKind::Conflicted
                        }
                        EntryStatus::Change(WtChange::Removed) => ChangeKind::Deleted,
                        // `content_change` is `None` when only the executable bit changed:
                        // still a modification `git status` lists and `git commit` records.
                        EntryStatus::Change(_) => ChangeKind::Modified,
                        EntryStatus::IntentToAdd => ChangeKind::Added,
                        EntryStatus::NeedsUpdate(_) => continue,
                    };
                    map.entry(path).or_default().unstaged = Some(kind);
                }
                WtItem::DirectoryContents { entry, .. } => {
                    if entry.status != gix::dir::entry::Status::Untracked {
                        continue;
                    }
                    let mut path = path_text(entry.rela_path.as_ref())?;
                    if entry.disk_kind.is_some_and(|k| k.is_dir()) && !path.ends_with('/') {
                        path.push('/');
                    }
                    map.entry(path).or_default().unstaged = Some(ChangeKind::Untracked);
                }
                WtItem::Rewrite { dirwalk_entry, .. } => {
                    // Rewrites are disabled for index↔worktree, but stay correct if git config enables them.
                    let path = path_text(dirwalk_entry.rela_path.as_ref())?;
                    map.entry(path).or_default().unstaged = Some(ChangeKind::Untracked);
                }
            },
            gix::status::Item::TreeIndex(change) => {
                use gix::diff::index::ChangeRef;
                match change {
                    ChangeRef::Addition { location, .. } => {
                        map.entry(path_text(location.as_ref())?).or_default().staged = Some(ChangeKind::Added);
                    }
                    ChangeRef::Deletion { location, .. } => {
                        map.entry(path_text(location.as_ref())?).or_default().staged = Some(ChangeKind::Deleted);
                    }
                    ChangeRef::Modification { location, .. } => {
                        map.entry(path_text(location.as_ref())?).or_default().staged = Some(ChangeKind::Modified);
                    }
                    ChangeRef::Rewrite { source_location, location, copy, .. } => {
                        let e = map.entry(path_text(location.as_ref())?).or_default();
                        if copy {
                            e.staged = Some(ChangeKind::Added);
                        } else {
                            e.staged = Some(ChangeKind::Renamed);
                            e.renamed_from = Some(path_text(source_location.as_ref())?);
                        }
                    }
                }
            }
        }
    }

    Ok(map.into_iter().map(|(path, entry)| {
        if conflicts.contains(&path) {
            File { path, staged: None, unstaged: Some(ChangeKind::Conflicted), renamed_from: None }
        } else {
            File { path, staged: entry.staged, unstaged: entry.unstaged, renamed_from: entry.renamed_from }
        }
    }).collect())
}
