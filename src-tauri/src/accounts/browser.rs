//! Where an account's sign-in page opens (`login_browser` in `settings`): the default
//! browser, a private window, or a browser profile of its own (`<account dir>/browser`), so
//! a new sign-in does not mix with the account already signed in to the default browser.
//! Claude takes the browser through `BROWSER` (a small script); Codex ignores it, so it signs
//! in with `--device-auth` and the app opens the link it prints.
use crate::store::Store;
use crate::AppError;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

const KEY: &str = "login_browser";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum LoginMode { #[default] Default, Private, Profile }

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoginBrowser {
    pub mode: LoginMode,
    /// A `Known::id`; None with `default`.
    #[serde(default)]
    pub browser: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserInfo { pub id: String, pub name: String }

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LoginBrowserState {
    pub settings: LoginBrowser,
    /// Installed browsers that take the private/profile flags (Safari does not).
    pub browsers: Vec<BrowserInfo>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Family { Chromium, Firefox }

/// Each platform reads only its own fields.
#[allow(dead_code)]
#[derive(Debug)]
pub struct Known {
    pub id: &'static str,
    pub name: &'static str,
    pub family: Family,
    /// macOS: the bundle in /Applications and its executable inside.
    pub app: &'static str,
    pub exe: &'static str,
    /// Linux: commands to look for on PATH.
    pub linux: &'static [&'static str],
}

pub const KNOWN: &[Known] = &[
    Known { id: "chrome", name: "Google Chrome", family: Family::Chromium, app: "Google Chrome.app", exe: "Contents/MacOS/Google Chrome", linux: &["google-chrome", "google-chrome-stable"] },
    Known { id: "edge", name: "Microsoft Edge", family: Family::Chromium, app: "Microsoft Edge.app", exe: "Contents/MacOS/Microsoft Edge", linux: &["microsoft-edge", "microsoft-edge-stable"] },
    Known { id: "brave", name: "Brave", family: Family::Chromium, app: "Brave Browser.app", exe: "Contents/MacOS/Brave Browser", linux: &["brave-browser", "brave"] },
    Known { id: "chromium", name: "Chromium", family: Family::Chromium, app: "Chromium.app", exe: "Contents/MacOS/Chromium", linux: &["chromium", "chromium-browser"] },
    Known { id: "firefox", name: "Firefox", family: Family::Firefox, app: "Firefox.app", exe: "Contents/MacOS/firefox", linux: &["firefox"] },
];

/// One installed browser: on macOS the `.app` (opened with `open -na`), elsewhere the executable.
#[derive(Debug, Clone)]
pub struct Installed { pub known: &'static Known, pub path: PathBuf }

#[cfg(target_os = "macos")]
fn installed() -> Vec<Installed> {
    let mut roots = vec![PathBuf::from("/Applications")];
    if let Some(home) = std::env::var_os("HOME") { roots.push(PathBuf::from(home).join("Applications")); }
    KNOWN.iter().filter_map(|k| {
        roots.iter().map(|r| r.join(k.app)).find(|app| app.join(k.exe).is_file()).map(|path| Installed { known: k, path })
    }).collect()
}

#[cfg(all(unix, not(target_os = "macos")))]
fn installed() -> Vec<Installed> {
    KNOWN.iter().filter_map(|k| k.linux.iter().find_map(|c| crate::system::env::which(c)).map(|path| Installed { known: k, path })).collect()
}

/// Windows: no detection yet; the sign-in uses the default browser.
#[cfg(windows)]
fn installed() -> Vec<Installed> { Vec::new() }

fn infos(list: &[Installed]) -> Vec<BrowserInfo> {
    list.iter().map(|i| BrowserInfo { id: i.known.id.into(), name: i.known.name.into() }).collect()
}

/// The saved choice made usable: nothing saved means a profile of its own in the first
/// browser found (the default browser when none); a browser that is gone becomes another one.
pub fn resolve(saved: Option<LoginBrowser>, installed: &[BrowserInfo]) -> LoginBrowser {
    let first = installed.first().map(|b| b.id.clone());
    match saved {
        None => match first {
            Some(id) => LoginBrowser { mode: LoginMode::Profile, browser: Some(id) },
            None => LoginBrowser::default(),
        },
        Some(s) if s.mode == LoginMode::Default => s,
        Some(s) if s.browser.as_ref().is_some_and(|b| installed.iter().any(|i| &i.id == b)) => s,
        Some(s) => match first {
            Some(id) => LoginBrowser { mode: s.mode, browser: Some(id) },
            None => LoginBrowser::default(),
        },
    }
}

fn saved(store: &Store) -> Option<LoginBrowser> {
    store.setting(KEY).ok().flatten().and_then(|raw| serde_json::from_str(&raw).ok())
}

/// How a page is opened: `program args… <url>`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Opener { pub program: String, pub args: Vec<String> }

/// The flags of one browser family for a mode; None for `default`.
pub fn flags(family: Family, mode: LoginMode, profile: &Path) -> Option<Vec<String>> {
    let dir = profile.to_string_lossy().into_owned();
    Some(match (family, mode) {
        (_, LoginMode::Default) => return None,
        (Family::Chromium, LoginMode::Private) => vec!["--incognito".into()],
        (Family::Chromium, LoginMode::Profile) => vec![format!("--user-data-dir={dir}"), "--no-first-run".into(), "--no-default-browser-check".into()],
        (Family::Firefox, LoginMode::Private) => vec!["-private-window".into()],
        // No `-no-remote`: a second sign-in while that profile's window is still open would
        // fail with "Firefox is already running"; Firefox hands the link to it instead.
        (Family::Firefox, LoginMode::Profile) => vec!["-profile".into(), dir],
    })
}

/// `macos`: through `open -na <app> --args …` (`-n`: arguments reach a browser already running).
pub fn opener(macos: bool, browser: &Installed, mode: LoginMode, profile: &Path) -> Option<Opener> {
    let flags = flags(browser.known.family, mode, profile)?;
    let path = browser.path.to_string_lossy().into_owned();
    Some(if macos {
        let mut args = vec!["-na".to_string(), path, "--args".into()];
        args.extend(flags);
        Opener { program: "/usr/bin/open".into(), args }
    } else {
        Opener { program: path, args: flags }
    })
}

impl Opener {
    /// Opens `url` once, detached; the app does not wait for the browser.
    pub fn open(&self, url: &str) {
        let mut cmd = crate::system::env::std_command(&self.program);
        cmd.args(&self.args).arg(url).env("PATH", crate::system::env::login_path())
            .stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null());
        if let Ok(mut child) = cmd.spawn() {
            // Reaped in the background so no zombie stays behind.
            std::thread::spawn(move || { let _ = child.wait(); });
        }
    }

    /// A `/bin/sh` script that opens its first argument: what `BROWSER` points to.
    pub fn script(&self) -> String {
        let mut line = String::from("exec");
        for part in std::iter::once(&self.program).chain(&self.args) {
            line.push(' ');
            line.push_str(&shell_quote(part));
        }
        format!("#!/bin/sh\n{line} \"$1\"\n")
    }
}

pub fn shell_quote(s: &str) -> String { format!("'{}'", s.replace('\'', r"'\''")) }

/// The browser profile of an account; `default:<agent>` gets one beside the account folders.
pub fn profile_dir(account_dir: Option<&Path>, id: &str) -> Option<PathBuf> {
    match account_dir {
        Some(dir) => Some(dir.join("browser")),
        None => super::dir_of_root().map(|root| root.join(id.replace(':', "-")).join("browser")),
    }
}

/// How this sign-in opens its page, or None for the default browser.
pub fn opener_for(store: &Store, profile: Option<PathBuf>) -> Option<Opener> {
    let list = installed();
    let choice = resolve(saved(store), &infos(&list));
    let browser = list.iter().find(|i| Some(i.known.id) == choice.browser.as_deref())?;
    let profile = match choice.mode {
        LoginMode::Profile => {
            let dir = profile?;
            super::create_private_dir(&dir).ok()?;
            dir
        }
        _ => PathBuf::new(),
    };
    opener(cfg!(target_os = "macos"), browser, choice.mode, &profile)
}

/// Writes the `BROWSER` script for one sign-in (0700, no secrets in it) and returns its path.
/// None when no folder without spaces is at hand: the CLI might split `BROWSER` on them.
#[cfg(unix)]
pub fn write_script(opener: &Opener, account_dir: Option<&Path>, id: &str) -> Option<String> {
    use std::io::Write;
    use std::os::unix::fs::OpenOptionsExt;
    let name = format!("browser-{}.sh", id.replace(':', "-"));
    let candidates = [account_dir.map(Path::to_path_buf), Some(super::login::quiet_dir())];
    let dir = candidates.into_iter().flatten().find(|d| !d.to_string_lossy().chars().any(|c| c.is_whitespace() || c == '\'' || c == '"'))?;
    let path = dir.join(name);
    let _ = std::fs::remove_file(&path);
    let mut file = std::fs::OpenOptions::new().write(true).create_new(true).mode(0o700).open(&path).ok()?;
    file.write_all(opener.script().as_bytes()).ok()?;
    Some(path.to_string_lossy().into_owned())
}

#[cfg(not(unix))]
pub fn write_script(_opener: &Opener, _account_dir: Option<&Path>, _id: &str) -> Option<String> { None }

/// Drops terminal escapes (CSI colours, OSC 8 links) so a link reads as plain text.
pub fn strip_escapes(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        if c != '\x1b' { out.push(c); continue; }
        match chars.next() {
            Some('[') => { for c in chars.by_ref() { if ('@'..='~').contains(&c) { break; } } }
            Some(']') => {
                while let Some(c) = chars.next() {
                    if c == '\x07' { break; }
                    if c == '\x1b' { if chars.peek() == Some(&'\\') { chars.next(); } break; }
                }
            }
            _ => {}
        }
    }
    out
}

/// The first whole `https://` link in terminal output; None while it may still be arriving.
pub fn first_url(output: &str) -> Option<String> {
    let text = strip_escapes(output);
    let start = text.find("https://")?;
    let rest = &text[start..];
    let end = rest.find(|c: char| c.is_whitespace() || matches!(c, '"' | '\'' | '<' | '>' | '`'))?;
    let url = rest[..end].trim_end_matches(['.', ',', ')', ']', ';', ':']);
    (url.len() > "https://".len()).then(|| url.to_string())
}

#[tauri::command(async)]
pub fn get_login_browser(store: tauri::State<'_, Store>) -> LoginBrowserState {
    let browsers = infos(&installed());
    LoginBrowserState { settings: resolve(saved(&store), &browsers), browsers }
}

#[tauri::command(async)]
pub fn set_login_browser(store: tauri::State<'_, Store>, settings: LoginBrowser) -> Result<LoginBrowserState, AppError> {
    let browsers = infos(&installed());
    save_in(&store, settings, &browsers)?;
    Ok(LoginBrowserState { settings: resolve(saved(&store), &browsers), browsers })
}

fn save_in(store: &Store, settings: LoginBrowser, browsers: &[BrowserInfo]) -> Result<(), AppError> {
    if settings.mode != LoginMode::Default && !settings.browser.as_ref().is_some_and(|b| browsers.iter().any(|i| &i.id == b)) {
        return Err(app_err!("accounts.browserMissing", "Không thấy trình duyệt {browser} trên máy.", browser = settings.browser.unwrap_or_default()));
    }
    let raw = serde_json::to_string(&settings).unwrap_or_default();
    store.set_setting(KEY, &raw).map_err(|e| app_err!("accounts.storeFailed", "Không lưu được danh sách tài khoản: {detail}", detail = e))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn known(id: &str) -> &'static Known { KNOWN.iter().find(|k| k.id == id).unwrap() }
    fn info(id: &str) -> BrowserInfo { BrowserInfo { id: id.into(), name: known(id).name.into() } }

    #[test]
    fn chromium_and_firefox_flags_per_mode() {
        let dir = Path::new("/data/accounts/abc/browser");
        assert_eq!(flags(Family::Chromium, LoginMode::Default, dir), None);
        assert_eq!(flags(Family::Chromium, LoginMode::Private, dir).unwrap(), ["--incognito"]);
        assert_eq!(flags(Family::Chromium, LoginMode::Profile, dir).unwrap(),
            ["--user-data-dir=/data/accounts/abc/browser", "--no-first-run", "--no-default-browser-check"]);
        assert_eq!(flags(Family::Firefox, LoginMode::Private, dir).unwrap(), ["-private-window"]);
        assert_eq!(flags(Family::Firefox, LoginMode::Profile, dir).unwrap(), ["-profile", "/data/accounts/abc/browser"]);
    }

    #[test]
    fn macos_opens_through_open_na_elsewhere_the_executable() {
        let dir = Path::new("/Users/an/Library/Application Support/tg/accounts/abc/browser");
        let chrome = Installed { known: known("chrome"), path: "/Applications/Google Chrome.app".into() };
        let o = opener(true, &chrome, LoginMode::Profile, dir).unwrap();
        assert_eq!(o.program, "/usr/bin/open");
        assert_eq!(o.args, ["-na", "/Applications/Google Chrome.app", "--args",
            "--user-data-dir=/Users/an/Library/Application Support/tg/accounts/abc/browser", "--no-first-run", "--no-default-browser-check"]);
        let firefox = Installed { known: known("firefox"), path: "/usr/bin/firefox".into() };
        let o = opener(false, &firefox, LoginMode::Private, dir).unwrap();
        assert_eq!(o, Opener { program: "/usr/bin/firefox".into(), args: vec!["-private-window".into()] });
        assert!(opener(true, &chrome, LoginMode::Default, dir).is_none());
    }

    #[test]
    fn script_quotes_every_part() {
        let o = Opener { program: "/usr/bin/open".into(), args: vec!["-na".into(), "/Applications/Google Chrome.app".into(), "--args".into(), "--user-data-dir=/a b/it's".into()] };
        assert_eq!(o.script(), "#!/bin/sh\nexec '/usr/bin/open' '-na' '/Applications/Google Chrome.app' '--args' '--user-data-dir=/a b/it'\\''s' \"$1\"\n");
    }

    #[cfg(unix)]
    #[test]
    fn script_runs_with_the_url_as_one_argument() {
        let out = std::env::temp_dir().join(format!("tg-browser-{}", uuid::Uuid::new_v4().simple()));
        std::fs::create_dir_all(&out).unwrap();
        let log = out.join("args");
        // A stand-in for the browser that writes each argument on its own line.
        let o = Opener { program: "/bin/sh".into(), args: vec!["-c".into(), format!("printf '%s\\n' \"$@\" > {}", shell_quote(&log.to_string_lossy())), "x".into(), "--incognito".into()] };
        let path = write_script(&o, Some(&out), "default:claude").unwrap();
        assert!(path.ends_with("browser-default-claude.sh"));
        let status = crate::system::env::std_command(&path).arg("https://claude.ai/oauth?a=1&b=2 x").status().unwrap();
        assert!(status.success());
        assert_eq!(std::fs::read_to_string(&log).unwrap(), "--incognito\nhttps://claude.ai/oauth?a=1&b=2 x\n");
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(std::fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o700);
        // A folder with a space is skipped for one without.
        let spaced = out.join("a b");
        std::fs::create_dir_all(&spaced).unwrap();
        let path = write_script(&o, Some(&spaced), "x").unwrap();
        assert!(!path.contains("a b"), "{path}");
        let _ = std::fs::remove_dir_all(&out);
    }

    #[test]
    fn nothing_saved_picks_a_profile_in_the_first_browser() {
        assert_eq!(resolve(None, &[info("chrome"), info("firefox")]), LoginBrowser { mode: LoginMode::Profile, browser: Some("chrome".into()) });
        assert_eq!(resolve(None, &[]), LoginBrowser::default());
        let gone = LoginBrowser { mode: LoginMode::Private, browser: Some("edge".into()) };
        assert_eq!(resolve(Some(gone.clone()), &[info("firefox")]), LoginBrowser { mode: LoginMode::Private, browser: Some("firefox".into()) });
        assert_eq!(resolve(Some(gone), &[]), LoginBrowser::default());
        let default = LoginBrowser { mode: LoginMode::Default, browser: Some("brave".into()) };
        assert_eq!(resolve(Some(default.clone()), &[]), default);
    }

    #[test]
    fn saving_checks_the_browser_is_installed() {
        let store = Store::open_in_memory().unwrap();
        let pick = LoginBrowser { mode: LoginMode::Profile, browser: Some("brave".into()) };
        assert_eq!(save_in(&store, pick.clone(), &[info("chrome")]).unwrap_err().code, "accounts.browserMissing");
        save_in(&store, pick.clone(), &[info("brave")]).unwrap();
        assert_eq!(saved(&store), Some(pick));
        save_in(&store, LoginBrowser::default(), &[]).unwrap();
        assert_eq!(store.setting(KEY).unwrap().as_deref(), Some(r#"{"mode":"default","browser":null}"#));
    }

    #[test]
    fn url_is_found_through_colours_and_links() {
        let codex = "\x1b[1mFollow these steps\x1b[0m\r\n1. Open this link in your browser\r\n   \x1b[94mhttps://auth.openai.com/codex/device\x1b[0m\r\n\r\n2. Enter this one-time code\r\n   \x1b[94mABCD-1234\x1b[0m\r\n";
        assert_eq!(first_url(codex).as_deref(), Some("https://auth.openai.com/codex/device"));
        let osc8 = "Open \x1b]8;;https://example.com/a?b=1\x1b\\https://example.com/a?b=1\x1b]8;;\x1b\\.\n";
        assert_eq!(first_url(osc8).as_deref(), Some("https://example.com/a?b=1"));
        let bel = "\x1b]8;;https://x.example/\x07link\x1b]8;;\x07 then https://y.example/p) \n";
        assert_eq!(first_url(bel).as_deref(), Some("https://y.example/p"));
        assert_eq!(first_url("go to https://auth.openai.com/codex/dev"), None, "chưa hết dòng: link có thể còn tiếp");
        assert_eq!(first_url("http://plain.example/ only\n"), None);
        assert_eq!(strip_escapes("\x1b[2K\x1b[1Gok"), "ok");
    }
}
