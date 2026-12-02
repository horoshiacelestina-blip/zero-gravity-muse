[简体中文](./README.md) | **English**

# Zero-Gravity Muse（失重灵感）

A local novel reading and AI-collaborative writing plugin (MCP App) built for **Antigravity**. With both right side-pane (`aux_pane`) and full-screen sidebar (`global`) entrypoints, it lets you switch effortlessly between immersive reading, annotating, drafting, and real-time AI editing.

---

## Key Features

### 1. Local Bookshelf & Multi-Encoding Chapter Parsing
- **Native & Built-in Browsing**: Supports native OS folder/file pickers, an in-app disk directory browser, and direct pasting of local paths or `file:///` URIs.
- **Lossless Encoding Detection**: Supports `.md` and `.txt` documents with automatic `UTF-8` / `GBK` / `GB18030` detection, preserving original file encodings and line endings (`CRLF` / `LF`) when writing back.
- **Smart Chapter Splitting & Cross-File Navigation**: Automatically parses Chinese chapter headings, Markdown headings, and standalone files; supports natural sorting, full-book search (`Ctrl+Shift+F`), quick switcher (`Ctrl+K`), and seamless cross-file previous/next chapter navigation.

### 2. Multi-Tab Workspace & Global Writing Mode
- **Browser-Style Tab Bar**: Keep multiple chapters, outlines, or character sheets open side by side, with `Alt + 1~9` quick switching, mouse-wheel horizontal scrolling, and middle-click close.
- **Global Reading / Writing Switch** (`Ctrl+E`): Preserves your reading or writing state consistently across tabs and newly created chapters, automatically stashing unsaved drafts when switching away or closing dirty tabs.
- **Focused Writing Toolbar**: Includes a side-by-side live preview split view, one-click prose formatter (whitespace cleanup, ellipsis & quote normalization), live word count, and smart **"New Next Chapter"** creation in the current folder with auto-incremented chapter numbering.

### 3. Real-Time AI Collaboration (Review & Direct Modes)
- **Floating Selection Toolbar**:
  - **Quote to Context**: Attaches the selected passage with its exact file path and chapter coordinates into Antigravity's conversation context.
  - **Quick AI Rewrites**: Built-in prompts (polish prose, expand details, tighten pacing) or custom instructions that invoke `novel_edit_passage`.
  - **Bookmarks & Batch Notes**: Save passage notes per chapter and send all notes in a chapter to AI for batch editing in one click.
- **Two Persistence Modes**:
  - **Review Mode**: AI edits appear inline as red/green word-level diffs inside the reader without touching disk yet—accept & save, stage as draft, or reject individually or in bulk.
  - **Direct Mode**: AI edits write atomically to disk and highlight the updated passage while keeping multi-step **Undo / Redo** snapshots.

### 4. Visual Themes & Fine Typography
- **Four Curated Themes**: `Native (失重)`, `Paper (纸墨)`, `Sage (竹韵)`, and `OLED (素墨)`, with Auto / Light / Dark switching and optional **Edge Art** corner vignettes.
- **Fine-Grained Typography Controls**: Customize serif/sans-serif fonts, font size, line height, paragraph spacing, first-line indent, content width, plus one-click Reset to Defaults.

---

## Installation

### 1. Clone into the Antigravity Plugins Directory

**Windows (PowerShell):**

```powershell
git clone https://github.com/horoshiacelestina-blip/zero-gravity-muse.git "$env:USERPROFILE\.gemini\config\plugins\novel-reader"
cd "$env:USERPROFILE\.gemini\config\plugins\novel-reader"
npm install
```

**macOS / Linux:**

```bash
git clone https://github.com/horoshiacelestina-blip/zero-gravity-muse.git ~/.gemini/config/plugins/novel-reader
cd ~/.gemini/config/plugins/novel-reader
npm install
```

> `npm install` automatically triggers `postinstall` to bundle the single-file UI asset at `dist/app.html`.

### 2. Enable the Plugin

Enable **失重灵感 (Zero-Gravity Muse)** in Antigravity's **Plugins / Customizations** settings (or refresh MCP servers), then open it from the right side-pane / left sidebar or ask Antigravity directly:
- `打开失重灵感`
- `润色我在失重灵感中引用的这段文字`

---

## Local Development

```bash
# Install dependencies and build the UI
npm install

# Rebuild ui/* + assets/* -> dist/app.html
npm run build:ui
```

### Project Structure

```text
├── plugin.json             # Antigravity plugin manifest & suggested prompts
├── mcp_config.json         # MCP server launch configuration
├── package.json            # Dependencies and build scripts
├── rules/AGENTS.md         # Plugin rules for AI-assisted novel editing
├── server/
│   ├── index.mjs           # MCP server entrypoint and tool registrations
│   ├── files.mjs           # Encoding detection, chapter parsing, search & diff
│   ├── store.mjs           # Persistent bookshelf, progress, tabs, drafts & undo stack
│   └── picker.mjs          # Native OS folder/file picker bridge
├── ui/
│   ├── index.html          # Reader and writer DOM layout
│   ├── styles.css          # Theme variables, edge art & typography styles
│   └── main.ts             # Client state machine and MCP App integration
├── scripts/
│   ├── build-ui.mjs        # esbuild single-file bundler and sanity checks
│   └── process-theme-art.py# Corner line-art alpha-mask generator
└── assets/
    ├── logo.svg            # Plugin icon
    └── themes/             # Corner line-art mask PNGs
```

---

## License

This project is open-sourced under the [MIT License](./LICENSE).

---

Special thanks to **Gemini 4 neon** for full-process support throughout this project.
