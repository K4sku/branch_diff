# Changeset View

Compare your **working tree** to your base branch (or any ref) and see every changed file with its diff. No account and no paid tier.

<img width="1260" height="802" alt="image" src="https://github.com/user-attachments/assets/ec5a2588-e0e8-46e5-9be3-7fbfc3004dcc" />
<img width="1262" height="802" alt="image" src="https://github.com/user-attachments/assets/1969e432-2739-423d-9d57-4c523f9a70c9" />

Video of functionalities (v 3.1)
https://cap.cklos.com/s/w7qs0ckbc42e5v7

## What it does

- Adds a **Changeset View** panel to Source Control.
- Lists every file that differs from the base: committed, staged, unstaged and (optionally) untracked files.
- Status letters and colours match Git's (A/M/D/R/U), plus `+added −deleted` line counts.
- Click a file to open VS Code's native diff: the base version on the left, and your **editable** working file on the right.
- Use **Open All Changes** to see every diff in one scrolling multi-diff editor. It works per folder or per repo too, and on a multi-selection (Cmd/Ctrl/Shift-click): only the selected files and folders open. With nothing selected, everything opens.
- Shows the base, the merge-base SHA, ahead/behind (↑/↓) and the file count in the view header.
- Switch between list and tree view. In tree view, single-child folders are compacted into one row.
- Supports multi-root workspaces, with one node per repo.
- Refreshes automatically on save, on file changes, when refs move (fetch, commit, checkout) and when the window regains focus.

## What gets compared

**Left side: the base.** By default this is the merge-base with the remote's default branch (`origin/HEAD`). Pick it with **Compare Against…** (the branch icon in the toolbar). This is a fuzzy finder with two kinds of entries:
- **merge-base with your base branch** (the default) shows only your changes, the same set a PR would show.
- **Branch tips** list every local branch, remote branch and tag, sorted by most recent commit. Picking one compares against that branch's latest commit. Each branch also has a merge icon, which compares against the merge-base with that branch instead.

  You can also type any ref or SHA and press Enter.

**Right side: what you compare.** Switch it with the toolbar button:
- **Working tree** (the default) includes committed, staged, unstaged and untracked changes. The right side of each diff is editable.
- **HEAD** includes committed changes only and ignores local changes. The right side is read-only.

## Other toolbar commands

- **Open All Changes** opens the multi-diff editor for the selection, or for everything when nothing is selected.
- **Fetch Base Remote** runs `git fetch <remote>` for the base ref's remote.
- **View as Tree / List**
- **Refresh**

## Settings

- `branchDiff.baseRef`: empty by default, which uses the remote's default branch (`origin/HEAD`) and falls back to `origin/main`. If it picks the wrong branch, run `git remote set-head origin -a` or set this explicitly.
- `branchDiff.compareMode`: `mergeBase` | `direct` (the default for new workspaces)
- `branchDiff.target`: `worktree` | `head`
- `branchDiff.includeUntracked`: default `true`
- `branchDiff.viewAsTree`: default `false`

## Install

```
code --install-extension changeset-view-0.3.2.vsix
```

You can also go to Extensions → `…` → *Install from VSIX…*. It needs VS Code 1.86 or later and `git` on your PATH.

The extension has no dependencies. It is plain JavaScript in `extension.js` (UI) and `lib.js` (git logic). To rebuild it, run `npx @vscode/vsce package`.
