**简体中文** | [English](./README.en.md)

# 失重灵感（Zero-Gravity Muse）

面向 **Antigravity** 的本地小说沉浸阅读与 AI 实时协作创作插件（MCP App）。支持右侧辅助栏（`aux_pane`）与全屏（`global`）双入口，让你在阅读、批注、写作与 AI 润色之间无缝切换。

---

## 核心特性

### 1. 本地书架与多编码章节解析
- **原生与内置全局浏览**：侧栏「书架」统一管理本地文件夹、单文件打开与路径直达（支持 `file:///` URI）；顶层书本标签栏 `+` 提供全局目录树、跨书检索（`Ctrl+K`）与带小说文件显示的磁盘浏览器。
- **侧栏目录折叠记忆**：子文件夹默认折叠（仅自动展开当前打开文件的祖先路径），持久化记忆展开/折叠状态与滚动位置，支持篇数徽章、一键定位当前文件与全部折叠/展开。
- **自动编码识别与无损回写**：支持 `.md` 与 `.txt` 文档，自动识别 `UTF-8` / `GBK` / `GB18030` 编码，写回时保留原文件编码与换行符（`CRLF` / `LF`）。
- **智能分章与同目录连读**：自动识别中文章节、Markdown 标题与单篇文档；上/下一章连读与页脚篇数严格锁定在**当前子文件夹**内（避免误跳至大纲或其他卷目录），末章自动提示新建下一章。

### 2. 双层多标签页与全局写作模式
- **顶层书本标签 + 书内章节标签**：打开另一本书会在最顶层新增独立书本标签页，切换时自动同步侧栏文件树、折叠记忆与草稿；书内标签栏管理当前书的章节与大纲，支持 `Alt + 1~9` 快捷键切换、滚轮横向滚动与中键关闭。
- **全局阅读 / 写作模式切换**（`Ctrl+E`）：切换标签页或新建章节时自动延续当前全局工作状态；切走或关闭脏标签时自动后台暂存草稿。
- **精简单行顶栏与写作工具栏**：单行顶栏清晰分组模式切换、检索、独立胶囊式上/下一章按钮与 `Aa` 排版；写作模式支持分屏实时预览、一键正文排版、字数统计及同目录智能 **「新建下一章」**。

### 3. AI 实时协作与多段引用
- **多段叠加引用**：划词悬浮栏支持将多段内容（可跨章节、跨书籍）持续加入引用队列，支持去重、逐条移除、点击跳转原文、展开明细及一键附带要求发给 AI。
- **AI 快捷改写与批量批注**：内置「润色描写」「扩写细节」「精简节奏」等快捷指令或自定义提示词调度 `novel_edit_passage`；支持章节书签批注与整章批量发送改写。
- **无损落盘与撤销重做**：后端支持审阅（Diff 确认）与直写（原子落盘高亮 + 多步 **撤销 / 重做**）模式，自动保留编码与历史快照。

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
