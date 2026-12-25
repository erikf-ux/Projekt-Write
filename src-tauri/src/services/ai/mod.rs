//! The AI assistant (Phase 23, ADR 0045): questions to Claude (Anthropic),
//! ChatGPT (OpenAI) or Gemini (Google). Off by default; the user brings an
//! own key, kept in the key store of the system; every request is shown
//! before it is sent and needs a consent.
//!
//! * The settings (`ai` in `settings.json`, bound to this computer) hold the
//!   switch, the provider and a model per provider, never a key.
//! * While the switch is off, every command but those of the settings fails
//!   with `AI_DISABLED`.
//! * [`AiService::prepare`] builds the request completely and keeps it under
//!   a random one-time token for at most ten minutes; [`AiService::send`]
//!   sends exactly those bytes, with the key read from the key store just
//!   for that.
//! * The conversation is not kept here: the frontend holds it in memory and
//!   hands it over with each question.
//! * The log names provider, kind of request, HTTP status and duration only.

mod keys;
mod provider;
mod transport;

pub use keys::{KeyStore, KeyStoreError, MemoryKeyStore, SystemKeyStore};
pub use provider::{AiMessage, AiProvider, AiRequestKind, AiRole};

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use ts_rs::TS;

use crate::error::{CommandError, ErrorCode};
use crate::services::locale::Locale;
use crate::services::session::lock;
use crate::services::settings::app::{AppSettingsError, AppSettingsStore};
use provider::{Built, Conversation, UserTurn};

/// Key of the settings in `settings.json`.
pub const SETTINGS_KEY: &str = "ai";
/// How long a prepared request waits for the consent.
pub const TOKEN_LIFETIME: Duration = Duration::from_secs(10 * 60);
/// Prepared requests kept at once; the oldest goes first.
const MAX_PENDING: usize = 8;
/// Longest question, in characters.
pub const MAX_QUESTION_CHARS: usize = 20_000;
/// Longest attached text, in characters.
pub const MAX_ATTACHMENT_CHARS: usize = 200_000;
/// Longest earlier answer handed back, in characters.
pub const MAX_ANSWER_CHARS: usize = transport::MAX_RESPONSE_BYTES;
/// Most earlier questions of a conversation.
pub const MAX_EXCHANGES: usize = 200;
/// Most characters of a conversation sent at once.
pub const MAX_CONVERSATION_CHARS: usize = 1_000_000;
/// Longest key accepted.
pub const MAX_KEY_CHARS: usize = 512;

/// The settings of the assistant.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export)]
pub struct AiSettings {
    /// "Cloud-KI erlauben" (decision 1); off by default.
    pub enabled: bool,
    /// The provider new questions go to.
    pub provider: AiProvider,
    /// The chosen model per provider.
    pub models: AiModels,
}

/// A model per provider; `null` stands for the preset (Claude) or none.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export)]
pub struct AiModels {
    pub claude: Option<String>,
    pub openai: Option<String>,
    pub gemini: Option<String>,
}

impl AiModels {
    pub fn get(&self, provider: AiProvider) -> Option<&str> {
        match provider {
            AiProvider::Claude => self.claude.as_deref(),
            AiProvider::Openai => self.openai.as_deref(),
            AiProvider::Gemini => self.gemini.as_deref(),
        }
    }
}

impl Default for AiSettings {
    fn default() -> Self {
        Self {
            enabled: false,
            provider: AiProvider::Claude,
            models: AiModels::default(),
        }
    }
}

impl AiSettings {
    pub fn validate(&self) -> Result<(), CommandError> {
        for provider in AiProvider::ALL {
            if let Some(model) = self.models.get(provider)
                && !provider.is_model_name(model)
            {
                return Err(CommandError::invalid_input("models", "invalid model name")
                    .with_detail("provider", provider.id()));
            }
        }
        Ok(())
    }

    /// The model a question to `provider` goes to.
    pub fn model(&self, provider: AiProvider) -> Option<String> {
        self.models
            .get(provider)
            .or(provider.default_model())
            .map(str::to_owned)
    }

    /// The stored settings; anything that does not read gets the defaults
    /// (the switch off).
    fn from_value(value: Option<&Value>) -> Self {
        value
            .and_then(|value| serde_json::from_value::<AiSettings>(value.clone()).ok())
            .filter(|settings| settings.validate().is_ok())
            .unwrap_or_default()
    }
}

/// What text goes along with a question.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum AiAttachmentKind {
    /// The selected text.
    Selection,
    /// The active document.
    Document,
}

/// Text sent along with a question, only if the user chose it for this
/// question (decision 5).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export)]
pub struct AiAttachment {
    pub kind: AiAttachmentKind,
    pub text: String,
}

/// A question as the user asked it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export)]
pub struct AiQuestion {
    pub text: String,
    pub attachment: Option<AiAttachment>,
}

/// An earlier question of the conversation with its answer.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export)]
pub struct AiExchange {
    pub question: AiQuestion,
    pub answer: String,
}

fn chars(text: &str) -> usize {
    text.chars().count()
}

impl AiQuestion {
    /// Checks the limits of decision 12.
    pub fn validate(&self) -> Result<(), CommandError> {
        if self.text.trim().is_empty() {
            return Err(CommandError::invalid_input("question", "empty"));
        }
        if chars(&self.text) > MAX_QUESTION_CHARS {
            return Err(CommandError::invalid_input("question", "too long"));
        }
        if let Some(attachment) = &self.attachment {
            if attachment.text.is_empty() {
                return Err(CommandError::invalid_input("attachment", "empty"));
            }
            if chars(&attachment.text) > MAX_ATTACHMENT_CHARS {
                return Err(CommandError::invalid_input("attachment", "too long"));
            }
        }
        Ok(())
    }

    fn size(&self) -> usize {
        chars(&self.text) + self.attachment.as_ref().map_or(0, |a| chars(&a.text))
    }

    /// The question as sent: the attached text with its label first.
    fn turn(&self, locale: Locale) -> UserTurn {
        let mut parts = Vec::with_capacity(2);
        if let Some(attachment) = &self.attachment {
            let key = match attachment.kind {
                AiAttachmentKind::Selection => "ai.request.selection",
                AiAttachmentKind::Document => "ai.request.document",
            };
            let label = crate::services::ui::menu::text(locale, key);
            parts.push(format!("{label}\n\n{}", attachment.text));
        }
        parts.push(self.text.clone());
        UserTurn { parts }
    }
}

/// Request of `ai_prepare`.
#[derive(Debug, Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export)]
pub struct AiPrepareRequest {
    /// The conversation so far, oldest first.
    pub history: Vec<AiExchange>,
    pub question: AiQuestion,
}

impl AiPrepareRequest {
    pub fn validate(&self) -> Result<(), CommandError> {
        if self.history.len() > MAX_EXCHANGES {
            return Err(CommandError::new(ErrorCode::AiConversationTooLong));
        }
        for exchange in &self.history {
            exchange.question.validate()?;
            if chars(&exchange.answer) > MAX_ANSWER_CHARS {
                return Err(CommandError::invalid_input("answer", "too long"));
            }
        }
        self.question.validate()
    }

    fn conversation(&self, locale: Locale) -> Result<Conversation, CommandError> {
        let size = self.question.size()
            + self
                .history
                .iter()
                .map(|exchange| exchange.question.size() + chars(&exchange.answer))
                .sum::<usize>();
        if size > MAX_CONVERSATION_CHARS {
            return Err(CommandError::new(ErrorCode::AiConversationTooLong));
        }
        Ok(Conversation {
            earlier: self
                .history
                .iter()
                .map(|exchange| (exchange.question.turn(locale), exchange.answer.clone()))
                .collect(),
            question: self.question.turn(locale),
        })
    }
}

/// Whether the key store can be used.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum AiKeyStoreState {
    Available,
    /// The system has no key store: the assistant cannot be used.
    Unavailable,
    /// The key store refused (locked, access denied …).
    Failed,
}

/// Which keys are saved; never the keys themselves.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct AiKeyStatus {
    pub store: AiKeyStoreState,
    /// Providers with a saved key.
    pub saved: Vec<AiProvider>,
}

/// One header of a preview.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct AiHeader {
    pub name: String,
    /// The value as sent; the key is masked.
    pub value: String,
}

/// What a request sends, before the consent (decision 4).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct AiPreview {
    /// One-time token for `ai_send` or `ai_discard`.
    pub token: String,
    pub provider: AiProvider,
    pub kind: AiRequestKind,
    pub method: String,
    pub url: String,
    pub model: Option<String>,
    /// Whether the request asks for the provider's fallback models.
    pub fallbacks: bool,
    /// The messages sent, readable.
    pub messages: Vec<AiMessage>,
    /// Every header sent, in order.
    pub headers: Vec<AiHeader>,
    /// The body exactly as sent (JSON; empty for a model list).
    pub body: String,
    pub expires_in_seconds: u32,
}

/// The result of a sent request.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(tag = "kind", rename_all = "camelCase")]
#[ts(export)]
pub enum AiResult {
    Answer {
        text: String,
        /// The model that answered, if the provider names it.
        model: Option<String>,
        /// The answer stopped at the length limit.
        truncated: bool,
    },
    Models {
        provider: AiProvider,
        models: Vec<String>,
    },
}

/// Where requests go: the providers' own addresses. Tests and e2e builds
/// can name a local test server instead (decision 11); release builds have
/// no such field.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Origins {
    #[cfg(any(test, feature = "e2e"))]
    test_server: Option<String>,
}

impl Origins {
    /// The providers' addresses.
    pub fn providers() -> Self {
        Self::default()
    }

    /// Every provider at `origin`, a local test server (`http://127.0.0.1:…`).
    #[cfg(any(test, feature = "e2e"))]
    pub fn test_server(origin: &str) -> Option<Self> {
        let port = origin.strip_prefix("http://127.0.0.1:")?;
        (!port.is_empty() && port.len() <= 5 && port.bytes().all(|b| b.is_ascii_digit())).then(
            || Self {
                test_server: Some(origin.to_owned()),
            },
        )
    }

    fn of(&self, provider: AiProvider) -> &str {
        #[cfg(any(test, feature = "e2e"))]
        if let Some(origin) = &self.test_server {
            return origin;
        }
        provider.origin()
    }

    fn is_test_server(&self) -> bool {
        #[cfg(any(test, feature = "e2e"))]
        let redirected = self.test_server.is_some();
        #[cfg(not(any(test, feature = "e2e")))]
        let redirected = false;
        redirected
    }
}

struct Pending {
    token: String,
    built: Built,
    created: Instant,
}

struct Running {
    id: u64,
    abort: Option<tokio::task::AbortHandle>,
    cancelled: bool,
}

pub struct AiService {
    settings: Arc<Mutex<AppSettingsStore>>,
    keys: Arc<dyn KeyStore>,
    origins: Origins,
    token_lifetime: Duration,
    pending: Mutex<Vec<Pending>>,
    running: Mutex<Option<Running>>,
    client: Mutex<Option<reqwest::Client>>,
    next_id: AtomicU64,
}

fn settings_error(error: AppSettingsError) -> CommandError {
    match error {
        AppSettingsError::ReadOnly => CommandError::new(ErrorCode::SettingsReadOnly),
        AppSettingsError::Io(error) => {
            log::error!("ai settings not saved: {error}");
            CommandError::new(ErrorCode::SettingsNotSaved)
        }
    }
}

fn key_error(error: KeyStoreError) -> CommandError {
    CommandError::new(match error {
        KeyStoreError::Unavailable => ErrorCode::AiKeyStoreUnavailable,
        KeyStoreError::Failed => ErrorCode::AiKeyStoreFailed,
    })
}

fn failure_error(failure: transport::Failure) -> CommandError {
    CommandError::new(match failure {
        transport::Failure::Connection | transport::Failure::Setup => ErrorCode::AiConnectionFailed,
        transport::Failure::Timeout => ErrorCode::AiTimeout,
        transport::Failure::TooLarge => ErrorCode::AiResponseTooLarge,
    })
}

/// Runs `work` (calls of the key store) off the async threads.
async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> T + Send + 'static,
) -> Result<T, CommandError> {
    tokio::task::spawn_blocking(work).await.map_err(|error| {
        log::error!("ai: key store task failed: {error}");
        CommandError::new(ErrorCode::Internal)
    })
}

/// Clears the running request when `send` ends, however it ends.
struct RunningGuard<'a> {
    service: &'a AiService,
    id: u64,
}

impl Drop for RunningGuard<'_> {
    fn drop(&mut self) {
        let mut running = lock(&self.service.running);
        if running.as_ref().is_some_and(|r| r.id == self.id) {
            *running = None;
        }
    }
}

impl AiService {
    pub fn new(
        settings: Arc<Mutex<AppSettingsStore>>,
        keys: Arc<dyn KeyStore>,
        origins: Origins,
    ) -> Self {
        Self {
            settings,
            keys,
            origins,
            token_lifetime: TOKEN_LIFETIME,
            pending: Mutex::new(Vec::new()),
            running: Mutex::new(None),
            client: Mutex::new(None),
            next_id: AtomicU64::new(1),
        }
    }

    /// The service of the app: the key store of the system and the
    /// providers' addresses. E2E builds use the keys in memory with
    /// `PW_E2E_KEY_STORE=memory` (`none`: no key store) and the test server
    /// of `PW_E2E_AI_ENDPOINT`.
    pub fn for_app(settings: Arc<Mutex<AppSettingsStore>>) -> Self {
        #[cfg(feature = "e2e")]
        {
            let keys: Arc<dyn KeyStore> = match std::env::var("PW_E2E_KEY_STORE").as_deref() {
                Ok("memory") => Arc::new(MemoryKeyStore::new(true)),
                Ok("none") => Arc::new(MemoryKeyStore::new(false)),
                _ => Arc::new(SystemKeyStore),
            };
            let origins = std::env::var("PW_E2E_AI_ENDPOINT")
                .ok()
                .and_then(|origin| Origins::test_server(&origin))
                .unwrap_or_default();
            Self::new(settings, keys, origins)
        }
        #[cfg(not(feature = "e2e"))]
        Self::new(settings, Arc::new(SystemKeyStore), Origins::providers())
    }

    pub fn settings(&self) -> AiSettings {
        AiSettings::from_value(lock(&self.settings).get().other.get(SETTINGS_KEY))
    }

    pub fn enabled(&self) -> bool {
        self.settings().enabled
    }

    fn require_enabled(&self) -> Result<AiSettings, CommandError> {
        let settings = self.settings();
        if settings.enabled {
            Ok(settings)
        } else {
            Err(CommandError::new(ErrorCode::AiDisabled))
        }
    }

    /// Saves the settings (already validated). Switching off drops prepared
    /// requests and stops a running one.
    pub fn set_settings(&self, next: AiSettings) -> Result<AiSettings, CommandError> {
        let value = serde_json::to_value(&next).map_err(|error| {
            log::error!("ai settings not serialized: {error}");
            CommandError::new(ErrorCode::Internal)
        })?;
        let was_enabled = self.enabled();
        lock(&self.settings)
            .update(|settings| {
                settings.other.insert(SETTINGS_KEY.to_owned(), value);
            })
            .map_err(settings_error)?;
        if was_enabled != next.enabled {
            log::info!(
                "ai assistant {}",
                if next.enabled {
                    "allowed"
                } else {
                    "switched off"
                }
            );
        }
        if !next.enabled {
            lock(&self.pending).clear();
            self.cancel();
        }
        Ok(next)
    }

    /// Whether there is a key store and which keys it holds.
    pub async fn key_status(&self) -> Result<AiKeyStatus, CommandError> {
        self.require_enabled()?;
        let keys = Arc::clone(&self.keys);
        blocking(move || {
            let state = |error| match error {
                KeyStoreError::Unavailable => AiKeyStoreState::Unavailable,
                KeyStoreError::Failed => AiKeyStoreState::Failed,
            };
            if let Err(error) = keys.check() {
                return AiKeyStatus {
                    store: state(error),
                    saved: Vec::new(),
                };
            }
            let mut saved = Vec::new();
            for provider in AiProvider::ALL {
                match keys.has(provider) {
                    Ok(true) => saved.push(provider),
                    Ok(false) => {}
                    Err(error) => {
                        return AiKeyStatus {
                            store: state(error),
                            saved,
                        };
                    }
                }
            }
            AiKeyStatus {
                store: AiKeyStoreState::Available,
                saved,
            }
        })
        .await
    }

    /// Saves the key of `provider` in the key store (already validated).
    pub async fn set_key(
        &self,
        provider: AiProvider,
        key: String,
    ) -> Result<AiKeyStatus, CommandError> {
        self.require_enabled()?;
        let keys = Arc::clone(&self.keys);
        blocking(move || keys.check().and_then(|()| keys.set(provider, &key)))
            .await?
            .map_err(key_error)?;
        log::info!("ai: key of {} saved in the key store", provider.id());
        self.key_status().await
    }

    /// Removes the key of `provider` from the key store.
    pub async fn delete_key(&self, provider: AiProvider) -> Result<AiKeyStatus, CommandError> {
        self.require_enabled()?;
        let keys = Arc::clone(&self.keys);
        blocking(move || keys.check().and_then(|()| keys.delete(provider)))
            .await?
            .map_err(key_error)?;
        log::info!("ai: key of {} removed from the key store", provider.id());
        self.key_status().await
    }

    async fn require_key(&self, provider: AiProvider) -> Result<(), CommandError> {
        let keys = Arc::clone(&self.keys);
        let saved = blocking(move || keys.check().and_then(|()| keys.has(provider)))
            .await?
            .map_err(key_error)?;
        if saved {
            Ok(())
        } else {
            Err(CommandError::new(ErrorCode::AiKeyMissing).with_detail("provider", provider.id()))
        }
    }

    /// The preview of a question to the provider of the settings.
    pub async fn prepare(
        &self,
        request: &AiPrepareRequest,
        locale: Locale,
    ) -> Result<AiPreview, CommandError> {
        let settings = self.require_enabled()?;
        let provider = settings.provider;
        let model = settings.model(provider).ok_or_else(|| {
            CommandError::new(ErrorCode::AiModelMissing).with_detail("provider", provider.id())
        })?;
        let conversation = request.conversation(locale)?;
        self.require_key(provider).await?;
        let built =
            provider::answer_request(provider, self.origins.of(provider), &model, &conversation);
        Ok(self.keep(built))
    }

    /// The preview of a request for the model list of `provider`: it sends
    /// only the key.
    pub async fn prepare_models(&self, provider: AiProvider) -> Result<AiPreview, CommandError> {
        self.require_enabled()?;
        self.require_key(provider).await?;
        Ok(self.keep(provider::models_request(
            provider,
            self.origins.of(provider),
        )))
    }

    fn keep(&self, built: Built) -> AiPreview {
        let token = uuid::Uuid::new_v4().simple().to_string();
        let preview = AiPreview {
            token: token.clone(),
            provider: built.provider,
            kind: built.kind,
            method: built.method.to_owned(),
            url: built.url.clone(),
            model: built.model.clone(),
            fallbacks: built.fallbacks,
            messages: built.messages.clone(),
            headers: built
                .headers_masked()
                .into_iter()
                .map(|(name, value)| AiHeader {
                    name: name.to_owned(),
                    value,
                })
                .collect(),
            body: String::from_utf8_lossy(&built.body).into_owned(),
            expires_in_seconds: u32::try_from(self.token_lifetime.as_secs()).unwrap_or(u32::MAX),
        };
        let mut pending = lock(&self.pending);
        let lifetime = self.token_lifetime;
        pending.retain(|entry| entry.created.elapsed() < lifetime);
        if pending.len() >= MAX_PENDING {
            pending.remove(0);
        }
        pending.push(Pending {
            token,
            built,
            created: Instant::now(),
        });
        preview
    }

    /// Takes the prepared request of `token`: once, and only in time.
    fn take(&self, token: &str) -> Option<Built> {
        let mut pending = lock(&self.pending);
        let index = pending.iter().position(|entry| entry.token == token)?;
        let entry = pending.remove(index);
        (entry.created.elapsed() < self.token_lifetime).then_some(entry.built)
    }

    /// Drops a prepared request (the preview was closed without sending).
    pub fn discard(&self, token: &str) -> Result<(), CommandError> {
        self.require_enabled()?;
        lock(&self.pending).retain(|entry| entry.token != token);
        Ok(())
    }

    /// Stops the running request; `false` if none runs.
    pub fn cancel(&self) -> bool {
        match lock(&self.running).as_mut() {
            Some(running) => {
                running.cancelled = true;
                if let Some(abort) = &running.abort {
                    abort.abort();
                }
                true
            }
            None => false,
        }
    }

    /// Whether a request is on its way.
    pub fn is_running(&self) -> bool {
        lock(&self.running).is_some()
    }

    fn client(&self) -> Result<reqwest::Client, CommandError> {
        let mut client = lock(&self.client);
        if let Some(client) = client.as_ref() {
            return Ok(client.clone());
        }
        let built = transport::client(self.origins.is_test_server()).map_err(failure_error)?;
        *client = Some(built.clone());
        Ok(built)
    }

    /// Sends the prepared request of `token`, exactly as previewed. No
    /// retries (decision 8): a failure needs a new preview.
    pub async fn send(&self, token: &str) -> Result<AiResult, CommandError> {
        self.require_enabled()?;
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        {
            let mut running = lock(&self.running);
            if running.is_some() {
                return Err(CommandError::new(ErrorCode::AiBusy));
            }
            *running = Some(Running {
                id,
                abort: None,
                cancelled: false,
            });
        }
        let _guard = RunningGuard { service: self, id };
        let built = self
            .take(token)
            .ok_or_else(|| CommandError::new(ErrorCode::AiRequestExpired))?;
        let provider = built.provider;
        let kind = built.kind;
        let client = self.client()?;
        let keys = Arc::clone(&self.keys);
        let key = blocking(move || keys.check().and_then(|()| keys.get(provider)))
            .await?
            .map_err(key_error)?
            .ok_or_else(|| {
                CommandError::new(ErrorCode::AiKeyMissing).with_detail("provider", provider.id())
            })?;
        let started = Instant::now();
        let request = built.clone();
        let task = {
            let mut running = lock(&self.running);
            let mut running = running.as_mut().filter(|running| running.id == id);
            // Cancelled while the key was read: nothing leaves the device.
            if running.as_ref().is_some_and(|running| running.cancelled) {
                return Err(CommandError::new(ErrorCode::AiCancelled));
            }
            let task = tokio::spawn(async move { transport::send(&client, &request, &key).await });
            if let Some(running) = running.as_mut() {
                running.abort = Some(task.abort_handle());
            }
            task
        };
        let outcome = task.await;
        let elapsed = started.elapsed().as_millis();
        let response = match outcome {
            Ok(Ok(response)) => response,
            Ok(Err(failure)) => {
                log::info!(
                    "ai {} {}: {} after {elapsed} ms",
                    provider.id(),
                    kind.id(),
                    failure.id()
                );
                return Err(failure_error(failure));
            }
            Err(error) if error.is_cancelled() => {
                log::info!(
                    "ai {} {}: cancelled after {elapsed} ms",
                    provider.id(),
                    kind.id()
                );
                return Err(CommandError::new(ErrorCode::AiCancelled));
            }
            Err(error) => {
                log::error!("ai {} {}: task failed: {error}", provider.id(), kind.id());
                return Err(CommandError::new(ErrorCode::Internal));
            }
        };
        log::info!(
            "ai {} {}: status {} in {elapsed} ms",
            provider.id(),
            kind.id(),
            response.status
        );
        if !(200..300).contains(&response.status) {
            let code = provider::status_error(provider, kind, response.status, &response.body);
            return Err(CommandError::new(code).with_detail("status", response.status.to_string()));
        }
        match kind {
            AiRequestKind::Answer => provider::parse_answer(provider, &response.body)
                .map(|answer| AiResult::Answer {
                    text: answer.text,
                    model: answer.model,
                    truncated: answer.truncated,
                })
                .map_err(|reason| CommandError::new(reason.code())),
            AiRequestKind::Models => provider::parse_models(provider, &response.body)
                .map(|models| AiResult::Models { provider, models })
                .map_err(|reason| CommandError::new(reason.code())),
        }
    }
}

/// Whether `key` can be a key: printable ASCII without spaces.
pub fn is_key(key: &str) -> bool {
    !key.is_empty() && key.len() <= MAX_KEY_CHARS && key.bytes().all(|b| b.is_ascii_graphic())
}

#[cfg(test)]
mod tests;
