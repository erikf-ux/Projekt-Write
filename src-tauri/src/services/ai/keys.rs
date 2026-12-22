//! The keys of the providers (ADR 0045, decision 3): in the key store of the
//! system (Windows Credential Manager, the Secret Service on Linux), never
//! in `settings.json`, never in the log and never back to the frontend.
//! Without a key store the assistant cannot be used; there is no fallback
//! to a file.
//!
//! Every call can block (the Secret Service may ask to unlock the key
//! ring), so callers run them off the async threads.

use std::collections::HashMap;
use std::sync::Mutex;

use super::provider::AiProvider;
use crate::services::session::lock;

/// What went wrong with the key store.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum KeyStoreError {
    /// The system has no key store (no Secret Service, for example).
    Unavailable,
    /// The key store refused or failed (locked, access denied …).
    Failed,
}

/// Where the keys are kept.
pub trait KeyStore: Send + Sync {
    /// Whether the key store can be used.
    fn check(&self) -> Result<(), KeyStoreError>;
    /// Whether a key is saved for `provider`.
    fn has(&self, provider: AiProvider) -> Result<bool, KeyStoreError>;
    /// The key of `provider`: only read to send a request.
    fn get(&self, provider: AiProvider) -> Result<Option<String>, KeyStoreError>;
    fn set(&self, provider: AiProvider, key: &str) -> Result<(), KeyStoreError>;
    /// Removes the key of `provider`; a missing key is no error.
    fn delete(&self, provider: AiProvider) -> Result<(), KeyStoreError>;
}

/// Service name of the entries (Credential Manager: `ai-claude.app.projectwrite.desktop`).
const SERVICE: &str = "app.projectwrite.desktop";

fn user(provider: AiProvider) -> String {
    format!("ai-{}", provider.id())
}

/// The key store of the system.
pub struct SystemKeyStore;

impl SystemKeyStore {
    fn entry(provider: AiProvider) -> Result<keyring::Entry, KeyStoreError> {
        keyring::Entry::new(SERVICE, &user(provider)).map_err(store_error)
    }
}

/// Maps an error of the key store. Only the kind is logged: some errors
/// carry the stored bytes.
fn store_error(error: keyring::Error) -> KeyStoreError {
    let kind = match &error {
        keyring::Error::NoDefaultStore => return KeyStoreError::Unavailable,
        keyring::Error::NotSupportedByStore(_) => return KeyStoreError::Unavailable,
        keyring::Error::PlatformFailure(_) => "platform failure",
        keyring::Error::NoStorageAccess(_) => "no storage access",
        keyring::Error::NoEntry => "no entry",
        keyring::Error::BadEncoding(_) | keyring::Error::BadDataFormat(..) => "bad data",
        keyring::Error::BadStoreFormat(_) => "bad store format",
        keyring::Error::TooLong(..) => "too long",
        keyring::Error::Invalid(..) => "invalid",
        keyring::Error::Ambiguous(_) => "ambiguous",
        _ => "other",
    };
    log::warn!("key store failed: {kind}");
    KeyStoreError::Failed
}

impl KeyStore for SystemKeyStore {
    fn check(&self) -> Result<(), KeyStoreError> {
        match keyring::Entry::store_status() {
            Ok(()) => Ok(()),
            Err(_) => {
                log::info!("no key store of the system");
                Err(KeyStoreError::Unavailable)
            }
        }
    }

    fn has(&self, provider: AiProvider) -> Result<bool, KeyStoreError> {
        // The attributes tell whether an entry exists without handing out
        // the key.
        match Self::entry(provider)?.inner.get_attributes() {
            Ok(_) => Ok(true),
            Err(keyring::Error::NoEntry) => Ok(false),
            Err(error) => Err(store_error(error)),
        }
    }

    fn get(&self, provider: AiProvider) -> Result<Option<String>, KeyStoreError> {
        match Self::entry(provider)?.get_password() {
            Ok(key) => Ok(Some(key)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(error) => Err(store_error(error)),
        }
    }

    fn set(&self, provider: AiProvider, key: &str) -> Result<(), KeyStoreError> {
        Self::entry(provider)?
            .set_password(key)
            .map_err(store_error)
    }

    fn delete(&self, provider: AiProvider) -> Result<(), KeyStoreError> {
        match Self::entry(provider)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(error) => Err(store_error(error)),
        }
    }
}

/// Keys in memory: for tests, and in e2e builds (decision 11), where
/// `PW_E2E_KEY_STORE=none` stands for a system without a key store.
pub struct MemoryKeyStore {
    available: bool,
    keys: Mutex<HashMap<AiProvider, String>>,
}

impl MemoryKeyStore {
    pub fn new(available: bool) -> Self {
        Self {
            available,
            keys: Mutex::new(HashMap::new()),
        }
    }

    fn ready(&self) -> Result<(), KeyStoreError> {
        if self.available {
            Ok(())
        } else {
            Err(KeyStoreError::Unavailable)
        }
    }
}

impl KeyStore for MemoryKeyStore {
    fn check(&self) -> Result<(), KeyStoreError> {
        self.ready()
    }

    fn has(&self, provider: AiProvider) -> Result<bool, KeyStoreError> {
        self.ready()?;
        Ok(lock(&self.keys).contains_key(&provider))
    }

    fn get(&self, provider: AiProvider) -> Result<Option<String>, KeyStoreError> {
        self.ready()?;
        Ok(lock(&self.keys).get(&provider).cloned())
    }

    fn set(&self, provider: AiProvider, key: &str) -> Result<(), KeyStoreError> {
        self.ready()?;
        lock(&self.keys).insert(provider, key.to_owned());
        Ok(())
    }

    fn delete(&self, provider: AiProvider) -> Result<(), KeyStoreError> {
        self.ready()?;
        lock(&self.keys).remove(&provider);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_memory_store_keeps_keys_per_provider() {
        let store = MemoryKeyStore::new(true);
        assert_eq!(store.has(AiProvider::Claude), Ok(false));
        store.set(AiProvider::Claude, "sk-1").unwrap();
        assert_eq!(store.has(AiProvider::Claude), Ok(true));
        assert_eq!(store.has(AiProvider::Gemini), Ok(false));
        assert_eq!(store.get(AiProvider::Claude), Ok(Some("sk-1".to_owned())));
        store.delete(AiProvider::Claude).unwrap();
        store.delete(AiProvider::Claude).unwrap();
        assert_eq!(store.get(AiProvider::Claude), Ok(None));
    }

    #[test]
    fn a_missing_store_refuses_everything() {
        let store = MemoryKeyStore::new(false);
        assert_eq!(store.check(), Err(KeyStoreError::Unavailable));
        assert_eq!(
            store.set(AiProvider::Openai, "k"),
            Err(KeyStoreError::Unavailable)
        );
        assert_eq!(
            store.has(AiProvider::Openai),
            Err(KeyStoreError::Unavailable)
        );
    }

    #[test]
    fn entries_have_one_name_per_provider() {
        assert_eq!(user(AiProvider::Claude), "ai-claude");
        assert_eq!(user(AiProvider::Openai), "ai-openai");
        assert_eq!(user(AiProvider::Gemini), "ai-gemini");
    }
}
