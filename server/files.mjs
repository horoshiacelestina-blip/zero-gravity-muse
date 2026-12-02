import fs from 'node:fs';
import path from 'node:path';
import iconv from 'iconv-lite';
import { diffChars, diffWordsWithSpace } from 'diff';

const SUPPORTED_EXTS = new Set(['.txt', '.md']);
const IGNORED_DIRS = new Set([
  '.git',
  '.svn',
  'node_modules',
  '$RECYCLE.BIN',
  'System Volume Information',
]);
const MAX_SCAN_DEPTH = 6;
const MAX_SCAN_FILES = 5000;

const zhCollator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' });

const CN_DIGIT = {
  零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4,
  五: 5, 六: 6, 七: 7, 八: 8, 九: 9,
};
const CN_UNIT = { 十: 10, 百: 100, 千: 1000, 万: 10000 };

function chineseNumeralToInt(str) {
  if (/^\d+$/.test(str)) return Number.parseInt(str, 10);
  let total = 0;
  let section = 0;
  let current = 0;
  for (const ch of str) {
    if (ch in CN_DIGIT) {
      current = CN_DIGIT[ch];
    } else if (ch in CN_UNIT) {
      const unit = CN_UNIT[ch];
      if (unit === 10000) {
        section = (section + current) * unit;
        total += section;
        section = 0;
      } else {
        const val = current === 0 && unit === 10 ? 1 : current;
        section += val * unit;
      }
      current = 0;
    } else {
      return null;
    }
  }
  return total + section + current;
}

function sortKeyForName(name) {
  return name.replace(/第([零〇一二两三四五六七八九十百千万0-9]+)([章节回卷集部篇])/g, (_, num, unit) => {
    const parsed = chineseNumeralToInt(num);
    if (parsed === null || !Number.isFinite(parsed)) return `第${num}${unit}`;
    return `第${String(parsed).padStart(7, '0')}${unit}`;
  });
}

export function naturalCompare(a, b) {
  return zhCollator.compare(sortKeyForName(a), sortKeyForName(b));
}

/**
 * Recursively scans a folder for .txt and .md files.
 * Returns a pruned directory tree plus a flat file list in natural reading order.
 */
export async function scanNovelFolder(folderPath) {
  const rootPath = path.resolve(folderPath);
  const stat = await fs.promises.stat(rootPath);
  if (!stat.isDirectory()) {
    throw new Error(`路径不是文件夹: ${rootPath}`);
  }

  const flatFiles = [];
  let truncated = false;

  async function walk(dirPath, relPrefix, depth) {
    if (depth > MAX_SCAN_DEPTH || flatFiles.length >= MAX_SCAN_FILES) {
      truncated = flatFiles.length >= MAX_SCAN_FILES;
      return [];
    }

    let entries;
    try {
      entries = await fs.promises.readdir(dirPath, { withFileTypes: true });
    } catch {
      return [];
    }

    const dirs = [];
    const files = [];

    for (const entry of entries) {
      if (entry.name.startsWith('.') && entry.name !== '.md') continue;
      if (entry.isDirectory()) {
        if (!IGNORED_DIRS.has(entry.name)) {
          dirs.push(entry);
        }
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        if (SUPPORTED_EXTS.has(ext)) {
          files.push(entry);
        }
      }
    }

    dirs.sort((a, b) => naturalCompare(a.name, b.name));
    files.sort((a, b) => naturalCompare(a.name, b.name));

    const nodes = [];

    for (const dir of dirs) {
      if (flatFiles.length >= MAX_SCAN_FILES) {
        truncated = true;
        break;
      }
      const full = path.join(dirPath, dir.name);
      const rel = relPrefix ? `${relPrefix}/${dir.name}` : dir.name;
      const children = await walk(full, rel, depth + 1);
      if (children.length > 0) {
        nodes.push({
          kind: 'dir',
          name: dir.name,
          relativePath: rel,
          path: full,
          children,
        });
      }
    }

    for (const file of files) {
      if (flatFiles.length >= MAX_SCAN_FILES) {
        truncated = true;
        break;
      }
      const full = path.join(dirPath, file.name);
      const rel = relPrefix ? `${relPrefix}/${file.name}` : file.name;
      let fileStat;
      try {
        fileStat = await fs.promises.stat(full);
      } catch {
        continue;
      }
      const node = {
        kind: 'file',
        name: file.name,
        relativePath: rel,
        path: full,
        ext: path.extname(file.name).toLowerCase(),
        size: fileStat.size,
        mtimeMs: fileStat.mtimeMs,
      };
      nodes.push(node);
      flatFiles.push(node);
    }

    return nodes;
  }

  const children = await walk(rootPath, '', 0);
  return {
    root: {
      kind: 'dir',
      name: path.basename(rootPath) || rootPath,
      relativePath: '',
      path: rootPath,
      children,
    },
    flatFiles,
    truncated,
  };
}

/**
 * Reads a .txt / .md file, auto-detecting UTF-8 (with or without BOM), UTF-16LE, or GB18030/GBK.
 * Normalizes line endings internally to \n while recording original EOL and encoding for lossless writes.
 */
export async function readNovelFile(filePath) {
  const resolved = path.resolve(filePath);
  const ext = path.extname(resolved).toLowerCase();
  if (!SUPPORTED_EXTS.has(ext)) {
    throw new Error(`仅支持 .txt 和 .md 文件: ${resolved}`);
  }

  const [stat, buf] = await Promise.all([
    fs.promises.stat(resolved),
    fs.promises.readFile(resolved),
  ]);

  let encoding = 'utf8';
  let rawText;

  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    encoding = 'utf8-bom';
    rawText = buf.subarray(3).toString('utf8');
  } else if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    encoding = 'utf16le';
    rawText = buf.subarray(2).toString('utf16le');
  } else {
    try {
      rawText = new TextDecoder('utf-8', { fatal: true }).decode(buf);
      encoding = 'utf8';
    } catch {
      rawText = iconv.decode(buf, 'gb18030');
      encoding = 'gb18030';
    }
  }

  const crlfMatches = rawText.match(/\r\n/g)?.length || 0;
  const lfMatches = rawText.match(/(?<!\r)\n/g)?.length || 0;
  const eol = crlfMatches >= lfMatches && crlfMatches > 0 ? '\r\n' : '\n';
  const content = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  return {
    path: resolved,
    name: path.basename(resolved),
    ext,
    encoding,
    eol,
    size: stat.size,
    mtimeMs: stat.mtimeMs,
    content,
  };
}

/**
 * Writes content back to disk preserving original encoding and line endings atomically.
 */
export async function writeNovelFile(filePath, content, encoding = 'utf8', eol = '\n') {
  const resolved = path.resolve(filePath);
  const normalized = content.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const finalStr = eol === '\r\n' ? normalized.replace(/\n/g, '\r\n') : normalized;

  let buf;
  if (encoding === 'utf8-bom') {
    buf = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(finalStr, 'utf8')]);
  } else if (encoding === 'utf16le') {
    buf = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(finalStr, 'utf16le')]);
  } else if (encoding === 'gb18030') {
    buf = iconv.encode(finalStr, 'gb18030');
  } else {
    buf = Buffer.from(finalStr, 'utf8');
  }

  const tmpPath = `${resolved}.${process.pid}.${Date.now()}.tmp`;
  await fs.promises.writeFile(tmpPath, buf);
  try {
    await fs.promises.rename(tmpPath, resolved);
  } catch {
    await fs.promises.writeFile(resolved, buf);
    await fs.promises.unlink(tmpPath).catch(() => {});
  }

  const stat = await fs.promises.stat(resolved);
  return { mtimeMs: stat.mtimeMs, size: stat.size };
}

const TXT_CHAPTER_REGEX =
  /^[ \t]*(?:第[零〇一二两三四五六七八九十百千万0-9]{1,12}[章节回卷集部篇](?:[ \t：:—\-.、].*)?|Chapter[ \t]+\d+(?:[ \t:：.\-].*)?|序[章言幕]?|楔子|引子|尾声|终章|番外(?:[ \t：:\-].*)?|后记)$/i;

const VIRTUAL_PAGE_TARGET_CHARS = 20000;
const VIRTUAL_PAGE_THRESHOLD = 50000;
const MD_SPLIT_THRESHOLD = 15000;

function sliceByParagraphs(content, targetSize) {
  const chapters = [];
  let cursor = 0;
  let part = 1;
  while (cursor < content.length) {
    let end = Math.min(content.length, cursor + targetSize);
    if (end < content.length) {
      const nextBreak = content.indexOf('\n', end);
      const prevBreak = content.lastIndexOf('\n', end);
      if (nextBreak !== -1 && nextBreak - end < 1200) {
        end = nextBreak + 1;
      } else if (prevBreak > cursor + Math.floor(targetSize * 0.5)) {
        end = prevBreak + 1;
      }
    }
    chapters.push({
      index: part - 1,
      title: `第 ${part} 部分`,
      startOffset: cursor,
      endOffset: end,
      charCount: end - cursor,
    });
    cursor = end;
    part += 1;
  }
  return chapters;
}

/**
 * Parses a .txt or .md document into chapters (and markdown headings when single-chapter).
 */
export function parseChapters(content, ext) {
  const isMd = ext === '.md';
  const lines = content.split('\n');
  const lineOffsets = new Array(lines.length);
  let offset = 0;
  for (let i = 0; i < lines.length; i += 1) {
    lineOffsets[i] = offset;
    offset += lines[i].length + 1;
  }

  if (isMd) {
    const headings = [];
    let inFence = false;
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      if (/^\s*```/.test(line)) {
        inFence = !inFence;
        continue;
      }
      if (inFence) continue;
      const m = line.match(/^(#{1,3})\s+(.+?)\s*#*$/);
      if (m) {
        headings.push({
          level: m[1].length,
          title: m[2].trim(),
          offset: lineOffsets[i],
          line: i,
        });
      }
    }

    const topHeadings = headings.filter((h) => h.level <= 2);
    if (topHeadings.length >= 2 && content.length > MD_SPLIT_THRESHOLD) {
      const chapters = [];
      if (topHeadings[0].offset > 30) {
        chapters.push({
          index: 0,
          title: '前言',
          startOffset: 0,
          endOffset: topHeadings[0].offset,
          charCount: topHeadings[0].offset,
        });
      }
      for (let i = 0; i < topHeadings.length; i += 1) {
        const start = topHeadings[i].offset;
        const end = i + 1 < topHeadings.length ? topHeadings[i + 1].offset : content.length;
        chapters.push({
          index: chapters.length,
          title: topHeadings[i].title,
          startOffset: start,
          endOffset: end,
          charCount: end - start,
        });
      }
      return { chapters, tocHeadings: [] };
    }

    if (topHeadings.length < 2 && content.length > VIRTUAL_PAGE_THRESHOLD) {
      return { chapters: sliceByParagraphs(content, VIRTUAL_PAGE_TARGET_CHARS), tocHeadings: headings };
    }

    return {
      chapters: [
        {
          index: 0,
          title: headings[0]?.title || '全文',
          startOffset: 0,
          endOffset: content.length,
          charCount: content.length,
        },
      ],
      tocHeadings: headings,
    };
  }

  // .txt chapter detection
  const matches = [];
  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (!trimmed || trimmed.length > 80) continue;
    if (TXT_CHAPTER_REGEX.test(trimmed)) {
      matches.push({
        title: trimmed,
        offset: lineOffsets[i],
      });
    }
  }

  if (matches.length >= 2) {
    const chapters = [];
    if (matches[0].offset > 30 && content.slice(0, matches[0].offset).trim().length > 0) {
      chapters.push({
        index: 0,
        title: '序 / 前言',
        startOffset: 0,
        endOffset: matches[0].offset,
        charCount: matches[0].offset,
      });
    }
    for (let i = 0; i < matches.length; i += 1) {
      const start = matches[i].offset;
      const end = i + 1 < matches.length ? matches[i + 1].offset : content.length;
      chapters.push({
        index: chapters.length,
        title: matches[i].title,
        startOffset: start,
        endOffset: end,
        charCount: end - start,
      });
    }
    return { chapters, tocHeadings: [] };
  }

  if (content.length > VIRTUAL_PAGE_THRESHOLD) {
    return { chapters: sliceByParagraphs(content, VIRTUAL_PAGE_TARGET_CHARS), tocHeadings: [] };
  }

  return {
    chapters: [
      {
        index: 0,
        title: '全文',
        startOffset: 0,
        endOffset: content.length,
        charCount: content.length,
      },
    ],
    tocHeadings: [],
  };
}

/**
 * Locates targetText inside content. Tries exact match first, then whitespace-normalized mapping.
 */
export function locatePassage(content, targetText, occurrence = 1) {
  if (!targetText) {
    return { found: false, matchCount: 0, ambiguous: false, start: -1, end: -1 };
  }

  const normalizedTarget = targetText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  const exactPositions = [];
  let idx = content.indexOf(normalizedTarget);
  while (idx !== -1) {
    exactPositions.push(idx);
    idx = content.indexOf(normalizedTarget, idx + Math.max(1, normalizedTarget.length));
  }

  if (exactPositions.length > 0) {
    const occIndex = Math.min(Math.max(1, occurrence), exactPositions.length) - 1;
    const start = exactPositions[occIndex];
    return {
      found: true,
      matchCount: exactPositions.length,
      ambiguous: exactPositions.length > 1,
      start,
      end: start + normalizedTarget.length,
    };
  }

  // Fallback: collapse runs of whitespace while mapping normalized indices back to original offsets
  const normChars = [];
  const origIndices = [];
  let prevSpace = false;
  for (let i = 0; i < content.length; i += 1) {
    const ch = content[i];
    if (/\s/.test(ch)) {
      if (!prevSpace && normChars.length > 0) {
        normChars.push(' ');
        origIndices.push(i);
        prevSpace = true;
      }
    } else {
      normChars.push(ch);
      origIndices.push(i);
      prevSpace = false;
    }
  }
  const normHaystack = normChars.join('');
  const normNeedle = normalizedTarget.replace(/\s+/g, ' ').trim();
  if (!normNeedle) {
    return { found: false, matchCount: 0, ambiguous: false, start: -1, end: -1 };
  }

  const normPositions = [];
  let nIdx = normHaystack.indexOf(normNeedle);
  while (nIdx !== -1) {
    normPositions.push(nIdx);
    nIdx = normHaystack.indexOf(normNeedle, nIdx + Math.max(1, normNeedle.length));
  }

  if (normPositions.length === 0) {
    return { found: false, matchCount: 0, ambiguous: false, start: -1, end: -1 };
  }

  const occIndex = Math.min(Math.max(1, occurrence), normPositions.length) - 1;
  const nStart = normPositions[occIndex];
  const nEnd = nStart + normNeedle.length - 1;
  const start = origIndices[nStart];
  const end = origIndices[nEnd] + 1;

  return {
    found: true,
    matchCount: normPositions.length,
    ambiguous: normPositions.length > 1,
    start,
    end,
  };
}

/**
 * Computes compact inline diff segments for UI rendering.
 */
export function computeInlineDiff(oldText, newText) {
  const totalLen = (oldText?.length || 0) + (newText?.length || 0);
  const parts = totalLen > 4000
    ? diffWordsWithSpace(oldText, newText)
    : diffChars(oldText, newText);

  return parts.map((p) => ({
    type: p.added ? 'add' : p.removed ? 'del' : 'equal',
    value: p.value,
  }));
}

/**
 * Searches across all .txt / .md files in a folder (or fallback single file)
 * with UTF-8/GB18030 auto-decoding and chapter-level location metadata.
 */
export async function searchNovelFolder(
  folderPath,
  query,
  { maxResults = 60, fallbackFile = null } = {},
) {
  const needle = (query || '').trim();
  if (!needle) {
    return { query: '', totalMatches: 0, truncated: false, results: [] };
  }
  const needleLower = needle.toLowerCase();

  let targetFiles = [];
  if (folderPath && fs.existsSync(folderPath)) {
    const scan = await scanNovelFolder(folderPath);
    targetFiles = scan.flatFiles;
  } else if (fallbackFile && fs.existsSync(fallbackFile)) {
    targetFiles = [
      {
        path: path.resolve(fallbackFile),
        name: path.basename(fallbackFile),
        relativePath: path.basename(fallbackFile),
      },
    ];
  }

  const results = [];
  let totalMatches = 0;
  let truncated = false;

  for (const fileInfo of targetFiles) {
    let doc;
    try {
      doc = await readNovelFile(fileInfo.path);
    } catch {
      continue;
    }

    const haystackLower = doc.content.toLowerCase();
    let pos = haystackLower.indexOf(needleLower);
    if (pos === -1) continue;

    const { chapters } = parseChapters(doc.content, doc.ext);
    let fileHits = 0;

    while (pos !== -1) {
      totalMatches += 1;
      if (results.length < maxResults && fileHits < 5) {
        let chIdx = 0;
        for (let i = 0; i < chapters.length; i += 1) {
          if (pos >= chapters[i].startOffset && pos < chapters[i].endOffset) {
            chIdx = i;
            break;
          }
        }
        const beforeStart = Math.max(0, pos - 24);
        const afterEnd = Math.min(doc.content.length, pos + needle.length + 36);
        results.push({
          filePath: doc.path,
          fileName: doc.name,
          relativePath: fileInfo.relativePath || doc.name,
          chapterIndex: chIdx,
          chapterTitle: chapters[chIdx]?.title || '全文',
          before: doc.content.slice(beforeStart, pos).replace(/\s+/g, ' '),
          match: doc.content.slice(pos, pos + needle.length),
          after: doc.content.slice(pos + needle.length, afterEnd).replace(/\s+/g, ' '),
        });
        fileHits += 1;
      } else {
        truncated = true;
      }
      pos = haystackLower.indexOf(needleLower, pos + Math.max(1, needle.length));
    }
  }

  return {
    query: needle,
    totalMatches,
    truncated,
    results,
  };
}
