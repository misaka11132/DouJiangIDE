// SPDX-License-Identifier: GPL-3.0-or-later
export const HISTORY_VERSION = 1;
export const DEFAULT_MAX_BYTES = 262144;
export const DEFAULT_MAX_PER_FILE = 20;
export const DEFAULT_MAX_SINGLE_BYTES = 131072;
export const DEFAULT_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;

export const REASON_LABELS = Object.freeze({
  init: '编辑前',
  auto: '自动快照',
  save: '保存时',
  build: '编译前',
  manual: '手动快照',
  'before-restore': '恢复前备份',
  'crash-recovery': '异常恢复',
});

const VALID_REASONS = new Set(Object.keys(REASON_LABELS));
const enc = new TextEncoder();

export function utf8Bytes(str) {
  return enc.encode(typeof str === 'string' ? str : '').length;
}

function normalizeEntry(raw, fallbackId) {
  if (!raw || typeof raw !== 'object') return null;
  const content = typeof raw.content === 'string' ? raw.content : typeof raw.text === 'string' ? raw.text : null;
  if (content === null) return null;
  const tsVal = Number(raw.ts ?? raw.time ?? raw.createdAt);
  const ts = Number.isFinite(tsVal) && tsVal > 0 ? Math.round(tsVal) : Date.now();
  const reason = VALID_REASONS.has(raw.reason) ? raw.reason : 'auto';
  const id = typeof raw.id === 'string' && raw.id.length && raw.id.length <= 64 ? raw.id : fallbackId;
  const bytes = utf8Bytes(content);
  return { id, ts, reason, bytes, content };
}

function normalizeKey(key) {
  return typeof key === 'string' && key.length > 0 && key.length <= 300 && key.includes('/') ? key : '';
}

function extractRawMap(raw) {
  const map = new Map();
  if (!raw || typeof raw !== 'object') return map;
  let seq = 0;
  const add = (key, item) => {
    const k = normalizeKey(key);
    if (!k) return;
    const entry = normalizeEntry(item, 'hm_' + (++seq).toString(36));
    if (!entry) return;
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(entry);
  };
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (item && typeof item === 'object') add(item.key || item.file, item);
    }
    return map;
  }
  const source =
    raw.files && typeof raw.files === 'object'
      ? raw.files
      : raw.snapshots && typeof raw.snapshots === 'object'
        ? raw.snapshots
        : null;
  if (source) {
    for (const [k, list] of Object.entries(source)) {
      if (!Array.isArray(list)) continue;
      for (const item of list) add(k, item);
    }
  }
  return map;
}

export function createHistory(raw = null, opts = {}) {
  const maxBytes = Number.isFinite(+opts.maxBytes) && +opts.maxBytes > 0 ? Math.round(+opts.maxBytes) : DEFAULT_MAX_BYTES;
  const maxPerFile =
    Number.isFinite(+opts.maxPerFile) && +opts.maxPerFile > 0 ? Math.round(+opts.maxPerFile) : DEFAULT_MAX_PER_FILE;
  const maxSingleBytes =
    Number.isFinite(+opts.maxSingleBytes) && +opts.maxSingleBytes > 0
      ? Math.round(+opts.maxSingleBytes)
      : DEFAULT_MAX_SINGLE_BYTES;
  const maxAgeMs =
    Number.isFinite(+opts.maxAgeMs) && +opts.maxAgeMs >= 0 ? Math.round(+opts.maxAgeMs) : DEFAULT_MAX_AGE_MS;
  const now = typeof opts.now === 'function' ? opts.now : () => Date.now();
  let seq = 0;

  /** @type {Map<string, Array<{id:string, ts:number, reason:string, bytes:number, content:string}>>} */
  const files = extractRawMap(raw);
  for (const [k, list] of files) {
    const filtered = list.filter((e) => e.bytes <= maxSingleBytes);
    filtered.sort((a, b) => b.ts - a.ts);
    if (filtered.length) files.set(k, filtered);
    else files.delete(k);
  }

  function totalBytesOf(map = files) {
    let sum = 0;
    for (const list of map.values()) for (const item of list) sum += item.bytes;
    return sum;
  }

  function totalCountOf(map = files) {
    let n = 0;
    for (const list of map.values()) n += list.length;
    return n;
  }

  function evictToLimit(map, byteLimit, protectId = '') {
    let removed = 0;
    let total = totalBytesOf(map);
    while (total > byteLimit) {
      let victimKey = '';
      let victimIdx = -1;
      let victimTs = Infinity;
      for (const [k, list] of map) {
        for (let i = list.length - 1; i >= 0; i--) {
          const item = list[i];
          if (protectId && item.id === protectId) continue;
          if (item.ts < victimTs) {
            victimTs = item.ts;
            victimKey = k;
            victimIdx = i;
          }
        }
      }
      if (!victimKey) {
        // Only protected entry remains; drop it only if it exceeds the hard total budget alone.
        for (const [k, list] of map) {
          if (list.length) {
            victimKey = k;
            victimIdx = list.length - 1;
            break;
          }
        }
      }
      if (!victimKey || victimIdx < 0) break;
      const list = map.get(victimKey);
      const [dropped] = list.splice(victimIdx, 1);
      total -= dropped.bytes;
      removed++;
      if (!list.length) map.delete(victimKey);
    }
    return removed;
  }

  function prune(nowTs = now(), protectId = '') {
    let removed = 0;
    for (const [k, list] of [...files.entries()]) {
      let next = list;
      if (maxAgeMs > 0) {
        const kept = next.filter((item) => item.id === protectId || nowTs - item.ts <= maxAgeMs);
        removed += next.length - kept.length;
        next = kept;
      }
      next.sort((a, b) => b.ts - a.ts);
      if (next.length > maxPerFile) {
        const head = next.slice(0, maxPerFile);
        if (protectId && !head.some((x) => x.id === protectId)) {
          const prot = next.find((x) => x.id === protectId);
          if (prot) head[head.length - 1] = prot;
        }
        removed += next.length - head.length;
        next = head;
      }
      if (next.length) files.set(k, next);
      else files.delete(k);
    }
    removed += evictToLimit(files, maxBytes, protectId);
    return { removed, totalBytes: totalBytesOf(), totalCount: totalCountOf() };
  }

  prune(now());

  function capture(key, content, reason = 'auto', { force = false, ts = now() } = {}) {
    const k = normalizeKey(key);
    if (!k || typeof content !== 'string') return { saved: false, reason: 'invalid' };
    const safeReason = VALID_REASONS.has(reason) ? reason : 'auto';
    const bytes = utf8Bytes(content);
    if (bytes > maxSingleBytes) return { saved: false, reason: 'too-large', bytes };
    const list = files.get(k) || [];
    const latest = list[0];
    if (latest && latest.content === content) {
      if (!force || latest.reason === safeReason) {
        return { saved: false, reason: 'duplicate', entry: latest };
      }
    }
    const stamp = Number.isFinite(+ts) && +ts > 0 ? Math.round(+ts) : now();
    const id = 'h_' + stamp.toString(36) + '_' + (++seq).toString(36);
    const entry = { id, ts: stamp, reason: safeReason, bytes, content };
    files.set(k, [entry, ...list]);
    prune(stamp, id);
    const kept = (files.get(k) || []).some((x) => x.id === id);
    return kept ? { saved: true, entry } : { saved: false, reason: 'over-budget', bytes };
  }

  function list(key) {
    const k = normalizeKey(key);
    const arr = k ? files.get(k) : null;
    return arr ? arr.map((x) => ({ ...x })) : [];
  }

  function get(key, id) {
    const k = normalizeKey(key);
    if (!k || !id) return null;
    const hit = (files.get(k) || []).find((x) => x.id === id);
    return hit ? { ...hit } : null;
  }

  function restore(key, id, currentContent, { ts = now() } = {}) {
    const target = get(key, id);
    if (!target) return null;
    let backup = null;
    if (typeof currentContent === 'string' && currentContent !== target.content) {
      backup = capture(key, currentContent, 'before-restore', { force: true, ts });
    }
    return { content: target.content, restored: target, backup };
  }

  function rename(oldKey, newKey) {
    const from = normalizeKey(oldKey);
    const to = normalizeKey(newKey);
    if (!from || !to || from === to || !files.has(from)) return false;
    const moved = files.get(from);
    files.delete(from);
    const existing = files.get(to) || [];
    const merged = [...moved, ...existing].sort((a, b) => b.ts - a.ts);
    files.set(to, merged);
    prune(now());
    return true;
  }

  function renamePrefix(oldPrefix, newPrefix) {
    if (!oldPrefix || !newPrefix || oldPrefix === newPrefix) return 0;
    const matchSlash = oldPrefix.endsWith('/') ? oldPrefix : oldPrefix + '/';
    const nextSlash = newPrefix.endsWith('/') ? newPrefix : newPrefix + '/';
    let moved = 0;
    for (const key of [...files.keys()]) {
      if (key.startsWith(matchSlash)) {
        const dest = nextSlash + key.slice(matchSlash.length);
        if (rename(key, dest)) moved++;
      }
    }
    return moved;
  }

  function remove(key) {
    const k = normalizeKey(key);
    return k ? files.delete(k) : false;
  }

  function removePrefix(prefix) {
    if (!prefix) return 0;
    const match = prefix.endsWith('/') ? prefix : prefix + '/';
    let count = 0;
    for (const key of [...files.keys()]) {
      if (key === prefix || key.startsWith(match)) {
        files.delete(key);
        count++;
      }
    }
    return count;
  }

  function clearFile(key) {
    return remove(key);
  }

  function clearAll() {
    files.clear();
  }

  function serialize(byteCap = maxBytes) {
    const limit = Number.isFinite(+byteCap) && +byteCap >= 0 ? Math.round(+byteCap) : maxBytes;
    if (limit === 0) return { v: HISTORY_VERSION, files: {} };
    const clone = new Map();
    for (const [k, arr] of files) clone.set(k, arr.map((x) => ({ ...x })));
    if (totalBytesOf(clone) > limit) evictToLimit(clone, limit);
    const out = {};
    for (const [k, arr] of clone) {
      if (arr.length) out[k] = arr;
    }
    return { v: HISTORY_VERSION, files: out };
  }

  function stats(key = '') {
    const k = normalizeKey(key);
    return {
      totalBytes: totalBytesOf(),
      maxBytes,
      totalCount: totalCountOf(),
      fileCount: files.size,
      fileEntries: k ? (files.get(k)?.length || 0) : 0,
    };
  }

  return {
    capture,
    list,
    get,
    restore,
    rename,
    renamePrefix,
    remove,
    removePrefix,
    clearFile,
    clearAll,
    prune,
    serialize,
    stats,
  };
}

export function diffLines(oldText, newText) {
  const a = String(oldText ?? '').split('\n');
  const b = String(newText ?? '').split('\n');
  const m = a.length,
    n = b.length;
  if (m * n > 40000) {
    // Fast prefix/suffix diff for very large files.
    let head = 0;
    while (head < m && head < n && a[head] === b[head]) head++;
    let tail = 0;
    while (tail < m - head && tail < n - head && a[m - 1 - tail] === b[n - 1 - tail]) tail++;
    const out = [];
    for (let i = 0; i < head; i++) out.push({ op: ' ', text: a[i], oldLine: i + 1, newLine: i + 1 });
    for (let i = head; i < m - tail; i++) out.push({ op: '-', text: a[i], oldLine: i + 1, newLine: null });
    for (let j = head; j < n - tail; j++) out.push({ op: '+', text: b[j], oldLine: null, newLine: j + 1 });
    for (let k = 0; k < tail; k++) {
      const oi = m - tail + k,
        nj = n - tail + k;
      out.push({ op: ' ', text: a[oi], oldLine: oi + 1, newLine: nj + 1 });
    }
    return out;
  }
  const dp = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const out = [];
  let i = 0,
    j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      out.push({ op: ' ', text: a[i], oldLine: i + 1, newLine: j + 1 });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({ op: '-', text: a[i], oldLine: i + 1, newLine: null });
      i++;
    } else {
      out.push({ op: '+', text: b[j], oldLine: null, newLine: j + 1 });
      j++;
    }
  }
  while (i < m) {
    out.push({ op: '-', text: a[i], oldLine: i + 1, newLine: null });
    i++;
  }
  while (j < n) {
    out.push({ op: '+', text: b[j], oldLine: null, newLine: j + 1 });
    j++;
  }
  return out;
}

export function packAndWriteDraft(
  base,
  { recent = [], history = null, maxChars = 1100000, hardMaxChars = 1300000, write },
) {
  const recList = Array.isArray(recent) ? recent.slice(0, 6) : [];
  const histFull = history ? history.serialize() : { v: HISTORY_VERSION, files: {} };
  const candidates = [];

  const pushUnique = (payload, trimmed, droppedHistory) => {
    const content = JSON.stringify(payload);
    if (content.length > hardMaxChars) return;
    candidates.push({ content, trimmed, droppedHistory });
  };

  // Level 0: full workspace + recent + full history (if within soft cap)
  const full = JSON.stringify({ ...base, recent: recList, fileHistory: histFull });
  if (full.length <= maxChars) {
    candidates.push({ content: full, trimmed: false, droppedHistory: false });
  }
  // Level 1: progressively shrink recent workspaces while keeping full history
  for (let k = recList.length - 1; k >= 0; k--) {
    pushUnique({ ...base, recent: recList.slice(0, k), fileHistory: histFull }, true, false);
  }
  // Level 2: progressively shrink fileHistory while keeping current workspace intact
  if (history) {
    for (const cap of [131072, 32768, 8192, 0]) {
      pushUnique({ ...base, recent: [], fileHistory: history.serialize(cap) }, true, cap === 0);
    }
  } else {
    pushUnique({ ...base, recent: [] }, true, false);
  }
  // Level 3: minimal core workspace (drop non-essential views metadata, never drop folders/files)
  const core = { ...base };
  delete core.views;
  pushUnique({ ...core, recent: [], fileHistory: { v: HISTORY_VERSION, files: {} } }, true, true);

  let lastErr = null;
  const seenLengths = new Set();
  for (const cand of candidates) {
    const sig = cand.content.length + ':' + cand.droppedHistory;
    if (seenLengths.has(sig)) continue;
    seenLengths.add(sig);
    try {
      write(cand.content);
      return {
        ok: true,
        trimmed: cand.trimmed,
        droppedHistory: cand.droppedHistory,
        length: cand.content.length,
      };
    } catch (e) {
      lastErr = e;
    }
  }
  return { ok: false, error: lastErr || Error('草稿过大或存储配额不足，请导出工作区 ZIP。') };
}
