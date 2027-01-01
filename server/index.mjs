import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  registerAppTool,
  registerAppResource,
  RESOURCE_MIME_TYPE,
} from '@modelcontextprotocol/ext-apps/server';

import { NovelStore, normalizePathKey, isPathInsideDir } from './store.mjs';
import { pickLocalFolder, pickLocalFile } from './picker.mjs';
import {
  scanNovelFolder,
  readNovelFile,
  writeNovelFile,
  parseChapters,
  locatePassage,
  computeInlineDiff,
  naturalCompare,
  searchNovelFolder,
} from './files.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PLUGIN_ROOT = path.resolve(__dirname, '..');
const APP_URI = 'ui://novel-reader/app.html';

function parseDataDirArg(argv) {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg.startsWith('--data-dir=')) {
      return arg.slice('--data-dir='.length);
    }
    if (arg === '--data-dir' && argv[i + 1]) {
      return argv[i + 1];
    }
  }
  return process.env.NOVEL_READER_DATA_DIR || undefined;
}

const store = new NovelStore(parseDataDirArg(process.argv.slice(2)));

function loadAppHtml() {
  const htmlPath = process.env.NOVEL_READER_APP_HTML || path.join(PLUGIN_ROOT, 'dist', 'app.html');
  if (!fs.existsSync(htmlPath)) {
    return '<!doctype html><html><body><p>失重灵感前端尚未构建，请运行 npm run build:ui。</p></body></html>';
  }
  return fs.readFileSync(htmlPath, 'utf8');
}

async function getEffectiveDocument(filePath) {
  const disk = await readNovelFile(filePath);
  const draft = store.getDraft(disk.path);
  let hasDraft = false;
  let content = disk.content;

  if (draft && typeof draft.content === 'string') {
    // Discard stale draft if the disk file changed externally
    if (Math.abs(disk.mtimeMs - (draft.baseMtimeMs || 0)) < 150) {
      content = draft.content;
      hasDraft = content !== disk.content;
      if (!hasDraft) {
        store.clearDraft(disk.path);
      }
    } else {
      store.clearDraft(disk.path);
    }
  }

  return {
    ...disk,
    diskContent: disk.content,
    content,
    hasDraft,
  };
}

function findChapterIndexForOffset(chapters, offset) {
  for (let i = 0; i < chapters.length; i += 1) {
    if (offset >= chapters[i].startOffset && offset < chapters[i].endOffset) {
      return i;
    }
  }
  return Math.max(0, chapters.length - 1);
}

async function buildChapterPayload(filePath, requestedChapterIndex) {
  const doc = await getEffectiveDocument(filePath);
  const { chapters, tocHeadings } = parseChapters(doc.content, doc.ext);
  const savedProgress = store.getProgress(doc.path);

  let chapterIndex =
    typeof requestedChapterIndex === 'number' && Number.isFinite(requestedChapterIndex)
      ? Math.floor(requestedChapterIndex)
      : savedProgress.chapterIndex || 0;
  chapterIndex = Math.min(Math.max(0, chapterIndex), Math.max(0, chapters.length - 1));

  const ch = chapters[chapterIndex];
  const chapterText = doc.content.slice(ch.startOffset, ch.endOffset);

  const pendingEdits = store.getPendingEdits(doc.path);
  const pendingHunks = [];
  const pendingChapterSet = new Set();

  for (const edit of pendingEdits) {
    const loc = locatePassage(doc.content, edit.targetText, edit.occurrence || 1);
    if (!loc.found) continue;
    const chIdx = findChapterIndexForOffset(chapters, loc.start);
    pendingChapterSet.add(chIdx);
    if (loc.start >= ch.startOffset && loc.end <= ch.endOffset) {
      pendingHunks.push({
        id: edit.id,
        start: loc.start - ch.startOffset,
        end: loc.end - ch.startOffset,
        targetText: doc.content.slice(loc.start, loc.end),
        replacementText: edit.replacementText,
        reason: edit.reason || '',
        createdAt: edit.createdAt,
        diff: computeInlineDiff(doc.content.slice(loc.start, loc.end), edit.replacementText),
      });
    }
  }
  pendingHunks.sort((a, b) => a.start - b.start);

  const recentHighlights = store.getRecentHighlights(doc.path);
  const highlightHunks = [];
  for (const hl of recentHighlights) {
    const loc = locatePassage(doc.content, hl.replacementText, 1);
    if (!loc.found) continue;
    if (loc.start >= ch.startOffset && loc.end <= ch.endOffset) {
      highlightHunks.push({
        id: hl.id,
        start: loc.start - ch.startOffset,
        end: loc.end - ch.startOffset,
        targetText: hl.targetText,
        replacementText: doc.content.slice(loc.start, loc.end),
        reason: hl.reason || '',
        appliedAt: hl.appliedAt,
        diff: computeInlineDiff(hl.targetText, doc.content.slice(loc.start, loc.end)),
      });
    }
  }
  highlightHunks.sort((a, b) => a.start - b.start);

  return {
    stateVersion: store.getStateVersion(),
    file: {
      path: doc.path,
      name: doc.name,
      ext: doc.ext,
      encoding: doc.encoding,
      size: doc.size,
      mtimeMs: doc.mtimeMs,
      totalChars: doc.content.length,
      hasDraft: doc.hasDraft,
    },
    chapters: chapters.map((c) => ({
      index: c.index,
      title: c.title,
      charCount: c.charCount,
    })),
    chapterIndex,
    chapterTitle: ch.title,
    chapterText,
    tocHeadings,
    scrollRatio: savedProgress.chapterIndex === chapterIndex ? savedProgress.scrollRatio || 0 : 0,
    pendingHunks,
    allPendingCount: pendingEdits.length,
    pendingChapters: Array.from(pendingChapterSet).sort((a, b) => a - b),
    highlightHunks,
    notes: store.getNotes(doc.path),
    history: store.getHistoryCounts(doc.path),
  };
}

async function safeScanActiveFolder(folderPath) {
  if (!folderPath || !fs.existsSync(folderPath)) return null;
  try {
    return await scanNovelFolder(folderPath);
  } catch {
    return null;
  }
}

async function buildBootstrapPayload() {
  const summary = store.getSummary();
  const scan = await safeScanActiveFolder(summary.activeFolder);

  let activeChapter = null;
  if (summary.activeFile && fs.existsSync(summary.activeFile)) {
    try {
      activeChapter = await buildChapterPayload(summary.activeFile);
    } catch {
      activeChapter = null;
    }
  }

  const rawTabs = Array.isArray(summary.openTabs) ? summary.openTabs : [];
  const cleanedTabs = rawTabs.filter(
    (t) => t && typeof t.filePath === 'string' && fs.existsSync(t.filePath),
  );
  let nextActiveTabId =
    typeof summary.activeTabId === 'string' && cleanedTabs.some((t) => t.id === summary.activeTabId)
      ? summary.activeTabId
      : null;

  if (!nextActiveTabId && cleanedTabs.length > 0) {
    const activeKey = activeChapter?.file?.path ? normalizePathKey(activeChapter.file.path) : null;
    const matched = activeKey
      ? cleanedTabs.find(
          (t) =>
            normalizePathKey(t.filePath) === activeKey &&
            t.chapterIndex === activeChapter.chapterIndex,
        ) || cleanedTabs.find((t) => normalizePathKey(t.filePath) === activeKey)
      : null;
    nextActiveTabId = (matched || cleanedTabs[0]).id;
  }

  if (cleanedTabs.length !== rawTabs.length || nextActiveTabId !== summary.activeTabId) {
    store.saveTabs(cleanedTabs, nextActiveTabId);
  }

  // Clean or synthesize top-level openBooks so multi-book tabs stay valid across restarts
  const rawBooks = Array.isArray(summary.openBooks) ? summary.openBooks : [];
  let cleanedBooks = rawBooks
    .filter((b) => b && typeof b.folderPath === 'string' && fs.existsSync(b.folderPath))
    .map((b) => {
      const resolvedFolder = path.resolve(b.folderPath);
      const bookTabs = Array.isArray(b.openTabs)
        ? b.openTabs.filter((t) => t && typeof t.filePath === 'string' && fs.existsSync(t.filePath))
        : [];
      const activeFile =
        typeof b.activeFile === 'string' && fs.existsSync(b.activeFile) ? path.resolve(b.activeFile) : null;
      const activeTabId =
        typeof b.activeTabId === 'string' && bookTabs.some((t) => t.id === b.activeTabId)
          ? b.activeTabId
          : bookTabs[0]?.id || null;
      return {
        id: String(b.id || normalizePathKey(resolvedFolder)),
        folderPath: resolvedFolder,
        name: String(b.name || path.basename(resolvedFolder) || resolvedFolder),
        activeFile,
        activeChapterIndex: Math.max(0, Math.floor(Number(b.activeChapterIndex) || 0)),
        openTabs: bookTabs,
        activeTabId,
      };
    });

  let nextActiveBookId =
    typeof summary.activeBookId === 'string' && cleanedBooks.some((b) => b.id === summary.activeBookId)
      ? summary.activeBookId
      : null;

  if (cleanedBooks.length === 0 && (summary.activeFolder && fs.existsSync(summary.activeFolder) || cleanedTabs.length > 0)) {
    const bookMap = new Map();
    const ensureBook = (folderPath) => {
      const resolved = path.resolve(folderPath);
      const id = normalizePathKey(resolved);
      if (!bookMap.has(id)) {
        bookMap.set(id, {
          id,
          folderPath: resolved,
          name: path.basename(resolved) || resolved,
          activeFile: null,
          activeChapterIndex: 0,
          openTabs: [],
          activeTabId: null,
        });
      }
      return bookMap.get(id);
    };

    if (summary.activeFolder && fs.existsSync(summary.activeFolder)) {
      ensureBook(summary.activeFolder);
    }
    for (const tab of cleanedTabs) {
      const pf = resolveParentFolderForFile(tab.filePath);
      if (fs.existsSync(pf)) {
        const bk = ensureBook(pf);
        bk.openTabs.push(tab);
        if (tab.id === nextActiveTabId) {
          bk.activeTabId = tab.id;
          bk.activeFile = tab.filePath;
          bk.activeChapterIndex = tab.chapterIndex;
        }
      }
    }
    for (const bk of bookMap.values()) {
      if (!bk.activeTabId && bk.openTabs.length > 0) {
        bk.activeTabId = bk.openTabs[0].id;
      }
      if (!bk.activeFile && bk.activeTabId) {
        const t = bk.openTabs.find((x) => x.id === bk.activeTabId);
        if (t) {
          bk.activeFile = t.filePath;
          bk.activeChapterIndex = t.chapterIndex;
        }
      }
    }
    cleanedBooks = Array.from(bookMap.values());
    if (activeChapter?.file?.path) {
      const pf = resolveParentFolderForFile(activeChapter.file.path);
      const pfId = normalizePathKey(pf);
      nextActiveBookId = bookMap.has(pfId) ? pfId : cleanedBooks[0]?.id || null;
    } else if (summary.activeFolder) {
      const afId = normalizePathKey(summary.activeFolder);
      nextActiveBookId = bookMap.has(afId) ? afId : cleanedBooks[0]?.id || null;
    } else {
      nextActiveBookId = cleanedBooks[0]?.id || null;
    }
    if (cleanedBooks.length > 0) {
      store.saveBooks(cleanedBooks, nextActiveBookId);
    }
  } else if (cleanedBooks.length !== rawBooks.length || nextActiveBookId !== summary.activeBookId) {
    if (!nextActiveBookId && cleanedBooks.length > 0) {
      const afId = summary.activeFolder ? normalizePathKey(summary.activeFolder) : null;
      nextActiveBookId =
        (afId && cleanedBooks.find((b) => normalizePathKey(b.folderPath) === afId)?.id) ||
        cleanedBooks[0].id;
    }
    store.saveBooks(cleanedBooks, nextActiveBookId);
  }

  return {
    ...summary,
    openTabs: cleanedTabs,
    activeTabId: nextActiveTabId,
    openBooks: cleanedBooks,
    activeBookId: nextActiveBookId,
    expandedDirs: summary.expandedDirs || {},
    scan,
    activeChapter,
  };
}

function appResult(data, textSummary) {
  return {
    content: [{ type: 'text', text: textSummary || JSON.stringify(data) }],
    structuredContent: data,
  };
}

function resolveParentFolderForFile(filePath) {
  const resolved = path.resolve(filePath);
  let bestMatch = null;
  let bestLen = -1;
  for (const f of store.state.folders) {
    if (isPathInsideDir(resolved, f.path)) {
      const fLen = normalizePathKey(f.path).length;
      if (fLen > bestLen) {
        bestLen = fLen;
        bestMatch = f.path;
      }
    }
  }
  return bestMatch || path.dirname(resolved);
}

// --- Initialize MCP Server ---

const server = new McpServer(
  {
    name: 'novel-reader',
    version: '1.0.0',
  },
  {
    capabilities: {
      tools: {},
      resources: {},
    },
  },
);

// UI Resource
registerAppResource(
  server,
  '失重灵感',
  APP_URI,
  {
    description: 'Antigravity 科技风本地小说阅读与创作器界面',
    _meta: {
      ui: {
        prefersBorder: false,
      },
    },
  },
  async () => ({
    contents: [
      {
        uri: APP_URI,
        mimeType: RESOURCE_MIME_TYPE,
        text: loadAppHtml(),
        _meta: {
          ui: {
            prefersBorder: false,
          },
        },
      },
    ],
  }),
);

// 1. Entrypoint Tool (aux_pane + global sidebar)
registerAppTool(
  server,
  'open_novel_reader',
  {
    title: '失重灵感',
    description:
      '打开或刷新右侧栏/全屏的「失重灵感」。所有参数均可选；不传参数时恢复上次记忆的文件夹与阅读进度。',
    inputSchema: z.object({
      folderPath: z.string().nullish().describe('可选，要打开并记忆的本地小说文件夹路径'),
      filePath: z.string().nullish().describe('可选，要立即打开的 .txt 或 .md 小说文件路径'),
      chapterIndex: z.number().int().min(0).nullish().describe('可选，要跳转的章节序号（从 0 开始）'),
      highlightText: z.string().nullish().describe('可选，跳转后定位高亮的文本片段'),
    }),
    _meta: {
      ui: {
        resourceUri: APP_URI,
      },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'aux_pane', title: '失重灵感' },
          { type: 'global', title: '失重灵感' },
        ],
      },
    },
  },
  async (args = {}) => {
    if (args.folderPath) {
      const resolvedFolder = path.resolve(args.folderPath);
      if (!fs.existsSync(resolvedFolder) || !fs.statSync(resolvedFolder).isDirectory()) {
        return {
          content: [{ type: 'text', text: `文件夹不存在或无法访问: ${resolvedFolder}` }],
          isError: true,
        };
      }
      store.addOrActivateFolder(resolvedFolder);
    }

    if (args.filePath) {
      const resolvedFile = path.resolve(args.filePath);
      if (!fs.existsSync(resolvedFile)) {
        return {
          content: [{ type: 'text', text: `文件不存在: ${resolvedFile}` }],
          isError: true,
        };
      }
      const folder = args.folderPath
        ? path.resolve(args.folderPath)
        : resolveParentFolderForFile(resolvedFile);
      if (!store.state.folders.some((f) => normalizePathKey(f.path) === normalizePathKey(folder))) {
        store.addOrActivateFolder(folder);
      }
      store.setActiveFile(resolvedFile, folder);
      if (typeof args.chapterIndex === 'number') {
        store.saveProgress(resolvedFile, args.chapterIndex, 0);
      }
    }

    const summary = store.getSummary();
    let activeMeta = null;
    if (summary.activeFile && fs.existsSync(summary.activeFile)) {
      try {
        const doc = await getEffectiveDocument(summary.activeFile);
        const { chapters } = parseChapters(doc.content, doc.ext);
        let targetChapter =
          typeof args.chapterIndex === 'number'
            ? args.chapterIndex
            : store.getProgress(doc.path).chapterIndex || 0;

        if (args.highlightText) {
          const loc = locatePassage(doc.content, args.highlightText, 1);
          if (loc.found) {
            targetChapter = findChapterIndexForOffset(chapters, loc.start);
            store.saveProgress(doc.path, targetChapter, 0);
          }
        }
        targetChapter = Math.min(Math.max(0, targetChapter), Math.max(0, chapters.length - 1));
        activeMeta = {
          filePath: doc.path,
          fileName: doc.name,
          chapterIndex: targetChapter,
          chapterTitle: chapters[targetChapter]?.title || '全文',
          totalChapters: chapters.length,
        };
      } catch {
        activeMeta = null;
      }
    }

    const payload = {
      ...summary,
      activeMeta,
      highlightText: args.highlightText || null,
    };

    const textMsg = activeMeta
      ? `已打开失重灵感：${activeMeta.fileName} · ${activeMeta.chapterTitle}（第 ${activeMeta.chapterIndex + 1}/${activeMeta.totalChapters} 章）`
      : summary.activeFolder
        ? `已打开失重灵感，当前书架文件夹：${summary.activeFolder}`
        : '已打开失重灵感，请在侧栏选择本地小说文件夹。';

    return appResult(payload, textMsg);
  },
);

// 2. Model-Visible Context Tool
server.registerTool(
  'novel_read_context',
  {
    title: '读取小说阅读器上下文',
    description:
      '查看当前在失重灵感中打开的书籍、章节目录或指定片段上下文，以便精准修改或分析剧情。',
    inputSchema: z.object({
      filePath: z.string().optional().describe('可选，目标小说文件路径；省略时使用阅读器当前打开的文件'),
      chapterIndex: z.number().int().min(0).optional().describe('可选，要读取的章节序号（从 0 开始）'),
      query: z.string().optional().describe('可选，在文件中搜索关键词并返回前后文片段'),
      maxChars: z.number().int().min(200).max(20000).optional().describe('可选，最大返回字符数，默认 6000'),
    }),
  },
  async (args = {}) => {
    const targetPath = args.filePath ? path.resolve(args.filePath) : store.state.activeFile;
    if (!targetPath || !fs.existsSync(targetPath)) {
      const scan = await safeScanActiveFolder(store.state.activeFolder);
      return appResult(
        {
          activeFolder: store.state.activeFolder,
          activeFile: store.state.activeFile,
          files: scan?.flatFiles?.slice(0, 50) || [],
        },
        scan?.flatFiles?.length
          ? `当前未打开具体文件。书架文件夹 ${store.state.activeFolder} 中共有 ${scan.flatFiles.length} 个文档。`
          : '当前阅读器尚未打开任何本地小说文件夹或文件。',
      );
    }

    const doc = await getEffectiveDocument(targetPath);
    const { chapters } = parseChapters(doc.content, doc.ext);
    const limit = args.maxChars || 6000;

    if (args.query) {
      const loc = locatePassage(doc.content, args.query, 1);
      if (!loc.found) {
        return appResult(
          { found: false, filePath: doc.path, query: args.query },
          `在 ${doc.name} 中未找到匹配片段：“${args.query}”`,
        );
      }
      const chIdx = findChapterIndexForOffset(chapters, loc.start);
      const pad = Math.floor(limit / 2);
      const start = Math.max(0, loc.start - pad);
      const end = Math.min(doc.content.length, loc.end + pad);
      const excerpt = doc.content.slice(start, end);
      return appResult(
        {
          found: true,
          filePath: doc.path,
          chapterIndex: chIdx,
          chapterTitle: chapters[chIdx]?.title,
          excerpt,
        },
        `文件：${doc.name}\n章节：${chapters[chIdx]?.title || '全文'}（第 ${chIdx + 1}/${chapters.length} 章）\n\n${excerpt}`,
      );
    }

    const chIdx = Math.min(
      Math.max(
        0,
        typeof args.chapterIndex === 'number'
          ? args.chapterIndex
          : store.getProgress(doc.path).chapterIndex || 0,
      ),
      Math.max(0, chapters.length - 1),
    );
    const ch = chapters[chIdx];
    const rawChapter = doc.content.slice(ch.startOffset, ch.endOffset);
    const truncated = rawChapter.length > limit;
    const excerpt = truncated ? `${rawChapter.slice(0, limit)}\n...(本章节剩余 ${rawChapter.length - limit} 字已截断)` : rawChapter;

    return appResult(
      {
        filePath: doc.path,
        fileName: doc.name,
        encoding: doc.encoding,
        editMode: store.state.prefs.editMode,
        chapterIndex: chIdx,
        chapterTitle: ch.title,
        totalChapters: chapters.length,
        truncated,
        excerpt,
      },
      `文件：${doc.name}（编码: ${doc.encoding}，编辑模式: ${store.state.prefs.editMode === 'review' ? '审阅落盘' : '直写落盘'}）\n章节：${ch.title}（第 ${chIdx + 1}/${chapters.length} 章）\n\n${excerpt}`,
    );
  },
);

// 3. Model-Visible Live Edit Tool
server.registerTool(
  'novel_edit_passage',
  {
    title: '修改小说片段并实时同步阅读器',
    description:
      '对小说中的指定原文片段进行修改、润色或改写。根据用户在阅读器中选定的模式（审阅落盘 / 直写落盘），自动在侧栏展示行内 Diff 对比供确认，或直接落盘并高亮新文本、支持一键撤销。',
    inputSchema: z.object({
      filePath: z.string().optional().describe('可选，目标 .txt/.md 文件路径；省略时使用阅读器当前打开的文件'),
      targetText: z.string().min(1).describe('文件中要被替换的原文精确片段（尽量包含完整句段）'),
      replacementText: z.string().describe('修改后的新文本内容'),
      reason: z.string().optional().describe('简短说明修改意图（例如：增强画面感、润色对话节奏）'),
      occurrence: z.number().int().min(1).optional().describe('若原文出现多次，指定第几次出现（默认 1）'),
    }),
  },
  async (args) => {
    const targetPath = args.filePath ? path.resolve(args.filePath) : store.state.activeFile;
    if (!targetPath || !fs.existsSync(targetPath)) {
      return {
        content: [{ type: 'text', text: '未找到目标小说文件，请先在失重灵感中打开文件或传入有效的 filePath。' }],
        isError: true,
      };
    }

    const doc = await getEffectiveDocument(targetPath);
    const loc = locatePassage(doc.content, args.targetText, args.occurrence || 1);
    if (!loc.found) {
      return {
        content: [
          {
            type: 'text',
            text: `未在 ${doc.name} 中定位到目标片段。请先调用 novel_read_context 确认原文精确内容后重试。`,
          },
        ],
        isError: true,
      };
    }

    const exactTarget = doc.content.slice(loc.start, loc.end);
    const { chapters } = parseChapters(doc.content, doc.ext);
    const chapterIndex = findChapterIndexForOffset(chapters, loc.start);
    const chapterTitle = chapters[chapterIndex]?.title || '全文';
    const mode = store.state.prefs.editMode || 'review';

    // Ensure active file points to this file so UI displays it
    if (!store.state.activeFile || normalizePathKey(store.state.activeFile) !== normalizePathKey(doc.path)) {
      store.setActiveFile(doc.path, resolveParentFolderForFile(doc.path));
    }

    if (mode === 'review') {
      const edit = store.addPendingEdit({
        filePath: doc.path,
        targetText: exactTarget,
        replacementText: args.replacementText,
        reason: args.reason || '',
        occurrence: args.occurrence || 1,
      });

      return appResult(
        {
          mode: 'review',
          editId: edit.id,
          filePath: doc.path,
          chapterIndex,
          chapterTitle,
          stateVersion: store.getStateVersion(),
        },
        `已生成修改建议并实时推送至「失重灵感」（审阅落盘模式）：\n- 文件：${doc.name}\n- 章节：${chapterTitle}\n- 原文尚未写入磁盘，用户可在侧栏阅读器中查看红绿 Diff 对比并点击「接受并保存」或「拒绝」。`,
      );
    }

    // Direct mode: push undo snapshot of disk content, replace & write atomically, record highlight
    store.pushUndoSnapshot(doc.path, {
      content: doc.diskContent,
      encoding: doc.encoding,
      eol: doc.eol,
    });

    const updatedContent =
      doc.content.slice(0, loc.start) + args.replacementText + doc.content.slice(loc.end);
    await writeNovelFile(doc.path, updatedContent, doc.encoding, doc.eol);
    store.clearDraft(doc.path);
    store.clearPendingEdits(doc.path);
    const hl = store.addRecentHighlight(doc.path, {
      targetText: exactTarget,
      replacementText: args.replacementText,
      reason: args.reason || '',
    });

    return appResult(
      {
        mode: 'direct',
        highlightId: hl.id,
        filePath: doc.path,
        chapterIndex,
        chapterTitle,
        stateVersion: store.getStateVersion(),
      },
      `已直接修改并写入文件（直写落盘模式），右侧阅读器已实时刷新高亮：\n- 文件：${doc.name}（保留 ${doc.encoding} 编码）\n- 章节：${chapterTitle}\n- 支持在阅读器中一键撤销或对比原文。`,
    );
  },
);

// --- App-Only Tools (visibility: ["app"]) ---

const APP_ONLY_META = { ui: { visibility: ['app'] } };

server.registerTool(
  'app_get_bootstrap',
  {
    description: '获取阅读器初始化状态、书架文件夹、当前目录与章节内容',
    inputSchema: z.object({}),
    _meta: APP_ONLY_META,
  },
  async () => {
    const payload = await buildBootstrapPayload();
    return appResult(payload, 'ok');
  },
);

server.registerTool(
  'app_pick_folder',
  {
    description: '打开 Windows 原生文件夹选择框并记忆选中的本地小说文件夹',
    inputSchema: z.object({
      initialPath: z.string().nullish(),
    }),
    _meta: APP_ONLY_META,
  },
  async (args = {}) => {
    const picked = await pickLocalFolder(args.initialPath || store.state.activeFolder);
    if (picked.cancelled || !picked.path) {
      return appResult(
        {
          cancelled: true,
          error: picked.error || null,
          stateVersion: store.getStateVersion(),
        },
        picked.error || 'cancelled',
      );
    }

    const activeFolder = store.addOrActivateFolder(picked.path);
    const scan = await scanNovelFolder(activeFolder);
    return appResult(
      {
        cancelled: false,
        activeFolder,
        folders: store.state.folders,
        scan,
        stateVersion: store.getStateVersion(),
      },
      `已选择文件夹: ${activeFolder}`,
    );
  },
);

server.registerTool(
  'app_list_dirs',
  {
    description: '列出本地磁盘盘符、常用目录或指定文件夹下的子目录（可选同时列出 .txt/.md 小说文件），用于在应用内全局浏览目录',
    inputSchema: z.object({
      dirPath: z.string().nullish(),
      includeFiles: z.boolean().optional(),
    }),
    _meta: APP_ONLY_META,
  },
  async (args = {}) => {
    const raw = typeof args.dirPath === 'string' ? args.dirPath.trim() : '';
    const includeFiles = Boolean(args.includeFiles);
    if (!raw) {
      const home = os.homedir();
      const quickCandidates = [
        { name: '桌面 (Desktop)', path: path.join(home, 'Desktop') },
        { name: '文档 (Documents)', path: path.join(home, 'Documents') },
        { name: '下载 (Downloads)', path: path.join(home, 'Downloads') },
        { name: '用户目录', path: home },
      ];
      const quickDirs = quickCandidates.filter((item) => {
        try {
          return fs.existsSync(item.path) && fs.statSync(item.path).isDirectory();
        } catch {
          return false;
        }
      });

      const drives = [];
      if (process.platform === 'win32') {
        for (let code = 67; code <= 90; code += 1) {
          const drive = `${String.fromCharCode(code)}:\\`;
          try {
            if (fs.existsSync(drive)) {
              drives.push({ name: `${String.fromCharCode(code)} 盘 (${drive})`, path: drive });
            }
          } catch {
            // Skip inaccessible drive
          }
        }
      } else {
        drives.push({ name: '根目录 (/)', path: '/' });
      }

      return appResult(
        {
          isRoot: true,
          currentPath: '',
          parentPath: null,
          quickDirs,
          dirs: drives,
          files: [],
          novelFileCount: 0,
        },
        'ok',
      );
    }

    const resolved = path.resolve(raw);
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
      return {
        content: [{ type: 'text', text: `目录不存在或无法访问：${resolved}` }],
        isError: true,
      };
    }

    const entries = await fs.promises.readdir(resolved, { withFileTypes: true });
    const dirs = [];
    const files = [];
    let novelFileCount = 0;

    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.name === '$RECYCLE.BIN' || entry.name === 'System Volume Information') {
        continue;
      }
      if (entry.isDirectory()) {
        dirs.push({
          name: entry.name,
          path: path.join(resolved, entry.name),
        });
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        if (ext === '.txt' || ext === '.md') {
          novelFileCount += 1;
          if (includeFiles) {
            const fullPath = path.join(resolved, entry.name);
            let size = 0;
            try {
              size = fs.statSync(fullPath).size;
            } catch {
              size = 0;
            }
            files.push({
              name: entry.name,
              path: fullPath,
              ext,
              size,
            });
          }
        }
      }
    }

    dirs.sort((a, b) => naturalCompare(a.name, b.name));
    if (includeFiles) {
      files.sort((a, b) => naturalCompare(a.name, b.name));
    }
    const parsedRoot = path.parse(resolved).root;
    const isDriveRoot = resolved.toLowerCase() === parsedRoot.toLowerCase();
    const parentPath = isDriveRoot ? '' : path.dirname(resolved);

    return appResult(
      {
        isRoot: false,
        currentPath: resolved,
        parentPath,
        quickDirs: [],
        dirs: dirs.slice(0, 300),
        files: includeFiles ? files.slice(0, 300) : [],
        novelFileCount,
      },
      'ok',
    );
  },
);

server.registerTool(
  'app_browse_bookshelf',
  {
    description: '只读扫描所有书架文件夹的完整目录树与文件列表，用于全局切书与目录浏览（不会改动当前活动书架）',
    inputSchema: z.object({}),
    _meta: APP_ONLY_META,
  },
  async () => {
    const folders = Array.isArray(store.state.folders) ? store.state.folders : [];
    const books = [];
    for (const f of folders) {
      if (!f?.path || !fs.existsSync(f.path)) continue;
      try {
        const scan = await scanNovelFolder(f.path);
        books.push({
          folderPath: path.resolve(f.path),
          name: f.name || path.basename(f.path) || f.path,
          root: scan.root,
          flatFiles: scan.flatFiles,
          fileCount: scan.flatFiles.length,
          truncated: scan.truncated,
        });
      } catch {
        // Skip unreadable folder
      }
    }
    return appResult(
      {
        books,
        stateVersion: store.getStateVersion(),
      },
      'ok',
    );
  },
);

function parseLocalPathInput(rawInput) {
  let cleaned = rawInput.trim().replace(/^["']|["']$/g, '');
  if (/^file:\/\//i.test(cleaned)) {
    try {
      cleaned = fileURLToPath(cleaned);
    } catch {
      cleaned = decodeURIComponent(cleaned.replace(/^file:\/\/\//i, ''));
    }
  }
  return path.resolve(cleaned);
}

async function openFileAndEnsureFolder(filePath, chapterIndex) {
  const resolved = path.resolve(filePath);
  const ext = path.extname(resolved).toLowerCase();
  if (ext !== '.txt' && ext !== '.md') {
    throw new Error(`仅支持 .txt 和 .md 文档：${path.basename(resolved)}`);
  }
  let folder = resolveParentFolderForFile(resolved);
  if (!store.state.folders.some((f) => normalizePathKey(f.path) === normalizePathKey(folder))) {
    folder = store.addOrActivateFolder(folder);
  }
  store.setActiveFile(resolved, folder);
  const scan = await scanNovelFolder(folder);
  const chapter = await buildChapterPayload(resolved, chapterIndex);
  return {
    activeFolder: folder,
    folders: store.state.folders,
    recentFiles: store.state.recentFiles,
    scan,
    chapter,
    stateVersion: store.getStateVersion(),
  };
}

server.registerTool(
  'app_pick_file',
  {
    description: '打开 Windows 原生单文件选择框（.txt/.md），立即打开小说并记住所在目录',
    inputSchema: z.object({
      initialPath: z.string().nullish(),
    }),
    _meta: APP_ONLY_META,
  },
  async (args = {}) => {
    const picked = await pickLocalFile(
      args.initialPath || store.state.activeFile || store.state.activeFolder,
    );
    if (picked.cancelled || !picked.path) {
      return appResult(
        {
          cancelled: true,
          error: picked.error || null,
          stateVersion: store.getStateVersion(),
        },
        picked.error || 'cancelled',
      );
    }
    const result = await openFileAndEnsureFolder(picked.path);
    return appResult(
      {
        cancelled: false,
        ...result,
      },
      `已打开文档: ${picked.path}`,
    );
  },
);

server.registerTool(
  'app_add_folder_path',
  {
    description: '通过输入本地路径添加小说文件夹，或直接打开单个 .txt/.md 文件路径',
    inputSchema: z.object({
      folderPath: z.string().min(1),
    }),
    _meta: APP_ONLY_META,
  },
  async ({ folderPath }) => {
    const resolved = parseLocalPathInput(folderPath);
    if (!fs.existsSync(resolved)) {
      return {
        content: [{ type: 'text', text: `找不到路径或无权限访问：${resolved}` }],
        isError: true,
      };
    }
    const stat = fs.statSync(resolved);
    if (stat.isFile()) {
      const opened = await openFileAndEnsureFolder(resolved);
      return appResult(
        {
          openedFile: true,
          ...opened,
        },
        'ok',
      );
    }
    if (!stat.isDirectory()) {
      return {
        content: [{ type: 'text', text: `无效路径：${resolved}` }],
        isError: true,
      };
    }
    const activeFolder = store.addOrActivateFolder(resolved);
    const scan = await scanNovelFolder(activeFolder);
    return appResult(
      {
        openedFile: false,
        activeFolder,
        folders: store.state.folders,
        recentFiles: store.state.recentFiles,
        scan,
        stateVersion: store.getStateVersion(),
      },
      'ok',
    );
  },
);

server.registerTool(
  'app_remove_folder',
  {
    description: '从记忆书架中移除文件夹（不删除本地磁盘文件）',
    inputSchema: z.object({
      folderPath: z.string().min(1),
    }),
    _meta: APP_ONLY_META,
  },
  async ({ folderPath }) => {
    store.removeFolder(folderPath);
    const scan = await safeScanActiveFolder(store.state.activeFolder);
    return appResult(
      {
        folders: store.state.folders,
        activeFolder: store.state.activeFolder,
        activeFile: store.state.activeFile,
        scan,
        stateVersion: store.getStateVersion(),
      },
      'ok',
    );
  },
);

server.registerTool(
  'app_scan_folder',
  {
    description: '切换并扫描指定的书架文件夹',
    inputSchema: z.object({
      folderPath: z.string().min(1),
    }),
    _meta: APP_ONLY_META,
  },
  async ({ folderPath }) => {
    const resolved = path.resolve(folderPath);
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
      return {
        content: [{ type: 'text', text: `文件夹不存在：${resolved}` }],
        isError: true,
      };
    }
    const activeFolder = store.addOrActivateFolder(resolved);
    const scan = await scanNovelFolder(activeFolder);
    return appResult(
      {
        activeFolder,
        folders: store.state.folders,
        scan,
        stateVersion: store.getStateVersion(),
      },
      'ok',
    );
  },
);

server.registerTool(
  'app_open_file',
  {
    description: '打开指定 .txt 或 .md 小说文件并读取记忆进度章节',
    inputSchema: z.object({
      filePath: z.string().min(1),
      chapterIndex: z.number().int().min(0).nullish(),
      includeScan: z.boolean().optional(),
      registerFolder: z.boolean().optional(),
    }),
    _meta: APP_ONLY_META,
  },
  async ({ filePath, chapterIndex, includeScan, registerFolder }) => {
    const resolved = path.resolve(filePath);
    if (!fs.existsSync(resolved)) {
      return {
        content: [{ type: 'text', text: `文件不存在：${resolved}` }],
        isError: true,
      };
    }
    const prevFolderKey = store.state.activeFolder ? normalizePathKey(store.state.activeFolder) : null;
    let parentFolder = resolveParentFolderForFile(resolved);
    const knownFolder = store.state.folders.some(
      (f) => normalizePathKey(f.path) === normalizePathKey(parentFolder),
    );
    if (knownFolder) {
      store.setActiveFile(resolved, parentFolder);
    } else if (registerFolder) {
      parentFolder = store.addOrActivateFolder(parentFolder);
      store.setActiveFile(resolved, parentFolder);
    } else {
      store.setActiveFile(resolved, store.state.activeFolder);
    }
    const nextFolderKey = store.state.activeFolder ? normalizePathKey(store.state.activeFolder) : null;
    const folderChanged = nextFolderKey !== prevFolderKey;
    const scan =
      (includeScan || folderChanged) && store.state.activeFolder
        ? await safeScanActiveFolder(store.state.activeFolder)
        : undefined;
    const payload = await buildChapterPayload(resolved, chapterIndex);
    return appResult(
      {
        ...payload,
        activeFolder: store.state.activeFolder,
        folders: store.state.folders,
        ...(scan !== undefined ? { scan } : {}),
        recentFiles: store.state.recentFiles,
      },
      'ok',
    );
  },
);

server.registerTool(
  'app_get_chapter',
  {
    description: '按章节序号读取当前小说内容',
    inputSchema: z.object({
      filePath: z.string().min(1),
      chapterIndex: z.number().int().min(0),
      preserveProgress: z.boolean().optional(),
    }),
    _meta: APP_ONLY_META,
  },
  async ({ filePath, chapterIndex, preserveProgress }) => {
    const payload = await buildChapterPayload(filePath, chapterIndex);
    if (!preserveProgress) {
      store.saveProgress(payload.file.path, payload.chapterIndex, 0);
    }
    return appResult(payload, 'ok');
  },
);

server.registerTool(
  'app_save_state',
  {
    description: '持久化排版偏好、主题模式、编辑模式、当前阅读进度、标签页、书本标签页与侧栏文件夹折叠状态',
    inputSchema: z.object({
      prefs: z.record(z.any()).optional(),
      progress: z
        .object({
          filePath: z.string(),
          chapterIndex: z.number().int().min(0),
          scrollRatio: z.number().min(0).max(1),
        })
        .optional(),
      tabs: z
        .object({
          openTabs: z
            .array(
              z.object({
                id: z.string(),
                filePath: z.string(),
                fileName: z.string(),
                chapterIndex: z.number().int().min(0),
                chapterTitle: z.string(),
                scrollRatio: z.number().min(0).max(1).optional(),
              }),
            )
            .max(20),
          activeTabId: z.string().nullable(),
        })
        .optional(),
      books: z
        .object({
          openBooks: z
            .array(
              z.object({
                id: z.string(),
                folderPath: z.string(),
                name: z.string(),
                activeFile: z.string().nullable().optional(),
                activeChapterIndex: z.number().int().min(0).optional(),
                openTabs: z
                  .array(
                    z.object({
                      id: z.string(),
                      filePath: z.string(),
                      fileName: z.string(),
                      chapterIndex: z.number().int().min(0),
                      chapterTitle: z.string(),
                      scrollRatio: z.number().min(0).max(1).optional(),
                    }),
                  )
                  .max(20)
                  .optional(),
                activeTabId: z.string().nullable().optional(),
              }),
            )
            .max(15),
          activeBookId: z.string().nullable(),
        })
        .optional(),
      expandedDirs: z
        .object({
          folderPath: z.string(),
          dirs: z.array(z.string()).max(500),
        })
        .optional(),
    }),
    _meta: APP_ONLY_META,
  },
  async (args = {}) => {
    if (args.prefs) {
      store.updatePrefs(args.prefs);
    }
    if (args.progress) {
      store.saveProgress(
        args.progress.filePath,
        args.progress.chapterIndex,
        args.progress.scrollRatio,
      );
    }
    if (args.tabs) {
      store.saveTabs(args.tabs.openTabs, args.tabs.activeTabId);
    }
    if (args.books) {
      store.saveBooks(args.books.openBooks, args.books.activeBookId);
    }
    if (args.expandedDirs) {
      store.saveExpandedDirs(args.expandedDirs.folderPath, args.expandedDirs.dirs);
    }
    return appResult(
      {
        prefs: store.state.prefs,
        stateVersion: store.getStateVersion(),
      },
      'ok',
    );
  },
);

function applySingleEditToText(content, edit) {
  const loc = locatePassage(content, edit.targetText, edit.occurrence || 1);
  if (!loc.found) {
    return { applied: false, content };
  }
  return {
    applied: true,
    content: content.slice(0, loc.start) + edit.replacementText + content.slice(loc.end),
  };
}

server.registerTool(
  'app_resolve_edit',
  {
    description: '处理审阅修改建议、草稿保存/放弃、一键撤销/重做及关闭直写高亮',
    inputSchema: z.object({
      action: z.enum([
        'accept',
        'accept_and_save',
        'reject',
        'accept_all',
        'accept_all_and_save',
        'reject_all',
        'save_draft',
        'discard_draft',
        'undo',
        'redo',
        'dismiss_highlight',
      ]),
      filePath: z.string().min(1),
      editId: z.string().optional(),
      highlightId: z.string().optional(),
      chapterIndex: z.number().int().min(0).optional(),
    }),
    _meta: APP_ONLY_META,
  },
  async ({ action, filePath, editId, highlightId, chapterIndex }) => {
    const resolved = path.resolve(filePath);
    const doc = await getEffectiveDocument(resolved);
    const pendingList = store.getPendingEdits(resolved);

    if (action === 'reject') {
      if (editId) store.removePendingEdit(editId);
    } else if (action === 'reject_all') {
      store.clearPendingEdits(resolved);
    } else if (action === 'accept' || action === 'accept_and_save') {
      const targetEdit = pendingList.find((e) => e.id === editId);
      if (!targetEdit) {
        return { content: [{ type: 'text', text: '该修改建议已处理或不存在。' }], isError: true };
      }
      const res = applySingleEditToText(doc.content, targetEdit);
      if (!res.applied) {
        store.removePendingEdit(targetEdit.id);
        return { content: [{ type: 'text', text: '原文已变化，无法定位该修改建议，已自动移除。' }], isError: true };
      }
      store.removePendingEdit(targetEdit.id);
      if (action === 'accept') {
        store.saveDraft(resolved, {
          content: res.content,
          encoding: doc.encoding,
          eol: doc.eol,
          baseMtimeMs: doc.mtimeMs,
        });
      } else {
        store.pushUndoSnapshot(resolved, {
          content: doc.diskContent,
          encoding: doc.encoding,
          eol: doc.eol,
        });
        await writeNovelFile(resolved, res.content, doc.encoding, doc.eol);
        store.clearDraft(resolved);
      }
    } else if (action === 'accept_all' || action === 'accept_all_and_save') {
      let running = doc.content;
      for (const edit of pendingList) {
        const res = applySingleEditToText(running, edit);
        if (res.applied) {
          running = res.content;
        }
      }
      store.clearPendingEdits(resolved);
      if (action === 'accept_all') {
        store.saveDraft(resolved, {
          content: running,
          encoding: doc.encoding,
          eol: doc.eol,
          baseMtimeMs: doc.mtimeMs,
        });
      } else {
        store.pushUndoSnapshot(resolved, {
          content: doc.diskContent,
          encoding: doc.encoding,
          eol: doc.eol,
        });
        await writeNovelFile(resolved, running, doc.encoding, doc.eol);
        store.clearDraft(resolved);
      }
    } else if (action === 'save_draft') {
      if (doc.hasDraft) {
        store.pushUndoSnapshot(resolved, {
          content: doc.diskContent,
          encoding: doc.encoding,
          eol: doc.eol,
        });
        await writeNovelFile(resolved, doc.content, doc.encoding, doc.eol);
        store.clearDraft(resolved);
      }
    } else if (action === 'discard_draft') {
      store.clearDraft(resolved);
    } else if (action === 'undo') {
      const prev = store.popUndo(resolved, {
        content: doc.diskContent,
        encoding: doc.encoding,
        eol: doc.eol,
      });
      if (!prev) {
        return { content: [{ type: 'text', text: '没有可撤销的历史记录。' }], isError: true };
      }
      await writeNovelFile(resolved, prev.content, prev.encoding || doc.encoding, prev.eol || doc.eol);
      store.clearDraft(resolved);
      store.clearPendingEdits(resolved);
      store.dismissHighlight(resolved);
    } else if (action === 'redo') {
      const next = store.popRedo(resolved, {
        content: doc.diskContent,
        encoding: doc.encoding,
        eol: doc.eol,
      });
      if (!next) {
        return { content: [{ type: 'text', text: '没有可重做的历史记录。' }], isError: true };
      }
      await writeNovelFile(resolved, next.content, next.encoding || doc.encoding, next.eol || doc.eol);
      store.clearDraft(resolved);
      store.clearPendingEdits(resolved);
      store.dismissHighlight(resolved);
    } else if (action === 'dismiss_highlight') {
      store.dismissHighlight(resolved, highlightId);
    }

    const chapterPayload = await buildChapterPayload(resolved, chapterIndex);
    return appResult(chapterPayload, 'ok');
  },
);

server.registerTool(
  'app_poll_state',
  {
    description: '轻量轮询状态版本号与当前文件 mtime，检测 AI 实时修改或外部文件变更',
    inputSchema: z.object({
      knownVersion: z.number().nullish(),
      activeFile: z.string().nullish(),
      knownMtimeMs: z.number().nullish(),
    }),
    _meta: APP_ONLY_META,
  },
  async (args = {}) => {
    const currentVersion = store.getStateVersion();
    const targetFile = store.state.activeFile || args.activeFile || null;
    let fileMtimeMs = null;

    if (targetFile && fs.existsSync(targetFile)) {
      try {
        fileMtimeMs = fs.statSync(targetFile).mtimeMs;
      } catch {
        fileMtimeMs = null;
      }
    }

    const versionChanged = typeof args.knownVersion === 'number' && args.knownVersion !== currentVersion;
    const mtimeChanged =
      typeof args.knownMtimeMs === 'number' &&
      typeof fileMtimeMs === 'number' &&
      Math.abs(fileMtimeMs - args.knownMtimeMs) > 1;

    return appResult(
      {
        stateVersion: currentVersion,
        activeFile: store.state.activeFile,
        activeFileMtimeMs: fileMtimeMs,
        changed: versionChanged || mtimeChanged,
      },
      'ok',
    );
  },
);

async function spliceChapterContent(resolved, chapterIndex, newChapterText) {
  const doc = await getEffectiveDocument(resolved);
  const { chapters } = parseChapters(doc.content, doc.ext);
  if (chapterIndex < 0 || chapterIndex >= chapters.length) {
    throw new Error(`章节索引超出范围：${chapterIndex}`);
  }
  const ch = chapters[chapterIndex];
  let replacement = newChapterText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (chapterIndex < chapters.length - 1 && replacement.length > 0 && !replacement.endsWith('\n')) {
    replacement += '\n';
  }
  const updatedContent =
    doc.content.slice(0, ch.startOffset) + replacement + doc.content.slice(ch.endOffset);
  return { doc, updatedContent };
}

server.registerTool(
  'app_save_chapter_text',
  {
    description: '在内置写作模式下保存当前章节正文到本地文件（自动保留原编码与换行符，并记录撤销快照）',
    inputSchema: z.object({
      filePath: z.string().min(1),
      chapterIndex: z.number().int().min(0),
      newChapterText: z.string(),
    }),
    _meta: APP_ONLY_META,
  },
  async ({ filePath, chapterIndex, newChapterText }) => {
    const resolved = path.resolve(filePath);
    if (!fs.existsSync(resolved)) {
      return { content: [{ type: 'text', text: `文件不存在：${resolved}` }], isError: true };
    }
    const { doc, updatedContent } = await spliceChapterContent(resolved, chapterIndex, newChapterText);

    store.pushUndoSnapshot(resolved, {
      content: doc.diskContent,
      encoding: doc.encoding,
      eol: doc.eol,
    });
    await writeNovelFile(resolved, updatedContent, doc.encoding, doc.eol);
    store.clearDraft(resolved);
    store.clearPendingEdits(resolved);
    store.dismissHighlight(resolved);

    const payload = await buildChapterPayload(resolved, chapterIndex);
    return appResult(
      {
        ...payload,
        recentFiles: store.state.recentFiles,
      },
      'ok',
    );
  },
);

server.registerTool(
  'app_autosave_draft',
  {
    description: '写作防丢自动暂存：将当前章节编辑内容暂存至服务端草稿而不覆写磁盘原文件',
    inputSchema: z.object({
      filePath: z.string().min(1),
      chapterIndex: z.number().int().min(0),
      newChapterText: z.string(),
    }),
    _meta: APP_ONLY_META,
  },
  async ({ filePath, chapterIndex, newChapterText }) => {
    const resolved = path.resolve(filePath);
    if (!fs.existsSync(resolved)) {
      return { content: [{ type: 'text', text: `文件不存在：${resolved}` }], isError: true };
    }
    const { doc, updatedContent } = await spliceChapterContent(resolved, chapterIndex, newChapterText);
    if (updatedContent === doc.diskContent) {
      store.clearDraft(resolved);
      return appResult({ stateVersion: store.getStateVersion(), hasDraft: false }, 'ok');
    }
    store.saveDraft(resolved, {
      content: updatedContent,
      encoding: doc.encoding,
      eol: doc.eol,
      baseMtimeMs: doc.mtimeMs,
    });
    return appResult({ stateVersion: store.getStateVersion(), hasDraft: true }, 'ok');
  },
);

server.registerTool(
  'app_search_folder',
  {
    description: '在当前书架文件夹的所有 .txt/.md 文档中全文搜索关键词并返回章节定位',
    inputSchema: z.object({
      query: z.string().min(1),
      folderPath: z.string().nullish(),
      maxResults: z.number().int().min(1).max(100).nullish(),
    }),
    _meta: APP_ONLY_META,
  },
  async ({ query, folderPath, maxResults }) => {
    const targetFolder = folderPath ? path.resolve(folderPath) : store.state.activeFolder;
    const res = await searchNovelFolder(targetFolder, query, {
      maxResults: maxResults || 60,
      fallbackFile: store.state.activeFile,
    });
    return appResult(res, 'ok');
  },
);

server.registerTool(
  'app_manage_notes',
  {
    description: '添加、删除或清空小说书签与创作批注',
    inputSchema: z.object({
      action: z.enum(['add', 'remove', 'clear']),
      filePath: z.string().min(1),
      chapterIndex: z.number().int().min(0).nullish(),
      chapterTitle: z.string().nullish(),
      quote: z.string().nullish(),
      note: z.string().nullish(),
      noteId: z.string().nullish(),
    }),
    _meta: APP_ONLY_META,
  },
  async ({ action, filePath, chapterIndex, chapterTitle, quote, note, noteId }) => {
    const resolved = path.resolve(filePath);
    if (action === 'add') {
      store.addNote(resolved, {
        chapterIndex: chapterIndex ?? 0,
        chapterTitle: chapterTitle || '',
        quote: quote || '',
        note: note || '',
      });
    } else if (action === 'remove' && noteId) {
      store.removeNote(resolved, noteId);
    } else if (action === 'clear') {
      store.clearNotes(resolved);
    }
    return appResult(
      {
        notes: store.getNotes(resolved),
        stateVersion: store.getStateVersion(),
      },
      'ok',
    );
  },
);

server.registerTool(
  'app_create_file',
  {
    description: '在当前章节所在目录或书架文件夹中新建小说章节文件（.md 或 .txt），并立即打开准备创作',
    inputSchema: z.object({
      folderPath: z.string().nullish(),
      referenceFilePath: z.string().nullish(),
      fileName: z.string().min(1),
      initialContent: z.string().nullish(),
    }),
    _meta: APP_ONLY_META,
  },
  async ({ folderPath, referenceFilePath, fileName, initialContent }) => {
    let createDir = null;
    if (referenceFilePath) {
      const refDir = path.dirname(path.resolve(referenceFilePath));
      if (fs.existsSync(refDir) && fs.statSync(refDir).isDirectory()) {
        createDir = refDir;
      }
    }
    if (!createDir && folderPath) {
      const cand = path.resolve(folderPath);
      if (fs.existsSync(cand) && fs.statSync(cand).isDirectory()) {
        createDir = cand;
      }
    }
    if (!createDir && store.state.activeFile) {
      const activeDir = path.dirname(path.resolve(store.state.activeFile));
      if (fs.existsSync(activeDir) && fs.statSync(activeDir).isDirectory()) {
        createDir = activeDir;
      }
    }
    if (!createDir) {
      createDir = store.state.activeFolder ? path.resolve(store.state.activeFolder) : null;
    }
    if (!createDir || !fs.existsSync(createDir) || !fs.statSync(createDir).isDirectory()) {
      return { content: [{ type: 'text', text: '请先选择有效的本地小说文件夹。' }], isError: true };
    }

    const rawName = fileName.trim();
    if (!rawName || /[\\/:*?"<>|]/.test(rawName) || rawName.includes('..')) {
      return { content: [{ type: 'text', text: '文件名包含非法字符，请仅输入章节文件名称。' }], isError: true };
    }

    const extLower = path.extname(rawName).toLowerCase();
    const targetExt = extLower === '.txt' || extLower === '.md' ? extLower : '.md';
    const rawStem = extLower === '.txt' || extLower === '.md' ? rawName.slice(0, -extLower.length) : rawName;
    const cleanStem = rawStem.replace(/[\s\-_·]+$/, '').trim();
    if (!cleanStem) {
      return { content: [{ type: 'text', text: '请输入有效的章节名称。' }], isError: true };
    }
    const safeName = `${cleanStem}${targetExt}`;
    const newPath = path.join(createDir, safeName);

    if (fs.existsSync(newPath)) {
      return { content: [{ type: 'text', text: `文件已存在：${safeName}` }], isError: true };
    }

    const defaultText = targetExt === '.md' ? `# ${cleanStem}\n\n` : `${cleanStem}\n\n`;
    const contentToWrite =
      typeof initialContent === 'string' && initialContent.length > 0 ? initialContent : defaultText;

    await writeNovelFile(newPath, contentToWrite, 'utf8', '\n');
    const shelfFolder =
      store.state.activeFolder && fs.existsSync(store.state.activeFolder)
        ? store.state.activeFolder
        : createDir;
    store.setActiveFile(newPath, shelfFolder);
    const scan = await scanNovelFolder(shelfFolder);
    const chapter = await buildChapterPayload(newPath, 0);

    return appResult(
      {
        scan,
        chapter,
        recentFiles: store.state.recentFiles,
        stateVersion: store.getStateVersion(),
      },
      `已创建并打开 ${safeName}`,
    );
  },
);

const transport = new StdioServerTransport();
await server.connect(transport);
