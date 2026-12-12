//! GitHub connector (read and guarded write, see studio_github_ops). Credentials stay in the OS vault.
use super::connector_requests::{cancel_group, cancel_request, Request};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::time::Duration;

pub(super) const GROUP: &str = "github";
const ACCOUNT: &str = "github-personal-access-token";
static CREDENTIAL_CHANGE: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

pub(super) fn main_only(window: &tauri::WebviewWindow) -> Result<(), String> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err("Abra o conector GitHub na janela principal.".into())
    }
}

#[derive(Deserialize, Serialize)]
struct Credential {
    token: String,
    login: String,
}

async fn saved() -> Result<Option<Credential>, String> {
    super::studio_google::read_vault(ACCOUNT)
        .await?
        .map(|value| {
            serde_json::from_str(&value)
                .map_err(|_| "A credencial GitHub precisa ser configurada novamente.".into())
        })
        .transpose()
}

pub(super) async fn call(
    method: reqwest::Method,
    path: &str,
    token: &str,
    body: Option<&Value>,
) -> Result<Value, String> {
    let mut request = reqwest::Client::builder()
        .timeout(Duration::from_secs(30))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| "Não foi possível preparar a conexão com o GitHub.")?
        .request(method, format!("https://api.github.com/{path}"))
        .bearer_auth(token)
        .header("User-Agent", "BionicLLM-Studio")
        .header("Accept", "application/vnd.github+json")
        .header("X-GitHub-Api-Version", "2022-11-28");
    if let Some(body) = body {
        request = request.json(body);
    }
    let mut response = request
        .send()
        .await
        .map_err(|_| "Não foi possível conectar ao GitHub.")?;
    let status = response.status().as_u16();
    let mut bytes = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| "A resposta do GitHub foi interrompida.")?
    {
        if bytes.len() + chunk.len() > 2 * 1024 * 1024 {
            return Err("A resposta do GitHub excedeu o tamanho permitido.".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    let parsed: Value = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
    let reason = || {
        parsed["message"]
            .as_str()
            .map(|m| super::studio_github_rules::clip(&m.replace(char::is_control, " "), 300))
            .unwrap_or_default()
    };
    match status {
        200..=204 => Ok(parsed),
        401 => Err("O GitHub recusou a credencial. Confira se o token está válido.".into()),
        403 | 429 => Err(format!(
            "O GitHub recusou por permissão ou limite de requisições. Para alterar repositórios o token precisa de Contents e Pull requests com leitura e escrita. {}",
            reason()
        )),
        404 => Err("Repositório, arquivo ou item indisponível, ou o token não tem acesso a ele (para escrever, o token precisa de escrita no repositório).".into()),
        405 | 409 | 422 => Err(format!("O GitHub não aceitou a operação: {}", reason())),
        _ => Err("O GitHub não concluiu a consulta.".into()),
    }
}

async fn get(path: &str, token: &str) -> Result<Value, String> {
    call(reqwest::Method::GET, path, token, None).await
}

/// Token for one request, read under the credential lock.
pub(super) async fn token_for(request: &Request) -> Result<String, String> {
    let _lock = CREDENTIAL_CHANGE.lock().await;
    request.check()?;
    Ok(saved()
        .await?
        .ok_or("Conecte o GitHub em Habilidades → Conectores.")?
        .token)
}

#[tauri::command]
pub async fn studio_github_status(window: tauri::WebviewWindow) -> Result<Option<String>, String> {
    main_only(&window)?;
    Ok(saved().await?.map(|credential| credential.login))
}

#[tauri::command]
pub async fn studio_github_connect(
    window: tauri::WebviewWindow,
    token: String,
) -> Result<String, String> {
    main_only(&window)?;
    let _lock = CREDENTIAL_CHANGE.lock().await;
    let token = token.trim();
    if !(20..=300).contains(&token.len())
        || !token
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_')
    {
        return Err("O token do GitHub tem formato inválido.".into());
    }
    let user = get("user", token).await?;
    let login = user["login"]
        .as_str()
        .filter(|name| !name.is_empty() && name.len() <= 100)
        .ok_or("O GitHub não confirmou a conta.")?
        .to_owned();
    let credential = Credential {
        token: token.to_owned(),
        login: login.clone(),
    };
    let value = serde_json::to_string(&credential)
        .map_err(|_| "Não foi possível preparar a credencial.")?;
    cancel_group(GROUP);
    super::studio_google::write_vault(ACCOUNT, Some(value)).await?;
    Ok(login)
}

#[tauri::command]
pub async fn studio_github_disconnect(window: tauri::WebviewWindow) -> Result<(), String> {
    main_only(&window)?;
    let _lock = CREDENTIAL_CHANGE.lock().await;
    cancel_group(GROUP);
    super::studio_google::write_vault(ACCOUNT, None).await
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "snake_case")]
pub enum Query {
    Repositories,
    Issues { repository: String },
    PullRequests { repository: String },
}

fn repository_endpoint(repository: &str, resource: &str) -> Result<String, String> {
    let (owner, name) = super::studio_github_rules::repo_parts(repository)?;
    Ok(format!(
        "repos/{owner}/{name}/{resource}?state=open&per_page=10"
    ))
}

#[tauri::command]
pub async fn studio_github_read(
    window: tauri::WebviewWindow,
    input: Query,
    request_id: String,
) -> Result<Value, String> {
    main_only(&window)?;
    let (path, fields): (String, &[&str]) = match input {
        Query::Repositories => (
            "user/repos?sort=updated&per_page=10".into(),
            &[
                "full_name",
                "description",
                "private",
                "html_url",
                "default_branch",
            ],
        ),
        Query::Issues { repository } => (
            repository_endpoint(&repository, "issues")?,
            &["number", "title", "state", "html_url", "updated_at"],
        ),
        Query::PullRequests { repository } => (
            repository_endpoint(&repository, "pulls")?,
            &[
                "number",
                "title",
                "state",
                "html_url",
                "updated_at",
                "draft",
            ],
        ),
    };
    let request = Request::new(request_id, GROUP)?;
    let credential = {
        let _lock = CREDENTIAL_CHANGE.lock().await;
        request.check()?;
        saved()
            .await?
            .ok_or("Conecte o GitHub em Habilidades → Conectores.")?
    };
    let response = tokio::select! {
        biased;
        _ = request.cancel.cancelled() => return Err("Consulta GitHub cancelada.".into()),
        result = get(&path, &credential.token) => result?,
    };
    let items = response
        .as_array()
        .ok_or("O GitHub retornou uma lista inválida.")?;
    let has_more = items.len() == 10;
    let filtered: Vec<Value> = items
        .iter()
        .filter(|item| {
            !item
                .as_object()
                .is_some_and(|object| object.contains_key("pull_request"))
        })
        .take(10)
        .map(|item| {
            Value::Object(
                fields
                    .iter()
                    .filter_map(|field| {
                        item.get(*field)
                            .map(|value| (String::from(*field), value.clone()))
                    })
                    .collect(),
            )
        })
        .collect();
    Ok(json!({ "items": filtered, "may_have_more": has_more }))
}

#[tauri::command]
pub fn studio_github_cancel(
    window: tauri::WebviewWindow,
    request_id: String,
) -> Result<(), String> {
    main_only(&window)?;
    cancel_request(request_id)
}
