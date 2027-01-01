import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';

export const DEFAULT_PREFS = {
  themeMode: 'auto',      // 'auto' | 'light' | 'dark'
  visualStyle: 'native',  // 'native' | 'paper' | 'sage' | 'oled'
  edgeArt: true,          // subtle stage border frame & corner line-art vignette
  fontFamily: 'serif',    // 'serif' | 'sans'
  fontSize: 17,
  lineHeight: 1.85,
  paragraphSpacing: 0.85,
  paragraphIndent: true,
  contentWidth: 740,
  editMode: 'review',     // 'review' | 'direct'
};

const MAX_HISTORY_SNAPSHOTS = 20;

export function normalizePathKey(filePath) {
  const resolved = path.resolve(filePath);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

/**
 * Checks whether targetPath equals dirPath or resides inside dirPath without prefix collisions.
 */
export function isPathInsideDir(targetPath, dirPath) {
  const tKey = normalizePathKey(targetPath);
  const dKey = normalizePathKey(dirPath);
  if (tKey === dKey) return true;
  const prefix = dKey.endsWith(path.sep) ? dKey : `${dKey}${path.sep}`;
  return tKey.startsWith(prefix);
}

function hashFileKey(filePath) {
  return crypto.createHash('sha256').update(normalizePathKey(filePath)).digest('hex').slice(0, 24);
}

function writeJsonAtomic(filePath, data) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  try {
    fs.renameSync(tmpPath, filePath);
  } catch {
    fs.copyFileSync(tmpPath, filePath);
    try {
      fs.unlinkSync(tmpPath);
    } catch {
      // Ignore temp cleanup failure
    }
  }
}

function readJsonSafe(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

/**
 * Persistent state store backed by --data-dir (${PLUGIN_DATA}).
 * Holds bookshelf folders, active file, reading progress, preferences,
 * pending review edits, direct-write highlights, unsaved drafts, and undo/redo history.
 */
export class NovelStore {
  constructor(dataDir) {
    this.dataDir = dataDir || path.join(os.homedir(), '.gemini', 'config', 'plugin-data', 'novel-reader');
    this.statePath = path.join(this.dataDir, 'state.json');
    this.draftsDir = path.join(this.dataDir, 'drafts');
    this.historyDir = path.join(this.dataDir, 'history');
    fs.mkdirSync(this.dataDir, { recursive: true });
    fs.mkdirSync(this.draftsDir, { recursive: true });
    fs.mkdirSync(this.historyDir, { recursive: true });

    this.stateVersion = Date.now();
    this.state = this._loadState();
  }

  _loadState() {
    const loaded = readJsonSafe(this.statePath, {});
    return {
      folders: Array.isArray(loaded.folders) ? loaded.folders : [],
      activeFolder: typeof loaded.activeFolder === 'string' ? loaded.activeFolder : null,
      activeFile: typeof loaded.activeFile === 'string' ? loaded.activeFile : null,
      recentFiles: Array.isArray(loaded.recentFiles) ? loaded.recentFiles : [],
      progress: loaded.progress && typeof loaded.progress === 'object' ? loaded.progress : {},
      prefs: { ...DEFAULT_PREFS, ...(loaded.prefs && typeof loaded.prefs === 'object' ? loaded.prefs : {}) },
      pendingEdits: Array.isArray(loaded.pendingEdits) ? loaded.pendingEdits : [],
      recentHighlights: loaded.recentHighlights && typeof loaded.recentHighlights === 'object' ? loaded.recentHighlights : {},
      notes: loaded.notes && typeof loaded.notes === 'object' ? loaded.notes : {},
      openTabs: Array.isArray(loaded.openTabs) ? loaded.openTabs : [],
      activeTabId: typeof loaded.activeTabId === 'string' ? loaded.activeTabId : null,
      openBooks: Array.isArray(loaded.openBooks) ? loaded.openBooks : [],
      activeBookId: typeof loaded.activeBookId === 'string' ? loaded.activeBookId : null,
      expandedDirs: loaded.expandedDirs && typeof loaded.expandedDirs === 'object' ? loaded.expandedDirs : {},
    };
  }

  _persist(bumpVersion = true) {
    if (bumpVersion) {
      this.stateVersion += 1;
    }
    writeJsonAtomic(this.statePath, this.state);
  }

  getStateVersion() {
    return this.stateVersion;
  }

  getSummary() {
    return {
      stateVersion: this.stateVersion,
      folders: this.state.folders,
      activeFolder: this.state.activeFolder,
      activeFile: this.state.activeFile,
      recentFiles: this.state.recentFiles,
      prefs: this.state.prefs,
      progress: this.state.progress,
      pendingEdits: this.state.pendingEdits,
      recentHighlights: this.state.recentHighlights,
      openTabs: this.state.openTabs,
      activeTabId: this.state.activeTabId,
      openBooks: this.state.openBooks,
      activeBookId: this.state.activeBookId,
      expandedDirs: this.state.expandedDirs,
    };
  }

  addOrActivateFolder(folderPath) {
    const resolved = path.resolve(folderPath);
    const key = normalizePathKey(resolved);
    const now = Date.now();
    const existing = this.state.folders.find((f) => normalizePathKey(f.path) === key);
    if (existing) {
      existing.path = resolved;
      existing.name = path.basename(resolved) || resolved;
      existing.lastOpenedAt = now;
    } else {
      this.state.folders.unshift({
        path: resolved,
        name: path.basename(resolved) || resolved,
        addedAt: now,
        lastOpenedAt: now,
      });
    }
    this.state.folders.sort((a, b) => (b.lastOpenedAt || 0) - (a.lastOpenedAt || 0));
    this.state.activeFolder = resolved;
    this._persist();
    return resolved;
  }

  removeFolder(folderPath) {
    const key = normalizePathKey(folderPath);
    this.state.folders = this.state.folders.filter((f) => normalizePathKey(f.path) !== key);
    if (this.state.expandedDirs && key in this.state.expandedDirs) {
      delete this.state.expandedDirs[key];
    }
    if (Array.isArray(this.state.openBooks)) {
      this.state.openBooks = this.state.openBooks.filter(
        (b) => normalizePathKey(b.folderPath || '') !== key,
      );
      if (this.state.activeBookId && !this.state.openBooks.some((b) => b.id === this.state.activeBookId)) {
        this.state.activeBookId = this.state.openBooks[0]?.id || null;
      }
    }
    if (this.state.activeFolder && normalizePathKey(this.state.activeFolder) === key) {
      this.state.activeFolder = this.state.folders[0]?.path || null;
    }
    if (this.state.activeFile && isPathInsideDir(this.state.activeFile, folderPath)) {
      this.state.activeFile = null;
    }
    this._persist();
  }

  setActiveFile(filePath, parentFolderPath) {
    const resolved = path.resolve(filePath);
    this.state.activeFile = resolved;
    let resolvedFolder = parentFolderPath ? path.resolve(parentFolderPath) : path.dirname(resolved);
    if (parentFolderPath) {
      const key = normalizePathKey(resolvedFolder);
      const existing = this.state.folders.find((f) => normalizePathKey(f.path) === key);
      if (existing) {
        existing.lastOpenedAt = Date.now();
      }
      this.state.activeFolder = resolvedFolder;
    }

    const fileKey = normalizePathKey(resolved);
    const filtered = (this.state.recentFiles || []).filter(
      (item) => normalizePathKey(item.path) !== fileKey,
    );
    filtered.unshift({
      path: resolved,
      name: path.basename(resolved),
      folderPath: resolvedFolder,
      openedAt: Date.now(),
    });
    this.state.recentFiles = filtered.slice(0, 15);
    this._persist();
  }

  updatePrefs(partialPrefs) {
    if (!partialPrefs || typeof partialPrefs !== 'object') return this.state.prefs;
    const next = { ...this.state.prefs };
    if (partialPrefs.themeMode === 'auto' || partialPrefs.themeMode === 'light' || partialPrefs.themeMode === 'dark') {
      next.themeMode = partialPrefs.themeMode;
    }
    if (
      partialPrefs.visualStyle === 'paper' ||
      partialPrefs.visualStyle === 'sage' ||
      partialPrefs.visualStyle === 'oled' ||
      partialPrefs.visualStyle === 'native'
    ) {
      next.visualStyle = partialPrefs.visualStyle;
    }
    if (typeof partialPrefs.edgeArt === 'boolean') {
      next.edgeArt = partialPrefs.edgeArt;
    }
    if (partialPrefs.fontFamily === 'serif' || partialPrefs.fontFamily === 'sans') {
      next.fontFamily = partialPrefs.fontFamily;
    }
    if (typeof partialPrefs.fontSize === 'number' && Number.isFinite(partialPrefs.fontSize)) {
      next.fontSize = Math.min(26, Math.max(13, Math.round(partialPrefs.fontSize)));
    }
    if (typeof partialPrefs.lineHeight === 'number' && Number.isFinite(partialPrefs.lineHeight)) {
      next.lineHeight = Math.min(2.4, Math.max(1.4, Number(partialPrefs.lineHeight.toFixed(2))));
    }
    if (typeof partialPrefs.paragraphSpacing === 'number' && Number.isFinite(partialPrefs.paragraphSpacing)) {
      next.paragraphSpacing = Math.min(2.0, Math.max(0.2, Number(partialPrefs.paragraphSpacing.toFixed(2))));
    }
    if (typeof partialPrefs.paragraphIndent === 'boolean') {
      next.paragraphIndent = partialPrefs.paragraphIndent;
    }
    if (typeof partialPrefs.contentWidth === 'number' && Number.isFinite(partialPrefs.contentWidth)) {
      next.contentWidth = Math.min(1000, Math.max(520, Math.round(partialPrefs.contentWidth)));
    }
    if (partialPrefs.editMode === 'review' || partialPrefs.editMode === 'direct') {
      next.editMode = partialPrefs.editMode;
    }
    this.state.prefs = next;
    this._persist();
    return this.state.prefs;
  }

  getProgress(filePath) {
    if (!filePath) return { chapterIndex: 0, scrollRatio: 0 };
    const key = normalizePathKey(filePath);
    return this.state.progress[key] || { chapterIndex: 0, scrollRatio: 0 };
  }

  saveProgress(filePath, chapterIndex, scrollRatio) {
    if (!filePath) return;
    const key = normalizePathKey(filePath);
    this.state.progress[key] = {
      chapterIndex: Math.max(0, Math.floor(Number(chapterIndex) || 0)),
      scrollRatio: Math.min(1, Math.max(0, Number(scrollRatio) || 0)),
      updatedAt: Date.now(),
    };
    // Progress saves shouldn't trigger content reload loops in polling
    this._persist(false);
  }

  saveTabs(openTabs, activeTabId) {
    if (!Array.isArray(openTabs)) return;
    const sanitized = openTabs
      .filter((t) => t && typeof t.filePath === 'string' && t.filePath.trim())
      .slice(0, 15)
      .map((t) => ({
        id: String(t.id || crypto.randomUUID()),
        filePath: path.resolve(t.filePath),
        fileName: String(t.fileName || path.basename(t.filePath)),
        chapterIndex: Math.max(0, Math.floor(Number(t.chapterIndex) || 0)),
        chapterTitle: String(t.chapterTitle || ''),
        scrollRatio: Math.min(1, Math.max(0, Number(t.scrollRatio) || 0)),
      }));
    this.state.openTabs = sanitized;
    this.state.activeTabId = typeof activeTabId === 'string' ? activeTabId : null;
    this._persist(false);
  }

  saveBooks(openBooks, activeBookId) {
    if (!Array.isArray(openBooks)) return;
    const sanitizedBooks = openBooks
      .filter((b) => b && typeof b.folderPath === 'string' && b.folderPath.trim())
      .slice(0, 12)
      .map((b) => {
        const resolvedFolder = path.resolve(b.folderPath);
        const bookTabs = Array.isArray(b.openTabs)
          ? b.openTabs
              .filter((t) => t && typeof t.filePath === 'string' && t.filePath.trim())
              .slice(0, 15)
              .map((t) => ({
                id: String(t.id || crypto.randomUUID()),
                filePath: path.resolve(t.filePath),
                fileName: String(t.fileName || path.basename(t.filePath)),
                chapterIndex: Math.max(0, Math.floor(Number(t.chapterIndex) || 0)),
                chapterTitle: String(t.chapterTitle || ''),
                scrollRatio: Math.min(1, Math.max(0, Number(t.scrollRatio) || 0)),
              }))
          : [];
        return {
          id: String(b.id || normalizePathKey(resolvedFolder)),
          folderPath: resolvedFolder,
          name: String(b.name || path.basename(resolvedFolder) || resolvedFolder),
          activeFile: typeof b.activeFile === 'string' && b.activeFile.trim() ? path.resolve(b.activeFile) : null,
          activeChapterIndex: Math.max(0, Math.floor(Number(b.activeChapterIndex) || 0)),
          openTabs: bookTabs,
          activeTabId:
            typeof b.activeTabId === 'string' && bookTabs.some((t) => t.id === b.activeTabId)
              ? b.activeTabId
              : bookTabs[0]?.id || null,
        };
      });
    this.state.openBooks = sanitizedBooks;
    this.state.activeBookId =
      typeof activeBookId === 'string' && sanitizedBooks.some((b) => b.id === activeBookId)
        ? activeBookId
        : sanitizedBooks[0]?.id || null;
    this._persist(false);
  }

  saveExpandedDirs(folderPath, dirs) {
    if (!folderPath || !Array.isArray(dirs)) return;
    const key = normalizePathKey(folderPath);
    const cleaned = Array.from(
      new Set(
        dirs
          .filter((d) => typeof d === 'string' && d.trim())
          .map((d) => d.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')),
      ),
    ).slice(0, 500);
    if (!this.state.expandedDirs || typeof this.state.expandedDirs !== 'object') {
      this.state.expandedDirs = {};
    }
    this.state.expandedDirs[key] = cleaned;
    this._persist(false);
  }

  // --- Pending Review Edits ---

  getPendingEdits(filePath) {
    if (!filePath) return this.state.pendingEdits;
    const key = normalizePathKey(filePath);
    return this.state.pendingEdits.filter((e) => normalizePathKey(e.filePath) === key);
  }

  addPendingEdit({ filePath, targetText, replacementText, reason, occurrence }) {
    const edit = {
      id: crypto.randomUUID(),
      filePath: path.resolve(filePath),
      targetText,
      replacementText,
      reason: reason || '',
      occurrence: occurrence ?? 1,
      createdAt: Date.now(),
    };
    this.state.pendingEdits.push(edit);
    this._persist();
    return edit;
  }

  removePendingEdit(editId) {
    const before = this.state.pendingEdits.length;
    this.state.pendingEdits = this.state.pendingEdits.filter((e) => e.id !== editId);
    if (this.state.pendingEdits.length !== before) {
      this._persist();
    }
  }

  clearPendingEdits(filePath) {
    if (!filePath) {
      this.state.pendingEdits = [];
    } else {
      const key = normalizePathKey(filePath);
      this.state.pendingEdits = this.state.pendingEdits.filter((e) => normalizePathKey(e.filePath) !== key);
    }
    this._persist();
  }

  // --- Direct-Write Highlights ---

  getRecentHighlights(filePath) {
    if (!filePath) return [];
    const key = normalizePathKey(filePath);
    return Array.isArray(this.state.recentHighlights[key]) ? this.state.recentHighlights[key] : [];
  }

  addRecentHighlight(filePath, { targetText, replacementText, reason }) {
    const key = normalizePathKey(filePath);
    const list = Array.isArray(this.state.recentHighlights[key]) ? this.state.recentHighlights[key] : [];
    const item = {
      id: crypto.randomUUID(),
      targetText,
      replacementText,
      reason: reason || '',
      appliedAt: Date.now(),
    };
    list.push(item);
    // Keep at most 12 recent highlights per file
    this.state.recentHighlights[key] = list.slice(-12);
    this._persist();
    return item;
  }

  dismissHighlight(filePath, highlightId) {
    const key = normalizePathKey(filePath);
    const list = Array.isArray(this.state.recentHighlights[key]) ? this.state.recentHighlights[key] : [];
    if (highlightId) {
      this.state.recentHighlights[key] = list.filter((h) => h.id !== highlightId);
    } else {
      delete this.state.recentHighlights[key];
    }
    this._persist();
  }

  // --- Drafts (staged edits not yet written to disk) ---

  getDraft(filePath) {
    if (!filePath) return null;
    const p = path.join(this.draftsDir, `${hashFileKey(filePath)}.json`);
    return readJsonSafe(p, null);
  }

  saveDraft(filePath, { content, encoding, eol, baseMtimeMs }) {
    const p = path.join(this.draftsDir, `${hashFileKey(filePath)}.json`);
    writeJsonAtomic(p, {
      filePath: path.resolve(filePath),
      content,
      encoding,
      eol,
      baseMtimeMs,
      updatedAt: Date.now(),
    });
    this.stateVersion += 1;
  }

  clearDraft(filePath) {
    if (!filePath) return;
    const p = path.join(this.draftsDir, `${hashFileKey(filePath)}.json`);
    if (fs.existsSync(p)) {
      fs.unlinkSync(p);
      this.stateVersion += 1;
    }
  }

  hasDraft(filePath) {
    if (!filePath) return false;
    const p = path.join(this.draftsDir, `${hashFileKey(filePath)}.json`);
    return fs.existsSync(p);
  }

  // --- Undo / Redo Stacks ---

  _getHistoryPath(filePath) {
    return path.join(this.historyDir, `${hashFileKey(filePath)}.json`);
  }

  getHistoryCounts(filePath) {
    if (!filePath) return { canUndo: false, canRedo: false };
    const hist = readJsonSafe(this._getHistoryPath(filePath), { past: [], future: [] });
    return {
      canUndo: Array.isArray(hist.past) && hist.past.length > 0,
      canRedo: Array.isArray(hist.future) && hist.future.length > 0,
    };
  }

  pushUndoSnapshot(filePath, { content, encoding, eol }) {
    const hp = this._getHistoryPath(filePath);
    const hist = readJsonSafe(hp, { filePath: path.resolve(filePath), past: [], future: [] });
    hist.past.push({ content, encoding, eol, savedAt: Date.now() });
    if (hist.past.length > MAX_HISTORY_SNAPSHOTS) {
      hist.past = hist.past.slice(-MAX_HISTORY_SNAPSHOTS);
    }
    hist.future = [];
    writeJsonAtomic(hp, hist);
    this.stateVersion += 1;
  }

  popUndo(filePath, currentSnapshot) {
    const hp = this._getHistoryPath(filePath);
    const hist = readJsonSafe(hp, { filePath: path.resolve(filePath), past: [], future: [] });
    if (!hist.past.length) return null;
    const prev = hist.past.pop();
    hist.future.push({ ...currentSnapshot, savedAt: Date.now() });
    if (hist.future.length > MAX_HISTORY_SNAPSHOTS) {
      hist.future = hist.future.slice(-MAX_HISTORY_SNAPSHOTS);
    }
    writeJsonAtomic(hp, hist);
    this.stateVersion += 1;
    return prev;
  }

  popRedo(filePath, currentSnapshot) {
    const hp = this._getHistoryPath(filePath);
    const hist = readJsonSafe(hp, { filePath: path.resolve(filePath), past: [], future: [] });
    if (!hist.future.length) return null;
    const next = hist.future.pop();
    hist.past.push({ ...currentSnapshot, savedAt: Date.now() });
    if (hist.past.length > MAX_HISTORY_SNAPSHOTS) {
      hist.past = hist.past.slice(-MAX_HISTORY_SNAPSHOTS);
    }
    writeJsonAtomic(hp, hist);
    this.stateVersion += 1;
    return next;
  }

  // --- Bookmarks & Notes ---

  getNotes(filePath) {
    if (!filePath) return [];
    const key = normalizePathKey(filePath);
    return Array.isArray(this.state.notes[key]) ? this.state.notes[key] : [];
  }

  addNote(filePath, { chapterIndex, chapterTitle, quote, note }) {
    const key = normalizePathKey(filePath);
    const list = Array.isArray(this.state.notes[key]) ? this.state.notes[key] : [];
    const item = {
      id: crypto.randomUUID(),
      chapterIndex: Math.max(0, Math.floor(Number(chapterIndex) || 0)),
      chapterTitle: chapterTitle || '',
      quote: quote || '',
      note: note || '',
      createdAt: Date.now(),
    };
    list.unshift(item);
    this.state.notes[key] = list.slice(0, 100);
    this._persist();
    return item;
  }

  removeNote(filePath, noteId) {
    const key = normalizePathKey(filePath);
    const list = Array.isArray(this.state.notes[key]) ? this.state.notes[key] : [];
    const next = list.filter((n) => n.id !== noteId);
    if (next.length !== list.length) {
      this.state.notes[key] = next;
      this._persist();
    }
  }

  clearNotes(filePath) {
    const key = normalizePathKey(filePath);
    if (this.state.notes[key]) {
      delete this.state.notes[key];
      this._persist();
    }
  }
}
