//! Servidores MCP remotos (transporte HTTP "Streamable").
//!
//! A tela do app não pode falar direto com o servidor (CORS), então o POST sai por aqui.
//! Tudo o que vem da tela é validado: só https (ou http no próprio computador), sem login
//! embutido no endereço, cabeçalhos limitados e sem seguir redirecionamentos.

use serde::Serialize;

const MAX_REQUEST: usize = 2 * 1024 * 1024;
const MAX_RESPONSE: usize = 8 * 1024 * 1024;

#[derive(Serialize)]
pub struct McpHttpReply {
    pub status: u16,
    pub session_id: Option<String>,
    pub content_type: String,
    pub www_authenticate: Option<String>,
    pub body: String,
}

#[derive(Serialize)]
pub struct OauthReply {
    pub status: u16,
    pub www_authenticate: Option<String>,
    pub body: String,
}

const MAX_OAUTH_RESPONSE: usize = 1024 * 1024;

/// https em qualquer lugar; http só para localhost, 127.0.0.1 e [::1]. Sem usuário/senha no endereço.
pub(crate) fn mcp_url_ok(raw: &str) -> bool {
    if raw.is_empty() || raw.len() > 2000 || raw.chars().any(|c| c.is_control() || c == ' ') { return false; }
    let Ok(url) = reqwest::Url::parse(raw) else { return false; };
    if !url.username().is_empty() || url.password().is_some() || url.fragment().is_some() { return false; }
    let Some(host) = url.host_str() else { return false; };
    match url.scheme() {
        "https" => true,
        "http" => matches!(host, "localhost" | "127.0.0.1" | "[::1]"),
        _ => false,
    }
}

/// Cabeçalhos que o app controla sozinho nunca podem ser trocados pela tela.
pub(crate) fn mcp_header_ok(name: &str, value: &str) -> bool {
    const BLOCKED: [&str; 12] = [
        "host", "content-length", "content-type", "accept", "mcp-session-id", "transfer-encoding",
        "connection", "cookie", "set-cookie", "upgrade", "te", "expect",
    ];
    !name.is_empty() && name.len() <= 64
        && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
        && !BLOCKED.contains(&name.to_ascii_lowercase().as_str())
        && value.len() <= 4000 && !value.chars().any(|c| c.is_control())
}

pub(crate) fn mcp_session_ok(value: &str) -> bool {
    !value.is_empty() && value.len() <= 300 && value.chars().all(|c| c.is_ascii_graphic())
}

/// `POST` envia uma mensagem JSON-RPC; `DELETE` encerra a sessão.
#[tauri::command]
pub async fn studio_mcp_http_request(
    method: String, url: String, headers: Vec<(String, String)>, session_id: Option<String>, body: String, timeout_secs: u64,
) -> Result<McpHttpReply, String> {
    if !mcp_url_ok(&url) { return Err("Endereço do servidor inválido: use https:// (http só para localhost).".into()); }
    if method != "POST" && method != "DELETE" { return Err("Método não permitido.".into()); }
    if body.len() > MAX_REQUEST { return Err("Mensagem grande demais para o servidor.".into()); }
    if headers.len() > 20 || headers.iter().any(|(n, v)| !mcp_header_ok(n, v)) { return Err("Cabeçalho inválido.".into()); }
    if session_id.as_deref().is_some_and(|s| !mcp_session_ok(s)) { return Err("Sessão inválida.".into()); }

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(timeout_secs.clamp(5, 600)))
        .redirect(reqwest::redirect::Policy::none())
        .user_agent("BionicLLM-Studio")
        .build().map_err(|e| format!("Não foi possível preparar a conexão: {}", e))?;
    let mut request = if method == "POST" { client.post(&url).body(body) } else { client.delete(&url) };
    if method == "POST" {
        request = request.header("Content-Type", "application/json").header("Accept", "application/json, text/event-stream");
    }
    for (name, value) in &headers { request = request.header(name.as_str(), value.as_str()); }
    if let Some(id) = &session_id { request = request.header("Mcp-Session-Id", id.as_str()); }

    let mut response = request.send().await.map_err(|e| format!("Não foi possível falar com o servidor: {}", e))?;
    let status = response.status().as_u16();
    let session_id = response.headers().get("mcp-session-id").and_then(|v| v.to_str().ok()).filter(|v| mcp_session_ok(v)).map(String::from);
    let www_authenticate = response.headers().get("www-authenticate").and_then(|v| v.to_str().ok()).filter(|v| v.len() <= 2000).map(String::from);
    let content_type = response.headers().get("content-type").and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|e| format!("A resposta do servidor foi interrompida: {}", e))? {
        if bytes.len() + chunk.len() > MAX_RESPONSE { return Err("A resposta do servidor excede o limite permitido.".into()); }
        bytes.extend_from_slice(&chunk);
    }
    Ok(McpHttpReply { status, session_id, content_type, www_authenticate, body: String::from_utf8_lossy(&bytes).into_owned() })
}

/// Corpo `application/x-www-form-urlencoded` feito com o codificador do próprio `Url`.
pub(crate) fn form_body(pairs: &[(String, String)]) -> String {
    let mut url = reqwest::Url::parse("http://form.invalid/").expect("static url");
    url.query_pairs_mut().extend_pairs(pairs.iter().map(|(k, v)| (k.as_str(), v.as_str())));
    url.query().unwrap_or("").to_string()
}

/// Chamadas do login OAuth (descoberta, registro do cliente, troca e renovação do token).
/// `GET` lê metadados; `POST` envia um formulário (`form`) ou JSON (`json`). Os mesmos limites do
/// MCP valem aqui: https (ou localhost), sem redirecionamento, resposta pequena.
#[tauri::command]
pub async fn studio_oauth_http(
    method: String, url: String, form: Vec<(String, String)>, json: Option<String>, bearer: Option<String>,
) -> Result<OauthReply, String> {
    if !mcp_url_ok(&url) { return Err("Endereço de login inválido: use https:// (http só para localhost).".into()); }
    if method != "GET" && method != "POST" { return Err("Método não permitido.".into()); }
    if form.len() > 20 || form.iter().any(|(k, v)| k.is_empty() || k.len() > 64 || v.len() > 8000) { return Err("Dados de login inválidos.".into()); }
    if json.as_ref().is_some_and(|j| j.len() > 64 * 1024) { return Err("Dados de login grandes demais.".into()); }
    if bearer.as_deref().is_some_and(|b| !mcp_header_ok("Authorization", &format!("Bearer {}", b))) { return Err("Token inválido.".into()); }
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(30))
        .redirect(reqwest::redirect::Policy::none())
        .user_agent("BionicLLM-Studio")
        .build().map_err(|e| format!("Não foi possível preparar a conexão: {}", e))?;
    let mut request = if method == "GET" { client.get(&url) } else { client.post(&url) };
    request = request.header("Accept", "application/json");
    if method == "POST" {
        request = match json {
            Some(body) => request.header("Content-Type", "application/json").body(body),
            None => request.header("Content-Type", "application/x-www-form-urlencoded").body(form_body(&form)),
        };
    }
    if let Some(token) = &bearer { request = request.header("Authorization", format!("Bearer {}", token)); }
    let mut response = request.send().await.map_err(|e| format!("Não foi possível falar com o servidor de login: {}", e))?;
    let status = response.status().as_u16();
    let www_authenticate = response.headers().get("www-authenticate").and_then(|v| v.to_str().ok()).filter(|v| v.len() <= 2000).map(String::from);
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|e| format!("A resposta do servidor de login foi interrompida: {}", e))? {
        if bytes.len() + chunk.len() > MAX_OAUTH_RESPONSE { return Err("A resposta do servidor de login excede o limite permitido.".into()); }
        bytes.extend_from_slice(&chunk);
    }
    Ok(OauthReply { status, www_authenticate, body: String::from_utf8_lossy(&bytes).into_owned() })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_safe_addresses_pass() {
        for ok in ["https://mcp.example.com/mcp", "https://a.b/c?x=1", "http://localhost:8080/mcp", "http://127.0.0.1/mcp", "http://[::1]:3000/x"] {
            assert!(mcp_url_ok(ok), "{}", ok);
        }
        for bad in ["", "http://example.com/mcp", "ftp://x.com", "file:///etc/passwd", "https://user:pw@x.com/", "https://x.com/#f", "https://x.com/a b", "javascript:alert(1)", "https://", "//x.com"] {
            assert!(!mcp_url_ok(bad), "{}", bad);
        }
        assert!(!mcp_url_ok(&format!("https://x.com/{}", "a".repeat(2000))));
    }

    #[test]
    fn form_body_is_encoded() {
        let body = form_body(&[("grant_type".into(), "authorization_code".into()), ("redirect_uri".into(), "http://127.0.0.1:17872/callback".into()), ("x".into(), "a b&c=d".into())]);
        assert_eq!(body, "grant_type=authorization_code&redirect_uri=http%3A%2F%2F127.0.0.1%3A17872%2Fcallback&x=a+b%26c%3Dd");
        assert_eq!(form_body(&[]), "");
    }

    #[test]
    fn controlled_headers_cannot_be_replaced() {
        assert!(mcp_header_ok("Authorization", "Bearer abc") && mcp_header_ok("X-Api-Key", "k"));
        for name in ["Host", "content-type", "Accept", "Mcp-Session-Id", "Cookie", "Transfer-Encoding", "", "a b", "a:b", "ä"] {
            assert!(!mcp_header_ok(name, "v"), "{}", name);
        }
        assert!(!mcp_header_ok("X-A", "a\r\nInjected: 1") && !mcp_header_ok("X-A", &"v".repeat(4001)));
        assert!(mcp_session_ok("abc-123_X") && !mcp_session_ok("") && !mcp_session_ok("a b") && !mcp_session_ok("a\nb"));
    }
}
