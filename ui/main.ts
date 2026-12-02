import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';
import { marked } from 'marked';

marked.setOptions({ gfm: true, breaks: true });

interface Prefs {
  themeMode: 'auto' | 'light' | 'dark';
  visualStyle: 'paper' | 'sage' | 'oled' | 'native';
  edgeArt: boolean;
  fontFamily: 'serif' | 'sans';
  fontSize: number;
  lineHeight: number;
  paragraphSpacing: number;
  paragraphIndent: boolean;
  contentWidth: number;
  editMode: 'review' | 'direct';
}

interface FolderItem {
  path: string;
  name: string;
  addedAt: number;
  lastOpenedAt: number;
}

interface TreeNode {
  kind: 'dir' | 'file';
  name: string;
  relativePath: string;
  path: string;
  ext?: string;
  size?: number;
  mtimeMs?: number;
  children?: TreeNode[];
}

interface DiffSegment {
  type: 'equal' | 'del' | 'add';
  value: string;
}

interface PendingHunk {
  id: string;
  start: number;
  end: number;
  targetText: string;
  replacementText: string;
  reason: string;
  diff: DiffSegment[];
}

interface HighlightHunk {
  id: string;
  start: number;
  end: number;
  targetText: string;
  replacementText: string;
  reason: string;
  diff: DiffSegment[];
}

interface NoteItem {
  id: string;
  chapterIndex: number;
  chapterTitle: string;
  quote: string;
  note: string;
  createdAt: number;
}

interface ChapterPayload {
  stateVersion: number;
  file: {
    path: string;
    name: string;
    ext: string;
    encoding: string;
    size: number;
    mtimeMs: number;
    totalChars: number;
    hasDraft: boolean;
  };
  chapters: Array<{ index: number; title: string; charCount: number }>;
  chapterIndex: number;
  chapterTitle: string;
  chapterText: string;
  tocHeadings: Array<{ level: number; title: string; offset: number }>;
  scrollRatio: number;
  pendingHunks: PendingHunk[];
  allPendingCount: number;
  pendingChapters: number[];
  highlightHunks: HighlightHunk[];
  notes: NoteItem[];
  history: { canUndo: boolean; canRedo: boolean };
}

interface RecentFileItem {
  path: string;
  name: string;
  folderPath: string;
  openedAt: number;
}

interface TabItem {
  id: string;
  filePath: string;
  fileName: string;
  chapterIndex: number;
  chapterTitle: string;
  scrollRatio: number;
  writerDirty?: boolean;
  writerDraftText?: string;
}

const DEFAULT_PREFS: Prefs = {
  themeMode: 'auto',
  visualStyle: 'native',
  edgeArt: true,
  fontFamily: 'serif',
  fontSize: 17,
  lineHeight: 1.85,
  paragraphSpacing: 0.85,
  paragraphIndent: true,
  contentWidth: 740,
  editMode: 'review',
};

const state = {
  hostTheme: 'light' as 'light' | 'dark',
  canMessage: false,
  canUpdateContext: false,
  stateVersion: 0,
  folders: [] as FolderItem[],
  recentFiles: [] as RecentFileItem[],
  activeFolder: null as string | null,
  scan: null as { root: TreeNode; flatFiles: TreeNode[]; truncated: boolean } | null,
  activeFile: null as string | null,
  chapter: null as ChapterPayload | null,
  prefs: { ...DEFAULT_PREFS },
  drawerTab: 'bookshelf' as 'bookshelf' | 'files' | 'toc' | 'notes',
  drawerOpenMobile: false,
  drawerCollapsedDesktop: false,
  hunkViewMode: {} as Record<string, 'diff' | 'clean'>,
  highlightDiffVisible: {} as Record<string, boolean>,
  selectedText: '',
  isPolling: false,
  isBusy: false,
  attachedQuote: '',
  isWriting: false,
  writerDirty: false,
  writerAutoSaved: false,
  writerSplit: false,
  openTabs: [] as TabItem[],
  activeTabId: null as string | null,
};

const app = new App({ name: '失重灵感', version: '1.0.0' }, {});

function $(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing element #${id}`);
  return el;
}

let toastTimer: number | null = null;
function showToast(msg: string) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  if (toastTimer !== null) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el.classList.add('hidden'), 2600);
}

function sanitizeHtml(rawHtml: string): string {
  const parser = new DOMParser();
  const doc = parser.parseFromString(rawHtml, 'text/html');
  const forbidden = doc.querySelectorAll('script, iframe, object, embed, link[rel="import"], style');
  forbidden.forEach((n) => n.remove());
  doc.querySelectorAll('*').forEach((el) => {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      const val = attr.value.trim().toLowerCase();
      if (name.startsWith('on') || ((name === 'href' || name === 'src') && val.startsWith('javascript:'))) {
        el.removeAttribute(attr.name);
      }
    }
  });
  return doc.body.innerHTML;
}

function applyThemeAndTypography() {
  const effectiveTheme =
    state.prefs.themeMode === 'auto' ? state.hostTheme : state.prefs.themeMode;
  document.documentElement.setAttribute('data-theme', effectiveTheme);
  document.documentElement.setAttribute('data-style', state.prefs.visualStyle);
  document.documentElement.setAttribute(
    'data-theme-matches-host',
    effectiveTheme === state.hostTheme ? 'true' : 'false',
  );
  document.documentElement.setAttribute(
    'data-edge-art',
    state.prefs.edgeArt !== false ? 'on' : 'off',
  );
  document.documentElement.style.colorScheme = effectiveTheme;

  const rootStyle = document.documentElement.style;
  rootStyle.setProperty(
    '--nr-font-family',
    state.prefs.fontFamily === 'sans' ? 'var(--nr-font-sans)' : 'var(--nr-font-serif)',
  );
  rootStyle.setProperty('--nr-font-size', `${state.prefs.fontSize}px`);
  rootStyle.setProperty('--nr-line-height', String(state.prefs.lineHeight));
  rootStyle.setProperty('--nr-para-gap', `${state.prefs.paragraphSpacing}em`);
  rootStyle.setProperty('--nr-para-indent', state.prefs.paragraphIndent ? '2em' : '0em');
  rootStyle.setProperty('--nr-content-width', `${state.prefs.contentWidth}px`);

  // Sync control UI
  document.querySelectorAll<HTMLButtonElement>('[data-font]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.font === state.prefs.fontFamily);
  });
  document.querySelectorAll<HTMLButtonElement>('[data-theme-mode]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.themeMode === state.prefs.themeMode);
  });
  document.querySelectorAll<HTMLButtonElement>('[data-visual-style]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.visualStyle === state.prefs.visualStyle);
  });
  document.querySelectorAll<HTMLButtonElement>('[data-edit-mode]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.editMode === state.prefs.editMode);
  });

  const isAutoTheme = state.prefs.themeMode === 'auto';
  ($('toggle-theme-auto') as HTMLInputElement).checked = isAutoTheme;
  $('manual-theme-row').classList.toggle('hidden', isAutoTheme);

  const styleLabels: Record<Prefs['visualStyle'], string> = {
    native: '失重',
    paper: '纸墨',
    sage: '竹韵',
    oled: '素墨',
  };
  const modeLabel = isAutoTheme ? '跟随' : state.prefs.themeMode === 'dark' ? '深色' : '浅色';
  $('theme-drawer-dot').className = `swatch-dot sw-${state.prefs.visualStyle}`;
  $('theme-drawer-summary').textContent = `${styleLabels[state.prefs.visualStyle]} · ${modeLabel}`;

  ($('range-font-size') as HTMLInputElement).value = String(state.prefs.fontSize);
  $('val-font-size').textContent = `${state.prefs.fontSize}px`;
  ($('range-line-height') as HTMLInputElement).value = String(state.prefs.lineHeight);
  $('val-line-height').textContent = state.prefs.lineHeight.toFixed(2);
  ($('range-para-spacing') as HTMLInputElement).value = String(state.prefs.paragraphSpacing);
  $('val-para-spacing').textContent = `${state.prefs.paragraphSpacing.toFixed(2)}em`;
  ($('range-content-width') as HTMLInputElement).value = String(state.prefs.contentWidth);
  $('val-content-width').textContent = `${state.prefs.contentWidth}px`;
  ($('toggle-indent') as HTMLInputElement).checked = state.prefs.paragraphIndent;
  ($('toggle-edge-art') as HTMLInputElement).checked = state.prefs.edgeArt !== false;
}

async function callServer<T = any>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const res = await app.callServerTool({ name, arguments: args });
  if (res.isError) {
    const msg = res.content?.find((c: any) => c.type === 'text')?.text || '操作失败';
    throw new Error(msg);
  }
  return (res.structuredContent ?? {}) as T;
}

let prefsSaveTimer: number | null = null;
let pendingPrefsPatch: Partial<Prefs> = {};
let prefsSaving = false;
let prefsFlushWaiters: Array<{ resolve: () => void; reject: (err: unknown) => void }> = [];

async function flushPendingPrefs(): Promise<void> {
  if (prefsSaving) {
    return new Promise<void>((resolve, reject) => {
      prefsFlushWaiters.push({ resolve, reject });
    });
  }
  prefsSaving = true;
  let lastErr: unknown = null;
  try {
    while (Object.keys(pendingPrefsPatch).length > 0) {
      const batch = pendingPrefsPatch;
      pendingPrefsPatch = {};
      try {
        const res = await callServer<{ stateVersion?: number }>('app_save_state', { prefs: batch });
        if (res.stateVersion) {
          state.stateVersion = Math.max(state.stateVersion, res.stateVersion);
        }
      } catch (err: any) {
        lastErr = err;
        showToast(err.message);
        break;
      }
    }
  } finally {
    prefsSaving = false;
    const waiters = prefsFlushWaiters;
    prefsFlushWaiters = [];
    for (const w of waiters) {
      if (lastErr) w.reject(lastErr);
      else w.resolve();
    }
  }
  if (lastErr) throw lastErr;
}

function persistPrefs(partial: Partial<Prefs>, immediate = false): Promise<void> {
  state.prefs = { ...state.prefs, ...partial };
  applyThemeAndTypography();
  pendingPrefsPatch = { ...pendingPrefsPatch, ...partial };

  if (immediate) {
    if (prefsSaveTimer !== null) {
      window.clearTimeout(prefsSaveTimer);
      prefsSaveTimer = null;
    }
    return flushPendingPrefs();
  }

  if (prefsSaveTimer !== null) {
    window.clearTimeout(prefsSaveTimer);
  }
  prefsSaveTimer = window.setTimeout(() => {
    prefsSaveTimer = null;
    flushPendingPrefs().catch(() => {});
  }, 250);
  return Promise.resolve();
}

function updateDrawerLayout() {
  const isWide = window.innerWidth >= 820;
  const drawer = $('drawer');
  const backdrop = $('drawer-backdrop');
  if (isWide) {
    drawer.classList.remove('open');
    drawer.classList.toggle('collapsed', state.drawerCollapsedDesktop);
    backdrop.classList.add('hidden');
  } else {
    drawer.classList.remove('collapsed');
    drawer.classList.toggle('open', state.drawerOpenMobile);
    backdrop.classList.toggle('hidden', !state.drawerOpenMobile);
  }
}

function switchDrawerTab(tab: 'bookshelf' | 'files' | 'toc' | 'notes') {
  state.drawerTab = tab;
  document.querySelectorAll<HTMLButtonElement>('.drawer-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tab);
  });
  $('tab-bookshelf').classList.toggle('hidden', tab !== 'bookshelf');
  $('tab-files').classList.toggle('hidden', tab !== 'files');
  $('tab-toc').classList.toggle('hidden', tab !== 'toc');
  $('tab-notes').classList.toggle('hidden', tab !== 'notes');
}

function renderFolders() {
  const list = $('folder-list');
  list.innerHTML = '';
  if (!state.folders.length) {
    list.innerHTML = '<div class="list-empty">尚未添加本地文件夹<br/>点击上方按钮选择一个小说目录</div>';
  } else {
    for (const f of state.folders) {
      const item = document.createElement('div');
      item.className = `folder-item${state.activeFolder && f.path.toLowerCase() === state.activeFolder.toLowerCase() ? ' active' : ''}`;
      item.innerHTML = `
        <div class="folder-info">
          <div class="folder-name"></div>
          <div class="folder-path"></div>
        </div>
        <button class="remove-btn" title="从书架移除">×</button>
      `;
      item.querySelector('.folder-name')!.textContent = f.name;
      item.querySelector('.folder-path')!.textContent = f.path;
      item.querySelector('.folder-info')!.addEventListener('click', () => activateFolder(f.path));
      item.querySelector('.remove-btn')!.addEventListener('click', (e) => {
        e.stopPropagation();
        removeFolder(f.path);
      });
      list.appendChild(item);
    }
  }

  // Welcome recent files & folders
  const welcomeRecent = $('welcome-recent');
  if (state.recentFiles.length || state.folders.length) {
    welcomeRecent.classList.remove('hidden');
    welcomeRecent.innerHTML = '';

    if (state.recentFiles.length) {
      const fTitle = document.createElement('div');
      fTitle.className = 'welcome-recent-head';
      fTitle.innerHTML = '<span class="welcome-recent-star">✦</span>最近阅读';
      welcomeRecent.appendChild(fTitle);

      const grid = document.createElement('div');
      grid.className = 'welcome-recent-grid';
      state.recentFiles.slice(0, 4).forEach((rf) => {
        const btn = document.createElement('button');
        btn.className = 'recent-chip';
        btn.title = rf.path;
        const dot = document.createElement('span');
        dot.className = 'recent-chip-dot';
        const nameSpan = document.createElement('span');
        nameSpan.className = 'recent-chip-name';
        nameSpan.textContent = rf.name;
        btn.appendChild(dot);
        btn.appendChild(nameSpan);
        btn.addEventListener('click', () => openNovelFile(rf.path));
        grid.appendChild(btn);
      });
      welcomeRecent.appendChild(grid);
    }

    if (state.folders.length) {
      const dTitle = document.createElement('div');
      dTitle.className = 'welcome-recent-head';
      dTitle.innerHTML = '<span class="welcome-recent-star">✦</span>最近书架';
      welcomeRecent.appendChild(dTitle);

      const foldersWrap = document.createElement('div');
      foldersWrap.className = 'welcome-recent-folders';
      state.folders.slice(0, 3).forEach((f) => {
        const btn = document.createElement('button');
        btn.className = 'recent-folder-chip';
        btn.title = f.path;
        btn.innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg><span class="recent-chip-name"></span>`;
        btn.querySelector('.recent-chip-name')!.textContent = f.name;
        btn.addEventListener('click', () => {
          activateFolder(f.path);
          if (window.innerWidth < 820) {
            state.drawerOpenMobile = true;
            updateDrawerLayout();
          }
        });
        foldersWrap.appendChild(btn);
      });
      welcomeRecent.appendChild(foldersWrap);
    }
  } else {
    welcomeRecent.classList.add('hidden');
  }
}

function renderFileTree() {
  const container = $('file-tree');
  container.innerHTML = '';
  const query = ($('input-file-search') as HTMLInputElement).value.trim().toLowerCase();

  if (!state.scan || !state.scan.flatFiles.length) {
    container.innerHTML = state.activeFolder
      ? '<div class="list-empty">当前文件夹中没有识别到 .txt 或 .md 文档</div>'
      : '<div class="list-empty">请先在「书架」选择一个本地文件夹</div>';
    return;
  }

  if (query) {
    const matched = state.scan.flatFiles.filter(
      (f) => f.name.toLowerCase().includes(query) || f.relativePath.toLowerCase().includes(query),
    );
    if (!matched.length) {
      container.innerHTML = '<div class="list-empty">没有匹配的小说文件</div>';
      return;
    }
    matched.forEach((f) => container.appendChild(createFileNodeEl(f)));
    return;
  }

  function renderNode(node: TreeNode): HTMLElement {
    if (node.kind === 'file') return createFileNodeEl(node);
    const wrap = document.createElement('div');
    wrap.className = 'tree-dir';
    const label = document.createElement('div');
    label.className = 'tree-dir-label';
    label.textContent = `▾ ${node.name}`;
    const childrenWrap = document.createElement('div');
    childrenWrap.className = 'tree-children';
    label.addEventListener('click', () => {
      const hidden = childrenWrap.classList.toggle('hidden');
      label.textContent = `${hidden ? '▸' : '▾'} ${node.name}`;
    });
    (node.children || []).forEach((c) => childrenWrap.appendChild(renderNode(c)));
    wrap.appendChild(label);
    wrap.appendChild(childrenWrap);
    return wrap;
  }

  (state.scan.root.children || []).forEach((child) => container.appendChild(renderNode(child)));
}

function createFileNodeEl(file: TreeNode): HTMLElement {
  const el = document.createElement('div');
  const isActive =
    state.activeFile && file.path.toLowerCase() === state.activeFile.toLowerCase();
  el.className = `tree-file${isActive ? ' active' : ''}`;
  const nameSpan = document.createElement('span');
  nameSpan.className = 'tree-file-name';
  nameSpan.textContent = file.name;
  nameSpan.title = file.relativePath;

  const extBadge = document.createElement('span');
  extBadge.className = 'badge';
  extBadge.textContent = (file.ext || '').replace('.', '').toUpperCase();

  el.appendChild(nameSpan);
  el.appendChild(extBadge);
  el.addEventListener('click', (e) =>
    openNovelFile(file.path, undefined, e.ctrlKey || e.metaKey ? { forceNewTab: true } : undefined),
  );
  el.addEventListener('auxclick', (e) => {
    if (e.button === 1) {
      e.preventDefault();
      openNovelFile(file.path, undefined, { forceNewTab: true });
    }
  });
  return el;
}

function renderToc() {
  const container = $('toc-list');
  container.innerHTML = '';
  const ch = state.chapter;
  if (!ch) {
    container.innerHTML = '<div class="list-empty">打开小说文件后，将自动生成章节目录</div>';
    return;
  }
  const query = ($('input-toc-search') as HTMLInputElement).value.trim().toLowerCase();

  if (ch.chapters.length > 1 || !ch.tocHeadings.length) {
    const filtered = ch.chapters.filter((c) => !query || c.title.toLowerCase().includes(query));
    if (!filtered.length) {
      container.innerHTML = '<div class="list-empty">没有匹配的章节</div>';
      return;
    }
    filtered.forEach((c) => {
      const el = document.createElement('div');
      el.className = `toc-item${c.index === ch.chapterIndex ? ' active' : ''}`;
      const title = document.createElement('span');
      title.className = 'toc-title';
      title.textContent = c.title;
      el.appendChild(title);
      if (ch.pendingChapters.includes(c.index)) {
        const b = document.createElement('span');
        b.className = 'badge pending';
        b.textContent = '待审';
        el.appendChild(b);
      }
      const newTabBtn = document.createElement('button');
      newTabBtn.className = 'toc-newtab-btn';
      newTabBtn.type = 'button';
      newTabBtn.textContent = '+';
      newTabBtn.title = '在新标签页中打开此章';
      newTabBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        openNovelFile(ch.file.path, c.index, { forceNewTab: true });
      });
      el.appendChild(newTabBtn);
      el.addEventListener('click', (e) => {
        if (e.ctrlKey || e.metaKey) {
          openNovelFile(ch.file.path, c.index, { forceNewTab: true });
        } else {
          loadChapter(c.index);
        }
      });
      container.appendChild(el);
    });
    return;
  }

  // Single-chapter MD headings TOC
  const filtered = ch.tocHeadings.filter((h) => !query || h.title.toLowerCase().includes(query));
  filtered.forEach((h) => {
    const el = document.createElement('div');
    el.className = 'toc-item';
    el.style.paddingLeft = `${8 + (h.level - 1) * 12}px`;
    const title = document.createElement('span');
    title.className = 'toc-title';
    title.textContent = h.title;
    el.appendChild(title);
    el.addEventListener('click', () => {
      const headings = $('reader-body').querySelectorAll('h1, h2, h3');
      for (const node of headings) {
        if (node.textContent?.trim() === h.title) {
          node.scrollIntoView({ behavior: 'smooth', block: 'start' });
          break;
        }
      }
      if (window.innerWidth < 820) {
        state.drawerOpenMobile = false;
        updateDrawerLayout();
      }
    });
    container.appendChild(el);
  });
}

function renderPlainFragment(text: string, isMd: boolean): HTMLElement {
  if (isMd) {
    const div = document.createElement('div');
    div.className = 'md-fragment';
    div.innerHTML = sanitizeHtml(marked.parse(text) as string);
    return div;
  }
  const frag = document.createElement('div');
  const lines = text.split('\n');
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const p = document.createElement('p');
    p.className = 'novel-p';
    p.textContent = trimmed;
    frag.appendChild(p);
  }
  return frag;
}

function renderPendingHunkElement(hunk: PendingHunk, filePath: string, chapterIndex: number): HTMLElement {
  const box = document.createElement('div');
  box.className = 'nr-hunk-box review';
  const viewMode = state.hunkViewMode[hunk.id] || 'diff';

  const contentDiv = document.createElement('div');
  contentDiv.className = 'nr-diff-content';

  if (viewMode === 'clean') {
    contentDiv.textContent = hunk.replacementText;
  } else {
    hunk.diff.forEach((seg) => {
      if (seg.type === 'equal') {
        contentDiv.appendChild(document.createTextNode(seg.value));
      } else if (seg.type === 'del') {
        const span = document.createElement('span');
        span.className = 'diff-del';
        span.textContent = seg.value;
        contentDiv.appendChild(span);
      } else {
        const span = document.createElement('span');
        span.className = 'diff-add';
        span.textContent = seg.value;
        contentDiv.appendChild(span);
      }
    });
  }

  const bar = document.createElement('div');
  bar.className = 'nr-hunk-bar';
  const reason = document.createElement('span');
  reason.className = 'nr-hunk-reason';
  reason.textContent = hunk.reason ? `AI 修改建议：${hunk.reason}` : 'AI 修改建议';

  const btns = document.createElement('div');
  btns.className = 'nr-hunk-btns';

  const toggleBtn = document.createElement('button');
  toggleBtn.className = 'mini-pill-btn';
  toggleBtn.textContent = viewMode === 'diff' ? '纯新稿' : '对比视图';
  toggleBtn.addEventListener('click', () => {
    state.hunkViewMode[hunk.id] = viewMode === 'diff' ? 'clean' : 'diff';
    renderReader();
  });

  const acceptSaveBtn = document.createElement('button');
  acceptSaveBtn.className = 'mini-pill-btn primary';
  acceptSaveBtn.textContent = '接受并保存';
  acceptSaveBtn.addEventListener('click', () =>
    resolveEdit('accept_and_save', filePath, chapterIndex, hunk.id),
  );

  const stageBtn = document.createElement('button');
  stageBtn.className = 'mini-pill-btn';
  stageBtn.textContent = '暂存';
  stageBtn.addEventListener('click', () =>
    resolveEdit('accept', filePath, chapterIndex, hunk.id),
  );

  const rejectBtn = document.createElement('button');
  rejectBtn.className = 'mini-pill-btn danger';
  rejectBtn.textContent = '拒绝';
  rejectBtn.addEventListener('click', () =>
    resolveEdit('reject', filePath, chapterIndex, hunk.id),
  );

  btns.append(toggleBtn, acceptSaveBtn, stageBtn, rejectBtn);
  bar.append(reason, btns);
  box.append(contentDiv, bar);
  return box;
}

function renderHighlightHunkElement(hunk: HighlightHunk, filePath: string, chapterIndex: number): HTMLElement {
  const box = document.createElement('div');
  box.className = 'nr-hunk-box highlight';
  const showDiff = !!state.highlightDiffVisible[hunk.id];

  const contentDiv = document.createElement('div');
  contentDiv.className = 'nr-diff-content';
  if (showDiff) {
    hunk.diff.forEach((seg) => {
      if (seg.type === 'equal') {
        contentDiv.appendChild(document.createTextNode(seg.value));
      } else if (seg.type === 'del') {
        const span = document.createElement('span');
        span.className = 'diff-del';
        span.textContent = seg.value;
        contentDiv.appendChild(span);
      } else {
        const span = document.createElement('span');
        span.className = 'diff-add';
        span.textContent = seg.value;
        contentDiv.appendChild(span);
      }
    });
  } else {
    contentDiv.textContent = hunk.replacementText;
  }

  const bar = document.createElement('div');
  bar.className = 'nr-hunk-bar';
  const reason = document.createElement('span');
  reason.className = 'nr-hunk-reason';
  reason.textContent = hunk.reason ? `已直写落盘：${hunk.reason}` : 'AI 已直写修改';

  const btns = document.createElement('div');
  btns.className = 'nr-hunk-btns';

  const diffBtn = document.createElement('button');
  diffBtn.className = 'mini-pill-btn';
  diffBtn.textContent = showDiff ? '隐藏对比' : '对比原文';
  diffBtn.addEventListener('click', () => {
    state.highlightDiffVisible[hunk.id] = !showDiff;
    renderReader();
  });

  const undoBtn = document.createElement('button');
  undoBtn.className = 'mini-pill-btn danger';
  undoBtn.textContent = '一键撤销';
  undoBtn.addEventListener('click', () => resolveEdit('undo', filePath, chapterIndex));

  const okBtn = document.createElement('button');
  okBtn.className = 'mini-pill-btn primary';
  okBtn.textContent = '知道了';
  okBtn.addEventListener('click', () =>
    resolveEdit('dismiss_highlight', filePath, chapterIndex, undefined, hunk.id),
  );

  btns.append(diffBtn, undoBtn, okBtn);
  bar.append(reason, btns);
  box.append(contentDiv, bar);
  return box;
}

function renderBanner() {
  const banner = $('review-banner');
  const ch = state.chapter;
  if (!ch || (!ch.allPendingCount && !ch.file.hasDraft)) {
    banner.classList.add('hidden');
    banner.innerHTML = '';
    return;
  }

  banner.classList.remove('hidden');
  banner.innerHTML = '';

  const text = document.createElement('span');
  const parts: string[] = [];
  if (ch.allPendingCount > 0) {
    parts.push(`有 ${ch.allPendingCount} 处待审阅修改`);
  }
  if (ch.file.hasDraft) {
    parts.push('包含未保存草稿');
  }
  text.textContent = parts.join(' · ');

  const actions = document.createElement('div');
  actions.className = 'review-banner-actions';

  if (ch.allPendingCount > 0 && ch.pendingHunks.length === 0 && ch.pendingChapters.length > 0) {
    const jumpBtn = document.createElement('button');
    jumpBtn.className = 'mini-pill-btn';
    jumpBtn.textContent = `跳至第 ${ch.pendingChapters[0] + 1} 章审阅`;
    jumpBtn.addEventListener('click', () => loadChapter(ch.pendingChapters[0]));
    actions.appendChild(jumpBtn);
  }

  if (ch.allPendingCount > 0) {
    const acceptAllSave = document.createElement('button');
    acceptAllSave.className = 'mini-pill-btn primary';
    acceptAllSave.textContent = '全部接受并保存';
    acceptAllSave.addEventListener('click', () =>
      resolveEdit('accept_all_and_save', ch.file.path, ch.chapterIndex),
    );

    const rejectAll = document.createElement('button');
    rejectAll.className = 'mini-pill-btn danger';
    rejectAll.textContent = '全部拒绝';
    rejectAll.addEventListener('click', () =>
      resolveEdit('reject_all', ch.file.path, ch.chapterIndex),
    );

    actions.append(acceptAllSave, rejectAll);
  }

  if (ch.file.hasDraft) {
    const saveDraft = document.createElement('button');
    saveDraft.className = 'mini-pill-btn primary';
    saveDraft.textContent = '保存草稿到文件';
    saveDraft.addEventListener('click', () =>
      resolveEdit('save_draft', ch.file.path, ch.chapterIndex),
    );

    const discardDraft = document.createElement('button');
    discardDraft.className = 'mini-pill-btn danger';
    discardDraft.textContent = '放弃草稿';
    discardDraft.addEventListener('click', () =>
      resolveEdit('discard_draft', ch.file.path, ch.chapterIndex),
    );

    actions.append(saveDraft, discardDraft);
  }

  banner.append(text, actions);
}

type NavTarget =
  | { kind: 'chapter'; label: string; chapterIndex: number }
  | { kind: 'file'; label: string; filePath: string; chapterIndex?: number };

function getAdjacentNav(): { prev: NavTarget | null; next: NavTarget | null } {
  const ch = state.chapter;
  if (!ch) return { prev: null, next: null };

  const flat = state.scan?.flatFiles || [];
  const curFileIdx = flat.findIndex(
    (f) => f.path.toLowerCase() === ch.file.path.toLowerCase(),
  );

  let prev: NavTarget | null = null;
  if (ch.chapterIndex > 0) {
    prev = {
      kind: 'chapter',
      label: `← ${ch.chapters[ch.chapterIndex - 1]?.title || '上一章'}`,
      chapterIndex: ch.chapterIndex - 1,
    };
  } else if (curFileIdx > 0) {
    const prevFile = flat[curFileIdx - 1];
    prev = {
      kind: 'file',
      label: `← ${prevFile.name.replace(/\.(txt|md)$/i, '')}`,
      filePath: prevFile.path,
      chapterIndex: 0,
    };
  }

  let next: NavTarget | null = null;
  if (ch.chapterIndex < ch.chapters.length - 1) {
    next = {
      kind: 'chapter',
      label: `${ch.chapters[ch.chapterIndex + 1]?.title || '下一章'} →`,
      chapterIndex: ch.chapterIndex + 1,
    };
  } else if (curFileIdx !== -1 && curFileIdx < flat.length - 1) {
    const nextFile = flat[curFileIdx + 1];
    next = {
      kind: 'file',
      label: `${nextFile.name.replace(/\.(txt|md)$/i, '')} →`,
      filePath: nextFile.path,
      chapterIndex: 0,
    };
  }

  return { prev, next };
}

function updateReadingProgressBar(ratio: number) {
  const clamped = Math.min(1, Math.max(0, ratio));
  $('reading-progress-bar').style.width = `${Math.round(clamped * 100)}%`;
}

function renderNotes() {
  const listEl = $('notes-list');
  const sendAllBtn = $('btn-send-all-notes');
  listEl.innerHTML = '';

  const ch = state.chapter;
  const notes = ch?.notes || [];
  const curChNotes = ch ? notes.filter((n) => n.chapterIndex === ch.chapterIndex) : [];

  sendAllBtn.classList.toggle('hidden', !state.canMessage || curChNotes.length === 0);
  sendAllBtn.textContent = `将本章 ${curChNotes.length} 条批注发给 AI 批量修改`;

  if (!ch) {
    listEl.innerHTML = '<div class="list-empty">打开小说后，划词即可添加书签或创作批注</div>';
    return;
  }
  if (!notes.length) {
    listEl.innerHTML = '<div class="list-empty">本书暂无批注<br/>划词点击「记批注」可随时标记灵感或待改段落</div>';
    return;
  }

  for (const n of notes) {
    const card = document.createElement('div');
    card.className = 'note-card';
    card.innerHTML = `
      <div class="note-card-head">
        <span class="note-chapter-tag"></span>
        <button class="remove-btn" title="删除批注">×</button>
      </div>
      <div class="note-quote"></div>
      <div class="note-body"></div>
    `;
    card.querySelector('.note-chapter-tag')!.textContent =
      n.chapterTitle || `第 ${n.chapterIndex + 1} 章`;
    card.querySelector('.note-quote')!.textContent = n.quote;
    const bodyEl = card.querySelector('.note-body') as HTMLElement;
    bodyEl.textContent = n.note || '（书签标记）';
    if (!n.note) bodyEl.style.color = 'var(--nr-ink-muted)';

    card.addEventListener('click', async () => {
      if (!state.chapter) return;
      if (state.chapter.chapterIndex !== n.chapterIndex) {
        await loadChapter(n.chapterIndex);
      }
      requestAnimationFrame(() => scrollToAndFlashText(n.quote));
      if (window.innerWidth < 820) {
        state.drawerOpenMobile = false;
        updateDrawerLayout();
      }
    });

    card.querySelector('.remove-btn')!.addEventListener('click', async (e) => {
      e.stopPropagation();
      if (!state.chapter) return;
      try {
        const res = await callServer<{ notes: NoteItem[]; stateVersion: number }>(
          'app_manage_notes',
          { action: 'remove', filePath: state.chapter.file.path, noteId: n.id },
        );
        state.stateVersion = res.stateVersion;
        if (state.chapter) state.chapter.notes = res.notes;
        renderNotes();
      } catch (err: any) {
        showToast(err.message);
      }
    });

    listEl.appendChild(card);
  }
}

function renderReader() {
  const ch = state.chapter;
  const welcome = $('welcome-view');
  const article = $('reader-article');

  if (!ch) {
    state.isWriting = false;
    state.writerDirty = false;
    document.documentElement.setAttribute('data-writing', 'false');
    welcome.classList.remove('hidden');
    article.classList.add('hidden');
    $('view-mode-switch').classList.add('hidden');
    $('writer-bar').classList.add('hidden');
    $('writer-container').classList.add('hidden');
    $('progress-track').classList.add('hidden');
    $('topbar-book-title').textContent = '失重灵感';
    $('topbar-chapter-title').textContent = state.activeFolder
      ? `书架：${state.activeFolder}`
      : '请选择本地小说文件夹';
    $('btn-undo').classList.add('hidden');
    $('btn-redo').classList.add('hidden');
    ($('btn-top-prev') as HTMLButtonElement).disabled = true;
    ($('btn-top-next') as HTMLButtonElement).disabled = true;
    updateReadingProgressBar(0);
    renderBanner();
    renderNotes();
    return;
  }

  welcome.classList.add('hidden');
  article.classList.remove('hidden');
  document.documentElement.setAttribute('data-writing', state.isWriting ? 'true' : 'false');

  const viewSwitch = $('view-mode-switch');
  viewSwitch.classList.remove('hidden');
  viewSwitch.querySelectorAll<HTMLButtonElement>('[data-view-mode]').forEach((btn) => {
    btn.classList.toggle('active', (btn.dataset.viewMode === 'write') === state.isWriting);
  });

  $('writer-bar').classList.toggle('hidden', !state.isWriting);
  $('writer-container').classList.toggle('hidden', !state.isWriting);
  $('progress-track').classList.toggle('hidden', state.isWriting);
  $('reader-body').classList.toggle('hidden', state.isWriting);
  $('chapter-footer').classList.toggle('hidden', state.isWriting);
  $('btn-writer-quote').classList.toggle('hidden', !state.canUpdateContext);
  $('btn-writer-split').classList.toggle('hidden', window.innerWidth < 960);
  $('btn-writer-split').classList.toggle('active', state.writerSplit);
  $('writer-workspace').classList.toggle('split-active', state.writerSplit && window.innerWidth >= 960);
  $('writer-preview').classList.toggle('hidden', !state.writerSplit || window.innerWidth < 960);

  if (state.isWriting) {
    const ta = $('writer-textarea') as HTMLTextAreaElement;
    if (!state.writerDirty) {
      ta.value = ch.chapterText;
    }
    updateWriterStats();
    autoResizeTextarea();
    if (state.writerSplit && window.innerWidth >= 960) {
      renderWriterPreview();
    }
  }

  $('topbar-book-title').textContent = ch.file.name + (ch.file.hasDraft ? ' · 未保存' : '');
  $('topbar-chapter-title').textContent = `${ch.chapterTitle} (${ch.chapterIndex + 1}/${ch.chapters.length})`;

  $('btn-undo').classList.toggle('hidden', !ch.history.canUndo);
  $('btn-redo').classList.toggle('hidden', !ch.history.canRedo);

  const estMinutes = Math.max(1, Math.round(ch.chapterText.replace(/\s+/g, '').length / 450));
  $('chapter-heading').textContent = ch.chapterTitle;
  $('chapter-meta').textContent = `${ch.file.name} · 本章 ${ch.chapterText.length} 字 · 约 ${estMinutes} 分钟 · ${ch.file.encoding.toUpperCase()}`;

  const body = $('reader-body');
  body.innerHTML = '';

  const isMd = ch.file.ext === '.md';
  type RenderHunk =
    | { kind: 'pending'; start: number; end: number; data: PendingHunk }
    | { kind: 'highlight'; start: number; end: number; data: HighlightHunk };

  const combined: RenderHunk[] = [
    ...ch.pendingHunks.map((p) => ({ kind: 'pending' as const, start: p.start, end: p.end, data: p })),
    ...ch.highlightHunks.map((h) => ({ kind: 'highlight' as const, start: h.start, end: h.end, data: h })),
  ].sort((a, b) => a.start - b.start);

  let cursor = 0;
  for (const item of combined) {
    if (item.start < cursor) continue; // skip overlap safely
    if (item.start > cursor) {
      body.appendChild(renderPlainFragment(ch.chapterText.slice(cursor, item.start), isMd));
    }
    if (item.kind === 'pending') {
      body.appendChild(renderPendingHunkElement(item.data, ch.file.path, ch.chapterIndex));
    } else {
      body.appendChild(renderHighlightHunkElement(item.data, ch.file.path, ch.chapterIndex));
    }
    cursor = item.end;
  }

  if (cursor < ch.chapterText.length) {
    body.appendChild(renderPlainFragment(ch.chapterText.slice(cursor), isMd));
  }

  const { prev, next } = getAdjacentNav();
  const prevBtn = $('btn-prev-chapter') as HTMLButtonElement;
  const nextBtn = $('btn-next-chapter') as HTMLButtonElement;
  const topPrevBtn = $('btn-top-prev') as HTMLButtonElement;
  const topNextBtn = $('btn-top-next') as HTMLButtonElement;
  prevBtn.disabled = !prev;
  prevBtn.textContent = prev ? prev.label : '已是第一章';
  if (!next && (state.chapter || state.activeFolder) && ch.chapters.length === 1) {
    nextBtn.disabled = false;
    nextBtn.textContent = '+ 新建下一章';
    nextBtn.classList.add('create-next');
    nextBtn.dataset.createNext = 'true';
  } else {
    nextBtn.disabled = !next;
    nextBtn.textContent = next ? next.label : '已是最后一章';
    nextBtn.classList.remove('create-next');
    delete nextBtn.dataset.createNext;
  }
  topPrevBtn.disabled = !prev;
  topPrevBtn.title = prev ? `${prev.label} (←)` : '已是第一章';
  topNextBtn.disabled = !next;
  topNextBtn.title = next ? `${next.label} (→)` : '已是最后一章';
  const flatFiles = state.scan?.flatFiles || [];
  const curFileIdx = flatFiles.findIndex(
    (f) => f.path.toLowerCase() === ch.file.path.toLowerCase(),
  );
  if (ch.chapters.length > 1) {
    $('footer-progress').textContent = `第 ${ch.chapterIndex + 1} / ${ch.chapters.length} 章`;
  } else if (flatFiles.length > 1 && curFileIdx !== -1) {
    $('footer-progress').textContent = `第 ${curFileIdx + 1} / ${flatFiles.length} 篇`;
  } else {
    $('footer-progress').textContent = `本章完 · 共 ${ch.chapterText.replace(/\s+/g, '').length} 字`;
  }
  updateReadingProgressBar(ch.scrollRatio || 0);

  renderBanner();
  renderToc();
  renderFileTree();
  renderNotes();
}

function restoreScrollRatio(ratio: number) {
  const scroller = $('reader-scroll');
  requestAnimationFrame(() => {
    const maxScroll = scroller.scrollHeight - scroller.clientHeight;
    scroller.scrollTop = maxScroll > 0 ? Math.round(maxScroll * ratio) : 0;
  });
}

// --- Multi-Tab Management ---

function getActiveTab(): TabItem | null {
  if (!state.activeTabId) return null;
  return state.openTabs.find((t) => t.id === state.activeTabId) || null;
}

function getCurrentScrollRatio(): number {
  const scroller = $('reader-scroll');
  const maxScroll = scroller.scrollHeight - scroller.clientHeight;
  return maxScroll > 0 ? Math.min(1, Math.max(0, scroller.scrollTop / maxScroll)) : 0;
}

function persistTabs() {
  callServer('app_save_state', {
    tabs: {
      openTabs: state.openTabs.map(({ id, filePath, fileName, chapterIndex, chapterTitle, scrollRatio }) => ({
        id,
        filePath,
        fileName,
        chapterIndex,
        chapterTitle,
        scrollRatio: Math.min(1, Math.max(0, scrollRatio || 0)),
      })),
      activeTabId: state.activeTabId,
    },
  }).catch(() => {});
}

async function stashCurrentTabState(): Promise<void> {
  const activeTab = getActiveTab();
  if (!activeTab || !state.chapter) return;

  activeTab.filePath = state.chapter.file.path;
  activeTab.fileName = state.chapter.file.name;
  activeTab.chapterIndex = state.chapter.chapterIndex;
  activeTab.chapterTitle = state.chapter.chapterTitle;
  activeTab.scrollRatio = getCurrentScrollRatio();
  activeTab.writerDirty = state.writerDirty;

  if (state.isWriting && state.writerDirty) {
    const liveText = ($('writer-textarea') as HTMLTextAreaElement).value;
    activeTab.writerDraftText = liveText;
    if (autoSaveTimer !== null) {
      window.clearTimeout(autoSaveTimer);
      autoSaveTimer = null;
    }
    try {
      const res = await callServer<{ stateVersion?: number; hasDraft?: boolean }>(
        'app_autosave_draft',
        {
          filePath: state.chapter.file.path,
          chapterIndex: state.chapter.chapterIndex,
          newChapterText: liveText,
        },
      );
      if (res.stateVersion) {
        state.stateVersion = Math.max(state.stateVersion, res.stateVersion);
      }
      if (typeof res.hasDraft === 'boolean') {
        state.writerAutoSaved = res.hasDraft;
        if (state.chapter) state.chapter.file.hasDraft = res.hasDraft;
      }
    } catch {
      // Non-fatal: tab still keeps writerDraftText in memory
    }
  } else {
    activeTab.writerDraftText = undefined;
  }
}

function syncActiveTabFlags(rerender = true) {
  const activeTab = getActiveTab();
  if (!activeTab) return;
  if (state.chapter) {
    activeTab.chapterIndex = state.chapter.chapterIndex;
    activeTab.chapterTitle = state.chapter.chapterTitle;
  }
  activeTab.writerDirty = state.writerDirty;
  if (!state.writerDirty) {
    activeTab.writerDraftText = undefined;
  }
  if (rerender) renderTabs();
}

function formatTabLabel(tab: TabItem): string {
  const baseName = tab.fileName.replace(/\.(md|txt)$/i, '') || tab.fileName;
  const pathLower = tab.filePath.toLowerCase();
  const hasSameFileSibling = state.openTabs.some(
    (other) => other.id !== tab.id && other.filePath.toLowerCase() === pathLower,
  );
  if (hasSameFileSibling && tab.chapterTitle && tab.chapterTitle !== '全文') {
    return `${baseName} · ${tab.chapterTitle}`;
  }
  return baseName;
}

function upsertAndActivateTabFromPayload(
  payload: ChapterPayload,
  opts?: { replaceActive?: boolean; forceNew?: boolean },
) {
  const pathLower = payload.file.path.toLowerCase();
  if (!opts?.forceNew) {
    const existing = state.openTabs.find(
      (t) => t.filePath.toLowerCase() === pathLower && t.chapterIndex === payload.chapterIndex,
    );
    if (existing) {
      existing.filePath = payload.file.path;
      existing.fileName = payload.file.name;
      existing.chapterTitle = payload.chapterTitle;
      state.activeTabId = existing.id;
      renderTabs();
      persistTabs();
      return;
    }
  }

  const activeTab = getActiveTab();
  if (opts?.replaceActive && activeTab) {
    activeTab.filePath = payload.file.path;
    activeTab.fileName = payload.file.name;
    activeTab.chapterIndex = payload.chapterIndex;
    activeTab.chapterTitle = payload.chapterTitle;
    activeTab.scrollRatio = payload.scrollRatio || 0;
    activeTab.writerDirty = false;
    activeTab.writerDraftText = undefined;
    renderTabs();
    persistTabs();
    return;
  }

  const newTab: TabItem = {
    id: `tab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    filePath: payload.file.path,
    fileName: payload.file.name,
    chapterIndex: payload.chapterIndex,
    chapterTitle: payload.chapterTitle,
    scrollRatio: payload.scrollRatio || 0,
    writerDirty: false,
  };
  if (state.openTabs.length >= 12) {
    const evictIdx = state.openTabs.findIndex(
      (t) => t.id !== state.activeTabId && !t.writerDirty,
    );
    if (evictIdx !== -1) state.openTabs.splice(evictIdx, 1);
    else state.openTabs.shift();
  }
  state.openTabs.push(newTab);
  state.activeTabId = newTab.id;
  renderTabs();
  persistTabs();
}

function renderTabs() {
  const bar = $('tab-bar');
  const strip = $('tab-strip');
  if (!state.openTabs.length) {
    bar.classList.add('hidden');
    strip.innerHTML = '';
    return;
  }
  bar.classList.remove('hidden');
  strip.innerHTML = '';

  let activeEl: HTMLElement | null = null;
  for (const tab of state.openTabs) {
    const isActive = tab.id === state.activeTabId;
    const btn = document.createElement('div');
    btn.className = `reader-tab${isActive ? ' active' : ''}`;
    btn.setAttribute('role', 'tab');
    btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
    btn.title = `${tab.fileName}${tab.chapterTitle && tab.chapterTitle !== '全文' ? ' · ' + tab.chapterTitle : ''}${tab.writerDirty ? '（未保存）' : ''}`;

    if (tab.writerDirty) {
      const dot = document.createElement('span');
      dot.className = 'tab-dot dirty';
      btn.appendChild(dot);
    }

    const titleSpan = document.createElement('span');
    titleSpan.className = 'tab-title';
    titleSpan.textContent = formatTabLabel(tab);
    btn.appendChild(titleSpan);

    const closeBtn = document.createElement('button');
    closeBtn.className = 'tab-close';
    closeBtn.type = 'button';
    closeBtn.title = '关闭标签';
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      closeTab(tab.id);
    });
    btn.appendChild(closeBtn);

    btn.addEventListener('click', () => switchToTab(tab.id));
    btn.addEventListener('auxclick', (e) => {
      if (e.button === 1) {
        e.preventDefault();
        closeTab(tab.id);
      }
    });

    strip.appendChild(btn);
    if (isActive) activeEl = btn;
  }

  if (activeEl) {
    const left = activeEl.offsetLeft;
    const right = left + activeEl.offsetWidth;
    if (left < strip.scrollLeft) {
      strip.scrollLeft = left - 8;
    } else if (right > strip.scrollLeft + strip.clientWidth) {
      strip.scrollLeft = right - strip.clientWidth + 8;
    }
  }
}

async function switchToTab(tabId: string) {
  if (tabId === state.activeTabId || state.isBusy) return;
  const target = state.openTabs.find((t) => t.id === tabId);
  if (!target) return;

  cancelPendingScrollSave();
  await stashCurrentTabState();
  hideSelectionToolbar();
  state.isBusy = true;

  try {
    const payload = await callServer<ChapterPayload & { recentFiles?: RecentFileItem[] }>(
      'app_open_file',
      {
        filePath: target.filePath,
        chapterIndex: target.chapterIndex,
      },
    );
    state.activeTabId = target.id;
    state.stateVersion = payload.stateVersion;
    if (payload.recentFiles) state.recentFiles = payload.recentFiles;
    state.activeFile = payload.file.path;
    state.chapter = payload;

    target.filePath = payload.file.path;
    target.fileName = payload.file.name;
    target.chapterIndex = payload.chapterIndex;
    target.chapterTitle = payload.chapterTitle;

    // Preserve global state.isWriting & state.writerSplit across tabs!
    state.writerDirty = Boolean(target.writerDirty);
    state.writerAutoSaved = Boolean(payload.file.hasDraft);
    if (state.isWriting) {
      const ta = $('writer-textarea') as HTMLTextAreaElement;
      ta.value = target.writerDraftText ?? payload.chapterText;
    }

    renderReader();
    renderTabs();
    restoreScrollRatio(target.scrollRatio || payload.scrollRatio || 0);
    persistTabs();
  } catch (err: any) {
    const msg = String(err?.message || '');
    if (msg.includes('文件不存在')) {
      state.openTabs = state.openTabs.filter((t) => t.id !== target.id);
      if (!state.activeTabId && state.openTabs.length === 0) {
        state.activeFile = null;
        state.chapter = null;
        state.isWriting = false;
        state.writerDirty = false;
        state.writerSplit = false;
        renderReader();
      }
      renderTabs();
      persistTabs();
      showToast('文件已不存在，已自动关闭该标签页');
    } else {
      showToast(err.message);
    }
  } finally {
    state.isBusy = false;
  }
}

async function closeTab(tabId: string) {
  const idx = state.openTabs.findIndex((t) => t.id === tabId);
  if (idx === -1) return;
  const closing = state.openTabs[idx];
  const wasActive = closing.id === state.activeTabId;

  if (wasActive) {
    cancelPendingScrollSave();
    await stashCurrentTabState();
  } else if (closing.writerDirty && closing.writerDraftText !== undefined) {
    try {
      const res = await callServer<{ stateVersion?: number }>('app_autosave_draft', {
        filePath: closing.filePath,
        chapterIndex: closing.chapterIndex,
        newChapterText: closing.writerDraftText,
      });
      if (res.stateVersion) {
        state.stateVersion = Math.max(state.stateVersion, res.stateVersion);
      }
    } catch {
      // Ignore silent autosave failure on tab close
    }
  }
  if (closing.writerDirty && closing.writerDraftText !== undefined) {
    showToast('已将未保存内容暂存为草稿');
  }

  state.openTabs.splice(idx, 1);

  if (wasActive) {
    if (state.openTabs.length > 0) {
      const nextTab = state.openTabs[Math.min(idx, state.openTabs.length - 1)];
      state.activeTabId = null;
      await switchToTab(nextTab.id);
    } else {
      state.activeTabId = null;
      state.activeFile = null;
      state.chapter = null;
      state.isWriting = false;
      state.writerDirty = false;
      state.writerSplit = false;
      renderReader();
      renderTabs();
      persistTabs();
    }
  } else {
    renderTabs();
    persistTabs();
  }
}

// --- Actions ---

async function bootstrap() {
  state.isBusy = true;
  try {
    const data = await callServer<any>('app_get_bootstrap');
    state.stateVersion = data.stateVersion || 0;
    state.folders = data.folders || [];
    state.recentFiles = data.recentFiles || [];
    state.activeFolder = data.activeFolder || null;
    state.activeFile = data.activeFile || null;
    state.scan = data.scan || null;
    if (data.prefs) state.prefs = { ...DEFAULT_PREFS, ...data.prefs };
    state.chapter = data.activeChapter || null;
    state.openTabs = Array.isArray(data.openTabs) ? data.openTabs : [];
    state.activeTabId = typeof data.activeTabId === 'string' ? data.activeTabId : null;

    if (state.chapter) {
      const matched = state.openTabs.find((t) => t.id === state.activeTabId);
      if (!matched) {
        upsertAndActivateTabFromPayload(state.chapter);
      }
    } else if (!state.openTabs.length) {
      state.activeTabId = null;
    }

    applyThemeAndTypography();
    renderFolders();
    renderFileTree();
    renderReader();
    renderTabs();

    if (state.chapter?.scrollRatio) {
      restoreScrollRatio(state.chapter.scrollRatio);
    }
    if (!state.chapter && state.scan?.flatFiles?.length) {
      switchDrawerTab('files');
      if (window.innerWidth < 820) {
        state.drawerOpenMobile = true;
        updateDrawerLayout();
      }
    } else if (state.chapter) {
      switchDrawerTab('toc');
    }
  } catch (err: any) {
    showToast(`初始化失败: ${err.message}`);
  } finally {
    state.isBusy = false;
  }
}

async function pickFolder() {
  state.isBusy = true;
  showToast('正在打开系统文件夹选择框...');
  try {
    const args = state.activeFolder ? { initialPath: state.activeFolder } : {};
    const res = await callServer<any>('app_pick_folder', args);
    if (res.cancelled) {
      if (res.error) {
        showToast(res.error);
        openDirBrowser(state.activeFolder || '');
      }
      return;
    }
    state.stateVersion = res.stateVersion || state.stateVersion;
    state.activeFolder = res.activeFolder;
    state.folders = res.folders || state.folders;
    state.scan = res.scan || null;
    renderFolders();
    renderFileTree();
    switchDrawerTab('files');
    if (window.innerWidth < 820) {
      state.drawerOpenMobile = true;
      updateDrawerLayout();
    }
    showToast(`已载入文件夹：${res.scan?.flatFiles?.length || 0} 个文档`);
  } catch (err: any) {
    showToast(err.message);
    openDirBrowser(state.activeFolder || '');
  } finally {
    state.isBusy = false;
  }
}

let dirBrowserCurrentPath = '';
let dirBrowserParentPath: string | null = null;

function closeDirBrowser() {
  $('dir-modal-backdrop').classList.add('hidden');
}

async function loadDirBrowser(dirPath: string) {
  const listEl = $('dir-browser-list');
  listEl.innerHTML = '<div class="list-empty">正在读取目录...</div>';
  try {
    const res = await callServer<any>('app_list_dirs', dirPath ? { dirPath } : {});
    dirBrowserCurrentPath = res.currentPath || '';
    dirBrowserParentPath = res.parentPath ?? null;

    $('dir-current-path').textContent = dirBrowserCurrentPath || '此电脑（快捷入口与磁盘）';
    ($('btn-dir-up') as HTMLButtonElement).disabled = res.isRoot;
    ($('btn-dir-select') as HTMLButtonElement).disabled = !dirBrowserCurrentPath;
    $('dir-novel-hint').textContent = dirBrowserCurrentPath
      ? `当前目录含 ${res.novelFileCount || 0} 个 .txt/.md`
      : '请选择盘符或目录进入';

    listEl.innerHTML = '';

    if (res.quickDirs?.length) {
      const lbl = document.createElement('div');
      lbl.className = 'dir-section-label';
      lbl.textContent = '常用文件夹';
      listEl.appendChild(lbl);
      for (const d of res.quickDirs) {
        const item = document.createElement('div');
        item.className = 'dir-entry';
        item.textContent = `📁 ${d.name}`;
        item.addEventListener('click', () => loadDirBrowser(d.path));
        listEl.appendChild(item);
      }
    }

    if (res.dirs?.length) {
      if (res.isRoot) {
        const lbl = document.createElement('div');
        lbl.className = 'dir-section-label';
        lbl.textContent = '本地磁盘';
        listEl.appendChild(lbl);
      }
      for (const d of res.dirs) {
        const item = document.createElement('div');
        item.className = 'dir-entry';
        item.textContent = `📁 ${d.name}`;
        item.addEventListener('click', () => loadDirBrowser(d.path));
        listEl.appendChild(item);
      }
    } else if (!res.quickDirs?.length) {
      listEl.innerHTML = '<div class="list-empty">该目录下没有子文件夹（可直接点击右下角“选择此文件夹”）</div>';
    }
  } catch (err: any) {
    listEl.innerHTML = `<div class="list-empty">${err.message}</div>`;
  }
}

function openDirBrowser(initialPath = '') {
  $('dir-modal-backdrop').classList.remove('hidden');
  loadDirBrowser(initialPath);
}

async function pickSingleFile() {
  state.isBusy = true;
  showToast('正在打开系统文件选择框...');
  try {
    cancelPendingScrollSave();
    await stashCurrentTabState();
    const initial = state.activeFile || state.activeFolder;
    const res = await callServer<any>('app_pick_file', initial ? { initialPath: initial } : {});
    if (res.cancelled) {
      if (res.error) showToast(res.error);
      return;
    }
    state.stateVersion = res.stateVersion || state.stateVersion;
    state.activeFolder = res.activeFolder;
    state.folders = res.folders || state.folders;
    state.recentFiles = res.recentFiles || state.recentFiles;
    state.scan = res.scan || null;
    state.chapter = res.chapter || null;
    state.activeFile = res.chapter?.file?.path || null;
    state.writerDirty = false;
    state.writerAutoSaved = false;
    if (res.chapter) {
      if (state.isWriting) {
        ($('writer-textarea') as HTMLTextAreaElement).value = res.chapter.chapterText;
      }
      upsertAndActivateTabFromPayload(res.chapter);
    }
    renderFolders();
    renderFileTree();
    renderReader();
    if (state.chapter?.scrollRatio) {
      restoreScrollRatio(state.chapter.scrollRatio);
    }
    if (window.innerWidth < 820) {
      state.drawerOpenMobile = false;
      updateDrawerLayout();
    }
    switchDrawerTab('toc');
    showToast(`已打开：${res.chapter?.file?.name || '文档'}`);
  } catch (err: any) {
    showToast(err.message);
  } finally {
    state.isBusy = false;
  }
}

async function addFolderPath(rawPath: string) {
  const trimmed = rawPath.trim();
  if (!trimmed) return;
  state.isBusy = true;
  try {
    cancelPendingScrollSave();
    await stashCurrentTabState();
    const res = await callServer<any>('app_add_folder_path', { folderPath: trimmed });
    state.stateVersion = res.stateVersion || state.stateVersion;
    state.activeFolder = res.activeFolder;
    state.folders = res.folders || state.folders;
    state.recentFiles = res.recentFiles || state.recentFiles;
    state.scan = res.scan || null;

    if (res.openedFile && res.chapter) {
      state.chapter = res.chapter;
      state.activeFile = res.chapter.file.path;
      state.writerDirty = false;
      state.writerAutoSaved = false;
      if (state.isWriting) {
        ($('writer-textarea') as HTMLTextAreaElement).value = res.chapter.chapterText;
      }
      upsertAndActivateTabFromPayload(res.chapter);
      renderFolders();
      renderFileTree();
      renderReader();
      if (res.chapter.scrollRatio) {
        restoreScrollRatio(res.chapter.scrollRatio);
      }
      if (window.innerWidth < 820) {
        state.drawerOpenMobile = false;
        updateDrawerLayout();
      }
      switchDrawerTab('toc');
      showToast(`已直接打开：${res.chapter.file.name}`);
      return;
    }

    renderFolders();
    renderFileTree();
    switchDrawerTab('files');
    if (window.innerWidth < 820) {
      state.drawerOpenMobile = true;
      updateDrawerLayout();
    }
    showToast(`已载入文件夹：${res.scan?.flatFiles?.length || 0} 个文档`);
  } catch (err: any) {
    showToast(err.message);
  } finally {
    state.isBusy = false;
  }
}

// --- Quick Switch Modal (Ctrl+K) ---

let quickItems: Array<{ kind: 'path' | 'file'; label: string; sub: string; path: string }> = [];
let quickSelectedIdx = 0;

function isPathLikeInput(val: string): boolean {
  const t = val.trim().replace(/^["']|["']$/g, '');
  return /^[a-zA-Z]:[\\/]/.test(t) || /^file:\/\//i.test(t) || /^\\\\/.test(t);
}

function closeQuickSwitch() {
  $('quick-modal-backdrop').classList.add('hidden');
}

function renderQuickSwitchList() {
  const input = $('input-quick-search') as HTMLInputElement;
  const rawQuery = input.value.trim();
  const q = rawQuery.toLowerCase();
  const listEl = $('quick-switch-list');
  const openPathBtn = $('btn-quick-open-path');
  listEl.innerHTML = '';

  const pathLike = isPathLikeInput(rawQuery);
  openPathBtn.classList.toggle('hidden', !pathLike);

  quickItems = [];
  if (pathLike) {
    quickItems.push({
      kind: 'path',
      label: `直接打开路径：${rawQuery}`,
      sub: '支持 .txt / .md 单文件、本地文件夹或 file:/// 链接',
      path: rawQuery,
    });
  }

  const seen = new Set<string>();
  const recentMatched: RecentFileItem[] = [];
  for (const rf of state.recentFiles) {
    const key = rf.path.toLowerCase();
    if (seen.has(key)) continue;
    if (!q || rf.name.toLowerCase().includes(q) || rf.path.toLowerCase().includes(q)) {
      seen.add(key);
      recentMatched.push(rf);
    }
  }

  const shelfMatched: TreeNode[] = [];
  for (const f of state.scan?.flatFiles || []) {
    const key = f.path.toLowerCase();
    if (seen.has(key)) continue;
    if (!q || f.name.toLowerCase().includes(q) || f.relativePath.toLowerCase().includes(q)) {
      seen.add(key);
      shelfMatched.push(f);
    }
  }

  const appendRow = (item: { kind: 'path' | 'file'; label: string; sub: string; path: string }, badgeText: string) => {
    const idx = quickItems.length;
    quickItems.push(item);
    const row = document.createElement('div');
    row.className = `quick-item${idx === quickSelectedIdx ? ' selected' : ''}`;
    row.innerHTML = `
      <div class="quick-item-main">
        <div class="quick-item-title"></div>
        <div class="quick-item-sub"></div>
      </div>
      <span class="badge"></span>
    `;
    row.querySelector('.quick-item-title')!.textContent = item.label;
    row.querySelector('.quick-item-sub')!.textContent = item.sub;
    row.querySelector('.badge')!.textContent = badgeText;
    row.addEventListener('click', () => executeQuickItem(idx));
    listEl.appendChild(row);
  };

  if (pathLike) {
    const row = document.createElement('div');
    row.className = `quick-item${quickSelectedIdx === 0 ? ' selected' : ''}`;
    row.innerHTML = `
      <div class="quick-item-main">
        <div class="quick-item-title"></div>
        <div class="quick-item-sub"></div>
      </div>
      <span class="badge">直达</span>
    `;
    row.querySelector('.quick-item-title')!.textContent = quickItems[0].label;
    row.querySelector('.quick-item-sub')!.textContent = quickItems[0].sub;
    row.addEventListener('click', () => executeQuickItem(0));
    listEl.appendChild(row);
  }

  if (recentMatched.length) {
    const lbl = document.createElement('div');
    lbl.className = 'dir-section-label';
    lbl.textContent = '最近阅读';
    listEl.appendChild(lbl);
    recentMatched.slice(0, 8).forEach((rf) => {
      appendRow(
        { kind: 'file', label: rf.name, sub: rf.path, path: rf.path },
        '最近',
      );
    });
  }

  if (shelfMatched.length) {
    const lbl = document.createElement('div');
    lbl.className = 'dir-section-label';
    lbl.textContent = '当前书架文档';
    listEl.appendChild(lbl);
    shelfMatched.slice(0, 40).forEach((f) => {
      appendRow(
        { kind: 'file', label: f.name, sub: f.relativePath || f.path, path: f.path },
        (f.ext || '').replace('.', '').toUpperCase(),
      );
    });
  }

  if (!quickItems.length) {
    listEl.innerHTML = '<div class="list-empty">暂无匹配文档，可点击右上角“选单文件”或直接粘贴路径打开</div>';
  }
}

async function executeQuickItem(idx: number) {
  const item = quickItems[idx];
  if (!item) return;
  closeQuickSwitch();
  if (item.kind === 'path') {
    await addFolderPath(item.path);
  } else {
    await openNovelFile(item.path);
  }
}

function openQuickSwitch() {
  quickSelectedIdx = 0;
  ($('input-quick-search') as HTMLInputElement).value = '';
  $('quick-modal-backdrop').classList.remove('hidden');
  renderQuickSwitchList();
  requestAnimationFrame(() => {
    ($('input-quick-search') as HTMLInputElement).focus();
  });
}

async function activateFolder(folderPath: string) {
  state.isBusy = true;
  try {
    const res = await callServer<any>('app_scan_folder', { folderPath });
    state.stateVersion = res.stateVersion || state.stateVersion;
    state.activeFolder = res.activeFolder;
    state.folders = res.folders || state.folders;
    state.scan = res.scan || null;
    renderFolders();
    renderFileTree();
    switchDrawerTab('files');
  } catch (err: any) {
    showToast(err.message);
  } finally {
    state.isBusy = false;
  }
}

async function removeFolder(folderPath: string) {
  state.isBusy = true;
  try {
    const res = await callServer<any>('app_remove_folder', { folderPath });
    state.stateVersion = res.stateVersion || state.stateVersion;
    state.folders = res.folders || [];
    state.activeFolder = res.activeFolder || null;
    state.activeFile = res.activeFile || null;
    state.scan = res.scan || null;
    if (!state.activeFile) {
      state.chapter = null;
      state.activeTabId = null;
      state.openTabs = [];
      state.isWriting = false;
      state.writerDirty = false;
    }
    renderFolders();
    renderFileTree();
    renderReader();
    renderTabs();
    persistTabs();
  } catch (err: any) {
    showToast(err.message);
  } finally {
    state.isBusy = false;
  }
}

let autoSaveTimer: number | null = null;
let previewTimer: number | null = null;
let scrollSaveTimer: number | null = null;

function cancelPendingScrollSave() {
  if (scrollSaveTimer !== null) {
    window.clearTimeout(scrollSaveTimer);
    scrollSaveTimer = null;
  }
}

function autoResizeTextarea() {
  const ta = $('writer-textarea') as HTMLTextAreaElement;
  const wrap = $('writer-container');
  const scroller = $('reader-scroll');
  const prevTop = scroller.scrollTop;
  const prevWrapHeight = wrap.offsetHeight;

  // Hold container height so #reader-scroll never collapses or clamps scrollTop during measurement
  if (prevWrapHeight > 0) {
    wrap.style.minHeight = `${prevWrapHeight}px`;
  }
  ta.style.height = 'auto';
  const nextHeight = Math.max(420, ta.scrollHeight + 12);
  ta.style.height = `${nextHeight}px`;
  wrap.style.minHeight = '';

  if (scroller.scrollTop !== prevTop) {
    const prevBehavior = scroller.style.scrollBehavior;
    scroller.style.scrollBehavior = 'auto';
    scroller.scrollTop = prevTop;
    scroller.style.scrollBehavior = prevBehavior;
  }
}

function renderWriterPreview() {
  if (!state.chapter) return;
  const preview = $('writer-preview');
  const ta = $('writer-textarea') as HTMLTextAreaElement;
  preview.innerHTML = '';
  preview.appendChild(renderPlainFragment(ta.value, state.chapter.file.ext === '.md'));
}

function scheduleAutoSaveDraft() {
  if (autoSaveTimer !== null) window.clearTimeout(autoSaveTimer);
  autoSaveTimer = window.setTimeout(async () => {
    autoSaveTimer = null;
    if (!state.isWriting || !state.writerDirty || !state.chapter) return;
    const snapPath = state.chapter.file.path;
    const snapChapterIndex = state.chapter.chapterIndex;
    const ta = $('writer-textarea') as HTMLTextAreaElement;
    const snapText = ta.value;
    try {
      const res = await callServer<{ stateVersion: number; hasDraft: boolean }>(
        'app_autosave_draft',
        {
          filePath: snapPath,
          chapterIndex: snapChapterIndex,
          newChapterText: snapText,
        },
      );
      if (res.stateVersion) {
        state.stateVersion = Math.max(state.stateVersion, res.stateVersion);
      }
      if (
        state.chapter &&
        state.chapter.file.path.toLowerCase() === snapPath.toLowerCase() &&
        state.chapter.chapterIndex === snapChapterIndex
      ) {
        state.writerAutoSaved = res.hasDraft;
        state.chapter.file.hasDraft = res.hasDraft;
        if (state.isWriting) updateWriterStats();
      }
    } catch {
      // Ignore silent autosave failure
    }
  }, 2500);
}

function formatNovelProse(raw: string, isMd: boolean): string {
  const lines = raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const out: string[] = [];
  let inFence = false;
  let blankStreak = 0;

  for (const line of lines) {
    if (isMd && /^\s*```/.test(line)) {
      inFence = !inFence;
      blankStreak = 0;
      out.push(line.replace(/[ \t]+$/, ''));
      continue;
    }
    if (inFence) {
      out.push(line);
      continue;
    }

    let cleaned = line.replace(/[ \t]+$/g, '');
    if (!cleaned.trim()) {
      blankStreak += 1;
      if (blankStreak <= 1) out.push('');
      continue;
    }
    blankStreak = 0;

    // Normalize multiple ASCII dots to Chinese ellipsis outside Markdown links/code
    cleaned = cleaned.replace(/\.{6}/g, '……').replace(/\.{3}/g, '……');
    // Clean leading full-width indentation spaces in prose lines unless Markdown block
    if (!isMd || !/^\s*(?:[#>*\-+]|\d+\.)\s/.test(cleaned)) {
      cleaned = cleaned.replace(/^[ \t\u3000]+/, '');
    }
    out.push(cleaned);
  }

  let joined = out.join('\n').trim();
  // Balance ASCII double quotes around CJK text outside code fences
  if (!isMd) {
    let open = true;
    joined = joined.replace(/"/g, () => {
      const ch = open ? '“' : '”';
      open = !open;
      return ch;
    });
  }
  return joined + '\n';
}

function updateWriterStats() {
  const ta = $('writer-textarea') as HTMLTextAreaElement;
  const count = ta.value.replace(/\s+/g, '').length;
  const status = state.writerDirty
    ? state.writerAutoSaved
      ? '已自动暂存草稿（未落盘）'
      : '未保存'
    : '已保存';
  $('writer-stats').textContent = `本章正文 ${count} 字 · ${status}`;
}

function enterWritingMode() {
  if (!state.chapter) return;
  hideSelectionToolbar();
  const activeTab = getActiveTab();
  state.isWriting = true;
  state.writerDirty = Boolean(activeTab?.writerDirty);
  state.writerAutoSaved = state.chapter.file.hasDraft;
  const ta = $('writer-textarea') as HTMLTextAreaElement;
  ta.value = activeTab?.writerDraftText ?? state.chapter.chapterText;
  syncActiveTabFlags();
  renderReader();
  requestAnimationFrame(() => {
    autoResizeTextarea();
    ta.focus();
  });
}

async function saveWriterText(exitAfter = false) {
  if (!state.chapter) return;
  if (autoSaveTimer !== null) {
    window.clearTimeout(autoSaveTimer);
    autoSaveTimer = null;
  }
  const ta = $('writer-textarea') as HTMLTextAreaElement;
  state.isBusy = true;
  try {
    const payload = await callServer<ChapterPayload>('app_save_chapter_text', {
      filePath: state.chapter.file.path,
      chapterIndex: state.chapter.chapterIndex,
      newChapterText: ta.value,
    });
    state.stateVersion = payload.stateVersion;
    state.chapter = payload;
    state.writerDirty = false;
    state.writerAutoSaved = false;
    if (exitAfter) state.isWriting = false;
    syncActiveTabFlags();
    renderReader();
    updateWriterStats();
    showToast('已保存到本地文件');
  } catch (err: any) {
    showToast(`保存失败: ${err.message}`);
  } finally {
    state.isBusy = false;
  }
}

async function exitWritingMode(saveFirst = true) {
  if (!state.isWriting) return;
  if (autoSaveTimer !== null) {
    window.clearTimeout(autoSaveTimer);
    autoSaveTimer = null;
  }
  if (saveFirst && state.writerDirty) {
    await saveWriterText(true);
    return;
  }
  if (!saveFirst && state.chapter?.file.hasDraft) {
    await resolveEdit('discard_draft', state.chapter.file.path, state.chapter.chapterIndex);
  }
  state.isWriting = false;
  state.writerDirty = false;
  state.writerAutoSaved = false;
  syncActiveTabFlags();
  renderReader();
}

function suggestNextChapterName(currentFileName?: string): { value: string; cursorPos: number } {
  if (!currentFileName) return { value: '', cursorPos: 0 };
  const extMatch = currentFileName.match(/\.(md|txt)$/i);
  const ext = extMatch ? extMatch[0].toLowerCase() : '.md';
  const stem = extMatch ? currentFileName.slice(0, -extMatch[0].length) : currentFileName;

  // Pattern 1: 第24章-标题 / 第001回 标题 / 卷一第3节
  const cnMatch = stem.match(/^(.*第)(\d+)([章回节卷幕])([\s\-_·]*)(.*)$/);
  if (cnMatch) {
    const [, prefix, digits, unit, sepRaw, tail] = cnMatch;
    const nextNum = String(Number(digits) + 1).padStart(digits.length, '0');
    const sep = tail.trim() ? sepRaw || '-' : '';
    const head = `${prefix}${nextNum}${unit}${sep}`;
    return { value: `${head}${ext}`, cursorPos: head.length };
  }

  // Pattern 2: Chapter 24 / Ch05-Title
  const enMatch = stem.match(/^((?:chapter|ch)[\s._-]*)(\d+)([\s\-_·]*)(.*)$/i);
  if (enMatch) {
    const [, prefix, digits, sepRaw, tail] = enMatch;
    const nextNum = String(Number(digits) + 1).padStart(digits.length, '0');
    const sep = tail.trim() ? sepRaw || '-' : '';
    const head = `${prefix}${nextNum}${sep}`;
    return { value: `${head}${ext}`, cursorPos: head.length };
  }

  // Pattern 3: 024-标题
  const numMatch = stem.match(/^(\d+)([\s\-_·]+)(.*)$/);
  if (numMatch) {
    const [, digits, sepRaw] = numMatch;
    const nextNum = String(Number(digits) + 1).padStart(digits.length, '0');
    const head = `${nextNum}${sepRaw}`;
    return { value: `${head}${ext}`, cursorPos: head.length };
  }

  return { value: '', cursorPos: 0 };
}

function getParentDirPath(filePath?: string | null): string | null {
  if (!filePath) return null;
  const idx = Math.max(filePath.lastIndexOf('\\'), filePath.lastIndexOf('/'));
  return idx > 0 ? filePath.slice(0, idx) : null;
}

function closeNewChapterModal() {
  $('new-chapter-modal-backdrop').classList.add('hidden');
}

function openNewChapterModal() {
  const targetDir = getParentDirPath(state.chapter?.file.path) || state.activeFolder;
  if (!targetDir) {
    showToast('请先选择本地小说文件夹');
    return;
  }
  $('new-ch-dir-hint').textContent = `创建目录：${targetDir}`;
  const suggestion = suggestNextChapterName(state.chapter?.file.name);
  const inp = $('input-next-chapter-name') as HTMLInputElement;
  inp.value = suggestion.value;
  $('new-chapter-modal-backdrop').classList.remove('hidden');
  requestAnimationFrame(() => {
    inp.focus();
    inp.setSelectionRange(suggestion.cursorPos, suggestion.cursorPos);
  });
}

async function createNewFile(rawName: string) {
  const fileName = rawName.trim();
  if (!fileName) return;
  cancelPendingScrollSave();
  await stashCurrentTabState();
  state.isBusy = true;
  try {
    const res = await callServer<{
      scan: { root: TreeNode; flatFiles: TreeNode[]; truncated: boolean };
      chapter: ChapterPayload;
      recentFiles?: RecentFileItem[];
      stateVersion: number;
    }>('app_create_file', {
      ...(state.activeFolder ? { folderPath: state.activeFolder } : {}),
      ...(state.chapter?.file.path ? { referenceFilePath: state.chapter.file.path } : {}),
      fileName,
    });
    closeNewChapterModal();
    state.stateVersion = res.stateVersion;
    state.scan = res.scan;
    state.chapter = res.chapter;
    state.recentFiles = res.recentFiles || state.recentFiles;
    state.activeFile = res.chapter.file.path;
    state.isWriting = true;
    state.writerDirty = false;
    ($('writer-textarea') as HTMLTextAreaElement).value = res.chapter.chapterText;
    ($('input-new-file') as HTMLInputElement).value = '';
    $('new-file-row').classList.add('hidden');

    upsertAndActivateTabFromPayload(res.chapter);
    renderFileTree();
    renderReader();
    if (window.innerWidth < 820) {
      state.drawerOpenMobile = false;
      updateDrawerLayout();
    }
    requestAnimationFrame(() => {
      const ta = $('writer-textarea') as HTMLTextAreaElement;
      ta.focus();
      ta.setSelectionRange(ta.value.length, ta.value.length);
    });
    showToast(`已新建并进入写作：${res.chapter.file.name}`);
  } catch (err: any) {
    showToast(err.message);
  } finally {
    state.isBusy = false;
  }
}

async function openNovelFile(
  filePath: string,
  chapterIndex?: number,
  opts?: { replaceActiveTab?: boolean; forceNewTab?: boolean; forceReload?: boolean },
) {
  const pathLower = filePath.toLowerCase();
  if (!opts?.replaceActiveTab && !opts?.forceNewTab) {
    const existing = state.openTabs.find(
      (t) =>
        t.filePath.toLowerCase() === pathLower &&
        (typeof chapterIndex !== 'number' || t.chapterIndex === chapterIndex),
    );
    if (existing) {
      if (existing.id !== state.activeTabId) {
        await switchToTab(existing.id);
      } else if (opts?.forceReload && !(state.isWriting && state.writerDirty)) {
        await loadChapter(
          typeof chapterIndex === 'number' ? chapterIndex : existing.chapterIndex,
          true,
        );
      }
      if (window.innerWidth < 820) {
        state.drawerOpenMobile = false;
        updateDrawerLayout();
      }
      switchDrawerTab('toc');
      return;
    }
  }

  cancelPendingScrollSave();
  if (opts?.replaceActiveTab) {
    if (state.isWriting && state.writerDirty) {
      await saveWriterText(false);
    }
    state.writerDirty = false;
    state.writerAutoSaved = false;
  } else {
    await stashCurrentTabState();
    state.writerDirty = false;
    state.writerAutoSaved = false;
  }

  state.isBusy = true;
  try {
    const payload = await callServer<ChapterPayload & { recentFiles?: RecentFileItem[] }>('app_open_file', {
      filePath,
      ...(typeof chapterIndex === 'number' ? { chapterIndex } : {}),
    });
    state.stateVersion = payload.stateVersion;
    if (payload.recentFiles) state.recentFiles = payload.recentFiles;
    state.activeFile = payload.file.path;
    state.chapter = payload;
    if (state.isWriting) {
      ($('writer-textarea') as HTMLTextAreaElement).value = payload.chapterText;
    }
    upsertAndActivateTabFromPayload(payload, {
      replaceActive: Boolean(opts?.replaceActiveTab),
      forceNew: Boolean(opts?.forceNewTab),
    });
    renderReader();
    restoreScrollRatio(payload.scrollRatio || 0);
    if (window.innerWidth < 820) {
      state.drawerOpenMobile = false;
      updateDrawerLayout();
    }
    switchDrawerTab('toc');
  } catch (err: any) {
    showToast(err.message);
  } finally {
    state.isBusy = false;
  }
}

async function loadChapter(chapterIndex: number, preserveScroll = false) {
  if (!state.chapter) return;
  if (!preserveScroll) {
    cancelPendingScrollSave();
  }
  if (state.isWriting && !preserveScroll && state.writerDirty) {
    await saveWriterText(false);
  }
  if (!preserveScroll) {
    state.writerDirty = false;
    state.writerAutoSaved = false;
  }
  const scroller = $('reader-scroll');
  const prevTop = scroller.scrollTop;
  state.isBusy = true;
  try {
    const payload = await callServer<ChapterPayload>('app_get_chapter', {
      filePath: state.chapter.file.path,
      chapterIndex,
      preserveProgress: preserveScroll,
    });
    state.stateVersion = payload.stateVersion;
    state.chapter = payload;
    const activeTab = getActiveTab();
    if (activeTab) {
      activeTab.chapterIndex = payload.chapterIndex;
      activeTab.chapterTitle = payload.chapterTitle;
      activeTab.scrollRatio = preserveScroll ? getCurrentScrollRatio() : 0;
      if (!preserveScroll) {
        activeTab.writerDirty = false;
        activeTab.writerDraftText = undefined;
      }
    } else {
      upsertAndActivateTabFromPayload(payload);
    }
    if (state.isWriting && (!preserveScroll || !state.writerDirty)) {
      ($('writer-textarea') as HTMLTextAreaElement).value = payload.chapterText;
    }
    renderReader();
    renderTabs();
    persistTabs();
    if (preserveScroll) {
      requestAnimationFrame(() => {
        scroller.scrollTop = prevTop;
        updateReadingProgressBar(getCurrentScrollRatio());
      });
    } else {
      scroller.scrollTop = 0;
    }
    if (!preserveScroll && window.innerWidth < 820) {
      state.drawerOpenMobile = false;
      updateDrawerLayout();
    }
  } catch (err: any) {
    showToast(err.message);
  } finally {
    state.isBusy = false;
  }
}

async function resolveEdit(
  action: string,
  filePath: string,
  chapterIndex: number,
  editId?: string,
  highlightId?: string,
) {
  const scroller = $('reader-scroll');
  const prevTop = scroller.scrollTop;
  const mutatesContent =
    action !== 'reject' && action !== 'reject_all' && action !== 'dismiss_highlight';
  state.isBusy = true;
  try {
    const payload = await callServer<ChapterPayload>('app_resolve_edit', {
      action,
      filePath,
      chapterIndex,
      ...(editId ? { editId } : {}),
      ...(highlightId ? { highlightId } : {}),
    });
    state.stateVersion = payload.stateVersion;
    state.chapter = payload;

    if (mutatesContent) {
      if (autoSaveTimer !== null) {
        window.clearTimeout(autoSaveTimer);
        autoSaveTimer = null;
      }
      state.writerDirty = false;
      state.writerAutoSaved = Boolean(payload.file.hasDraft);
      if (state.isWriting) {
        ($('writer-textarea') as HTMLTextAreaElement).value = payload.chapterText;
      }
      syncActiveTabFlags(true);
    }

    renderReader();
    if (mutatesContent && state.isWriting) {
      autoResizeTextarea();
      updateWriterStats();
      if (state.writerSplit && window.innerWidth >= 960) {
        renderWriterPreview();
      }
    }
    requestAnimationFrame(() => {
      scroller.scrollTop = prevTop;
      updateReadingProgressBar(getCurrentScrollRatio());
    });
    if (action === 'undo') showToast('已撤销上次修改');
    else if (action === 'redo') showToast('已重做修改');
    else if (action.includes('save')) showToast('已保存到本地文件');
  } catch (err: any) {
    showToast(err.message);
  } finally {
    state.isBusy = false;
  }
}

// --- Full-Book Search & Match Highlight ---

function scrollToAndFlashText(needle: string) {
  const trimmed = needle.trim();
  if (!trimmed) return;
  const body = $('reader-body');
  const snippet = trimmed.length > 48 ? trimmed.slice(0, 48) : trimmed;
  const snippetLower = snippet.toLowerCase();

  const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  let node: Text | null;
  while ((node = walker.nextNode() as Text | null)) {
    const val = node.nodeValue || '';
    if (!val.trim()) continue;
    if (val.toLowerCase().includes(snippetLower)) {
      const targetEl = node.parentElement;
      if (targetEl) {
        targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        targetEl.classList.remove('search-flash');
        void targetEl.offsetWidth;
        targetEl.classList.add('search-flash');
        return;
      }
    }
  }
}

function closeSearchModal() {
  $('search-modal-backdrop').classList.add('hidden');
}

function openSearchModal() {
  $('search-modal-backdrop').classList.remove('hidden');
  requestAnimationFrame(() => {
    const inp = $('input-global-search') as HTMLInputElement;
    inp.focus();
    inp.select();
  });
}

async function runFullSearch() {
  const query = ($('input-global-search') as HTMLInputElement).value.trim();
  const statusEl = $('search-status');
  const listEl = $('search-results-list');
  if (!query) {
    statusEl.textContent = '请输入要搜索的关键词';
    listEl.innerHTML = '';
    return;
  }
  statusEl.textContent = '正在搜索全书文档...';
  listEl.innerHTML = '';

  try {
    const res = await callServer<{
      query: string;
      totalMatches: number;
      truncated: boolean;
      results: Array<{
        filePath: string;
        fileName: string;
        relativePath: string;
        chapterIndex: number;
        chapterTitle: string;
        before: string;
        match: string;
        after: string;
      }>;
    }>('app_search_folder', {
      query,
      ...(state.activeFolder ? { folderPath: state.activeFolder } : {}),
    });

    statusEl.textContent = res.totalMatches
      ? `共找到 ${res.totalMatches} 处匹配${res.truncated ? '（已展示前 60 条）' : ''}`
      : `未在当前书架中找到“${query}”`;

    if (!res.results.length) {
      listEl.innerHTML = '<div class="list-empty">没有匹配的结果</div>';
      return;
    }

    for (const item of res.results) {
      const row = document.createElement('div');
      row.className = 'quick-item';
      const main = document.createElement('div');
      main.className = 'quick-item-main';

      const title = document.createElement('div');
      title.className = 'quick-item-title';
      title.textContent = `${item.fileName} · ${item.chapterTitle}`;

      const snip = document.createElement('div');
      snip.className = 'search-snippet';
      snip.appendChild(document.createTextNode(item.before));
      const mark = document.createElement('mark');
      mark.textContent = item.match;
      snip.appendChild(mark);
      snip.appendChild(document.createTextNode(item.after));

      main.append(title, snip);
      row.appendChild(main);
      row.addEventListener('click', async () => {
        closeSearchModal();
        if (
          state.chapter &&
          state.chapter.file.path.toLowerCase() === item.filePath.toLowerCase()
        ) {
          if (state.chapter.chapterIndex !== item.chapterIndex) {
            await loadChapter(item.chapterIndex);
          }
        } else {
          await openNovelFile(item.filePath, item.chapterIndex);
        }
        requestAnimationFrame(() => scrollToAndFlashText(item.match));
      });
      listEl.appendChild(row);
    }
  } catch (err: any) {
    statusEl.textContent = `搜索出错：${err.message}`;
  }
}

async function goPrevChapter() {
  const { prev } = getAdjacentNav();
  if (!prev) return;
  if (prev.kind === 'chapter') {
    await loadChapter(prev.chapterIndex);
  } else {
    await openNovelFile(prev.filePath, prev.chapterIndex, { replaceActiveTab: true });
  }
}

async function goNextChapter() {
  const { next } = getAdjacentNav();
  if (!next) return;
  if (next.kind === 'chapter') {
    await loadChapter(next.chapterIndex);
  } else {
    await openNovelFile(next.filePath, next.chapterIndex, { replaceActiveTab: true });
  }
}

// --- Selection & AI Collaboration ---

function hideSelectionToolbar() {
  $('selection-toolbar').classList.add('hidden');
  $('sel-ai-box').classList.add('hidden');
  $('sel-note-box').classList.add('hidden');
}

function formatQuoteBlock(selectedText: string): string {
  const ch = state.chapter;
  if (!ch) return selectedText;
  return [
    '[失重灵感引用]',
    `文件：${ch.file.path}`,
    `章节：${ch.chapterTitle}（第 ${ch.chapterIndex + 1}/${ch.chapters.length} 章）`,
    '引用原文：',
    '```text',
    selectedText,
    '```',
  ].join('\n');
}

function positionSelectionToolbar(rect: DOMRect) {
  const toolbar = $('selection-toolbar');
  const tbRect = toolbar.getBoundingClientRect();
  let top = rect.top - tbRect.height - 8;
  if (top < 78) {
    top = rect.bottom + 8;
  }
  top = Math.max(78, Math.min(top, window.innerHeight - tbRect.height - 8));
  const left = Math.min(
    Math.max(8, rect.left + rect.width / 2 - tbRect.width / 2),
    Math.max(8, window.innerWidth - tbRect.width - 8),
  );
  toolbar.style.top = `${top}px`;
  toolbar.style.left = `${left}px`;
}

function handleSelectionCheck() {
  if (state.isWriting || !state.chapter) {
    hideSelectionToolbar();
    return;
  }
  if (
    !$('sel-ai-box').classList.contains('hidden') ||
    !$('sel-note-box').classList.contains('hidden')
  ) {
    return;
  }
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed) {
    hideSelectionToolbar();
    return;
  }
  const text = sel.toString().trim();
  if (!text) {
    hideSelectionToolbar();
    return;
  }
  const body = $('reader-body');
  const anchorNode = sel.anchorNode;
  if (!anchorNode || !body.contains(anchorNode)) {
    hideSelectionToolbar();
    return;
  }
  // Ignore selections inside hunk action bars
  const anchorEl = anchorNode instanceof Element ? anchorNode : anchorNode.parentElement;
  if (anchorEl?.closest('.nr-hunk-bar')) {
    hideSelectionToolbar();
    return;
  }

  state.selectedText = text;
  const range = sel.getRangeAt(0);
  const rect = range.getBoundingClientRect();

  const toolbar = $('selection-toolbar');
  toolbar.classList.remove('hidden');
  $('btn-sel-quote').classList.toggle('hidden', !state.canUpdateContext);
  $('btn-sel-ai').classList.toggle('hidden', !state.canMessage);

  positionSelectionToolbar(rect);
}

async function saveSelectionNote() {
  if (!state.selectedText || !state.chapter) return;
  const input = $('input-sel-note') as HTMLInputElement;
  const noteText = input.value.trim();
  try {
    const res = await callServer<{ notes: NoteItem[]; stateVersion: number }>(
      'app_manage_notes',
      {
        action: 'add',
        filePath: state.chapter.file.path,
        chapterIndex: state.chapter.chapterIndex,
        chapterTitle: state.chapter.chapterTitle,
        quote: state.selectedText,
        note: noteText,
      },
    );
    state.stateVersion = res.stateVersion;
    if (state.chapter) state.chapter.notes = res.notes;
    input.value = '';
    hideSelectionToolbar();
    window.getSelection()?.removeAllRanges();
    renderNotes();
    showToast('已保存到本章批注');
  } catch (err: any) {
    showToast(`保存批注失败: ${err.message}`);
  }
}

async function sendChapterNotesToAi() {
  if (!state.chapter || !state.canMessage) return;
  const ch = state.chapter;
  const curNotes = (ch.notes || []).filter((n) => n.chapterIndex === ch.chapterIndex);
  if (!curNotes.length) return;

  const itemsText = curNotes
    .map((n, i) => {
      const desc = n.note ? `修改批注：${n.note}` : '请润色优化这段表达';
      return `${i + 1}. 原文片段：\n\`\`\`text\n${n.quote}\n\`\`\`\n   ${desc}`;
    })
    .join('\n\n');

  const fullMsg = `[失重灵感批量批注]\n文件：${ch.file.path}\n章节：${ch.chapterTitle}（第 ${ch.chapterIndex + 1}/${ch.chapters.length} 章）\n\n请按以下 ${curNotes.length} 条批注依次调用 novel_edit_passage 修改对应原文（每条对应一次工具调用），实时同步到阅读器：\n\n${itemsText}`;

  try {
    await app.sendMessage({
      role: 'user',
      content: [{ type: 'text', text: fullMsg }],
    });
    showToast(`已将 ${curNotes.length} 条批注发给 AI 批量修改`);
  } catch (err: any) {
    showToast(`发送失败: ${err.message}`);
  }
}

async function attachQuoteToContext() {
  if (!state.selectedText || !state.canUpdateContext) return;
  const formatted = formatQuoteBlock(state.selectedText);
  try {
    await app.updateModelContext({
      content: [{ type: 'text', text: formatted }],
    });
    state.attachedQuote = state.selectedText;
    const preview =
      state.selectedText.length > 42
        ? `${state.selectedText.slice(0, 42)}…`
        : state.selectedText;
    $('quote-banner-text').textContent = `已引用到对话：「${preview}」`;
    $('quote-banner').classList.remove('hidden');
    hideSelectionToolbar();
    showToast('已引用到对话上下文，可直接输入你的要求');
  } catch (err: any) {
    showToast(`引用失败: ${err.message}`);
  }
}

async function clearAttachedQuote() {
  if (!state.canUpdateContext) return;
  try {
    await app.updateModelContext({ content: [] });
    state.attachedQuote = '';
    $('quote-banner').classList.add('hidden');
  } catch {
    $('quote-banner').classList.add('hidden');
  }
}

async function sendEditPromptToAi(instruction: string) {
  if (!state.selectedText || !state.canMessage) return;
  const cleanPrompt = instruction.trim();
  if (!cleanPrompt) return;
  const fullMessage = `${formatQuoteBlock(state.selectedText)}\n\n请按以下要求修改上述引用原文，并调用 novel_edit_passage 实时更新到阅读器：\n${cleanPrompt}`;

  try {
    await app.sendMessage({
      role: 'user',
      content: [{ type: 'text', text: fullMessage }],
    });
    ($('input-sel-prompt') as HTMLInputElement).value = '';
    hideSelectionToolbar();
    window.getSelection()?.removeAllRanges();
    showToast('已发送给 AI，修改完成后将自动同步到阅读器');
  } catch (err: any) {
    showToast(`发送失败: ${err.message}`);
  }
}

// --- Live Polling ---

function startPoller() {
  window.setInterval(async () => {
    if (
      document.hidden ||
      state.isPolling ||
      state.isBusy ||
      !state.chapter ||
      (state.isWriting && state.writerDirty)
    ) {
      return;
    }
    const polledPath = state.chapter.file.path.toLowerCase();
    const polledChapterIndex = state.chapter.chapterIndex;
    state.isPolling = true;
    try {
      const res = await callServer<{
        stateVersion: number;
        activeFile: string | null;
        activeFileMtimeMs: number | null;
        changed: boolean;
      }>('app_poll_state', {
        knownVersion: state.stateVersion,
        activeFile: state.chapter.file.path,
        knownMtimeMs: state.chapter.file.mtimeMs,
      });

      if (
        state.isBusy ||
        !state.chapter ||
        (state.isWriting && state.writerDirty) ||
        state.chapter.file.path.toLowerCase() !== polledPath ||
        state.chapter.chapterIndex !== polledChapterIndex
      ) {
        return;
      }

      if (res.changed) {
        if (
          res.activeFile &&
          res.activeFile.toLowerCase() !== state.chapter.file.path.toLowerCase()
        ) {
          await openNovelFile(res.activeFile);
        } else {
          await loadChapter(state.chapter.chapterIndex, true);
        }
      } else {
        state.stateVersion = Math.max(state.stateVersion, res.stateVersion);
      }
    } catch {
      // Ignore transient poll errors
    } finally {
      state.isPolling = false;
    }
  }, 1200);
}

// --- Wire DOM Events ---

function setupDomListeners() {
  window.addEventListener('resize', () => {
    updateDrawerLayout();
    if (state.isWriting && state.chapter) {
      $('btn-writer-split').classList.toggle('hidden', window.innerWidth < 960);
      $('writer-workspace').classList.toggle('split-active', state.writerSplit && window.innerWidth >= 960);
      $('writer-preview').classList.toggle('hidden', !state.writerSplit || window.innerWidth < 960);
      autoResizeTextarea();
    }
  });

  $('btn-drawer').addEventListener('click', () => {
    if (window.innerWidth >= 820) {
      state.drawerCollapsedDesktop = !state.drawerCollapsedDesktop;
    } else {
      state.drawerOpenMobile = !state.drawerOpenMobile;
    }
    updateDrawerLayout();
  });

  $('drawer-backdrop').addEventListener('click', () => {
    state.drawerOpenMobile = false;
    updateDrawerLayout();
  });

  document.querySelectorAll<HTMLButtonElement>('.drawer-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      switchDrawerTab(btn.dataset.tab as 'bookshelf' | 'files' | 'toc' | 'notes');
    });
  });

  // Topbar actions
  $('btn-quick-switch').addEventListener('click', openQuickSwitch);
  $('btn-topbar-quick').addEventListener('click', openQuickSwitch);
  $('btn-top-prev').addEventListener('click', goPrevChapter);
  $('btn-top-next').addEventListener('click', goNextChapter);
  $('btn-search').addEventListener('click', openSearchModal);
  $('btn-send-all-notes').addEventListener('click', sendChapterNotesToAi);
  $('btn-pick-folder').addEventListener('click', pickFolder);
  $('btn-drawer-pick').addEventListener('click', pickFolder);
  $('btn-welcome-pick').addEventListener('click', pickFolder);
  $('btn-drawer-pick-file').addEventListener('click', pickSingleFile);
  $('btn-welcome-pick-file').addEventListener('click', pickSingleFile);
  $('btn-drawer-browse').addEventListener('click', () => openDirBrowser(state.activeFolder || ''));
  $('btn-welcome-browse').addEventListener('click', () => openDirBrowser(state.activeFolder || ''));

  // Quick Switch modal events
  $('btn-quick-close').addEventListener('click', closeQuickSwitch);
  $('quick-modal-backdrop').addEventListener('click', (e) => {
    if (e.target === $('quick-modal-backdrop')) closeQuickSwitch();
  });
  $('btn-quick-pick-file').addEventListener('click', async () => {
    closeQuickSwitch();
    await pickSingleFile();
  });
  $('btn-quick-open-path').addEventListener('click', async () => {
    const val = ($('input-quick-search') as HTMLInputElement).value;
    closeQuickSwitch();
    await addFolderPath(val);
  });
  $('input-quick-search').addEventListener('input', () => {
    quickSelectedIdx = 0;
    renderQuickSwitchList();
  });
  $('input-quick-search').addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (quickItems.length) {
        quickSelectedIdx = (quickSelectedIdx + 1) % quickItems.length;
        renderQuickSwitchList();
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (quickItems.length) {
        quickSelectedIdx = (quickSelectedIdx - 1 + quickItems.length) % quickItems.length;
        renderQuickSwitchList();
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (quickItems.length) {
        executeQuickItem(quickSelectedIdx);
      } else {
        const val = ($('input-quick-search') as HTMLInputElement).value;
        if (val.trim()) {
          closeQuickSwitch();
          addFolderPath(val);
        }
      }
    }
  });

  $('btn-dir-close').addEventListener('click', closeDirBrowser);
  $('btn-dir-cancel').addEventListener('click', closeDirBrowser);
  $('dir-modal-backdrop').addEventListener('click', (e) => {
    if (e.target === $('dir-modal-backdrop')) closeDirBrowser();
  });
  $('btn-dir-up').addEventListener('click', () => {
    if (dirBrowserParentPath !== null) loadDirBrowser(dirBrowserParentPath);
  });
  $('btn-dir-select').addEventListener('click', async () => {
    if (!dirBrowserCurrentPath) return;
    closeDirBrowser();
    await addFolderPath(dirBrowserCurrentPath);
  });

  $('btn-add-path').addEventListener('click', () => {
    addFolderPath(($('input-folder-path') as HTMLInputElement).value);
  });
  $('input-folder-path').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') addFolderPath(($('input-folder-path') as HTMLInputElement).value);
  });

  $('btn-welcome-add').addEventListener('click', () => {
    addFolderPath(($('input-welcome-path') as HTMLInputElement).value);
  });
  $('input-welcome-path').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') addFolderPath(($('input-welcome-path') as HTMLInputElement).value);
  });

  $('btn-refresh-folder').addEventListener('click', () => {
    if (state.activeFolder) activateFolder(state.activeFolder);
  });

  $('btn-new-file-toggle').addEventListener('click', () => {
    const row = $('new-file-row');
    const hidden = row.classList.toggle('hidden');
    if (!hidden) {
      const inp = $('input-new-file') as HTMLInputElement;
      const suggestion = suggestNextChapterName(state.chapter?.file.name);
      if (suggestion.value) {
        inp.value = suggestion.value;
      }
      inp.focus();
      if (suggestion.value) {
        inp.setSelectionRange(suggestion.cursorPos, suggestion.cursorPos);
      }
    }
  });
  $('btn-create-file').addEventListener('click', () => {
    createNewFile(($('input-new-file') as HTMLInputElement).value);
  });
  $('input-new-file').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') createNewFile(($('input-new-file') as HTMLInputElement).value);
  });

  // Next-chapter creation modal & writer quick button
  $('btn-writer-new-chapter').addEventListener('click', openNewChapterModal);
  $('btn-new-ch-close').addEventListener('click', closeNewChapterModal);
  $('btn-new-ch-cancel').addEventListener('click', closeNewChapterModal);
  $('new-chapter-modal-backdrop').addEventListener('click', (e) => {
    if (e.target === $('new-chapter-modal-backdrop')) closeNewChapterModal();
  });
  $('btn-new-ch-confirm').addEventListener('click', () => {
    createNewFile(($('input-next-chapter-name') as HTMLInputElement).value);
  });
  $('input-next-chapter-name').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      createNewFile(($('input-next-chapter-name') as HTMLInputElement).value);
    }
  });

  // Full-Book Search modal events
  $('btn-search-close').addEventListener('click', closeSearchModal);
  $('search-modal-backdrop').addEventListener('click', (e) => {
    if (e.target === $('search-modal-backdrop')) closeSearchModal();
  });
  $('btn-run-search').addEventListener('click', runFullSearch);
  $('input-global-search').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') runFullSearch();
  });

  // Global reading / writing mode switch
  document.querySelectorAll<HTMLButtonElement>('[data-view-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const wantWrite = btn.dataset.viewMode === 'write';
      if (wantWrite === state.isWriting) return;
      if (wantWrite) enterWritingMode();
      else exitWritingMode(true);
    });
  });
  $('writer-textarea').addEventListener('input', () => {
    const wasDirty = state.writerDirty;
    state.writerDirty = true;
    state.writerAutoSaved = false;
    if (!wasDirty) syncActiveTabFlags(true);
    updateWriterStats();
    autoResizeTextarea();
    scheduleAutoSaveDraft();
    if (state.writerSplit && window.innerWidth >= 960) {
      if (previewTimer !== null) window.clearTimeout(previewTimer);
      previewTimer = window.setTimeout(renderWriterPreview, 180);
    }
  });
  $('btn-writer-format').addEventListener('click', () => {
    if (!state.chapter) return;
    const ta = $('writer-textarea') as HTMLTextAreaElement;
    const formatted = formatNovelProse(ta.value, state.chapter.file.ext === '.md');
    if (formatted !== ta.value) {
      const wasDirty = state.writerDirty;
      ta.value = formatted;
      state.writerDirty = true;
      state.writerAutoSaved = false;
      if (!wasDirty) syncActiveTabFlags(true);
      updateWriterStats();
      autoResizeTextarea();
      scheduleAutoSaveDraft();
      if (state.writerSplit && window.innerWidth >= 960) renderWriterPreview();
      showToast('已完成正文一键排版');
    } else {
      showToast('正文格式已整洁，无需调整');
    }
  });
  $('btn-writer-split').addEventListener('click', () => {
    state.writerSplit = !state.writerSplit;
    renderReader();
  });
  $('btn-writer-save').addEventListener('click', () => saveWriterText(false));
  $('btn-writer-discard').addEventListener('click', () => exitWritingMode(false));
  $('btn-writer-quote').addEventListener('click', async () => {
    const ta = $('writer-textarea') as HTMLTextAreaElement;
    const start = ta.selectionStart ?? 0;
    const end = ta.selectionEnd ?? 0;
    const picked = ta.value.slice(start, end).trim() || ta.value.trim();
    if (!picked) return;
    state.selectedText = picked;
    await attachQuoteToContext();
  });

  $('input-file-search').addEventListener('input', renderFileTree);
  $('input-toc-search').addEventListener('input', renderToc);

  // Edit mode toggle
  document.querySelectorAll<HTMLButtonElement>('[data-edit-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      persistPrefs({ editMode: btn.dataset.editMode as 'review' | 'direct' }, true).catch(() => {});
    });
  });

  // Undo / Redo
  $('btn-undo').addEventListener('click', () => {
    if (state.chapter) resolveEdit('undo', state.chapter.file.path, state.chapter.chapterIndex);
  });
  $('btn-redo').addEventListener('click', () => {
    if (state.chapter) resolveEdit('redo', state.chapter.file.path, state.chapter.chapterIndex);
  });

  // Typography popover
  $('btn-typo').addEventListener('click', (e) => {
    e.stopPropagation();
    const pop = $('typo-popover');
    const hidden = pop.classList.toggle('hidden');
    $('btn-typo').classList.toggle('active', !hidden);
  });

  document.addEventListener('click', (e) => {
    const pop = $('typo-popover');
    if (!pop.classList.contains('hidden')) {
      const target = e.target as Node;
      if (!pop.contains(target) && !$('btn-typo').contains(target)) {
        pop.classList.add('hidden');
        $('btn-typo').classList.remove('active');
      }
    }
  });

  document.querySelectorAll<HTMLButtonElement>('[data-font]').forEach((btn) => {
    btn.addEventListener('click', () => persistPrefs({ fontFamily: btn.dataset.font as 'serif' | 'sans' }));
  });
  $('btn-theme-drawer').addEventListener('click', () => {
    const body = $('theme-drawer-body');
    const isHidden = body.classList.toggle('hidden');
    $('theme-drawer-arrow').classList.toggle('open', !isHidden);
  });
  $('toggle-theme-auto').addEventListener('change', (e) => {
    const checked = (e.target as HTMLInputElement).checked;
    persistPrefs({ themeMode: checked ? 'auto' : state.hostTheme });
  });
  document.querySelectorAll<HTMLButtonElement>('[data-theme-mode]').forEach((btn) => {
    btn.addEventListener('click', () =>
      persistPrefs({ themeMode: btn.dataset.themeMode as 'auto' | 'light' | 'dark' }),
    );
  });
  document.querySelectorAll<HTMLButtonElement>('[data-visual-style]').forEach((btn) => {
    btn.addEventListener('click', () =>
      persistPrefs({
        visualStyle: btn.dataset.visualStyle as 'paper' | 'sage' | 'oled' | 'native',
      }),
    );
  });

  $('btn-font-dec').addEventListener('click', () =>
    persistPrefs({ fontSize: Math.max(13, state.prefs.fontSize - 1) }),
  );
  $('btn-font-inc').addEventListener('click', () =>
    persistPrefs({ fontSize: Math.min(26, state.prefs.fontSize + 1) }),
  );
  $('range-font-size').addEventListener('input', (e) =>
    persistPrefs({ fontSize: Number((e.target as HTMLInputElement).value) }),
  );
  $('range-line-height').addEventListener('input', (e) =>
    persistPrefs({ lineHeight: Number((e.target as HTMLInputElement).value) }),
  );
  $('range-para-spacing').addEventListener('input', (e) =>
    persistPrefs({ paragraphSpacing: Number((e.target as HTMLInputElement).value) }),
  );
  $('range-content-width').addEventListener('input', (e) =>
    persistPrefs({ contentWidth: Number((e.target as HTMLInputElement).value) }),
  );
  $('toggle-indent').addEventListener('change', (e) =>
    persistPrefs({ paragraphIndent: (e.target as HTMLInputElement).checked }),
  );
  $('toggle-edge-art').addEventListener('change', (e) =>
    persistPrefs({ edgeArt: (e.target as HTMLInputElement).checked }),
  );
  $('btn-reset-prefs').addEventListener('click', async () => {
    try {
      await persistPrefs(
        {
          themeMode: DEFAULT_PREFS.themeMode,
          visualStyle: DEFAULT_PREFS.visualStyle,
          edgeArt: DEFAULT_PREFS.edgeArt,
          fontFamily: DEFAULT_PREFS.fontFamily,
          fontSize: DEFAULT_PREFS.fontSize,
          lineHeight: DEFAULT_PREFS.lineHeight,
          paragraphSpacing: DEFAULT_PREFS.paragraphSpacing,
          paragraphIndent: DEFAULT_PREFS.paragraphIndent,
          contentWidth: DEFAULT_PREFS.contentWidth,
        },
        true,
      );
      showToast('已恢复默认界面设置');
    } catch {
      // Error toast already displayed by flushPendingPrefs
    }
  });

  // Chapter navigation (cross-file seamless + create next on final chapter)
  $('btn-prev-chapter').addEventListener('click', goPrevChapter);
  $('btn-next-chapter').addEventListener('click', () => {
    if ($('btn-next-chapter').dataset.createNext === 'true') {
      openNewChapterModal();
    } else {
      goNextChapter();
    }
  });

  // Multi-tab bar controls
  $('btn-new-tab').addEventListener('click', openQuickSwitch);
  const tabStrip = $('tab-strip');
  tabStrip.addEventListener(
    'wheel',
    (e) => {
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        tabStrip.scrollLeft += e.deltaY;
        e.preventDefault();
      }
    },
    { passive: false },
  );

  window.addEventListener('keydown', (e) => {
    if (e.altKey && !e.ctrlKey && !e.metaKey && /^[1-9]$/.test(e.key)) {
      const targetTab = state.openTabs[Number(e.key) - 1];
      if (targetTab) {
        e.preventDefault();
        switchToTab(targetTab.id);
      }
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      if ($('search-modal-backdrop').classList.contains('hidden')) openSearchModal();
      else closeSearchModal();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      if ($('quick-modal-backdrop').classList.contains('hidden')) openQuickSwitch();
      else closeQuickSwitch();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'e') {
      if (state.chapter) {
        e.preventDefault();
        if (state.isWriting) exitWritingMode(true);
        else enterWritingMode();
      }
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      if (state.isWriting && state.chapter) {
        e.preventDefault();
        saveWriterText(false);
      }
      return;
    }
    if (e.key === 'Escape') {
      hideSelectionToolbar();
      $('typo-popover').classList.add('hidden');
      $('btn-typo').classList.remove('active');
      closeDirBrowser();
      closeQuickSwitch();
      closeSearchModal();
      closeNewChapterModal();
      return;
    }
    const tag = (e.target as HTMLElement)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    if (!state.chapter) return;
    if (e.key === 'ArrowLeft') {
      goPrevChapter();
    } else if (e.key === 'ArrowRight') {
      goNextChapter();
    }
  });

  // Debounced scroll progress save + live 2px progress bar
  $('reader-scroll').addEventListener('scroll', () => {
    if (
      $('sel-ai-box').classList.contains('hidden') &&
      $('sel-note-box').classList.contains('hidden')
    ) {
      hideSelectionToolbar();
    }
    if (!state.chapter) return;
    const scroller = $('reader-scroll');
    const maxScroll = scroller.scrollHeight - scroller.clientHeight;
    const ratio = maxScroll > 0 ? scroller.scrollTop / maxScroll : 0;
    const clampedRatio = Math.min(1, Math.max(0, ratio));
    updateReadingProgressBar(clampedRatio);

    const snapPath = state.chapter.file.path;
    const snapChapterIndex = state.chapter.chapterIndex;
    const activeTab = getActiveTab();
    if (
      activeTab &&
      activeTab.filePath.toLowerCase() === snapPath.toLowerCase() &&
      activeTab.chapterIndex === snapChapterIndex
    ) {
      activeTab.scrollRatio = clampedRatio;
    }

    cancelPendingScrollSave();
    scrollSaveTimer = window.setTimeout(() => {
      scrollSaveTimer = null;
      callServer('app_save_state', {
        progress: {
          filePath: snapPath,
          chapterIndex: snapChapterIndex,
          scrollRatio: clampedRatio,
        },
      }).catch(() => {});
    }, 600);
  });

  // Selection toolbar: prevent clearing selection on button mousedown & protect inputs
  const selToolbar = $('selection-toolbar');
  selToolbar.addEventListener('mousedown', (e) => {
    const target = e.target as HTMLElement;
    if (target.tagName !== 'INPUT') {
      e.preventDefault();
    }
    e.stopPropagation();
  });

  document.addEventListener('mousedown', (e) => {
    if (!selToolbar.classList.contains('hidden') && !selToolbar.contains(e.target as Node)) {
      hideSelectionToolbar();
    }
  });

  let selTimer: number | null = null;
  document.addEventListener('mouseup', (e) => {
    if (selToolbar.contains(e.target as Node)) return;
    if (selTimer !== null) window.clearTimeout(selTimer);
    selTimer = window.setTimeout(handleSelectionCheck, 60);
  });
  document.addEventListener('keyup', (e) => {
    if (selToolbar.contains(e.target as Node)) return;
    if (selTimer !== null) window.clearTimeout(selTimer);
    selTimer = window.setTimeout(handleSelectionCheck, 120);
  });

  $('btn-sel-quote').addEventListener('click', attachQuoteToContext);
  $('btn-clear-quote').addEventListener('click', clearAttachedQuote);
  $('btn-sel-ai').addEventListener('click', (e) => {
    e.stopPropagation();
    $('sel-note-box').classList.add('hidden');
    const aiBox = $('sel-ai-box');
    const nowHidden = aiBox.classList.toggle('hidden');
    if (!nowHidden) {
      const tbRect = selToolbar.getBoundingClientRect();
      const clampedTop = Math.max(52, Math.min(tbRect.top, window.innerHeight - tbRect.height - 8));
      const clampedLeft = Math.max(8, Math.min(tbRect.left, window.innerWidth - tbRect.width - 8));
      selToolbar.style.top = `${clampedTop}px`;
      selToolbar.style.left = `${clampedLeft}px`;
      ($('input-sel-prompt') as HTMLInputElement).focus();
    }
  });
  $('btn-sel-note').addEventListener('click', (e) => {
    e.stopPropagation();
    $('sel-ai-box').classList.add('hidden');
    const noteBox = $('sel-note-box');
    const nowHidden = noteBox.classList.toggle('hidden');
    if (!nowHidden) {
      const tbRect = selToolbar.getBoundingClientRect();
      const clampedTop = Math.max(52, Math.min(tbRect.top, window.innerHeight - tbRect.height - 8));
      const clampedLeft = Math.max(8, Math.min(tbRect.left, window.innerWidth - tbRect.width - 8));
      selToolbar.style.top = `${clampedTop}px`;
      selToolbar.style.left = `${clampedLeft}px`;
      ($('input-sel-note') as HTMLInputElement).focus();
    }
  });
  $('btn-sel-note-save').addEventListener('click', saveSelectionNote);
  $('input-sel-note').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') saveSelectionNote();
  });

  document.querySelectorAll<HTMLButtonElement>('.sel-chip').forEach((chip) => {
    chip.addEventListener('click', () => sendEditPromptToAi(chip.dataset.prompt || ''));
  });
  $('btn-sel-send').addEventListener('click', () =>
    sendEditPromptToAi(($('input-sel-prompt') as HTMLInputElement).value),
  );
  $('input-sel-prompt').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') sendEditPromptToAi(($('input-sel-prompt') as HTMLInputElement).value);
  });
}

// --- Host Bridge Lifecycle (Register handlers BEFORE app.connect) ---

function syncHostContext(ctx: any) {
  if (!ctx) return;
  if (ctx.theme) {
    state.hostTheme = ctx.theme === 'dark' ? 'dark' : 'light';
    applyDocumentTheme(ctx.theme);
  }
  if (ctx.styles?.variables) {
    applyHostStyleVariables(ctx.styles.variables);
  }
  applyThemeAndTypography();
}

app.ontoolinput = () => {
  // Handled smoothly on toolresult / bootstrap
};

app.ontoolresult = async (result: any) => {
  const sc = result?.structuredContent;
  if (!sc) return;
  if (sc.prefs) state.prefs = { ...DEFAULT_PREFS, ...sc.prefs };
  if (sc.folders) state.folders = sc.folders;
  if (sc.activeFolder !== undefined) state.activeFolder = sc.activeFolder;
  applyThemeAndTypography();
  renderFolders();

  if (sc.activeMeta?.filePath) {
    await openNovelFile(sc.activeMeta.filePath, sc.activeMeta.chapterIndex, { forceReload: true });
    if (sc.highlightText && !state.isWriting) {
      requestAnimationFrame(() => scrollToAndFlashText(sc.highlightText));
    }
  }
};

app.onhostcontextchanged = (ctx: any) => {
  syncHostContext(ctx);
};

async function init() {
  setupDomListeners();
  updateDrawerLayout();

  await app.connect();
  const ctx = app.getHostContext();
  syncHostContext(ctx);

  const caps = app.getHostCapabilities() as Record<string, unknown> | undefined;
  state.canMessage = Boolean(caps?.message);
  state.canUpdateContext = Boolean(caps?.updateModelContext);

  await bootstrap();
  startPoller();
}

window.addEventListener('error', (event) => {
  showToast(`界面错误: ${event.message || '未知异常'}`);
});

window.addEventListener('unhandledrejection', (event) => {
  const reason = (event.reason as Error)?.message || String(event.reason || '异步异常');
  showToast(`操作异常: ${reason}`);
});

init().catch((err) => {
  showToast(`连接阅读器宿主失败: ${err?.message || err}`);
});
