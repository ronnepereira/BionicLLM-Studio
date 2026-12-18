//! Show a file or folder from a chat answer in the system file manager.
//!
//! The model writes paths like `C:\projetos\app` or `C:\projetos\app\saida.png`
//! in its answers and the person clicks them. This only REVEALS: the folder is
//! opened, a file is selected inside its folder. Nothing is ever executed, so a
//! path to an `.exe` shows the file and does not start it.

/// Absolute, single-line, not shaped like an option for the file manager.
pub(super) fn reveal_path_ok(path: &str) -> bool {
    let bytes = path.as_bytes();
    let drive = bytes.len() >= 3 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' && (bytes[2] == b'\\' || bytes[2] == b'/');
    let unc = path.starts_with("\\\\") && path.len() > 3;
    let unix = path.starts_with('/');
    !path.is_empty()
        && path.len() <= 1000
        && !path.chars().any(|c| c.is_control())
        && (drive || unc || unix)
}

/// Program and arguments for revealing `path`; `os` is `std::env::consts::OS`.
pub(super) fn reveal_plan(path: &str, is_file: bool, os: &str) -> (&'static str, Vec<String>) {
    match (os, is_file) {
        ("windows", true) => ("explorer", vec![format!("/select,{}", path.replace('/', "\\"))]),
        ("windows", false) => ("explorer", vec![path.replace('/', "\\")]),
        ("macos", true) => ("open", vec!["-R".into(), path.into()]),
        ("macos", false) => ("open", vec![path.into()]),
        _ => {
            let folder = if is_file {
                std::path::Path::new(path).parent().map_or_else(|| path.to_string(), |p| p.to_string_lossy().into_owned())
            } else {
                path.to_string()
            };
            ("xdg-open", vec![folder])
        }
    }
}

#[tauri::command]
pub fn studio_reveal_path(path: String) -> Result<(), String> {
    if !reveal_path_ok(&path) {
        return Err("Caminho inválido.".into());
    }
    let target = std::path::Path::new(&path);
    if !target.exists() {
        return Err("Esse caminho não existe neste computador.".into());
    }
    let (program, args) = reveal_plan(&path, target.is_file(), std::env::consts::OS);
    let mut cmd = std::process::Command::new(program);
    cmd.args(&args);
    crate::process_util::suppress_window(&mut cmd);
    // explorer.exe reports exit code 1 even when it worked, so only a failure
    // to start the program is an error, and the file manager is not waited for.
    cmd.spawn().map(|_| ()).map_err(|e| format!("Não foi possível abrir o gerenciador de arquivos: {}", crate::os_error::english(&e)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_absolute_single_line_paths_pass() {
        assert!(reveal_path_ok("C:\\projetos\\app"));
        assert!(reveal_path_ok("c:/projetos/app"));
        assert!(reveal_path_ok("\\\\servidor\\pasta"));
        assert!(reveal_path_ok("/home/ana"));
        assert!(!reveal_path_ok(""));
        assert!(!reveal_path_ok("relativo\\arquivo"));
        assert!(!reveal_path_ok("-R"));
        assert!(!reveal_path_ok("C:\\a\nb"));
        assert!(!reveal_path_ok(&format!("C:\\{}", "a".repeat(1000))));
    }

    #[test]
    fn windows_selects_a_file_and_opens_a_folder() {
        assert_eq!(reveal_plan("C:/p/a.png", true, "windows"), ("explorer", vec!["/select,C:\\p\\a.png".to_string()]));
        assert_eq!(reveal_plan("C:\\p", false, "windows"), ("explorer", vec!["C:\\p".to_string()]));
    }

    #[test]
    fn other_systems_reveal_without_running_anything() {
        assert_eq!(reveal_plan("/p/a.png", true, "macos"), ("open", vec!["-R".to_string(), "/p/a.png".to_string()]));
        assert_eq!(reveal_plan("/p/a.png", true, "linux"), ("xdg-open", vec!["/p".to_string()]));
        assert_eq!(reveal_plan("/p", false, "linux"), ("xdg-open", vec!["/p".to_string()]));
    }
}
