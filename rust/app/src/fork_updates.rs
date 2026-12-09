//! fork: tests for the fork test build's "never look for updates" flag (fork Issue #34, task 0).
//! BATTERY_HUB_FORK_NO_UPDATES is read at build time (option_env!), so CI runs this test twice:
//! built without the flag (an installed copy is seen as installed) and with it (never).

#[cfg(test)]
mod tests {
    use hub_core::support::package::MANIFEST;

    /// Removes the manifest even when an assertion fails.
    struct Manifest(std::path::PathBuf);
    impl Drop for Manifest {
        fn drop(&mut self) {
            let _ = std::fs::remove_file(&self.0);
        }
    }

    #[test]
    fn installed_follows_fork_flag() {
        let dir = std::env::current_exe().unwrap().parent().unwrap().to_path_buf();
        let manifest = Manifest(dir.join(MANIFEST));
        std::fs::write(&manifest.0, "{}").unwrap();
        let flagged = option_env!("BATTERY_HUB_FORK_NO_UPDATES").is_some();
        assert_eq!(crate::updater::installed(), !flagged, "flag set: {flagged}");
    }
}
