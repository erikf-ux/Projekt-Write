//! Commands of the AI assistant (Phase 23, ADR 0045). While the cloud AI is
//! switched off, every command but those of its settings fails with
//! `AI_DISABLED`.

use serde::Deserialize;
use tauri::{AppHandle, Runtime, State};
use ts_rs::TS;

use crate::commands::input::{EmptyRequest, Input, Validate};
use crate::commands::ui::refresh_menu;
use crate::error::CommandError;
use crate::services::ai::{
    self, AiKeyStatus, AiPrepareRequest, AiPreview, AiProvider, AiResult, AiSettings,
};
use crate::state::AppState;

/// Request of `ai_settings_set`.
#[derive(Debug, Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export)]
pub struct AiSettingsRequest {
    /// All settings of the assistant; they replace the current ones.
    pub settings: AiSettings,
}

impl Validate for AiSettingsRequest {
    fn validate(&self) -> Result<(), CommandError> {
        self.settings.validate()
    }
}

/// Request of `ai_key_set`.
#[derive(Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export)]
pub struct AiKeyRequest {
    pub provider: AiProvider,
    /// The key; it goes into the key store of the system only.
    pub key: String,
}

impl std::fmt::Debug for AiKeyRequest {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter
            .debug_struct("AiKeyRequest")
            .field("provider", &self.provider)
            .field("key", &"<hidden>")
            .finish()
    }
}

impl Validate for AiKeyRequest {
    fn validate(&self) -> Result<(), CommandError> {
        if ai::is_key(&self.key) {
            Ok(())
        } else {
            Err(CommandError::invalid_input("key", "invalid"))
        }
    }
}

/// Request of `ai_key_delete` and `ai_prepare_models`.
#[derive(Debug, Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export)]
pub struct AiProviderRequest {
    pub provider: AiProvider,
}

impl Validate for AiProviderRequest {
    fn validate(&self) -> Result<(), CommandError> {
        Ok(())
    }
}

impl Validate for AiPrepareRequest {
    fn validate(&self) -> Result<(), CommandError> {
        AiPrepareRequest::validate(self)
    }
}

/// Request of `ai_send` and `ai_discard`.
#[derive(Debug, Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export)]
pub struct AiTokenRequest {
    /// The token of the preview.
    pub token: String,
}

impl Validate for AiTokenRequest {
    fn validate(&self) -> Result<(), CommandError> {
        if self.token.len() == 32 && self.token.bytes().all(|b| b.is_ascii_hexdigit()) {
            Ok(())
        } else {
            Err(CommandError::invalid_input("token", "invalid"))
        }
    }
}

/// The settings of the assistant.
#[tauri::command]
pub async fn ai_settings_get(
    state: State<'_, AppState>,
    request: Input<EmptyRequest>,
) -> Result<AiSettings, CommandError> {
    let _ = request.into_inner();
    Ok(state.ai.settings())
}

/// Saves the settings of the assistant. Switching it off drops prepared
/// requests and stops a running one; the menu item follows the switch.
#[tauri::command]
pub async fn ai_settings_set<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    request: Input<AiSettingsRequest>,
) -> Result<AiSettings, CommandError> {
    let settings = state.ai.set_settings(request.into_inner().settings)?;
    refresh_menu(&app, &state);
    Ok(settings)
}

/// Whether there is a key store and for which providers it holds a key.
#[tauri::command]
pub async fn ai_key_status(
    state: State<'_, AppState>,
    request: Input<EmptyRequest>,
) -> Result<AiKeyStatus, CommandError> {
    let _ = request.into_inner();
    state.ai.key_status().await
}

/// Saves the key of a provider in the key store of the system.
#[tauri::command]
pub async fn ai_key_set(
    state: State<'_, AppState>,
    request: Input<AiKeyRequest>,
) -> Result<AiKeyStatus, CommandError> {
    let request = request.into_inner();
    state.ai.set_key(request.provider, request.key).await
}

/// Removes the key of a provider from the key store.
#[tauri::command]
pub async fn ai_key_delete(
    state: State<'_, AppState>,
    request: Input<AiProviderRequest>,
) -> Result<AiKeyStatus, CommandError> {
    state.ai.delete_key(request.into_inner().provider).await
}

/// Builds a question to the provider of the settings and returns its
/// preview; nothing is sent.
#[tauri::command]
pub async fn ai_prepare(
    state: State<'_, AppState>,
    request: Input<AiPrepareRequest>,
) -> Result<AiPreview, CommandError> {
    let request = request.into_inner();
    state.ai.prepare(&request, state.ui.locale()).await
}

/// Builds the request for the model list of a provider and returns its
/// preview; nothing is sent.
#[tauri::command]
pub async fn ai_prepare_models(
    state: State<'_, AppState>,
    request: Input<AiProviderRequest>,
) -> Result<AiPreview, CommandError> {
    state.ai.prepare_models(request.into_inner().provider).await
}

/// Sends the previewed request: the consent of the user.
#[tauri::command]
pub async fn ai_send(
    state: State<'_, AppState>,
    request: Input<AiTokenRequest>,
) -> Result<AiResult, CommandError> {
    state.ai.send(&request.into_inner().token).await
}

/// Stops the running request; it then fails with `AI_CANCELLED`.
#[tauri::command]
pub async fn ai_cancel(
    state: State<'_, AppState>,
    request: Input<EmptyRequest>,
) -> Result<(), CommandError> {
    let _ = request.into_inner();
    if !state.ai.enabled() {
        return Err(CommandError::new(crate::error::ErrorCode::AiDisabled));
    }
    state.ai.cancel();
    Ok(())
}

/// Drops a previewed request that will not be sent.
#[tauri::command]
pub async fn ai_discard(
    state: State<'_, AppState>,
    request: Input<AiTokenRequest>,
) -> Result<(), CommandError> {
    state.ai.discard(&request.into_inner().token)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::error::ErrorCode;
    use serde_json::json;

    #[test]
    fn requests_are_checked() {
        let parse = |value| Input::<AiKeyRequest>::parse("request", Some(&value));
        assert!(parse(json!({ "provider": "claude", "key": "sk-1" })).is_ok());
        for bad in [
            json!({ "provider": "claude", "key": "" }),
            json!({ "provider": "claude", "key": "a b" }),
            json!({ "provider": "mistral", "key": "k" }),
            json!({ "provider": "claude", "key": "k", "extra": 1 }),
        ] {
            let error = parse(bad).unwrap_err();
            assert_eq!(error.code, ErrorCode::InvalidInput);
            assert!(!format!("{error:?}").contains("sk-"));
        }
        let request = parse(json!({ "provider": "gemini", "key": "secret-key" })).unwrap();
        assert!(!format!("{request:?}").contains("secret-key"));

        let token = |value| Input::<AiTokenRequest>::parse("request", Some(&value));
        assert!(token(json!({ "token": "0123456789abcdef0123456789abcdef" })).is_ok());
        assert!(token(json!({ "token": "../../etc" })).is_err());

        let settings = |value| Input::<AiSettingsRequest>::parse("request", Some(&value));
        assert!(
            settings(json!({ "settings": {
                "enabled": true, "provider": "openai",
                "models": { "claude": null, "openai": "gpt-x", "gemini": null }
            }}))
            .is_ok()
        );
        assert!(
            settings(json!({ "settings": {
                "enabled": true, "provider": "openai",
                "models": { "claude": "bad model", "openai": null, "gemini": null }
            }}))
            .is_err()
        );
    }
}
