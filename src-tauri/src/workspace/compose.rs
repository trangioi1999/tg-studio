//! Composite worktrees: hunks picked from several runs of one parallel group, applied
//! on top of their shared base, so the mix can be tested before it reaches the repo.

use std::{collections::HashMap, path::{Path, PathBuf}, sync::Mutex, time::Duration};

use serde::{Deserialize, Serialize};
use tauri::State;

use crate::{workspace::diff::{self, FileDiff}, store::Store, workspace::worktree::{self, Worktree}};
use crate::AppError;

const CHECK_TIMEOUT: Duration = Duration::from_secs(600);

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Pick {
    pub run_id: String,
    pub path: String,
    pub hunk_id: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Composite {
    pub id: String,
    pub files: Vec<FileDiff>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CheckResult {
    /// None: killed (timeout) or ended by a signal.
    pub code: Option<i32>,
    pub output: String,
    pub truncated: bool,
    pub duration_ms: u64,
}

/// Live composites by id. They are scratch space: not kept across restarts.
#[derive(Default)]
pub struct Composites(Mutex<HashMap<String, (PathBuf, Worktree)>>);

/// Applies each picked hunk, in order, to a new worktree at the sources' common base.
/// Any hunk that does not apply removes the composite and names the hunk.
pub fn compose(repo: &Path, id: &str, sources: &HashMap<String, Worktree>, picks: &[Pick]) -> Result<Worktree, AppError> {
    if picks.is_empty() { return Err(nothing_picked()); }
    let mut bases = sources.values().map(|w| w.base.as_str());
    let base = bases.next().ok_or_else(|| app_err!("workspace.composeNoSource", "Không có bản nào để ghép."))?;
    if bases.any(|b| b != base) { return Err(app_err!("workspace.composeBaseMismatch", "Các bản không cùng commit gốc nên không ghép được.")); }
    // Read every patch first: a missing hunk should not leave a half-built worktree behind.
    let patches = picks.iter().map(|p| {
        let wt = sources.get(&p.run_id).ok_or_else(|| app_err!("workspace.runNotFound", "Không tìm thấy lượt chạy {id}.", id = &p.run_id))?;
        diff::selected_patch(wt, &p.path, &p.hunk_id).map(|patch| (p, patch))
    }).collect::<Result<Vec<_>, AppError>>()?;
    let wt = worktree::create_at_coded(repo, "mix", "ban-ghep", id, Some(base))?;
    for (pick, patch) in patches {
        if let Err(e) = worktree::git(&wt.path, &["apply", "--recount"], Some(patch.as_bytes())) {
            let _ = worktree::remove(repo, &wt, true);
            return Err(app_err!("workspace.composeConflict", "Thay đổi ở {path} không ghép được với các thay đổi đã chọn trước đó (trùng chỗ sửa). {detail}", path = &pick.path, detail = e));
        }
    }
    Ok(wt)
}

/// Runs the user's own command (e.g. `npm test`) through the system shell in `cwd`.
pub async fn run_check(cwd: &Path, command: &str) -> Result<CheckResult, AppError> {
    super::hooks::run_script(cwd, command, &[], CHECK_TIMEOUT).await
}

fn nothing_picked() -> AppError { app_err!("workspace.composeEmpty", "Hãy chọn ít nhất một thay đổi để ghép.") }

fn get(state: &Composites, id: &str) -> Result<(PathBuf, Worktree), AppError> {
    state.0.lock().map_err(|_| app_err!("workspace.compositeReadFailed", "Không đọc được bản ghép."))?
        .get(id).cloned().ok_or_else(|| app_err!("workspace.compositeGone", "Bản ghép không còn. Hãy tạo lại."))
}

#[tauri::command(async)]
pub fn compose_runs(store: State<'_, Store>, state: State<'_, Composites>, picks: Vec<Pick>) -> Result<Composite, AppError> {
    let mut repo: Option<PathBuf> = None;
    let mut sources = HashMap::new();
    for pick in &picks {
        if sources.contains_key(&pick.run_id) { continue; }
        let (r, wt) = store.run_worktree(&pick.run_id).map_err(|e| app_err!("workspace.runDraftMissing", "Không tìm thấy bản nháp của lượt chạy: {detail}", detail = e))?;
        if repo.as_ref().is_some_and(|known| known != &r) { return Err(app_err!("workspace.composeRepoMismatch", "Các bản thuộc những repo khác nhau.")); }
        repo = Some(r);
        sources.insert(pick.run_id.clone(), wt);
    }
    let repo = repo.ok_or_else(nothing_picked)?;
    let id = uuid::Uuid::new_v4().to_string();
    let wt = compose(&repo, &id, &sources, &picks)?;
    let files = diff::pending(&wt)?;
    state.0.lock().map_err(|_| app_err!("workspace.compositeSaveFailed", "Không lưu được bản ghép."))?.insert(id.clone(), (repo, wt));
    Ok(Composite { id, files })
}

#[tauri::command]
pub async fn check_composite(state: State<'_, Composites>, id: String, command: String) -> Result<CheckResult, AppError> {
    let (_, wt) = get(&state, &id)?;
    run_check(&wt.path, &command).await
}

#[tauri::command(async)]
pub fn apply_composite(state: State<'_, Composites>, tasks: State<'_, crate::tasks::TaskRuns>, id: String) -> Result<usize, AppError> {
    let (repo, wt) = get(&state, &id)?;
    tasks.quiet_in(None, &[(&wt.path, None), (&repo, Some(crate::tasks::changes::BUSY_REPO))], || diff::accept_all(&repo, &wt)).map_err(AppError::from)
}

#[tauri::command(async)]
pub fn commit_composite(state: State<'_, Composites>, tasks: State<'_, crate::tasks::TaskRuns>, id: String, message: String) -> Result<String, AppError> {
    let (repo, wt) = get(&state, &id)?;
    tasks.quiet_in(None, &[(&wt.path, None), (&repo, Some(crate::tasks::changes::BUSY_REPO))], || diff::commit(&repo, &message)).map_err(AppError::from)
}

#[tauri::command(async)]
pub fn discard_composite(state: State<'_, Composites>, id: String) -> Result<(), AppError> {
    let (repo, wt) = get(&state, &id)?;
    worktree::remove_coded(&repo, &wt, true)?;
    state.0.lock().map_err(|_| app_err!("workspace.compositeUpdateFailed", "Không cập nhật được bản ghép."))?.remove(&id);
    Ok(())
}

#[cfg(test)]
mod tests {
    #[cfg(unix)]
    use std::time::Instant;
    #[cfg(unix)]
    use super::super::hooks::OUTPUT_LIMIT;
    #[cfg(unix)]
    #[tokio::test]
    async fn check_keeps_only_the_tail_of_huge_output() {
        let result = run_check(&std::env::temp_dir(), "yes x | head -c 3000000; echo KET-THUC").await.unwrap();
        assert!(result.truncated);
        assert!(result.output.len() <= OUTPUT_LIMIT);
        assert!(result.output.contains("KET-THUC"));
        assert_eq!(result.code, Some(0));
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn check_returns_though_a_background_process_holds_the_pipes() {
        let started = Instant::now();
        let result = tokio::time::timeout(Duration::from_secs(10), run_check(&std::env::temp_dir(), "sleep 30 & echo xong")).await.unwrap().unwrap();
        assert!(result.output.contains("xong"));
        assert!(started.elapsed() < Duration::from_secs(8));
    }

    use super::*;
    use crate::workspace::worktree::tests::Repo;
    use std::fs;

    fn edit(wt: &Worktree, from: &str, to: &str) {
        let p = wt.path.join("file.txt");
        fs::write(&p, fs::read_to_string(&p).unwrap().replace(from, to)).unwrap();
    }
    fn two_runs(r: &Repo) -> (Worktree, Worktree) {
        let a = worktree::create(&r.0, "claude", "t", "aaaaaaaa-1").unwrap();
        let b = worktree::create(&r.0, "codex", "t", "bbbbbbbb-2").unwrap();
        // Each run changes the top and the bottom of the file.
        edit(&a, "line 2\n", "A top\n"); edit(&a, "line 28\n", "A bottom\n");
        edit(&b, "line 2\n", "B top\n"); edit(&b, "line 28\n", "B bottom\n");
        (a, b)
    }
    fn hunk(wt: &Worktree, text: &str) -> Pick {
        let h = diff::pending(wt).unwrap().remove(0).hunks.into_iter().find(|h| h.lines.iter().any(|l| l.contains(text))).unwrap();
        Pick { run_id: wt.run_id.clone(), path: "file.txt".into(), hunk_id: h.id }
    }

    #[test]
    fn mixes_hunks_from_two_runs_then_applies_and_commits() {
        let r = Repo::new();
        let (a, b) = two_runs(&r);
        let sources = HashMap::from([(a.run_id.clone(), a.clone()), (b.run_id.clone(), b.clone())]);
        let mix = compose(&r.0, "mix-1", &sources, &[hunk(&a, "A top"), hunk(&b, "B bottom")]).unwrap();
        let text = fs::read_to_string(mix.path.join("file.txt")).unwrap();
        assert!(text.contains("A top\n") && text.contains("B bottom\n") && !text.contains("B top") && !text.contains("A bottom"));
        // Nothing in the repo or the source runs changed.
        assert!(fs::read_to_string(r.0.join("file.txt")).unwrap().contains("line 2\n"));
        assert_eq!(diff::pending(&a).unwrap()[0].hunks.len(), 2);
        assert_eq!(diff::accept_all(&r.0, &mix).unwrap(), 1);
        diff::commit(&r.0, "ghép").unwrap();
        let text = fs::read_to_string(r.0.join("file.txt")).unwrap();
        assert!(text.contains("A top\n") && text.contains("B bottom\n"));
        worktree::remove(&r.0, &mix, true).unwrap();
    }

    #[test]
    fn overlapping_picks_fail_and_leave_no_worktree() {
        let r = Repo::new();
        let (a, b) = two_runs(&r);
        let sources = HashMap::from([(a.run_id.clone(), a.clone()), (b.run_id.clone(), b.clone())]);
        let err = compose(&r.0, "mix-2", &sources, &[hunk(&a, "A top"), hunk(&b, "B top")]).unwrap_err();
        assert_eq!(err.code, "workspace.composeConflict");
        assert!(err.message.contains("file.txt"), "{err}");
        assert_eq!(worktree::list(&r.0).unwrap().len(), 2);
        assert_eq!(compose(&r.0, "mix-3", &sources, &[]).unwrap_err().code, "workspace.composeEmpty");
        let missing = Pick { run_id: a.run_id.clone(), path: "file.txt".into(), hunk_id: "nope".into() };
        assert!(compose(&r.0, "mix-4", &sources, &[missing]).is_err());
        assert_eq!(worktree::list(&r.0).unwrap().len(), 2);
    }

    #[test]
    fn runs_from_different_bases_are_refused() {
        let r = Repo::new();
        let a = worktree::create(&r.0, "claude", "t", "aaaaaaaa-1").unwrap();
        r.write("other.txt", "x\n");
        worktree::git(&r.0, &["add", "."], None).unwrap();
        worktree::git(&r.0, &["commit", "-m", "moved"], None).unwrap();
        let b = worktree::create(&r.0, "codex", "t", "bbbbbbbb-2").unwrap();
        edit(&a, "line 2\n", "A\n");
        let sources = HashMap::from([(a.run_id.clone(), a.clone()), (b.run_id.clone(), b)]);
        assert_eq!(compose(&r.0, "mix", &sources, &[hunk(&a, "A")]).unwrap_err().code, "workspace.composeBaseMismatch");
    }

    #[tokio::test]
    async fn empty_check_and_missing_composite_have_codes() {
        assert_eq!(run_check(&std::env::temp_dir(), "  ").await.unwrap_err().code, "workspace.emptyCommand");
        assert_eq!(get(&Composites::default(), "gone").unwrap_err().code, "workspace.compositeGone");
    }

    #[tokio::test]
    async fn check_reports_exit_code_and_both_streams() {
        let dir = std::env::temp_dir();
        #[cfg(not(windows))]
        let (ok, bad) = ("echo xin chào", "echo out; echo err 1>&2; exit 3");
        #[cfg(windows)]
        // PowerShell's echo writes each word on its own line.
        let (ok, bad) = ("Write-Output 'xin chao'", "Write-Output out; [Console]::Error.WriteLine('err'); exit 3");
        let r = run_check(&dir, ok).await.unwrap();
        assert_eq!(r.code, Some(0));
        assert!(r.output.contains("xin ch"));
        let r = run_check(&dir, bad).await.unwrap();
        assert_eq!(r.code, Some(3));
        assert!(r.output.contains("out") && r.output.contains("err"));
        assert!(run_check(&dir, "  ").await.is_err());
    }
}
