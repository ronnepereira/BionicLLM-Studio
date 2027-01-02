//! Naturalidade das respostas automáticas (Telegram, WhatsApp Web e WhatsApp oficial).
//!
//! A lógica de tempo e divisão é pura (sem rede nem relógio) para ser testada; só `deliver`,
//! `Limiter` e `started_*` tocam tempo real. O envio de cada parte continua sendo feito por
//! cada canal, com as mesmas garantias de antes (estado "uncertain" gravado antes da rede).
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, VecDeque},
    future::Future,
    sync::{Mutex, OnceLock},
    time::{Duration, Instant},
};
use tokio_util::sync::CancellationToken;

/// Quão humano deve parecer o atendimento automático.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Natural {
    /// Envia na hora, em uma única mensagem (comportamento antigo).
    Off,
    /// Lê, "digita" e espera de forma proporcional ao texto.
    #[default]
    Standard,
    /// Mais lento e mais variado, com limite menor de respostas por hora.
    Max,
}

struct Profile {
    read_base: f64,
    read_per_char: f64,
    read_cap: f64,
    think: (f64, f64),
    per_char: f64,
    part_cap: f64,
    between: (f64, f64),
    split_min: usize,
    max_parts: usize,
    per_hour: usize,
}

fn profile(level: Natural) -> Option<Profile> {
    match level {
        Natural::Off => None,
        Natural::Standard => Some(Profile {
            read_base: 700.0,
            read_per_char: 12.0,
            read_cap: 4_000.0,
            think: (600.0, 1_600.0),
            per_char: 22.0,
            part_cap: 9_000.0,
            between: (700.0, 1_600.0),
            split_min: 320,
            max_parts: 3,
            per_hour: 40,
        }),
        Natural::Max => Some(Profile {
            read_base: 1_200.0,
            read_per_char: 25.0,
            read_cap: 8_000.0,
            think: (1_200.0, 2_800.0),
            per_char: 42.0,
            part_cap: 20_000.0,
            between: (1_200.0, 2_800.0),
            split_min: 200,
            max_parts: 4,
            per_hour: 25,
        }),
    }
}

/// Uma parte da resposta e quanto "digitar" antes de enviá-la.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Step {
    pub text: String,
    pub wait_ms: u64,
}

/// Número aleatório em [0, 1).
pub fn unit() -> f64 {
    rand::random::<f64>()
}

fn jitter(value: f64, u: f64) -> f64 {
    value * (0.75 + 0.5 * u.clamp(0.0, 1.0))
}
fn between(range: (f64, f64), u: f64) -> f64 {
    range.0 + (range.1 - range.0) * u.clamp(0.0, 1.0)
}

/// Tempo de "leitura" da mensagem recebida antes de começar a digitar.
pub fn read_ms(level: Natural, incoming_chars: usize, u: f64) -> u64 {
    let Some(p) = profile(level) else { return 0 };
    jitter((p.read_base + p.read_per_char * incoming_chars as f64).min(p.read_cap), u).round() as u64
}

/// Número de respostas automáticas permitidas por hora (0 = sem limite).
pub fn per_hour(level: Natural) -> usize {
    profile(level).map_or(0, |p| p.per_hour)
}

/// Divide uma resposta longa em poucas mensagens, só em linhas em branco. Nunca divide
/// blocos de código. Níveis desligados ou textos curtos ficam em uma mensagem.
pub fn split_parts(text: &str, level: Natural) -> Vec<String> {
    let whole = text.trim().replace("\r\n", "\n");
    let Some(p) = profile(level) else { return vec![whole] };
    let total = whole.chars().count();
    if total < p.split_min || whole.contains("```") {
        return vec![whole];
    }
    let paragraphs: Vec<&str> = whole.split("\n\n").map(str::trim).filter(|s| !s.is_empty()).collect();
    if paragraphs.len() < 2 {
        return vec![whole];
    }
    let wanted = p.max_parts.min(paragraphs.len());
    let target = total / wanted;
    let mut parts: Vec<String> = Vec::new();
    let mut current = String::new();
    for paragraph in paragraphs {
        if !current.is_empty() {
            current.push_str("\n\n");
        }
        current.push_str(paragraph);
        if current.chars().count() >= target && parts.len() + 1 < wanted {
            parts.push(std::mem::take(&mut current));
        }
    }
    if !current.is_empty() {
        parts.push(current);
    }
    parts
}

/// Monta os passos: espera proporcional ao texto para cada parte. `already_ms` é o tempo que
/// a geração da IA já consumiu (conta como leitura/digitação da primeira parte).
pub fn plan(level: Natural, incoming_chars: usize, reply: &str, already_ms: u64, mut rnd: impl FnMut() -> f64) -> Vec<Step> {
    let parts = split_parts(reply, level);
    let Some(p) = profile(level) else {
        return parts.into_iter().map(|text| Step { text, wait_ms: 0 }).collect();
    };
    parts
        .into_iter()
        .enumerate()
        .map(|(index, text)| {
            let typing = jitter(p.per_char * text.chars().count() as f64, rnd()).min(p.part_cap);
            let lead = if index == 0 {
                read_ms(level, incoming_chars, rnd()) as f64 + between(p.think, rnd())
            } else {
                between(p.between, rnd())
            };
            let wait = (lead + typing).round() as u64;
            Step { text, wait_ms: if index == 0 { wait.saturating_sub(already_ms) } else { wait } }
        })
        .collect()
}

async fn sleep_or_cancel(ms: u64, cancel: &CancellationToken) -> bool {
    tokio::select! { _ = cancel.cancelled() => false, _ = tokio::time::sleep(Duration::from_millis(ms)) => true }
}

/// Executa os passos: mostra "digitando…" (renovado a cada 4 s), espera e envia cada parte.
/// Falhas do indicador são ignoradas; falha no envio interrompe as partes seguintes.
pub async fn deliver<T, TF, S, SF>(steps: Vec<Step>, cancel: &CancellationToken, mut typing: T, mut send: S) -> Result<(), String>
where
    T: FnMut() -> TF,
    TF: Future<Output = ()>,
    S: FnMut(usize, String) -> SF,
    SF: Future<Output = Result<(), String>>,
{
    for (index, step) in steps.into_iter().enumerate() {
        let mut left = step.wait_ms;
        while left > 0 {
            typing().await;
            let slice = left.min(4_000);
            if !sleep_or_cancel(slice, cancel).await {
                return Err("O receptor foi parado durante a digitação. Confira o chat; as partes restantes não serão enviadas.".into());
            }
            left -= slice;
        }
        if cancel.is_cancelled() {
            return Err("O receptor foi parado. Confira o chat; as partes restantes não serão enviadas.".into());
        }
        send(index, step.text).await?;
    }
    Ok(())
}

/// Janela deslizante de uma hora com as respostas automáticas já enviadas por canal.
#[derive(Default)]
pub struct Limiter {
    sent: VecDeque<Instant>,
}
impl Limiter {
    pub fn allowed(&mut self, now: Instant, limit: usize) -> bool {
        while self.sent.front().is_some_and(|at| now.saturating_duration_since(*at) >= Duration::from_secs(3600)) {
            self.sent.pop_front();
        }
        limit == 0 || self.sent.len() < limit
    }
    pub fn record(&mut self, now: Instant) {
        self.sent.push_back(now);
        while self.sent.len() > 200 {
            self.sent.pop_front();
        }
    }
}
fn limiters() -> &'static Mutex<HashMap<String, Limiter>> {
    static LIMITERS: OnceLock<Mutex<HashMap<String, Limiter>>> = OnceLock::new();
    LIMITERS.get_or_init(Default::default)
}
/// `true` se o canal ainda pode enviar uma resposta automática nesta hora.
pub fn can_send(channel: &str, level: Natural) -> bool {
    limiters().lock().map_or(true, |mut map| map.entry(channel.into()).or_default().allowed(Instant::now(), per_hour(level)))
}
pub fn record_sent(channel: &str) {
    if let Ok(mut map) = limiters().lock() {
        map.entry(channel.into()).or_default().record(Instant::now());
    }
}

fn started() -> &'static Mutex<HashMap<String, Instant>> {
    static STARTED: OnceLock<Mutex<HashMap<String, Instant>>> = OnceLock::new();
    STARTED.get_or_init(Default::default)
}
/// Marca quando a mensagem começou a ser atendida (primeiro sinal de "lida").
pub fn started_mark(id: &str) {
    if let Ok(mut map) = started().lock() {
        let now = Instant::now();
        map.retain(|_, at| now.saturating_duration_since(*at) < Duration::from_secs(600));
        if map.len() < 200 {
            map.insert(id.into(), now);
        }
    }
}
/// Tempo decorrido desde `started_mark` (e esquece a marca).
pub fn started_take(id: &str) -> u64 {
    started().lock().ok().and_then(|mut map| map.remove(id)).map_or(0, |at| at.elapsed().as_millis().min(u64::MAX as u128) as u64)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{atomic::{AtomicUsize, Ordering}, Arc};

    const LONG: &str = "Olá! Obrigado por entrar em contato com a nossa equipe hoje, foi um prazer ajudar você com essa dúvida.\n\nSobre o prazo: o pedido sai em até dois dias úteis e você recebe o código de rastreio por aqui assim que ele for postado.\n\nSe precisar trocar o endereço de entrega, me avise antes do envio para eu conseguir atualizar tudo sem problemas para você.";

    #[test]
    fn off_keeps_one_immediate_message() {
        let steps = plan(Natural::Off, 50, LONG, 0, || 0.5);
        assert_eq!(steps.len(), 1);
        assert_eq!(steps[0].wait_ms, 0);
        assert_eq!(read_ms(Natural::Off, 500, 0.5), 0);
        assert_eq!(per_hour(Natural::Off), 0);
    }
    #[test]
    fn short_replies_stay_whole_and_wait_in_proportion() {
        let short = plan(Natural::Standard, 20, "Claro, já verifico para você.", 0, || 0.5);
        let longer = plan(Natural::Standard, 20, &"a".repeat(300), 0, || 0.5);
        assert_eq!(short.len(), 1);
        assert_eq!(longer.len(), 1);
        assert!(short[0].wait_ms >= 1_500 && short[0].wait_ms < 6_000, "{}", short[0].wait_ms);
        assert!(longer[0].wait_ms > short[0].wait_ms);
    }
    #[test]
    fn generation_time_already_spent_is_discounted_from_the_first_part_only() {
        let fresh = plan(Natural::Standard, 20, LONG, 0, || 0.5);
        let late = plan(Natural::Standard, 20, LONG, 2_000, || 0.5);
        assert_eq!(late[0].wait_ms, fresh[0].wait_ms - 2_000);
        assert_eq!(late[1].wait_ms, fresh[1].wait_ms);
        assert_eq!(plan(Natural::Standard, 20, LONG, 10_000_000, || 0.5)[0].wait_ms, 0);
    }
    #[test]
    fn long_replies_split_only_on_blank_lines_and_keep_all_text() {
        let parts = split_parts(LONG, Natural::Standard);
        assert!(parts.len() >= 2 && parts.len() <= 3, "{}", parts.len());
        assert_eq!(parts.join("\n\n"), LONG);
        assert!(split_parts(LONG, Natural::Max).len() <= 4);
        assert_eq!(split_parts(LONG, Natural::Off).len(), 1);
    }
    #[test]
    fn code_blocks_single_paragraphs_and_short_texts_are_never_split() {
        let code = format!("{LONG}\n\n```rust\nfn main() {{}}\n```");
        assert_eq!(split_parts(&code, Natural::Standard).len(), 1);
        assert_eq!(split_parts(&"palavra ".repeat(100), Natural::Standard).len(), 1);
        assert_eq!(split_parts("Oi!\n\nTudo bem?", Natural::Standard).len(), 1);
    }
    #[test]
    fn max_is_slower_and_has_a_lower_hourly_limit() {
        let standard = plan(Natural::Standard, 40, "Claro, já verifico para você.", 0, || 0.5);
        let max = plan(Natural::Max, 40, "Claro, já verifico para você.", 0, || 0.5);
        assert!(max[0].wait_ms > standard[0].wait_ms);
        assert!(per_hour(Natural::Max) < per_hour(Natural::Standard));
    }
    #[test]
    fn randomness_varies_the_wait_inside_a_bounded_range() {
        let low = plan(Natural::Standard, 20, "Claro, já verifico.", 0, || 0.0)[0].wait_ms;
        let high = plan(Natural::Standard, 20, "Claro, já verifico.", 0, || 1.0)[0].wait_ms;
        assert!(high > low && high < low * 3);
        assert!(plan(Natural::Standard, 20, &"a".repeat(3000), 0, || 1.0)[0].wait_ms < 20_000);
    }
    #[test]
    fn limiter_blocks_after_the_limit_and_recovers_after_an_hour() {
        let mut limiter = Limiter::default();
        let start = Instant::now();
        for _ in 0..3 {
            assert!(limiter.allowed(start, 3));
            limiter.record(start);
        }
        assert!(!limiter.allowed(start, 3));
        assert!(limiter.allowed(start, 0));
        assert!(limiter.allowed(start + Duration::from_secs(3601), 3));
    }
    #[test]
    fn natural_level_serializes_lowercase_and_defaults_to_standard() {
        assert_eq!(serde_json::to_string(&Natural::Max).unwrap(), "\"max\"");
        assert_eq!(serde_json::from_str::<Natural>("\"off\"").unwrap(), Natural::Off);
        assert_eq!(Natural::default(), Natural::Standard);
    }
    #[tokio::test]
    async fn deliver_types_then_sends_each_part_in_order() {
        let typed = Arc::new(AtomicUsize::new(0));
        let sent = Arc::new(Mutex::new(Vec::new()));
        let steps = vec![Step { text: "a".into(), wait_ms: 30 }, Step { text: "b".into(), wait_ms: 10 }];
        let (t, s) = (typed.clone(), sent.clone());
        deliver(steps, &CancellationToken::new(), move || { let t = t.clone(); async move { t.fetch_add(1, Ordering::SeqCst); } },
            move |i, text| { let s = s.clone(); async move { s.lock().unwrap().push((i, text)); Ok(()) } }).await.unwrap();
        assert_eq!(typed.load(Ordering::SeqCst), 2);
        assert_eq!(*sent.lock().unwrap(), vec![(0, "a".to_string()), (1, "b".to_string())]);
    }
    #[tokio::test]
    async fn deliver_stops_on_cancel_and_on_send_failure() {
        let cancel = CancellationToken::new();
        cancel.cancel();
        let sent = Arc::new(AtomicUsize::new(0));
        let s = sent.clone();
        let result = deliver(vec![Step { text: "a".into(), wait_ms: 50 }], &cancel, || async {}, move |_, _| { let s = s.clone(); async move { s.fetch_add(1, Ordering::SeqCst); Ok(()) } }).await;
        assert!(result.is_err());
        assert_eq!(sent.load(Ordering::SeqCst), 0);
        let steps = vec![Step { text: "a".into(), wait_ms: 0 }, Step { text: "b".into(), wait_ms: 0 }];
        let s = sent.clone();
        let failed = deliver(steps, &CancellationToken::new(), || async {}, move |i, _| { let s = s.clone(); async move { s.fetch_add(1, Ordering::SeqCst); if i == 0 { Err("falhou".to_string()) } else { Ok(()) } } }).await;
        assert_eq!(failed, Err("falhou".to_string()));
        assert_eq!(sent.load(Ordering::SeqCst), 1);
    }
    #[test]
    fn started_marks_report_elapsed_once() {
        started_mark("x1");
        std::thread::sleep(Duration::from_millis(15));
        assert!(started_take("x1") >= 10);
        assert_eq!(started_take("x1"), 0);
    }
}
