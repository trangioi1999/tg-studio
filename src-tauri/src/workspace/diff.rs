use crate::{workspace::worktree::{git, Worktree}, AppError};
use serde::Serialize;
use std::path::Path;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Hunk {
    pub id: String,
    pub header: String,
    pub old_start: u32,
    pub old_lines: u32,
    pub new_start: u32,
    pub new_lines: u32,
    pub lines: Vec<String>,
    pub added: u32,
    pub removed: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileDiff {
    pub path: String,
    pub status: String,
    pub binary: bool,
    pub patch_header: String,
    pub hunks: Vec<Hunk>,
}

// Git quotes paths using C escapes, including octal UTF-8 bytes.
fn unquote(path: &str) -> String {
    if !path.starts_with('"') { return path.to_string(); }
    let mut out = Vec::new();
    let mut bytes = path.as_bytes()[1..].iter().copied().peekable();
    while let Some(b) = bytes.next() {
        if b == b'"' { break; }
        if b != b'\\' { out.push(b); continue; }
        let Some(b) = bytes.next() else { break };
        if (b'0'..=b'7').contains(&b) {
            let mut n = (b - b'0') as u16;
            for _ in 0..2 {
                match bytes.peek() {
                    Some(b'0'..=b'7') => n = n * 8 + (bytes.next().unwrap() - b'0') as u16,
                    _ => break,
                }
            }
            out.push(n as u8);
        } else {
            out.push(match b { b'n' => b'\n', b't' => b'\t', b'r' => b'\r', b'b' => 8, b'f' => 12, b'v' => 11, b'a' => 7, b => b });
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}
fn patch_path(s: &str) -> String {
    let path = unquote(s.split('\t').next().unwrap_or(s));
    path.strip_prefix("a/").or_else(|| path.strip_prefix("b/")).unwrap_or(&path).into()
}
fn range(s: &str) -> Option<(u32, u32)> {
    let s = s.get(1..)?;
    let (start, count) = s.split_once(',').unwrap_or((s, "1"));
    Some((start.parse().ok()?, count.parse().ok()?))
}
fn hunk_id(path: &str, lines: &[String]) -> String {
    // FNV-1a, explicitly specified so IDs stay stable across process/Rust versions.
    let mut hash = 0xcbf29ce484222325u64;
    for b in path.bytes().chain(std::iter::once(0)).chain(lines.iter().flat_map(|s| s.bytes().chain(std::iter::once(b'\n')))) {
        hash = (hash ^ u64::from(b)).wrapping_mul(0x100000001b3);
    }
    format!("{hash:016x}")
}

pub fn parse_unified(text: &str) -> Vec<FileDiff> {
    let mut files: Vec<FileDiff> = Vec::new();
    for line in text.split_terminator('\n') {
        if let Some(paths) = line.strip_prefix("diff --git ") {
            let fallback = if paths.starts_with('"') {
                // For quoted paths, find the closing quote while respecting escapes.
                let mut escaped = false;
                let mut end = 0;
                for (i, c) in paths.char_indices().skip(1) {
                    if escaped { escaped = false; }
                    else if c == '\\' { escaped = true; }
                    else if c == '"' { end = i + 1; break; }
                }
                paths.get(end..).unwrap_or("").trim_start()
            } else { paths.rfind(" b/").map(|i| &paths[i + 1..]).unwrap_or(paths) };
            files.push(FileDiff { path: patch_path(fallback), status: "M".into(), binary: false, patch_header: format!("{line}\n"), hunks: vec![] });
            continue;
        }
        let Some(file) = files.last_mut() else { continue };
        if line.starts_with("@@ ") {
            let parts: Vec<_> = line.split_whitespace().collect();
            if let Some(((old_start, old_lines), (new_start, new_lines))) = parts.get(1).and_then(|s| range(s)).zip(parts.get(2).and_then(|s| range(s))) {
                file.hunks.push(Hunk { id: String::new(), header: line.into(), old_start, old_lines, new_start, new_lines, lines: vec![], added: 0, removed: 0 });
            }
        } else if let Some(hunk) = file.hunks.last_mut() {
            if line.starts_with([' ', '+', '-', '\\']) {
                hunk.added += u32::from(line.starts_with('+'));
                hunk.removed += u32::from(line.starts_with('-'));
                hunk.lines.push(line.into());
            }
        } else {
            file.patch_header.push_str(line); file.patch_header.push('\n');
            if line.starts_with("new file mode ") { file.status = "A".into(); }
            if line.starts_with("deleted file mode ") { file.status = "D".into(); }
            if line.starts_with("Binary files ") || line == "GIT binary patch" { file.binary = true; }
            if let Some(path) = line.strip_prefix("--- ").or_else(|| line.strip_prefix("+++ ")) {
                if path != "/dev/null" { file.path = patch_path(path); }
            }
        }
    }
    for file in &mut files {
        for hunk in &mut file.hunks { hunk.id = hunk_id(&file.path, &hunk.lines); }
    }
    files
}

fn accepted_path(wt: &Worktree) -> Result<std::path::PathBuf, AppError> {
    if wt.is_direct() { return Ok(crate::workspace::worktree::direct_files(wt)?.1); }
    let path = git(&wt.path, &["rev-parse", "--git-path", "tg-accepted"], None)?;
    Ok(wt.path.join(path.trim()))
}

/// Git in the run's own index: the worktree's, or a private one for a direct run so the
/// user's index only changes when they keep a change.
fn run_git(wt: &Worktree, args: &[&str], stdin: Option<&[u8]>) -> Result<String, AppError> {
    if wt.is_direct() {
        let (index, _) = crate::workspace::worktree::direct_files(wt)?;
        crate::workspace::worktree::git_index(&wt.path, &index, args, stdin)
    } else {
        git(&wt.path, args, stdin)
    }
}

fn save_accepted(wt: &Worktree) -> Result<(), AppError> {
    let tree = run_git(wt, &["write-tree"], None)?;
    std::fs::write(accepted_path(wt)?, tree)
        .map_err(|e| app_err!("workspace.acceptedSaveFailed", "Không lưu được phần thay đổi đã nhận: {detail}", detail = e))
}

/// Runs `f` while no other review or commit runs in the same folder. Reading the changes
/// rewrites the run's index (read-tree, add -N), so two at once fail on `index.lock`; the
/// Changes tab asks for the diff and the user's own changes together. Direct runs of one
/// repo share its folder and real index, so they take turns too.
pub fn exclusive<T>(wt: &Worktree, f: impl FnOnce() -> T) -> T {
    exclusive_in(&[wt.path.as_path()], f)
}

/// `exclusive` over several folders: a draft's apply or commit writes its draft and the
/// user's repo. Locks are taken in path order, so two callers never wait on each other.
pub fn exclusive_in<T>(dirs: &[&Path], f: impl FnOnce() -> T) -> T {
    use std::{collections::HashMap, sync::{Arc, Mutex, OnceLock}};
    static LOCKS: OnceLock<Mutex<HashMap<std::path::PathBuf, Arc<Mutex<()>>>>> = OnceLock::new();
    let mut keys: Vec<std::path::PathBuf> = dirs.iter().map(|d| d.to_path_buf()).collect();
    keys.sort();
    keys.dedup();
    let locks: Vec<Arc<Mutex<()>>> = {
        let mut all = LOCKS.get_or_init(Default::default).lock().unwrap_or_else(|e| e.into_inner());
        keys.into_iter().map(|k| all.entry(k).or_default().clone()).collect()
    };
    let _held: Vec<_> = locks.iter().map(|l| l.lock().unwrap_or_else(|e| e.into_inner())).collect();
    f()
}

pub fn pending(wt: &Worktree) -> Result<Vec<FileDiff>, AppError> {
    if !wt.is_direct() && git(&wt.path, &["rev-parse", "HEAD"], None)?.trim() != wt.base {
        git(&wt.path, &["reset", "--soft", &wt.base], None)?;
    }
    if wt.is_direct() { follow_head(wt)?; }
    // The agent owns its index too; only this saved tree records user approval.
    let accepted = accepted_tree(wt)?;
    if run_git(wt, &["write-tree"], None).map(|t| t.trim() != accepted.trim()).unwrap_or(true) {
        // Do not use -u: pending agent edits must remain on disk.
        run_git(wt, &["read-tree", accepted.trim()], None)?;
    }
    // Without --ignore-removal, add -N stages deletions before the user approves.
    crate::workspace::worktree::add_all_but_tg(|args| run_git(wt, args, None), &["-N", "--ignore-removal"])?;
    let patch = run_git(wt, &["diff", "--no-color", "--no-ext-diff", "--no-textconv", "--no-renames", "--src-prefix=a/", "--dst-prefix=b/", "--unified=3"], None)?;
    Ok(parse_unified(&patch))
}

pub(crate) fn selected_patch(wt: &Worktree, path: &str, id: &str) -> Result<String, AppError> {
    let files = pending(wt)?;
    let file = files.iter().find(|f| f.path == path).ok_or_else(|| app_err!("workspace.fileNotPending", "Không tìm thấy tệp trong thay đổi đang chờ."))?;
    if file.binary { return Err(app_err!("workspace.binaryHunk", "Không thể duyệt từng hunk của tệp nhị phân.")); }
    let matches: Vec<_> = file.hunks.iter().filter(|h| h.id == id).collect();
    if matches.len() != 1 { return Err(app_err!("workspace.hunkChanged", "Hunk đã thay đổi, không tồn tại hoặc có nội dung trùng lặp; hãy tải lại diff.")); }
    let hunk = matches[0];
    Ok(format!("{}{}\n{}\n", file.patch_header, hunk.header, hunk.lines.join("\n")))
}

/// The user's index already has this change (it reverses cleanly there).
fn already_staged(repo: &Path, patch: &str, extra: &[&str]) -> bool {
    let mut args = vec!["apply", "--check", "--cached", "--reverse"];
    args.extend_from_slice(extra);
    git(repo, &args, Some(patch.as_bytes())).is_ok()
}

/// "Use this" in the compare view: every pending change of the run, binary files
/// included, applied to the user's repo in one go. Nothing is applied if any part fails.
/// Text error: `TaskRuns::quiet_in` still takes `String`; `accept_all_coded` keeps the code.
pub fn accept_all(repo: &Path, wt: &Worktree) -> Result<usize, String> {
    accept_all_coded(repo, wt).map_err(String::from)
}

pub fn accept_all_coded(repo: &Path, wt: &Worktree) -> Result<usize, AppError> {
    let files = pending(wt)?;
    if files.is_empty() { return Err(app_err!("workspace.nothingToApply", "Không còn thay đổi nào để áp dụng.")); }
    let patch = run_git(wt, &["diff", "--binary", "--no-color", "--no-ext-diff", "--no-textconv", "--no-renames", "--src-prefix=a/", "--dst-prefix=b/"], None)?;
    if wt.is_direct() {
        if !already_staged(repo, &patch, &[]) {
            git(repo, &["apply", "--check", "--cached"], Some(patch.as_bytes()))
                .map_err(|e| app_err!("workspace.stageConflict", "Không đưa được các thay đổi vào commit (có thể bạn đã stage nội dung khác cùng chỗ): {detail}", detail = e))?;
            git(repo, &["apply", "--cached"], Some(patch.as_bytes()))?;
        }
        run_git(wt, &["apply", "--cached"], Some(patch.as_bytes()))?;
        save_accepted(wt)?;
        return Ok(files.len());
    }
    git(repo, &["apply", "--check", "--index"], Some(patch.as_bytes()))
        .map_err(|e| app_err!("workspace.applyConflict", "Bản này không áp được vào repo (có thể bạn đã sửa cùng chỗ hoặc đã nhận bản khác): {detail}", detail = e))?;
    git(&wt.path, &["apply", "--check", "--cached"], Some(patch.as_bytes()))?;
    git(repo, &["apply", "--index"], Some(patch.as_bytes()))?;
    if let Err(error) = git(&wt.path, &["apply", "--cached"], Some(patch.as_bytes())) {
        if let Err(rollback) = git(repo, &["apply", "-R", "--index"], Some(patch.as_bytes())) {
            return Err(app_err!("workspace.rollbackFailed", "{error}; Không hoàn tác được thay đổi đã duyệt: {rollback}", error = error, rollback = rollback));
        }
        return Err(error);
    }
    save_accepted(wt)?;
    Ok(files.len())
}

/// What the user's index holds: tests check that reviewing never touches it.
#[cfg(test)]
pub fn staged(repo: &Path) -> Result<Vec<String>, AppError> {
    let names = git(repo, &["diff", "--cached", "--name-only", "--no-renames", "-z"], None)?;
    let mut files: Vec<String> = names.split('\0').filter(|s| !s.is_empty()).map(str::to_owned).collect();
    files.sort();
    Ok(files)
}

pub fn commit(repo: &Path, message: &str) -> Result<String, AppError> {
    git(repo, &["commit", "-m", message], None)?;
    Ok(git(repo, &["rev-parse", "HEAD"], None)?.trim().into())
}

/// An uncommitted file in the user's folder that the run did not change.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OwnChange {
    pub path: String,
    pub status: String,
}

/// Where the run works, and what the user changed there before or beside the agent.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OwnChanges {
    /// The agent works in the user's folder (not a draft).
    pub direct: bool,
    pub files: Vec<OwnChange>,
}

pub fn own_changes(wt: &Worktree) -> Result<OwnChanges, AppError> {
    Ok(OwnChanges { direct: wt.is_direct(), files: own_files(wt)? })
}

/// Uncommitted files of a direct run's folder that are not among the run's own changes.
/// A draft has none.
fn own_files(wt: &Worktree) -> Result<Vec<OwnChange>, AppError> {
    if !wt.is_direct() { return Ok(Vec::new()); }
    let agent: std::collections::HashSet<String> = pending(wt)?.into_iter().map(|f| f.path).collect();
    let out = git(&wt.path, &["status", "--porcelain=v1", "-z", "--untracked-files=all", "--no-renames"], None)?;
    let mut files: Vec<OwnChange> = out.split('\0').filter(|e| e.len() > 3).filter_map(|entry| {
        let (xy, path) = entry.split_at(3);
        if path == ".tg" || path.starts_with(".tg/") || agent.contains(path) { return None; }
        let status = if xy.starts_with("??") || xy.starts_with('A') { "A" } else if xy.contains('D') { "D" } else { "M" };
        Some(OwnChange { path: path.to_owned(), status: status.into() })
    }).collect();
    files.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(files)
}

fn accepted_tree(wt: &Worktree) -> Result<String, AppError> {
    match std::fs::read_to_string(accepted_path(wt)?) {
        Ok(tree) => Ok(tree.trim().to_owned()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound && wt.is_direct() => Ok(wt.base.clone()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(git(&wt.path, &["rev-parse", &format!("{}^{{tree}}", wt.base)], None)?.trim().to_owned()),
        Err(e) => Err(app_err!("workspace.acceptedReadFailed", "Không đọc được phần thay đổi đã nhận: {detail}", detail = e)),
    }
}

/// Puts files back as they were before the agent changed them (or as last committed from
/// the app), in the draft or, for a direct run, in the user's folder. Files the agent
/// created are deleted. Only files that are among the run's changes can be reverted.
/// Text error like `accept_all`.
pub fn revert_files(wt: &Worktree, paths: &[String]) -> Result<(), String> {
    revert_coded(wt, paths).map_err(String::from)
}

pub fn revert_coded(wt: &Worktree, paths: &[String]) -> Result<(), AppError> {
    let files = pending(wt)?;
    for path in paths {
        if !files.iter().any(|f| &f.path == path) {
            return Err(app_err!("workspace.notPendingAnymore", "{path} không còn trong thay đổi của agent; hãy tải lại.", path = path));
        }
    }
    let accepted = accepted_tree(wt)?;
    for path in paths {
        let known = !run_git(wt, &["--literal-pathspecs", "ls-tree", "--name-only", &accepted, "--", path], None)?.trim().is_empty();
        if known {
            run_git(wt, &["--literal-pathspecs", "checkout", &accepted, "--", path], None)?;
        } else {
            let file = crate::workspace::files::resolve(&wt.path, path)?;
            if let Err(e) = std::fs::remove_file(&file) {
                if e.kind() != std::io::ErrorKind::NotFound { return Err(app_err!("workspace.deleteFailed", "Không xoá được {path}: {detail}", path = path, detail = e)); }
            }
            run_git(wt, &["--literal-pathspecs", "rm", "--cached", "--quiet", "--ignore-unmatch", "--", path], None)?;
        }
    }
    Ok(())
}

fn nul_list(paths: &[String]) -> Vec<u8> {
    paths.iter().flat_map(|p| p.bytes().chain(std::iter::once(0))).collect()
}

/// Commits these files as they are in the user's folder, and only them: whatever the user
/// staged for other files stays staged and out of the commit.
pub fn commit_files(repo: &Path, paths: &[String], message: &str) -> Result<String, AppError> {
    if paths.is_empty() { return Err(app_err!("workspace.noFilesToCommit", "Chưa chọn tệp nào để commit.")); }
    if message.trim().is_empty() { return Err(app_err!("workspace.emptyCommitMessage", "Hãy nhập nội dung commit.")); }
    let list = nul_list(paths);
    // `commit --only` takes only files Git knows: new files go in as intent-to-add first.
    let mut args = vec!["--literal-pathspecs", "ls-files", "-z", "--"];
    args.extend(paths.iter().map(String::as_str));
    let tracked = git(repo, &args, None)?;
    let tracked: std::collections::HashSet<&str> = tracked.split('\0').filter(|s| !s.is_empty()).collect();
    let new: Vec<String> = paths.iter().filter(|p| !tracked.contains(p.as_str()) && repo.join(p).exists()).cloned().collect();
    if !new.is_empty() {
        git(repo, &["--literal-pathspecs", "add", "-N", "--pathspec-from-file=-", "--pathspec-file-nul"], Some(&nul_list(&new)))?;
    }
    git(repo, &["--literal-pathspecs", "commit", "--only", "-m", message, "--pathspec-from-file=-", "--pathspec-file-nul"], Some(&list))
        .map_err(|e| app_err!("workspace.commitFailed", "Không commit được: {detail}", detail = e))?;
    Ok(git(repo, &["rev-parse", "HEAD"], None)?.trim().into())
}

/// What a commit of these files would change, for an agent to describe: `git diff HEAD` of
/// the tracked ones and the start of each new file, cut to `limit` characters.
pub fn commit_preview(repo: &Path, paths: &[String], limit: usize) -> Result<String, AppError> {
    if paths.is_empty() { return Err(app_err!("workspace.noFilesToCommit", "Chưa chọn tệp nào để commit.")); }
    let has_head = git(repo, &["rev-parse", "--verify", "-q", "HEAD"], None).is_ok();
    let mut args = vec!["--literal-pathspecs", "ls-files", "-z", "--"];
    args.extend(paths.iter().map(String::as_str));
    let listed = if has_head { git(repo, &args, None)? } else { String::new() };
    let tracked: Vec<&str> = listed.split('\0').filter(|s| !s.is_empty()).collect();
    let mut out = String::new();
    if !tracked.is_empty() {
        let mut args = vec!["--literal-pathspecs", "diff", "--no-color", "--no-ext-diff", "HEAD", "--"];
        args.extend(tracked.iter().copied());
        out.push_str(&git(repo, &args, None)?);
    }
    for p in paths.iter().filter(|p| !tracked.contains(&p.as_str())) {
        let Ok(bytes) = std::fs::read(repo.join(p)) else { continue };
        out.push_str(&format!("new file: {p}\n"));
        match String::from_utf8(bytes) {
            Ok(text) => for line in text.lines().take(60) { out.push('+'); out.push_str(line); out.push('\n'); },
            Err(_) => out.push_str("(binary)\n"),
        }
    }
    Ok(cut(&out, limit))
}

/// The subjects of the last commits, newest first: the style a new message follows.
pub fn recent_subjects(repo: &Path, n: usize) -> Vec<String> {
    git(repo, &["log", &format!("-{n}"), "--format=%s"], None).map(|s| s.lines().map(String::from).collect()).unwrap_or_default()
}

fn cut(text: &str, limit: usize) -> String {
    match text.char_indices().nth(limit) {
        Some((at, _)) => format!("{}\n…", &text[..at]),
        None => text.to_string(),
    }
}

/// A direct run works in the user's folder, so a file committed outside the app (by the
/// agent, a terminal, a pull) leaves its changes, as in `git status`: every file HEAD changed
/// since the run last looked (`<run>.head`, written by `worktree::direct`) is taken as it is in
/// HEAD, like `mark_committed` does. The accepted tree also holds the user's uncommitted work
/// from before the run; HEAD did not change those files, so they stay as they are.
fn follow_head(wt: &Worktree) -> Result<(), AppError> {
    let names = |out: String| -> Vec<String> { out.split('\0').filter(|p| !p.is_empty()).map(str::to_owned).collect() };
    // No commit yet: nothing can have been committed outside the app.
    let Ok(head) = git(&wt.path, &["rev-parse", "--verify", "-q", "HEAD^{tree}"], None) else { return Ok(()) };
    let head = head.trim().to_owned();
    let file = crate::workspace::worktree::direct_head_path(wt)?;
    let last = std::fs::read_to_string(&file).ok().map(|t| t.trim().to_owned());
    if last.as_deref() == Some(head.as_str()) { return Ok(()); }
    let accepted = accepted_tree(wt)?;
    run_git(wt, &["read-tree", &accepted], None)?;
    let committed = match &last {
        Some(last) => names(git(&wt.path, &["diff", "--name-only", "-z", "--no-renames", last, &head], None)?),
        // A run from before `<run>.head`: files that differ from HEAD in the accepted tree but
        // already match HEAD on disk, and that HEAD has (a deletion of a file never committed
        // looks the same on disk). Intent-to-add, as in `pending`, so new files count as dirty.
        None => {
            let moved = names(git(&wt.path, &["diff", "--name-only", "-z", "--no-renames", &accepted, &head], None)?);
            crate::workspace::worktree::add_all_but_tg(|args| run_git(wt, args, None), &["-N", "--ignore-removal"])?;
            let dirty: std::collections::HashSet<String> = names(run_git(wt, &["diff", "--name-only", "-z", "--no-renames", &head], None)?).into_iter().collect();
            let in_head: std::collections::HashSet<String> = names(git(&wt.path, &["ls-tree", "-r", "-z", "--name-only", &head], None)?).into_iter().collect();
            moved.into_iter().filter(|p| !dirty.contains(p) && in_head.contains(p)).collect()
        }
    };
    if !committed.is_empty() {
        run_git(wt, &["--literal-pathspecs", "reset", "-q", "HEAD", "--pathspec-from-file=-", "--pathspec-file-nul"], Some(&nul_list(&committed)))?;
        save_accepted(wt)?;
    }
    std::fs::write(&file, &head)
        .map_err(|e| app_err!("workspace.acceptedSaveFailed", "Không lưu được phần thay đổi đã nhận: {detail}", detail = e))
}

/// After a commit from the app: a direct run counts these files as they now are in HEAD,
/// so they leave its changes and a later revert goes back to the committed version.
pub fn mark_committed(wt: &Worktree, paths: &[String]) -> Result<(), AppError> {
    if !wt.is_direct() || paths.is_empty() { return Ok(()); }
    pending(wt)?;
    run_git(wt, &["--literal-pathspecs", "reset", "-q", "HEAD", "--pathspec-from-file=-", "--pathspec-file-nul"], Some(&nul_list(paths)))?;
    save_accepted(wt)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::workspace::worktree::{tests::Repo, git};
    use std::fs;
    fn change(w: &Worktree) {
        let p = w.path.join("file.txt");
        let s = fs::read_to_string(&p).unwrap().replace("line 2\n", "changed 2\n").replace("line 28\n", "changed 28\n");
        fs::write(p, s).unwrap();
    }

    #[test] fn reviews_of_one_worktree_at_once_do_not_collide() {
        // The Changes tab asks for the diff and the user's own changes together.
        let r = Repo::new();
        let w = crate::workspace::worktree::direct(&r.0, "direct-run-race").unwrap();
        for i in 0..20 { r.write(&format!("f{i}.txt"), "agent\n"); }
        let handles: Vec<_> = (0..8).map(|i| {
            let w = w.clone();
            std::thread::spawn(move || if i % 2 == 0 { exclusive(&w, || pending(&w).map(|_| ())) } else { exclusive(&w, || own_changes(&w).map(|_| ())) })
        }).collect();
        for h in handles { h.join().unwrap().unwrap(); }
    }

    #[test] fn locks_over_two_folders_exclude_each_other_and_never_deadlock() {
        // A draft's apply locks its draft and the repo; another draft of the same repo, the other way round.
        let (a, b) = (std::env::temp_dir().join("tg-lock-a"), std::env::temp_dir().join("tg-lock-b"));
        let inside = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let handles: Vec<_> = (0..8).map(|i| {
            let (a, b, inside) = (a.clone(), b.clone(), inside.clone());
            std::thread::spawn(move || for _ in 0..50 {
                let dirs = if i % 2 == 0 { [a.as_path(), b.as_path()] } else { [b.as_path(), a.as_path()] };
                exclusive_in(&dirs, || {
                    assert_eq!(inside.fetch_add(1, std::sync::atomic::Ordering::SeqCst), 0, "two holders at once");
                    inside.fetch_sub(1, std::sync::atomic::Ordering::SeqCst);
                });
            })
        }).collect();
        // A lock-order regression must fail here, not hang the test run.
        let (done, wait) = std::sync::mpsc::channel();
        std::thread::spawn(move || { for h in handles { h.join().unwrap(); } let _ = done.send(()); });
        wait.recv_timeout(std::time::Duration::from_secs(20)).expect("the locks deadlocked");
    }

    #[test] fn direct_run_works_once_a_draft_made_tg() {
        // A draft (or a delegated child) leaves `.tg/` in the repo, ignored through info/exclude.
        let r = Repo::new();
        r.wt();
        assert!(r.0.join(".tg").exists());
        let w = crate::workspace::worktree::direct(&r.0, "direct-run-tg").unwrap();
        r.write("new.txt", "agent\n");
        let files = pending(&w).unwrap();
        assert_eq!(files.iter().map(|f| f.path.as_str()).collect::<Vec<_>>(), ["new.txt"]);
    }

    #[test] fn direct_run_leaves_out_tg_even_when_it_is_not_ignored() {
        let r = Repo::new();
        let w = crate::workspace::worktree::direct(&r.0, "direct-run-tg2").unwrap();
        r.write(".tg/worktrees/x/file.txt", "draft\n");
        r.write("new.txt", "agent\n");
        assert_eq!(pending(&w).unwrap().iter().map(|f| f.path.as_str()).collect::<Vec<_>>(), ["new.txt"]);
    }

    #[test] fn direct_run_reviews_only_the_agents_changes_in_the_real_folder() {
        let r = Repo::new();
        // The user's own work in progress: an unstaged edit, a staged file, an untracked file.
        r.write("mine.txt", "mine\n");
        git(&r.0, &["add", "mine.txt"], None).unwrap();
        git(&r.0, &["commit", "-m", "mine"], None).unwrap();
        r.write("mine.txt", "mine, edited\n");
        r.write("staged.txt", "staged\n");
        git(&r.0, &["add", "staged.txt"], None).unwrap();
        r.write("notes.txt", "untracked\n");
        let w = crate::workspace::worktree::direct(&r.0, "direct-run-1").unwrap();
        assert!(w.is_direct());
        assert_eq!(dunce::canonicalize(&w.path).unwrap(), dunce::canonicalize(&r.0).unwrap());
        assert!(pending(&w).unwrap().is_empty(), "the user's own changes are not the agent's");
        // The agent edits a tracked file, adds one and deletes one, right in the folder.
        change(&w);
        r.write("new.txt", "agent\n");
        r.write("gone.txt", "x\n");
        let staged_before = staged(&r.0).unwrap();
        let files = pending(&w).unwrap();
        assert_eq!(files.iter().map(|f| f.path.as_str()).collect::<Vec<_>>(), ["file.txt", "gone.txt", "new.txt"]);
        assert_eq!(staged(&r.0).unwrap(), staged_before, "reviewing must not touch the user's index");
        // Undo the new file before accepting the remaining changes.
        revert_files(&w, &s(&["new.txt"])).unwrap();
        assert!(!r.0.join("new.txt").exists());
        assert!(!pending(&w).unwrap().iter().any(|f| f.path == "new.txt"));
        accept_all(&r.0, &w).unwrap();
        assert_eq!(staged(&r.0).unwrap(), ["file.txt", "gone.txt", "staged.txt"]);
        assert!(pending(&w).unwrap().is_empty());
        // The user's files were never touched.
        assert_eq!(fs::read_to_string(r.0.join("mine.txt")).unwrap(), "mine, edited\n");
        assert_eq!(fs::read_to_string(r.0.join("notes.txt")).unwrap(), "untracked\n");
        // Discarding a direct run removes only the app's bookkeeping.
        crate::workspace::worktree::remove(&r.0, &w, true).unwrap();
        assert!(r.0.join("file.txt").exists() && r.0.join("mine.txt").exists());
        assert!(!crate::workspace::worktree::direct_files(&w).unwrap().0.exists());
    }

    /// The user's work before the run: an edited tracked file, a staged file, an untracked file.
    fn users_work(r: &Repo) {
        r.write("mine.txt", "mine\n");
        git(&r.0, &["add", "mine.txt"], None).unwrap();
        git(&r.0, &["commit", "-qm", "mine"], None).unwrap();
        r.write("mine.txt", "mine, edited\n");
        r.write("staged.txt", "staged\n");
        git(&r.0, &["add", "staged.txt"], None).unwrap();
        r.write("notes.txt", "untracked\n");
    }
    fn paths(files: &[FileDiff]) -> Vec<&str> { files.iter().map(|f| f.path.as_str()).collect() }
    fn s(v: &[&str]) -> Vec<String> { v.iter().map(|p| p.to_string()).collect() }

    #[test] fn own_changes_are_the_users_files_the_agent_did_not_touch() {
        let r = Repo::new();
        users_work(&r);
        let w = crate::workspace::worktree::direct(&r.0, "own-1").unwrap();
        change(&w);
        r.write("new.txt", "agent\n");
        // The agent also edits a file the user had already changed: it is the agent's now.
        r.write("mine.txt", "mine, edited by agent\n");
        assert_eq!(paths(&pending(&w).unwrap()), ["file.txt", "mine.txt", "new.txt"]);
        let own = own_changes(&w).unwrap();
        assert!(own.direct);
        assert_eq!(own.files, vec![OwnChange { path: "notes.txt".into(), status: "A".into() }, OwnChange { path: "staged.txt".into(), status: "A".into() }]);
        assert_eq!(own_changes(&r.wt()).unwrap(), OwnChanges { direct: false, files: vec![] }, "a draft has no own changes");
    }

    #[test] fn revert_goes_back_to_before_the_agent_not_to_head() {
        let r = Repo::new();
        users_work(&r);
        let w = crate::workspace::worktree::direct(&r.0, "revert-1").unwrap();
        change(&w);
        r.write("mine.txt", "agent rewrote it\n");
        r.write("new/deep.txt", "agent\n");
        fs::remove_file(r.0.join("staged.txt")).unwrap();
        assert_eq!(paths(&pending(&w).unwrap()), ["file.txt", "mine.txt", "new/deep.txt", "staged.txt"]);
        revert_files(&w, &s(&["mine.txt", "new/deep.txt", "staged.txt"])).unwrap();
        // The user's uncommitted edit comes back, not the committed "mine\n".
        assert_eq!(fs::read_to_string(r.0.join("mine.txt")).unwrap(), "mine, edited\n");
        assert!(!r.0.join("new/deep.txt").exists());
        assert_eq!(fs::read_to_string(r.0.join("staged.txt")).unwrap(), "staged\n");
        assert_eq!(paths(&pending(&w).unwrap()), ["file.txt"]);
        assert_eq!(staged(&r.0).unwrap(), ["staged.txt"], "the user's index is untouched");
        assert!(revert_files(&w, &s(&["notes.txt"])).is_err(), "not the agent's change");
    }

    #[test] fn revert_in_a_draft_changes_only_the_draft() {
        let r = Repo::new();
        let w = r.wt();
        change(&w);
        fs::write(w.path.join("new.txt"), "agent\n").unwrap();
        revert_files(&w, &s(&["file.txt", "new.txt"])).unwrap();
        assert!(pending(&w).unwrap().is_empty());
        assert!(!w.path.join("new.txt").exists());
    }

    #[test] fn commit_preview_has_the_diff_of_tracked_files_and_the_start_of_new_ones() {
        let r = Repo::new();
        r.write("file.txt", "changed\n");
        r.write("new.txt", "hello\nworld\n");
        r.write("other.txt", "not chosen\n");
        let text = commit_preview(&r.0, &s(&["file.txt", "new.txt"]), 10_000).unwrap();
        assert!(text.contains("+changed"), "{text}");
        assert!(text.contains("-line 1"), "{text}");
        assert!(text.contains("new file: new.txt\n+hello\n+world\n"), "{text}");
        assert!(!text.contains("not chosen"));
        assert_eq!(commit_preview(&r.0, &s(&["file.txt"]), 5).unwrap().chars().count(), 7, "cut, then an ellipsis line");
        assert!(commit_preview(&r.0, &[], 100).is_err());
        assert_eq!(recent_subjects(&r.0, 3), ["base"]);
    }

    #[test] fn commit_files_takes_only_the_chosen_files_and_keeps_the_users_staging() {
        let r = Repo::new();
        users_work(&r);
        let w = crate::workspace::worktree::direct(&r.0, "commit-1").unwrap();
        change(&w);
        r.write("new.txt", "agent\n");
        r.write("other.txt", "agent, not chosen\n");
        let hash = commit_files(&r.0, &s(&["file.txt", "new.txt"]), "agent work").unwrap();
        assert_eq!(hash, git(&r.0, &["rev-parse", "HEAD"], None).unwrap().trim());
        let committed = git(&r.0, &["show", "--name-only", "--format=", "HEAD"], None).unwrap();
        assert_eq!(committed.lines().collect::<Vec<_>>(), ["file.txt", "new.txt"]);
        assert_eq!(staged(&r.0).unwrap(), ["staged.txt"], "what the user staged stays staged");
        assert_eq!(fs::read_to_string(r.0.join("mine.txt")).unwrap(), "mine, edited\n");
        // Committed files leave the run's changes; reverting later goes back to the commit.
        mark_committed(&w, &s(&["file.txt", "new.txt"])).unwrap();
        assert_eq!(paths(&pending(&w).unwrap()), ["other.txt"]);
        r.write("new.txt", "agent, again\n");
        revert_files(&w, &s(&["new.txt"])).unwrap();
        assert_eq!(fs::read_to_string(r.0.join("new.txt")).unwrap(), "agent\n");
        assert!(commit_files(&r.0, &[], "x").is_err());
        assert!(commit_files(&r.0, &s(&["other.txt"]), "  ").is_err());
    }

    #[test] fn commit_files_commits_a_deletion() {
        let r = Repo::new();
        let w = crate::workspace::worktree::direct(&r.0, "commit-2").unwrap();
        fs::remove_file(r.0.join("file.txt")).unwrap();
        commit_files(&r.0, &s(&["file.txt"]), "remove").unwrap();
        assert!(git(&r.0, &["ls-files"], None).unwrap().trim().is_empty());
        mark_committed(&w, &s(&["file.txt"])).unwrap();
        assert!(pending(&w).unwrap().is_empty());
    }

    #[test] fn direct_accept_all_stages_everything_pending() {
        let r = Repo::new();
        let w = crate::workspace::worktree::direct(&r.0, "direct-run-2").unwrap();
        change(&w);
        r.write("new.txt", "agent\n");
        assert_eq!(accept_all(&r.0, &w).unwrap(), 2);
        assert!(pending(&w).unwrap().is_empty());
        assert_eq!(staged(&r.0).unwrap(), ["file.txt", "new.txt"]);
    }

    #[test] fn direct_run_drops_what_was_committed_outside_the_app() {
        let r = Repo::new();
        let w = crate::workspace::worktree::direct(&r.0, "direct-run-3").unwrap();
        // The agent (or a terminal) writes files, then commits them on its own.
        change(&w);
        r.write("docs/mock.html", "<html></html>\n");
        r.write("gone.txt", "x\n");
        git(&r.0, &["add", "-A"], None).unwrap();
        git(&r.0, &["commit", "-qm", "mockup"], None).unwrap();
        r.write("later.txt", "not committed\n");
        assert_eq!(paths(&pending(&w).unwrap()), ["later.txt"], "committed files leave the run's changes, as in git status");
        // An edit after the commit shows only what changed since that commit.
        r.write("docs/mock.html", "<html>v2</html>\n");
        let files = pending(&w).unwrap();
        assert_eq!(paths(&files), ["docs/mock.html", "later.txt"]);
        assert!(files[0].patch_header.contains("docs/mock.html") && files[0].hunks[0].lines.contains(&"-<html></html>".to_string()), "{:?}", files[0].hunks);
        // A committed deletion leaves too; reverting goes back to the commit, not to the run's start.
        git(&r.0, &["rm", "-q", "gone.txt"], None).unwrap();
        git(&r.0, &["commit", "-qm", "remove"], None).unwrap();
        assert_eq!(paths(&pending(&w).unwrap()), ["docs/mock.html", "later.txt"]);
        revert_files(&w, &s(&["docs/mock.html"])).unwrap();
        assert_eq!(fs::read_to_string(r.0.join("docs/mock.html")).unwrap(), "<html></html>\n");
        // Keeping a change the agent only staged still goes through review.
        let w = crate::workspace::worktree::direct(&r.0, "direct-run-4").unwrap();
        r.write("b.txt", "b\n");
        git(&r.0, &["add", "b.txt"], None).unwrap();
        assert_eq!(accept_all(&r.0, &w).unwrap(), 1);
        assert!(pending(&w).unwrap().is_empty());
    }

    #[test] fn branches_leave_out_the_apps_own() {
        let r = Repo::new();
        let _ = r.wt();
        git(&r.0, &["branch", "feature/x"], None).unwrap();
        let mut b = crate::workspace::worktree::branches(&r.0).unwrap();
        b.sort();
        assert!(b.contains(&"feature/x".to_string()));
        assert!(b.iter().all(|x| !x.starts_with("tg/")), "{b:?}");
    }

    #[test] fn agent_staged_changes_stay_pending() {
        let r = Repo::new(); let w = r.wt(); change(&w);
        git(&w.path, &["add", "-A"], None).unwrap();
        let files = pending(&w).unwrap();
        assert_eq!(files.len(), 1);
        assert_eq!(files[0].hunks.len(), 2);
    }

    fn agent_updates_after_accept(commit_changes: bool) {
        let r = Repo::new(); let w = r.wt(); change(&w);
        let files = pending(&w).unwrap();
        assert_eq!(files[0].hunks.len(), 2);
        accept_all(&r.0, &w).unwrap();
        assert!(pending(&w).unwrap().is_empty());
        let accepted = fs::read_to_string(w.path.join("file.txt")).unwrap();
        fs::write(w.path.join("file.txt"), accepted.replace("line 15\n", "later edit\n")).unwrap();
        let remaining = pending(&w).unwrap()[0].hunks[0].id.clone();
        fs::write(w.path.join("extra.txt"), "later change\n").unwrap();
        git(&w.path, &["add", "-A"], None).unwrap();
        if commit_changes {
            git(&w.path, &["commit", "-m", "agent changes"], None).unwrap();
        }
        let left = pending(&w).unwrap();
        let file = left.iter().find(|f| f.path == "file.txt").expect("later edit stays pending");
        assert_eq!(file.hunks.len(), 1);
        assert_eq!(file.hunks[0].id, remaining);
        assert_eq!(fs::read_to_string(r.0.join("file.txt")).unwrap(), accepted);
        assert!(left.iter().any(|f| f.path == "extra.txt"));
        assert_eq!(git(&w.path, &["rev-parse", "HEAD"], None).unwrap().trim(), w.base);
        assert_eq!(pending(&w).unwrap(), left);
    }

    #[test] fn agent_commit_keeps_accepted_changes_accepted() {
        agent_updates_after_accept(true);
    }

    #[test] fn agent_stage_after_accept_does_not_reopen_accepted() {
        agent_updates_after_accept(false);
    }

    #[test] fn accept_all_includes_agent_staged_changes() {
        let r = Repo::new(); let w = r.wt(); change(&w);
        fs::write(w.path.join("new.txt"), "new\n").unwrap();
        git(&w.path, &["add", "-A"], None).unwrap();
        assert_eq!(accept_all(&r.0, &w).unwrap(), 2);
        assert_eq!(fs::read(r.0.join("file.txt")).unwrap(), fs::read(w.path.join("file.txt")).unwrap());
        assert_eq!(fs::read_to_string(r.0.join("new.txt")).unwrap(), "new\n");
        assert!(pending(&w).unwrap().is_empty());
    }

    #[test] fn staged_lists_every_staged_file_of_repo() {
        let r = Repo::new(); let w = r.wt(); change(&w);
        r.write("a user.txt", "user staged\n");
        // Windows forbids newlines in filenames; Unix also exercises NUL separation.
        let special = if cfg!(windows) { "tệp x.txt" } else { "tệp\nx.txt" };
        r.write(special, "user staged\n");
        git(&r.0, &["add", "a user.txt", special], None).unwrap();
        r.write("unstaged.txt", "not staged\n");
        accept_all(&r.0, &w).unwrap();
        assert_eq!(staged(&r.0).unwrap(), vec!["a user.txt", "file.txt", special]);
    }

    #[test] fn accept_all_applies_text_new_deleted_and_binary_files() {
        let r = Repo::new();
        r.write("gone.txt", "bye\n");
        git(&r.0, &["add", "."], None).unwrap();
        git(&r.0, &["commit", "-m", "gone"], None).unwrap();
        let w = r.wt();
        change(&w);
        fs::create_dir_all(w.path.join("thư mục")).unwrap();
        fs::write(w.path.join("thư mục/mới.txt"), "mới\n").unwrap();
        fs::write(w.path.join("img.bin"), [0u8, 1, 2, 255]).unwrap();
        fs::remove_file(w.path.join("gone.txt")).unwrap();
        assert_eq!(accept_all(&r.0, &w).unwrap(), 4);
        assert!(pending(&w).unwrap().is_empty());
        assert!(fs::read_to_string(r.0.join("file.txt")).unwrap().contains("changed 28\n"));
        assert_eq!(fs::read_to_string(r.0.join("thư mục/mới.txt")).unwrap(), "mới\n");
        assert_eq!(fs::read(r.0.join("img.bin")).unwrap(), vec![0u8, 1, 2, 255]);
        assert!(!r.0.join("gone.txt").exists());
        commit(&r.0, "use this").unwrap();
        assert!(git(&r.0, &["status", "--porcelain"], None).unwrap().is_empty());
        let err = accept_all_coded(&r.0, &w).unwrap_err();
        assert_eq!(err.code, "workspace.nothingToApply");
        assert_eq!(err.message, "Không còn thay đổi nào để áp dụng.");
    }

    #[test] fn accept_all_conflict_changes_nothing() {
        let r = Repo::new();
        let w = r.wt();
        change(&w);
        fs::write(w.path.join("new.txt"), "x\n").unwrap();
        // The user (or another agent's accepted run) changed line 28 too.
        let p = r.0.join("file.txt");
        fs::write(&p, fs::read_to_string(&p).unwrap().replace("line 28\n", "user 28\n")).unwrap();
        let before = git(&r.0, &["status", "--porcelain"], None).unwrap();
        assert!(accept_all(&r.0, &w).is_err());
        assert_eq!(git(&r.0, &["status", "--porcelain"], None).unwrap(), before);
        assert!(!r.0.join("new.txt").exists());
        assert_eq!(pending(&w).unwrap().len(), 2);
    }

    #[test] fn hunk_id_ignores_line_numbers() {
        let a = parse_unified("diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1 +1 @@\n-a\n+b\n");
        let b = parse_unified("diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -20 +30 @@\n-a\n+b\n");
        assert_eq!(a[0].hunks[0].id, b[0].hunks[0].id);
    }
    #[test] fn binary_path_keeps_directory_named_b() {
        let files = parse_unified("diff --git a/b/image b/b/image\nBinary files a/b/image and b/b/image differ\n");
        assert_eq!(files[0].path, "b/image");
    }
    #[test] fn quoted_octal_paths_are_decoded() {
        let f = parse_unified("diff --git \"a/\\303\\251.txt\" \"b/\\303\\251.txt\"\n--- \"a/\\303\\251.txt\"\n+++ \"b/\\303\\251.txt\"\n@@ -1 +1 @@\n-a\n+b\n");
        assert_eq!(f[0].path, "é.txt");
    }
    #[test] fn binary_and_missing_hunk_return_errors() {
        let r = Repo::new(); let w = r.wt();
        fs::write(w.path.join("binary"), [0, 1, 2]).unwrap();
        let f = pending(&w).unwrap();
        assert!(f[0].binary);
        assert_eq!(selected_patch(&w, "binary", "unknown").unwrap_err().code, "workspace.binaryHunk");
        assert!(selected_patch(&w, "missing", "unknown").is_err());
    }
    #[test] fn no_newline_accept_and_reject() {
        for accept in [true, false] {
            let r = Repo::new(); let w = r.wt();
            fs::write(w.path.join("new.txt"), "no newline").unwrap();
            if accept {
                accept_all(&r.0, &w).unwrap();
                assert_eq!(fs::read_to_string(r.0.join("new.txt")).unwrap(), "no newline");
            } else { revert_files(&w, &s(&["new.txt"])).unwrap(); }
            assert!(pending(&w).unwrap().is_empty());
        }
    }
    #[test] fn index_mismatch_leaves_both_indexes_untouched() {
        let r = Repo::new(); let w = r.wt(); change(&w);
        pending(&w).unwrap();
        let original = fs::read(r.0.join("file.txt")).unwrap();
        r.write("file.txt", "staged user change\n");
        git(&r.0, &["add", "file.txt"], None).unwrap();
        fs::write(r.0.join("file.txt"), &original).unwrap();
        let before = git(&r.0, &["diff", "--cached"], None).unwrap();
        let wt_before = git(&w.path, &["diff", "--cached"], None).unwrap();
        assert!(accept_all(&r.0, &w).is_err());
        assert_eq!(before, git(&r.0, &["diff", "--cached"], None).unwrap());
        assert_eq!(wt_before, git(&w.path, &["diff", "--cached"], None).unwrap());
        assert_eq!(fs::read(r.0.join("file.txt")).unwrap(), original);
    }
    #[test] fn parse_quoted_and_unicode_paths() {
        let f = parse_unified("diff --git \"a/a b\" \"b/a b\"\n--- \"a/a b\"\n+++ \"b/a b\"\n@@ -1 +1 @@\n-a\n+b\n");
        assert_eq!(f[0].path, "a b");
        let r = Repo::new(); let w = r.wt();
        fs::write(w.path.join("tệp.txt"), "hello\n").unwrap();
        assert_eq!(pending(&w).unwrap()[0].path, "tệp.txt");
    }
    #[test] fn parse_new_deleted_and_binary() {
        let f = parse_unified("diff --git a/x b/x\nnew file mode 100644\n--- /dev/null\n+++ b/x\n@@ -0,0 +1 @@\n+x\ndiff --git a/y b/y\ndeleted file mode 100644\nBinary files a/y and /dev/null differ\n");
        assert_eq!(f[0].status, "A"); assert_eq!(f[1].status, "D"); assert!(f[1].binary);
    }
    #[test] fn parse_no_newline_marker() {
        let f = parse_unified("diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1 +1 @@\n-a\n+b\n\\ No newline at end of file\n");
        assert_eq!(f[0].hunks[0].lines.last().unwrap(), "\\ No newline at end of file");
        assert_eq!(f[0].hunks[0].added, 1);
    }
    // core.autocrlf=true is Git for Windows' default: files on disk are CRLF, blobs are LF.
    #[test] fn review_flow_works_with_autocrlf() {
        let r = Repo::new();
        git(&r.0, &["config", "core.autocrlf", "true"], None).unwrap();
        fs::remove_file(r.0.join("file.txt")).unwrap();
        git(&r.0, &["checkout", "--", "file.txt"], None).unwrap();
        let w = r.wt();
        let original = fs::read_to_string(w.path.join("file.txt")).unwrap();
        assert!(original.contains("line 2\r\n"), "the worktree must start with CRLF");

        // An agent may keep the CRLF ending or write a bare LF line.
        let edited = original
            .replace("line 2\r\n", "two\r\n")
            .replace("line 25\r\n", "twenty five\n");
        fs::write(w.path.join("file.txt"), edited).unwrap();

        let files = pending(&w).unwrap();
        assert_eq!(files[0].hunks.len(), 2);
        accept_all(&r.0, &w).unwrap();

        let repo_file = fs::read_to_string(r.0.join("file.txt")).unwrap();
        assert!(repo_file.contains("two\r\n"));
        assert!(repo_file.contains("twenty five\r\n"));
        assert!(!repo_file.replace("\r\n", "").contains('\n'), "line endings must stay CRLF");
        assert!(pending(&w).unwrap().is_empty());

        // Reverting a later edit restores the accepted tree, with CRLF on disk.
        fs::write(w.path.join("file.txt"), repo_file.replace("twenty five\r\n", "later edit\n")).unwrap();
        revert_files(&w, &s(&["file.txt"])).unwrap();
        assert!(pending(&w).unwrap().is_empty());
        assert_eq!(fs::read_to_string(w.path.join("file.txt")).unwrap(), repo_file);

        commit(&r.0, "fix").unwrap();
        let committed = git(&r.0, &["show", "HEAD:file.txt"], None).unwrap();
        assert!(committed.contains("two\n") && !committed.contains('\r'), "blobs stay LF");
    }

    #[test] fn path_with_space_and_unicode_accepts() {
        let r = Repo::new(); let w = r.wt(); let path = "thư mục có dấu cách/tệp mới.txt";
        fs::create_dir_all(w.path.join("thư mục có dấu cách")).unwrap();
        fs::write(w.path.join(path), "hello\n").unwrap();
        let f = pending(&w).unwrap();
        assert_eq!(f[0].path, path);
        accept_all(&r.0, &w).unwrap();
        assert_eq!(fs::read_to_string(r.0.join(path)).unwrap(), "hello\n");
    }
    #[test] fn accept_conflict_leaves_both_sides_untouched() {
        let r = Repo::new(); let w = r.wt(); change(&w);
        pending(&w).unwrap(); r.write("file.txt", "user edit\n");
        let before = [git(&r.0, &["status", "--porcelain"], None).unwrap(), git(&w.path, &["status", "--porcelain"], None).unwrap()];
        let content = fs::read(w.path.join("file.txt")).unwrap();
        assert!(accept_all(&r.0, &w).is_err());
        assert_eq!(before, [git(&r.0, &["status", "--porcelain"], None).unwrap(), git(&w.path, &["status", "--porcelain"], None).unwrap()]);
        assert_eq!(fs::read(w.path.join("file.txt")).unwrap(), content);
        assert_eq!(fs::read_to_string(r.0.join("file.txt")).unwrap(), "user edit\n");
    }
    #[test] fn agent_commit_still_appears_in_pending() {
        let r = Repo::new(); let w = r.wt(); change(&w);
        git(&w.path, &["add", "."], None).unwrap();
        git(&w.path, &["commit", "-m", "agent"], None).unwrap();
        assert_eq!(pending(&w).unwrap()[0].hunks.len(), 2);
        assert_eq!(crate::workspace::worktree::list(&r.0).unwrap()[0].base, w.base);
    }
    #[test] fn commit_only_contains_accepted_changes() {
        let r = Repo::new(); let w = r.wt(); change(&w);
        accept_all(&r.0, &w).unwrap();
        fs::write(w.path.join("later.txt"), "not accepted\n").unwrap();
        r.write("untracked.txt", "keep");
        let hash = commit(&r.0, "accepted").unwrap();
        let s = git(&r.0, &["show", &format!("{hash}:file.txt")], None).unwrap();
        assert!(s.contains("changed 2\n")); assert!(s.contains("changed 28\n"));
        assert!(git(&r.0, &["show", &format!("{hash}:untracked.txt")], None).is_err());
        assert!(git(&r.0, &["show", &format!("{hash}:later.txt")], None).is_err());
        assert_eq!(paths(&pending(&w).unwrap()), ["later.txt"]);
    }
}
