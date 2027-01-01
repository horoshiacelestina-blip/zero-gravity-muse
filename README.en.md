[简体中文](./README.md) | **English**

# Zero-Gravity Muse（失重灵感）

A local novel reading and AI-collaborative writing plugin (MCP App) built for **Antigravity**. With both right side-pane (`aux_pane`) and full-screen sidebar (`global`) entrypoints, it lets you switch effortlessly between immersive reading, annotating, drafting, and real-time AI editing.

---

## Key Features

### 1. Local Bookshelf & Multi-Encoding Chapter Parsing
- **Native & Global Browsing**: The sidebar **Bookshelf** manages local folders, single-file opening, and direct path/URI input; the `+` button in the top-level book tab bar opens a global bookshelf tree, cross-book quick search (`Ctrl+K`), and a disk browser that lists `.txt`/`.md` files.
- **Persistent Folder Collapse Memory**: Subfolders stay collapsed by default (expanding only the active file's ancestor chain on first open), persist fold states and scroll positions across reloads, and show file count badges plus one-click Locate Active File and Collapse/Expand All buttons.
- **Lossless Encoding Detection**: Supports `.md` and `.txt` documents with automatic `UTF-8` / `GBK` / `GB18030` detection, preserving original file encodings and line endings (`CRLF` / `LF`) when writing back.
- **Smart Chapter Splitting & Subfolder-Scoped Navigation**: Automatically parses Chinese chapter headings, Markdown headings, and standalone files; prev/next chapter navigation and footer counts stay strictly scoped to the **same subfolder**, turning the final chapter button into **New Next Chapter**.

### 2. Two-Tier Tabs & Global Writing Mode
- **Top-Level Book Tabs + Chapter Tabs**: Opening another book adds a dedicated tab at the very top of the window (switching its sidebar tree, fold memory, and drafts independently), while the inner tab strip holds chapters and outlines for the active book (`Alt + 1~9`, wheel scroll, middle-click close).
- **Global Reading / Writing Switch** (`Ctrl+E`): Preserves your reading or writing state consistently across tabs and newly created chapters, automatically stashing unsaved drafts when switching away or closing dirty tabs.
- **Streamlined Single-Row Topbar & Writing Toolbar**: Cleanly grouped mode switch, search, tactile prev/next chapter pill buttons, and `Aa` typography settings; writing mode includes side-by-side live preview, one-click prose formatter, word count, and smart **"New Next Chapter"** creation.

### 3. Real-Time AI Collaboration & Multi-Quote Queue
- **Multi-Passage Quoting**: Accumulate multiple selections across chapters and books into one quote queue with deduplication, per-item removal, click-to-jump navigation, expandable previews, and one-click prompt dispatch to AI.
- **Quick AI Rewrites & Batch Notes**: Built-in rewrite chips or custom instructions invoke `novel_edit_passage`; save chapter notes and send all chapter notes to AI in one batch.
- **Safe Persistence & Undo/Redo**: Backend retains support for both Review (inline diff confirm) and Direct (atomic write with highlight + multi-step **Undo / Redo**) modes.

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
