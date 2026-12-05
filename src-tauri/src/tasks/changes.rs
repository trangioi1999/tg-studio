//! A run's changes and files: diff, keep or drop, revert, commit, read and write. None of them while an agent writes in the same folder.

use super::*;
use crate::AppError;

/// Shown when another agent writes in the user's repo.
pub(crate) const BUSY_REPO: Busy = || app_err!("task.repoBusy", "Một agent đang sửa trong thư mục của bạn. Hãy chờ nó xong rồi làm tiếp.");

pub(super) fn stored_worktree(store: &Store, id: &str) -> Result<(PathBuf, Worktree), AppError> {
    store.run_worktree(id).map_err(|e| app_err!("task.draftMissing", "Không tìm thấy bản nháp của lượt chạy: {detail}", detail = e))
}
#[tauri::command(async)]
pub fn get_diff(store: State<'_, Store>, run_id: String) -> Result<Vec<FileDiff>, AppError> {
    let (_, wt) = stored_worktree(&store, &run_id)?;
    diff::exclusive(&wt, || diff::pending(&wt)).map_err(AppError::from)
}
#[tauri::command(async)]
pub fn accept_all(store: State<'_, Store>, tasks: State<'_, TaskRuns>, run_id: String) -> Result<usize, AppError> {
    let (repo, wt) = stored_worktree(&store, &run_id)?;
    // Applying writes into the user's folder: not while an agent works there.
    let running: Busy = || app_err!("task.busyAccept", "Agent vẫn đang chạy. Hãy chờ agent xong rồi mới dùng bản này.");
    tasks.quiet_in(Some((&run_id, running)), &[(&wt.path, Some(running)), (&repo, Some(BUSY_REPO))], || diff::accept_all(&repo, &wt))
}
#[tauri::command(async)]
pub fn commit_accepted(store: State<'_, Store>, tasks: State<'_, TaskRuns>, run_id: String, message: String) -> Result<String, AppError> {
    let (repo, wt) = stored_worktree(&store, &run_id)?;
    // The commit takes what is in the repo now: not while an agent writes there. The draft's
    // own agent may go on working in its draft.
    tasks.quiet_in(None, &[(&wt.path, None), (&repo, Some(BUSY_REPO))], || diff::commit(&repo, &message))
}
/// Whether the run works in the user's folder, and the uncommitted files there it did not change.
#[tauri::command(async)]
pub fn own_changes(store: State<'_, Store>, run_id: String) -> Result<diff::OwnChanges, AppError> {
    let (_, wt) = stored_worktree(&store, &run_id)?;
    diff::exclusive(&wt, || diff::own_changes(&wt)).map_err(AppError::from)
}
#[tauri::command(async)]
pub fn revert_files(store: State<'_, Store>, tasks: State<'_, TaskRuns>, run_id: String, paths: Vec<String>) -> Result<(), AppError> {
    let (_, wt) = stored_worktree(&store, &run_id)?;
    let busy: Busy = || app_err!("task.busyRevert", "Agent đang sửa. Hãy dừng hoặc chờ agent xong rồi mới hoàn tác.");
    tasks.quiet_in(Some((&run_id, busy)), &[(&wt.path, Some(busy))], || diff::revert_files(&wt, &paths))
}
/// Commits the chosen files from the user's folder. Every direct run of the repository then
/// counts them as done, so they leave its list of changes.
#[tauri::command(async)]
pub fn commit_files(store: State<'_, Store>, tasks: State<'_, TaskRuns>, run_id: String, paths: Vec<String>, message: String) -> Result<String, AppError> {
    let (repo, wt) = stored_worktree(&store, &run_id)?;
    // Files are committed from the repo, whatever the run: a writer there would slip its edits
    // in (for a direct run that is its own agent too). The repo's lock also covers every direct
    // run's bookkeeping, as they all work in the repo.
    let busy: Busy = if wt.is_direct() { || app_err!("task.busyCommit", "Agent đang sửa. Hãy dừng hoặc chờ agent xong rồi mới commit.") } else { BUSY_REPO };
    tasks.quiet_in(None, &[(&wt.path, None), (&repo, Some(busy))], || -> Result<String, AppError> {
        let hash = diff::commit_files(&repo, &paths, &message)?;
        let runs = store.direct_worktrees(&repo.to_string_lossy()).map_err(|e| app_err!("task.committedHistoryUnreadable", "Đã commit {hash} nhưng không đọc được lịch sử: {detail}", hash = &hash[..7.min(hash.len())], detail = e))?;
        for wt in runs {
            if let Err(e) = diff::mark_committed(&wt, &paths) { eprintln!("Không cập nhật được thay đổi của {}: {e}", wt.run_id); }
        }
        Ok(hash)
    })
}
/// A commit message for the chosen files, written by `agent` (the conversation's, or the one
/// picked in the menu) without changing anything in the user's folder. Nothing is committed.
#[tauri::command]
pub async fn suggest_commit_message(app: AppHandle, run_id: String, paths: Vec<String>, agent: AgentKind, account: Option<String>) -> Result<String, AppError> {
    let (repo, _) = stored_worktree(&app.state::<Store>(), &run_id)?;
    let (preview, recent) = {
        let (repo, paths) = (repo.clone(), paths.clone());
        tauri::async_runtime::spawn_blocking(move || -> Result<_, AppError> { Ok((diff::commit_preview(&repo, &paths, 24_000)?, diff::recent_subjects(&repo, 8))) })
            .await.map_err(|e| e.to_string())??
    };
    // Gemini and Kiro have no read-only one-shot mode the app trusts: a short ACP session whose
    // every permission request is refused, so they answer from the prompt and edit nothing.
    if matches!(agent, AgentKind::Gemini | AgentKind::Kiro) {
        let launch = crate::accounts::launch::launch_env(&app.state::<Store>(), agent, account.as_deref())?;
        let text = crate::agents::options::ask_read_only(agent, &repo, &launch.env, &launch.unset, commit_prompt(&preview, &recent), Duration::from_secs(120)).await?;
        return clean_message(&text).ok_or_else(|| app_err!("task.commitMessageFailed", "Không viết được nội dung commit: {detail}", detail = "agent không trả lời"));
    }
    let bin = tauri::async_runtime::spawn_blocking(move || env::which(agent.binary()))
        .await.map_err(|e| e.to_string())?
        .ok_or_else(|| app_err!("task.binaryMissing", "Không tìm thấy `{binary}` trong PATH.", binary = agent.binary()))?;
    let private = app.path().app_data_dir().ok().filter(|d| std::fs::create_dir_all(d).is_ok()).unwrap_or_else(std::env::temp_dir);
    let launch = crate::accounts::launch::launch(&app.state::<Store>(), agent, account.as_deref(), &private)?;
    let last = private.join(format!("commit-message-{}.txt", uuid::Uuid::new_v4()));
    let mut args: Vec<String> = match agent {
        AgentKind::Codex => ["exec", "--sandbox", "read-only", "--skip-git-repo-check", "--output-last-message"].into_iter().map(String::from)
            .chain([last.to_string_lossy().into_owned(), "-".into()]).collect(),
        _ => {
            // One-shot commit message: skip MCP servers, tools, hooks/plugins and session persistence
            // so a 1-line suggestion never pays for a full 40k+ token Opus cold-start.
            let mut a: Vec<String> = [
                "-p", "--output-format", "text", "--permission-mode", "plan",
                "--no-session-persistence", "--strict-mcp-config", "--tools", "", "--setting-sources", "",
            ].into_iter().map(String::from).collect();
            if launch.settings.is_none() {
                a.extend(["--model".into(), "haiku".into(), "--effort".into(), "low".into()]);
            }
            a
        }
    };
    if let Some(settings) = &launch.settings { args.extend(["--settings".to_string(), settings.path().to_string_lossy().into_owned()]); }
    let mut command = env::command(&bin);
    for key in &launch.unset { command.env_remove(key); }
    command.args(&args).current_dir(&repo).env("PATH", env::login_path())
        .envs(launch.env.iter().map(|(k, v)| (k, v)))
        .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).kill_on_drop(true);
    env::isolate(&mut command);
    let mut child = command.spawn().map_err(|e| app_err!("task.spawnFailed", "Không chạy được {program}: {detail}", program = bin.display(), detail = e))?;
    if let Some(mut stdin) = child.stdin.take() {
        use tokio::io::AsyncWriteExt;
        let _ = stdin.write_all(commit_prompt(&preview, &recent).as_bytes()).await;
    }
    let output = tokio::time::timeout(Duration::from_secs(120), child.wait_with_output()).await
        .map_err(|_| app_err!("task.commitMessageFailed", "Không viết được nội dung commit: {detail}", detail = "quá 2 phút"))?
        .map_err(|e| app_err!("task.commitMessageFailed", "Không viết được nội dung commit: {detail}", detail = e))?;
    let written = std::fs::read_to_string(&last).ok();
    let _ = std::fs::remove_file(&last);
    if !output.status.success() {
        let err = String::from_utf8_lossy(&output.stderr);
        let tail: String = err.trim().chars().rev().take(400).collect::<Vec<_>>().into_iter().rev().collect();
        return Err(app_err!("task.commitMessageFailed", "Không viết được nội dung commit: {detail}", detail = tail));
    }
    clean_message(&written.unwrap_or_else(|| String::from_utf8_lossy(&output.stdout).into_owned()))
        .ok_or_else(|| app_err!("task.commitMessageFailed", "Không viết được nội dung commit: {detail}", detail = "agent không trả lời"))
}

/// The question for the agent; it stays Vietnamese like every prompt the app writes.
fn commit_prompt(preview: &str, recent: &[String]) -> String {
    let recent = if recent.is_empty() { "(chưa có)".to_string() } else { recent.join("\n") };
    // i18n: agent
    format!("Viết commit message cho các thay đổi dưới đây.\n\
        - Dòng đầu tối đa 72 ký tự, theo Conventional Commits (feat, fix, docs, refactor, test, chore…, kèm scope nếu rõ).\n\
        - Nếu cần, thêm một dòng trống rồi vài gạch đầu dòng ngắn: thay đổi gì và vì sao.\n\
        - Viết cùng ngôn ngữ với các commit gần đây của repo; nếu chưa có commit nào thì viết tiếng Anh.\n\
        - Chỉ trả về commit message: không giải thích, không bọc trong ```, không dùng công cụ.\n\n\
        Commit gần đây:\n{recent}\n\nDiff:\n{preview}\n")
}

/// The message without a code fence or blank edges; None when nothing is left.
fn clean_message(text: &str) -> Option<String> {
    let mut lines: Vec<&str> = text.trim().lines().collect();
    if lines.first().is_some_and(|l| l.trim_start().starts_with("```")) { lines.remove(0); }
    if lines.last().is_some_and(|l| l.trim() == "```") { lines.pop(); }
    let message = lines.join("\n").trim().to_string();
    (!message.is_empty()).then_some(message)
}

#[cfg(test)]
mod message_tests {
    use super::*;
    #[test] fn clean_message_drops_fences_and_blank_edges() {
        assert_eq!(clean_message("\n```text\nfeat(ui): add x\n\n- why\n```\n").as_deref(), Some("feat(ui): add x\n\n- why"));
        assert_eq!(clean_message("fix: y").as_deref(), Some("fix: y"));
        assert_eq!(clean_message("  \n```\n```"), None);
    }
    #[test] fn commit_prompt_has_the_diff_and_the_recent_style() {
        let p = commit_prompt("+a", &["feat: one".into()]);
        assert!(p.contains("Conventional Commits") && p.contains("feat: one") && p.ends_with("Diff:\n+a\n"));
        assert!(commit_prompt("+a", &[]).contains("(chưa có)"));
    }
}

#[tauri::command(async)]
pub fn list_worktree_files(store: State<'_, Store>, run_id: String) -> Result<Vec<String>, AppError> {
    let (_, wt) = stored_worktree(&store, &run_id)?;
    files::list_files(&wt).map_err(AppError::from)
}
#[tauri::command(async)]
pub fn read_worktree_image(store: State<'_, Store>, run_id: String, path: String) -> Result<String, AppError> {
    let (_, wt) = stored_worktree(&store, &run_id)?;
    files::read_image_root(&wt.path, &path)
}
#[tauri::command(async)]
pub fn read_worktree_file(store: State<'_, Store>, run_id: String, path: String) -> Result<String, AppError> {
    let (_, wt) = stored_worktree(&store, &run_id)?;
    files::read_file(&wt, &path).map_err(AppError::from)
}
#[tauri::command(async)]
pub fn write_worktree_file(store: State<'_, Store>, tasks: State<'_, TaskRuns>, run_id: String, path: String, content: String) -> Result<(), AppError> {
    // The agent may be writing the same file; edits wait until it is done.
    let (_, wt) = stored_worktree(&store, &run_id)?;
    let busy: Busy = || app_err!("task.busyEdit", "Agent đang chạy. Hãy chờ agent xong rồi mới sửa tệp.");
    // Under the folder's lock: a draft applied to the same repo, or a commit, may be running.
    tasks.quiet_in(Some((&run_id, busy)), &[(&wt.path, Some(busy))], || files::write_file(&wt, &path, &content))
}

/// Where the run's agent works: its draft, or the user's folder with the conversation's subfolder.
#[tauri::command(async)]
pub fn run_dir(store: State<'_, Store>, run_id: String) -> Result<String, AppError> {
    let (_, wt) = stored_worktree(&store, &run_id)?;
    let scope = store.live_run_scope(&run_id).map_err(|e| app_err!("task.runUnreadable", "Không đọc được lượt chạy: {detail}", detail = e))?.flatten();
    Ok(crate::system::env::scoped_dir(&wt.path, scope.as_deref())?.to_string_lossy().into_owned())
}
