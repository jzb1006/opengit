# opengit

简体中文 | [English](README.en.md)

轻量的 Git 桌面客户端，用于浏览提交历史、审阅文件差异、管理本地提交和同步远程仓库。

opengit 使用 Tauri 2 的系统 WebView 运行 React / TypeScript 界面，由 Rust 处理仓库访问。状态和索引主要通过 gitoxide 读取；历史查询、差异和写操作按需调用系统 Git，沿用已有的 Git 配置、hooks、凭据助手和签名方式。

## 功能概览

| 功能 | 支持内容 |
| --- | --- |
| 提交历史 | 提交关系图、本地与远程分支、标签、提交详情及文件差异 |
| 历史筛选 | 提交说明或哈希、作者姓名或邮箱、最近天数、文件路径；支持正则表达式和大小写匹配 |
| 工作区 | 已暂存与未暂存差异、未跟踪文件、重命名和冲突状态；按文件暂存、取消暂存及提交 |
| 分支与同步 | 切换本地分支、从当前 HEAD 创建分支、fetch、仅快进 pull、push、上游领先与落后计数 |
| 项目切换 | 最近 20 个仓库、按名称或路径搜索、分支收藏、最近使用的作者 |

## 下载安装（macOS）

1. 从 [GitHub Releases](https://github.com/jzb1006/opengit/releases/latest) 下载以 `_universal.dmg` 结尾的安装包，同时支持 Apple Silicon 和 Intel Mac。
2. 打开 DMG，将 `opengit.app` 拖入 `Applications` 文件夹，再从「应用程序」启动。
3. 确保系统 Git 可用；远程操作沿用本机 Git 的凭据助手和仓库配置。

当前发布包采用 ad hoc 签名，尚未经 Apple 公证。如果 macOS 阻止打开，请先确认安装包来自上述 Release，并按需核对同页的 SHA-256 校验文件，再在「系统设置 → 隐私与安全性」中选择「仍要打开」。

## 从源码运行

### 环境要求

- Node.js 22.12+ 和 npm。
- 近期稳定版 Rust 工具链（包含 Cargo）。
- 系统 Git，且可从应用进程访问。
- [Tauri 2 平台构建依赖](https://v2.tauri.app/start/prerequisites/)；macOS 需要 Xcode Command Line Tools。

在项目根目录运行：

```sh
npm ci
npm run desktop
```

`npm run desktop` 会自动启动前端开发服务并打开桌面窗口。`npm run dev` 仅启动 Vite；仓库访问和 Git 操作需要在 Tauri 桌面窗口中使用。

## 使用指南

### 打开与切换仓库

点击「打开仓库」选择已有的本地仓库，也可以选择仓库内的子目录。打开后默认进入「提交记录」。

右上角的「最近项目」与欢迎页共用最近 20 个仓库的记录，可按项目名或路径搜索、切换或移除记录。移除记录不会删除本地仓库。

### 浏览提交历史

- 在左侧选择本地分支、远程分支或标签，查看对应引用的历史；清除分支筛选可查看全部历史。
- 在工具栏选择或收藏分支，按提交说明、哈希、作者、最近天数和路径筛选。作者筛选支持「我」和最近使用的作者。
- 点击提交打开详情侧栏，再点击变更文件查看差异。提交标题旁显示引用标签，悬停可查看完整名称。合并提交与第一父提交比较。
- 拖动详情栏左边界调整宽度，或在调整手柄获得焦点后使用左右方向键；应用会记住宽度设置。
- 每页读取 120 条提交，点击列表底部的「加载更早的提交」继续浏览。

手动刷新或从 IDE 切回应用时，会尽量保留仍在当前历史中的选中提交、文件和浏览位置。

### 审核并提交改动

1. 进入「工作区」，选择文件查看未暂存或已暂存差异。
2. 点击文件右侧的 `+` 暂存文件，点击 `−` 取消暂存。
3. 填写提交说明，点击提交按钮，核对确认信息后提交已暂存内容。

提交前会检查分支、HEAD 和暂存内容。如果外部工具已改变这些状态，应用会提示重新审阅。存在未解决冲突时，提交按钮不可用。操作结果和错误可在「操作记录」中查看。

### 管理分支与远程同步

点击左上角仓库名下方的分支按钮，可以切换本地分支，或从当前 HEAD 创建并切换到新分支。

「工作区」工具栏提供「获取」「拉取」「推送」，使用仓库现有的远程与上游配置。拉取只允许快进更新；拉取和推送前会显示确认提示。领先、落后数量相对于本地最近获取的上游引用，并非远程服务器的实时状态。

### 快捷键

| 快捷键 | 操作 |
| --- | --- |
| `⌘/Ctrl + O` | 打开仓库 |
| `⌘/Ctrl + R` | 刷新仓库状态 |
| `↑` / `↓` | 提交列表获得焦点时切换提交 |
| `Esc` | 关闭提交详情侧栏 |

## 开发与构建

在项目根目录执行：

| 命令 | 用途 |
| --- | --- |
| `npm run build` | 执行 TypeScript 类型检查并构建前端 |
| `cargo test --manifest-path "src-tauri/Cargo.toml"` | 运行使用临时本地 Git 仓库的 Rust 行为测试 |
| `npm run package` | 为当前 Mac 的架构构建 `.app` 和 DMG 发布包 |

默认打包配置面向 macOS，应用位于 `src-tauri/target/release/bundle/macos/opengit.app`，DMG 位于 `src-tauri/target/release/bundle/dmg/`。如果设置了 `CARGO_TARGET_DIR`，请在该目录下查找对应的 `release/bundle/` 产物。其他平台需要相应的构建环境与打包配置。

生成同时支持 Apple Silicon 和 Intel 的通用安装包：

```sh
rustup target add aarch64-apple-darwin x86_64-apple-darwin
npm run package -- --target universal-apple-darwin
```

默认目标目录中的通用产物位于 `src-tauri/target/universal-apple-darwin/release/bundle/`。

### 代码入口

| 文件 | 职责 |
| --- | --- |
| [src/main.tsx](src/main.tsx) | 仓库切换、工作区、刷新及操作记录 |
| [src/LogView.tsx](src/LogView.tsx)、[src/LogPickers.tsx](src/LogPickers.tsx) | 提交列表、引用与作者筛选、分页和虚拟渲染 |
| [src/CommitDetails.tsx](src/CommitDetails.tsx)、[src/PatchView.tsx](src/PatchView.tsx) | 提交详情、文件差异及行号展示 |
| [src/logModel.ts](src/logModel.ts) | 提交图布局、变更文件树及历史数据类型 |
| [src-tauri/src/app.rs](src-tauri/src/app.rs) | Tauri IPC 命令，将耗时的 Git 调用放入阻塞工作线程 |
| [src-tauri/src/status.rs](src-tauri/src/status.rs) | 使用 gitoxide 映射文件状态，不回写 Git index |
| [src-tauri/src/git.rs](src-tauri/src/git.rs)、[src-tauri/src/log.rs](src-tauri/src/log.rs) | 仓库快照、Git 子进程、写操作、历史查询及差异 |
| [src-tauri/src/tests.rs](src-tauri/src/tests.rs) | 暂存、提交校验、历史遍历及远程同步等行为测试 |

## 性能与刷新策略

应用在打开仓库、窗口重新获得焦点、手动刷新和操作完成时读取状态。空闲时没有文件轮询、后台 fetch 或仓库历史索引。

提交列表采用分页和虚拟渲染，工作区列表分批显示。文件差异预览最多保留 192 KiB，并分批展示；超出部分会提示截断。

### macOS 性能复测

使用发布版应用，在同一台 Mac、同一仓库和提交上比较。所选仓库的首条可见提交需要包含变更文件。

```sh
python3 "scripts/benchmark-macos.py" "/path/to/opengit.app" "/path/to/repo"
```

脚本默认独立启动应用三次，记录启动到首批提交显示、点击首个变更文件到差异显示的布局与绘制耗时。关闭详情五秒后，以一秒间隔采样三次物理内存，统计主进程及归属于此次启动的 WebKit 进程，并输出各轮数据与中位数。采样仅在显式运行基准测试时启用。

锁屏时仍会记录 DOM 布局完成时间；如果系统没有返回绘制回调，对应的绘制字段为 `null`。实际屏幕绘制耗时需要在解锁状态下测量。

以下为 **0.4.0 的历史基线**，并非当前版本的复测结果：macOS 26.5.2（arm64），测试分支有 9,341 个可达提交，三轮锁屏采样的中位数如下。

| 指标 | 中位数 |
| --- | --- |
| 首批提交布局 | 550 ms |
| 首个文件差异布局 | 54 ms |
| 空闲物理内存（含 WebKit） | 100.0 MiB |
| 主进程物理内存 | 22.0 MiB |

## 当前范围与限制

- 支持已有的本地工作区、提交历史和远程同步；打开的仓库必须包含工作区，不支持裸仓库。
- 尚未提供克隆、交互式变基、部分行暂存和冲突合并编辑器，这些操作可使用命令行或外部 Git 工具完成。
- 仓库路径和文件名需要 UTF-8 编码。工作区变更超过 12,000 项时会提示缩小范围或排除生成文件。
- 远程认证依赖可在 GUI 环境工作的凭据助手；Git 子进程不会打开终端密码提示。启用提交签名的仓库需要可用的签名代理。
- 应用界面目前为简体中文。

## 许可证与来源

项目使用 [Apache-2.0](LICENSE) 许可证。仓库状态映射和 HEAD 读取的部分实现改编自 OpenIDEA 的 `ide-vcs`，上游修订与修改说明见 [NOTICE](NOTICE)。
