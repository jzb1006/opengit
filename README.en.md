# opengit

[简体中文](README.md) | English

A lightweight Git desktop client for browsing commit history, reviewing file diffs, managing local commits, and syncing with remotes.

opengit runs a React / TypeScript interface in Tauri 2's system WebView, with Rust handling repository access. Repository status and the index are read primarily through gitoxide. History queries, diffs, and write operations invoke system Git on demand, using your existing Git configuration, hooks, credential helpers, and signing setup.

## Features

| Area | Capabilities |
| --- | --- |
| Commit history | Commit graph, local and remote branches, tags, commit details, and file diffs |
| History filters | Commit message or hash, author name or email, recent time period, and file path; regular expressions and case-sensitive matching |
| Working tree | Staged and unstaged diffs, untracked files, renames, and conflict status; stage, unstage, and commit whole files |
| Branches and sync | Switch local branches, create a branch from HEAD, fetch, fast-forward-only pull, push, and upstream ahead/behind counts |
| Navigation | Recent 20 repositories, search by name or path, favorite branches, and recently selected authors |
| Contribution analytics | Hourly, daily, weekly and monthly trends, author comparisons and identity merging, effective changes, and DeepSeek effort estimates |

## Download and install (macOS)

1. Download the installer ending in `_universal.dmg` from [GitHub Releases](https://github.com/jzb1006/opengit/releases/latest). It supports both Apple Silicon and Intel Macs.
2. Open the DMG, drag `opengit.app` into `Applications`, and launch it from there.
3. Make sure system Git is available. Remote operations use your local Git credential helper and repository configuration.

The current release is ad hoc signed and has not been notarized by Apple. If macOS blocks it, first confirm that the installer came from the Release above and, if needed, verify it against the SHA-256 checksum file on the same page. Then choose **Open Anyway** in **System Settings → Privacy & Security**.

## Run from source

### Prerequisites

- Node.js 22.12+ and npm.
- A recent stable Rust toolchain, including Cargo.
- System Git, accessible to the application process.
- [Tauri 2 platform prerequisites](https://v2.tauri.app/start/prerequisites/); macOS requires Xcode Command Line Tools.

From the project root, run:

```sh
npm ci
npm run desktop
```

`npm run desktop` starts the frontend development server and opens the desktop window automatically. `npm run dev` starts Vite only; repository access and Git operations require the Tauri desktop window.

## Usage

The application UI is currently in Simplified Chinese. The Chinese labels below identify the corresponding controls.

### Open and switch repositories

Click **Open repository (打开仓库)** and select an existing local repository or a directory inside it. The application opens the commit history view by default.

**Recent projects (最近项目)** in the upper-right corner shares its list of 20 recent repositories with the welcome screen. Search by project name or path, switch repositories, or remove an entry. Removing an entry does not delete the local repository.

### Browse commit history

- Select a local branch, remote branch, or tag in the left sidebar to view its history. Clear the branch filter to view all history.
- Use the toolbar to select or favorite branches and filter by commit message, hash, author, recent time period, or path. The author picker includes **Me (我)** and recently selected authors.
- Click a commit to open its details, then click a changed file to view its diff. Reference labels appear beside commit subjects; hover to see their full names. Merge commits are compared with their first parent.
- Drag the left edge of the details panel to resize it, or focus the resize handle and use the left/right arrow keys. The application remembers the panel width.
- History loads 120 commits per page. Click **Load earlier commits (加载更早的提交)** at the bottom of the list to continue.

After a manual refresh or returning from your IDE, the application attempts to preserve the selected commit, file, and scroll position when they are still available in the current history.

### Explore repository contributions

Open **Contribution analytics (贡献统计)**, select a branch, inclusive date range and authors, then switch between hourly, daily, weekly and monthly aggregation. Dates use the system timezone and weeks start on Monday. Select a chart period or member to inspect the related commits and file differences.

Analytics scans the complete selected local history independently of history pagination. The all-branches scope deduplicates commit IDs. Author identities honor `.mailmap`; additional email merging rules stay on this computer. File classification uses common path and extension rules. Effective changes count added plus deleted text lines, excluding generated files, dependency locks and vendored code. Raw changes and binary files remain visible separately. Pure renames do not count as rewriting a whole file. Merge commits count as commits but their diffs, including merge-only conflict resolutions, do not contribute lines. Shallow repositories report incomplete history and omit unavailable boundary diffs. Queries exceeding 50,000 commits or output limits fail explicitly instead of returning partial totals.

### Configure DeepSeek analysis

In **DeepSeek settings (DeepSeek 设置)**, enter your API key, save it, test the connection or clear it. Remembered keys use the macOS Keychain; session-only keys stay in the Rust process. Other platforms currently support session-only keys. Basic Git analytics works without a key. Entering through the configure-and-analyze action offers Save and start analysis to continue the originally selected groups; opening settings directly only saves the key.

AI analysis starts only when you select change groups and click **Start analysis (开始分析)**. The Rust backend sends their effective diffs and necessary context to `https://api.deepseek.com/chat/completions`, using `deepseek-flash` (DeepSeek V4.1 Flash). System `curl` receives credentials and the request through stdin, avoiding credentials in command arguments, repository files or browser storage. Common credential/environment files, generated files, lockfiles and binaries are excluded from analysis inputs.

Candidate groups use the same Git author and local date. You can merge groups of the same original author or split them into individual commits. Email aliases combine member totals while keeping original-author analysis groups separate. Group boundaries are independent of chart granularity; scores belong to the group's last commit time.

The model returns a summary, written evaluation, work type, four dimension scores, file evidence, confidence and limitations. Rule `git-effort-v2` rates logic complexity, scope, risk-handling complexity and validation cost in five levels. The UI converts levels 1–5 to 20 / 40 / 60 / 80 / 100, with an explanation for each level. Higher scores indicate greater complexity or handling cost. Overall change difficulty averages the four dimensions equally. Member and period summaries average analyzed groups equally and display at most one decimal. Scores must not be summed across periods; unanalyzed periods remain empty. Line and commit counts remain additive.

The AI evaluation describes the visible work, its main effort, complexity and suggested validation using the supplied diffs. Member views list evaluations of their change groups with file evidence. Existing factors can be converted without another request; old results missing an evaluation explicitly offer manual reanalysis. v2 caches remain separate from older results, and the app never automatically sends a model request or treats an old summary as a new evaluation. Scores need calibration against team examples and cannot establish actual hours or prove tests have passed.

Local cached results are valid for seven days and depend on the repository, exact diffs, model and scoring rules. Coverage, pending work and failures remain visible; analysis supports cancellation and retry. Failed work is not counted as zero effort. Groups exceeding 40 commits, 150 files or 192 KiB of diffs must be split; truncated diffs are never submitted for scoring.

### Review and commit changes

1. Open **Working tree (工作区)** and select a file to review its unstaged or staged diff.
2. Click `+` beside a file to stage it, or `−` to unstage it.
3. Enter a commit message, click the commit button, and review the confirmation before committing the staged changes.

Before committing, the application checks the branch, HEAD, and staged contents. If another tool has changed them, it asks you to review the updated state. The commit button is disabled while unresolved conflicts are present. Results and errors appear in **Operation log (操作记录)**.

### Manage branches and sync

Click the branch button below the repository name in the upper-left corner to switch local branches or create and switch to a new branch from the current HEAD.

The working tree toolbar provides **Fetch (获取)**, **Pull (拉取)**, and **Push (推送)** using the repository's existing remote and upstream configuration. Pull only allows fast-forward updates. Pull and push require confirmation. Ahead/behind counts compare against the locally stored upstream reference from the last fetch, rather than the remote server's live state.

### Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| `⌘/Ctrl + O` | Open a repository |
| `⌘/Ctrl + R` | Refresh repository status |
| `↑` / `↓` | Move between commits while the commit list has focus |
| `Esc` | Close the commit details panel |

## Development and builds

Run these commands from the project root:

| Command | Purpose |
| --- | --- |
| `npm run build` | Run TypeScript type checking and build the frontend |
| `cargo test --manifest-path "src-tauri/Cargo.toml"` | Run Rust behavior tests against temporary local Git repositories |
| `node --test "scripts/test-analytics-model.mjs"` | Check calendar buckets, identity merging, effort aggregation and coverage |
| `npm run package` | Build a release `.app` and DMG for the current Mac's architecture |

With Python Playwright and its Chromium browser installed, run `python3 "scripts/test-analytics.py"` after building to verify dashboard interactions, `python3 "scripts/test-ai-configure-flow.py"` to check configuration-to-analysis continuation and cancellation boundaries, or `python3 "scripts/test-error-feedback.py"` to check workspace error recovery. All three use local fixtures without calling the real DeepSeek API.

The default bundle configuration targets macOS. The application is generated at `src-tauri/target/release/bundle/macos/opengit.app`, and the DMG is placed under `src-tauri/target/release/bundle/dmg/`. If `CARGO_TARGET_DIR` is set, look for the corresponding `release/bundle/` output inside that directory. Other platforms require the appropriate build environment and bundle configuration.

To build a universal installer for both Apple Silicon and Intel:

```sh
rustup target add aarch64-apple-darwin x86_64-apple-darwin
npm run package -- --target universal-apple-darwin
```

With the default target directory, universal build output is placed under `src-tauri/target/universal-apple-darwin/release/bundle/`.

### Code map

| File | Responsibility |
| --- | --- |
| [src/main.tsx](src/main.tsx) | Repository switching, working tree, refresh, and operation log |
| [src/LogView.tsx](src/LogView.tsx), [src/LogPickers.tsx](src/LogPickers.tsx) | Commit list, reference and author filters, pagination, and virtual rendering |
| [src/CommitDetails.tsx](src/CommitDetails.tsx), [src/PatchView.tsx](src/PatchView.tsx) | Commit details, file diffs, and line numbers |
| [src/logModel.ts](src/logModel.ts) | Commit graph layout, changed-file tree, and history data types |
| [src/AnalyticsView.tsx](src/AnalyticsView.tsx), [src/analyticsModel.ts](src/analyticsModel.ts) | Dashboard, calendar aggregation, author aliases and change groups |
| [src-tauri/src/analytics.rs](src-tauri/src/analytics.rs), [src-tauri/src/ai.rs](src-tauri/src/ai.rs) | Complete-range Git statistics, DeepSeek requests, credentials and analysis cache |
| [src-tauri/src/app.rs](src-tauri/src/app.rs) | Tauri IPC commands; dispatches time-consuming Git calls to blocking worker threads |
| [src-tauri/src/status.rs](src-tauri/src/status.rs) | File status mapping through gitoxide without writing back to the Git index |
| [src-tauri/src/git.rs](src-tauri/src/git.rs), [src-tauri/src/log.rs](src-tauri/src/log.rs) | Repository snapshots, Git subprocesses, write operations, history queries, and diffs |
| [src-tauri/src/tests.rs](src-tauri/src/tests.rs) | Behavior tests for staging, commit validation, history traversal, and remote sync |

## Performance and refresh behavior

The application reads repository status when opening a repository, regaining window focus, refreshing manually, or completing an operation. While idle, it does not poll files, fetch in the background, or build a repository history index.

The commit list uses pagination and virtual rendering, and working tree files are displayed in batches. File diff previews retain at most 192 KiB and render in batches, with a notice when the preview is truncated.

### Reproduce the macOS benchmark

Compare release builds on the same Mac, repository, and commit. The first visible commit in the selected repository must contain changed files.

```sh
python3 "scripts/benchmark-macos.py" "/path/to/opengit.app" "/path/to/repo"
```

By default, the script launches the application independently three times. It records layout and paint timings from startup to the first batch of commits, and from clicking the first changed file to displaying its diff. Five seconds after closing the details panel, it samples physical memory three times at one-second intervals, including the main process and WebKit processes attributed to that launch. It outputs each run and the medians. Instrumentation is enabled only for an explicitly requested benchmark run.

While the screen is locked, DOM layout timings are still recorded. If the system does not deliver paint callbacks, the corresponding paint fields are `null`. Measure actual screen paint timings with the screen unlocked.

The following is a **historical baseline for 0.4.0**, not a new measurement of the current version: macOS 26.5.2 (arm64), a branch with 9,341 reachable commits, and medians from three runs with the screen locked.

| Metric | Median |
| --- | --- |
| Initial commit list layout | 550 ms |
| First file diff layout | 54 ms |
| Idle physical memory, including WebKit | 100.0 MiB |
| Main process physical memory | 22.0 MiB |

## Scope and limitations

- Supports existing local working trees, commit history, and remote sync. Repositories must have a working tree; bare repositories are not supported.
- Cloning, interactive rebase, staging individual lines, and a conflict resolution editor are not currently available. Use the command line or another Git tool for these operations.
- Repository paths and file names must be UTF-8. If working tree changes exceed 12,000 entries, the application asks you to reduce the scope or exclude generated files.
- Remote authentication requires a credential helper that works in a GUI environment. Git subprocesses do not open terminal password prompts. Repositories with commit signing enabled need a working signing agent.
- The application UI is currently in Simplified Chinese.

## License and attribution

Licensed under [Apache-2.0](LICENSE). Parts of the repository status mapping and HEAD reading were adapted from OpenIDEA's `ide-vcs`. See [NOTICE](NOTICE) for the upstream revision and modification notes.
