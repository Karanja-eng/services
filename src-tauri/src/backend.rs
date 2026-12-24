use serde::Serialize;
use std::collections::VecDeque;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x08000000;

const DEFAULT_HOST: &str = "127.0.0.1";
const DEFAULT_PORT: u16 = 8001;
const MAX_LOG_LINES: usize = 120;
const STARTUP_TIMEOUT: Duration = Duration::from_secs(300);

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackendStatus {
    pub status: String,
    pub mode: String,
    pub api_base: String,
    pub pid: Option<u32>,
    pub python_path: Option<String>,
    pub backend_dir: Option<String>,
    pub last_error: Option<String>,
    pub recent_logs: Vec<String>,
}

struct BackendInner {
    status: String,
    mode: String,
    api_base: String,
    python_path: Option<String>,
    backend_dir: Option<String>,
    last_error: Option<String>,
    logs: VecDeque<String>,
    child: Option<Child>,
}

impl BackendInner {
    fn new() -> Self {
        let api_base = std::env::var("FUNDI_API_BASE")
            .ok()
            .map(|v| v.trim().trim_end_matches('/').to_string())
            .filter(|v| !v.is_empty())
            .unwrap_or_else(|| format!("http://{}:{}", DEFAULT_HOST, DEFAULT_PORT));

        Self {
            status: "stopped".to_string(),
            mode: "managed-local".to_string(),
            api_base,
            python_path: None,
            backend_dir: None,
            last_error: None,
            logs: VecDeque::with_capacity(MAX_LOG_LINES),
            child: None,
        }
    }

    fn push_log(&mut self, line: String) {
        if self.logs.len() >= MAX_LOG_LINES {
            self.logs.pop_front();
        }
        self.logs.push_back(line);
    }

    fn to_dto(&self) -> BackendStatus {
        BackendStatus {
            status: self.status.clone(),
            mode: self.mode.clone(),
            api_base: self.api_base.clone(),
            pid: self.child.as_ref().map(|c| c.id()),
            python_path: self.python_path.clone(),
            backend_dir: self.backend_dir.clone(),
            last_error: self.last_error.clone(),
            recent_logs: self.logs.iter().cloned().collect(),
        }
    }
}

#[derive(Clone)]
pub struct BackendManager {
    inner: Arc<Mutex<BackendInner>>,
    resource_dir: Arc<Mutex<Option<PathBuf>>>,
}

impl BackendManager {
    pub fn new() -> Self {
        Self {
            inner: Arc::new(Mutex::new(BackendInner::new())),
            resource_dir: Arc::new(Mutex::new(None)),
        }
    }

    pub fn set_resource_dir(&self, dir: PathBuf) {
        if let Ok(mut guard) = self.resource_dir.lock() {
            *guard = Some(dir);
        }
    }

    pub fn status(&self) -> BackendStatus {
        let mut guard = self.inner.lock().unwrap();
        // Refresh child state if it exited unexpectedly.
        if let Some(child) = guard.child.as_mut() {
            if let Ok(Some(exit_status)) = child.try_wait() {
                let code = exit_status
                    .code()
                    .map(|c| c.to_string())
                    .unwrap_or_else(|| "signal".to_string());
                guard.child = None;
                if guard.status != "stopped" {
                    guard.status = "error".to_string();
                    guard.last_error = Some(format!("Backend process exited unexpectedly (code {})", code));
                }
            }
        }
        guard.to_dto()
    }

    pub fn start(&self) -> Result<BackendStatus, String> {
        // Check remote override first.
        if let Ok(remote) = std::env::var("FUNDI_API_BASE") {
            let trimmed = remote.trim().trim_end_matches('/').to_string();
            if !trimmed.is_empty() && !trimmed.contains("127.0.0.1") && !trimmed.contains("localhost") {
                let mut guard = self.inner.lock().unwrap();
                guard.mode = "remote".to_string();
                guard.api_base = trimmed;
                guard.status = if probe_http_health(&guard.api_base) {
                    "running".to_string()
                } else {
                    "error".to_string()
                };
                if guard.status == "error" {
                    guard.last_error = Some(format!("Remote backend {} did not respond to health check", guard.api_base));
                }
                return Ok(guard.to_dto());
            }
        }

        // If already running or healthy externally on localhost:8001, reuse it.
        {
            let mut guard = self.inner.lock().unwrap();
            if let Some(child) = guard.child.as_mut() {
                if child.try_wait().ok().flatten().is_none() {
                    return Ok(guard.to_dto());
                }
                guard.child = None;
            }
            let api_base = guard.api_base.clone();
            if probe_http_health(&api_base) {
                guard.mode = "external-local".to_string();
                guard.status = "running".to_string();
                guard.last_error = None;
                guard.push_log(format!("Attached to existing backend at {}", api_base));
                return Ok(guard.to_dto());
            }
        }

        let res_dir = self.resource_dir.lock().ok().and_then(|g| g.clone());
        let backend_dir = find_backend_dir(res_dir.as_deref()).ok_or_else(|| {
            let msg = "Could not locate Fundi Studio backend directory (src/Backend).".to_string();
            if let Ok(mut guard) = self.inner.lock() {
                guard.status = "error".to_string();
                guard.last_error = Some(msg.clone());
            }
            msg
        })?;

        let python_exe = find_python_exe(&backend_dir).ok_or_else(|| {
            let msg = "Could not locate Python interpreter (.venv-ifc or system python).".to_string();
            if let Ok(mut guard) = self.inner.lock() {
                guard.status = "error".to_string();
                guard.last_error = Some(msg.clone());
                guard.backend_dir = Some(backend_dir.to_string_lossy().to_string());
            }
            msg
        })?;

        {
            let mut guard = self.inner.lock().unwrap();
            guard.mode = "managed-local".to_string();
            guard.status = "starting".to_string();
            guard.last_error = None;
            guard.python_path = Some(python_exe.to_string_lossy().to_string());
            guard.backend_dir = Some(backend_dir.to_string_lossy().to_string());
            guard.push_log(format!(
                "Starting FastAPI backend using {} in {}",
                python_exe.display(),
                backend_dir.display()
            ));
        }

        let child = spawn_backend_process(&python_exe, &backend_dir, false).map_err(|e| {
            if let Ok(mut guard) = self.inner.lock() {
                guard.status = "error".to_string();
                guard.last_error = Some(e.clone());
            }
            e
        })?;

        self.attach_child_and_monitor(child, python_exe, backend_dir);
        Ok(self.status())
    }

    fn attach_child_and_monitor(&self, mut child: Child, python_exe: PathBuf, backend_dir: PathBuf) {
        let stdout = child.stdout.take();
        let stderr = child.stderr.take();

        {
            let mut guard = self.inner.lock().unwrap();
            guard.child = Some(child);
        }

        if let Some(out) = stdout {
            let inner = self.inner.clone();
            std::thread::spawn(move || {
                let reader = BufReader::new(out);
                for line in reader.lines().map_while(Result::ok) {
                    if let Ok(mut g) = inner.lock() {
                        g.push_log(format!("[stdout] {}", line));
                    }
                }
            });
        }

        if let Some(err) = stderr {
            let inner = self.inner.clone();
            std::thread::spawn(move || {
                let reader = BufReader::new(err);
                for line in reader.lines().map_while(Result::ok) {
                    if let Ok(mut g) = inner.lock() {
                        g.push_log(format!("[stderr] {}", line));
                    }
                }
            });
        }

        let inner = self.inner.clone();
        std::thread::spawn(move || {
            let deadline = Instant::now() + STARTUP_TIMEOUT;
            let mut tried_standalone_fallback = false;

            loop {
                let api_base = {
                    let mut guard = inner.lock().unwrap();
                    if guard.status == "stopped" {
                        return;
                    }
                    if let Some(c) = guard.child.as_mut() {
                        if let Ok(Some(exit_status)) = c.try_wait() {
                            guard.child = None;
                            if !tried_standalone_fallback {
                                tried_standalone_fallback = true;
                                guard.push_log(format!(
                                    "Full backend exited ({:?}); falling back to cad_ifc.standalone",
                                    exit_status.code()
                                ));
                                drop(guard);
                                if let Ok(mut fb_child) = spawn_backend_process(&python_exe, &backend_dir, true) {
                                    let fb_out = fb_child.stdout.take();
                                    let fb_err = fb_child.stderr.take();
                                    {
                                        let mut g = inner.lock().unwrap();
                                        g.child = Some(fb_child);
                                    }
                                    if let Some(o) = fb_out {
                                        let i2 = inner.clone();
                                        std::thread::spawn(move || {
                                            for l in BufReader::new(o).lines().map_while(Result::ok) {
                                                if let Ok(mut g) = i2.lock() {
                                                    g.push_log(format!("[stdout] {}", l));
                                                }
                                            }
                                        });
                                    }
                                    if let Some(e) = fb_err {
                                        let i2 = inner.clone();
                                        std::thread::spawn(move || {
                                            for l in BufReader::new(e).lines().map_while(Result::ok) {
                                                if let Ok(mut g) = i2.lock() {
                                                    g.push_log(format!("[stderr] {}", l));
                                                }
                                            }
                                        });
                                    }
                                    std::thread::sleep(Duration::from_millis(400));
                                    continue;
                                } else {
                                    let mut g = inner.lock().unwrap();
                                    g.status = "error".to_string();
                                    g.last_error = Some("Failed to start cad_ifc.standalone fallback".to_string());
                                    return;
                                }
                            } else {
                                guard.status = "error".to_string();
                                guard.last_error = Some(format!(
                                    "Backend exited during startup (code {:?})",
                                    exit_status.code()
                                ));
                                return;
                            }
                        }
                    }
                    guard.api_base.clone()
                };

                if probe_http_health(&api_base) {
                    let mut guard = inner.lock().unwrap();
                    if guard.status != "stopped" {
                        guard.status = "running".to_string();
                        guard.last_error = None;
                        guard.push_log(format!("Backend healthy at {}", api_base));
                    }
                    return;
                }

                if Instant::now() >= deadline {
                    let mut guard = inner.lock().unwrap();
                    if guard.status == "starting" {
                        guard.status = "error".to_string();
                        guard.last_error = Some(format!(
                            "Timed out waiting for backend health check at {}",
                            api_base
                        ));
                    }
                    return;
                }

                std::thread::sleep(Duration::from_millis(500));
            }
        });
    }

    pub fn stop(&self) -> BackendStatus {
        let mut guard = self.inner.lock().unwrap();
        guard.status = "stopped".to_string();
        if let Some(mut child) = guard.child.take() {
            let pid = child.id();
            kill_process_tree(pid);
            let _ = child.kill();
            let _ = child.wait();
            guard.push_log(format!("Stopped managed backend (PID {})", pid));
        }
        guard.to_dto()
    }

    pub fn restart(&self) -> Result<BackendStatus, String> {
        self.stop();
        std::thread::sleep(Duration::from_millis(300));
        self.start()
    }
}

impl Drop for BackendManager {
    fn drop(&mut self) {
        let _ = self.stop();
    }
}

fn spawn_backend_process(
    python_exe: &Path,
    backend_dir: &Path,
    standalone_only: bool,
) -> Result<Child, String> {
    let mut cmd = Command::new(python_exe);
    cmd.current_dir(backend_dir);

    if standalone_only {
        cmd.args([
            "-m",
            "cad_ifc.standalone",
            "--host",
            DEFAULT_HOST,
            "--port",
            &DEFAULT_PORT.to_string(),
            "--no-reload",
        ]);
    } else {
        cmd.args([
            "-m",
            "uvicorn",
            "main:app",
            "--host",
            DEFAULT_HOST,
            "--port",
            &DEFAULT_PORT.to_string(),
        ]);
    }

    // Keep Python's adjacent DLL directory discoverable outside an activated shell.
    if let Ok(current_path) = std::env::var("PATH") {
        let mut extra_paths: Vec<String> = Vec::new();
        if let Some(parent) = python_exe.parent() {
            let lib_bin = parent.join("Library").join("bin");
            if lib_bin.exists() {
                extra_paths.push(lib_bin.to_string_lossy().to_string());
            }
        }
        if !extra_paths.is_empty() {
            cmd.env("PATH", format!("{};{}", extra_paths.join(";"), current_path));
        }
    }

    cmd.env("PYTHONUNBUFFERED", "1");
    if let Some(data_dir) = local_data_dir() {
        if let Err(error) = std::fs::create_dir_all(&data_dir) {
            return Err(format!("Could not create Fundi Studio data directory ({}): {}", data_dir.display(), error));
        }
        cmd.env("FUNDI_DATA_DIR", data_dir);
    }
    // Expose optional repository-local CAD packages when running from a source checkout.
    if let Some(repo_root) = backend_dir.parent().and_then(|p| p.parent()) {
        let venv_sp = repo_root.join(".venv-ifc").join("Lib").join("site-packages");
        if venv_sp.exists() {
            let existing_pp = std::env::var("PYTHONPATH").unwrap_or_default();
            let pp = if existing_pp.is_empty() {
                venv_sp.to_string_lossy().to_string()
            } else {
                format!("{};{}", venv_sp.to_string_lossy(), existing_pp)
            };
            cmd.env("PYTHONPATH", pp);
        }
    }
    cmd.stdout(Stdio::piped()).stderr(Stdio::piped());

    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);

    cmd.spawn()
        .map_err(|e| format!("Failed to spawn Python backend ({}): {}", python_exe.display(), e))
}

fn find_backend_dir(resource_dir: Option<&Path>) -> Option<PathBuf> {
    if let Ok(env_dir) = std::env::var("FUNDI_BACKEND_DIR") {
        let p = PathBuf::from(env_dir);
        if p.join("main.py").exists() {
            return Some(p);
        }
    }

    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Some(res) = resource_dir {
        candidates.push(res.join("Backend"));
        candidates.push(res.join("src").join("Backend"));
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(exe_dir) = exe.parent() {
            candidates.push(exe_dir.join("Backend"));
            candidates.push(exe_dir.join("resources").join("Backend"));
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd.join("src").join("Backend"));
        candidates.push(cwd.join("..").join("src").join("Backend"));
        candidates.push(cwd.join("Backend"));
    }

    candidates.into_iter().find(|p| p.join("main.py").exists())
}

fn find_python_exe(backend_dir: &Path) -> Option<PathBuf> {
    if let Ok(env_py) = std::env::var("FUNDI_PYTHON_EXE") {
        let p = PathBuf::from(env_py);
        if p.exists() {
            return Some(p);
        }
    }

    let mut candidates: Vec<PathBuf> = Vec::new();
    #[cfg(target_os = "windows")]
    if let Ok(local_app_data) = std::env::var("LOCALAPPDATA") {
        candidates.push(
            PathBuf::from(local_app_data)
                .join("FundiStudio")
                .join("backend-venv")
                .join("Scripts")
                .join("python.exe"),
        );
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(exe_dir) = exe.parent() {
            candidates.push(exe_dir.join("backend-venv").join("Scripts").join("python.exe"));
            candidates.push(exe_dir.join("python").join("python.exe"));
        }
    }
    if let Some(repo_root) = backend_dir.parent().and_then(|p| p.parent()) {
        candidates.push(repo_root.join("backend-venv").join("Scripts").join("python.exe"));
        candidates.push(repo_root.join(".venv-ifc").join("Scripts").join("python.exe"));
    }
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd.join("backend-venv").join("Scripts").join("python.exe"));
        candidates.push(cwd.join(".venv-ifc").join("Scripts").join("python.exe"));
    }

    if let Some(found) = candidates.into_iter().find(|p| p.exists()) {
        return Some(found);
    }

    // Fallback to PATH
    Some(PathBuf::from("python"))
}

fn local_data_dir() -> Option<PathBuf> {
    if let Ok(override_dir) = std::env::var("FUNDI_DATA_DIR") {
        let path = PathBuf::from(override_dir);
        if path.is_absolute() {
            return Some(path);
        }
    }

    #[cfg(target_os = "windows")]
    if let Ok(local_app_data) = std::env::var("LOCALAPPDATA") {
        return Some(PathBuf::from(local_app_data).join("FundiStudio").join("data"));
    }

    #[cfg(not(target_os = "windows"))]
    if let Ok(data_home) = std::env::var("XDG_DATA_HOME") {
        return Some(PathBuf::from(data_home).join("fundi-studio"));
    }

    None
}

pub fn probe_http_health(api_base: &str) -> bool {
    let stripped = api_base
        .trim_start_matches("http://")
        .trim_start_matches("https://");
    let host_port = stripped.split('/').next().unwrap_or("127.0.0.1:8001");
    let addr: SocketAddr = match host_port.parse() {
        Ok(a) => a,
        Err(_) => {
            if let Some((host, port_str)) = host_port.split_once(':') {
                if host == "localhost" {
                    format!("127.0.0.1:{}", port_str)
                        .parse()
                        .unwrap_or_else(|_| "127.0.0.1:8001".parse().unwrap())
                } else {
                    return false;
                }
            } else {
                return false;
            }
        }
    };

    let Ok(mut stream) = TcpStream::connect_timeout(&addr, Duration::from_millis(600)) else {
        return false;
    };
    let _ = stream.set_read_timeout(Some(Duration::from_millis(800)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(800)));

    let req = format!(
        "GET /api/cad-ifc/health HTTP/1.1\r\nHost: {}\r\nConnection: close\r\n\r\n",
        host_port
    );
    if stream.write_all(req.as_bytes()).is_err() {
        return false;
    }

    let mut buf = [0u8; 256];
    match stream.read(&mut buf) {
        Ok(n) if n > 0 => {
            let head = String::from_utf8_lossy(&buf[..n]);
            head.starts_with("HTTP/1.1 200") || head.starts_with("HTTP/1.0 200")
        }
        _ => false,
    }
}

fn kill_process_tree(pid: u32) {
    #[cfg(target_os = "windows")]
    {
        let mut cmd = Command::new("taskkill");
        cmd.args(["/F", "/T", "/PID", &pid.to_string()]);
        cmd.creation_flags(CREATE_NO_WINDOW);
        let _ = cmd.status();
    }
}
