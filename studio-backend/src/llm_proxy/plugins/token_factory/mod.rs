use std::sync::Arc;

use async_trait::async_trait;
use serde::Deserialize;
use toolkit::Gear;
use toolkit::context::GearCtx;
use tracing::info;

use super::connector_drivers::{
    ProviderLink, TOKEN_FACTORY_INSTANCE_ID, TokenFactoryDriver, hub_link,
};
use super::providers::{token_factory_base_url, token_factory_model};
use crate::connectors::sdk::drivers::{ConnectorDriver, register_driver};

/// This driver's section: the vendor studio-connector selects drivers by, and
/// its priority among them. The Token Factory itself is the installation's
/// (`STUDIO_TOKEN_FACTORY_BASE_URL`, `STUDIO_TOKEN_FACTORY_MODEL`), the same
/// variables the proxy's `token-factory` provider is made from.
#[derive(Debug, Clone, Deserialize)]
pub struct Config {
    #[serde(default = "default_vendor")]
    pub vendor: String,
    #[serde(default = "default_priority")]
    pub priority: i16,
}

impl Default for Config {
    fn default() -> Self {
        Self {
            vendor: default_vendor(),
            priority: default_priority(),
        }
    }
}

fn default_vendor() -> String {
    "constructorfabric".into()
}
fn default_priority() -> i16 {
    100
}

/// The driver this installation offers, read from its environment: `None`
/// when it names no Token Factory.
pub fn driver_from_env(
    link: ProviderLink,
    var: impl Fn(&str) -> Option<String>,
) -> Option<TokenFactoryDriver> {
    let base_url = token_factory_base_url(&var)?;
    TokenFactoryDriver::new(link, &base_url, token_factory_model(&var).as_deref())
}

#[toolkit::gear(name = "token-factory-connector-plugin", deps = [types_registry])]
#[derive(Default)]
pub struct TokenFactoryConnectorPlugin {}

#[async_trait]
impl Gear for TokenFactoryConnectorPlugin {
    async fn init(&self, ctx: &GearCtx) -> anyhow::Result<()> {
        // Its kit is switched off in this deployment: the gear does not start.
        if crate::composition::stands_down(Self::MODULE_NAME) {
            return Ok(());
        }
        let cfg: Config = ctx.config_or_default()?;
        let Some(driver) =
            driver_from_env(hub_link(ctx.client_hub()), |name| std::env::var(name).ok())
        else {
            info!(
                "token-factory-connector-plugin: STUDIO_TOKEN_FACTORY_BASE_URL is not set; Token Factory is not offered"
            );
            return Ok(());
        };
        info!(base_url = %driver.default_base_url(), "token-factory-connector-plugin: Token Factory offered");
        let driver: Arc<dyn ConnectorDriver> = Arc::new(driver);
        register_driver(
            ctx,
            TOKEN_FACTORY_INSTANCE_ID,
            &cfg.vendor,
            cfg.priority,
            driver,
        )
        .await
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn link() -> ProviderLink {
        Arc::new(|| anyhow::bail!("not in this test"))
    }

    /// No address, no driver: an installation without Token Factory offers
    /// none in the connection picker.
    #[test]
    fn the_driver_exists_only_with_the_address() {
        assert!(driver_from_env(link(), |_: &str| None).is_none());
        let blank =
            |name: &str| (name == "STUDIO_TOKEN_FACTORY_BASE_URL").then(|| " ".to_owned());
        assert!(driver_from_env(link(), blank).is_none());

        let env = |name: &str| match name {
            "STUDIO_TOKEN_FACTORY_BASE_URL" => Some("https://23.111.239.47/v1/".to_owned()),
            "STUDIO_TOKEN_FACTORY_MODEL" => Some("deepseek-v4.1-flash-1017".to_owned()),
            _ => None,
        };
        let driver = driver_from_env(link(), env).expect("configured");
        assert_eq!(driver.provider(), "token-factory");
        assert_eq!(driver.default_base_url(), "https://23.111.239.47/v1");
    }
}
