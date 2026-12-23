# User VS Agent

> **高仿 VS Code Dark+ 的物理级只读桌面伴侣**：在等 AI 编程助手写代码时打开任意本地仓库——一边看双向联动流程图，一边用 Copilot / Codex 风格局部幽灵字盲打重敲、审阅 Git Diff、记录批注并一键复制反馈给 AI。

A high-fidelity **VS Code Dark+** standalone read-only desktop companion built with **Electron + Vite + React + TypeScript + Monaco Editor + Mermaid.js** for staying in flow and reviewing local repositories while waiting for AI coding agents.

👉 完整中文图文上手手册请直接查看 **[使用说明.md](./使用说明.md)**。

---

## 核心特性

### 1. 物理级只读架构（与并行改代码的 AI 零冲突）
- Electron 主进程**只暴露只读 IPC**（`selectFolder` / `readTree` / `readFile` / `readFileAtCommit` / `scanMermaidFiles` / `gitStatus` / `gitDiff` / `gitLog` / `gitCommitFiles` / `gitCommitDiff`），后端不存在任何写/删/改文件调用，并附带路径越界防线。
- 所有 Git 读取命令均附带 `--no-optional-locks -c core.fsmonitor=false`，不创建 `.git/index.lock`。
- 不对目标仓库挂载持久化 `fs.watch` 目录句柄，不阻塞 AI 删改目录。
- `Ctrl + S` 仅触发 VS Code 风格**假保存动画**（消掉标签页未保存圆点 `●`、状态栏短暂闪绿），**绝不向磁盘写入任何字节**。

### 2. Shadow Ghost-Typing 盲打引擎（Monaco 内核）
- **局部聚焦，拒绝整页发灰**：默认按函数体自动拆分为 ~10 行小代码块（或单个 Git Diff Hunk），选段前后全部保持正常彩色语法高亮。
- **Copilot / Codex 风格 1~2 行预演**：仅在当前行 + 最多下一行显示淡淡的幽灵字（工具栏 `2L / 1L` 一键切换）；本段后续行先收起不占位，边打边顺滑顶出。
- **语义分段 `Tab` 补全**：按语法边界（`=`、`;`、`,`、`(`、`&&`、`||`、`->` 等）每次采纳约 10~22 字符语义短语（`Shift + Tab` 采纳整行），敲任意键逐字显形并自动跳过冗余缩进，`Backspace` 退回幽灵态，`Esc` 随时切换完整只读浏览。
- **4 种自定义选段方式**：框选任意行 + `Alt + G`（或顶部 `Ghost Lx-Ly` 按钮）、光标行 `Alt + G` / `Ghost Here`、编辑器右键菜单（选区 / 当前函数）、工具栏代码块下拉菜单。

### 3. C/C++ & Python 自动控制流图 + 仓库 Mermaid 双向联动
- 打开 `.c / .h / .cpp / .py`（及 `.ts / .js`）自动提取函数及控制流（`if/else/elif/switch-case/for/while/do-while/try-except/match-case/return`），渲染为可滚轮缩放、拖拽平移的 Mermaid 流程图，支持文件总览与函数自动跟随。
- 自动扫描仓库已有 `.mmd` 与 `.md` 文档中的 ```` ```mermaid ```` 代码块，按函数名/状态常量/行号自动关联代码位置。
- **双向联动**：盲打推进到哪一行，左侧对应节点自动亮框居中；点击流程节点，右侧 Monaco 直接跳转到位并高亮闪烁。

### 4. Git Diff 专项重敲审阅 & 行内 Review 笔记
- 支持查看未提交变更与历史 Commit 快照：绿色边条标出新增行、行内红块 ViewZone 展示删除行，可仅针对改动 Hunk 开启 **Diff Ghost** 逐块重敲。
- 按 `Ctrl + M` 或点击行号槽在内存中记录行内批注（自动抓取真实 `文件:行号`、所属函数名与代码片段），侧边栏汇总并支持**一键复制结构化 Markdown 反馈给 AI**。

### 5. 半屏 / 窄屏自适应布局
- 窗口支持自由缩放至 `360 × 320`，适配 Windows `Win + ← / →` 半屏贴靠：窄屏时侧边栏自动收起为悬浮抽屉，流程图与编辑器自动切换为**上流程图 / 下代码**（支持手动拖动分割条或一键切回左右分栏）。

---

## 常用快捷键

| 快捷键 | 说明 |
| --- | --- |
| 任意字符键 | 盲打逐字显形（自动跳过前导缩进） |
| `Tab` | 语义分段补全一小段（Copilot / Codex 风格） |
| `Shift + Tab` | 一键采纳当前行剩余内容 |
| `Backspace` | 逐字退回幽灵态 |
| `Esc` | 切换「Ghost 盲打」↔「Browse 普通只读浏览」 |
| `Alt + G` / 右键菜单 | 自定义盲打选中代码行（或从当前行起切一小段） |
| `Ctrl + S` | 假保存动画（零磁盘写入） |
| `Ctrl + M` / 点行号槽 | 在当前行添加/编辑内存 Review 笔记 |
| `Ctrl + P` / `Ctrl + O` | 快速搜索文件 / 打开本地仓库（只读） |
| `Ctrl + B` / `Ctrl + J` | 显示或隐藏侧边栏 / 流程图面板 |

---

## 开发、测试与打包（Windows PowerShell）

> 若本机 PowerShell 执行策略禁止运行 `npm.ps1`，请统一使用 `npm.cmd`。

```powershell
# 1. 安装依赖
npm.cmd install

# （若使用 Node.js v26+ 遇到 electron 自带解压脚本未完整解压，可执行：）
npm.cmd run setup:electron

# 2. 开发模式启动（热重载）
npm.cmd run dev

# 3. 类型检查 & 核心引擎单元测试
npm.cmd run typecheck
npm.cmd run test

# 4. 生产构建并启动已构建的桌面窗口
npm.cmd run build
npm.cmd start

# 5. 打包 Windows 独立便携程序（输出到 release/）
npm.cmd run pack   # 免安装解压目录 (release/win-unpacked)
npm.cmd run dist   # 单文件便携可执行程序 (release/User VS Agent-0.1.0-win-x64.exe)
```

---

## 致谢 / Inspiration

- 本项目由 Yukikazesuki 提出产品构想、交互设计与手感打磨，由氖猫（Gemini Neon） 全程编码实现。
- 幽灵字盲打（Shadow Rewriting）交互灵感来源于 `vscode-plugin-swimming`，本项目在此理念基础上独立从零构建为物理只读的 Electron + Monaco + Mermaid 桌面软件。

---

## 开源协议

本项目采用整活版 **[MIT-NC（MIT No Claude License）](./LICENSE)** 协议（标准 MIT 条款 + 社区热梗 No-Claude 附加条款）。

