'use strict';
// Pure git logic, no vscode dependency (testable with plain node).
const cp = require('child_process');

function git(cwd, args) {
  return new Promise((resolve, reject) => {
    // --no-optional-locks: don't rewrite .git/index during `git diff`, which would
    // otherwise trigger our own file watcher and cause refresh loops.
    cp.execFile('git', ['--no-optional-locks', '-c', 'core.quotepath=off', ...args],
      { cwd, maxBuffer: 256 * 1024 * 1024, windowsHide: true },
      (err, stdout, stderr) => err ? reject(new Error((stderr || err.message).trim())) : resolve(stdout));
  });
}

// `git diff --name-status -z -M`
function parseNameStatus(out) {
  const t = out.split('\0');
  const res = [];
  for (let i = 0; i < t.length && t[i];) {
    const code = t[i++][0];
    if (code === 'R' || code === 'C') res.push({ status: code, oldPath: t[i++], path: t[i++] });
    else res.push({ status: code, path: t[i++] });
  }
  return res;
}

// `git diff --numstat -z -M`  ->  Map(path -> {added, deleted}); binary => null
function parseNumstat(out) {
  const t = out.split('\0');
  const map = new Map();
  for (let i = 0; i < t.length;) {
    const rec = t[i++];
    if (!rec) continue;
    const parts = rec.split('\t');
    let file = parts.slice(2).join('\t');
    if (file === '') { i++; file = t[i++]; }     // rename: "a\td\t\0old\0new\0"
    map.set(file, {
      added: parts[0] === '-' ? null : Number(parts[0]),
      deleted: parts[1] === '-' ? null : Number(parts[1]),
    });
  }
  return map;
}

// opts: { baseRef, mergeBase: bool, target: 'worktree' | 'head', includeUntracked }
async function loadRepo(root, { baseRef, mergeBase, target, includeUntracked }) {
  const path = require('path');
  const repo = { root, name: path.basename(root), baseRef, mergeBase, target, files: [], error: null };
  try {
    try {
      repo.baseSha = (await git(root, ['rev-parse', '--verify', '--quiet', `${baseRef}^{commit}`])).trim();
    } catch {
      throw new Error(`Ref "${baseRef}" not found — fetch, or click to pick another base.`);
    }
    repo.cmpSha = repo.baseSha;
    if (mergeBase) {
      try { repo.cmpSha = (await git(root, ['merge-base', repo.baseSha, 'HEAD'])).trim(); }
      catch { throw new Error(`No common ancestor between HEAD and ${baseRef}.`); }
    }
    if (target === 'head') {
      try { repo.headSha = (await git(root, ['rev-parse', '--verify', 'HEAD'])).trim(); }
      catch { throw new Error('No commits on HEAD yet.'); }
    }
    // worktree: <base> vs working tree (committed + staged + unstaged)
    // head:     <base> vs HEAD (committed only)
    const range = target === 'head' ? [repo.cmpSha, repo.headSha] : [repo.cmpSha];
    const [ns, num, untracked, lr] = await Promise.all([
      git(root, ['diff', '--name-status', '-z', '-M', ...range, '--']),
      git(root, ['diff', '--numstat', '-z', '-M', ...range, '--']),
      includeUntracked && target !== 'head' ? git(root, ['ls-files', '--others', '--exclude-standard', '-z']) : Promise.resolve(''),
      git(root, ['rev-list', '--left-right', '--count', `${repo.baseSha}...HEAD`]).catch(() => ''),
    ]);
    const stats = parseNumstat(num);
    const files = parseNameStatus(ns).map(f => ({ ...f, ...(stats.get(f.path) || {}) }));
    const seen = new Set(files.map(f => f.path));
    for (const p of untracked.split('\0')) if (p && !seen.has(p)) files.push({ status: 'U', path: p });
    files.sort((a, b) => a.path.localeCompare(b.path));
    repo.files = files;
    const m = lr.trim().match(/^(\d+)\s+(\d+)$/);
    if (m) { repo.behind = +m[1]; repo.ahead = +m[2]; }
  } catch (e) {
    repo.error = e.message;
  }
  return repo;
}

function baseLabel(r) {
  return r.mergeBase ? `merge-base(${r.baseRef})` : r.baseRef;
}

function summary(r) {
  if (r.error) return baseLabel(r);
  const right = r.target === 'head' ? 'HEAD' : 'working tree';
  const parts = [`${baseLabel(r)} ${r.cmpSha.slice(0, 7)} ↔ ${right}`];
  if (r.ahead != null) parts.push(`↑${r.ahead} ↓${r.behind}`);
  parts.push(`${r.files.length} file${r.files.length === 1 ? '' : 's'}`);
  return parts.join(' · ');
}

function statText(f) {
  if (f.status === 'U') return 'new';
  if (!('added' in f)) return '';
  if (f.added == null && f.deleted == null) return 'binary';
  return `+${f.added} −${f.deleted}`;
}

// Ignore watcher noise inside .git except things that move refs.
function ignorePath(fsPath) {
  const p = fsPath.replace(/\\/g, '/');
  const i = p.indexOf('/.git/');
  if (i < 0) return p.endsWith('/.git');
  const rest = p.slice(i + 6);
  return !(rest === 'HEAD' || rest === 'FETCH_HEAD' || rest === 'packed-refs' || rest.startsWith('refs/'));
}

module.exports = { baseLabel, git, parseNameStatus, parseNumstat, loadRepo, summary, statText, ignorePath };
