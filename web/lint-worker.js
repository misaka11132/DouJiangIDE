// SPDX-License-Identifier: GPL-3.0-or-later
import { lintScope } from './checker.js';

self.onmessage = (e) => {
  const { seq, scopeKey, rev, files, activeFile, scope, compat } = e.data || {};
  try {
    const items = lintScope({ files, activeFile, scope, compat });
    self.postMessage({ ok: true, seq, scopeKey, rev, items });
  } catch (err) {
    self.postMessage({
      ok: false,
      seq,
      scopeKey,
      rev,
      items: [],
      message: err?.message || String(err),
    });
  }
};
