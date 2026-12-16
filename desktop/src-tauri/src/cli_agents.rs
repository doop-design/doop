//! Coding-agent CLIs the shell runs Doop's canvas tasks on over the Agent
//! Client Protocol (src/acp.rs). Claude Code is not one of them; it has its
//! own transport (src/claude.rs).
//!
//! Like the Claude Plan, a CLI agent runs as the person set it up: with their
//! providers and logins, which never leave this computer, and never see Doop's
//! server. What it may do for a Doop task is cut down to Doop's canvas tools
//! by a configuration this file writes per run (the agent's `config`); the
//! ACP client lends it no file system or terminal either.
//!
//! Adding an agent is an `Agent` entry: where its CLI installs, the oldest
//! version whose lock-down was checked, how it lists its models, and the
//! command and configuration that start it as an ACP agent with only Doop's
//! tools.
use crate::{
    acp::{self, Cancel},
    claude, host_env,
};
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, BTreeSet, HashSet},
    ffi::{OsStr, OsString},
    io::{Read, Write},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, Manager, State};

/// The name Doop's MCP server has in a session, and so the prefix the agent
/// gives its tools (`doop_get_canvas`).
const MCP_NAME: &str = "doop";
const RUN_LIMIT: Duration = Duration::from_secs(30 * 60);
const IDLE_LIMIT: Duration = Duration::from_secs(5 * 60);
/// A request the agent retries with a growing wait; this many failures with
/// nothing in between is under a minute.
const ERRORS_IN_A_ROW: usize = 5;
const MAX_MODELS: usize = 400;
const MAX_MODEL_ID: usize = 200;

struct Agent {
    /// the id the page and the server know it by (`CLI_AGENTS` in shared/localAgent.ts)
    id: &'static str,
    name: &'static str,
    /// the executable's name, without `.exe`
    binary: &'static str,
    /// The oldest version whose configuration was checked to give the model
    /// Doop's tools and no others. Lower it only after checking an older one.
    min_version: claude::Version,
    /// folders under the home directory an installer puts the binary in
    home_dirs: &'static [&'static str],
    /// the executable an npm global install ships, under npm's prefix (Windows)
    npm_package_exe: &'static str,
    how_to_update: &'static str,
    /// arguments that ask the CLI for its models
    models_args: &'static [&'static str],
    /// the model ids in that command's output
    parse_models: fn(&str) -> Vec<String>,
    /// reads the version out of `--version`'s first line
    parse_version: fn(&str) -> Option<claude::Version>,
    /// the flag a model is passed with after `acp_args`, when the CLI does not
    /// take it in its configuration file
    model_arg: Option<&'static str>,
    /// arguments that start the ACP agent on stdin and stdout
    acp_args: &'static [&'static str],
    /// the only parent environment passed on; none means the environment is only culled
    env_inherit: Option<&'static [&'static str]>,
    /// environment that could loosen the run's configuration, so never passed on
    env_remove: &'static [&'static str],
    env_set: &'static [(&'static str, &'static str)],
    /// run-folder isolation beyond the configuration file
    prepare: Option<fn(&mut Command, &Path) -> Result<(), String>>,
    /// the environment variable naming the run's configuration file, when it has one
    config_env: Option<&'static str>,
    /// the CLI argument naming the run's configuration file, passed before `acp_args`
    config_arg: Option<&'static str>,
    config_file: &'static str,
    config: fn(system: &str, model: Option<&str>) -> Value,
    error_reason: fn(&str) -> Option<String>,
}

/// The environment Devin needs for process startup, networking and TLS. Unlike
/// OpenCode, whose provider env vars are the connection, Devin is signed in by
/// its CLI credentials file; inherited DEVIN/CHISEL/provider variables could
/// otherwise redirect the API, override the model or turn on wire logging.
const DEVIN_ENV_INHERIT: &[&str] = &[
    "PATH", "HOME", "USER", "LOGNAME", "TMPDIR", "TMP", "TEMP", "TZ", "LANG", "LANGUAGE", "LC_ALL", "LC_CTYPE", "LC_MESSAGES",
    "TERM", "COLORTERM", "HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "NO_PROXY", "SSL_CERT_FILE", "SSL_CERT_DIR", "CURL_CA_BUNDLE",
    "NIX_SSL_CERT_FILE", "NODE_EXTRA_CA_CERTS", "__CF_USER_TEXT_ENCODING", "USERPROFILE", "USERNAME", "USERDOMAIN",
    "USERDOMAIN_ROAMINGPROFILE", "APPDATA", "LOCALAPPDATA", "PROGRAMDATA", "SYSTEMROOT", "SYSTEMDRIVE",
    "WINDIR", "COMSPEC", "PATHEXT", "OS", "PROCESSOR_ARCHITECTURE", "PROCESSOR_IDENTIFIER", "NUMBER_OF_PROCESSORS",
];

const AGENTS: &[Agent] = &[
    Agent {
        id: "opencode",
        name: "OpenCode",
        binary: "opencode",
        min_version: (1, 19, 6),
        // the install script's folder, then where bun and the usual user-local installs link it
        home_dirs: &[".opencode/bin", ".bun/bin", ".local/bin"],
        npm_package_exe: r"node_modules\opencode-ai\bin\opencode.exe",
        how_to_update: "opencode upgrade",
        models_args: &["models"],
        parse_models,
        parse_version: claude::parse_version,
        model_arg: None,
        // `--pure`: none of the person's plugins, which are code that runs in the agent
        acp_args: &["acp", "--pure", "--print-logs", "--log-level", "ERROR"],
        // each of these outranks the configuration file the run is given
        env_inherit: None,
        env_remove: &["OPENCODE_CONFIG_CONTENT", "OPENCODE_CONFIG_DIR", "OPENCODE_PERMISSION"],
        // no project files, no Claude Code rules or skills picked up from the home directory
        env_set: &[
            ("OPENCODE_DISABLE_PROJECT_CONFIG", "1"),
            ("OPENCODE_DISABLE_CLAUDE_CODE", "1"),
            ("OPENCODE_DISABLE_EXTERNAL_SKILLS", "1"),
        ],
        config_env: Some("OPENCODE_CONFIG"),
        config_arg: None,
        config_file: "opencode.json",
        config: opencode_config,
        error_reason: opencode_error_reason,
        prepare: None,
    },
    Agent {
        id: "devin",
        name: "Devin",
        binary: "devin",
        // the first version with `--process-model`, whose controlled configuration
        // and ACP lock-down were checked end to end
        min_version: (3000, 13, 4),
        // the install script's folder on Unix, then its per-user Windows install folder
        home_dirs: &[".local/bin", "AppData/Local/devin/cli/bin"],
        npm_package_exe: r"node_modules\devin\bin\devin.exe",
        how_to_update: "devin update",
        models_args: &["models", "list", "--format", "json", "--process-model", "in-process"],
        parse_models: parse_devin_models,
        parse_version: devin_version,
        model_arg: Some("--model"),
        // in-process keeps one canvas task out of the daemon other Devin clients share
        acp_args: &["acp", "--process-model", "in-process"],
        // the run picks its own model; startup hooks and sandbox switches are not inherited
        env_inherit: Some(DEVIN_ENV_INHERIT),
        env_remove: &[
            "DEVIN_MODEL",
            "DEVIN_REFUSAL_FALLBACK",
            "DEVIN_SANDBOX",
            "DEVIN_PROJECT_DIR",
            "DEVIN_PERMISSION_MODE",
            "DEVIN_PLUGIN_ROOT",
            "DEVIN_SESSIONS_DIR",
            "DEVIN_SESSION_STORE",
        ],
        env_set: &[],
        config_env: None,
        config_arg: Some("--config"),
        config_file: "devin.json",
        config: devin_config,
        error_reason: devin_error_reason,
        prepare: Some(prepare_devin_data),
    },
];

fn agent(id: &str) -> Result<&'static Agent, String> {
    AGENTS.iter().find(|agent| agent.id == id).ok_or_else(|| "Unknown agent".to_owned())
}

/// OpenCode's configuration for one Doop task, loaded on top of the person's
/// own (their providers and logins are what the run is for). The task runs as
/// an agent of its own whose prompt is Doop's and whose permissions deny every
/// tool but the ones of the MCP server named `doop`: OpenCode leaves a denied
/// tool out of what it offers the model, so the model is shown Doop's tools
/// alone, whatever the person's configuration allows or connects. Checked
/// against 1.19.6 with a personal configuration that allowed everything and
/// had an MCP server of its own. The person's own rules file
/// (`~/.config/opencode/AGENTS.md`) is still read, as part of their setup.
fn opencode_config(system: &str, model: Option<&str>) -> Value {
    let permission = json!({"*": "deny", "doop_*": "allow"});
    let mut config = json!({
        "$schema": "https://opencode.ai/config.json",
        "share": "disabled",
        "autoupdate": false,
        "permission": permission,
        "default_agent": "doop-canvas",
        "agent": {"doop-canvas": {
            "mode": "primary",
            "description": "A Doop canvas task",
            "prompt": system,
            "permission": permission,
        }},
    });
    if let Some(model) = model {
        config["model"] = json!(model);
    }
    config
}

/// Devin's controlled user configuration for one Doop task. Unlike OpenCode,
/// Devin has no per-agent prompt setting here; the ACP runner prepends the
/// system prompt instead. `disabled_tools` was added in 3000.10.21 and is the
/// primary lock-down; permissions are the second layer because hidden tool
/// names have changed over time. `Exec(*)` needs the fixed matcher from
/// 3000.10.31, and `--process-model` needs 3000.13.4.
fn devin_config(_system: &str, _model: Option<&str>) -> Value {
    json!({
        "auto_update": false,
        "permission_mode": "normal",
        "subagents_enabled": false,
        "attribution": false,
        "disabled_tools": [
            "read", "write", "edit", "apply_patch", "notebook_read", "notebook_edit",
            "grep", "glob", "find_file_by_name", "fast_context", "exec", "restricted_exec",
            "exec_tool", "exec_output", "local_exec", "get_output", "write_to_process", "kill_shell", "webfetch", "web_search",
            "ask_user_question", "todo_write", "write_plan", "update_plan", "exit_plan_mode", "skill", "update_goal",
            "run_subagent", "read_subagent", "sidekick", "request_scope", "view_image", "browser_tab",
            "browser_preview", "close_browser_preview", "read_page_content", "scripted_tools",
            "shell_command", "terminal", "terminal_output", "kill_terminal", "add_workspace_directory",
            "code_search", "instant_context", "mcp_list_servers", "mcp_call_tool", "mcp_read_resource"
        ],
        "permissions": {
            "allow": ["mcp__doop__*"],
            "ask": ["mcp__*"],
            "deny": [
                "read", "edit", "grep", "glob", "exec",
                "Read(/**)", "Write(/**)", "Exec(*)", "Fetch(*)"
            ]
        },
        "read_config_from": {
            "agents_standard": false,
            "cursor": false,
            "windsurf": false,
            "claude": false,
            "copilot": false,
            "codex": false,
            "kiro": false,
            "opencode": false,
            "zed": false,
            "cloud": false
        }
    })
}

/// `devin 3000.17.16 (fd34b432f577)` -> (3000, 17, 16).
fn devin_version(line: &str) -> Option<claude::Version> {
    claude::parse_version(line.strip_prefix("devin ").unwrap_or(line))
}

/// Devin's model catalog is nested family/variant JSON. The variants are
/// thousands of reasoning/performance combinations; the family slug is what
/// `--model` resolves to the family's default, so the menu stays complete
/// without becoming unusable.
fn parse_devin_models(output: &str) -> Vec<String> {
    let Ok(catalog) = serde_json::from_str::<Value>(output) else { return Vec::new() };
    let mut seen = BTreeSet::new();
    catalog["families"]
        .as_array()
        .into_iter()
        .flat_map(|families| families.iter())
        .filter_map(|family| family["slug"].as_str().or_else(|| family["family_uid"].as_str()))
        .filter(|id| valid_model(id))
        .filter(|id| seen.insert(id.to_owned()))
        .take(MAX_MODELS)
        .map(str::to_owned)
        .collect()
}

/// The first useful piece of a tracing error line. Devin's structured ACP
/// errors carry most failures; stderr is only the retry detector's fallback.
fn devin_error_reason(line: &str) -> Option<String> {
    if !line.contains(" ERROR ") {
        return None;
    }
    let rest = line.split_once(" ERROR ")?.1;
    let reason = rest.split_once(':').map(|(_, reason)| reason).unwrap_or(rest).trim();
    let reason: String = reason.chars().take(400).collect();
    (!reason.is_empty()).then_some(reason)
}

/// The reason in one line of OpenCode's log: `… level=ERROR … error.error="AI_APICallError: …"`.
fn opencode_error_reason(line: &str) -> Option<String> {
    if !line.contains("level=ERROR") {
        return None;
    }
    let rest = line.split_once("error.error=")?.1;
    let reason = match rest.strip_prefix('"') {
        Some(quoted) => quoted.split('"').next()?,
        None => rest.split_whitespace().next()?,
    };
    // the error's class name says nothing to a person
    let reason = match reason.split_once(": ") {
        Some((class, rest)) if class.starts_with("AI_") && !class.contains(' ') => rest,
        _ => reason,
    };
    let reason: String = reason.trim().chars().take(400).collect();
    (!reason.is_empty()).then_some(reason)
}

type ActiveRun = (String, &'static Agent, Cancel);

#[derive(Default)]
pub struct CliAgentState {
    active: Mutex<Option<ActiveRun>>,
}

/// As for a Claude run: stop the agent and wait for it to be reaped before
/// Tauri tears the runtime down.
pub fn shutdown(state: &CliAgentState) {
    if let Ok(active) = state.active.lock() {
        if let Some((_, _, cancel)) = active.as_ref() {
            cancel.store(true, Ordering::SeqCst);
        }
    }
    let deadline = Instant::now() + Duration::from_secs(4);
    while Instant::now() < deadline {
        if state.active.lock().map(|active| active.is_none()).unwrap_or(true) {
            break;
        }
        std::thread::sleep(Duration::from_millis(25));
    }
}

fn home() -> Option<PathBuf> {
    std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")).map(PathBuf::from)
}

/// Every place the agent's CLI may be: its installer's folders, the login
/// shell's PATH and the app's own, npm's global folder on Windows (whose
/// `.cmd` shim cannot be started directly) and the Homebrew prefixes.
fn candidates(agent: &Agent, home: Option<&Path>, shell_path: Option<&OsStr>, own_path: Option<&OsStr>, appdata: Option<&Path>) -> Vec<PathBuf> {
    let name = if cfg!(windows) { format!("{}.exe", agent.binary) } else { agent.binary.to_owned() };
    let mut found: Vec<PathBuf> = Vec::new();
    if let Some(home) = home {
        found.extend(agent.home_dirs.iter().map(|dir| home.join(dir).join(&name)));
    }
    for path in [shell_path, own_path].into_iter().flatten() {
        found.extend(std::env::split_paths(path).map(|dir| dir.join(&name)));
    }
    if cfg!(windows) {
        found.extend(appdata.map(|dir| dir.join("npm").join(agent.npm_package_exe)));
    } else {
        found.extend(["/opt/homebrew/bin", "/usr/local/bin"].map(|dir| Path::new(dir).join(&name)));
    }
    let mut seen = HashSet::new();
    found
        .into_iter()
        .filter(|path| path.is_file())
        .filter(|path| seen.insert(std::fs::canonicalize(path).unwrap_or_else(|_| path.clone())))
        .collect()
}

struct Cli {
    path: PathBuf,
    version: Option<claude::Version>,
    /// the login shell's PATH, which the agent and what it starts run under
    env_path: Option<OsString>,
}

/// A command for the agent's CLI with nothing on stdin, under the login
/// shell's PATH and without a console window on Windows.
fn command(path: &Path, env_path: Option<&OsStr>) -> Command {
    let mut cmd = host_env::command(path);
    if let Some(path) = env_path {
        cmd.env("PATH", path);
    }
    cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    cmd
}

/// What a short-lived command printed, or nothing when it failed, hung past
/// `timeout` or printed more than a megabyte.
fn output_of(mut cmd: Command, timeout: Duration) -> Option<String> {
    let mut child = cmd.spawn().ok()?;
    let mut stdout = child.stdout.take()?;
    let reader = std::thread::spawn(move || {
        let mut text = Vec::new();
        let _ = (&mut stdout).take(1_000_000).read_to_end(&mut text);
        String::from_utf8_lossy(&text).into_owned()
    });
    let started = Instant::now();
    let ok = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status.success(),
            Ok(None) if started.elapsed() > timeout => {
                let _ = child.kill();
                let _ = child.wait();
                break false;
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(25)),
            Err(_) => break false,
        }
    };
    let text = reader.join().ok()?;
    ok.then_some(text)
}

fn version_of(agent: &Agent, path: &Path, env_path: Option<&OsStr>) -> Option<claude::Version> {
    let mut cmd = command(path, env_path);
    cmd.arg("--version");
    (agent.parse_version)(output_of(cmd, Duration::from_secs(10))?.lines().next()?)
}

/// The newest install found, by `--version`; one that will not say stands in
/// only when none will.
fn resolve(agent: &Agent, fresh: bool) -> Option<Cli> {
    let env_path = claude::shell_path(fresh);
    let appdata = std::env::var_os("APPDATA").map(PathBuf::from);
    let found = candidates(agent, home().as_deref(), env_path.as_deref(), std::env::var_os("PATH").as_deref(), appdata.as_deref());
    let versioned: Vec<(PathBuf, Option<claude::Version>)> =
        found.into_iter().map(|path| { let version = version_of(agent, &path, env_path.as_deref()); (path, version) }).collect();
    let first = versioned.first().cloned();
    let (path, version) = versioned.into_iter().filter(|(_, version)| version.is_some()).max_by_key(|(_, version)| *version).or(first)?;
    Some(Cli { path, version, env_path })
}

fn supported(agent: &Agent, cli: &Cli) -> bool {
    cli.version.is_some_and(|version| version >= agent.min_version)
}

fn supported_cli(agent: &Agent) -> Result<Cli, String> {
    let cli = resolve(agent, false).ok_or_else(|| format!("{} was not found on this computer. Install it, then refresh.", agent.name))?;
    if supported(agent, &cli) {
        return Ok(cli);
    }
    let found = cli.version.map(claude::version_text).unwrap_or_else(|| "an unknown version".into());
    Err(format!(
        "{} {found} at {} is older than the {} Doop needs. Run `{}`, then refresh.",
        agent.name,
        cli.path.display(),
        claude::version_text(agent.min_version),
        agent.how_to_update
    ))
}

/// Mirrors `isCliModel` in shared/localAgent.ts: `provider/model` as the CLI
/// lists it. The id is written into the run's configuration as JSON, never
/// passed as an argument; the shape is checked so a menu holds only ids.
fn valid_model(model: &str) -> bool {
    (1..=MAX_MODEL_ID).contains(&model.len())
        && model.as_bytes()[0].is_ascii_alphanumeric()
        && model.chars().all(|c| c.is_ascii_alphanumeric() || "._:@/+-".contains(c))
}

/// One model id per line; anything else a CLI prints around them is dropped.
fn parse_models(output: &str) -> Vec<String> {
    let mut seen = BTreeSet::new();
    output
        .lines()
        .map(str::trim)
        .filter(|line| line.contains('/') && valid_model(line))
        .filter(|line| seen.insert(line.to_string()))
        .take(MAX_MODELS)
        .map(str::to_owned)
        .collect()
}

fn models_of(agent: &Agent, cli: &Cli) -> Vec<String> {
    let mut cmd = command(&cli.path, cli.env_path.as_deref());
    cmd.args(agent.models_args);
    if let Some(keep) = agent.env_inherit {
        restrict_environment(&mut cmd, keep);
    }
    for name in agent.env_remove {
        cmd.env_remove(name);
    }
    let isolated = if agent.prepare.is_some() {
        match tempfile::tempdir() {
            Ok(dir) => Some(dir),
            Err(_) => return Vec::new(),
        }
    } else {
        None
    };
    if let (Some(prepare), Some(dir)) = (agent.prepare, isolated.as_ref()) {
        if prepare(&mut cmd, dir.path()).is_err() {
            return Vec::new();
        }
    }
    output_of(cmd, Duration::from_secs(30)).map(|output| (agent.parse_models)(&output)).unwrap_or_default()
}

fn directory(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("cli-agents");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

/// Which Doop accounts agreed, on this computer, to each agent running their tasks.
type Connections = BTreeMap<String, BTreeSet<String>>;

fn read_connections(file: &Path) -> Connections {
    std::fs::read(file).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default()
}

fn connections_file(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(directory(app)?.join("connections.json"))
}

fn connected(app: &AppHandle, agent: &Agent, user_id: &str) -> Result<bool, String> {
    Ok(read_connections(&connections_file(app)?).get(agent.id).is_some_and(|users| users.contains(user_id)))
}

fn valid_id(id: &str) -> bool {
    id.len() == 36 && id.chars().all(|c| c.is_ascii_hexdigit() || c == '-')
}

/// Removes a job folder. OpenCode should write only its configuration there,
/// so anything unknown keeps that folder; a Devin job folder is entirely run
/// state, including a copied bearer credential and whatever logs this version
/// writes, so every byte of it goes.
fn remove_job(agent: &Agent, dir: &Path) {
    if agent.id == "devin" {
        let _ = std::fs::remove_dir_all(dir);
    } else {
        let _ = std::fs::remove_file(dir.join(agent.config_file));
        let _ = std::fs::remove_dir(dir);
    }
}

/// Job folders a crash or a forced quit left behind. Only with no run going.
fn remove_abandoned_jobs(agent: &Agent, dir: &Path) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        if entry.file_type().is_ok_and(|kind| kind.is_dir()) && valid_id(&entry.file_name().to_string_lossy()) {
            remove_job(agent, &entry.path());
        }
    }
}

/// What the page shows for one agent on this computer. `models` asks the CLI
/// for its model list too (a few seconds), `fresh` asks the login shell for
/// its PATH again.
#[tauri::command]
pub async fn cli_agent_status(app: AppHandle, user_id: String, agent: String, models: Option<bool>, fresh: Option<bool>) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let agent = self::agent(&agent)?;
        if let Ok(active) = app.state::<CliAgentState>().active.lock() {
            if active.is_none() {
                remove_abandoned_jobs(agent, &directory(&app)?.join(agent.id));
            }
        }
        let enabled = connected(&app, agent, &user_id)?;
        let min_version = claude::version_text(agent.min_version);
        let Some(cli) = resolve(agent, fresh.unwrap_or(false)) else {
            return Ok(json!({"installed": false, "enabled": enabled, "minVersion": min_version}));
        };
        let outdated = !supported(agent, &cli);
        let mut status = json!({
            "installed": true,
            "enabled": enabled,
            "outdated": outdated,
            "minVersion": min_version,
            "cliPath": cli.path.to_string_lossy(),
            "cliVersion": cli.version.map(claude::version_text),
        });
        if models.unwrap_or(false) && !outdated {
            status["models"] = json!(models_of(agent, &cli));
        }
        Ok(status)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn cli_agent_connect(app: AppHandle, user_id: String, agent: String, enabled: bool) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let agent = self::agent(&agent)?;
        if user_id.is_empty() || user_id.len() > 256 {
            return Err("Invalid account".into());
        }
        let file = connections_file(&app)?;
        let mut connections = read_connections(&file);
        let users = connections.entry(agent.id.to_owned()).or_default();
        if enabled && !users.contains(&user_id) {
            supported_cli(agent)?;
            let accepted = rfd::MessageDialog::new()
                .set_title(format!("Use {} for Doop?", agent.name))
                .set_description(format!(
                    "Doop will run the {name} installed on this computer for this Doop account's canvas tasks, with the model providers and logins {name} is set up with; whatever they cost is billed by them. {lockdown} Tasks run while this desktop app is open{after}.",
                    name = agent.name,
                    lockdown = if agent.id == "devin" {
                        "Doop offers only its canvas tools, denies file, terminal, web, subagent, and unrelated MCP tools, and fails a run if another tool completes; organization-required plugins are outside Doop's control."
                    } else {
                        "Only Doop's canvas tools are enabled: the agent is given no access to your files or terminal."
                    },
                    after = if agent.id == "devin" { "; its local Devin transcript is removed with each run" } else { ", and appear in the agent's session list" }
                ))
                .set_buttons(rfd::MessageButtons::OkCancel)
                .show();
            if accepted != rfd::MessageDialogResult::Ok {
                return Err("Connection cancelled".into());
            }
            users.insert(user_id);
        } else if !enabled {
            users.remove(&user_id);
        }
        std::fs::write(file, serde_json::to_vec(&connections).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

fn stop_active(active: &Mutex<Option<ActiveRun>>, agent: Option<&str>) -> Result<bool, String> {
    let requested = agent.map(self::agent).transpose()?;
    if let Some((_, running, cancel)) = active.lock().map_err(|e| e.to_string())?.as_ref() {
        if requested.is_none_or(|requested| requested.id == running.id) {
            cancel.store(true, Ordering::SeqCst);
            return Ok(true);
        }
    }
    Ok(false)
}

#[tauri::command]
pub fn cli_agent_stop(state: State<'_, CliAgentState>, agent: Option<String>) -> Result<(), String> {
    stop_active(&state.active, agent.as_deref()).map(|_| ())
}

fn field<'a>(job: &'a Value, name: &str) -> Result<&'a str, String> {
    job[name].as_str().ok_or_else(|| format!("Missing {name}"))
}

#[tauri::command]
pub async fn cli_agent_run(app: AppHandle, user_id: String, job: Value, state: State<'_, CliAgentState>) -> Result<Value, String> {
    let agent = agent(field(&job, "agent")?)?;
    if !connected(&app, agent, &user_id)? {
        return Err(format!("Connect {} on this device first", agent.name));
    }
    let id = field(&job, "id")?.to_owned();
    if !valid_id(&id) {
        return Err("Invalid run id".into());
    }
    let cancel: Cancel = Arc::new(AtomicBool::new(false));
    {
        let mut active = state.active.lock().map_err(|e| e.to_string())?;
        if let Some((_, running, _)) = active.as_ref() {
            return Err(format!("{} is already running a task", running.name));
        }
        *active = Some((id.clone(), agent, cancel.clone()));
    }
    let handle = app.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let dir = directory(&handle)?.join(agent.id).join(&id);
        let cli = supported_cli(agent)?;
        let server = format!("{}/local-agent/mcp/{}", crate::base_url(), id);
        let outcome = run(agent, &cli, &dir, &server, &job, &cancel, |text| {
            let _ = handle.emit_to("main", "cli-agent-progress", json!({"id": id, "text": text}));
        });
        remove_job(agent, &dir);
        outcome
    })
    .await;
    *state.active.lock().map_err(|e| e.to_string())? = None;
    result.map_err(|e| e.to_string())?.map(|outcome| outcome.json())
}

/// Devin's sign-in, copied into the run folder so its transcript database,
/// logs and MCP OAuth cache can be isolated there too. The token file itself
/// is a bearer credential: Doop never sends it anywhere, and the copy is
/// removed with the run folder. Copying it means the run can use the sign-in
/// without writing credential or session changes back into the person's normal
/// CLI state.
fn copy_devin_file(source_root: &Path, target_root: &Path, relative: &Path) -> Result<(), String> {
    let source = source_root.join(relative);
    if !source.is_file() {
        return Ok(());
    }
    let target = target_root.join(relative);
    if let Some(parent) = target.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    std::fs::copy(&source, &target).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&target, std::fs::Permissions::from_mode(0o600)).map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn copy_devin_sign_in(source_root: Option<PathBuf>, target_root: &Path) -> Result<(), String> {
    let Some(source_root) = source_root else { return Ok(()) };
    copy_devin_file(&source_root, target_root, Path::new("credentials.toml"))?;
    copy_devin_file(&source_root, target_root, Path::new("cli/installation_id"))
}

/// The one personal setting a Devin run keeps: the model the person made
/// their CLI's default. Everything else that could loosen the lock-down comes
/// from the controlled configuration alone.
fn devin_user_model_in(path: &Path) -> Option<String> {
    let config: Value = serde_json::from_str(&std::fs::read_to_string(path).ok()?).ok()?;
    let model = config["agent"]["model"].as_str()?;
    valid_model(model).then(|| model.to_owned())
}

fn devin_user_model() -> Option<String> {
    #[cfg(unix)]
    let path = std::env::var_os("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .or_else(|| home().map(|home| home.join(".config")))
        .map(|root| root.join("devin/config.json"));
    #[cfg(windows)]
    let path = std::env::var_os("APPDATA")
        .map(PathBuf::from)
        .or_else(|| home().map(|home| home.join("AppData/Roaming")))
        .map(|root| root.join("devin/config.json"));
    devin_user_model_in(&path?)
}

/// Point every writable Devin directory at the run folder, while copying only
/// the sign-in files the run needs. ACP carries Doop's bearer token in the
/// session configuration; Devin writes per-run logs and a transcript database,
/// so leaving them in the person's normal data directory could keep that token
/// after the job folder is removed.
fn prepare_devin_data(cmd: &mut Command, dir: &Path) -> Result<(), String> {
    cmd.env("DEVIN_SESSIONS_DIR", dir.join("sessions"));
    let isolated_home = dir.join("home");
    let isolated_temp = dir.join("tmp");
    std::fs::create_dir_all(&isolated_home).map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&isolated_temp).map_err(|e| e.to_string())?;
    cmd.env("HOME", &isolated_home);
    cmd.env("USERPROFILE", &isolated_home);
    cmd.env("TMPDIR", &isolated_temp);
    cmd.env("TMP", &isolated_temp);
    cmd.env("TEMP", &isolated_temp);
    #[cfg(unix)]
    {
        let data = dir.join("xdg-data");
        cmd.env("XDG_DATA_HOME", &data);
        cmd.env("XDG_CONFIG_HOME", dir.join("xdg-config"));
        cmd.env("XDG_CACHE_HOME", dir.join("xdg-cache"));
        cmd.env("XDG_STATE_HOME", dir.join("xdg-state"));
        let source = std::env::var_os("XDG_DATA_HOME").map(PathBuf::from).or_else(|| home().map(|home| home.join(".local/share")));
        copy_devin_sign_in(source.map(|root| root.join("devin")), &data.join("devin"))?;
    }
    #[cfg(windows)]
    {
        let roaming = dir.join("appdata-roaming");
        let local = dir.join("appdata-local");
        cmd.env("APPDATA", &roaming);
        cmd.env("LOCALAPPDATA", &local);
        let roaming_source = std::env::var_os("APPDATA").map(PathBuf::from).or_else(|| home().map(|home| home.join("AppData/Roaming")));
        copy_devin_sign_in(roaming_source.map(|root| root.join("devin")), &roaming.join("devin"))?;
        let local_source = std::env::var_os("LOCALAPPDATA").map(PathBuf::from).or_else(|| home().map(|home| home.join("AppData/Local")));
        copy_devin_sign_in(local_source.map(|root| root.join("devin")), &local.join("devin"))?;
    }
    Ok(())
}

/// Remove every inherited variable but the few the agent is allowed to see.
/// The command may already carry a corrected PATH, so this culls the parent
/// environment rather than clearing the command wholesale.
fn restrict_environment(cmd: &mut Command, keep: &[&str]) {
    for (key, _) in std::env::vars_os() {
        let key_upper = key.to_string_lossy().to_uppercase();
        if !keep.iter().any(|keep| key_upper == *keep) {
            cmd.env_remove(key);
        }
    }
}

/// Devin's project-level plugin governance in the run folder. Personal plugin
/// imports are off in the user configuration, but this also forbids plugins
/// installed on the machine itself. Organization-required plugins still win
/// inside Devin; the ACP tool guard remains the last line against their tools.
fn write_devin_project_lockdown(dir: &Path) -> Result<(), String> {
    let project = dir.join(".devin");
    std::fs::create_dir_all(&project).map_err(|e| e.to_string())?;
    write_private(project.join("config.json").as_path(), json!({"forbiddenPlugins": ["*"]}).to_string().as_bytes())
}

/// One task on the agent: its configuration written into the run's own empty
/// folder, the CLI started there as an ACP agent, and the prompt driven to its
/// end. The run's token goes to the agent over its stdin only (the session's
/// MCP server), never into a file or an argument.
fn run(agent: &Agent, cli: &Cli, dir: &Path, server: &str, job: &Value, cancel: &AtomicBool, on_text: impl FnMut(&str)) -> Result<acp::Outcome, String> {
    let token = field(job, "token")?;
    if token.len() != 64 || !token.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err("Invalid run token".into());
    }
    let model = field(job, "model")?;
    if model != "default" && !valid_model(model) {
        return Err("Invalid model".into());
    }
    let prompt = field(job, "prompt")?;
    let system = field(job, "system")?;
    if prompt.len() + system.len() > 1_000_000 {
        return Err("Task is too large".into());
    }
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700)).map_err(|e| e.to_string())?;
    }
    let model_override = if model != "default" {
        Some(model.to_owned())
    } else if agent.id == "devin" {
        devin_user_model()
    } else {
        None
    };
    let config_path = dir.join(agent.config_file);
    let config = (agent.config)(system, model_override.as_deref());
    write_private(&config_path, config.to_string().as_bytes())?;
    if agent.id == "devin" {
        write_devin_project_lockdown(dir)?;
    }
    let mut cmd = command(&cli.path, cli.env_path.as_deref());
    cmd.current_dir(dir).stdin(Stdio::piped()).stderr(Stdio::piped());
    if let Some(config_arg) = agent.config_arg {
        cmd.arg(config_arg).arg(&config_path);
    }
    cmd.args(agent.acp_args);
    if let Some(model) = model_override.as_deref() {
        if let Some(model_arg) = agent.model_arg {
            cmd.arg(model_arg).arg(model);
        }
    }
    if let Some(keep) = agent.env_inherit {
        restrict_environment(&mut cmd, keep);
    }
    for name in agent.env_remove {
        cmd.env_remove(name);
    }
    cmd.envs(agent.env_set.iter().copied());
    if let Some(config_env) = agent.config_env {
        cmd.env(config_env, &config_path);
    }
    if let Some(prepare) = agent.prepare {
        prepare(&mut cmd, dir)?;
    }
    let child = cmd.spawn().map_err(|e| format!("Could not start {}: {e}", agent.name))?;
    let prompt = if agent.id == "devin" { format!("{system}\n\n{prompt}") } else { prompt.to_owned() };
    let tool_guard = if agent.id == "devin" {
        acp::ToolGuard::DevinMcp { server: MCP_NAME.into() }
    } else {
        acp::ToolGuard::Prefix(format!("{MCP_NAME}_"))
    };
    let session = acp::Session {
        cwd: dir.to_string_lossy().into_owned(),
        mcp: acp::McpServer { name: MCP_NAME.into(), url: server.to_owned(), token: token.to_owned() },
        prompt,
        tool_guard,
        agent_name: agent.name.to_owned(),
    };
    let watch = acp::Watch { total: RUN_LIMIT, idle: IDLE_LIMIT, errors_in_a_row: ERRORS_IN_A_ROW, error_reason: agent.error_reason };
    Ok(acp::drive(child, session, &watch, cancel, on_text))
}

/// A new file only this user can read: the run's configuration holds the
/// task's whole system prompt.
fn write_private(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    options.open(path).and_then(|mut file| file.write_all(bytes)).map_err(|e| e.to_string())
}

/// The ids the page may name, for the marker it reads at start-up.
pub fn ids() -> Vec<&'static str> {
    AGENTS.iter().map(|agent| agent.id).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn opencode() -> &'static Agent {
        agent("opencode").unwrap()
    }

    fn devin() -> &'static Agent {
        agent("devin").unwrap()
    }

    #[test]
    fn the_run_configuration_gives_the_model_doops_tools_and_no_others() {
        let config = opencode_config("You design on a Doop canvas.", Some("anthropic/claude-sonnet-5"));
        let rules = json!({"*": "deny", "doop_*": "allow"});
        assert_eq!(config["permission"], rules);
        assert_eq!(config["default_agent"], "doop-canvas");
        assert_eq!(config["agent"]["doop-canvas"]["permission"], rules);
        assert_eq!(config["agent"]["doop-canvas"]["prompt"], "You design on a Doop canvas.");
        assert_eq!(config["agent"]["doop-canvas"]["mode"], "primary");
        assert_eq!(config["model"], "anthropic/claude-sonnet-5");
        assert_eq!(config["share"], "disabled");
        // the CLI's own default model is left to its configuration
        assert!(opencode_config("x", None).get("model").is_none());
    }

    #[test]
    fn nothing_in_the_environment_outranks_the_run_configuration() {
        let agent = opencode();
        for name in ["OPENCODE_CONFIG_CONTENT", "OPENCODE_CONFIG_DIR", "OPENCODE_PERMISSION"] {
            assert!(agent.env_remove.contains(&name), "{name}");
        }
        assert!(agent.acp_args.contains(&"--pure"));
        assert!(agent.env_set.contains(&("OPENCODE_DISABLE_PROJECT_CONFIG", "1")));
        assert_eq!(agent.config_env, Some("OPENCODE_CONFIG"));
    }

    #[test]
    fn devins_run_configuration_disables_coding_tools_and_allows_only_doop_mcp() {
        let config = devin_config("unused", Some("swe-2-1-medium"));
        let disabled = config["disabled_tools"].as_array().unwrap();
        for tool in ["read", "write", "edit", "exec", "webfetch", "run_subagent", "mcp_list_servers"] {
            assert!(disabled.iter().any(|name| name == tool), "{tool}");
        }
        assert!(!disabled.iter().any(|name| name == "mcp_list_tools"));
        assert_eq!(config["permissions"]["allow"], json!(["mcp__doop__*"]));
        assert!(config["permissions"]["deny"].as_array().unwrap().iter().any(|rule| rule == "Exec(*)"));
        assert_eq!(config["read_config_from"]["cloud"], false);
        assert_eq!(config["subagents_enabled"], false);
        assert_eq!(devin().config_arg, Some("--config"));
        assert_eq!(devin().model_arg, Some("--model"));
        assert!(devin().acp_args.contains(&"in-process"));
        for name in ["DEVIN_PERMISSION_MODE", "DEVIN_PLUGIN_ROOT", "DEVIN_SESSIONS_DIR", "DEVIN_SESSION_STORE"] {
            assert!(devin().env_remove.contains(&name), "{name}");
        }
    }

    #[test]
    fn devins_own_default_model_is_the_one_setting_carried_over() {
        let root = tempfile::tempdir().unwrap();
        let config = root.path().join("config.json");
        std::fs::write(&config, r#"{"agent":{"model":"swe-2.1"}}"#).unwrap();
        assert_eq!(devin_user_model_in(&config).as_deref(), Some("swe-2.1"));
        std::fs::write(&config, r#"{"agent":{"model":"bad model"}}"#).unwrap();
        assert_eq!(devin_user_model_in(&config), None);
        std::fs::write(&config, "not json").unwrap();
        assert_eq!(devin_user_model_in(&config), None);
    }

    #[test]
    fn devins_environment_is_a_small_inherited_allowlist() {
        let keep = devin().env_inherit.unwrap();
        for name in ["PATH", "HOME", "TMPDIR", "HTTPS_PROXY", "SSL_CERT_FILE", "APPDATA", "SYSTEMROOT"] {
            assert!(keep.contains(&name), "{name}");
        }
        for name in ["DEVIN_API_URL", "DEVIN_MODEL", "CHISEL_PURE_ACP_WIRE_LOG", "WINDSURF_API_KEY", "OPENAI_API_KEY", "ANTHROPIC_API_KEY", "XDG_DATA_HOME"] {
            assert!(!keep.contains(&name), "{name}");
        }
    }

    #[cfg(unix)]
    #[test]
    fn devins_sign_in_is_copied_into_its_isolated_data_dir() {
        let root = tempfile::tempdir().unwrap();
        let source = root.path().join("source");
        let target = root.path().join("target");
        std::fs::create_dir_all(source.join("cli")).unwrap();
        std::fs::write(source.join("credentials.toml"), "secret").unwrap();
        std::fs::write(source.join("cli/installation_id"), "install").unwrap();
        copy_devin_sign_in(Some(source), &target).unwrap();
        assert_eq!(std::fs::read_to_string(target.join("credentials.toml")).unwrap(), "secret");
        assert_eq!(std::fs::read_to_string(target.join("cli/installation_id")).unwrap(), "install");
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(std::fs::metadata(target.join("credentials.toml")).unwrap().permissions().mode() & 0o777, 0o600);
    }

    #[cfg(unix)]
    #[test]
    fn devins_writable_directories_are_in_the_run_folder() {
        let root = tempfile::tempdir().unwrap();
        let mut cmd = Command::new("sh");
        prepare_devin_data(&mut cmd, root.path()).unwrap();
        let env: BTreeMap<_, _> = cmd.get_envs().map(|(key, value)| (key.to_string_lossy().into_owned(), value.map(|value| value.to_string_lossy().into_owned()))).collect();
        assert_eq!(env["XDG_DATA_HOME"].as_deref(), Some(root.path().join("xdg-data").to_string_lossy().as_ref()));
        assert_eq!(env["XDG_CONFIG_HOME"].as_deref(), Some(root.path().join("xdg-config").to_string_lossy().as_ref()));
        assert_eq!(env["XDG_CACHE_HOME"].as_deref(), Some(root.path().join("xdg-cache").to_string_lossy().as_ref()));
        assert_eq!(env["XDG_STATE_HOME"].as_deref(), Some(root.path().join("xdg-state").to_string_lossy().as_ref()));
        assert_eq!(env["DEVIN_SESSIONS_DIR"].as_deref(), Some(root.path().join("sessions").to_string_lossy().as_ref()));
        assert_eq!(env["HOME"].as_deref(), Some(root.path().join("home").to_string_lossy().as_ref()));
        assert_eq!(env["USERPROFILE"].as_deref(), Some(root.path().join("home").to_string_lossy().as_ref()));
        assert_eq!(env["TMPDIR"].as_deref(), Some(root.path().join("tmp").to_string_lossy().as_ref()));
        assert_eq!(env["TEMP"].as_deref(), Some(root.path().join("tmp").to_string_lossy().as_ref()));
    }

    #[test]
    fn devins_project_configuration_forbids_local_plugins() {
        let root = tempfile::tempdir().unwrap();
        write_devin_project_lockdown(root.path()).unwrap();
        let config: Value = serde_json::from_str(&std::fs::read_to_string(root.path().join(".devin/config.json")).unwrap()).unwrap();
        assert_eq!(config["forbiddenPlugins"], json!(["*"]));
    }

    #[test]
    fn devin_versions_and_models_are_read_from_its_own_formats() {
        assert_eq!(devin_version("devin 3000.13.4 (d9a56503ce88)"), Some((3000, 13, 4)));
        assert_eq!(devin_version("Usage: devin"), None);
        let catalog = json!({"families": [
            {"slug": "adaptive", "family_uid": "Adaptive"},
            {"slug": "swe-2.1", "family_uid": "swe-2-1"},
            {"family_uid": "gpt-6-astra"},
            {"slug": "bad model"}
        ]}).to_string();
        assert_eq!(parse_devin_models(&catalog), ["adaptive", "swe-2.1", "gpt-6-astra"]);
        assert!(parse_devin_models("not json").is_empty());
    }

    #[test]
    fn model_ids_are_provider_slash_model() {
        for model in ["opencode/big-pickle", "openrouter/anthropic/claude-3.5-sonnet:beta", "github-copilot/gpt-5.1", "ollama/qwen3:30b-a3b", "x/y@2+z"] {
            assert!(valid_model(model), "{model}");
        }
        for model in ["", "-opencode/x", "a b/c", "a/b\"c", "a/b\nc", &"x".repeat(201)] {
            assert!(!valid_model(model), "{model}");
        }
    }

    #[test]
    fn the_model_list_is_the_id_lines_of_the_output() {
        let output = "\u{1b}[0m\nopencode/big-pickle\n  stub/m1  \nstub/m1\nINFO loading models\nnot-a-model\nhttp://x y\nanthropic/claude-sonnet-5\r\n";
        assert_eq!(parse_models(output), ["opencode/big-pickle", "stub/m1", "anthropic/claude-sonnet-5"]);
        let many: String = (0..500).map(|n| format!("p/m{n}\n")).collect();
        assert_eq!(parse_models(&many).len(), MAX_MODELS);
    }

    #[test]
    fn a_failed_request_in_the_log_is_read_as_its_reason() {
        let line = r#"timestamp=2026-12-03T09:58:40.978Z level=ERROR run=143d9d51 message="stream error" providerID=opencode modelID=big-pickle error.error="AI_APICallError: Free usage limit reached. Subscribe to keep going""#;
        assert_eq!(opencode_error_reason(line).as_deref(), Some("Free usage limit reached. Subscribe to keep going"));
        let bare = "level=ERROR message=boom error.error=ECONNREFUSED other=1";
        assert_eq!(opencode_error_reason(bare).as_deref(), Some("ECONNREFUSED"));
        assert_eq!(opencode_error_reason(r#"level=INFO message="stream" error.error="x""#), None);
        assert_eq!(opencode_error_reason("level=ERROR message=boom"), None);
    }

    #[test]
    fn the_cli_is_looked_for_where_installers_put_it() {
        let root = tempfile::tempdir().unwrap();
        let name = if cfg!(windows) { "opencode.exe" } else { "opencode" };
        let home = root.path().join("home");
        let installer = home.join(".opencode/bin");
        let on_path = root.path().join("tools");
        let empty = root.path().join("empty");
        for dir in [&installer, &on_path, &empty] {
            std::fs::create_dir_all(dir).unwrap();
        }
        std::fs::write(installer.join(name), "").unwrap();
        std::fs::write(on_path.join(name), "").unwrap();
        let shell_path = std::env::join_paths([&empty, &on_path, &installer]).unwrap();
        let found = candidates(opencode(), Some(&home), Some(&shell_path), None, None);
        // the installer's folder first, and the copy of it on PATH only once
        assert_eq!(found, [installer.join(name), on_path.join(name)]);
        assert!(candidates(opencode(), Some(&empty), None, None, None).iter().all(|path| !path.starts_with(root.path())));
    }

    #[test]
    fn disconnecting_one_agent_does_not_stop_anothers_task() {
        let cancel: Cancel = Arc::new(AtomicBool::new(false));
        let active = Mutex::new(Some(("123e4567-e89b-12d3-a456-426614174000".to_owned(), opencode(), cancel.clone())));
        assert!(!stop_active(&active, Some("devin")).unwrap());
        assert!(!cancel.load(Ordering::SeqCst));
        assert!(stop_active(&active, Some("opencode")).unwrap());
        assert!(cancel.load(Ordering::SeqCst));
        assert_eq!(stop_active(&active, Some("unknown")).unwrap_err(), "Unknown agent");

        let cancel: Cancel = Arc::new(AtomicBool::new(false));
        let active = Mutex::new(Some(("123e4567-e89b-12d3-a456-426614174000".to_owned(), devin(), cancel.clone())));
        assert!(stop_active(&active, None).unwrap());
        assert!(cancel.load(Ordering::SeqCst));
    }

    #[cfg(unix)]
    #[test]
    fn devin_model_discovery_uses_an_isolated_cli_home() {
        let root = tempfile::tempdir().unwrap();
        let bin = root.path().join("devin");
        std::fs::write(
            &bin,
            "#!/bin/sh\nif [ -n \"$DEVIN_SESSIONS_DIR\" ] && [ -d \"$HOME\" ]; then printf '%s' '{\"families\":[{\"slug\":\"swe-2.1\"}]}'; fi\n",
        )
        .unwrap();
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&bin, std::fs::Permissions::from_mode(0o755)).unwrap();
        let cli = Cli { path: bin, version: None, env_path: None };
        assert_eq!(models_of(devin(), &cli), ["swe-2.1"]);
    }

    #[test]
    fn connections_are_kept_per_agent() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("connections.json");
        assert!(read_connections(&file).is_empty());
        std::fs::write(&file, r#"{"opencode":["user-1"]}"#).unwrap();
        let connections = read_connections(&file);
        assert!(connections["opencode"].contains("user-1"));
        std::fs::write(&file, "not json").unwrap();
        assert!(read_connections(&file).is_empty());
    }

    #[test]
    fn a_job_folder_is_removed_as_far_as_the_run_owns_it() {
        let root = tempfile::tempdir().unwrap();
        let job = root.path().join("123e4567-e89b-12d3-a456-426614174000");
        let kept = root.path().join("223e4567-e89b-12d3-a456-426614174000");
        for dir in [&job, &kept] {
            std::fs::create_dir_all(dir).unwrap();
            std::fs::write(dir.join("opencode.json"), "{}").unwrap();
        }
        std::fs::write(kept.join("notes.txt"), "mine").unwrap();
        remove_abandoned_jobs(opencode(), root.path());
        assert!(!job.exists());
        assert!(kept.join("notes.txt").exists() && !kept.join("opencode.json").exists());

        let devin_job = root.path().join("323e4567-e89b-12d3-a456-426614174000");
        std::fs::create_dir_all(devin_job.join("xdg-data/devin/cli")).unwrap();
        std::fs::create_dir_all(devin_job.join("sessions")).unwrap();
        std::fs::write(devin_job.join("devin.json"), "{}").unwrap();
        std::fs::write(devin_job.join("xdg-data/devin/credentials.toml"), "secret").unwrap();
        std::fs::write(devin_job.join("sessions/sessions.db"), "transcript").unwrap();
        remove_job(devin(), &devin_job);
        assert!(!devin_job.exists());

        let partial = root.path().join("423e4567-e89b-12d3-a456-426614174000");
        std::fs::create_dir_all(partial.join("xdg-data/devin")).unwrap();
        std::fs::write(partial.join("devin.json"), "{}").unwrap();
        std::fs::write(partial.join("xdg-data/devin/credentials.toml"), "secret").unwrap();
        std::fs::write(partial.join("notes.txt"), "mine").unwrap();
        remove_job(devin(), &partial);
        assert!(!partial.exists());
    }

    #[cfg(unix)]
    #[test]
    fn a_run_refuses_a_bad_token_or_model_before_starting_anything() {
        let dir = tempfile::tempdir().unwrap();
        let cli = Cli { path: PathBuf::from("/nonexistent/opencode"), version: Some((9, 0, 0)), env_path: None };
        let job = |token: &str, model: &str| json!({"id": "x", "agent": "opencode", "token": token, "model": model, "prompt": "p", "system": "s"});
        let attempt = |job: Value| run(opencode(), &cli, &dir.path().join("job"), "http://127.0.0.1/mcp", &job, &AtomicBool::new(false), |_| {});
        assert_eq!(attempt(job("short", "default")).unwrap_err(), "Invalid run token");
        assert_eq!(attempt(job(&"a".repeat(64), "--flag")).unwrap_err(), "Invalid model");
        assert!(!dir.path().join("job").exists());
        // a CLI that cannot start leaves its configuration for the caller to remove, and says so
        assert!(attempt(job(&"a".repeat(64), "default")).unwrap_err().starts_with("Could not start OpenCode"));
    }

    /// The real thing: `OPENCODE_BIN=/path/to/opencode DOOP_E2E_MCP=http://127.0.0.1:port/mcp
    /// DOOP_E2E_TOKEN=<64 hex> cargo test real_opencode -- --ignored --nocapture`, against an MCP
    /// server that takes that bearer token. Prints the outcome.
    #[test]
    #[ignore]
    fn real_opencode_runs_a_task_with_only_doops_tools() {
        let cli = Cli { path: PathBuf::from(std::env::var("OPENCODE_BIN").expect("OPENCODE_BIN")), version: None, env_path: None };
        let dir = tempfile::tempdir().unwrap();
        let job = json!({
            "id": "x", "agent": "opencode",
            "token": std::env::var("DOOP_E2E_TOKEN").expect("DOOP_E2E_TOKEN"),
            "model": std::env::var("DOOP_E2E_MODEL").unwrap_or_else(|_| "default".into()),
            "prompt": std::env::var("DOOP_E2E_PROMPT").unwrap_or_else(|_| "Save a note that says hello.".into()),
            "system": "You are the Doop design agent. Use the doop tools.",
        });
        let server = std::env::var("DOOP_E2E_MCP").expect("DOOP_E2E_MCP");
        let mut said = String::new();
        let outcome = run(opencode(), &cli, &dir.path().join("job"), &server, &job, &AtomicBool::new(false), |text| said.push_str(text)).unwrap();
        println!("OUTCOME {outcome:?}\nSAID {said}");
        if let Ok(expected) = std::env::var("DOOP_E2E_EXPECT") {
            assert_eq!(outcome.text, expected);
        }
    }

    /// The same locked-down run against a real Devin install:
    /// `DEVIN_BIN=/path/to/devin DOOP_E2E_MCP=… DOOP_E2E_TOKEN=<64 hex>
    /// cargo test real_devin -- --ignored --nocapture`.
    #[test]
    #[ignore]
    fn real_devin_runs_a_task_with_only_doops_tools() {
        let cli = Cli { path: PathBuf::from(std::env::var("DEVIN_BIN").expect("DEVIN_BIN")), version: None, env_path: None };
        let dir = tempfile::tempdir().unwrap();
        let job = json!({
            "id": "x", "agent": "devin",
            "token": std::env::var("DOOP_E2E_TOKEN").expect("DOOP_E2E_TOKEN"),
            "model": std::env::var("DOOP_E2E_MODEL").unwrap_or_else(|_| "default".into()),
            "prompt": std::env::var("DOOP_E2E_PROMPT").unwrap_or_else(|_| "Save a note that says hello.".into()),
            "system": "You are the Doop design agent. Use the doop tools.",
        });
        let server = std::env::var("DOOP_E2E_MCP").expect("DOOP_E2E_MCP");
        let mut said = String::new();
        let outcome = run(devin(), &cli, &dir.path().join("job"), &server, &job, &AtomicBool::new(false), |text| said.push_str(text)).unwrap();
        println!("OUTCOME {outcome:?}\nSAID {said}");
        if let Ok(expected) = std::env::var("DOOP_E2E_EXPECT") {
            assert_eq!(outcome.text, expected);
        }
    }
}
