//! Pure safety rules for the GitHub connector. Nothing here touches the network.
use serde_json::Value;

pub fn repo_parts(repository: &str) -> Result<(&str, &str), String> {
    let (owner, name) = repository
        .trim()
        .split_once('/')
        .ok_or("Informe o repositório como dono/nome.")?;
    if owner.is_empty()
        || owner.len() > 100
        || !owner.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
        || name.is_empty()
        || name.len() > 100
        || matches!(name, "." | "..")
        || !name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b))
    {
        return Err("Informe um repositório GitHub válido no formato dono/nome.".into());
    }
    Ok((owner, name))
}

/// Branch names and commit refs: conservative subset of git's rules.
pub fn valid_branch(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 200
        && !name.starts_with(['-', '/', '.'])
        && !name.ends_with(['/', '.'])
        && !name.ends_with(".lock")
        && !name.contains("..")
        && !name.contains("//")
        && !name.contains("@{")
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-_./".contains(&b))
}

/// Repository-relative file paths. Empty is not valid here.
pub fn valid_path(path: &str) -> bool {
    !path.is_empty()
        && path.len() <= 500
        && !path.starts_with('/')
        && !path.ends_with('/')
        && !path.contains('\\')
        && !path.chars().any(char::is_control)
        && path
            .split('/')
            .all(|seg| !seg.is_empty() && seg != "." && seg != ".." && !seg.eq_ignore_ascii_case(".git"))
}

/// Workflow files can read secrets, so the model may not edit them.
pub fn blocked_path(path: &str) -> bool {
    path.to_ascii_lowercase().starts_with(".github/workflows/")
}

pub fn valid_workflow(file: &str) -> bool {
    (file.ends_with(".yml") || file.ends_with(".yaml"))
        && file.len() <= 100
        && file
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b))
        && !file.starts_with('.')
}

pub fn valid_query(query: &str) -> bool {
    let query = query.trim();
    !query.is_empty() && query.len() <= 200 && !query.chars().any(char::is_control)
}

pub fn merge_method(method: Option<&str>) -> Result<&'static str, String> {
    match method.unwrap_or("squash") {
        "squash" => Ok("squash"),
        "merge" => Ok("merge"),
        "rebase" => Ok("rebase"),
        _ => Err("Use squash, merge ou rebase.".into()),
    }
}

pub fn clip(text: &str, max: usize) -> String {
    let mut out: String = text.chars().take(max).collect();
    if text.chars().count() > max {
        out.push('…');
    }
    out
}

/// The merge guard: every check run must be finished and green.
pub fn checks_verdict(check_runs: &Value) -> Result<(), String> {
    let runs = check_runs["check_runs"].as_array().cloned().unwrap_or_default();
    let pending: Vec<&str> = runs
        .iter()
        .filter(|run| run["status"] != "completed")
        .filter_map(|run| run["name"].as_str())
        .collect();
    if !pending.is_empty() {
        return Err(format!(
            "Os testes ainda estão em execução ({}). Aguarde e tente o merge de novo.",
            pending.join(", ")
        ));
    }
    let failed: Vec<&str> = runs
        .iter()
        .filter(|run| !matches!(run["conclusion"].as_str(), Some("success" | "skipped" | "neutral")))
        .filter_map(|run| run["name"].as_str())
        .collect();
    if !failed.is_empty() {
        return Err(format!(
            "Merge bloqueado: os testes falharam ({}). Corrija e envie um novo commit.",
            failed.join(", ")
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn branches() {
        for ok in ["fix/rea-7", "bionic-4.0.17", "a", "feature_x.y"] {
            assert!(valid_branch(ok), "{ok}");
        }
        for bad in ["", "-x", "/x", "x/", "a..b", "a//b", "x.lock", "a b", "a@{1}", ".hidden", "x.", "a;b", "a\nb"] {
            assert!(!valid_branch(bad), "{bad:?}");
        }
    }

    #[test]
    fn paths() {
        assert!(valid_path("src/a/b.ts"));
        for bad in ["", "/etc/passwd", "../x", "a/../b", "a//b", "a/", "a\\b", ".git/config", "x/.GIT/y", "a\u{0}b"] {
            assert!(!valid_path(bad), "{bad:?}");
        }
        assert!(blocked_path(".github/workflows/x.yml"));
        assert!(blocked_path(".GitHub/Workflows/x.yml"));
        assert!(!blocked_path(".github/FUNDING.yml"));
    }

    #[test]
    fn workflows_repos_and_methods() {
        assert!(valid_workflow("bionic-desktop.yml"));
        assert!(!valid_workflow("../x.yml") && !valid_workflow("a/b.yml") && !valid_workflow("x.sh"));
        assert_eq!(repo_parts(" o/n ").unwrap(), ("o", "n"));
        assert!(repo_parts("o/..").is_err() && repo_parts("o").is_err() && repo_parts("o/n?x").is_err());
        assert!(merge_method(None).is_ok() && merge_method(Some("force")).is_err());
        assert_eq!(clip("abcdef", 3), "abc…");
        assert!(valid_query("fn main") && !valid_query("a\nb") && !valid_query(" "));
    }

    #[test]
    fn merge_guard() {
        assert!(checks_verdict(&json!({"check_runs": []})).is_ok());
        let ok = json!({"check_runs":[{"name":"a","status":"completed","conclusion":"success"},{"name":"b","status":"completed","conclusion":"skipped"}]});
        assert!(checks_verdict(&ok).is_ok());
        let running = json!({"check_runs":[{"name":"build","status":"in_progress","conclusion":null}]});
        assert!(checks_verdict(&running).unwrap_err().contains("build"));
        let failed = json!({"check_runs":[{"name":"verify","status":"completed","conclusion":"failure"}]});
        assert!(checks_verdict(&failed).unwrap_err().contains("verify"));
        let cancelled = json!({"check_runs":[{"name":"x","status":"completed","conclusion":"cancelled"}]});
        assert!(checks_verdict(&cancelled).is_err());
    }
}
