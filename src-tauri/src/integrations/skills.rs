//! Skills library (SKILL.md) kept in the app's data folder, installable per agent into the
//! folders it reads (`skill_dirs`): Claude `.claude/skills` (repo and home), Kiro
//! `.kiro/skills` (repo and home), Codex `.agents/skills` (repo only). An existing,
//! different file is backed up before it is replaced.

use std::{fs, path::{Path, PathBuf}};

use serde::Serialize;
use tauri::{AppHandle, Manager};
use crate::AppError;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Skill {
    pub name: String,
    pub description: String,
    pub content: String,
}

/// Where a library skill stands in one install location.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillTarget {
    pub scope: String,
    pub path: String,
    /// "missing", "same" or "different".
    pub state: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Installed {
    pub path: String,
    pub backup: Option<String>,
}

pub fn valid_name(name: &str) -> bool {
    !name.is_empty() && name.len() <= 64 && name.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
        && !name.starts_with('-') && !name.ends_with('-')
}

/// `description:` from the YAML front matter; SKILL.md needs `name` and `description`.
pub fn front_matter(content: &str) -> Result<(String, String), AppError> {
    let body = content.strip_prefix("---\n").or_else(|| content.strip_prefix("---\r\n")).ok_or_else(|| app_err!("integrations.skillNoFrontMatter", "SKILL.md phải bắt đầu bằng front matter (---)."))?;
    let end = body.find("\n---").ok_or_else(|| app_err!("integrations.skillFrontMatterOpen", "Thiếu dòng --- đóng front matter."))?;
    let field = |key: &str| body[..end].lines().find_map(|l| l.strip_prefix(&format!("{key}:")).map(|v| v.trim().trim_matches('"').to_string())).filter(|v| !v.is_empty());
    let name = field("name").ok_or_else(|| app_err!("integrations.skillNoName", "Front matter thiếu name."))?;
    let description = field("description").ok_or_else(|| app_err!("integrations.skillNoDescription", "Front matter thiếu description."))?;
    Ok((name, description))
}

fn library(app: &AppHandle) -> Result<PathBuf, AppError> {
    Ok(app.path().app_data_dir().map_err(|e| app_err!("integrations.skillLibraryMissing", "Không tìm thấy thư mục dữ liệu của app: {detail}", detail = e))?.join("skills"))
}

pub fn list_in(dir: &Path) -> Vec<Skill> {
    let mut out: Vec<Skill> = fs::read_dir(dir).into_iter().flatten().flatten().filter_map(|entry| {
        let content = fs::read_to_string(entry.path().join("SKILL.md")).ok()?;
        let (name, description) = front_matter(&content).ok()?;
        Some(Skill { name, description, content })
    }).collect();
    out.sort_by(|a, b| a.name.cmp(&b.name));
    out
}

pub fn save_in(dir: &Path, content: &str) -> Result<Skill, AppError> {
    let (name, description) = front_matter(content)?;
    if !valid_name(&name) { return Err(app_err!("integrations.skillBadName", "name chỉ gồm chữ thường, số và -, tối đa 64 ký tự.")); }
    let folder = dir.join(&name);
    fs::create_dir_all(&folder).map_err(|e| app_err!("integrations.skillFolderFailed", "Không tạo được thư mục skill: {detail}", detail = e))?;
    fs::write(folder.join("SKILL.md"), content).map_err(|e| app_err!("integrations.skillSaveFailed", "Không lưu được skill: {detail}", detail = e))?;
    Ok(Skill { name, description, content: content.to_string() })
}

fn state(target: &Path, content: &str) -> &'static str {
    // Compare bytes: a file in another encoding is different, and must be backed up.
    match fs::read(target) {
        Ok(existing) if existing == content.as_bytes() => "same",
        Ok(_) => "different",
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => "missing",
        Err(_) => "different",
    }
}

/// Writes `content` to `<root>/<name>/SKILL.md`, backing up a different existing file.
pub fn install_into(root: &Path, name: &str, content: &str, stamp: u64) -> Result<Installed, AppError> {
    let target = root.join(name).join("SKILL.md");
    let mut backup = None;
    if state(&target, content) == "different" {
        let copy = target.with_file_name(format!("SKILL.md.bak-{stamp}"));
        fs::copy(&target, &copy).map_err(|e| app_err!("integrations.skillBackupFailed", "Không sao lưu được bản cũ: {detail}", detail = e))?;
        backup = Some(copy.to_string_lossy().into_owned());
    }
    fs::create_dir_all(target.parent().unwrap()).map_err(|e| app_err!("integrations.skillTargetFolderFailed", "Không tạo được thư mục: {detail}", detail = e))?;
    fs::write(&target, content).map_err(|e| app_err!("integrations.skillWriteFailed", "Không ghi được {path}: {detail}", path = target.display(), detail = e))?;
    Ok(Installed { path: target.to_string_lossy().into_owned(), backup })
}

/// Where an agent reads skills, relative to the repo and to home. `None`: no checked place.
fn skill_dirs(agent: &str) -> Result<(&'static str, Option<&'static str>), AppError> {
    match agent {
        "claude" => Ok((".claude/skills", Some(".claude/skills"))),
        "kiro" => Ok((".kiro/skills", Some(".kiro/skills"))),
        "codex" => Ok((".agents/skills", None)),
        _ => Err(app_err!("integrations.skillAgentUnsupported", "Chưa hỗ trợ cài skill cho {agent}.", agent = agent)),
    }
}

/// The install locations of `agent`: the repo's (when one is open) then the user's.
pub fn roots_in(home: &Path, repo_root: Option<&Path>, agent: &str) -> Result<Vec<(String, PathBuf)>, AppError> {
    let (project, user) = skill_dirs(agent)?;
    let mut roots = Vec::new();
    if let Some(root) = repo_root { roots.push(("project".to_string(), root.join(project))); }
    if let Some(user) = user { roots.push(("user".to_string(), home.join(user))); }
    Ok(roots)
}

fn roots(app: &AppHandle, repo: Option<&str>, agent: &str) -> Result<Vec<(String, PathBuf)>, AppError> {
    let repo_root = match repo.filter(|r| !r.trim().is_empty()) {
        Some(repo) => Some(PathBuf::from(crate::workspace::worktree::info(Path::new(repo))?.root)),
        None => None,
    };
    let home = app.path().home_dir().map_err(|e| app_err!("integrations.skillHomeMissing", "Không tìm thấy thư mục nhà: {detail}", detail = e))?;
    roots_in(&home, repo_root.as_deref(), agent)
}

/// Copies `<root>/<name>/SKILL.md` of an agent into the library; never replaces a library skill.
pub fn import_from(root: &Path, name: &str, library: &Path) -> Result<Skill, AppError> {
    if !valid_name(name) { return Err(app_err!("integrations.skillInvalidName", "Tên skill không hợp lệ.")); }
    let path = root.join(name).join("SKILL.md");
    let content = fs::read_to_string(&path).map_err(|e| app_err!("integrations.skillReadFailed", "Không đọc được {path}: {detail}", path = path.display(), detail = e))?;
    let (named, _) = front_matter(&content)?;
    if list_in(library).iter().any(|s| s.name == named) {
        return Err(app_err!("integrations.skillInLibrary", "Thư viện đã có skill {name}.", name = named));
    }
    save_in(library, &content)
}

/// Copies `<dir>/SKILL.md` (a skill folder the user picked) into the library; never replaces one.
pub fn import_folder(dir: &Path, library: &Path) -> Result<Skill, AppError> {
    let path = dir.join("SKILL.md");
    let content = fs::read_to_string(&path).map_err(|e| app_err!("integrations.skillReadFailed", "Không đọc được {path}: {detail}", path = path.display(), detail = e))?;
    let (named, _) = front_matter(&content)?;
    if list_in(library).iter().any(|s| s.name == named) {
        return Err(app_err!("integrations.skillInLibrary", "Thư viện đã có skill {name}.", name = named));
    }
    save_in(library, &content)
}

#[tauri::command(async)]
pub fn list_skills(app: AppHandle) -> Result<Vec<Skill>, AppError> {
    Ok(list_in(&library(&app)?))
}

#[tauri::command(async)]
pub fn save_skill(app: AppHandle, content: String) -> Result<Skill, AppError> {
    save_in(&library(&app)?, &content)
}

#[tauri::command(async)]
pub fn delete_skill(app: AppHandle, name: String) -> Result<(), AppError> {
    if !valid_name(&name) { return Err(app_err!("integrations.skillInvalidName", "Tên skill không hợp lệ.")); }
    fs::remove_dir_all(library(&app)?.join(name)).map_err(|e| app_err!("integrations.skillDeleteFailed", "Không xóa được skill: {detail}", detail = e))
}

#[tauri::command(async)]
pub fn skill_targets(app: AppHandle, name: String, repo: Option<String>, agent: Option<String>) -> Result<Vec<SkillTarget>, AppError> {
    let skill = list_in(&library(&app)?).into_iter().find(|s| s.name == name).ok_or_else(|| app_err!("integrations.skillNotInLibrary", "Không có skill này trong thư viện."))?;
    Ok(roots(&app, repo.as_deref(), agent.as_deref().unwrap_or("claude"))?.into_iter().map(|(scope, root)| {
        let path = root.join(&name).join("SKILL.md");
        SkillTarget { state: state(&path, &skill.content).into(), path: path.to_string_lossy().into_owned(), scope }
    }).collect())
}

#[tauri::command(async)]
pub fn install_skill(app: AppHandle, name: String, scope: String, repo: Option<String>, agent: Option<String>) -> Result<Installed, AppError> {
    let skill = list_in(&library(&app)?).into_iter().find(|s| s.name == name).ok_or_else(|| app_err!("integrations.skillNotInLibrary", "Không có skill này trong thư viện."))?;
    let (_, root) = roots(&app, repo.as_deref(), agent.as_deref().unwrap_or("claude"))?.into_iter().find(|(s, _)| *s == scope).ok_or_else(|| app_err!("integrations.skillNeedsRepo", "Chọn một repo Git để cài ở mức project."))?;
    install_into(&root, &skill.name, &skill.content, crate::system::clock::now_ms())
}

/// Import folder: a folder holding a SKILL.md goes into the library.
#[tauri::command(async)]
pub fn import_skill_folder(app: AppHandle, path: String) -> Result<Skill, AppError> {
    import_folder(Path::new(&path), &library(&app)?)
}

/// Puts a skill an agent already has (in the repo's or the user's folder) into the library.
#[tauri::command(async)]
pub fn import_skill(app: AppHandle, agent: String, name: String, scope: String, repo: Option<String>) -> Result<Skill, AppError> {
    let (_, root) = roots(&app, repo.as_deref(), &agent)?.into_iter().find(|(s, _)| *s == scope).ok_or_else(|| app_err!("integrations.skillNeedsRepo", "Chọn một repo Git để cài ở mức project."))?;
    import_from(&root, &name, &library(&app)?)
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_file_in_another_encoding_is_backed_up_before_writing() {
        let root = std::env::temp_dir().join(format!("tg-skill-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(root.join("x")).unwrap();
        let old = [0xFFu8, 0xFE, b'a', 0];
        std::fs::write(root.join("x/SKILL.md"), old).unwrap();
        let installed = super::install_into(&root, "x", "mới", 7).unwrap();
        assert_eq!(std::fs::read(installed.backup.unwrap()).unwrap(), old);
        assert_eq!(std::fs::read_to_string(root.join("x/SKILL.md")).unwrap(), "mới");
        std::fs::remove_dir_all(root).unwrap();
    }

    use super::*;

    #[test]
    fn import_folder_reads_skill_md_and_keeps_library_skills() {
        let base = std::env::temp_dir().join(format!("tg-skill-folder-{}", uuid::Uuid::new_v4()));
        let (picked, library) = (base.join("picked"), base.join("library"));
        fs::create_dir_all(&picked).unwrap();
        assert_eq!(import_folder(&picked, &library).unwrap_err().code, "integrations.skillReadFailed");
        fs::write(picked.join("SKILL.md"), SKILL).unwrap();
        assert_eq!(import_folder(&picked, &library).unwrap().name, "review-checklist");
        assert_eq!(fs::read_to_string(library.join("review-checklist/SKILL.md")).unwrap(), SKILL);
        assert_eq!(import_folder(&picked, &library).unwrap_err().code, "integrations.skillInLibrary");
        fs::remove_dir_all(base).unwrap();
    }

    const SKILL: &str = "---\nname: review-checklist\ndescription: \"Checklist khi review\"\n---\n\n# Review\n- test\n";

    #[test]
    fn front_matter_and_names() {
        assert_eq!(front_matter(SKILL).unwrap(), ("review-checklist".into(), "Checklist khi review".into()));
        assert!(front_matter("# no front matter").is_err());
        assert!(front_matter("---\nname: x\n---\n").unwrap_err().code == "integrations.skillNoDescription");
        assert!(valid_name("a-b-1") && !valid_name("A") && !valid_name("../x") && !valid_name("-x") && !valid_name(""));
    }

    #[test]
    fn each_agent_has_its_own_folders() {
        let (home, repo) = (Path::new("/h"), Path::new("/r"));
        let at = |agent| roots_in(home, Some(repo), agent).unwrap().into_iter().map(|(s, p)| format!("{s}:{}", p.display())).collect::<Vec<_>>();
        assert_eq!(at("claude"), ["project:/r/.claude/skills", "user:/h/.claude/skills"]);
        assert_eq!(at("kiro"), ["project:/r/.kiro/skills", "user:/h/.kiro/skills"]);
        assert_eq!(at("codex"), ["project:/r/.agents/skills"]);
        assert_eq!(roots_in(home, None, "kiro").unwrap().len(), 1);
        assert_eq!(roots_in(home, None, "gemini").unwrap_err().code, "integrations.skillAgentUnsupported");
    }

    #[test]
    fn import_copies_an_agent_skill_into_the_library_once() {
        let dir = std::env::temp_dir().join(format!("tg-skills-{}", uuid::Uuid::new_v4()));
        let (lib, root) = (dir.join("lib"), dir.join("repo/.kiro/skills"));
        fs::create_dir_all(root.join("review-checklist")).unwrap();
        fs::write(root.join("review-checklist/SKILL.md"), SKILL).unwrap();
        let skill = import_from(&root, "review-checklist", &lib).unwrap();
        assert_eq!(list_in(&lib), vec![skill]);
        assert_eq!(import_from(&root, "review-checklist", &lib).unwrap_err().code, "integrations.skillInLibrary");
        assert_eq!(import_from(&root, "../x", &lib).unwrap_err().code, "integrations.skillInvalidName");
        assert_eq!(import_from(&root, "missing", &lib).unwrap_err().code, "integrations.skillReadFailed");
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn library_round_trip_and_install_with_backup() {
        let dir = std::env::temp_dir().join(format!("tg-skills-{}", uuid::Uuid::new_v4()));
        let lib = dir.join("lib");
        assert!(save_in(&lib, &SKILL.replace("review-checklist", "../evil")).is_err());
        let skill = save_in(&lib, SKILL).unwrap();
        assert_eq!(list_in(&lib), vec![skill.clone()]);
        let root = dir.join("project/.claude/skills");
        let first = install_into(&root, &skill.name, &skill.content, 1).unwrap();
        assert_eq!(first.backup, None);
        assert_eq!(state(Path::new(&first.path), &skill.content), "same");
        // Same content again: nothing to back up.
        assert_eq!(install_into(&root, &skill.name, &skill.content, 2).unwrap().backup, None);
        fs::write(&first.path, "user edits").unwrap();
        let again = install_into(&root, &skill.name, &skill.content, 3).unwrap();
        assert_eq!(fs::read_to_string(again.backup.unwrap()).unwrap(), "user edits");
        assert_eq!(fs::read_to_string(&again.path).unwrap(), SKILL);
        fs::remove_dir_all(dir).unwrap();
    }
}
