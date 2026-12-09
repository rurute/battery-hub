// fork: taskbar battery levels (fork Issue #34). Runs taskbar-battery.exe from the resource folder:
// once a second it reads the store and lets hub_core::fork_taskbar_runner start, feed or restart
// the exe. Only the real process lives here; the logic and its tests are in hub-core.
// Nothing here may stop the readings, the tray or the notifications: failures are logged.

use std::io::{BufRead, BufReader, Read, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::time::{Duration, Instant};

use hub_core::fork_taskbar_runner::{exe_args, exe_log_line, exe_paths, step, store_line, unavailable, Exe, Host, Runner, TICK_MS};
use hub_core::notifier::now_ms;
use tauri::{AppHandle, Manager};

use crate::applog;
use crate::Shared;

/// Starts the once-a-second thread, unless the exe isn't there (not Windows, a dev build).
pub fn start(app: &AppHandle) {
    let dir = match app.path().resource_dir() {
        Ok(dir) => dir,
        Err(e) => {
            applog::line("INFO", &format!("taskbar: no resource folder ({e}); taskbar battery levels are off"));
            return;
        }
    };
    let (exe, assets) = exe_paths(&dir);
    if let Some(msg) = unavailable(&exe, cfg!(windows)) {
        applog::line("INFO", &msg);
        return;
    }
    let store = app.state::<Shared>().store.clone();
    // Only devices read since this launch are shown (same clock as lastReadingAt).
    let since_ms = now_ms() as f64;
    let spawned = std::thread::Builder::new().name("fork-taskbar".into()).spawn(move || {
        let clock = Instant::now();
        let mut runner = Runner::new(RealHost { exe, assets });
        loop {
            let now = clock.elapsed().as_millis() as u64;
            // A poisoned lock skips this tick; the lock is held only while the line is built.
            step(&mut runner, now, || store.lock().ok().map(|s| store_line(&*s, since_ms)));
            std::thread::sleep(Duration::from_millis(TICK_MS));
        }
    });
    if let Err(e) = spawned {
        applog::line("ERROR", &format!("taskbar: could not start its thread ({e})"));
    }
}

struct RealHost {
    exe: PathBuf,
    assets: PathBuf,
}

impl Host for RealHost {
    type Exe = RealExe;

    fn spawn(&mut self) -> Result<RealExe, String> {
        let mut cmd = Command::new(&self.exe);
        cmd.args(exe_args(std::process::id(), &self.assets.to_string_lossy()))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }
        let mut child = cmd.spawn().map_err(|e| e.to_string())?;
        if let Some(out) = child.stdout.take() {
            read_lines(out);
        }
        if let Some(err) = child.stderr.take() {
            read_lines(err);
        }
        let stdin = child.stdin.take();
        Ok(RealExe { child, stdin })
    }

    fn log(&mut self, level: &'static str, msg: &str) {
        applog::line(level, msg);
    }
}

/// Copies what the exe prints into the app log, one exe line per log line, until it closes.
fn read_lines(stream: impl Read + Send + 'static) {
    let _ = std::thread::Builder::new().name("fork-taskbar-out".into()).spawn(move || {
        let mut reader = BufReader::new(stream);
        let mut buf = Vec::new();
        loop {
            buf.clear();
            match reader.read_until(b'\n', &mut buf) {
                Ok(0) | Err(_) => return,
                Ok(_) => {
                    let text = String::from_utf8_lossy(&buf);
                    if let Some((level, msg)) = exe_log_line(text.strip_suffix('\n').unwrap_or(&text)) {
                        applog::line(level, &msg);
                    }
                }
            }
        }
    });
}

struct RealExe {
    child: Child,
    stdin: Option<ChildStdin>,
}

impl Exe for RealExe {
    fn write_line(&mut self, line: &str) -> Result<(), String> {
        let stdin = self.stdin.as_mut().ok_or_else(|| "closed".to_string())?;
        stdin.write_all(format!("{line}\n").as_bytes()).map_err(|e| e.to_string())?;
        stdin.flush().map_err(|e| e.to_string())
    }

    fn exited(&mut self) -> Option<String> {
        match self.child.try_wait() {
            Ok(Some(status)) => Some(format!("exited ({status})")),
            Ok(None) => None,
            Err(e) => Some(format!("error: {e}")),
        }
    }

    fn kill(&mut self) {
        self.stdin = None; // closing stdin ends it too
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}
