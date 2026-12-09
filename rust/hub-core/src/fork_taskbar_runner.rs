//! fork: starts taskbar-battery.exe, sends it the line, restarts it when it ends (fork Issue #34,
//! ported from the Electron fork's src/main/taskbar.js). The app calls `step` once a second; the
//! process itself sits behind `Host` / `Exe` so all of this is tested without one. Every failure
//! is logged and swallowed: nothing here may stop the readings, the tray or the notifications.

use std::path::{Path, PathBuf};

use crate::card::Card;
use crate::fork_taskbar::{items_for, line_for};
use crate::store::Store;

/// How often the app reads the store and looks at the exe.
pub const TICK_MS: u64 = 1000;
/// Ends in a row before giving up (until the setting is turned off and on).
pub const GIVE_UP_AFTER: u32 = 5;
/// A run this long resets the count.
pub const STEADY_RUN_MS: u64 = 60_000;

/// A running taskbar-battery.exe.
pub trait Exe {
    /// Writes `line` and a newline to its stdin.
    fn write_line(&mut self, line: &str) -> Result<(), String>;
    /// Why it ended, once it has.
    fn exited(&mut self) -> Option<String>;
    fn kill(&mut self);
}

/// Starts the exe and writes the app log.
pub trait Host {
    type Exe: Exe;
    fn spawn(&mut self) -> Result<Self::Exe, String>;
    /// `msg` starts with "taskbar: ".
    fn log(&mut self, level: &'static str, msg: &str);
}

/// What the store gives the taskbar; `Store` is one.
pub trait StoreView {
    fn setting_bool(&self, key: &str) -> bool;
    fn setting_str(&self, key: &str) -> String;
    fn devices(&self) -> Vec<Card>;
}

impl StoreView for Store {
    fn setting_bool(&self, key: &str) -> bool {
        Store::setting_bool(self, key)
    }
    fn setting_str(&self, key: &str) -> String {
        Store::setting_str(self, key)
    }
    fn devices(&self) -> Vec<Card> {
        Store::devices(self)
    }
}

/// The line the exe should show, or `None` while the setting is off (the devices aren't read then).
pub fn store_line<S: StoreView + ?Sized>(store: &S, since_ms: f64) -> Option<String> {
    if !store.setting_bool("taskbarBattery") {
        return None;
    }
    Some(line_for(&items_for(&store.devices(), &store.setting_str("sortMode"), since_ms)))
}

/// Keeps one exe running while the setting is on (taskbar.js update/launch/crashed/send).
pub struct Runner<H: Host> {
    host: H,
    exe: Option<H::Exe>,
    started_at: u64,
    crashes: u32,
    gave_up: bool,
    restart_at: Option<u64>,
    line: Option<String>,
    sent_line: Option<String>,
}

impl<H: Host> Runner<H> {
    pub fn new(host: H) -> Self {
        Runner { host, exe: None, started_at: 0, crashes: 0, gave_up: false, restart_at: None, line: None, sent_line: None }
    }

    pub fn host(&self) -> &H {
        &self.host
    }

    pub fn host_mut(&mut self) -> &mut H {
        &mut self.host
    }

    /// One look, once a second: `line` is what to show, `None` while the setting is off.
    /// An exe that ended is noticed here, so waits count from this tick.
    pub fn tick(&mut self, now_ms: u64, line: Option<String>) {
        let Some(line) = line else {
            self.turn_off();
            return;
        };
        self.line = Some(line);
        if let Some(why) = self.exe.as_mut().and_then(|e| e.exited()) {
            self.exe = None;
            self.crashed(now_ms, &why);
        }
        if self.exe.is_some() {
            self.send(now_ms);
        } else if self.gave_up {
        } else if let Some(at) = self.restart_at {
            if now_ms >= at {
                self.launch(now_ms);
            }
        } else {
            self.launch(now_ms);
        }
    }

    fn turn_off(&mut self) {
        if let Some(mut exe) = self.exe.take() {
            exe.kill(); // its end is no longer a crash
        }
        self.restart_at = None;
        self.crashes = 0;
        self.gave_up = false;
    }

    fn launch(&mut self, now_ms: u64) {
        self.restart_at = None;
        self.started_at = now_ms;
        match self.host.spawn() {
            Ok(exe) => {
                self.exe = Some(exe);
                self.sent_line = None;
                self.send(now_ms);
            }
            Err(e) => self.crashed(now_ms, &format!("could not start: {e}")),
        }
    }

    fn send(&mut self, now_ms: u64) {
        let Some(exe) = self.exe.as_mut() else { return };
        let Some(line) = self.line.clone() else { return };
        if self.sent_line.as_deref() == Some(line.as_str()) {
            return;
        }
        match exe.write_line(&line) {
            Ok(()) => self.sent_line = Some(line),
            Err(e) => {
                // same as the exe having ended: drop it and let the restart resend the line
                if let Some(mut exe) = self.exe.take() {
                    exe.kill();
                }
                self.crashed(now_ms, &format!("stdin: {e}"));
            }
        }
    }

    fn crashed(&mut self, now_ms: u64, why: &str) {
        if now_ms.saturating_sub(self.started_at) >= STEADY_RUN_MS {
            self.crashes = 0;
        }
        self.crashes += 1;
        if self.crashes >= GIVE_UP_AFTER {
            self.gave_up = true;
            self.host.log(
                "ERROR",
                &format!("taskbar: {why}; gave up after {} tries in a row (turn the setting off and on to try again)", self.crashes),
            );
            return;
        }
        let wait = 1000u64 << (self.crashes - 1);
        self.restart_at = Some(now_ms + wait);
        self.host.log("INFO", &format!("taskbar: {why}; starting again in {}s", wait / 1000));
    }
}

/// One second's work: read the store once (`None` when it can't be read: skip this tick), then look
/// at the exe. The app calls this and sleeps `TICK_MS`.
pub fn step<H: Host>(runner: &mut Runner<H>, now_ms: u64, read: impl FnOnce() -> Option<Option<String>>) {
    if let Some(line) = read() {
        runner.tick(now_ms, line);
    }
}

/// One line the exe printed (without its "\n") as a log level and message. What the exe prints is
/// not trusted: anything a log viewer could take as a line break or a control becomes a space, so
/// one exe line is one log line. Blank lines give `None`.
pub fn exe_log_line(raw: &str) -> Option<(&'static str, String)> {
    let raw = raw.strip_suffix('\r').unwrap_or(raw);
    let line: String = raw
        .chars()
        .map(|c| if (c as u32) < 0x20 || ('\u{7f}'..='\u{9f}').contains(&c) || c == '\u{2028}' || c == '\u{2029}' { ' ' } else { c })
        .collect();
    if line.trim().is_empty() {
        return None;
    }
    for level in ["WARN", "INFO", "ERROR"] {
        if let Some(rest) = line.strip_prefix(level).and_then(|r| r.strip_prefix(' ')) {
            return Some((level, format!("taskbar: {rest}")));
        }
    }
    Some(("INFO", format!("taskbar: {line}")))
}

/// Where the exe and its icons sit in the app's resource folder: the repository's layout, because
/// the exe only takes icons from `<its folder>/../../assets/taskbar`.
pub fn exe_paths(resource_dir: &Path) -> (PathBuf, PathBuf) {
    // Tauri gives `\\?\C:\...` on Windows; the exe refuses that as a device path, so pass `C:\...`.
    let plain = resource_dir.to_string_lossy();
    let resource_dir = match plain.strip_prefix(r"\\?\") {
        Some(rest) if rest.as_bytes().get(1) == Some(&b':') => PathBuf::from(rest),
        _ => resource_dir.to_path_buf(),
    };
    (
        resource_dir.join("src").join("main").join("taskbar-battery.exe"),
        resource_dir.join("assets").join("taskbar"),
    )
}

pub fn exe_args(pid: u32, assets: &str) -> Vec<String> {
    vec!["--parent".into(), pid.to_string(), "--assets".into(), assets.into()]
}

/// The INFO line to log when the exe can't run here (not Windows, or not in the build).
pub fn unavailable(exe: &Path, windows: bool) -> Option<String> {
    let why = if !windows {
        "not Windows"
    } else if !exe.is_file() {
        "missing"
    } else {
        return None;
    };
    Some(format!("taskbar: {} is not there ({why}); taskbar battery levels are off", exe.display()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::cell::{Cell, RefCell};
    use std::rc::Rc;

    #[derive(Default)]
    struct ExeState {
        writes: Vec<String>,
        exit: Option<String>,
        killed: bool,
        fail_write: bool,
    }
    struct FakeExe(Rc<RefCell<ExeState>>);
    impl Exe for FakeExe {
        fn write_line(&mut self, line: &str) -> Result<(), String> {
            let mut s = self.0.borrow_mut();
            if s.fail_write {
                return Err("broken pipe".into());
            }
            s.writes.push(format!("{line}\n"));
            Ok(())
        }
        fn exited(&mut self) -> Option<String> {
            self.0.borrow_mut().exit.take()
        }
        fn kill(&mut self) {
            self.0.borrow_mut().killed = true;
        }
    }
    #[derive(Default)]
    struct FakeHost {
        spawned: Vec<Rc<RefCell<ExeState>>>,
        logs: Vec<(String, String)>,
        spawn_fails: bool,
        fail_next_write: bool,
    }
    impl Host for FakeHost {
        type Exe = FakeExe;
        fn spawn(&mut self) -> Result<FakeExe, String> {
            if self.spawn_fails {
                return Err("no such file".into());
            }
            let state = Rc::new(RefCell::new(ExeState { fail_write: self.fail_next_write, ..ExeState::default() }));
            self.fail_next_write = false;
            self.spawned.push(state.clone());
            Ok(FakeExe(state))
        }
        fn log(&mut self, level: &'static str, msg: &str) {
            self.logs.push((level.to_string(), msg.to_string()));
        }
    }

    const L1: &str = r#"{"devices":[{"icon":"mouse","level":82,"charging":false,"low":false}]}"#;
    const L2: &str = r#"{"devices":[{"icon":"mouse","level":60,"charging":false,"low":false}]}"#;
    const E: &str = r#"{"devices":[]}"#;
    fn w(l: &str) -> String {
        format!("{l}\n")
    }
    fn on(l: &str) -> Option<String> {
        Some(l.to_string())
    }
    fn runner() -> Runner<FakeHost> {
        Runner::new(FakeHost::default())
    }
    fn spawned(r: &Runner<FakeHost>) -> usize {
        r.host().spawned.len()
    }
    fn last(r: &Runner<FakeHost>) -> Rc<RefCell<ExeState>> {
        r.host().spawned.last().unwrap().clone()
    }
    fn end(r: &Runner<FakeHost>, why: &str) {
        last(r).borrow_mut().exit = Some(why.to_string());
    }
    fn count(r: &Runner<FakeHost>, level: &str) -> usize {
        r.host().logs.iter().filter(|(l, _)| l == level).count()
    }

    #[test]
    fn off_by_default_no_exe_is_started() {
        let mut r = runner();
        r.tick(0, None);
        r.tick(1000, None);
        assert_eq!(spawned(&r), 0);
    }

    #[test]
    fn on_starts_the_exe_and_sends_the_line() {
        let mut r = runner();
        r.tick(0, on(L1));
        assert_eq!(spawned(&r), 1);
        assert_eq!(last(&r).borrow().writes, vec![w(L1)]);
    }

    #[test]
    fn the_same_line_is_not_sent_twice() {
        let mut r = runner();
        r.tick(0, on(L1));
        r.tick(1000, on(L1));
        assert_eq!(last(&r).borrow().writes, vec![w(L1)]);
        r.tick(2000, on(L2));
        assert_eq!(last(&r).borrow().writes, vec![w(L1), w(L2)]);
        r.tick(3000, on(E));
        r.tick(4000, on(E));
        assert_eq!(last(&r).borrow().writes, vec![w(L1), w(L2), w(E)]);
        assert_eq!(spawned(&r), 1);
    }

    #[test]
    fn turning_it_off_stops_the_exe() {
        let mut r = runner();
        r.tick(0, on(L1));
        r.tick(1000, None);
        assert!(last(&r).borrow().killed);
        r.tick(2000, on(L1));
        assert_eq!(spawned(&r), 2);
        assert_eq!(last(&r).borrow().writes, vec![w(L1)]);
    }

    #[test]
    fn off_then_exit_is_not_a_crash() {
        let mut r = runner();
        r.tick(0, on(L1));
        r.tick(1000, None);
        end(&r, "exited (exit code: 1)");
        let logs = r.host().logs.len();
        r.tick(2000, None);
        r.tick(3000, None);
        assert_eq!(spawned(&r), 1);
        assert_eq!(r.host().logs.len(), logs);
    }

    #[test]
    fn exe_exits_restarts_1s_after_it_is_noticed_and_resends_the_last_line() {
        let mut r = runner();
        r.tick(0, on(L1));
        end(&r, "exited (exit code: 3)");
        r.tick(1000, on(L1));
        assert_eq!(spawned(&r), 1);
        let infos: Vec<&String> = r.host().logs.iter().filter(|(l, _)| l == "INFO").map(|(_, m)| m).collect();
        assert_eq!(infos.len(), 1);
        assert!(infos[0].starts_with("taskbar: ") && infos[0].contains('3') && infos[0].contains("starting again in 1s"), "{}", infos[0]);
        r.tick(2000, on(L1));
        assert_eq!(spawned(&r), 2);
        assert_eq!(last(&r).borrow().writes, vec![w(L1)]);
    }

    #[test]
    fn a_change_while_the_exe_is_down_is_sent_on_restart() {
        let mut r = runner();
        r.tick(0, on(L1));
        end(&r, "exited (exit code: 1)");
        r.tick(1000, on(L1));
        r.tick(2000, on(L2));
        assert_eq!(spawned(&r), 2);
        assert_eq!(last(&r).borrow().writes, vec![w(L2)]);
    }

    #[test]
    fn quick_exits_back_off_1_2_4_8_then_give_up_once_off_on_tries_again() {
        let mut r = runner();
        r.tick(0, on(L1));
        let mut t = 0;
        for wait in [1000u64, 2000, 4000, 8000] {
            let before = spawned(&r);
            end(&r, "exited (exit code: 1)");
            t += 1000;
            r.tick(t, on(L1)); // noticed
            let noticed = t;
            while t + 1000 < noticed + wait {
                t += 1000;
                r.tick(t, on(L1));
            }
            assert_eq!(spawned(&r), before, "not before {wait}ms");
            t = noticed + wait;
            r.tick(t, on(L1));
            assert_eq!(spawned(&r), before + 1, "restarted after {wait}ms");
        }
        assert_eq!(spawned(&r), 5);
        end(&r, "exited (exit code: 1)");
        t += 1000;
        r.tick(t, on(L1));
        assert_eq!(count(&r, "ERROR"), 1);
        assert!(r.host().logs.iter().any(|(l, m)| l == "ERROR" && m.contains("gave up after 5 tries in a row")));
        for _ in 0..600 {
            t += 1000;
            r.tick(t, on(L1));
        }
        assert_eq!(spawned(&r), 5);
        assert_eq!(count(&r, "ERROR"), 1);
        t += 1000;
        r.tick(t, None);
        t += 1000;
        r.tick(t, on(L2));
        assert_eq!(spawned(&r), 6);
        assert_eq!(last(&r).borrow().writes, vec![w(L2)]);
        end(&r, "exited (exit code: 1)");
        t += 1000;
        r.tick(t, on(L2));
        assert_eq!(spawned(&r), 6);
        t += 1000;
        r.tick(t, on(L2));
        assert_eq!(spawned(&r), 7);
    }

    #[test]
    fn turning_it_off_during_the_back_off_cancels_the_restart() {
        let mut r = runner();
        r.tick(0, on(L1));
        end(&r, "exited (exit code: 1)");
        r.tick(1000, on(L1));
        for t in 2..62 {
            r.tick(t * 1000, None);
        }
        assert_eq!(spawned(&r), 1);
    }

    #[test]
    fn a_run_of_60s_or_more_resets_the_crash_count() {
        let mut r = runner();
        r.tick(0, on(L1));
        end(&r, "exited (exit code: 1)");
        r.tick(1000, on(L1)); // 1st, wait 1s
        r.tick(2000, on(L1));
        assert_eq!(spawned(&r), 2);
        end(&r, "exited (exit code: 1)");
        r.tick(3000, on(L1)); // 2nd, wait 2s
        r.tick(4000, on(L1));
        assert_eq!(spawned(&r), 2);
        r.tick(5000, on(L1));
        assert_eq!(spawned(&r), 3);
        end(&r, "exited (exit code: 1)");
        r.tick(65000, on(L1)); // ran 60s: back to the 1st
        r.tick(66000, on(L1));
        assert_eq!(spawned(&r), 4);
        end(&r, "exited (exit code: 1)");
        r.tick(125000, on(L1)); // ran 59s: the 2nd, wait 2s
        r.tick(126000, on(L1));
        assert_eq!(spawned(&r), 4);
        r.tick(127000, on(L1));
        assert_eq!(spawned(&r), 5);
    }

    #[test]
    fn a_write_that_fails_is_treated_like_an_exit() {
        let mut r = runner();
        r.host_mut().fail_next_write = true;
        r.tick(0, on(L1));
        assert!(r.host().spawned[0].borrow().killed);
        assert!(r.host().logs.iter().any(|(l, m)| l == "INFO" && m.contains("starting again in 1s")));
        r.tick(1000, on(L1));
        assert_eq!(spawned(&r), 2);
        assert_eq!(last(&r).borrow().writes, vec![w(L1)]);
    }

    #[test]
    fn a_spawn_that_fails_is_treated_like_an_exit() {
        let mut r = runner();
        r.host_mut().spawn_fails = true;
        r.tick(0, on(L1));
        assert_eq!(spawned(&r), 0);
        assert!(r.host().logs.iter().any(|(l, m)| l == "INFO" && m.contains("could not start") && m.contains("starting again in 1s")));
        r.host_mut().spawn_fails = false;
        r.tick(1000, on(L1));
        assert_eq!(spawned(&r), 1);
    }

    #[test]
    fn every_log_line_starts_with_taskbar() {
        let mut r = runner();
        r.host_mut().spawn_fails = true;
        r.tick(0, on(L1));
        r.host_mut().spawn_fails = false;
        r.host_mut().fail_next_write = true;
        r.tick(1000, on(L1));
        r.tick(3000, on(L1));
        end(&r, "exited (exit code: 1)");
        r.tick(4000, on(L1));
        assert!(r.host().logs.len() >= 3);
        assert!(r.host().logs.iter().all(|(_, m)| m.starts_with("taskbar: ")), "{:?}", r.host().logs);
    }

    #[test]
    fn step_reads_the_store_once_per_second() {
        let mut r = runner();
        let mut reads = 0;
        for i in 0..10u64 {
            step(&mut r, i * 1000, || {
                reads += 1;
                Some(on(L1))
            });
            if i == 3 {
                end(&r, "exited (exit code: 1)");
            }
        }
        assert_eq!(reads, 10);
        assert_eq!(spawned(&r), 2);
    }

    #[test]
    fn step_skips_the_tick_when_the_store_cannot_be_read() {
        let mut r = runner();
        step(&mut r, 0, || None);
        assert_eq!(spawned(&r), 0);
    }

    #[test]
    fn exe_output_levels_and_prefix() {
        let got = |raw: &str| exe_log_line(raw).map(|(l, m)| (l.to_string(), m));
        let pair = |l: &str, m: &str| Some((l.to_string(), m.to_string()));
        assert_eq!(got("WARN no room left of the tray\r"), pair("WARN", "taskbar: no room left of the tray"));
        assert_eq!(got("INFO showing again"), pair("INFO", "taskbar: showing again"));
        assert_eq!(got("ERROR boom"), pair("ERROR", "taskbar: boom"));
        assert_eq!(got("something else"), pair("INFO", "taskbar: something else"));
    }

    #[test]
    fn exe_output_cannot_forge_log_lines() {
        let got = |raw: &str| exe_log_line(raw).map(|(l, m)| (l.to_string(), m));
        let pair = |l: &str, m: &str| Some((l.to_string(), m.to_string()));
        let cases = [
            ("INFO harmless\r[2000-01-01T00:00:00.000Z] ERROR forged", pair("INFO", "taskbar: harmless [2000-01-01T00:00:00.000Z] ERROR forged")),
            (
                "WARN a\u{2028}[2000-01-01T00:00:00.000Z] ERROR b\u{2029}[2000-01-01T00:00:00.000Z] ERROR c\r",
                pair("WARN", "taskbar: a [2000-01-01T00:00:00.000Z] ERROR b [2000-01-01T00:00:00.000Z] ERROR c"),
            ),
            ("x\u{85}y\u{1b}[2Jz\u{0}", pair("INFO", "taskbar: x y [2Jz ")),
        ];
        for (raw, want) in cases {
            let line = got(raw);
            assert_eq!(line, want);
            let msg = line.unwrap().1;
            assert!(!msg.chars().any(|c| (c as u32) < 0x20 || ('\u{7f}'..='\u{9f}').contains(&c) || c == '\u{2028}' || c == '\u{2029}'), "{msg:?}");
        }
        assert_eq!(got(""), None);
        assert_eq!(got("\r"), None);
        assert_eq!(got(" \r "), None);
    }

    #[test]
    fn exe_args_has_parent_and_assets() {
        assert_eq!(exe_args(1234, "C:\\x\\assets\\taskbar"), vec!["--parent", "1234", "--assets", "C:\\x\\assets\\taskbar"]);
    }

    #[test]
    fn exe_paths_keep_the_repository_layout() {
        let (exe, assets) = exe_paths(Path::new("/r"));
        assert_eq!(exe, Path::new("/r/src/main/taskbar-battery.exe"));
        assert_eq!(assets, Path::new("/r/assets/taskbar"));
        let exe_dir = exe.parent().unwrap();
        assert_eq!(exe_dir.parent().unwrap().parent().unwrap().join("assets").join("taskbar"), assets);
    }

    #[test]
    fn exe_paths_drop_the_extended_length_prefix() {
        // Tauri's resource_dir() on Windows is `\\?\C:\...`; the exe refuses that as a device path.
        let (exe, assets) = exe_paths(Path::new(r"\\?\C:\Users\x\Battery Hub"));
        for p in [&exe, &assets] {
            let s = p.to_string_lossy();
            assert!(s.starts_with(r"C:\Users\x\Battery Hub"), "{s}");
        }
        // a network share keeps its prefix (the exe refuses those anyway)
        let (_, share) = exe_paths(Path::new(r"\\?\UNC\server\app"));
        assert!(share.to_string_lossy().starts_with(r"\\?\UNC\"));
    }

    #[test]
    fn unavailable_when_not_windows_or_missing() {
        let file = std::env::temp_dir().join(format!("fork-taskbar-{}.exe", std::process::id()));
        std::fs::write(&file, b"x").unwrap();
        assert_eq!(unavailable(&file, true), None);
        let other = unavailable(&file, false);
        let _ = std::fs::remove_file(&file);
        assert!(other.is_some_and(|m| m.starts_with("taskbar: ") && m.contains("taskbar battery levels are off")));
        assert!(unavailable(Path::new("/no/such/taskbar-battery.exe"), true).is_some());
    }

    struct CountingStore {
        on: bool,
        devices_calls: Cell<u32>,
    }
    impl StoreView for CountingStore {
        fn setting_bool(&self, key: &str) -> bool {
            key == "taskbarBattery" && self.on
        }
        fn setting_str(&self, _key: &str) -> String {
            "urgent".into()
        }
        fn devices(&self) -> Vec<Card> {
            self.devices_calls.set(self.devices_calls.get() + 1);
            Vec::new()
        }
    }

    #[test]
    fn store_line_reads_no_devices_while_off() {
        let off = CountingStore { on: false, devices_calls: Cell::new(0) };
        assert_eq!(store_line(&off, 0.0), None);
        assert_eq!(off.devices_calls.get(), 0);
        let on = CountingStore { on: true, devices_calls: Cell::new(0) };
        assert!(store_line(&on, 0.0).is_some());
        assert_eq!(on.devices_calls.get(), 1);
    }

    fn reading(product: &str, capacity: u8, order: Option<u8>, at: f64) -> serde_json::Value {
        let mut v = json!({ "product": product, "online": true,
            "lastReading": { "capacity": capacity, "charging": false }, "lastReadingAt": at });
        if let Some(o) = order {
            v["order"] = json!(o);
        }
        v
    }

    #[test]
    fn store_line_is_none_by_default() {
        let store = Store::in_memory(json!({ "uiV2": true, "devices": { "m": reading("G502 Mouse", 82, None, 2000.0) } }));
        assert_eq!(store_line(&store, 1000.0), None);
    }

    #[test]
    fn sort_mode_change_resorts_and_resends() {
        let since = 1000.0;
        let mut store = Store::in_memory(json!({ "uiV2": true, "settings": { "taskbarBattery": true }, "devices": {
            "a": reading("K2 Keyboard", 10, Some(2), since + 1.0),
            "b": reading("G502 Mouse", 90, Some(1), since + 1.0),
        } }));
        let mut r = runner();
        step(&mut r, 0, || Some(store_line(&store, since)));
        let mut patch = serde_json::Map::new();
        patch.insert("sortMode".into(), json!("manual"));
        store.set_settings(&patch);
        step(&mut r, 1000, || Some(store_line(&store, since)));
        assert_eq!(
            last(&r).borrow().writes,
            vec![
                "{\"devices\":[{\"icon\":\"keyboard\",\"level\":10,\"charging\":false,\"low\":true},{\"icon\":\"mouse\",\"level\":90,\"charging\":false,\"low\":false}]}\n".to_string(),
                "{\"devices\":[{\"icon\":\"mouse\",\"level\":90,\"charging\":false,\"low\":false},{\"icon\":\"keyboard\",\"level\":10,\"charging\":false,\"low\":true}]}\n".to_string(),
            ]
        );
    }
}
