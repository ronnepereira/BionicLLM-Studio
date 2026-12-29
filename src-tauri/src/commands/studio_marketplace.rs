//! Read-only public catalogs. Closed feed selection, no caller-supplied URL or execution.
const MAX_BYTES: usize = 10 * 1024 * 1024;

#[derive(serde::Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum CatalogFeed { Cline, HermesPlugins, HermesBundledSkills, HermesOptionalSkills }

impl CatalogFeed {
    fn url(&self) -> &'static str {
        match self {
            Self::Cline => "https://cline.github.io/marketplace/catalog.json",
            Self::HermesPlugins => "https://nousresearch.github.io/hermes-agent/docs/api/plugin-catalog.json",
            Self::HermesBundledSkills => "https://raw.githubusercontent.com/NousResearch/hermes-agent/main/website/docs/reference/skills-catalog.md",
            Self::HermesOptionalSkills => "https://raw.githubusercontent.com/NousResearch/hermes-agent/main/website/docs/reference/optional-skills-catalog.md",
        }
    }
}

#[tauri::command]
pub async fn studio_marketplace_catalog(feed: Option<CatalogFeed>) -> Result<String, String> {
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(20))
        .redirect(reqwest::redirect::Policy::none())
        .build().map_err(|e| format!("Não foi possível preparar a consulta ao Marketplace: {}", e))?;
    let url = feed.unwrap_or(CatalogFeed::Cline).url();
    let mut response = client.get(url).send().await
        .map_err(|e| format!("Não foi possível consultar o catálogo online: {}", e))?;
    if !response.status().is_success() {
        return Err(format!("O catálogo retornou status inesperado: {}", response.status()));
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|e| format!("A consulta ao catálogo foi interrompida: {}", e))? {
        if bytes.len() + chunk.len() > MAX_BYTES { return Err("O catálogo excedeu o limite permitido.".into()); }
        bytes.extend_from_slice(&chunk);
    }
    String::from_utf8(bytes).map_err(|e| format!("O catálogo não contém texto UTF-8 válido: {}", e))
}

const MCP_REGISTRY_URL: &str = "https://registry.modelcontextprotocol.io/v0/servers";
const MCP_REGISTRY_MAX_BYTES: usize = 2 * 1024 * 1024;

/// Termo de busca do registry: curto e sem caracteres de controle.
fn registry_search_ok(search: &str) -> bool {
    search.chars().count() <= 80 && !search.chars().any(|c| c.is_control())
}

/// Cursor de paginação devolvido pelo próprio registry: só caracteres de token.
fn registry_cursor_ok(cursor: &str) -> bool {
    !cursor.is_empty() && cursor.len() <= 300
        && cursor.chars().all(|c| c.is_ascii_alphanumeric() || "._~+/=-".contains(c))
}

/// Consulta somente leitura ao registry oficial de servidores MCP.
/// O endereço é fixo; o chamador só informa busca e cursor, ambos validados.
#[tauri::command]
pub async fn studio_mcp_registry_search(search: Option<String>, cursor: Option<String>) -> Result<String, String> {
    let search = search.unwrap_or_default();
    let search = search.trim();
    if !registry_search_ok(search) { return Err("Termo de busca inválido.".into()); }
    if let Some(value) = cursor.as_deref() {
        if !registry_cursor_ok(value) { return Err("Cursor de paginação inválido.".into()); }
    }
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(20))
        .redirect(reqwest::redirect::Policy::none())
        .build().map_err(|e| format!("Não foi possível preparar a consulta ao registry MCP: {}", e))?;
    let mut query: Vec<(&str, String)> = vec![("version", "latest".into()), ("limit", "30".into())];
    if !search.is_empty() { query.push(("search", search.to_string())); }
    if let Some(value) = cursor { query.push(("cursor", value)); }
    let mut response = client.get(MCP_REGISTRY_URL).query(&query).send().await
        .map_err(|e| format!("Não foi possível consultar o registry MCP: {}", e))?;
    if !response.status().is_success() {
        return Err(format!("O registry MCP retornou status inesperado: {}", response.status()));
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|e| format!("A consulta ao registry MCP foi interrompida: {}", e))? {
        if bytes.len() + chunk.len() > MCP_REGISTRY_MAX_BYTES { return Err("A resposta do registry MCP excedeu o limite permitido.".into()); }
        bytes.extend_from_slice(&chunk);
    }
    String::from_utf8(bytes).map_err(|e| format!("A resposta do registry MCP não é texto UTF-8 válido: {}", e))
}

// ---- Leitura de plugins no GitHub (somente leitura) ----------------------
const GH_FILE_MAX_BYTES: usize = 2 * 1024 * 1024;
const GH_TREE_MAX_BYTES: usize = 8 * 1024 * 1024;

/// Dono ou repositório: só letras, números, `-`, `_` e `.`, sem começar por ponto.
fn gh_name_ok(name: &str) -> bool {
    !name.is_empty() && name.len() <= 100 && !name.starts_with('.')
        && name.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c))
}

/// Branch, tag ou commit: sem `..`, sem barra no começo e sem caracteres de URL.
fn gh_ref_ok(value: &str) -> bool {
    !value.is_empty() && value.len() <= 100 && !value.starts_with('/') && !value.starts_with('-')
        && !value.contains("..") && !value.ends_with('/')
        && value.chars().all(|c| c.is_ascii_alphanumeric() || "-_./".contains(c))
}

/// Caminho dentro do repositório: segmentos simples, sem `.` nem `..`.
fn gh_path_ok(path: &str) -> bool {
    !path.is_empty() && path.len() <= 300
        && path.split('/').all(|seg| !seg.is_empty() && seg != "." && seg != ".."
            && seg.chars().all(|c| c.is_ascii_alphanumeric() || "-_.@+ ()".contains(c)))
}

fn gh_encode_path(path: &str) -> String {
    path.split('/').map(|seg| seg.replace(' ', "%20")).collect::<Vec<_>>().join("/")
}

async fn gh_get(url: &str, max: usize, what: &str) -> Result<String, String> {
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(25))
        .redirect(reqwest::redirect::Policy::none())
        .user_agent("BionicLLM-Studio")
        .build().map_err(|e| format!("Não foi possível preparar a consulta ao GitHub: {}", e))?;
    let mut response = client.get(url).send().await
        .map_err(|e| format!("Não foi possível consultar o GitHub ({}): {}", what, e))?;
    if !response.status().is_success() {
        return Err(format!("O GitHub respondeu {} ao buscar {}.", response.status(), what));
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|e| format!("A consulta ao GitHub foi interrompida: {}", e))? {
        if bytes.len() + chunk.len() > max { return Err(format!("{} excede o limite permitido.", what)); }
        bytes.extend_from_slice(&chunk);
    }
    String::from_utf8(bytes).map_err(|_| format!("{} não é texto UTF-8.", what))
}

/// Um arquivo de texto de um repositório público (raw.githubusercontent.com).
#[tauri::command]
pub async fn studio_plugin_github_file(owner: String, repo: String, git_ref: String, path: String) -> Result<String, String> {
    if !gh_name_ok(&owner) || !gh_name_ok(&repo) || !gh_ref_ok(&git_ref) || !gh_path_ok(&path) {
        return Err("Endereço do arquivo inválido.".into());
    }
    let url = format!("https://raw.githubusercontent.com/{}/{}/{}/{}", owner, repo, git_ref, gh_encode_path(&path));
    gh_get(&url, GH_FILE_MAX_BYTES, &path).await
}

/// A lista completa de arquivos de um repositório público (API de árvore do GitHub).
#[tauri::command]
pub async fn studio_plugin_github_tree(owner: String, repo: String, git_ref: String) -> Result<String, String> {
    if !gh_name_ok(&owner) || !gh_name_ok(&repo) || !gh_ref_ok(&git_ref) {
        return Err("Endereço do repositório inválido.".into());
    }
    let url = format!("https://api.github.com/repos/{}/{}/git/trees/{}?recursive=1", owner, repo, git_ref);
    gh_get(&url, GH_TREE_MAX_BYTES, "a lista de arquivos").await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn registry_search_and_cursor_are_closed_inputs() {
        assert!(registry_search_ok("blender"));
        assert!(registry_search_ok(""));
        assert!(!registry_search_ok(&"a".repeat(81)));
        assert!(!registry_search_ok("a\nb"));
        assert!(registry_cursor_ok("abc123_-.~+/="));
        assert!(!registry_cursor_ok(""));
        assert!(!registry_cursor_ok("a b"));
        assert!(!registry_cursor_ok("a;b"));
        assert!(!registry_cursor_ok(&"a".repeat(301)));
    }
    #[test]
    fn catalog_selection_accepts_only_the_four_public_feeds() {
        for name in ["cline", "hermes-plugins", "hermes-bundled-skills", "hermes-optional-skills"] {
            let feed: CatalogFeed = serde_json::from_value(serde_json::json!(name)).unwrap();
            assert!(feed.url().starts_with("https://"));
        }
        for name in ["https://example.com", "http://127.0.0.1", "hermes", "../secrets"] {
            assert!(serde_json::from_value::<CatalogFeed>(serde_json::json!(name)).is_err());
        }
    }
    #[test]
    fn github_inputs_are_closed() {
        assert!(gh_name_ok("anthropics") && gh_name_ok("claude-plugins-official") && gh_name_ok("a.b_c"));
        assert!(!gh_name_ok("") && !gh_name_ok(".hidden") && !gh_name_ok("a/b") && !gh_name_ok("a b") && !gh_name_ok("a?b"));
        assert!(gh_ref_ok("main") && gh_ref_ok("v1.2.3") && gh_ref_ok("feature/x") && gh_ref_ok(&"a".repeat(40)));
        assert!(!gh_ref_ok("") && !gh_ref_ok("../x") && !gh_ref_ok("/x") && !gh_ref_ok("-x") && !gh_ref_ok("a b") && !gh_ref_ok("a?b") && !gh_ref_ok("a#b"));
        assert!(gh_path_ok("skills/xlsx/SKILL.md") && gh_path_ok(".mcp.json") && gh_path_ok("my plugin/a.md"));
        assert!(!gh_path_ok("") && !gh_path_ok("../x") && !gh_path_ok("a//b") && !gh_path_ok("a/./b") && !gh_path_ok("a\\b") && !gh_path_ok("a?x") && !gh_path_ok("a#x") && !gh_path_ok("a%2e"));
        assert_eq!(gh_encode_path("my plugin/a b.md"), "my%20plugin/a%20b.md");
    }
}
