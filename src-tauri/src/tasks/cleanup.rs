//! Throwing a draft away and deleting conversations.

use super::*;
use crate::AppError;

#[tauri::command]
pub async fn discard_worktree(store: State<'_, Store>, tasks: State<'_, TaskRuns>, runs: State<'_, Runs>, run_id: String) -> Result<(), AppError> {
    let mut sharing = store.runs_sharing_worktree(&run_id).map_err(history_unreadable)?;
    sharing.push(run_id.clone());
    for id in &sharing {
        if tasks.busy(id)? {
            return Err(app_err!("task.stopBeforeDiscard", "Hãy dừng agent đang dùng bản nháp này trước khi xóa."));
        }
    }
    // Sessions waiting for a next message have no more to do here. Windows cannot
    // delete a folder a process runs in, so wait until they are gone.
    let open = |id: &String| tasks.0.lock().map(|live| live.contains_key(id)).unwrap_or(false);
    for id in sharing.iter().filter(|id| open(id)) {
        if let Some(stop) = runs.0.lock().map_err(|_| sessions_unreadable())?.remove(id) { let _ = stop.send(()); }
    }
    for _ in 0..50 {
        if !sharing.iter().any(|id| open(id)) { break; }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    let (repo, wt) = stored_worktree(&store, &run_id)?;
    worktree::remove(&repo, &wt, true)?;
    store.clear_run_worktree(&run_id).map_err(|e| app_err!("task.discardHistoryFailed", "Đã xóa bản nháp nhưng không cập nhật được lịch sử: {detail}", detail = e))
}

#[tauri::command]
pub async fn delete_runs(store: State<'_, Store>, tasks: State<'_, TaskRuns>, runs: State<'_, Runs>, run_ids: Vec<String>) -> Result<(), AppError> {
    delete_runs_inner(&store, &tasks, &runs, &run_ids).await
}

pub(super) async fn delete_runs_inner(store: &Store, tasks: &TaskRuns, runs: &Runs, run_ids: &[String]) -> Result<(), AppError> {
    for id in run_ids {
        if tasks.busy(id)? {
            return Err(app_err!("task.stopBeforeDelete", "Hãy dừng agent trước khi xoá cuộc trò chuyện."));
        }
    }
    // Also stop read-only sessions, which are not present in TaskRuns.
    {
        let mut live = runs.0.lock().map_err(|_| sessions_unreadable())?;
        for id in run_ids {
            if let Some(stop) = live.remove(id) { let _ = stop.send(()); }
        }
    }
    for _ in 0..50 {
        let open = {
            let live = tasks.0.lock().map_err(|_| sessions_unreadable())?;
            run_ids.iter().any(|id| live.contains_key(id))
        };
        if !open { break; }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    let mut seen = std::collections::HashSet::new();
    let mut errors = Vec::new();
    for id in run_ids {
        let (repo, wt) = match store.run_worktree(id) {
            Ok(wt) => wt,
            Err(rusqlite::Error::QueryReturnedNoRows) => continue,
            Err(e) => return Err(history_unreadable(e)),
        };
        // One owner per worktree (direct runs all share the repo's path, not its bookkeeping).
        if !seen.insert(wt.run_id.clone()) { continue; }
        let sharing = store.runs_sharing_worktree(id).map_err(history_unreadable)?;
        if sharing.iter().any(|other| !run_ids.contains(other)) { continue; }
        if let Err(e) = worktree::remove(&repo, &wt, true) { errors.push(e); }
    }
    store.delete_runs(run_ids, crate::system::clock::now_ms()).map_err(|e| app_err!("task.deleteFailed", "Không xoá được cuộc trò chuyện: {detail}", detail = e))?;
    if errors.is_empty() { Ok(()) }
    else {
        // The UI matches this code: the history is already gone, only the drafts remain.
        Err(app_err!("task.deletedCleanupFailed", "Đã xoá cuộc trò chuyện, nhưng chưa dọn được bản nháp: {detail}", detail = errors.join("; ")))
    }
}

fn history_unreadable(e: rusqlite::Error) -> AppError { app_err!("task.historyUnreadable", "Không đọc được lịch sử: {detail}", detail = e) }
