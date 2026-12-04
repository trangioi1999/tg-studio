//! Test connection of an MCP server: the MCP handshake (`initialize`, `notifications/initialized`)
//! then `tools/list`, over stdio or streamable HTTP. Errors are short sentences for the card.
use std::time::Duration;

use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

use super::mcp::McpServer;
use crate::system::env;

/// npx may download the package the first time.
const LIMIT: Duration = Duration::from_secs(45);
const PROTOCOL: &str = "2025-06-18";
/// At most this many `tools/list` pages.
const PAGES: usize = 10;

fn initialize() -> Value {
    json!({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {
        "protocolVersion": PROTOCOL, "capabilities": {}, "clientInfo": {"name": "tg-studio", "version": env!("CARGO_PKG_VERSION")}}})
}
fn initialized() -> Value { json!({"jsonrpc": "2.0", "method": "notifications/initialized"}) }
fn list(id: u64, cursor: Option<&str>) -> Value {
    match cursor {
        Some(c) => json!({"jsonrpc": "2.0", "id": id, "method": "tools/list", "params": {"cursor": c}}),
        None => json!({"jsonrpc": "2.0", "id": id, "method": "tools/list"}),
    }
}

/// The tool names of one `tools/list` result, and the next page's cursor.
pub(crate) fn page(result: &Value) -> Result<(Vec<String>, Option<String>), String> {
    if let Some(e) = result.get("error") {
        return Err(e["message"].as_str().unwrap_or("error").to_string());
    }
    let r = &result["result"];
    let tools = r["tools"].as_array().ok_or("no tools in the answer")?
        .iter().filter_map(|t| t["name"].as_str().map(str::to_string)).collect();
    Ok((tools, r["nextCursor"].as_str().filter(|c| !c.is_empty()).map(str::to_string)))
}

pub async fn tools(s: &McpServer) -> Result<Vec<String>, String> {
    let work = async { if s.transport == "http" { http(s).await } else { stdio(s).await } };
    tokio::time::timeout(LIMIT, work).await.unwrap_or_else(|_| Err(format!("no answer within {} s", LIMIT.as_secs())))
}

async fn stdio(s: &McpServer) -> Result<Vec<String>, String> {
    let program = s.command.as_deref().unwrap_or_default();
    let bin = env::which(program).unwrap_or_else(|| program.into());
    let mut child = env::command(&bin).args(&s.args).env("PATH", env::login_path())
        .envs(s.env.iter().map(|p| (&p.name, &p.value)))
        .stdin(std::process::Stdio::piped()).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::piped())
        .kill_on_drop(true).spawn().map_err(|e| format!("could not start {program}: {e}"))?;
    let mut stdin = child.stdin.take().ok_or("no stdin")?;
    let mut lines = BufReader::new(child.stdout.take().ok_or("no stdout")?).lines();
    let stderr = child.stderr.take();
    let mut write = async |v: Value| -> Result<(), String> {
        stdin.write_all(format!("{v}\n").as_bytes()).await.map_err(|e| e.to_string())
    };
    // Answers by id; servers may log or notify in between.
    async fn answer(lines: &mut tokio::io::Lines<BufReader<tokio::process::ChildStdout>>, id: u64) -> Result<Value, String> {
        while let Some(line) = lines.next_line().await.map_err(|e| e.to_string())? {
            if let Ok(v) = serde_json::from_str::<Value>(&line) {
                if v["id"].as_u64() == Some(id) { return Ok(v); }
            }
        }
        Err("the server exited".into())
    }
    let result = async {
        write(initialize()).await?;
        let init = answer(&mut lines, 1).await?;
        if let Some(e) = init.get("error") { return Err(e["message"].as_str().unwrap_or("initialize failed").to_string()); }
        write(initialized()).await?;
        let mut all = Vec::new();
        let mut cursor: Option<String> = None;
        for n in 0..PAGES {
            let id = 2 + n as u64;
            write(list(id, cursor.as_deref())).await?;
            let (tools, next) = page(&answer(&mut lines, id).await?)?;
            all.extend(tools);
            match next { Some(c) => cursor = Some(c), None => break }
        }
        Ok(all)
    }.await;
    if result.is_err() {
        // The server's own last words say more than "exited".
        let _ = child.start_kill();
        if let Some(err) = stderr {
            let mut last = String::new();
            let mut r = BufReader::new(err).lines();
            while let Ok(Ok(Some(l))) = tokio::time::timeout(Duration::from_millis(300), r.next_line()).await { if !l.trim().is_empty() { last = l; } }
            if !last.is_empty() { return Err(last.chars().take(200).collect()); }
        }
    }
    result
}

/// The JSON-RPC messages of a streamable-HTTP answer: plain JSON, or SSE `data:` lines.
pub(crate) fn messages(body: &str) -> Vec<Value> {
    if let Ok(v) = serde_json::from_str::<Value>(body.trim()) { return vec![v]; }
    body.lines().filter_map(|l| l.strip_prefix("data:")).filter_map(|d| serde_json::from_str(d.trim()).ok()).collect()
}

async fn http(s: &McpServer) -> Result<Vec<String>, String> {
    let url = s.url.as_deref().unwrap_or_default();
    let mut session: Option<String> = None;
    let post = async |body: Value, session: &Option<String>| -> Result<(u16, Option<String>, String), String> {
        let mut headers: Vec<String> = s.headers.iter().map(|p| format!("{}: {}", p.name, p.value)).collect();
        headers.push("Content-Type: application/json".into());
        headers.push("Accept: application/json, text/event-stream".into());
        headers.push(format!("MCP-Protocol-Version: {PROTOCOL}"));
        if let Some(id) = session { headers.push(format!("Mcp-Session-Id: {id}")); }
        curl(url, &headers, &body.to_string()).await
    };
    let (status, id, body) = post(initialize(), &session).await?;
    if !(200..300).contains(&status) { return Err(format!("HTTP {status}")); }
    session = id;
    if let Some(e) = messages(&body).iter().find_map(|m| m.get("error")) { return Err(e["message"].as_str().unwrap_or("initialize failed").to_string()); }
    let _ = post(initialized(), &session).await;
    let mut all = Vec::new();
    let mut cursor: Option<String> = None;
    for n in 0..PAGES {
        let id = 2 + n as u64;
        let (status, _, body) = post(list(id, cursor.as_deref()), &session).await?;
        if !(200..300).contains(&status) { return Err(format!("HTTP {status}")); }
        let m = messages(&body).into_iter().find(|m| m["id"].as_u64() == Some(id)).ok_or("no answer to tools/list")?;
        let (tools, next) = page(&m)?;
        all.extend(tools);
        match next { Some(c) => cursor = Some(c), None => break }
    }
    Ok(all)
}

/// One POST with `curl`: headers and body in a private config file, never on the command line.
/// Returns the status, the `Mcp-Session-Id` header and the body.
async fn curl(url: &str, headers: &[String], body: &str) -> Result<(u16, Option<String>, String), String> {
    let quote = |v: &str| v.replace('\\', "\\\\").replace('"', "\\\"").replace('\n', "\\n");
    let mut config: String = headers.iter().map(|h| format!("header = \"{}\"\n", quote(h))).collect();
    config.push_str(&format!("data-binary = \"{}\"\n", quote(body)));
    let path = std::env::temp_dir().join(format!("tg-mcp-{}.conf", uuid::Uuid::new_v4()));
    {
        let mut options = std::fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
        let mut file = options.open(&path).map_err(|e| e.to_string())?;
        std::io::Write::write_all(&mut file, config.as_bytes()).map_err(|e| e.to_string())?;
    }
    let output = env::command("curl").args(env::curl_tls_args()).args(["-sS", "-i", "--max-time", "30", "-X", "POST", "-K"]).arg(&path).arg(url)
        .env("PATH", env::login_path()).stdin(std::process::Stdio::null()).kill_on_drop(true).output().await;
    let _ = std::fs::remove_file(&path);
    let output = output.map_err(|e| e.to_string())?;
    if !output.status.success() {
        let why = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if why.is_empty() { "no answer".into() } else { why });
    }
    Ok(split_response(&String::from_utf8_lossy(&output.stdout)))
}

/// `curl -i` output: the last status line's code, the session header, the body.
pub(crate) fn split_response(text: &str) -> (u16, Option<String>, String) {
    let text = text.replace("\r\n", "\n");
    // `100 Continue` and proxies add header blocks before the real one.
    let mut rest = text.as_str();
    loop {
        let Some((head, body)) = rest.split_once("\n\n") else { return (0, None, rest.to_string()) };
        let status = head.lines().next().and_then(|l| l.split_whitespace().nth(1)).and_then(|c| c.parse().ok()).unwrap_or(0);
        let tunnel = head.lines().next().is_some_and(|l| l.contains("Connection established"));
        if ((100..200).contains(&status) || tunnel) && body.starts_with("HTTP/") { rest = body; continue; }
        let session = head.lines().find_map(|l| l.split_once(':').filter(|(k, _)| k.trim().eq_ignore_ascii_case("mcp-session-id")).map(|(_, v)| v.trim().to_string()));
        return (status, session, body.to_string());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_tools_pages_and_errors() {
        let (tools, next) = page(&json!({"id": 2, "result": {"tools": [{"name": "a"}, {"name": "b"}], "nextCursor": "x"}})).unwrap();
        assert_eq!((tools, next.as_deref()), (vec!["a".to_string(), "b".to_string()], Some("x")));
        assert_eq!(page(&json!({"error": {"message": "nope"}})).unwrap_err(), "nope");
    }

    #[test]
    fn reads_json_and_sse_answers() {
        assert_eq!(messages(r#"{"id":1,"result":{}}"#).len(), 1);
        let sse = "event: message\ndata: {\"id\":2,\"result\":{\"tools\":[]}}\n\n";
        assert_eq!(messages(sse)[0]["id"], 2);
        let (status, session, body) = split_response("HTTP/1.1 100 Continue\r\n\r\nHTTP/2 200\r\nmcp-session-id: abc\r\ncontent-type: application/json\r\n\r\n{\"id\":1}");
        assert_eq!((status, session.as_deref(), body.as_str()), (200, Some("abc"), "{\"id\":1}"));
    }

    #[tokio::test]
    async fn stdio_server_lists_its_tools() {
        let script = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/mcp/ping-server.js");
        if env::which("node").is_none() { return; }
        let s = McpServer { name: "ping".into(), command: Some("node".into()), args: vec![script.to_string_lossy().into_owned()], ..Default::default() };
        let tools = tools(&s).await.unwrap();
        assert!(!tools.is_empty(), "{tools:?}");
        let missing = McpServer { name: "x".into(), command: Some("tg-no-such-command".into()), ..Default::default() };
        assert!(tools_err(&missing).await.contains("tg-no-such-command"));
    }

    async fn tools_err(s: &McpServer) -> String { tools(s).await.unwrap_err() }
}
