//! The three providers of the AI assistant (ADR 0045, decision 2): their
//! fixed addresses, the requests they get and how their answers read.
//!
//! Requests are built here completely, as the bytes that go out: the
//! request line, every header (`host` and `content-length` included, so
//! the HTTP stack adds none of its own) and the body. Only the value of the
//! key header is left open; it is read from the key store when sending.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use ts_rs::TS;

use crate::error::ErrorCode;

/// A cloud provider.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum AiProvider {
    /// Claude (Anthropic).
    Claude,
    /// ChatGPT (OpenAI).
    Openai,
    /// Gemini (Google).
    Gemini,
}

/// Version of the Anthropic API the requests are written for.
pub const ANTHROPIC_VERSION: &str = "2026-10-21";
/// Beta that lets a request name the provider's fallback models.
pub const ANTHROPIC_FALLBACK_BETA: &str = "server-side-fallback-2026-07-01";
/// Upper limit of the answer of a Claude model (thinking included).
pub const CLAUDE_MAX_TOKENS: u32 = 16_000;
/// Claude models that accept `"fallbacks": "default"`.
const CLAUDE_FALLBACK_MODELS: [&str; 7] = [
    "claude-fable-5-2",
    "claude-fable-5-1",
    "claude-opus-5-6",
    "claude-opus-5-5",
    "claude-opus-5",
    "claude-sonnet-5-6",
    "claude-sonnet-5-5",
];
/// Longest model name accepted.
pub const MAX_MODEL_CHARS: usize = 128;
/// Shown instead of the key in a preview.
pub const KEY_MASK: &str = "••••••••";

impl AiProvider {
    pub const ALL: [AiProvider; 3] = [AiProvider::Claude, AiProvider::Openai, AiProvider::Gemini];

    pub const fn id(self) -> &'static str {
        match self {
            AiProvider::Claude => "claude",
            AiProvider::Openai => "openai",
            AiProvider::Gemini => "gemini",
        }
    }

    /// Scheme and host of the provider's API: the only address it is sent to.
    pub const fn origin(self) -> &'static str {
        match self {
            AiProvider::Claude => "https://api.anthropic.com",
            AiProvider::Openai => "https://api.openai.com",
            AiProvider::Gemini => "https://generativelanguage.googleapis.com",
        }
    }

    /// The preset model (decision 9): only Claude has one.
    pub const fn default_model(self) -> Option<&'static str> {
        match self {
            AiProvider::Claude => Some("claude-opus-5-6"),
            AiProvider::Openai | AiProvider::Gemini => None,
        }
    }

    /// Whether `model` is a name this provider's requests can carry. Gemini
    /// puts it into the path, OpenAI allows `:` (fine-tuned models).
    pub fn is_model_name(self, model: &str) -> bool {
        model.len() <= MAX_MODEL_CHARS
            && model.starts_with(|c: char| c.is_ascii_alphanumeric())
            && model.chars().all(|c| {
                c.is_ascii_alphanumeric()
                    || matches!(c, '.' | '-' | '_')
                    || (c == ':' && self == AiProvider::Openai)
            })
    }

    /// Whether a request for `model` asks for the fallback models.
    fn fallbacks(self, model: &str) -> bool {
        self == AiProvider::Claude && CLAUDE_FALLBACK_MODELS.contains(&model)
    }

    /// Name and prefix of the header that carries the key.
    const fn key_header(self) -> (&'static str, &'static str) {
        match self {
            AiProvider::Claude => ("x-api-key", ""),
            AiProvider::Openai => ("authorization", "Bearer "),
            AiProvider::Gemini => ("x-goog-api-key", ""),
        }
    }
}

/// What a request asks for.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum AiRequestKind {
    /// An answer to a question.
    Answer,
    /// The provider's list of models.
    Models,
}

impl AiRequestKind {
    pub const fn id(self) -> &'static str {
        match self {
            AiRequestKind::Answer => "answer",
            AiRequestKind::Models => "models",
        }
    }
}

/// Who wrote a message.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum AiRole {
    User,
    Assistant,
}

/// One message of a request, as text parts (the readable part of a preview).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct AiMessage {
    pub role: AiRole,
    pub parts: Vec<String>,
}

/// A request ready to send, except for the key.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Built {
    pub provider: AiProvider,
    pub kind: AiRequestKind,
    pub method: &'static str,
    pub url: String,
    pub model: Option<String>,
    pub fallbacks: bool,
    /// Every header in the order sent, the key header last with its value
    /// open.
    headers: Vec<(&'static str, String)>,
    pub body: Vec<u8>,
    pub messages: Vec<AiMessage>,
}

impl Built {
    /// The headers as sent, with `key` in the key header.
    pub fn headers_with_key(&self, key: &str) -> Vec<(&'static str, String)> {
        let (name, prefix) = self.provider.key_header();
        let mut headers = self.headers.clone();
        headers.push((name, format!("{prefix}{key}")));
        headers
    }

    /// The headers as a preview shows them: the key masked.
    pub fn headers_masked(&self) -> Vec<(&'static str, String)> {
        self.headers_with_key(KEY_MASK)
    }
}

/// The host part of an origin (`api.anthropic.com`, `127.0.0.1:4100`).
fn host(origin: &str) -> &str {
    origin
        .split_once("://")
        .map_or(origin, |(_, rest)| rest)
        .trim_end_matches('/')
}

fn base_headers(origin: &str, body: &[u8], post: bool) -> Vec<(&'static str, String)> {
    let mut headers = vec![("host", host(origin).to_owned())];
    if post {
        headers.push(("content-type", "application/json".to_owned()));
        headers.push(("content-length", body.len().to_string()));
    }
    headers.push(("accept", "application/json".to_owned()));
    headers
}

/// A question as it is sent: the attached text (with its label) first, the
/// question last.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UserTurn {
    pub parts: Vec<String>,
}

/// A conversation up to the new question: earlier questions with their
/// answers (as text, without thinking), then the new question.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Conversation {
    pub earlier: Vec<(UserTurn, String)>,
    pub question: UserTurn,
}

impl Conversation {
    fn messages(&self) -> Vec<AiMessage> {
        let mut messages = Vec::with_capacity(self.earlier.len() * 2 + 1);
        for (question, answer) in &self.earlier {
            messages.push(AiMessage {
                role: AiRole::User,
                parts: question.parts.clone(),
            });
            messages.push(AiMessage {
                role: AiRole::Assistant,
                parts: vec![answer.clone()],
            });
        }
        messages.push(AiMessage {
            role: AiRole::User,
            parts: self.question.parts.clone(),
        });
        messages
    }
}

// Request bodies. Structs keep the order of the fields in the JSON.

#[derive(Serialize)]
#[serde(untagged)]
enum Content<'a> {
    Text(&'a str),
    Parts(Vec<TextPart<'a>>),
}

#[derive(Serialize)]
struct TextPart<'a> {
    #[serde(rename = "type")]
    kind: &'static str,
    text: &'a str,
}

fn content(parts: &[String]) -> Content<'_> {
    match parts {
        [single] => Content::Text(single),
        _ => Content::Parts(
            parts
                .iter()
                .map(|text| TextPart { kind: "text", text })
                .collect(),
        ),
    }
}

#[derive(Serialize)]
struct ChatMessage<'a> {
    role: &'static str,
    content: Content<'a>,
}

fn chat_messages(messages: &[AiMessage]) -> Vec<ChatMessage<'_>> {
    messages
        .iter()
        .map(|message| ChatMessage {
            role: match message.role {
                AiRole::User => "user",
                AiRole::Assistant => "assistant",
            },
            content: content(&message.parts),
        })
        .collect()
}

#[derive(Serialize)]
struct ClaudeBody<'a> {
    model: &'a str,
    max_tokens: u32,
    messages: Vec<ChatMessage<'a>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    fallbacks: Option<&'static str>,
}

#[derive(Serialize)]
struct OpenaiBody<'a> {
    model: &'a str,
    messages: Vec<ChatMessage<'a>>,
    /// Nothing is kept at the provider (decision 6).
    store: bool,
}

#[derive(Serialize)]
struct GeminiBody<'a> {
    contents: Vec<GeminiContent<'a>>,
}

#[derive(Serialize)]
struct GeminiContent<'a> {
    role: &'static str,
    parts: Vec<GeminiPart<'a>>,
}

#[derive(Serialize)]
struct GeminiPart<'a> {
    text: &'a str,
}

fn to_json(value: &impl Serialize) -> Vec<u8> {
    // Pretty printed: the preview shows exactly these bytes, readably.
    serde_json::to_vec_pretty(value).unwrap_or_default()
}

/// The request for an answer to the conversation's last question.
pub fn answer_request(
    provider: AiProvider,
    origin: &str,
    model: &str,
    conversation: &Conversation,
) -> Built {
    let messages = conversation.messages();
    let fallbacks = provider.fallbacks(model);
    let (url, body) = match provider {
        AiProvider::Claude => (
            format!("{origin}/v1/messages"),
            to_json(&ClaudeBody {
                model,
                max_tokens: CLAUDE_MAX_TOKENS,
                messages: chat_messages(&messages),
                fallbacks: fallbacks.then_some("default"),
            }),
        ),
        AiProvider::Openai => (
            format!("{origin}/v1/chat/completions"),
            to_json(&OpenaiBody {
                model,
                messages: chat_messages(&messages),
                store: false,
            }),
        ),
        AiProvider::Gemini => (
            format!("{origin}/v1beta/models/{model}:generateContent"),
            to_json(&GeminiBody {
                contents: messages
                    .iter()
                    .map(|message| GeminiContent {
                        role: match message.role {
                            AiRole::User => "user",
                            AiRole::Assistant => "model",
                        },
                        parts: message
                            .parts
                            .iter()
                            .map(|text| GeminiPart { text })
                            .collect(),
                    })
                    .collect(),
            }),
        ),
    };
    let mut headers = base_headers(origin, &body, true);
    if provider == AiProvider::Claude {
        headers.push(("anthropic-version", ANTHROPIC_VERSION.to_owned()));
        if fallbacks {
            headers.push(("anthropic-beta", ANTHROPIC_FALLBACK_BETA.to_owned()));
        }
    }
    Built {
        provider,
        kind: AiRequestKind::Answer,
        method: "POST",
        url,
        model: Some(model.to_owned()),
        fallbacks,
        headers,
        body,
        messages,
    }
}

/// The request for the provider's list of models: as many in one answer as
/// the provider gives. Without that Claude names 20 and Gemini 50, and the
/// rest would be missing without a word. OpenAI always names all.
pub fn models_request(provider: AiProvider, origin: &str) -> Built {
    let url = match provider {
        AiProvider::Claude => format!("{origin}/v1/models?limit=1000"),
        AiProvider::Openai => format!("{origin}/v1/models"),
        AiProvider::Gemini => format!("{origin}/v1beta/models?pageSize=1000"),
    };
    let mut headers = base_headers(origin, &[], false);
    if provider == AiProvider::Claude {
        headers.push(("anthropic-version", ANTHROPIC_VERSION.to_owned()));
    }
    Built {
        provider,
        kind: AiRequestKind::Models,
        method: "GET",
        url,
        model: None,
        fallbacks: false,
        headers,
        body: Vec::new(),
        messages: Vec::new(),
    }
}

/// An answer as the provider gave it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Answer {
    pub text: String,
    /// The model that answered, if the provider names it (a fallback model
    /// can differ from the one asked for).
    pub model: Option<String>,
    /// The answer stopped at the length limit.
    pub truncated: bool,
}

/// Why a successful response gives no answer.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NoAnswer {
    /// The model declined the request.
    Refused,
    /// The response does not read as an answer.
    Invalid,
    /// The length limit was reached before the model wrote any text.
    Empty,
}

impl NoAnswer {
    pub const fn code(self) -> ErrorCode {
        match self {
            NoAnswer::Refused => ErrorCode::AiRefused,
            NoAnswer::Invalid => ErrorCode::AiResponseInvalid,
            NoAnswer::Empty => ErrorCode::AiAnswerEmpty,
        }
    }
}

/// Finish reasons of Gemini that mean the model declined.
const GEMINI_REFUSALS: [&str; 7] = [
    "SAFETY",
    "RECITATION",
    "BLOCKLIST",
    "PROHIBITED_CONTENT",
    "SPII",
    "IMAGE_SAFETY",
    "LANGUAGE",
];

/// Reads the answer from the body of a successful response.
pub fn parse_answer(provider: AiProvider, body: &[u8]) -> Result<Answer, NoAnswer> {
    let value: Value = serde_json::from_slice(body).map_err(|_| NoAnswer::Invalid)?;
    let (text, model, truncated) = match provider {
        AiProvider::Claude => {
            let stop = value["stop_reason"].as_str();
            if stop == Some("refusal") {
                return Err(NoAnswer::Refused);
            }
            let blocks = value["content"].as_array().ok_or(NoAnswer::Invalid)?;
            // Only text: thinking and fallback blocks stay out.
            let text: String = blocks
                .iter()
                .filter(|block| block["type"] == "text")
                .filter_map(|block| block["text"].as_str())
                .collect();
            let truncated = matches!(stop, Some("max_tokens" | "model_context_window_exceeded"));
            (text, value["model"].as_str(), truncated)
        }
        AiProvider::Openai => {
            let choice = &value["choices"][0];
            if choice.is_null() {
                return Err(NoAnswer::Invalid);
            }
            let finish = choice["finish_reason"].as_str();
            let refusal = choice["message"]["refusal"].as_str();
            if finish == Some("content_filter") || refusal.is_some_and(|text| !text.is_empty()) {
                return Err(NoAnswer::Refused);
            }
            let text = choice["message"]["content"]
                .as_str()
                .unwrap_or_default()
                .to_owned();
            (text, value["model"].as_str(), finish == Some("length"))
        }
        AiProvider::Gemini => {
            let Some(candidate) = value["candidates"].get(0) else {
                return Err(if value["promptFeedback"]["blockReason"].is_string() {
                    NoAnswer::Refused
                } else {
                    NoAnswer::Invalid
                });
            };
            let finish = candidate["finishReason"].as_str();
            if finish.is_some_and(|reason| GEMINI_REFUSALS.contains(&reason)) {
                return Err(NoAnswer::Refused);
            }
            let text: String = candidate["content"]["parts"]
                .as_array()
                .map(|parts| {
                    parts
                        .iter()
                        // Thought summaries are not part of the answer.
                        .filter(|part| part["thought"] != true)
                        .filter_map(|part| part["text"].as_str())
                        .collect()
                })
                .unwrap_or_default();
            (
                text,
                value["modelVersion"].as_str(),
                finish == Some("MAX_TOKENS"),
            )
        }
    };
    // An empty answer must not become part of the conversation: there is
    // nothing to read, and the providers refuse every later request with it.
    if text.trim().is_empty() {
        return Err(if truncated {
            NoAnswer::Empty
        } else {
            NoAnswer::Invalid
        });
    }
    Ok(Answer {
        text,
        model: model.map(str::to_owned),
        truncated,
    })
}

/// Models of OpenAI that answer no text question: parts of their names …
const OPENAI_OTHER_FAMILIES: [&str; 16] = [
    "embedding",
    "whisper",
    "tts",
    "transcribe",
    "audio",
    "realtime",
    "dall-e",
    "gpt-image",
    "chatgpt-image",
    "sora",
    "moderation",
    "babbage",
    "davinci",
    "turbo-instruct",
    "computer-use",
    "deep-research",
];
/// … and the ones that exist only in another interface of OpenAI, also with
/// a date behind the name.
const OPENAI_OTHER_INTERFACE: [&str; 6] = [
    "o1-pro",
    "o3-pro",
    "gpt-5-pro",
    "gpt-5.5-pro",
    "gpt-5-codex",
    "gpt-5.1-codex-max",
];
/// The same for Gemini: speech, pictures, music, films.
const GEMINI_OTHER_FAMILIES: [&str; 8] = [
    "embedding",
    "-tts",
    "-image",
    "native-audio",
    "imagen",
    "lyria",
    "veo",
    "computer-use",
];

/// Whether `model` certainly answers no text question. A name of no known
/// family stays in the list: it may be the newest model.
fn is_other_model(provider: AiProvider, model: &str) -> bool {
    let has = |families: &[&str]| families.iter().any(|family| model.contains(family));
    match provider {
        AiProvider::Claude => false,
        // A fine-tuned model carries a name of the user's: only what it is
        // made from counts, and that always answers text.
        AiProvider::Openai if model.starts_with("ft:") => false,
        AiProvider::Openai => {
            has(&OPENAI_OTHER_FAMILIES)
                || OPENAI_OTHER_INTERFACE.iter().any(|name| {
                    model
                        .strip_prefix(name)
                        .is_some_and(|rest| rest.chars().all(|c| c.is_ascii_digit() || c == '-'))
                })
        }
        AiProvider::Gemini => has(&GEMINI_OTHER_FAMILIES),
    }
}

/// Reads the names of the models that can answer from the body of a
/// successful response, the newest first where the provider says when
/// (Claude, OpenAI), otherwise by name.
pub fn parse_models(provider: AiProvider, body: &[u8]) -> Result<Vec<String>, NoAnswer> {
    let value: Value = serde_json::from_slice(body).map_err(|_| NoAnswer::Invalid)?;
    let list = match provider {
        AiProvider::Claude | AiProvider::Openai => &value["data"],
        AiProvider::Gemini => &value["models"],
    };
    // Claude gives a time in UTC as text, which sorts as it stands, OpenAI
    // seconds.
    let mut models: Vec<((i64, &str), &str)> = list
        .as_array()
        .ok_or(NoAnswer::Invalid)?
        .iter()
        .filter_map(|model| match provider {
            AiProvider::Claude => Some((
                (0, model["created_at"].as_str().unwrap_or_default()),
                model["id"].as_str()?,
            )),
            AiProvider::Openai => Some((
                (model["created"].as_i64().unwrap_or(0), ""),
                model["id"].as_str()?,
            )),
            AiProvider::Gemini => {
                let name = model["name"].as_str()?;
                model["supportedGenerationMethods"]
                    .as_array()?
                    .iter()
                    .any(|method| method == "generateContent")
                    .then(|| ((0, ""), name.strip_prefix("models/").unwrap_or(name)))
            }
        })
        .filter(|(_, model)| provider.is_model_name(model) && !is_other_model(provider, model))
        .collect();
    models.sort_by(|(a, first), (b, second)| b.cmp(a).then(first.cmp(second)));
    let mut names: Vec<String> = models.iter().map(|(_, name)| (*name).to_owned()).collect();
    names.dedup();
    Ok(names)
}

/// The error for a response with status `status` (not 2xx). It is recognised
/// by the machine-readable fields first; where a provider gives several
/// reasons the same type, by its documented sentence. That sentence is never
/// shown or logged: it can repeat parts of the key or of the request.
pub fn status_error(
    provider: AiProvider,
    kind: AiRequestKind,
    status: u16,
    body: &[u8],
) -> ErrorCode {
    let value: Value = serde_json::from_slice(body).unwrap_or(Value::Null);
    if let Some(code) = known_error(provider, status, &value["error"]) {
        return code;
    }
    match status {
        401 => ErrorCode::AiKeyInvalid,
        402 => ErrorCode::AiNoCredit,
        403 => ErrorCode::AiAccessDenied,
        404 if kind == AiRequestKind::Answer => ErrorCode::AiModelUnknown,
        408 | 504 => ErrorCode::AiTimeout,
        413 => ErrorCode::AiRequestTooLarge,
        429 => ErrorCode::AiLimitReached,
        500..=599 => ErrorCode::AiProviderUnavailable,
        _ => ErrorCode::AiRequestRejected,
    }
}

/// The reasons the status alone does not tell.
fn known_error(provider: AiProvider, status: u16, error: &Value) -> Option<ErrorCode> {
    let message = error["message"].as_str().unwrap_or_default().to_lowercase();
    let says = |part: &str| message.contains(part);
    match provider {
        AiProvider::Claude => {
            // All of them but the billing error are `invalid_request_error`.
            if error["type"] == "billing_error"
                || (status == 400 && says("credit balance is too low"))
                || (status == 400 && says("reached your specified") && says("usage limits"))
            {
                Some(ErrorCode::AiNoCredit)
            } else if status == 400 && says("anthropic-workspace-id") {
                Some(ErrorCode::AiKeyWithoutWorkspace)
            } else if status == 400 && says("must have data retention") {
                Some(ErrorCode::AiRetentionRequired)
            } else if error["type"] == "request_too_large"
                || (status == 400 && says("prompt is too long"))
            {
                Some(ErrorCode::AiRequestTooLarge)
            } else {
                None
            }
        }
        AiProvider::Openai => match error["code"].as_str() {
            Some("insufficient_quota" | "billing_hard_limit_reached") => {
                Some(ErrorCode::AiNoCredit)
            }
            Some("context_length_exceeded") => Some(ErrorCode::AiRequestTooLarge),
            Some("unsupported_country_region_territory") => Some(ErrorCode::AiNotAvailable),
            // "This is not a chat model …", "This model is only supported in
            // v1/responses …"
            _ if says("not a chat model") || says("only supported in v1/responses") => {
                Some(ErrorCode::AiModelUnsuitable)
            }
            _ => None,
        },
        AiProvider::Gemini => {
            let reason = |name: &str| {
                error["details"]
                    .as_array()
                    .is_some_and(|details| details.iter().any(|detail| detail["reason"] == name))
            };
            if reason("API_KEY_INVALID") || (status == 403 && says("reported as leaked")) {
                Some(ErrorCode::AiKeyInvalid)
            } else if status == 400 && error["status"] == "FAILED_PRECONDITION" {
                Some(ErrorCode::AiNotAvailable)
            } else if status == 400 && says("exceeds the maximum number of tokens") {
                Some(ErrorCode::AiRequestTooLarge)
            } else {
                None
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn turn(parts: &[&str]) -> UserTurn {
        UserTurn {
            parts: parts.iter().map(|part| (*part).to_owned()).collect(),
        }
    }

    fn conversation() -> Conversation {
        Conversation {
            earlier: vec![(
                turn(&["Was ist ein Haiku?"]),
                "Ein kurzes Gedicht.".to_owned(),
            )],
            question: turn(&["Markierter Text:\n\nAlte Teiche", "Ist das eins?"]),
        }
    }

    fn header<'a>(headers: &'a [(&'static str, String)], name: &str) -> Option<&'a str> {
        headers
            .iter()
            .find(|(candidate, _)| *candidate == name)
            .map(|(_, value)| value.as_str())
    }

    #[test]
    fn claude_requests_go_to_the_messages_api_with_fallbacks() {
        let built = answer_request(
            AiProvider::Claude,
            AiProvider::Claude.origin(),
            "claude-opus-5-6",
            &conversation(),
        );
        assert_eq!(built.method, "POST");
        assert_eq!(built.url, "https://api.anthropic.com/v1/messages");
        assert!(built.fallbacks);
        let body: Value = serde_json::from_slice(&built.body).unwrap();
        assert_eq!(
            body,
            serde_json::json!({
                "model": "claude-opus-5-6",
                "max_tokens": 16000,
                "messages": [
                    { "role": "user", "content": "Was ist ein Haiku?" },
                    { "role": "assistant", "content": "Ein kurzes Gedicht." },
                    { "role": "user", "content": [
                        { "type": "text", "text": "Markierter Text:\n\nAlte Teiche" },
                        { "type": "text", "text": "Ist das eins?" }
                    ] }
                ],
                "fallbacks": "default"
            })
        );
        // The fields keep their order, and the bytes are what the preview shows.
        let text = String::from_utf8(built.body.clone()).unwrap();
        assert!(text.starts_with("{\n  \"model\": \"claude-opus-5-6\",\n  \"max_tokens\": 16000,"));
        let headers = built.headers_masked();
        let names: Vec<&str> = headers.iter().map(|(name, _)| *name).collect();
        assert_eq!(
            names,
            [
                "host",
                "content-type",
                "content-length",
                "accept",
                "anthropic-version",
                "anthropic-beta",
                "x-api-key"
            ]
        );
        assert_eq!(header(&headers, "host"), Some("api.anthropic.com"));
        assert_eq!(
            header(&headers, "content-length"),
            Some(built.body.len().to_string().as_str())
        );
        assert_eq!(header(&headers, "anthropic-version"), Some("2026-10-21"));
        assert_eq!(header(&headers, "x-api-key"), Some(KEY_MASK));
        assert_eq!(
            header(&built.headers_with_key("sk-1"), "x-api-key"),
            Some("sk-1")
        );
        // No header names the program, its version or the platform.
        assert!(
            headers
                .iter()
                .all(|(name, _)| *name != "user-agent" && !name.starts_with("x-stainless"))
        );
    }

    #[test]
    fn other_claude_models_get_no_fallbacks() {
        let built = answer_request(
            AiProvider::Claude,
            AiProvider::Claude.origin(),
            "claude-haiku-5-5",
            &conversation(),
        );
        assert!(!built.fallbacks);
        let body: Value = serde_json::from_slice(&built.body).unwrap();
        assert!(body.get("fallbacks").is_none());
        assert_eq!(header(&built.headers_masked(), "anthropic-beta"), None);
    }

    #[test]
    fn openai_requests_are_not_stored_and_carry_a_bearer_key() {
        let built = answer_request(
            AiProvider::Openai,
            AiProvider::Openai.origin(),
            "gpt-test",
            &conversation(),
        );
        assert_eq!(built.url, "https://api.openai.com/v1/chat/completions");
        let body: Value = serde_json::from_slice(&built.body).unwrap();
        assert_eq!(body["store"], false);
        assert_eq!(body["model"], "gpt-test");
        assert_eq!(
            body["messages"][1],
            serde_json::json!({ "role": "assistant", "content": "Ein kurzes Gedicht." })
        );
        assert_eq!(body["messages"][2]["content"][1]["text"], "Ist das eins?");
        assert_eq!(
            header(&built.headers_masked(), "authorization"),
            Some("Bearer ••••••••")
        );
        assert_eq!(header(&built.headers_masked(), "anthropic-version"), None);
    }

    #[test]
    fn gemini_requests_name_the_model_in_the_path() {
        let built = answer_request(
            AiProvider::Gemini,
            AiProvider::Gemini.origin(),
            "gemini-test",
            &conversation(),
        );
        assert_eq!(
            built.url,
            "https://generativelanguage.googleapis.com/v1beta/models/gemini-test:generateContent"
        );
        let body: Value = serde_json::from_slice(&built.body).unwrap();
        assert_eq!(
            body["contents"][1],
            serde_json::json!({ "role": "model", "parts": [{ "text": "Ein kurzes Gedicht." }] })
        );
        assert_eq!(
            body["contents"][2]["parts"][0]["text"],
            "Markierter Text:\n\nAlte Teiche"
        );
        assert_eq!(
            header(&built.headers_masked(), "x-goog-api-key"),
            Some(KEY_MASK)
        );
    }

    #[test]
    fn model_lists_are_plain_gets() {
        let built = models_request(AiProvider::Gemini, AiProvider::Gemini.origin());
        assert_eq!(built.method, "GET");
        assert_eq!(
            built.url,
            "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000"
        );
        assert!(built.body.is_empty());
        let names: Vec<&str> = built
            .headers_masked()
            .iter()
            .map(|(name, _)| *name)
            .collect();
        assert_eq!(names, ["host", "accept", "x-goog-api-key"]);
        let claude = models_request(AiProvider::Claude, AiProvider::Claude.origin());
        assert_eq!(claude.url, "https://api.anthropic.com/v1/models?limit=1000");
        assert_eq!(
            header(&claude.headers_masked(), "anthropic-version"),
            Some("2026-10-21")
        );
        assert_eq!(
            models_request(AiProvider::Openai, "http://127.0.0.1:4100").headers_masked()[0],
            ("host", "127.0.0.1:4100".to_owned())
        );
    }

    #[test]
    fn model_names_are_checked_per_provider() {
        assert!(AiProvider::Claude.is_model_name("claude-opus-5-6"));
        assert!(AiProvider::Gemini.is_model_name("gemini-2.5-pro"));
        assert!(AiProvider::Openai.is_model_name("ft:gpt-test:org:x"));
        assert!(!AiProvider::Gemini.is_model_name("a:b"));
        assert!(!AiProvider::Gemini.is_model_name("../x"));
        assert!(!AiProvider::Claude.is_model_name(""));
        assert!(!AiProvider::Claude.is_model_name("a b"));
        assert!(!AiProvider::Claude.is_model_name(&"a".repeat(MAX_MODEL_CHARS + 1)));
    }

    #[test]
    fn claude_answers_keep_only_text() {
        let body = br#"{"model":"claude-opus-4-8","stop_reason":"end_turn","content":[
            {"type":"fallback","from":"claude-opus-5-6"},
            {"type":"thinking","thinking":"","signature":"x"},
            {"type":"text","text":"Ja, "},{"type":"text","text":"ein Haiku."}]}"#;
        assert_eq!(
            parse_answer(AiProvider::Claude, body),
            Ok(Answer {
                text: "Ja, ein Haiku.".to_owned(),
                model: Some("claude-opus-4-8".to_owned()),
                truncated: false,
            })
        );
        let cut = br#"{"stop_reason":"max_tokens","content":[{"type":"text","text":"Ja"}]}"#;
        assert!(parse_answer(AiProvider::Claude, cut).unwrap().truncated);
        let refused = br#"{"stop_reason":"refusal","content":[]}"#;
        assert_eq!(
            parse_answer(AiProvider::Claude, refused),
            Err(NoAnswer::Refused)
        );
        assert_eq!(
            parse_answer(AiProvider::Claude, b"<html>"),
            Err(NoAnswer::Invalid)
        );
        let empty = br#"{"stop_reason":"end_turn","content":[]}"#;
        assert_eq!(
            parse_answer(AiProvider::Claude, empty),
            Err(NoAnswer::Invalid)
        );
    }

    #[test]
    fn an_answer_cut_off_before_any_text_is_no_answer() {
        let claude = br#"{"stop_reason":"max_tokens","content":[{"type":"thinking","thinking":"","signature":"x"}]}"#;
        let blank = br#"{"stop_reason":"max_tokens","content":[{"type":"text","text":"\n\n"}]}"#;
        let openai = br#"{"choices":[{"finish_reason":"length","message":{"content":""}}]}"#;
        let gemini = br#"{"candidates":[{"finishReason":"MAX_TOKENS","content":{"parts":[]}}]}"#;
        for (provider, body) in [
            (AiProvider::Claude, claude.as_slice()),
            (AiProvider::Claude, blank),
            (AiProvider::Openai, openai),
            (AiProvider::Gemini, gemini),
        ] {
            assert_eq!(parse_answer(provider, body), Err(NoAnswer::Empty));
        }
        assert_eq!(NoAnswer::Empty.code(), ErrorCode::AiAnswerEmpty);
    }

    #[test]
    fn openai_answers_report_refusals_and_length() {
        let body = br#"{"model":"gpt-test","choices":[{"finish_reason":"length","message":{"content":"Teil","refusal":null}}]}"#;
        let answer = parse_answer(AiProvider::Openai, body).unwrap();
        assert_eq!(answer.text, "Teil");
        assert!(answer.truncated);
        let refusal = br#"{"choices":[{"finish_reason":"stop","message":{"content":null,"refusal":"Nein."}}]}"#;
        assert_eq!(
            parse_answer(AiProvider::Openai, refusal),
            Err(NoAnswer::Refused)
        );
        let filtered =
            br#"{"choices":[{"finish_reason":"content_filter","message":{"content":""}}]}"#;
        assert_eq!(
            parse_answer(AiProvider::Openai, filtered),
            Err(NoAnswer::Refused)
        );
        assert_eq!(
            parse_answer(AiProvider::Openai, br#"{"choices":[]}"#),
            Err(NoAnswer::Invalid)
        );
    }

    #[test]
    fn gemini_answers_skip_thoughts_and_report_blocks() {
        let body = br#"{"modelVersion":"gemini-test-001","candidates":[{"finishReason":"STOP",
            "content":{"role":"model","parts":[{"text":"Gedanke","thought":true},{"text":"Antwort"}]}}]}"#;
        let answer = parse_answer(AiProvider::Gemini, body).unwrap();
        assert_eq!(answer.text, "Antwort");
        assert_eq!(answer.model.as_deref(), Some("gemini-test-001"));
        let blocked = br#"{"promptFeedback":{"blockReason":"SAFETY"}}"#;
        assert_eq!(
            parse_answer(AiProvider::Gemini, blocked),
            Err(NoAnswer::Refused)
        );
        let safety = br#"{"candidates":[{"finishReason":"SAFETY","content":{"parts":[]}}]}"#;
        assert_eq!(
            parse_answer(AiProvider::Gemini, safety),
            Err(NoAnswer::Refused)
        );
        let cut = br#"{"candidates":[{"finishReason":"MAX_TOKENS","content":{"parts":[{"text":"Teil"}]}}]}"#;
        assert!(parse_answer(AiProvider::Gemini, cut).unwrap().truncated);
    }

    #[test]
    fn model_lists_are_read_sorted_and_filtered() {
        let claude =
            br#"{"data":[{"id":"claude-b"},{"id":"claude-a"},{"id":"bad id"}],"has_more":false}"#;
        assert_eq!(
            parse_models(AiProvider::Claude, claude),
            Ok(vec!["claude-a".to_owned(), "claude-b".to_owned()])
        );
        let gemini = br#"{"models":[
            {"name":"models/gemini-b","supportedGenerationMethods":["generateContent","countTokens"]},
            {"name":"models/embedding-x","supportedGenerationMethods":["embedContent"]}]}"#;
        assert_eq!(
            parse_models(AiProvider::Gemini, gemini),
            Ok(vec!["gemini-b".to_owned()])
        );
        assert_eq!(
            parse_models(AiProvider::Openai, b"{}"),
            Err(NoAnswer::Invalid)
        );
    }

    #[test]
    fn statuses_map_to_understandable_errors() {
        let answer = AiRequestKind::Answer;
        assert_eq!(
            status_error(AiProvider::Claude, answer, 401, b""),
            ErrorCode::AiKeyInvalid
        );
        assert_eq!(
            status_error(AiProvider::Openai, answer, 429, b""),
            ErrorCode::AiLimitReached
        );
        assert_eq!(
            status_error(AiProvider::Gemini, answer, 404, b""),
            ErrorCode::AiModelUnknown
        );
        assert_eq!(
            status_error(AiProvider::Gemini, AiRequestKind::Models, 404, b""),
            ErrorCode::AiRequestRejected
        );
        assert_eq!(
            status_error(AiProvider::Claude, answer, 529, b""),
            ErrorCode::AiProviderUnavailable
        );
        let gemini_key = br#"{"error":{"code":400,"status":"INVALID_ARGUMENT","details":[{"reason":"API_KEY_INVALID"}]}}"#;
        assert_eq!(
            status_error(AiProvider::Gemini, answer, 400, gemini_key),
            ErrorCode::AiKeyInvalid
        );
        let too_long = br#"{"error":{"code":"context_length_exceeded"}}"#;
        assert_eq!(
            status_error(AiProvider::Openai, answer, 400, too_long),
            ErrorCode::AiRequestTooLarge
        );
        assert_eq!(
            status_error(AiProvider::Claude, answer, 400, b"{}"),
            ErrorCode::AiRequestRejected
        );
        assert_eq!(
            status_error(AiProvider::Claude, answer, 302, b""),
            ErrorCode::AiRequestRejected
        );
    }

    #[test]
    fn everyday_refusals_are_told_apart() {
        use ErrorCode::*;
        let claude = |status, kind: &str, message: &str| {
            let body = serde_json::json!({
                "type": "error", "error": { "type": kind, "message": message },
            });
            (AiProvider::Claude, status, body)
        };
        let invalid = "invalid_request_error";
        let cases = [
            (
                claude(
                    400,
                    invalid,
                    "Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.",
                ),
                AiNoCredit,
            ),
            (claude(402, "billing_error", "x"), AiNoCredit),
            (
                claude(
                    400,
                    invalid,
                    "You have reached your specified API usage limits. You will regain access on 2027-01-01 at 00:00 UTC.",
                ),
                AiNoCredit,
            ),
            (
                claude(
                    400,
                    invalid,
                    "This API key is not scoped to a workspace, so this request must include the anthropic-workspace-id header with the ID of the workspace to use.",
                ),
                AiKeyWithoutWorkspace,
            ),
            (
                claude(
                    400,
                    invalid,
                    "prompt is too long: 1204334 tokens > 1000000 maximum",
                ),
                AiRequestTooLarge,
            ),
            (
                claude(
                    400,
                    invalid,
                    "In order to access this model, your organization or workspace must have data retention enabled.",
                ),
                AiRetentionRequired,
            ),
            (
                claude(
                    400,
                    invalid,
                    "messages: text content blocks must be non-empty",
                ),
                AiRequestRejected,
            ),
            (
                (
                    AiProvider::Openai,
                    429,
                    serde_json::json!({ "error": { "code": "insufficient_quota", "type": "insufficient_quota" } }),
                ),
                AiNoCredit,
            ),
            (
                (
                    AiProvider::Openai,
                    429,
                    serde_json::json!({ "error": { "code": "rate_limit_exceeded" } }),
                ),
                AiLimitReached,
            ),
            (
                (
                    AiProvider::Openai,
                    403,
                    serde_json::json!({ "error": { "code": "unsupported_country_region_territory" } }),
                ),
                AiNotAvailable,
            ),
            (
                (
                    AiProvider::Gemini,
                    400,
                    serde_json::json!({ "error": { "status": "FAILED_PRECONDITION", "message": "User location is not supported for the API use." } }),
                ),
                AiNotAvailable,
            ),
            (
                (
                    AiProvider::Gemini,
                    403,
                    serde_json::json!({ "error": { "status": "PERMISSION_DENIED", "message": "Your API key was reported as leaked. Please use another API key." } }),
                ),
                AiKeyInvalid,
            ),
            (
                (
                    AiProvider::Gemini,
                    400,
                    serde_json::json!({ "error": { "status": "INVALID_ARGUMENT", "message": "The input token count (1200000) exceeds the maximum number of tokens allowed (1048576)." } }),
                ),
                AiRequestTooLarge,
            ),
            (
                (
                    AiProvider::Gemini,
                    504,
                    serde_json::json!({ "error": { "status": "DEADLINE_EXCEEDED" } }),
                ),
                AiTimeout,
            ),
        ];
        for ((provider, status, body), expected) in cases {
            let body = serde_json::to_vec(&body).unwrap();
            assert_eq!(
                status_error(provider, AiRequestKind::Answer, status, &body),
                expected,
                "{}",
                String::from_utf8_lossy(&body)
            );
        }
    }

    #[test]
    fn model_lists_start_with_the_newest() {
        let claude = br#"{"data":[
            {"id":"claude-old","created_at":"2025-02-19T00:00:00Z"},
            {"id":"claude-undated"},
            {"id":"claude-new","created_at":"2026-10-21T00:00:00Z"}],"has_more":false}"#;
        assert_eq!(
            parse_models(AiProvider::Claude, claude).unwrap(),
            ["claude-new", "claude-old", "claude-undated"]
        );
        let openai = br#"{"data":[{"id":"gpt-a","created":100},{"id":"gpt-c","created":300},{"id":"gpt-b","created":300}]}"#;
        assert_eq!(
            parse_models(AiProvider::Openai, openai).unwrap(),
            ["gpt-b", "gpt-c", "gpt-a"]
        );
    }

    #[test]
    fn model_lists_leave_out_what_answers_no_text() {
        let list = |provider: AiProvider, names: &[&str]| {
            let body = if provider == AiProvider::Gemini {
                serde_json::json!({ "models": names.iter().map(|name| serde_json::json!({
                    "name": format!("models/{name}"),
                    "supportedGenerationMethods": ["generateContent"],
                })).collect::<Vec<_>>() })
            } else {
                serde_json::json!({ "data": names.iter().map(|name| serde_json::json!({ "id": name })).collect::<Vec<_>>() })
            };
            parse_models(provider, &serde_json::to_vec(&body).unwrap()).unwrap()
        };
        let other = [
            "babbage-002",
            "chatgpt-image-latest",
            "computer-use-preview",
            "dall-e-3",
            "davinci-002",
            "gpt-3.5-turbo-instruct",
            "gpt-4o-audio-preview",
            "gpt-4o-mini-transcribe",
            "gpt-4o-mini-tts",
            "gpt-4o-realtime-preview",
            "gpt-5-codex",
            "gpt-5-pro",
            "gpt-5-pro-2025-10-06",
            "gpt-5.5-pro",
            "gpt-audio-mini",
            "gpt-image-2",
            "gpt-realtime",
            "o1-pro",
            "o3-deep-research",
            "omni-moderation-latest",
            "sora-2",
            "text-embedding-3-large",
            "tts-1-hd",
            "whisper-1",
        ];
        assert_eq!(list(AiProvider::Openai, &other), Vec::<String>::new());
        // Everything else stays, above all names nobody knows yet.
        let chat = [
            "chatgpt-9",
            "ft:gpt-4o:firma:whisper-texte:1",
            "gpt-5.2-pro",
            "gpt-6.2-sol",
            "gpt-7-pro",
            "o9",
            "zeta-1",
        ];
        assert_eq!(list(AiProvider::Openai, &chat), chat);
        let other = [
            "gemini-3-pro-image",
            "gemini-3.1-flash-tts-preview",
            "gemini-embedding-2",
            "imagen-4.0-generate-001",
            "lyria-3-clip-preview",
            "veo-3.1-generate-preview",
        ];
        assert_eq!(list(AiProvider::Gemini, &other), Vec::<String>::new());
        let text = [
            "gemini-3.8-flash",
            "gemini-flash-lite-latest",
            "gemma-4-31b-it",
            "neu-1",
        ];
        assert_eq!(list(AiProvider::Gemini, &text), text);
    }

    #[test]
    fn a_model_of_another_interface_is_named_as_such() {
        for message in [
            "This is not a chat model and thus not supported in the v1/chat/completions endpoint. Did you mean to use v1/completions?",
            "This model is only supported in v1/responses and not in v1/chat/completions.",
        ] {
            let body = serde_json::json!({ "error": { "message": message, "type": "invalid_request_error", "param": "model" } });
            assert_eq!(
                status_error(
                    AiProvider::Openai,
                    AiRequestKind::Answer,
                    404,
                    &serde_json::to_vec(&body).unwrap()
                ),
                ErrorCode::AiModelUnsuitable
            );
        }
    }
}
