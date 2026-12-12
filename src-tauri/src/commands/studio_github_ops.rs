//! GitHub inspection and guarded write operations for the model.
//! No confirmation prompts: the limits live here, not in a dialog.
//! Never: force push, writing the default branch, workflow files, deleting repos.
use super::studio_github::{call, main_only, token_for, GROUP};
use super::studio_github_rules::{
    blocked_path, checks_verdict, clip, merge_method, repo_parts, valid_branch, valid_path,
    valid_query, valid_workflow,
};
use base64::Engine;
use reqwest::Method;
use serde::Deserialize;
use serde_json::{json, Map, Value};
use std::collections::HashMap;

use super::connector_requests::Request;

fn pick(item: &Value, fields: &[&str]) -> Value {
    Value::Object(
        fields
            .iter()
            .filter_map(|f| item.get(*f).map(|v| (String::from(*f), v.clone())))
            .collect(),
    )
}

fn pick_all(items: &Value, fields: &[&str], max: usize) -> Vec<Value> {
    items
        .as_array()
        .map(|list| list.iter().take(max).map(|i| pick(i, fields)).collect())
        .unwrap_or_default()
}

fn short(sha: &str) -> String {
    sha.chars().take(7).collect()
}

fn base(repository: &str) -> Result<String, String> {
    let (owner, name) = repo_parts(repository)?;
    Ok(format!("repos/{owner}/{name}"))
}

fn branch_ok(name: &str) -> Result<&str, String> {
    if valid_branch(name) {
        Ok(name)
    } else {
        Err(format!("Nome de branch ou referência inválido: {}", clip(name, 60)))
    }
}

fn encode_path(path: &str) -> String {
    path.split('/')
        .map(|seg| urlencoding::encode(seg).into_owned())
        .collect::<Vec<_>>()
        .join("/")
}

async fn default_branch(repo: &str, token: &str) -> Result<String, String> {
    let info = call(Method::GET, repo, token, None).await?;
    info["default_branch"]
        .as_str()
        .map(str::to_owned)
        .ok_or_else(|| "O GitHub não informou a branch padrão.".into())
}

async fn branch_sha(repo: &str, branch: &str, token: &str) -> Result<String, String> {
    let r = call(Method::GET, &format!("{repo}/git/ref/heads/{branch}"), token, None)
        .await
        .map_err(|e| format!("A branch {branch} não foi encontrada ({e}). Crie com create_branch."))?;
    r["object"]["sha"]
        .as_str()
        .map(str::to_owned)
        .ok_or_else(|| "Resposta de branch inválida.".into())
}

// ---------------------------------------------------------------- inspect

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "snake_case")]
pub enum Inspect {
    GetFile { repository: String, path: String, #[serde(default)] git_ref: Option<String> },
    Branches { repository: String },
    Commits { repository: String, #[serde(default)] git_ref: Option<String> },
    PullRequest { repository: String, number: u64 },
    Issue { repository: String, number: u64 },
    Checks { repository: String, git_ref: String },
    SearchCode { repository: String, query: String },
    WorkflowRuns { repository: String, #[serde(default)] branch: Option<String> },
}

async fn inspect_op(input: Inspect, token: &str) -> Result<Value, String> {
    match input {
        Inspect::GetFile { repository, path, git_ref } => {
            let repo = base(&repository)?;
            let path = path.trim_matches('/');
            if !path.is_empty() && !valid_path(path) {
                return Err("Caminho de arquivo inválido.".into());
            }
            let mut url = format!("{repo}/contents/{}", encode_path(path));
            if let Some(r) = git_ref.as_deref() {
                url.push_str(&format!("?ref={}", urlencoding::encode(branch_ok(r)?)));
            }
            let file = call(Method::GET, &url, token, None).await?;
            if file.is_array() {
                return Ok(json!({ "directory": pick_all(&file, &["name", "type", "size", "path"], 200) }));
            }
            let size = file["size"].as_u64().unwrap_or(0);
            if file["encoding"] != "base64" || size > 200_000 {
                return Err(format!("Arquivo grande demais ou não textual ({size} bytes). Limite: 200 KB."));
            }
            let raw = file["content"].as_str().unwrap_or("").replace('\n', "");
            let bytes = base64::engine::general_purpose::STANDARD
                .decode(raw)
                .map_err(|_| "Conteúdo do arquivo inválido.")?;
            let text = String::from_utf8(bytes).map_err(|_| "O arquivo não é texto UTF-8.")?;
            Ok(json!({ "path": path, "size": size, "content": text }))
        }
        Inspect::Branches { repository } => {
            let list = call(Method::GET, &format!("{}/branches?per_page=30", base(&repository)?), token, None).await?;
            Ok(json!({ "branches": pick_all(&list, &["name", "protected"], 30) }))
        }
        Inspect::Commits { repository, git_ref } => {
            let mut url = format!("{}/commits?per_page=10", base(&repository)?);
            if let Some(r) = git_ref.as_deref() {
                url.push_str(&format!("&sha={}", urlencoding::encode(branch_ok(r)?)));
            }
            let list = call(Method::GET, &url, token, None).await?;
            let commits: Vec<Value> = list
                .as_array()
                .map(|l| {
                    l.iter()
                        .take(10)
                        .map(|c| {
                            json!({
                                "sha": c["sha"].as_str().unwrap_or("").chars().take(7).collect::<String>(),
                                "message": clip(c["commit"]["message"].as_str().unwrap_or("").lines().next().unwrap_or(""), 200),
                                "author": c["commit"]["author"]["name"],
                                "date": c["commit"]["author"]["date"],
                            })
                        })
                        .collect()
                })
                .unwrap_or_default();
            Ok(json!({ "commits": commits }))
        }
        Inspect::PullRequest { repository, number } => {
            let repo = base(&repository)?;
            let pr = call(Method::GET, &format!("{repo}/pulls/{number}"), token, None).await?;
            let files = call(Method::GET, &format!("{repo}/pulls/{number}/files?per_page=30"), token, None).await?;
            let files: Vec<Value> = files
                .as_array()
                .map(|l| {
                    l.iter()
                        .take(30)
                        .map(|f| {
                            let mut v = pick(f, &["filename", "status", "additions", "deletions"]);
                            v["patch"] = json!(clip(f["patch"].as_str().unwrap_or(""), 1500));
                            v
                        })
                        .collect()
                })
                .unwrap_or_default();
            Ok(json!({
                "number": pr["number"], "title": pr["title"], "state": pr["state"], "draft": pr["draft"],
                "merged": pr["merged"], "mergeable": pr["mergeable"], "mergeable_state": pr["mergeable_state"],
                "head": pr["head"]["ref"], "head_sha": pr["head"]["sha"], "base": pr["base"]["ref"],
                "body": clip(pr["body"].as_str().unwrap_or(""), 4000), "files": files,
            }))
        }
        Inspect::Issue { repository, number } => {
            let repo = base(&repository)?;
            let issue = call(Method::GET, &format!("{repo}/issues/{number}"), token, None).await?;
            let comments = call(Method::GET, &format!("{repo}/issues/{number}/comments?per_page=10"), token, None).await?;
            let comments: Vec<Value> = comments
                .as_array()
                .map(|l| {
                    l.iter()
                        .take(10)
                        .map(|c| json!({ "author": c["user"]["login"], "body": clip(c["body"].as_str().unwrap_or(""), 1500) }))
                        .collect()
                })
                .unwrap_or_default();
            Ok(json!({
                "number": issue["number"], "title": issue["title"], "state": issue["state"],
                "body": clip(issue["body"].as_str().unwrap_or(""), 4000), "comments": comments,
            }))
        }
        Inspect::Checks { repository, git_ref } => {
            let runs = call(
                Method::GET,
                &format!("{}/commits/{}/check-runs?per_page=30", base(&repository)?, urlencoding::encode(branch_ok(&git_ref)?)),
                token,
                None,
            )
            .await?;
            Ok(json!({ "checks": pick_all(&runs["check_runs"], &["name", "status", "conclusion", "html_url"], 30) }))
        }
        Inspect::SearchCode { repository, query } => {
            if !valid_query(&query) {
                return Err("Busca inválida (vazia, longa ou com quebra de linha).".into());
            }
            let (owner, name) = repo_parts(&repository)?;
            let q = urlencoding::encode(&format!("{} repo:{owner}/{name}", query.trim())).into_owned();
            let found = call(Method::GET, &format!("search/code?q={q}&per_page=10"), token, None).await?;
            Ok(json!({ "results": pick_all(&found["items"], &["path", "html_url"], 10) }))
        }
        Inspect::WorkflowRuns { repository, branch } => {
            let mut url = format!("{}/actions/runs?per_page=5", base(&repository)?);
            if let Some(b) = branch.as_deref() {
                url.push_str(&format!("&branch={}", urlencoding::encode(branch_ok(b)?)));
            }
            let runs = call(Method::GET, &url, token, None).await?;
            Ok(json!({ "runs": pick_all(&runs["workflow_runs"], &["id", "name", "status", "conclusion", "html_url", "head_branch", "created_at"], 5) }))
        }
    }
}

// ----------------------------------------------------------------- write

#[derive(Deserialize)]
pub struct FileChange {
    path: String,
    /// None deletes the file.
    #[serde(default)]
    content: Option<String>,
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "snake_case")]
pub enum Write {
    CreateBranch { repository: String, branch: String, #[serde(default)] from: Option<String> },
    CommitFiles { repository: String, branch: String, message: String, files: Vec<FileChange> },
    OpenPullRequest { repository: String, head: String, title: String, #[serde(default)] body: Option<String>, #[serde(default)] base: Option<String> },
    MergePullRequest { repository: String, number: u64, #[serde(default)] method: Option<String> },
    CreateIssue { repository: String, title: String, #[serde(default)] body: Option<String> },
    Comment { repository: String, number: u64, body: String },
    SetIssueState { repository: String, number: u64, state: String },
    DispatchWorkflow { repository: String, workflow: String, git_ref: String, #[serde(default)] inputs: Option<Map<String, Value>> },
}

fn title_ok(title: &str) -> Result<String, String> {
    let title = title.trim();
    if title.is_empty() || title.chars().count() > 256 {
        Err("O título precisa ter de 1 a 256 caracteres.".into())
    } else {
        Ok(title.to_owned())
    }
}

/// Mode of an existing file, found by walking the tree one directory at a time.
async fn existing_mode(
    repo: &str,
    root: &str,
    path: &str,
    token: &str,
    cache: &mut HashMap<String, Value>,
) -> Result<Option<String>, String> {
    let segments: Vec<&str> = path.split('/').collect();
    let mut tree = root.to_owned();
    for (i, seg) in segments.iter().enumerate() {
        if !cache.contains_key(&tree) {
            let value = call(Method::GET, &format!("{repo}/git/trees/{tree}"), token, None).await?;
            cache.insert(tree.clone(), value);
        }
        let entry = cache[&tree]["tree"]
            .as_array()
            .and_then(|list| list.iter().find(|e| e["path"] == *seg))
            .cloned();
        let Some(entry) = entry else { return Ok(None) };
        if i + 1 == segments.len() {
            return Ok(entry["mode"].as_str().map(str::to_owned));
        }
        if entry["type"] != "tree" {
            return Ok(None);
        }
        tree = entry["sha"].as_str().unwrap_or_default().to_owned();
    }
    Ok(None)
}

async fn write_op(input: Write, token: &str) -> Result<Value, String> {
    match input {
        Write::CreateBranch { repository, branch, from } => {
            let repo = base(&repository)?;
            branch_ok(&branch)?;
            let default = default_branch(&repo, token).await?;
            if branch == default {
                return Err("Essa já é a branch padrão. Use outro nome.".into());
            }
            let from = from.unwrap_or(default);
            let sha = branch_sha(&repo, branch_ok(&from)?, token).await?;
            call(Method::POST, &format!("{repo}/git/refs"), token,
                Some(&json!({ "ref": format!("refs/heads/{branch}"), "sha": sha }))).await?;
            Ok(json!({ "branch": branch, "from": from, "sha": short(&sha) }))
        }
        Write::CommitFiles { repository, branch, message, files } => {
            let repo = base(&repository)?;
            branch_ok(&branch)?;
            if default_branch(&repo, token).await? == branch {
                return Err("Commit direto na branch padrão é bloqueado. Crie uma branch, faça o commit nela, abra o PR e faça o merge.".into());
            }
            let message = clip(message.trim(), 2000);
            if message.is_empty() || files.is_empty() || files.len() > 50 {
                return Err("Informe a mensagem do commit e de 1 a 50 arquivos.".into());
            }
            let mut seen = std::collections::HashSet::new();
            let mut total = 0usize;
            for f in &files {
                if !valid_path(&f.path) {
                    return Err(format!("Caminho inválido: {}", clip(&f.path, 80)));
                }
                if blocked_path(&f.path) {
                    return Err("Alterar workflows do GitHub Actions é bloqueado por segurança. Edite esse arquivo você mesmo.".into());
                }
                if !seen.insert(f.path.clone()) {
                    return Err(format!("Arquivo repetido: {}", f.path));
                }
                total += f.content.as_deref().map_or(0, str::len);
            }
            if total > 1_500_000 {
                return Err("O commit excede 1,5 MB de texto. Divida em commits menores.".into());
            }
            let head = branch_sha(&repo, &branch, token).await?;
            let commit = call(Method::GET, &format!("{repo}/git/commits/{head}"), token, None).await?;
            let root = commit["tree"]["sha"].as_str().ok_or("Resposta de commit inválida.")?.to_owned();
            let mut cache = HashMap::new();
            let mut entries = Vec::new();
            for f in &files {
                let mode = existing_mode(&repo, &root, &f.path, token, &mut cache).await?;
                if mode.as_deref() == Some("120000") || mode.as_deref() == Some("160000") {
                    return Err(format!("{} é um link simbólico ou submódulo e não pode ser alterado.", f.path));
                }
                entries.push(match &f.content {
                    Some(text) => json!({ "path": f.path, "mode": mode.unwrap_or_else(|| "100644".into()), "type": "blob", "content": text }),
                    None => json!({ "path": f.path, "mode": "100644", "type": "blob", "sha": null }),
                });
            }
            let tree = call(Method::POST, &format!("{repo}/git/trees"), token,
                Some(&json!({ "base_tree": root, "tree": entries }))).await?;
            let new_commit = call(Method::POST, &format!("{repo}/git/commits"), token,
                Some(&json!({ "message": message, "tree": tree["sha"], "parents": [head] }))).await?;
            let sha = new_commit["sha"].as_str().ok_or("Resposta de commit inválida.")?;
            call(Method::PATCH, &format!("{repo}/git/refs/heads/{branch}"), token,
                Some(&json!({ "sha": sha, "force": false }))).await?;
            Ok(json!({ "commit": short(sha), "branch": branch, "files": files.len() }))
        }
        Write::OpenPullRequest { repository, head, title, body, base: base_branch } => {
            let repo = base(&repository)?;
            branch_ok(&head)?;
            let base_branch = match base_branch {
                Some(b) => b,
                None => default_branch(&repo, token).await?,
            };
            branch_ok(&base_branch)?;
            let pr = call(Method::POST, &format!("{repo}/pulls"), token, Some(&json!({
                "title": title_ok(&title)?, "head": head, "base": base_branch,
                "body": clip(body.as_deref().unwrap_or(""), 20000),
            }))).await?;
            Ok(pick(&pr, &["number", "html_url"]))
        }
        Write::MergePullRequest { repository, number, method } => {
            let repo = base(&repository)?;
            let method = merge_method(method.as_deref())?;
            let pr = call(Method::GET, &format!("{repo}/pulls/{number}"), token, None).await?;
            if pr["state"] != "open" || pr["draft"] == true {
                return Err("O PR precisa estar aberto e não pode ser rascunho.".into());
            }
            let same_repo = pr["head"]["repo"]["full_name"].as_str().map(str::to_lowercase)
                == pr["base"]["repo"]["full_name"].as_str().map(str::to_lowercase);
            if !same_repo {
                return Err("PR vindo de fork não é mesclado automaticamente.".into());
            }
            let sha = pr["head"]["sha"].as_str().ok_or("Resposta de PR inválida.")?.to_owned();
            let checks = call(Method::GET, &format!("{repo}/commits/{sha}/check-runs?per_page=100"), token, None).await?;
            checks_verdict(&checks)?;
            let merged = call(Method::PUT, &format!("{repo}/pulls/{number}/merge"), token,
                Some(&json!({ "merge_method": method, "sha": sha }))).await?;
            // Tidy up the work branch; the default branch is never touched.
            let head_ref = pr["head"]["ref"].as_str().unwrap_or_default();
            let default = default_branch(&repo, token).await.unwrap_or_default();
            if valid_branch(head_ref) && head_ref != default {
                let _ = call(Method::DELETE, &format!("{repo}/git/refs/heads/{head_ref}"), token, None).await;
            }
            Ok(json!({ "merged": merged["merged"], "sha": short(merged["sha"].as_str().unwrap_or("")) }))
        }
        Write::CreateIssue { repository, title, body } => {
            let issue = call(Method::POST, &format!("{}/issues", base(&repository)?), token, Some(&json!({
                "title": title_ok(&title)?, "body": clip(body.as_deref().unwrap_or(""), 20000),
            }))).await?;
            Ok(pick(&issue, &["number", "html_url"]))
        }
        Write::Comment { repository, number, body } => {
            if body.trim().is_empty() {
                return Err("O comentário está vazio.".into());
            }
            let c = call(Method::POST, &format!("{}/issues/{number}/comments", base(&repository)?), token,
                Some(&json!({ "body": clip(&body, 20000) }))).await?;
            Ok(pick(&c, &["html_url"]))
        }
        Write::SetIssueState { repository, number, state } => {
            if state != "open" && state != "closed" {
                return Err("Use open ou closed.".into());
            }
            let i = call(Method::PATCH, &format!("{}/issues/{number}", base(&repository)?), token,
                Some(&json!({ "state": state }))).await?;
            Ok(pick(&i, &["number", "state", "html_url"]))
        }
        Write::DispatchWorkflow { repository, workflow, git_ref, inputs } => {
            if !valid_workflow(&workflow) {
                return Err("Nome de workflow inválido (use o arquivo .yml).".into());
            }
            branch_ok(&git_ref)?;
            let inputs = inputs.unwrap_or_default();
            if inputs.len() > 10 || inputs.values().any(|v| v.as_str().map_or(true, |s| s.len() > 500)) {
                return Err("Use até 10 entradas de texto com no máximo 500 caracteres.".into());
            }
            call(Method::POST, &format!("{}/actions/workflows/{workflow}/dispatches", base(&repository)?), token,
                Some(&json!({ "ref": git_ref, "inputs": inputs }))).await?;
            Ok(json!({ "dispatched": true, "workflow": workflow, "ref": git_ref }))
        }
    }
}

async fn run<T, F>(request_id: String, work: impl FnOnce(String) -> F) -> Result<T, String>
where
    F: std::future::Future<Output = Result<T, String>>,
{
    let request = Request::new(request_id, GROUP)?;
    let token = token_for(&request).await?;
    tokio::select! {
        biased;
        _ = request.cancel.cancelled() => Err("Operação GitHub cancelada.".into()),
        result = work(token) => result,
    }
}

#[tauri::command]
pub async fn studio_github_inspect(window: tauri::WebviewWindow, input: Inspect, request_id: String) -> Result<Value, String> {
    main_only(&window)?;
    run(request_id, |token| async move { inspect_op(input, &token).await }).await
}

#[tauri::command]
pub async fn studio_github_write(window: tauri::WebviewWindow, input: Write, request_id: String) -> Result<Value, String> {
    main_only(&window)?;
    run(request_id, |token| async move { write_op(input, &token).await }).await
}
