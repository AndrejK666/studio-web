//! The `virtuozzo-am` kit's plugin gear (ADR-0083 §1): registers the
//! `virtuozzo` connection driver under studio-connector's connector-driver
//! port (ADR-0079), beside kubernetes-connector-plugin. It reaches only the
//! driver, `crate::environments::virtuozzo::driver`.

use std::sync::Arc;

use async_trait::async_trait;
use serde::Deserialize;
use toolkit::Gear;
use toolkit::context::GearCtx;

use crate::connectors::sdk::drivers::{ConnectorDriver, register_driver};
use crate::environments::virtuozzo::driver::{VIRTUOZZO_INSTANCE_ID, VirtuozzoDriver};

/// This driver's section: the vendor studio-connector selects drivers by, and
/// its priority among them. Each driver keeps its own, because Gearbox reads a
/// plugin's configuration from the file its gear is declared in.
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

#[toolkit::gear(name = "virtuozzo-connector-plugin", deps = [types_registry])]
#[derive(Default)]
pub struct VirtuozzoConnectorPlugin {}

#[async_trait]
impl Gear for VirtuozzoConnectorPlugin {
    async fn init(&self, ctx: &GearCtx) -> anyhow::Result<()> {
        // Its kit is switched off in this deployment: the gear does not start.
        if crate::composition::stands_down(Self::MODULE_NAME) {
            return Ok(());
        }
        let cfg: Config = ctx.config_or_default()?;
        let driver: Arc<dyn ConnectorDriver> = Arc::new(VirtuozzoDriver::new(http_client()?));
        register_driver(
            ctx,
            VIRTUOZZO_INSTANCE_ID,
            &cfg.vendor,
            cfg.priority,
            driver,
        )
        .await
    }
}

/// A plain HTTPS client, as studio-connector's own plugins build theirs: a
/// connection that cannot be opened fails after ten seconds, not whenever
/// the OS gives up.
fn http_client() -> anyhow::Result<reqwest::Client> {
    Ok(reqwest::Client::builder()
        .user_agent("constructor-studio")
        .connect_timeout(std::time::Duration::from_secs(10))
        .build()?)
}
