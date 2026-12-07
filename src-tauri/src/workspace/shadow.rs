//! A folder without Git, like the CLIs allow: the app keeps a hidden repository for it in its own
//! data (`GIT_DIR` + `GIT_WORK_TREE`), so a direct run can snapshot, diff and revert as in a
//! repository. Nothing is written in the folder, and the agent never sees that repository: only
//! the app's own git (`worktree::git_output`) gets the two variables.

use crate::AppError;
use std::{
    fs,
    path::{Path, PathBuf},
    sync::OnceLock,
};

static ROOT: OnceLock<PathBuf> = OnceLock::new();

/// Where hidden repositories live (`<app data>/shadow-git`). Set once at startup.
pub fn init(root: PathBuf) {
    let _ = ROOT.set(root);
}

/// What a hidden snapshot leaves out on top of the folder's own `.gitignore`: dependencies,
/// caches and secrets, which nobody reviews and which must not be copied into app data.
const EXCLUDE: &str = "node_modules/\n.venv/\nvenv/\n__pycache__/\n.tg/\n.DS_Store\n.env\n.env.*\n*.pem\n*.key\nid_rsa*\n";

/// FNV-1a: a name that stays the same across builds (std's hasher may change). Taken from the
/// real path, so a folder reached through a symlink (macOS `/var` → `/private/var`) keeps one name.
fn key(folder: &Path) -> String {
    let real = dunce::canonicalize(folder).unwrap_or_else(|_| folder.to_path_buf());
    let folder = real.as_path();
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in folder.to_string_lossy().as_bytes() {
        h ^= u64::from(*b);
        h = h.wrapping_mul(0x0100_0000_01b3);
    }
    let name = folder.file_name().map(|n| n.to_string_lossy().chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_').take(24).collect::<String>()).unwrap_or_default();
    format!("{name}-{h:016x}")
}

fn dir_for(folder: &Path) -> Option<PathBuf> {
    ROOT.get().map(|root| root.join(key(folder)))
}

/// The hidden repository of `cwd` (its folder or a parent has one), as (git dir, work tree).
/// None inside a real repository: a `.git` always wins.
pub fn find(cwd: &Path) -> Option<(PathBuf, PathBuf)> {
    ROOT.get()?;
    for dir in cwd.ancestors() {
        if dir.join(".git").exists() { return None; }
        if let Some(git_dir) = dir_for(dir).filter(|d| d.join("HEAD").is_file()) {
            return Some((git_dir, dir.to_path_buf()));
        }
    }
    None
}

/// Makes `folder` usable for a direct run when it is no repository: a hidden one with a first
/// snapshot of the folder. A real repository, or a folder that has one already, is left alone.
pub fn ensure(folder: &Path) -> Result<(), AppError> {
    use crate::workspace::worktree::git;
    if find(folder).is_some() || folder.ancestors().any(|d| d.join(".git").exists()) { return Ok(()); }
    let git_dir = dir_for(folder).ok_or_else(|| app_err!("workspace.shadowFailed", "Không chuẩn bị được thư mục: {detail}", detail = "chưa có thư mục dữ liệu"))?;
    let failed = |e: &dyn std::fmt::Display| app_err!("workspace.shadowFailed", "Không chuẩn bị được thư mục: {detail}", detail = e.to_string());
    fs::create_dir_all(&git_dir).map_err(|e| failed(&e))?;
    let (dir, tree) = (git_dir.to_string_lossy().into_owned(), folder.to_string_lossy().into_owned());
    git(folder, &["--git-dir", &dir, "--work-tree", &tree, "init", "-q"], None)?;
    fs::create_dir_all(git_dir.join("info")).map_err(|e| failed(&e))?;
    fs::write(git_dir.join("info/exclude"), EXCLUDE).map_err(|e| failed(&e))?;
    fs::write(git_dir.join("tg-folder"), &tree).map_err(|e| failed(&e))?;
    let hooks = git_dir.join("no-hooks");
    fs::create_dir_all(&hooks).map_err(|e| failed(&e))?;
    for (k, v) in [("user.name", "TG Studio"), ("user.email", "tg-studio@localhost"), ("commit.gpgsign", "false"), ("core.autocrlf", "false"), ("core.hooksPath", &*hooks.to_string_lossy())] {
        git(folder, &["--git-dir", &dir, "config", k, v], None)?;
    }
    // From here `find` sees it, so plain `git` calls in the folder use it.
    git(folder, &["add", "-A"], None)?;
    git(folder, &["commit", "-q", "--allow-empty", "--no-verify", "-m", "TG Studio snapshot"], None)?;
    Ok(())
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::workspace::worktree::git;

    /// Tests share one root in the temp folder.
    pub fn root() {
        init(std::env::temp_dir().join(format!("tg-shadow-{}", std::process::id())));
    }

    #[test]
    fn a_plain_folder_gets_a_hidden_repository_and_stays_clean() {
        root();
        let folder = std::env::temp_dir().join(format!("tg-plain-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(folder.join("src")).unwrap();
        fs::write(folder.join("src/a.txt"), "one\n").unwrap();
        fs::write(folder.join(".env"), "SECRET").unwrap();
        assert!(find(&folder).is_none());
        ensure(&folder).unwrap();
        assert!(!folder.join(".git").exists(), "nothing is written in the folder");
        let (git_dir, tree) = find(&folder.join("src")).unwrap();
        assert_eq!(tree, folder);
        assert!(git_dir.starts_with(ROOT.get().unwrap()));
        let files = git(&folder, &["ls-tree", "-r", "--name-only", "HEAD"], None).unwrap();
        assert_eq!(files.lines().collect::<Vec<_>>(), ["src/a.txt"], "secrets stay out");
        assert_eq!(git(&folder.join("src"), &["rev-parse", "--show-toplevel"], None).unwrap().trim(), dunce::canonicalize(&folder).unwrap().to_string_lossy());
        fs::write(folder.join("src/a.txt"), "two\n").unwrap();
        assert!(git(&folder, &["status", "--porcelain"], None).unwrap().contains("src/a.txt"));
        ensure(&folder).unwrap(); // once is enough
    }

    /// A direct run in a plain folder: the agent's edits show as changes and revert, as in a repository.
    #[test]
    fn a_direct_run_reviews_and_reverts_in_a_plain_folder() {
        use crate::workspace::{diff, worktree};
        root();
        let folder = std::env::temp_dir().join(format!("tg-plain-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&folder).unwrap();
        fs::write(folder.join("a.txt"), "one\n").unwrap();
        ensure(&folder).unwrap();
        let wt = worktree::direct_coded(&folder, "plain-1").unwrap();
        fs::write(folder.join("a.txt"), "two\n").unwrap();
        fs::write(folder.join("new.txt"), "new\n").unwrap();
        let pending = diff::pending(&wt).unwrap();
        assert_eq!(pending.iter().map(|f| f.path.as_str()).collect::<Vec<_>>(), ["a.txt", "new.txt"]);
        diff::revert_files(&wt, &["a.txt".into(), "new.txt".into()]).unwrap();
        assert_eq!(fs::read_to_string(folder.join("a.txt")).unwrap(), "one\n");
        assert!(!folder.join("new.txt").exists());
        assert!(!folder.join(".git").exists());
    }

    #[test]
    fn a_real_repository_never_gets_one() {
        root();
        let repo = crate::workspace::worktree::tests::Repo::new();
        ensure(&repo.0).unwrap();
        assert!(find(&repo.0).is_none());
        assert!(!dir_for(&repo.0).unwrap().exists());
    }
}
