'use strict';
const vscode = require('vscode');
const cp = require('child_process');
const path = require('path');
const lib = require('./lib');

const VIEW_ID = 'branchDiff.changes';
const CONTENT_SCHEME = 'branchdiff';      // read-only file content at a ref
const ITEM_SCHEME = 'branchdiff-item';    // tree items (icons + status decorations)

const STATUS = {
  A: { label: 'Added', color: 'gitDecoration.addedResourceForeground' },
  U: { label: 'Untracked', color: 'gitDecoration.untrackedResourceForeground' },
  M: { label: 'Modified', color: 'gitDecoration.modifiedResourceForeground' },
  D: { label: 'Deleted', color: 'gitDecoration.deletedResourceForeground' },
  R: { label: 'Renamed', color: 'gitDecoration.renamedResourceForeground' },
  C: { label: 'Copied', color: 'gitDecoration.addedResourceForeground' },
  T: { label: 'Type changed', color: 'gitDecoration.modifiedResourceForeground' },
};

const cfg = () => vscode.workspace.getConfiguration('branchDiff');

// ---------------------------------------------------------------- model

class Model {
  constructor(ctx) {
    this.ctx = ctx;
    this.repos = [];
    this.loaded = false;
    this._emitter = new vscode.EventEmitter();
    this.onDidChange = this._emitter.event;
    this._running = null;
    this._pending = false;
  }
  get defaultBase() { return cfg().get('baseRef') || this.detectedBase || 'origin/main'; }
  get baseRef() { return this.ctx.workspaceState.get('baseRef') || this.defaultBase; }
  get mergeBase() {
    const v = this.ctx.workspaceState.get('mergeBase');
    return v === undefined ? cfg().get('compareMode', 'mergeBase') === 'mergeBase' : v;
  }
  get target() { return this.ctx.workspaceState.get('target') || cfg().get('target', 'worktree'); }
  get viewAsTree() { return this.ctx.workspaceState.get('viewAsTree', cfg().get('viewAsTree', false)); }

  refresh() {
    if (this._running) { this._pending = true; return this._running; }
    this._running = (async () => {
      do {
        this._pending = false;
        const roots = await findRepoRoots();
        this.detectedBase = roots[0] && await lib.git(roots[0], ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']).then(s => s.trim(), () => null);
        const opts = { baseRef: this.baseRef, mergeBase: this.mergeBase, target: this.target, includeUntracked: cfg().get('includeUntracked', true) };
        this.repos = await Promise.all(roots.map(r => lib.loadRepo(r, opts)));
        this.loaded = true;
        this._emitter.fire();
      } while (this._pending);
    })().finally(() => { this._running = null; });
    return this._running;
  }
}

async function findRepoRoots() {
  const roots = new Set();
  for (const f of vscode.workspace.workspaceFolders || []) {
    try { roots.add(path.normalize((await lib.git(f.uri.fsPath, ['rev-parse', '--show-toplevel'])).trim())); }
    catch { /* not a git repo */ }
  }
  return [...roots];
}

// ---------------------------------------------------------------- uris

function contentUri(root, ref, relPath) {
  return vscode.Uri.from({
    scheme: CONTENT_SCHEME,
    path: '/' + relPath,
    query: JSON.stringify({ root, ref, path: relPath }),
  });
}
const leftUri = (repo, f) =>
  (f.status === 'A' || f.status === 'U') ? contentUri(repo.root, '', f.path) : contentUri(repo.root, repo.cmpSha, f.oldPath || f.path);
const rightUri = (repo, f) =>
  f.status === 'D' ? contentUri(repo.root, '', f.path)
    : repo.target === 'head' ? contentUri(repo.root, repo.headSha, f.path)
    : vscode.Uri.file(path.join(repo.root, f.path));
const workingFileUri = (repo, f) => vscode.Uri.file(path.join(repo.root, f.path));
const itemUri = (repo, relPath, status) =>
  vscode.Uri.from({ scheme: ITEM_SCHEME, path: '/' + relPath, query: new URLSearchParams({ r: repo.root, s: status || '' }).toString() });

// ---------------------------------------------------------------- tree

class Provider {
  constructor(model) {
    this.model = model;
    this._emitter = new vscode.EventEmitter();
    this.onDidChangeTreeData = this._emitter.event;
    model.onDidChange(() => this._emitter.fire());
  }

  getChildren(el) {
    const m = this.model;
    if (!el) {
      if (!m.loaded) return [];
      if (!m.repos.length) return [{ kind: 'msg', text: 'No git repository in this workspace.' }];
      if (m.repos.length === 1) return this.repoChildren(m.repos[0]);
      return m.repos.map(repo => ({ kind: 'repo', repo }));
    }
    if (el.kind === 'repo') return this.repoChildren(el.repo);
    if (el.kind === 'folder') return el.children;
    return [];
  }

  repoChildren(repo) {
    if (repo.error) return [{ kind: 'msg', text: repo.error, icon: 'warning', command: 'branchDiff.pickBase' }];
    if (!repo.files.length) return [{ kind: 'msg', text: `No changes vs ${lib.baseLabel(repo)}` }];
    const files = repo.files.map(file => ({ kind: 'file', repo, file }));
    return this.model.viewAsTree ? buildTree(repo, files) : files;
  }

  getTreeItem(n) {
    if (n.kind === 'msg') {
      const it = new vscode.TreeItem(n.text);
      it.iconPath = new vscode.ThemeIcon(n.icon || 'info');
      if (n.command) it.command = { command: n.command, title: '' };
      it.tooltip = n.text;
      return it;
    }
    if (n.kind === 'repo') {
      const it = new vscode.TreeItem(n.repo.name, vscode.TreeItemCollapsibleState.Expanded);
      it.id = 'repo::' + n.repo.root;
      it.iconPath = new vscode.ThemeIcon('repo');
      it.description = lib.summary(n.repo);
      it.tooltip = n.repo.root;
      it.contextValue = 'repo';
      return it;
    }
    if (n.kind === 'folder') {
      const it = new vscode.TreeItem(n.label, vscode.TreeItemCollapsibleState.Expanded);
      it.id = `dir::${n.repo.root}::${n.full}`;
      it.resourceUri = itemUri(n.repo, n.full);
      it.iconPath = vscode.ThemeIcon.Folder;
      it.contextValue = 'folder';
      return it;
    }
    // file
    const { repo, file: f } = n;
    const it = new vscode.TreeItem(path.posix.basename(f.path));
    it.id = `file::${repo.root}::${f.path}`;
    it.resourceUri = itemUri(repo, f.path, f.status);
    const stats = lib.statText(f);
    const dir = path.posix.dirname(f.path);
    it.description = [stats, this.model.viewAsTree || dir === '.' ? '' : dir].filter(Boolean).join('  ');
    const md = new vscode.MarkdownString();
    md.appendText(`${f.path}\n\n${STATUS[f.status]?.label || f.status}`);
    if (f.oldPath) md.appendText(` from ${f.oldPath}`);
    if (stats) md.appendText(`  ·  ${stats}`);
    it.tooltip = md;
    it.contextValue = f.status === 'D' ? 'file-deleted' : 'file';
    it.command = { command: 'branchDiff.openDiff', title: 'Open Diff', arguments: [n] };
    return it;
  }
}

function buildTree(repo, fileNodes) {
  const root = { dirs: new Map(), files: [] };
  for (const n of fileNodes) {
    const parts = n.file.path.split('/');
    let cur = root;
    for (const p of parts.slice(0, -1)) {
      if (!cur.dirs.has(p)) cur.dirs.set(p, { dirs: new Map(), files: [] });
      cur = cur.dirs.get(p);
    }
    cur.files.push(n);
  }
  const toNodes = (dir, prefix) => {
    const out = [];
    for (const [name, sub] of [...dir.dirs].sort((a, b) => a[0].localeCompare(b[0]))) {
      let label = name, full = prefix + name, d = sub;
      while (d.files.length === 0 && d.dirs.size === 1) {       // compact single-child chains
        const [[n2, s2]] = d.dirs;
        label += '/' + n2; full += '/' + n2; d = s2;
      }
      out.push({ kind: 'folder', repo, label, full, children: toNodes(d, full + '/') });
    }
    return out.concat(dir.files);
  };
  return toNodes(root, '');
}

function collectFiles(node, model) {
  if (!node) return model.repos.flatMap(repo => repo.files.map(file => ({ repo, file })));
  if (node.kind === 'repo') return node.repo.files.map(file => ({ repo: node.repo, file }));
  if (node.kind === 'folder') return node.children.flatMap(c => collectFiles(c, model));
  if (node.kind === 'file') return [node];
  return [];
}

// ---------------------------------------------------------------- activate

function activate(ctx) {
  const model = new Model(ctx);
  const provider = new Provider(model);
  const view = vscode.window.createTreeView(VIEW_ID, { treeDataProvider: provider, showCollapseAll: true, canSelectMany: true });
  const sub = d => ctx.subscriptions.push(d);
  sub(view);

  const setTreeContext = () => {
    vscode.commands.executeCommand('setContext', 'branchDiff.viewAsTree', model.viewAsTree);
    vscode.commands.executeCommand('setContext', 'branchDiff.target', model.target);
  };
  setTreeContext();

  model.onDidChange(() => {
    view.description = model.repos.length === 1 ? lib.summary(model.repos[0]) : '';
  });

  // Read-only content of a file at a given ref
  sub(vscode.workspace.registerTextDocumentContentProvider(CONTENT_SCHEME, {
    provideTextDocumentContent: async uri => {
      const q = JSON.parse(uri.query);
      if (!q.ref) return '';
      try { return await lib.git(q.root, ['show', `${q.ref}:${q.path}`]); } catch { return ''; }
    },
  }));

  // Status letter + colour on tree items
  sub(vscode.window.registerFileDecorationProvider({
    provideFileDecoration: uri => {
      if (uri.scheme !== ITEM_SCHEME) return;
      const s = new URLSearchParams(uri.query).get('s');
      if (!s || !STATUS[s]) return;
      return new vscode.FileDecoration(s, STATUS[s].label, new vscode.ThemeColor(STATUS[s].color));
    },
  }));

  // Refresh plumbing: debounced, skipped while the view is hidden
  let dirty = false, timer;
  const doRefresh = () => vscode.window.withProgress({ location: { viewId: VIEW_ID } }, () => model.refresh())
    .then(undefined, e => vscode.window.showErrorMessage(`Changeset View: ${e.message}`));
  const schedule = () => {
    if (!view.visible) { dirty = true; return; }
    clearTimeout(timer);
    timer = setTimeout(doRefresh, 400);
  };
  sub(view.onDidChangeVisibility(e => { if (e.visible && dirty) { dirty = false; doRefresh(); } }));

  const watcher = vscode.workspace.createFileSystemWatcher('**/*');
  const onFs = uri => { if (!lib.ignorePath(uri.fsPath)) schedule(); };
  sub(watcher); sub(watcher.onDidChange(onFs)); sub(watcher.onDidCreate(onFs)); sub(watcher.onDidDelete(onFs));
  sub(vscode.workspace.onDidSaveTextDocument(schedule));
  sub(vscode.window.onDidChangeWindowState(s => { if (s.focused) schedule(); }));
  sub(vscode.workspace.onDidChangeWorkspaceFolders(schedule));
  sub(vscode.workspace.onDidChangeConfiguration(e => {
    if (e.affectsConfiguration('branchDiff')) { setTreeContext(); doRefresh(); }
  }));

  // Commands
  const reg = (id, fn) => sub(vscode.commands.registerCommand(id, fn));

  reg('branchDiff.refresh', doRefresh);

  reg('branchDiff.openDiff', async n => {
    const { repo, file: f } = n;
    const right = f.status === 'D' ? 'Deleted' : repo.target === 'head' ? 'HEAD' : 'Working Tree';
    const title = `${path.posix.basename(f.path)} (${lib.baseLabel(repo)} ↔ ${right})`;
    await vscode.commands.executeCommand('vscode.diff', leftUri(repo, f), rightUri(repo, f), title, { preview: true });
  });

  reg('branchDiff.openFile', async n => {
    const { repo, file: f } = n;
    const uri = f.status === 'D' ? leftUri(repo, f) : workingFileUri(repo, f);
    // If a diff of this file is open, VS Code just re-focuses that diff instead of
    // opening the plain file. Replace a preview diff tab, or open beside a pinned one.
    const group = vscode.window.tabGroups.activeTabGroup;
    const diffTabs = group.tabs.filter(t =>
      t.input instanceof vscode.TabInputTextDiff && t.input.modified.toString() === uri.toString());
    let viewColumn = group.viewColumn;
    if (diffTabs.length) {
      if (diffTabs.every(t => t.isPreview)) await vscode.window.tabGroups.close(diffTabs, true);
      else viewColumn = vscode.ViewColumn.Beside;
    }
    const doc = await vscode.workspace.openTextDocument(uri);
    await vscode.window.showTextDocument(doc, { viewColumn, preview: false });
  });

  reg('branchDiff.copyPath', n => vscode.env.clipboard.writeText(n.file.path));

  reg('branchDiff.openAll', async (node, nodes) => {
    const targets = nodes?.length ? nodes : view.selection;
    const seen = new Set();
    const items = (targets.length ? targets.flatMap(n => collectFiles(n, model)) : collectFiles(null, model))
      .filter(({ repo, file }) => { const k = repo.root + '\0' + file.path; return !seen.has(k) && seen.add(k); });
    if (!items.length) return vscode.window.showInformationMessage('Changeset View: no changes.');
    const resources = items.map(({ repo, file }) => [workingFileUri(repo, file), leftUri(repo, file), rightUri(repo, file)]);
    try {
      await vscode.commands.executeCommand('vscode.changes', `Changes vs ${model.mergeBase ? `merge-base(${model.baseRef})` : model.baseRef}`, resources);
    } catch (e) {
      vscode.window.showErrorMessage(`Changeset View: multi-diff editor unavailable (${e.message}).`);
    }
  });

  reg('branchDiff.viewAsTree', async () => { await ctx.workspaceState.update('viewAsTree', true); setTreeContext(); provider._emitter.fire(); });
  reg('branchDiff.viewAsList', async () => { await ctx.workspaceState.update('viewAsTree', false); setTreeContext(); provider._emitter.fire(); });

  const setTarget = async t => {
    await ctx.workspaceState.update('target', t);
    setTreeContext();
    doRefresh();
  };
  reg('branchDiff.targetHead', () => setTarget('head'));
  reg('branchDiff.targetWorktree', () => setTarget('worktree'));

  reg('branchDiff.pickBase', async () => {
    const roots = await findRepoRoots();
    let refs = [];
    if (roots[0]) {
      try {
        const out = await lib.git(roots[0], ['for-each-ref', '--sort=-committerdate',
          '--format=%(refname)%00%(committerdate:relative)%00%(subject)', 'refs/remotes', 'refs/heads', 'refs/tags']);
        refs = out.split('\n').filter(Boolean).map(line => {
          const [full, when, subject] = line.split('\0');
          const kind = full.startsWith('refs/remotes/') ? 'remote' : full.startsWith('refs/tags/') ? 'tag' : 'local';
          return { name: full.replace(/^refs\/(remotes|heads|tags)\//, ''), kind, when, subject };
        }).filter(r => !r.name.endsWith('/HEAD'));
      } catch { /* ignore */ }
    }
    const def = model.defaultBase;
    const cur = { ref: model.baseRef, mb: model.mergeBase };
    const isCur = (ref, mb) => ref === cur.ref && mb === cur.mb;
    const mbButton = { iconPath: new vscode.ThemeIcon('git-merge'), tooltip: 'Compare to merge-base with this branch' };
    const icon = { remote: 'cloud', local: 'git-branch', tag: 'tag' };

    const mbTargets = [...new Set([def, cur.ref])];
    const items = [
      { label: 'Merge-base', kind: vscode.QuickPickItemKind.Separator },
      ...mbTargets.map(r => ({
        label: `$(git-merge) merge-base with ${r}`,
        description: isCur(r, true) ? '● current' : 'only your changes, like a PR',
        ref: r, mb: true,
      })),
      { label: 'Branch tips', kind: vscode.QuickPickItemKind.Separator },
      ...refs.map(r => ({
        label: `$(${icon[r.kind]}) ${r.name}`,
        description: [isCur(r.name, false) ? '● current' : '', r.when].filter(Boolean).join(' · '),
        detail: r.subject,
        ref: r.name, mb: false,
        buttons: [mbButton],
      })),
    ];

    const qp = vscode.window.createQuickPick();
    qp.title = 'Changeset View: compare against…';
    qp.placeholder = 'Fuzzy-find a branch / tag (or type any ref or SHA). Merge icon = merge-base with it.';
    qp.matchOnDescription = true;
    qp.matchOnDetail = false;
    qp.items = items;
    const apply = async (ref, mb) => {
      qp.hide();
      await ctx.workspaceState.update('baseRef', ref === def ? undefined : ref);
      await ctx.workspaceState.update('mergeBase', mb);
      doRefresh();
    };
    qp.onDidTriggerItemButton(e => apply(e.item.ref, true));
    qp.onDidAccept(() => {
      const sel = qp.selectedItems[0];
      if (sel) return apply(sel.ref, sel.mb);
      const typed = qp.value.trim();
      if (typed) return apply(typed, false);
    });
    qp.onDidHide(() => qp.dispose());
    qp.show();
  });

  reg('branchDiff.fetch', async () => {
    const roots = await findRepoRoots();
    await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'Changeset View: fetching…' }, async () => {
      for (const root of roots) {
        try {
          const remotes = (await lib.git(root, ['remote'])).split('\n').filter(Boolean);
          const remote = remotes.find(r => model.baseRef.startsWith(r + '/'));
          await lib.git(root, remote ? ['fetch', remote] : ['fetch', '--all']);
        } catch (e) {
          vscode.window.showErrorMessage(`Changeset View: fetch failed in ${path.basename(root)}: ${e.message}`);
        }
      }
    });
    doRefresh();
  });

  doRefresh();
}

function deactivate() {}

module.exports = { activate, deactivate };
