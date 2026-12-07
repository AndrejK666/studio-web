//! The one client of Virtuozzo Application Management's REST API (ADR-0083
//! §5), with the personal access token of the organization's `virtuozzo`
//! connection.
//!
//! **NOT VERIFIED AGAINST A LIVE PLATFORM.** Every path, parameter and
//! answer below is read from V/AM's public API reference, version 8.15
//! (<https://docs.jelastic.com/api/>), and from nothing else. They are all
//! here, in this one file, so the first run against a real platform (the end
//! of ADR-0083 phase 1) corrects them in one place. Known doubts:
//!
//! - `DeleteEnv` takes the account's `password` in the reference; whether a
//!   personal access token is enough without it is not known;
//! - `GetUserInfo` is assumed to answer `email`, `login` and `uid` at the
//!   top level, and `GetEnvs` a list `infos` of `{ env: { envName, appid,
//!   domain, status, displayName } }`.
//!
//! The shape of every call: `POST https://<host>/1.0/<group>/<service>/rest/
//! <method>`, all lowercase, the parameters form-encoded, the token passed
//! as `session`. Every answer is a JSON envelope, `{ "result": 0, … }` on
//! success and `{ "result": <code>, "error": "<why>" }` on failure, mostly
//! with HTTP 200 either way; a non-zero `result` is an error naming the
//! method and what V/AM said.
//!
//! The token is never logged, never put in an error and never printed by
//! `Debug`.

use anyhow::{Context as _, anyhow, bail};
use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::Value;

/// The API's version segment, after the host.
const API_ROOT: &str = "1.0";

/// The methods Studio calls, as `<group>/<service>/rest/<method>`.
pub mod method {
    /// Who the token is.
    pub const GET_USER_INFO: &str = "users/account/rest/getuserinfo";
    /// The account's environments.
    pub const GET_ENVS: &str = "environment/control/rest/getenvs";
    /// One environment, with its nodes.
    pub const GET_ENV_INFO: &str = "environment/control/rest/getenvinfo";
    /// Install a JPS manifest as a new environment.
    pub const INSTALL: &str = "marketplace/jps/rest/install";
    /// A node group to a new image tag.
    pub const REDEPLOY_BY_GROUP: &str = "environment/control/rest/redeploycontainersbygroup";
    /// A node group's container variables.
    pub const ADD_ENV_VARS: &str = "environment/control/rest/addcontainerenvvars";
    /// Remove an environment.
    pub const DELETE_ENV: &str = "environment/control/rest/deleteenv";
}

/// A V/AM API client: the platform's address and a token.
#[derive(Clone)]
pub struct VirtuozzoApi {
    http: reqwest::Client,
    /// `https://app.<platform>`, without a trailing slash.
    host: String,
    token: String,
}

impl std::fmt::Debug for VirtuozzoApi {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("VirtuozzoApi")
            .field("host", &self.host)
            .finish_non_exhaustive()
    }
}

/// Whose a token is, as `GetUserInfo` answers.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
pub struct Account {
    #[serde(default)]
    pub email: String,
    #[serde(default)]
    pub login: String,
    #[serde(default, deserialize_with = "number_or_text")]
    pub uid: Option<String>,
}

impl Account {
    /// How a person recognises the account: its login, else its email, else
    /// its id.
    pub fn who(&self) -> String {
        [self.login.as_str(), self.email.as_str()]
            .into_iter()
            .find(|s| !s.trim().is_empty())
            .map(str::to_owned)
            .or_else(|| self.uid.clone().map(|u| format!("uid {u}")))
            .unwrap_or_else(|| "(unnamed)".to_owned())
    }
}

/// One V/AM environment, as `GetEnvs` lists it.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
pub struct VamEnvironment {
    /// The environment's name, also the first label of its domain.
    #[serde(default, rename = "envName")]
    pub name: String,
    #[serde(default)]
    pub appid: String,
    /// `<name>.<platform domain>`.
    #[serde(default)]
    pub domain: String,
    #[serde(default, rename = "displayName")]
    pub display_name: String,
    /// V/AM's status code (1 running, 2 stopped, …, per the reference).
    #[serde(default)]
    pub status: i64,
}

#[derive(Deserialize)]
struct EnvsAnswer {
    #[serde(default)]
    infos: Vec<EnvInfo>,
}

#[derive(Deserialize)]
struct EnvInfo {
    #[serde(default)]
    env: VamEnvironment,
}

/// A uid the reference shows as a number; taken as text either way.
fn number_or_text<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<String>, D::Error> {
    Ok(match Value::deserialize(d)? {
        Value::Number(n) => Some(n.to_string()),
        Value::String(s) if !s.is_empty() => Some(s),
        _ => None,
    })
}

impl VirtuozzoApi {
    /// A client for the platform at `base_url` (the connection's address,
    /// `https://app.<platform>`), calling with `token`.
    pub fn new(http: reqwest::Client, base_url: &str, token: String) -> anyhow::Result<Self> {
        let host = base_url.trim().trim_end_matches('/').to_owned();
        if !(host.starts_with("https://") || host.starts_with("http://")) {
            bail!("the Virtuozzo Application Management address is an https:// URL");
        }
        if token.trim().is_empty() {
            bail!("the connection has no personal access token");
        }
        Ok(Self {
            http,
            host,
            token: token.trim().to_owned(),
        })
    }

    /// The URL of `method` (`<group>/<service>/rest/<name>`).
    fn url(&self, method: &str) -> String {
        format!("{}/{API_ROOT}/{method}", self.host)
    }

    /// Call `method` with `params` and the token, and read its envelope:
    /// the whole answer on `result: 0`, an error naming the method otherwise.
    pub async fn call(&self, method: &str, params: &[(&str, &str)]) -> anyhow::Result<Value> {
        let mut form: Vec<(&str, &str)> = Vec::with_capacity(params.len() + 1);
        form.push(("session", self.token.as_str()));
        form.extend_from_slice(params);
        let res = self
            .http
            .post(self.url(method))
            .form(&form)
            .send()
            .await
            // Only the method: reqwest's error names the URL, never the body.
            .map_err(|e| {
                anyhow!("Virtuozzo Application Management did not answer {method}: {e}")
            })?;
        let status = res.status();
        let body = res.text().await.with_context(|| {
            format!("reading Virtuozzo Application Management's answer to {method}")
        })?;
        envelope(method, status, &body)
    }

    /// [`Self::call`], with the answer read as `T`.
    async fn call_as<T: DeserializeOwned>(
        &self,
        method: &str,
        params: &[(&str, &str)],
    ) -> anyhow::Result<T> {
        let v = self.call(method, params).await?;
        serde_json::from_value(v).with_context(|| {
            format!(
                "Virtuozzo Application Management's answer to {method} is not what was expected"
            )
        })
    }

    /// Who the token is.
    pub async fn user_info(&self) -> anyhow::Result<Account> {
        self.call_as(method::GET_USER_INFO, &[]).await
    }

    /// The environments the token sees.
    pub async fn environments(&self) -> anyhow::Result<Vec<VamEnvironment>> {
        let answer: EnvsAnswer = self.call_as(method::GET_ENVS, &[]).await?;
        Ok(answer.infos.into_iter().map(|i| i.env).collect())
    }

    /// One environment, as V/AM answers it (phase 2: a deployment's status).
    #[cfg_attr(not(test), allow(dead_code))]
    pub async fn environment(&self, env_name: &str) -> anyhow::Result<Value> {
        self.call(method::GET_ENV_INFO, &[("envName", env_name)])
            .await
    }

    /// Install `manifest` as the environment `env_name` (phase 2: a first
    /// deploy). `region` empty: the platform's default.
    #[cfg_attr(not(test), allow(dead_code))]
    pub async fn install(
        &self,
        manifest: &Value,
        env_name: &str,
        display_name: &str,
        region: &str,
        env_groups: &str,
    ) -> anyhow::Result<Value> {
        let jps = manifest.to_string();
        let mut params = vec![
            ("jps", jps.as_str()),
            ("envName", env_name),
            ("displayName", display_name),
        ];
        if !region.is_empty() {
            params.push(("region", region));
        }
        if !env_groups.is_empty() {
            params.push(("envGroups", env_groups));
        }
        self.call(method::INSTALL, &params).await
    }

    /// Move node group `node_group` of `env_name` to image tag `tag`, keeping
    /// its volumes (phase 2: a later deploy).
    #[cfg_attr(not(test), allow(dead_code))]
    pub async fn redeploy_group(
        &self,
        env_name: &str,
        node_group: &str,
        tag: &str,
    ) -> anyhow::Result<Value> {
        self.call(
            method::REDEPLOY_BY_GROUP,
            &[
                ("envName", env_name),
                ("nodeGroup", node_group),
                ("tag", tag),
                ("useExistingVolumes", "true"),
            ],
        )
        .await
    }

    /// Set `vars` on node group `node_group` of `env_name` (phase 2).
    #[cfg_attr(not(test), allow(dead_code))]
    pub async fn add_env_vars(
        &self,
        env_name: &str,
        node_group: &str,
        vars: &std::collections::BTreeMap<String, String>,
    ) -> anyhow::Result<Value> {
        let vars = serde_json::to_string(vars)?;
        self.call(
            method::ADD_ENV_VARS,
            &[
                ("envName", env_name),
                ("nodeGroup", node_group),
                ("vars", vars.as_str()),
            ],
        )
        .await
    }

    /// Remove the environment `env_name` (phase 2: an uninstall, a preview's
    /// sweep). See the module's doubt about `password`.
    #[cfg_attr(not(test), allow(dead_code))]
    pub async fn delete_env(&self, env_name: &str) -> anyhow::Result<Value> {
        self.call(method::DELETE_ENV, &[("envName", env_name)])
            .await
    }
}

/// An answer's envelope read: the answer on `result: 0`, else an error with
/// the method and V/AM's own words.
fn envelope(method: &str, status: reqwest::StatusCode, body: &str) -> anyhow::Result<Value> {
    let v: Value = match serde_json::from_str(body) {
        Ok(v) => v,
        Err(_) => {
            let text: String = body.trim().chars().take(200).collect();
            bail!(
                "Virtuozzo Application Management answered {method} with HTTP {status} and no \
                 JSON: {text}"
            );
        }
    };
    let result = v.get("result").and_then(Value::as_i64);
    match result {
        Some(0) if status.is_success() => Ok(v),
        Some(0) => bail!("Virtuozzo Application Management answered {method} with HTTP {status}"),
        Some(code) => {
            let why = v
                .get("error")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .unwrap_or("no reason given");
            bail!("Virtuozzo Application Management refused {method} (result {code}): {why}")
        }
        None => bail!(
            "Virtuozzo Application Management answered {method} with HTTP {status} and no result"
        ),
    }
}

#[cfg(test)]
#[path = "api_tests.rs"]
mod tests;
