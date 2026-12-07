# Changelog

## 0.3.3
- Packaging: repository link on the Marketplace page; no stray files in the VSIX.

## 0.3.2
- Renamed to Changeset View.
- Added an extension icon.

## 0.3.1
- Default base is the remote's default branch (origin/HEAD), falling back to origin/main.
- Fix: pressing Enter in "Compare Against…" after typing a ref no longer applies the merge-base row instead.

## 0.3.0
- Multi-select in the changes view: "Open All Changes" opens only the selected files/folders, or everything when nothing is selected.
- "Open All Changes" available in the context menu for files.
- The working tree / HEAD toggle keeps its toolbar position.

## 0.2.1
- "Open File" now works while a diff of that file is open.

## 0.2.0
- "Compare Against…" fuzzy picker: merge-base with origin/main, or any branch tip / tag / SHA.
- Toggle between working tree (with local changes) and HEAD (committed only).

## 0.1.0
- Initial release.
