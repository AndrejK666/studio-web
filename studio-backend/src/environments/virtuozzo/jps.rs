//! A product's rendered chart as a JPS manifest V/AM installs in one call
//! (ADR-0083 §3): a pure function of the [`Application`] the chart was read
//! as (`research_app`, ADR-0049 §4) and the environment's target, tested
//! without V/AM.
//!
//! What it writes, per the Cloud Scripting reference
//! (<https://docs.cloudscripting.com/creating-manifest/basic-configs/>), not
//! yet checked against a live platform:
//!
//! - one `nodeType: docker` node per service: its `image`, its `nodeGroup`
//!   (the service's name, made fit for V/AM), `count` from its replicas, its
//!   variables and secret variables merged into `env` (V/AM keeps no separate
//!   secret store for containers), the chart's command as `entrypoint` and
//!   its arguments as `cmd`, its volumes;
//! - cloudlets: `research_app` does not read a container's resources, so
//!   every node gets [`FIXED_CLOUDLETS`] reserved and [`FLEXIBLE_CLOUDLETS`]
//!   at most (one cloudlet is 128 MiB and 400 MHz) until it does;
//! - `links` from a service to every other one whose name its variables or
//!   files use as a host, aliased to that name, so the names the chart uses
//!   resolve inside the V/AM environment;
//! - the registry's address and pull login on each node whose image is under
//!   the registry's prefix;
//! - `region` and `envGroups` from the target, `ssl` when a service is
//!   public.
//!
//! The files a chart mounts from ConfigMaps and its writable folders are
//! baked into the image by the build, as for Research (ADR-0049 §3); nothing
//! here carries them.

// Phase 2's deploy is the caller; until then only the tests are.
#![cfg_attr(not(test), allow(dead_code))]

use std::collections::{BTreeMap, BTreeSet};

use serde_json::{Value, json};

use super::super::model::VirtuozzoTarget;
use super::super::research_app::{Application, ServiceSpec, research_host};

/// Cloudlets a node keeps reserved when the chart says nothing.
pub const FIXED_CLOUDLETS: u32 = 1;
/// Cloudlets a node may grow to when the chart says nothing: 1 GiB.
pub const FLEXIBLE_CLOUDLETS: u32 = 8;
/// How long a node group's name may be, here.
const MAX_NODE_GROUP: usize = 32;

/// How V/AM pulls the images under one registry prefix: its address and a
/// read-only login. The password is secret: it goes into the manifest and
/// nowhere else, and `Debug` does not print it.
#[derive(Clone, PartialEq, Eq)]
pub struct RegistryPull {
    /// `ghcr.io/acme`: an image whose reference starts with it is pulled
    /// with this login.
    pub prefix: String,
    pub user: String,
    password: String,
}

impl RegistryPull {
    pub fn new(prefix: &str, user: &str, password: &str) -> Self {
        Self {
            prefix: prefix.trim().trim_end_matches('/').to_owned(),
            user: user.to_owned(),
            password: password.to_owned(),
        }
    }

    /// The registry's host, which V/AM logs in to.
    fn host(&self) -> &str {
        self.prefix.split('/').next().unwrap_or_default()
    }

    /// Whether `image` is pulled with this login.
    fn holds(&self, image: &str) -> bool {
        !self.prefix.is_empty()
            && image
                .strip_prefix(&self.prefix)
                .is_some_and(|rest| rest.starts_with('/'))
    }
}

impl std::fmt::Debug for RegistryPull {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("RegistryPull")
            .field("prefix", &self.prefix)
            .field("user", &self.user)
            .finish_non_exhaustive()
    }
}

/// A service's name as a V/AM node group: lowercase letters, digits and
/// `-`, starting with a letter, at most [`MAX_NODE_GROUP`].
pub fn node_group(name: &str) -> String {
    let mut out = String::with_capacity(name.len());
    for c in name.chars() {
        if c.is_ascii_alphanumeric() {
            out.push(c.to_ascii_lowercase());
        } else if !out.ends_with('-') {
            out.push('-');
        }
    }
    let mut out = out.trim_matches('-').to_owned();
    if !out.starts_with(|c: char| c.is_ascii_lowercase()) {
        out.insert_str(0, "n-");
    }
    out.truncate(MAX_NODE_GROUP);
    out.trim_end_matches('-').to_owned()
}

/// `words` as one command line, each word quoted when it needs to be.
fn command_line(words: &[String]) -> String {
    words
        .iter()
        .map(|w| {
            let plain = !w.is_empty()
                && w.bytes().all(|b| {
                    b.is_ascii_alphanumeric()
                        || matches!(b, b'-' | b'_' | b'.' | b'/' | b':' | b'=' | b',' | b'@')
                });
            if plain {
                w.clone()
            } else {
                format!("'{}'", w.replace('\'', r"'\''"))
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

/// The words a text may name a host with: runs of letters, digits, `.`,
/// `-` and `_`.
fn host_words(text: &str) -> impl Iterator<Item = &str> {
    text.split(|c: char| !(c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_')))
        .filter(|w| !w.is_empty())
}

/// The names `svc` reaches `other` by: the service's own name and
/// Research's `svc-<name>` (what `research_app` rewrites an address to),
/// alone or as the first label of a longer host.
fn reaches(svc: &ServiceSpec, other: &ServiceSpec) -> BTreeSet<String> {
    let names = [other.name.to_ascii_lowercase(), research_host(&other.name)];
    let texts = svc
        .env
        .values()
        .chain(svc.secret_env.values())
        .map(String::as_str)
        .chain(svc.files.iter().map(|f| f.content.as_str()));
    let mut found = BTreeSet::new();
    for text in texts {
        for word in host_words(text) {
            let first = word
                .split('.')
                .next()
                .unwrap_or_default()
                .to_ascii_lowercase();
            if let Some(name) = names.iter().find(|n| **n == first) {
                found.insert(name.clone());
            }
        }
    }
    found
}

/// One service as a JPS node.
fn node(
    svc: &ServiceSpec,
    app: &Application,
    groups: &BTreeMap<&str, String>,
    registry: Option<&RegistryPull>,
) -> Value {
    let group = &groups[svc.name.as_str()];
    let mut env: BTreeMap<&str, &str> = BTreeMap::new();
    for (k, v) in svc.env.iter().chain(svc.secret_env.iter()) {
        env.insert(k, v);
    }
    let mut node = json!({
        "nodeType": "docker",
        "nodeGroup": group,
        "displayName": svc.name,
        "image": svc.image,
        "count": svc.replicas.max(1),
        "fixedCloudlets": FIXED_CLOUDLETS,
        "cloudlets": FLEXIBLE_CLOUDLETS,
        "env": env,
    });
    if !svc.command.is_empty() {
        node["entrypoint"] = command_line(&svc.command).into();
    }
    if !svc.args.is_empty() {
        node["cmd"] = command_line(&svc.args).into();
    }
    if !svc.volumes.is_empty() {
        node["volumes"] = svc
            .volumes
            .iter()
            .map(|v| Value::from(v.path.clone()))
            .collect::<Vec<_>>()
            .into();
    }
    let links: BTreeSet<String> = app
        .services
        .iter()
        .filter(|o| o.name != svc.name)
        .flat_map(|o| {
            let group = &groups[o.name.as_str()];
            reaches(svc, o)
                .into_iter()
                .map(move |alias| format!("{group}:{alias}"))
        })
        .collect();
    if !links.is_empty() {
        node["links"] = links.into_iter().collect::<Vec<_>>().into();
    }
    if let Some(r) = registry.filter(|r| r.holds(&svc.image)) {
        node["registry"] = json!({
            "url": r.host(),
            "user": r.user,
            "password": r.password,
        });
    }
    node
}

/// The JPS manifest that installs `app` as the V/AM environment `env_name`
/// in `target`'s region and group, pulling from `registry`.
pub fn manifest(
    app: &Application,
    target: &VirtuozzoTarget,
    env_name: &str,
    registry: Option<&RegistryPull>,
) -> Value {
    // Two services whose names sanitize alike get the second a suffix: a
    // node group is the one name V/AM addresses them by.
    let mut groups: BTreeMap<&str, String> = BTreeMap::new();
    let mut taken = BTreeSet::new();
    for svc in &app.services {
        let base = node_group(&svc.name);
        let mut name = base.clone();
        let mut n = 2;
        while !taken.insert(name.clone()) {
            name = format!("{base}-{n}");
            n += 1;
        }
        groups.insert(svc.name.as_str(), name);
    }
    let nodes: Vec<Value> = app
        .services
        .iter()
        .map(|svc| node(svc, app, &groups, registry))
        .collect();
    let mut m = json!({
        "type": "install",
        "name": env_name,
        "displayName": env_name,
        "nodes": nodes,
    });
    if !target.region.is_empty() {
        m["region"] = target.region.clone().into();
    }
    if !target.env_group.is_empty() {
        m["envGroups"] = json!([target.env_group]);
    }
    if app
        .services
        .iter()
        .any(|s| s.ports.iter().any(|p| p.public))
    {
        m["ssl"] = true.into();
    }
    m
}

#[cfg(test)]
#[path = "jps_tests.rs"]
mod tests;
