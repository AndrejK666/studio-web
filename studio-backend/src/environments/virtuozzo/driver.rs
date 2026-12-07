//! The `virtuozzo` connection's driver (ADR-0083 §1): the `virtuozzo-am`
//! kit's contribution to studio-connector's connector-driver port
//! (ADR-0079). The core stores the connection and its credential; this says
//! what a V/AM connection is and how it is tested.
//!
//! A connection of this kind holds the platform's API host as its address
//! (`https://app.<platform domain>`: each provider runs its own platform, so
//! there is no default) and, as its credential, a V/AM personal access token
//! made in the dashboard (Settings › Access tokens). Studio never signs in
//! with a password. The token stays in credstore and is used only by the
//! server, like a cluster's.

use async_trait::async_trait;

use super::api::VirtuozzoApi;
use crate::connectors::sdk::drivers::{
    ConnectionAuth, ConnectorCategory, ConnectorDriver, DriverCheck, DriverIdentity, DriverSlot,
};

/// The driver's instance id under studio-connector's plugin contract.
pub const VIRTUOZZO_INSTANCE_ID: &str = "gts.cf.toolkit.plugins.plugin.v1~cf.studio.connector.plugin.v1~cf.studio._.virtuozzo_connector.v1";

inventory::submit! { DriverSlot { instance_id: VIRTUOZZO_INSTANCE_ID } }

pub struct VirtuozzoDriver {
    http: reqwest::Client,
}

impl VirtuozzoDriver {
    pub fn new(http: reqwest::Client) -> Self {
        Self { http }
    }
}

#[async_trait]
impl ConnectorDriver for VirtuozzoDriver {
    fn provider(&self) -> &'static str {
        super::PROVIDER
    }

    fn display_name(&self) -> &'static str {
        "Virtuozzo Application Management"
    }

    /// An example only: every provider runs its platform at its own address.
    fn default_base_url(&self) -> &'static str {
        "https://app.example-provider.com"
    }

    fn category(&self) -> ConnectorCategory {
        ConnectorCategory::Cluster
    }

    fn credential_label(&self) -> &'static str {
        "Personal access token"
    }

    /// Reads who the token is and the environments it sees; a failed call
    /// says which one and what V/AM answered.
    async fn test(&self, auth: &ConnectionAuth) -> anyhow::Result<DriverIdentity> {
        let api = VirtuozzoApi::new(self.http.clone(), &auth.base_url, auth.token.clone())?;
        let account = api.user_info().await?;
        let listed = match api.environments().await {
            Ok(envs) => DriverCheck {
                name: "lists environments".into(),
                ok: true,
                detail: format!("{} environment(s)", envs.len()),
            },
            Err(e) => DriverCheck {
                name: "lists environments".into(),
                ok: false,
                detail: format!("{e:#}"),
            },
        };
        Ok(DriverIdentity {
            account: account.who(),
            display_name: Some(auth.root().to_owned()),
            avatar_url: None,
            checks: vec![listed],
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::connectors::sdk::drivers::Holder;

    /// V/AM is the organization's, like a cluster: a deploy runs as the
    /// service.
    #[test]
    fn a_virtuozzo_connection_is_the_organizations_with_a_token() {
        let driver = VirtuozzoDriver::new(reqwest::Client::new());
        assert_eq!(driver.provider(), "virtuozzo");
        assert_eq!(driver.category(), ConnectorCategory::Cluster);
        assert_eq!(driver.holder(), Holder::Organization);
        assert_eq!(driver.credential_label(), "Personal access token");
        assert!(!driver.signs_in());
    }

    #[tokio::test]
    async fn the_test_names_the_account_and_counts_its_environments() {
        use axum::Json;
        use axum::http::Uri;
        use serde_json::json;
        let app = axum::Router::new().fallback(|uri: Uri| async move {
            Json(match uri.path() {
                "/1.0/users/account/rest/getuserinfo" => {
                    json!({ "result": 0, "email": "ops@acme.example" })
                }
                "/1.0/environment/control/rest/getenvs" => {
                    json!({ "result": 0, "infos": [{ "env": { "envName": "a" } }, { "env": { "envName": "b" } }] })
                }
                _ => json!({ "result": 1, "error": "unknown" }),
            })
        });
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let id = VirtuozzoDriver::new(reqwest::Client::new())
            .test(&ConnectionAuth {
                base_url: format!("{origin}/"),
                token: "t".into(),
            })
            .await
            .unwrap();
        assert_eq!(id.account, "ops@acme.example");
        assert_eq!(id.display_name.as_deref(), Some(origin.as_str()));
        assert_eq!(id.checks.len(), 1);
        assert!(id.checks[0].ok);
        assert_eq!(id.checks[0].detail, "2 environment(s)");
    }
}
