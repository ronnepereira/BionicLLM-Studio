//! Keeps `engine-versions` down to the engine that is actually in use.
//!
//! Every update used to leave its own `bNNNN-backend-<id>` folder behind (and
//! source builds also left the cloned llama.cpp and the build tree), so the
//! data folder grew with each update. Only the active version stays; the
//! original engine ships inside the app, and any other version is downloaded
//! again when it is needed.
use std::path::{Path, PathBuf};

/// A version folder as the updater creates it: `b9949-vulkan-<32 hex>`, or
/// `b9949-cuda-12.4-<32 hex>` for the CUDA packages, whose backend name carries
/// the CUDA version. Anything that does not match is somebody else's file and
/// is never touched.
///
/// (4.0.30: the first version of this check only knew `cpu|vulkan|cuda`, so the
/// CUDA folders, the biggest ones, were never recognised and piled up.)
pub(super) fn is_version_dir_name(name: &str) -> bool {
    let Some((head, id)) = name.rsplit_once('-') else {
        return false;
    };
    let Some((tag, backend)) = head.split_once('-') else {
        return false;
    };
    let cuda_version = backend
        .strip_prefix("cuda-")
        .is_some_and(|v| !v.is_empty() && v.bytes().all(|c| c.is_ascii_digit() || c == b'.'));
    tag.len() >= 2
        && tag.starts_with('b')
        && tag[1..].chars().all(|c| c.is_ascii_digit())
        && (["cpu", "vulkan", "cuda"].contains(&backend) || cuda_version)
        && id.len() == 32
        && id.chars().all(|c| matches!(c, '0'..='9' | 'a'..='f'))
}

/// Version folders under `root` that no kept runtime directory lives in.
pub(super) fn stale_dirs(root: &Path, keep: &[PathBuf]) -> Vec<PathBuf> {
    let kept: Vec<_> = keep
        .iter()
        .filter_map(|dir| dir.strip_prefix(root).ok())
        .filter_map(|rel| rel.components().next())
        .map(|first| first.as_os_str().to_os_string())
        .collect();
    let Ok(entries) = std::fs::read_dir(root) else {
        return Vec::new();
    };
    entries
        .filter_map(Result::ok)
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir() && !kind.is_symlink()))
        .filter(|entry| {
            let name = entry.file_name();
            name.to_str().is_some_and(is_version_dir_name) && !kept.contains(&name)
        })
        .map(|entry| entry.path())
        .collect()
}

/// Deletes the stale folders; a folder Windows still holds open is skipped and
/// retried on the next run. Returns how many were removed.
pub(super) fn remove_stale(root: &Path, keep: &[PathBuf]) -> usize {
    stale_dirs(root, keep)
        .into_iter()
        .filter(|dir| std::fs::remove_dir_all(dir).is_ok())
        .count()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("bionic-prune-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }
    const A: &str = "b9949-vulkan-0123456789abcdef0123456789abcdef";
    const B: &str = "b9950-cuda-fedcba9876543210fedcba9876543210";
    const C: &str = "b9948-cpu-00000000000000000000000000000000";
    const D: &str = "b9948-cuda-12.4-11111111111111111111111111111111";

    #[test]
    fn only_updater_folders_are_recognised() {
        assert!(is_version_dir_name(A));
        assert!(!is_version_dir_name("b9949-vulkan-short"));
        assert!(!is_version_dir_name("models"));
        assert!(!is_version_dir_name("b99x9-vulkan-0123456789abcdef0123456789abcdef"));
        assert!(!is_version_dir_name("b9949-metal-0123456789abcdef0123456789abcdef"));
        assert!(!is_version_dir_name("b9949-vulkan-0123456789ABCDEF0123456789ABCDEF"));
        // The CUDA packages carry their CUDA version in the backend name.
        assert!(is_version_dir_name("b9949-cuda-12.4-0123456789abcdef0123456789abcdef"));
        assert!(is_version_dir_name("b9949-cuda-13.1-0123456789abcdef0123456789abcdef"));
        assert!(!is_version_dir_name("b9949-cuda--0123456789abcdef0123456789abcdef"));
        assert!(!is_version_dir_name("b9949-cuda-12.x-0123456789abcdef0123456789abcdef"));
        assert!(!is_version_dir_name("b9949-0123456789abcdef0123456789abcdef"));
    }

    #[test]
    fn keeps_the_active_version_and_removes_the_rest() {
        let root = temp("keep");
        for name in [A, B, C, D] {
            std::fs::create_dir_all(root.join(name).join("runtime")).unwrap();
            std::fs::write(root.join(name).join("runtime").join("bu-llama-server.exe"), b"x").unwrap();
        }
        std::fs::create_dir_all(root.join("outra-pasta")).unwrap();
        std::fs::write(root.join("active.json"), b"{}").unwrap();
        let active = root.join(B).join("runtime");
        assert_eq!(remove_stale(&root, &[active.clone()]), 3);
        assert!(root.join(B).join("runtime").join("bu-llama-server.exe").is_file());
        assert!(!root.join(A).exists() && !root.join(C).exists() && !root.join(D).exists());
        assert!(root.join("outra-pasta").is_dir() && root.join("active.json").is_file());
        assert_eq!(remove_stale(&root, &[active]), 0);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn keeping_nothing_clears_every_version_but_nothing_else() {
        let root = temp("none");
        std::fs::create_dir_all(root.join(A)).unwrap();
        std::fs::write(root.join("notas.txt"), b"x").unwrap();
        assert_eq!(remove_stale(&root, &[]), 1);
        assert!(root.join("notas.txt").is_file());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_runtime_outside_the_root_keeps_nothing_alive() {
        let root = temp("outside");
        std::fs::create_dir_all(root.join(A)).unwrap();
        assert_eq!(remove_stale(&root, &[PathBuf::from("/elsewhere/runtime")]), 1);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn missing_root_is_not_an_error() {
        assert_eq!(remove_stale(Path::new("/definitely/not/here"), &[]), 0);
    }
}
