//! What another gear may ask of a model provider: Studio's one way out to
//! them (ADR-0039).
//!
//! `studio-llm-proxy` is the only Studio code that sends a request to a model
//! provider. A gear that needs one — today the connector gear's "test this
//! key", tomorrow anything that wants a completion — takes this client from
//! the ClientHub instead of carrying an HTTP client and a provider's URL
//! conventions of its own. Which providers exist, where they live and how
//! each wants its key are this gear's configuration (`providers`), so they
//! are stated once.
//!
//! Narrow on purpose: one method per thing a caller actually needs. A
//! streamed completion on a member's key is the routes' job
//! (`/studio-llm/v1/providers/…`); a gear that needs one answer in-process —
//! the catalogue's registry suggesting a component's description (ADR-0041
//! P4) — asks [`ModelProviders::complete`], on the caller's key, chosen
//! exactly as the IDE's chat chooses it.

use async_trait::async_trait;
use toolkit_security::SecurityContext;

pub use super::providers::KeyHeader;

/// One question to a model, answered whole.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CompletionRequest {
    /// The system prompt.
    pub system: String,
    /// The user's message.
    pub prompt: String,
    pub max_tokens: u32,
}

/// A model's answer.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Completion {
    /// The provider that answered (`anthropic`, `openai`).
    pub provider: String,
    pub model: String,
    pub text: String,
}

/// One key a caller may have a model call go out on -- never its secret.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct KeyOption {
    /// What a caller names it by when choosing it: the AI connection's id,
    /// or `profile:<provider>` for the caller's profile key.
    pub id: String,
    /// The provider whose API the call speaks (`anthropic`, `openai`).
    pub provider: String,
    /// `profile` | `personal` | `workspace` | `organization` | `platform`.
    pub scope: String,
    /// The connection's label; for a profile key, where it is kept.
    pub label: String,
    /// The AI connection it is read from; `None` for a profile key.
    pub connection_id: Option<uuid::Uuid>,
    /// The model a completion on it asks for.
    pub model: Option<String>,
}

/// The id a caller names their profile key for `provider` by.
pub fn profile_key_id(provider: &str) -> String {
    format!("{PROFILE_KEY_PREFIX}{provider}")
}

/// What a profile key's id starts with.
pub const PROFILE_KEY_PREFIX: &str = "profile:";

/// Why there is no answer.
#[derive(Debug)]
pub enum CompletionError {
    /// The caller has no key for any provider with a chat model: the words
    /// to show them.
    ///
    /// Also a chosen key that is not one of the caller's
    /// ([`ModelProviders::complete_on`]): there is no key to answer on.
    NoKey(String),
    /// The provider was asked and failed, or answered nothing readable.
    Failed(anyhow::Error),
}

impl std::fmt::Display for CompletionError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::NoKey(message) => f.write_str(message),
            Self::Failed(e) => write!(f, "{e:#}"),
        }
    }
}

/// One model a key can reach, as the provider names it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ModelInfo {
    pub id: String,
    /// Anthropic's human name (`Claude Sonnet 4`); OpenAI has none.
    pub display_name: Option<String>,
}

#[async_trait]
pub trait ModelProviders: Send + Sync {
    /// The models `key` reaches at `provider` — the proof a key is accepted.
    ///
    /// `provider` is a configured provider's name (`anthropic`, `openai`).
    /// `base_url`, when given, replaces the configured one for this call and
    /// takes the same form: the root the provider's API paths hang off
    /// (`https://api.anthropic.com`, `https://api.openai.com/v1`). The caller
    /// has already decided it may send the key there.
    async fn list_models(
        &self,
        provider: &str,
        base_url: Option<&str>,
        key: &str,
    ) -> anyhow::Result<Vec<ModelInfo>>;

    /// [`Self::list_models`] with the key carried as `key_header` says rather
    /// than as the provider takes it: a model gateway speaking the provider's
    /// API may want it otherwise (`super::gateway`). `None` is the
    /// provider's own way.
    async fn list_models_at(
        &self,
        provider: &str,
        base_url: Option<&str>,
        key: &str,
        key_header: Option<&KeyHeader>,
    ) -> anyhow::Result<Vec<ModelInfo>> {
        let _ = key_header;
        self.list_models(provider, base_url, key).await
    }

    /// One completion on `ctx`'s key: the first configured provider with a
    /// chat model the caller has a key for, at its OpenAI-compatible chat
    /// endpoint, not streamed. Never on a key Studio holds.
    async fn complete(
        &self,
        ctx: &SecurityContext,
        request: &CompletionRequest,
    ) -> Result<Completion, CompletionError> {
        let _ = (ctx, request);
        Err(CompletionError::Failed(anyhow::anyhow!(
            "this model client answers no completions"
        )))
    }

    /// The keys `ctx` may have a completion go out on, in the order
    /// [`Self::complete`] tries them: per provider with a chat model, in
    /// configuration order, the profile key, then the personal, workspace and
    /// organization AI connections, then the platform's model gateway. The
    /// first is the one used when none is chosen.
    async fn available_keys(&self, ctx: &SecurityContext) -> Vec<KeyOption> {
        let _ = ctx;
        Vec::new()
    }

    /// [`Self::complete`] on the key `key` names ([`KeyOption::id`]), which
    /// must be one of [`Self::available_keys`] -- else
    /// [`CompletionError::NoKey`]. `None` is [`Self::complete`].
    async fn complete_on(
        &self,
        ctx: &SecurityContext,
        request: &CompletionRequest,
        key: Option<&str>,
    ) -> Result<Completion, CompletionError> {
        match key {
            None => self.complete(ctx, request).await,
            Some(key) => Err(CompletionError::NoKey(not_offered(key))),
        }
    }
}

/// What a caller choosing a key that is not theirs is told.
pub fn not_offered(key: &str) -> String {
    format!(
        "The key {key:?} is not one you can use for model calls; pick one of the keys \
         listed under GET /studio-llm/v1/keys."
    )
}

/// A model client that sends every completion on one chosen key: what a
/// build the person chose a key for hands its readers, which only ask
/// [`ModelProviders::complete`].
pub struct OnKey {
    pub inner: std::sync::Arc<dyn ModelProviders>,
    pub key: String,
}

#[async_trait]
impl ModelProviders for OnKey {
    async fn list_models(
        &self,
        provider: &str,
        base_url: Option<&str>,
        key: &str,
    ) -> anyhow::Result<Vec<ModelInfo>> {
        self.inner.list_models(provider, base_url, key).await
    }

    async fn list_models_at(
        &self,
        provider: &str,
        base_url: Option<&str>,
        key: &str,
        key_header: Option<&KeyHeader>,
    ) -> anyhow::Result<Vec<ModelInfo>> {
        self.inner
            .list_models_at(provider, base_url, key, key_header)
            .await
    }

    async fn complete(
        &self,
        ctx: &SecurityContext,
        request: &CompletionRequest,
    ) -> Result<Completion, CompletionError> {
        self.inner.complete_on(ctx, request, Some(&self.key)).await
    }

    async fn available_keys(&self, ctx: &SecurityContext) -> Vec<KeyOption> {
        self.inner.available_keys(ctx).await
    }

    async fn complete_on(
        &self,
        ctx: &SecurityContext,
        request: &CompletionRequest,
        key: Option<&str>,
    ) -> Result<Completion, CompletionError> {
        self.inner
            .complete_on(ctx, request, Some(key.unwrap_or(&self.key)))
            .await
    }
}
