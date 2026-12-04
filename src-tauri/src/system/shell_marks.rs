//! Shell integration of the user terminal: command blocks from OSC 633 marks.
//!
//! The shell is started with a small rc file (zsh: a `ZDOTDIR` whose files source the user's
//! own, bash: `--init-file`) that prints `ESC ] 633 ; E ; <command> BEL` and `633 ; C` before a
//! command runs and `633 ; D ; <exit code>` when the prompt comes back (the marks VS Code uses).
//! `Marks` reads them out of the PTY output; the output itself goes to xterm unchanged, which
//! ignores an OSC it does not know. A shell without the integration simply has no blocks.
use std::path::{Path, PathBuf};

/// Kept of a command's output for "Ask <agent> to fix" (the end matters most).
const OUTPUT_TAIL: usize = 4000;
/// Collected while a command runs, before cleaning.
const OUTPUT_MAX: usize = 64 * 1024;
const OSC: &str = "\x1b]633;";

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Mark {
    Start { command: String },
    End { code: Option<i32>, output: String },
}

#[derive(Default)]
pub struct Marks {
    /// The start of a mark split across reads.
    pending: String,
    command: Option<String>,
    running: bool,
    output: String,
}

impl Marks {
    pub fn feed(&mut self, data: &str) -> Vec<Mark> {
        let mut text = std::mem::take(&mut self.pending);
        text.push_str(data);
        let mut marks = Vec::new();
        let mut rest = text.as_str();
        loop {
            let Some(at) = rest.find(OSC) else {
                // Keep a possible beginning of a mark for the next read.
                let keep = partial_start(rest);
                self.collect(&rest[..rest.len() - keep]);
                self.pending = rest[rest.len() - keep..].to_owned();
                break;
            };
            self.collect(&rest[..at]);
            let body = &rest[at + OSC.len()..];
            let end = body.find(['\x07', '\x1b']);
            match end {
                Some(i) if body[i..].starts_with('\x07') || body[i..].starts_with("\x1b\\") => {
                    if let Some(mark) = self.mark(&body[..i]) { marks.push(mark); }
                    rest = &body[i + if body[i..].starts_with('\x07') { 1 } else { 2 }..];
                }
                Some(i) if i + 1 < body.len() => rest = &body[i..], // a broken mark: drop it
                _ => {
                    if body.len() < 4096 { self.pending = rest[at..].to_owned(); }
                    break;
                }
            }
        }
        marks
    }

    fn collect(&mut self, text: &str) {
        if !self.running || text.is_empty() { return; }
        self.output.push_str(text);
        if self.output.len() > OUTPUT_MAX {
            let mut cut = self.output.len() - OUTPUT_MAX / 2;
            while !self.output.is_char_boundary(cut) { cut += 1; }
            self.output.drain(..cut);
        }
    }

    fn mark(&mut self, body: &str) -> Option<Mark> {
        let (kind, arg) = body.split_once(';').unwrap_or((body, ""));
        match kind {
            "E" => { self.command = Some(unescape(arg)); None }
            "C" => {
                self.running = true;
                self.output.clear();
                Some(Mark::Start { command: self.command.take().unwrap_or_default() })
            }
            "D" if self.running => {
                self.running = false;
                let output = tail(&plain(&std::mem::take(&mut self.output)), OUTPUT_TAIL);
                Some(Mark::End { code: arg.trim().parse().ok(), output })
            }
            _ => None,
        }
    }
}

/// How many bytes at the end could be the start of `OSC`.
fn partial_start(text: &str) -> usize {
    (1..OSC.len()).rev().find(|&n| text.len() >= n && text.ends_with(&OSC[..n])).unwrap_or(0)
}

/// `\\` and `\xHH` as the rc files write them.
fn unescape(text: &str) -> String {
    let mut bytes = Vec::with_capacity(text.len());
    let raw = text.as_bytes();
    let mut i = 0;
    while i < raw.len() {
        if raw[i] == b'\\' && raw.get(i + 1) == Some(&b'\\') { bytes.push(b'\\'); i += 2; continue; }
        if raw[i] == b'\\' && raw.get(i + 1) == Some(&b'x') {
            if let Some(b) = text.get(i + 2..i + 4).and_then(|h| u8::from_str_radix(h, 16).ok()) { bytes.push(b); i += 4; continue; }
        }
        bytes.push(raw[i]);
        i += 1;
    }
    String::from_utf8_lossy(&bytes).into_owned()
}

/// Terminal output as plain lines: no escape sequences, `\r` redraws keep their last state.
pub fn plain(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '\x1b' => match chars.next() {
                Some('[') => { for c in chars.by_ref() { if ('@'..='~').contains(&c) { break; } } }
                Some(']') => {
                    while let Some(c) = chars.next() {
                        if c == '\x07' { break; }
                        if c == '\x1b' { chars.next(); break; }
                    }
                }
                _ => {}
            },
            c if c.is_control() && c != '\n' && c != '\r' && c != '\t' => {}
            c => out.push(c),
        }
    }
    out.split('\n')
        .map(|line| { let line = line.strip_suffix('\r').unwrap_or(line); line.rsplit('\r').next().unwrap_or(line) })
        .collect::<Vec<_>>()
        .join("\n")
        .trim_end()
        .to_owned()
}

fn tail(text: &str, max: usize) -> String {
    if text.len() <= max { return text.to_owned(); }
    let mut cut = text.len() - max;
    while !text.is_char_boundary(cut) { cut += 1; }
    format!("…{}", &text[cut..])
}

const ESCAPE: &str = r#"c=${1//\\/\\\\}; c=${c//$'\n'/\\x0a}; c=${c//;/\\x3b}; c=${c//$'\a'/}; c=${c//$'\e'/}"#;

fn zsh_source(file: &str) -> String {
    format!("__tg_self=$ZDOTDIR; ZDOTDIR=$TG_ZDOTDIR\n[[ -f \"$ZDOTDIR/{file}\" ]] && . \"$ZDOTDIR/{file}\"\nTG_ZDOTDIR=$ZDOTDIR; ZDOTDIR=$__tg_self\n")
}

fn zsh_files() -> Vec<(&'static str, String)> {
    let hooks = format!(r#"
if [[ -o interactive && "$TG_SHELL_MARKS" != 0 ]]; then
  __tg_cmd=
  __tg_esc() {{ local {ESCAPE}; print -rn -- "$c"; }}
  __tg_precmd() {{ local s=$?; [[ -n $__tg_cmd ]] && printf '\e]633;D;%s\a' "$s"; __tg_cmd=; }}
  __tg_preexec() {{ __tg_cmd=1; printf '\e]633;E;%s\a\e]633;C\a' "$(__tg_esc "$1")"; }}
  precmd_functions=(__tg_precmd $precmd_functions)
  preexec_functions+=(__tg_preexec)
fi
"#);
    vec![
        (".zshenv", format!("TG_ZDOTDIR=${{TG_USER_ZDOTDIR:-$HOME}}\n{}", zsh_source(".zshenv"))),
        (".zprofile", zsh_source(".zprofile")),
        (".zshrc", format!("{}{hooks}", zsh_source(".zshrc"))),
        (".zlogin", format!("{}ZDOTDIR=$TG_ZDOTDIR\nunset TG_ZDOTDIR TG_USER_ZDOTDIR __tg_self\n", zsh_source(".zlogin"))),
    ]
}

fn bash_file() -> String {
    format!(r#"[ -r /etc/profile ] && . /etc/profile
if [ -r ~/.bash_profile ]; then . ~/.bash_profile; elif [ -r ~/.bash_login ]; then . ~/.bash_login; elif [ -r ~/.profile ]; then . ~/.profile; fi
if [[ $- == *i* && "$TG_SHELL_MARKS" != 0 && -z "$(trap -p DEBUG)" ]]; then
  __tg_state=
  __tg_esc() {{ local {ESCAPE}; printf '%s' "$c"; }}
  __tg_debug() {{
    [[ -n $__tg_state || -n $COMP_LINE || $BASH_COMMAND == __tg_* ]] && return
    __tg_state=1
    local h; h=$(HISTTIMEFORMAT= builtin history 1); h=${{h#*[0-9] }}; h=${{h#"${{h%%[! ]*}}"}}
    printf '\e]633;E;%s\a\e]633;C\a' "$(__tg_esc "$h")"
  }}
  __tg_prompt() {{ local s=$?; [[ $__tg_state == 1 ]] && printf '\e]633;D;%s\a' "$s"; __tg_state=2; }}
  __tg_done() {{ __tg_state=; }}
  __tg_pc=$PROMPT_COMMAND
  while [[ $__tg_pc == *';' || $__tg_pc == *' ' ]]; do __tg_pc=${{__tg_pc%?}}; done
  PROMPT_COMMAND="__tg_prompt;${{__tg_pc:+$__tg_pc;}}__tg_done"
  unset __tg_pc
  trap '__tg_debug' DEBUG
fi
"#)
}

/// Where the rc files live, once per app process.
fn dir() -> PathBuf {
    std::env::temp_dir().join(format!("tg-shell-{}", std::process::id()))
}

/// Arguments and variables that start `program` with the integration, or None to start it as
/// before (another shell, Windows, `TG_SHELL_MARKS=0`, or the files could not be written).
pub fn integration(program: &str, args: &[String]) -> Option<(Vec<String>, Vec<(String, String)>)> {
    if cfg!(windows) || std::env::var("TG_SHELL_MARKS").is_ok_and(|v| v == "0") { return None; }
    integration_in(&dir(), program, args, std::env::var("ZDOTDIR").ok().or_else(|| std::env::var("HOME").ok()))
}

fn integration_in(dir: &Path, program: &str, args: &[String], user_zdotdir: Option<String>) -> Option<(Vec<String>, Vec<(String, String)>)> {
    let name = Path::new(program).file_name()?.to_str()?;
    match name {
        "zsh" => {
            let zdot = dir.join("zsh");
            std::fs::create_dir_all(&zdot).ok()?;
            for (file, body) in zsh_files() { std::fs::write(zdot.join(file), body).ok()?; }
            let mut vars = vec![("ZDOTDIR".to_owned(), zdot.to_string_lossy().into_owned())];
            if let Some(user) = user_zdotdir.filter(|s| !s.is_empty()) { vars.push(("TG_USER_ZDOTDIR".into(), user)); }
            Some((args.to_vec(), vars))
        }
        "bash" => {
            std::fs::create_dir_all(dir).ok()?;
            let file = dir.join("bash-init.sh");
            std::fs::write(&file, bash_file()).ok()?;
            // `--init-file` is ignored by a login shell: the file reads the profiles itself.
            let mut args: Vec<String> = args.iter().filter(|a| *a != "-l" && *a != "--login").cloned().collect();
            args.splice(0..0, ["--init-file".to_owned(), file.to_string_lossy().into_owned(), "-i".to_owned()]);
            Some((args, vec![]))
        }
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_a_command_block_with_its_output() {
        let mut m = Marks::default();
        let marks = m.feed("prompt$ \x1b]633;E;npm test\x07\x1b]633;C\x07\x1b[32m✓\x1b[0m ok\r\nFAIL a.spec\r\n\x1b]633;D;1\x07prompt$ ");
        assert_eq!(marks, vec![
            Mark::Start { command: "npm test".into() },
            Mark::End { code: Some(1), output: "✓ ok\nFAIL a.spec".into() },
        ]);
    }

    #[test]
    fn marks_split_across_reads_and_st_terminator() {
        let mut m = Marks::default();
        let mut marks = vec![];
        for chunk in ["\x1b]6", "33;E;ls -", "la\x1b\\\x1b]633", ";C\x07out", "put\x1b]633;D;0\x1b", "\\"] {
            marks.extend(m.feed(chunk));
        }
        assert_eq!(marks, vec![
            Mark::Start { command: "ls -la".into() },
            Mark::End { code: Some(0), output: "output".into() },
        ]);
    }

    #[test]
    fn decodes_escaped_commands_and_ignores_unknown_marks() {
        let mut m = Marks::default();
        let marks = m.feed("\x1b]633;A\x07\x1b]633;E;echo a\\x3b b\\x0aprintf \\\\n\x07\x1b]633;C\x07\x1b]633;D\x07\x1b]633;D;0\x07");
        assert_eq!(marks, vec![
            Mark::Start { command: "echo a; b\nprintf \\n".into() },
            Mark::End { code: None, output: String::new() },
        ]);
    }

    #[test]
    fn plain_keeps_the_last_redraw_of_a_line() {
        assert_eq!(plain("10%\r50%\r100%\r\ndone\x1b]0;title\x07 \x1b[1mbold\x1b[0m\n\n"), "100%\ndone bold");
    }

    #[test]
    fn output_keeps_the_tail() {
        let mut m = Marks::default();
        m.feed("\x1b]633;C\x07");
        for _ in 0..2000 { m.feed("0123456789\n"); }
        let marks = m.feed("last line\x1b]633;D;2\x07");
        let Mark::End { output, code } = &marks[0] else { panic!() };
        assert_eq!(*code, Some(2));
        assert!(output.starts_with('…') && output.ends_with("last line"));
        assert!(output.len() <= OUTPUT_TAIL + 4);
    }

    #[test]
    fn integration_only_for_zsh_and_bash() {
        let dir = std::env::temp_dir().join(format!("tg-marks-{}", uuid::Uuid::new_v4()));
        assert!(integration_in(&dir, "/bin/fish", &["-l".into()], None).is_none());
        let (args, vars) = integration_in(&dir, "/bin/zsh", &["-l".into()], Some("/home/me".into())).unwrap();
        assert_eq!(args, vec!["-l".to_owned()]);
        assert_eq!(vars[0].0, "ZDOTDIR");
        assert_eq!(vars[1], ("TG_USER_ZDOTDIR".into(), "/home/me".into()));
        for f in [".zshenv", ".zprofile", ".zshrc", ".zlogin"] { assert!(dir.join("zsh").join(f).is_file()); }
        let (args, _) = integration_in(&dir, "/usr/bin/bash", &["-l".into()], None).unwrap();
        assert_eq!(args[0], "--init-file");
        assert_eq!(args[2], "-i");
        assert!(!args.contains(&"-l".to_owned()));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
