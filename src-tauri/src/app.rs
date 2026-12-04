use crate::git::{self, R, Action, Preview, Side, Snapshot};
use std::path::Path;
use crate::{log, analytics, ai};
async fn worker<T: Send + 'static>(f: impl FnOnce() -> R<T> + Send + 'static) -> R<T> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(git::gx)?
}
#[tauri::command]
async fn open_repo(path: String) -> R<Snapshot> { worker(move || git::snapshot(Path::new(&path))).await }
#[tauri::command]
async fn inspect_file(root: String, path: String, side: Side, untracked: bool, old: Option<String>) -> R<Preview> {
    worker(move || git::file_diff(&git::active_root(&root)?, &path, side, untracked, old.as_deref())).await
}
#[tauri::command]
async fn log_refs(root:String) -> R<Vec<log::Reference>> {worker(move||log::references(&git::active_root(&root)?)).await}
#[tauri::command]
async fn log_authors(root:String) -> R<Vec<log::Author>> {worker(move||log::authors(&git::active_root(&root)?)).await}
#[tauri::command]
async fn log_page(root:String,tip:String,offset:u32,filters:log::Filters) -> R<log::Page> {worker(move||log::page(&git::active_root(&root)?,&tip,offset,&filters)).await}
#[tauri::command]
async fn log_detail(root:String,id:String) -> R<log::Detail> {worker(move||log::detail(&git::active_root(&root)?,&id)).await}
#[tauri::command]
async fn log_patch(root:String,id:String,parent:Option<String>,path:String,old:Option<String>) -> R<Preview> {worker(move||log::patch(&git::active_root(&root)?,&id,parent.as_deref(),&path,old.as_deref())).await}
#[tauri::command]
async fn analytics_query(root: String, query: analytics::Query) -> R<analytics::Report> {
    worker(move || analytics::query(&git::active_root(&root)?, &query)).await
}
#[tauri::command]
async fn change(root: String, action: Action, path: String, old: Option<String>, expected: git::Position) -> R<()> {
    worker(move || {
        let root = git::active_root(&root)?;
        git::verify_position(&root, &expected)?;
        git::act(&root, action, &path, old.as_deref())
    }).await
}
#[tauri::command]
async fn commit_reviewed(root: String, expected: git::Position, token: String, message: String) -> R<()> {
    worker(move || git::commit_reviewed(&git::active_root(&root)?, &expected, &token, &message)).await
}
#[tauri::command]
async fn switch_local(root: String, expected: git::Position, name: String, create: bool) -> R<()> {
    worker(move || git::switch_local(&git::active_root(&root)?, &expected, &name, create)).await
}
#[tauri::command]
fn launch_path() -> Option<String> {
    let mut args = std::env::args_os().skip(1);
    let first = args.next()?;
    let path = if first == "--benchmark" { args.next()? } else { first };
    let path = Path::new(&path);
    path.is_dir().then(|| path.to_str().map(str::to_owned)).flatten()
}
static BENCH_START: std::sync::OnceLock<std::time::Instant> = std::sync::OnceLock::new();

#[tauri::command]
fn benchmark_mark(stage: String, ms: u64) {
    if let Some(start) = BENCH_START.get() {
        match stage.as_str() {
            "history" | "history_ready" => println!("OPENGIT_BENCH {stage} {}", start.elapsed().as_millis()),
            "diff" | "diff_ready" | "done" => println!("OPENGIT_BENCH {stage} {ms}"),
            "unavailable" => println!("OPENGIT_BENCH unavailable 0"),
            _ => {}
        }
    }
}

pub fn run() {
    let mut builder = tauri::Builder::default();
    if std::env::args_os().nth(1).as_deref() == Some(std::ffi::OsStr::new("--benchmark")) {
        BENCH_START.set(std::time::Instant::now()).ok();
        println!("OPENGIT_BENCH pid {}", std::process::id());
        builder = builder.on_page_load(|webview, payload| {
            if matches!(payload.event(), tauri::webview::PageLoadEvent::Finished) {
                if let Err(e) = webview.eval(include_str!("benchmark.js")) {
                    eprintln!("无法运行性能采样：{e}");
                    println!("OPENGIT_BENCH unavailable 0");
                }
            }
        });
    }
    builder.plugin(tauri_plugin_dialog::init())
        .manage(ai::AiState::default())
        .invoke_handler(tauri::generate_handler![launch_path, open_repo, inspect_file, log_refs, log_authors, log_page, log_detail, log_patch, analytics_query, ai::ai_status, ai::ai_configure, ai::ai_forget, ai::ai_test, ai::ai_analyze, ai::ai_cancel, change, commit_reviewed, switch_local, benchmark_mark])
        .run(tauri::generate_context!()).expect("opengit startup failed");
}
