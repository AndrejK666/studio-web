//! The model names an IDE session's agents ask for, answered for
//! studio-session through its port ([`SessionModelNames`]): the core names no
//! kit's gear (ADR-0079), so the proxy contributes what only it knows -- whose
//! key a call goes out on, and whether that key is a model gateway's with an
//! allow-list (Token Factory).

use std::sync::Arc;

use async_trait::async_trait;
use toolkit_security::SecurityContext;
use uuid::Uuid;

use super::gateway;
use super::providers::{KeySource, ProviderConfig};
use crate::studio_session::sdk::SessionModelNames;

/// The proxy's answer: each provider's key resolved in the proxy's own order
/// (profile key, personal, workspace, organization, the platform's gateway).
pub struct ProxySessionModels {
    pub keys: Arc<dyn KeySource>,
    pub providers: Vec<ProviderConfig>,
}

#[async_trait]
impl SessionModelNames for ProxySessionModels {
    async fn model_env(&self, ctx: &SecurityContext, workspace_id: Uuid) -> Vec<String> {
        let mut out = Vec::new();
        for provider in &self.providers {
            // OpenCode (OpenChamber in the IDE) on the deployment's own
            // provider, when the member keeps a key for it: Token Factory.
            if provider.name == "token-factory" {
                if let (Some(model), Ok(Some(_))) = (
                    provider.chat_model.as_deref(),
                    self.keys.key_for(ctx, provider, Some(workspace_id)).await,
                ) {
                    out.push("STUDIO_OPENCODE_PROVIDER=token-factory".to_owned());
                    out.push(format!("STUDIO_OPENCODE_MODEL={model}"));
                }
                continue;
            }
            let Some(flavour) = gateway::Flavour::parse(&provider.name) else {
                continue;
            };
            match self.keys.key_for(ctx, provider, Some(workspace_id)).await {
                Ok(Some(key)) => {
                    if let Some(route) = key.route {
                        out.extend(gateway::session_model_env(flavour, &route.models));
                    }
                }
                Ok(None) => {}
                Err(error) => tracing::debug!(
                    provider = %provider.name,
                    "studio-llm-proxy: no model names for the session ({error:#})"
                ),
            }
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::llm_proxy::providers::{ProviderKey, default_providers};

    /// Keys as the proxy would resolve them: Anthropic's from a gateway with
    /// an allow-list (Token Factory), OpenAI's straight from OpenAI.
    struct GatewayKeys;

    #[async_trait]
    impl KeySource for GatewayKeys {
        async fn key_for(
            &self,
            _ctx: &SecurityContext,
            provider: &ProviderConfig,
            workspace: Option<Uuid>,
        ) -> anyhow::Result<Option<ProviderKey>> {
            assert_eq!(workspace, Some(Uuid::from_u128(0xD2)), "the session's");
            let payer = crate::usage::port::Payer::Organization;
            Ok(Some(match provider.name.as_str() {
                "anthropic" => ProviderKey {
                    route: gateway::route(
                        "https://tf.example.com/anthropic",
                        &std::collections::BTreeMap::from([
                            ("flavour".to_owned(), "anthropic".to_owned()),
                            ("models".to_owned(), "tf-sonnet,tf-haiku".to_owned()),
                        ]),
                    ),
                    ..ProviderKey::direct("k".into(), payer)
                },
                _ => ProviderKey::direct("k".into(), payer),
            }))
        }
    }

    /// TOKEN FACTORY'S NAMES. When the session's model calls go out on a
    /// gateway with an allow-list, the agents ask for the gateway's names,
    /// not their own defaults; a provider reached directly sets nothing, and
    /// no key is among them.
    #[tokio::test]
    async fn a_gateway_key_names_its_allowed_models() {
        let models = ProxySessionModels {
            keys: Arc::new(GatewayKeys),
            providers: default_providers(),
        };
        let ctx = SecurityContext::builder()
            .subject_id(Uuid::from_u128(0x7A5))
            .subject_type("user")
            .subject_tenant_id(Uuid::from_u128(1))
            .build()
            .expect("security context");
        let env = models.model_env(&ctx, Uuid::from_u128(0xD2)).await;
        for wanted in [
            "ANTHROPIC_MODEL=tf-sonnet",
            "ANTHROPIC_SMALL_FAST_MODEL=tf-haiku",
            "ANTHROPIC_DEFAULT_HAIKU_MODEL=tf-haiku",
        ] {
            assert!(env.iter().any(|v| v == wanted), "missing {wanted}");
        }
        assert!(
            !env.iter().any(|v| v.starts_with("STUDIO_CODEX_MODEL=")),
            "OpenAI is reached directly: Codex keeps its own model"
        );
        assert!(!env.iter().any(|v| v.ends_with("=k")), "no key");
    }
}
