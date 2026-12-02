**简体中文** | [English](./README.en.md)

# 失重灵感（Zero-Gravity Muse）

面向 **Antigravity** 的本地小说沉浸阅读与 AI 实时协作创作插件（MCP App）。支持右侧辅助栏（`aux_pane`）与全屏（`global`）双入口，让你在阅读、批注、写作与 AI 润色之间无缝切换。

---

## 核心特性

### 1. 本地书架与多编码章节解析
- **原生与内置浏览并存**：支持系统文件夹/单文件选择框、内置磁盘目录浏览器以及直接粘贴本地路径或 `file:///` URI。
- **自动编码识别与无损回写**：支持 `.md` 与 `.txt` 文档，自动识别 `UTF-8` / `GBK` / `GB18030` 编码，写回时保留原文件编码与换行符（`CRLF` / `LF`）。
- **智能分章与跨文件连读**：自动识别中文章节、Markdown 标题与单篇文档；支持自然排序、书架内全文检索（`Ctrl+Shift+F`）、快速切书（`Ctrl+K`）以及无缝跨文件上/下一章切换。

### 2. 多标签页与全局写作模式
- **浏览器式多标签栏**：同时打开多个章节或设定大纲进行对照创作，支持 `Alt + 1~9` 快捷键切换、滚轮横向滚动与中键关闭。
- **全局阅读 / 写作模式切换**（`Ctrl+E`）：切换标签页或新建章节时自动延续当前全局工作状态；切走或关闭脏标签时自动后台暂存草稿。
- **沉浸式写作工具栏**：支持全宽分屏实时预览、一键正文排版（首行清理、省略号与引号规范化）、字数统计以及基于当前所在目录的智能 **「新建下一章」**（自动递增章节序号）。

### 3. AI 实时协作（审阅 / 直写双模式）
- **划词悬浮工具栏**：
  - **引用到对话**：将选中片段连同文件路径与章节坐标附加至 Antigravity 对话上下文。
  - **AI 快捷改写**：内置「润色描写」「扩写细节」「精简节奏」等快捷指令或自定义提示词，直接调度 `novel_edit_passage`。
  - **批注与批量改写**：保存章节书签批注，并支持一键将整章批注汇总发送给 AI 批量修改。
- **双落盘模式**：
  - **审阅落盘（Review）**：AI 修改不直接覆写磁盘，而在侧栏原文内实时渲染红绿词级 Diff 对比，支持单条或批量「接受并保存 / 暂存 / 拒绝」。
  - **直写落盘（Direct）**：AI 修改立即原子写入本地文件并高亮展示改动，同时自动保存多步 **撤销 / 重做（Undo / Redo）** 历史快照。

### 4. 主题美学与精细排版
- **四套视觉主题**：`失重`（Native）、`纸墨`（Paper）、`竹韵`（Sage）、`素墨`（OLED），支持跟随宿主 / 浅色 / 深色切换及可选的 **线绘边框（Edge Art）** 角落点缀。
- **精细排版控制台**：支持衬线体/无衬线体、字号、行高、段间距、首行缩进、正文宽度调节与一键「恢复默认设置」。

---

## 安装与使用

### 1. 克隆到 Antigravity 插件目录

**Windows（PowerShell）：**

```powershell
git clone https://github.com/horoshiacelestina-blip/zero-gravity-muse.git "$env:USERPROFILE\.gemini\config\plugins\novel-reader"
cd "$env:USERPROFILE\.gemini\config\plugins\novel-reader"
npm install
```

**macOS / Linux：**

```bash
git clone https://github.com/horoshiacelestina-blip/zero-gravity-muse.git ~/.gemini/config/plugins/novel-reader
cd ~/.gemini/config/plugins/novel-reader
npm install
```

> `npm install` 会自动触发 `postinstall` 脚本构建单文件前端资源 `dist/app.html`。

### 2. 启用插件

在 Antigravity 的 **Plugins / Customizations** 中启用 **失重灵感**（或重启 MCP 服务），即可从右侧辅助栏或全局侧边栏打开使用，也可以直接在对话中输入：
- `打开失重灵感`
- `润色我在失重灵感中引用的这段文字`

---

## 本地开发

```bash
# 安装依赖并构建 UI
npm install

# 仅重新打包前端 ui/* + assets/* -> dist/app.html
npm run build:ui
```

### 目录结构

```text
├── plugin.json             # Antigravity 插件清单与快捷提示词
├── mcp_config.json         # MCP Server 启动配置
├── package.json            # 依赖与构建脚本
├── rules/AGENTS.md         # 配合 AI 协同改稿的插件级规则
├── server/
│   ├── index.mjs           # MCP Server 主入口与工具注册
│   ├── files.mjs           # 编码识别、章节切分、全文检索与 Diff 计算
│   ├── store.mjs           # 书架、进度、标签页、草稿与撤销栈持久化
│   └── picker.mjs          # 本地文件夹/文件原生选择框调用
├── ui/
│   ├── index.html          # 阅读器与写作台界面骨架
│   ├── styles.css          # 主题变量、线绘边框与排版样式
│   └── main.ts             # 前端状态机与 MCP App 交互逻辑
├── scripts/
│   ├── build-ui.mjs        # esbuild 内联打包与静态校验脚本
│   └── process-theme-art.py# 主题角落线绘遮罩图生成脚本
└── assets/
    ├── logo.svg            # 插件图标
    └── themes/             # 主题线绘遮罩 PNG
```

---

## License

本项目基于 [MIT License](./LICENSE) 开源。

---

特别感谢 **Gemini 4 neon** 提供全程支持。
