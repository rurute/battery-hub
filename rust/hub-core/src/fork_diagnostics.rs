//! fork: the diagnostics version check compares a fork version by its base version (fork Issue #34).

use crate::support::diagnostics::is_newer;

#[test]
fn fork_version_compares_by_its_base_version() {
    assert!(!is_newer("2.0.7", "2.0.7-fork.1"));
    assert!(!is_newer("v2.0.7", "2.0.7-fork.3"));
    assert!(is_newer("2.0.8", "2.0.7-fork.1"));
    assert!(!is_newer("2.0.6", "2.0.7-fork.1"));
    assert!(!is_newer("2.0.7-fork.2", "2.0.7-fork.1"));
    assert!(!is_newer("3.0.1", "3.0.1-fork.1"));
}
