//! Is Windows ending the user's session (shutdown, restart, sign-out)?
//!
//! Two things go wrong when the app does its usual work at that moment:
//! * the "close hides to the tray" handler refuses the close, so Windows
//!   waits for an app that will not leave and shows "this app is preventing
//!   shutdown";
//! * the quit path starts `taskkill` for the helper programs, and a program
//!   started while the system is going down fails to launch (error dialog
//!   from taskkill.exe). Windows closes every process of the session itself,
//!   so there is nothing left for those calls to do.

/// `true` while the current session is shutting down.
#[cfg(windows)]
pub fn session_is_ending() -> bool {
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetSystemMetrics, SM_SHUTTINGDOWN};
    // SAFETY: GetSystemMetrics takes a plain index and has no preconditions.
    unsafe { GetSystemMetrics(SM_SHUTTINGDOWN) != 0 }
}

#[cfg(not(windows))]
pub fn session_is_ending() -> bool {
    false
}

/// What a close request of the main window does: hide to the tray, except
/// when the session is ending, where the window has to close for real.
pub fn close_hides_to_tray(session_ending: bool) -> bool {
    !session_ending
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_normal_close_goes_to_the_tray_but_a_shutdown_close_does_not() {
        assert!(close_hides_to_tray(false));
        assert!(!close_hides_to_tray(true));
    }

    #[test]
    fn outside_a_shutdown_the_session_is_not_ending() {
        assert!(!session_is_ending());
    }
}
