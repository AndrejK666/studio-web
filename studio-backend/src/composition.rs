//! Which kits run in this deployment (ADR-0079 §5): the composition switch.
//!
//! Our own kits are linked into the binary; the deployment's configuration
//! says which of them start. A kit's gear says which kit it belongs to in its
//! own module:
//!
//! ```ignore
//! inventory::submit! {
//!     crate::composition::KitGear { gear: "studio-reports", kit: "org-reports" }
//! }
//! ```
//!
//! and asks [`gear_on`] at `init`, `register_rest` and `migrations`: a gear
//! whose kit is switched off starts nothing, keeps no tables and mounts no
//! route. The core's ports ask the same question of every contribution
//! ([`contributes`], by the gear that registered it), so a switched-off kit
//! brings no MCP tool, Overview block, status part, inbox source, access rule,
//! schedule or cost meter either. A gear no kit claims is the core's: it
//! always runs.
//!
//! The setting is `vendor.studio.kits` in the configuration file:
//!
//! ```yaml
//! vendor:
//!   studio:
//!     kits:
//!       edition: studio     # `studio` (the default) or `glasshouse`
//!       enabled: all        # `all` (the default), `none`, or a list of slugs
//!       disabled: []        # slugs taken out of `enabled`
//! ```
//!
//! An **edition** is a set of kits: each built-in kit names the editions it
//! runs in (`editions` in its `kit.json`; none named is `studio`). `all` means
//! every kit of the deployment's edition. A list in `enabled` names kits of any
//! edition, so a deployment can add one kit from another edition on purpose.
//! Every kit that predates editions is `studio`'s, so a deployment that does
//! not name an edition runs exactly what it ran before.
//!
//! Both take a YAML list or one comma-separated string, so an environment
//! variable can carry them (`${STUDIO_KITS_DISABLED:-}`). A slug no kit has
//! fails the start: a typo must not leave a kit running that was meant off.
//! Switching a kit on or off needs a restart, not a rebuild.
//!
//! Beside the kits, an edition decides whether the product uses a mechanism
//! of the core. One so far, `vendor.studio.domain.labels` (ADR-0084 §8):
//!
//! ```yaml
//! vendor:
//!   studio:
//!     domain:
//!       labels: true        # the default; `false` switches labels off
//! ```
//!
//! Off, every domain type still carries the label fields, and the label
//! routes and label writes answer that labels are off ([`domain_labels_on`]).

use std::collections::BTreeSet;
use std::sync::OnceLock;

use anyhow::{Result, bail};
use serde::Deserialize;
use serde_json::Value;

/// A kit's gear, as the kit's module registers it: the gear starts only
/// while its kit is switched on.
///
/// A gear more than one kit brings is registered once per kit, and starts
/// while any of them is on: studio-spec-mapping serves the Spec mapping kit's
/// plan and the Project model kit's capabilities and requirements, so it runs
/// in an edition with Project model and without Spec mapping. What a kit
/// claims of it (its tools, its write routes) still answers only while that
/// kit is on.
pub struct KitGear {
    /// The gear's name (`#[toolkit::gear(name = …)]`).
    pub gear: &'static str,
    /// The kit it belongs to, by slug.
    pub kit: &'static str,
}

inventory::collect!(KitGear);

/// The `vendor` section this module reads.
const VENDOR: &str = "studio";

/// The edition every deployment runs unless it names another, and the one a
/// kit that names no edition belongs to.
pub const EDITION_STUDIO: &str = "studio";
/// The Glasshouse edition: a vendor opens its code to partner companies
/// (`docs/glasshouse-plan.md`).
pub const EDITION_GLASSHOUSE: &str = "glasshouse";
/// Every edition this binary knows.
pub const EDITIONS: [&str; 2] = [EDITION_STUDIO, EDITION_GLASSHOUSE];

/// Which kits run.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Composition {
    /// Every kit: the default, and what a deployment without the setting gets.
    All,
    /// Only these kits.
    Only(BTreeSet<String>),
}

impl Composition {
    /// Whether kit `slug` runs. A kit this binary does not link (an official
    /// kit, an organization's own, loaded at run time) is not the switch's to
    /// govern: it runs wherever it is installed, whatever the edition.
    pub fn kit_on(&self, slug: &str) -> bool {
        match self {
            Self::All => true,
            Self::Only(kits) => kits.contains(slug) || !linked_kits().contains(slug),
        }
    }

    /// The kits known to this binary that do not run, sorted.
    pub fn off(&self) -> Vec<String> {
        known_kits()
            .into_iter()
            .filter(|k| !self.kit_on(k))
            .collect()
    }
}

/// `vendor.studio.kits`, as written.
#[derive(Debug, Default, Deserialize)]
#[serde(deny_unknown_fields)]
struct KitsSetting {
    #[serde(default)]
    edition: Option<String>,
    #[serde(default)]
    enabled: Option<Slugs>,
    #[serde(default)]
    disabled: Option<Slugs>,
}

/// A list of slugs, written as a YAML list or one comma-separated string.
#[derive(Debug, Deserialize)]
#[serde(untagged)]
enum Slugs {
    List(Vec<String>),
    Text(String),
}

impl Slugs {
    fn items(&self) -> Vec<String> {
        let raw: Vec<&str> = match self {
            Self::List(l) => l.iter().map(String::as_str).collect(),
            Self::Text(t) => t.split(',').collect(),
        };
        raw.into_iter()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_owned)
            .collect()
    }
}

/// Every kit this binary knows: the built-in kits' slugs and every kit a gear
/// registered for.
pub fn known_kits() -> BTreeSet<String> {
    crate::kit_registry::service::builtin_catalogue()
        .into_iter()
        .map(|k| k.slug)
        .chain(
            inventory::iter::<KitGear>
                .into_iter()
                .map(|g| g.kit.to_owned()),
        )
        .collect()
}

/// [`known_kits`], read once: the set is fixed when the binary is built.
fn linked_kits() -> &'static BTreeSet<String> {
    static LINKED: OnceLock<BTreeSet<String>> = OnceLock::new();
    LINKED.get_or_init(known_kits)
}

/// The editions kit `slug` runs in.
pub fn kit_editions(slug: &str) -> Vec<String> {
    crate::kit_registry::builtin_editions(slug)
}

/// The kits of `edition`, sorted.
pub fn edition_kits(edition: &str) -> BTreeSet<String> {
    known_kits()
        .into_iter()
        .filter(|k| kit_editions(k).iter().any(|e| e == edition))
        .collect()
}

/// `vendor.studio.kits`, read; no section is the default setting.
fn setting_of(section: Option<&Value>) -> Result<KitsSetting> {
    match section.and_then(|s| s.get("kits")) {
        None | Some(Value::Null) => Ok(KitsSetting::default()),
        Some(v) => serde_json::from_value(v.clone()).map_err(|e| {
            anyhow::anyhow!("vendor.{VENDOR}.kits: {e}; write `edition`, `enabled` and `disabled`")
        }),
    }
}

/// The edition a setting names: `studio` when it names none (or an empty
/// string, as an unset environment variable renders).
fn edition_in(setting: &KitsSetting) -> Result<String> {
    let edition = setting
        .edition
        .as_deref()
        .map(str::trim)
        .filter(|e| !e.is_empty())
        .unwrap_or(EDITION_STUDIO);
    if !EDITIONS.contains(&edition) {
        bail!("vendor.{VENDOR}.kits.edition is `{edition}`; the editions are {EDITIONS:?}");
    }
    Ok(edition.to_owned())
}

/// The edition `vendor.studio` (the section, if any) names.
pub fn edition_from_vendor(section: Option<&Value>) -> Result<String> {
    edition_in(&setting_of(section)?)
}

/// The composition `vendor.studio` (the section, if any) asks for.
pub fn from_vendor(section: Option<&Value>) -> Result<Composition> {
    let setting = setting_of(section)?;
    let edition = edition_in(&setting)?;
    let known = known_kits();
    let check = |field: &str, slugs: &[String]| -> Result<()> {
        let unknown: Vec<&String> = slugs.iter().filter(|s| !known.contains(*s)).collect();
        if !unknown.is_empty() {
            bail!(
                "vendor.{VENDOR}.kits.{field} names kits this build does not have: {unknown:?}; \
                 the kits are {known:?}"
            );
        }
        Ok(())
    };
    let enabled: BTreeSet<String> = match setting.enabled.as_ref().map(Slugs::items) {
        None => edition_kits(&edition),
        Some(items) if items.len() == 1 && items[0] == "all" => edition_kits(&edition),
        Some(items) if items.len() == 1 && items[0] == "none" => BTreeSet::new(),
        Some(items) => {
            check("enabled", &items)?;
            items.into_iter().collect()
        }
    };
    let disabled = setting
        .disabled
        .as_ref()
        .map(Slugs::items)
        .unwrap_or_default();
    check("disabled", &disabled)?;
    let on: BTreeSet<String> = enabled
        .into_iter()
        .filter(|k| !disabled.contains(k))
        .collect();
    Ok(if on == known {
        Composition::All
    } else {
        Composition::Only(on)
    })
}

static CHOSEN: OnceLock<Composition> = OnceLock::new();

/// Whether labels on domain objects are on, fixed at start.
static LABELS: OnceLock<bool> = OnceLock::new();

/// `vendor.studio.domain.labels`, read: on unless it says otherwise. A YAML
/// boolean, or the string an environment variable renders
/// (`${STUDIO_DOMAIN_LABELS:-true}`); empty is the default. Anything else
/// fails the start, as a typo in the kits does.
pub fn domain_labels_from_vendor(section: Option<&Value>) -> Result<bool> {
    let v = section
        .and_then(|s| s.get("domain"))
        .and_then(|d| d.get("labels"));
    Ok(match v {
        None | Some(Value::Null) => true,
        Some(Value::Bool(b)) => *b,
        Some(Value::String(s)) => match s.trim().to_ascii_lowercase().as_str() {
            "" | "true" | "on" | "yes" | "1" => true,
            "false" | "off" | "no" | "0" => false,
            other => bail!("vendor.{VENDOR}.domain.labels is `{other}`; write true or false"),
        },
        Some(other) => bail!("vendor.{VENDOR}.domain.labels is `{other}`; write true or false"),
    })
}

/// Fix the composition for this process from its configuration, before any
/// gear starts. A second call keeps the first answer.
pub fn configure(config: &toolkit::bootstrap::AppConfig) -> Result<()> {
    let section = config.vendor.get(VENDOR);
    let edition = edition_from_vendor(section)?;
    let composition = from_vendor(section)?;
    let off = composition.off();
    if off.is_empty() {
        tracing::info!(edition, "kits: every kit is switched on");
    } else {
        tracing::info!(edition, off = ?off, "kits: switched off by vendor.{VENDOR}.kits");
    }
    let _ = CHOSEN.set(composition);
    let labels = domain_labels_from_vendor(section)?;
    tracing::info!(labels, "domain labels: vendor.{VENDOR}.domain.labels");
    let _ = LABELS.set(labels);
    Ok(())
}

#[cfg(test)]
thread_local! {
    static LABELS_OVERRIDE: std::cell::Cell<Option<bool>> = const { std::cell::Cell::new(None) };
}

/// Labels on or off in place of the process's, on this thread, until the
/// answer is dropped: an async test on a current-thread runtime keeps it
/// across its awaits.
#[cfg(test)]
#[must_use]
pub fn domain_labels_switched(on: bool) -> LabelsSwitched {
    LABELS_OVERRIDE.with(|o| o.set(Some(on)));
    LabelsSwitched
}

/// What [`domain_labels_switched`] answers; dropping it ends the override.
#[cfg(test)]
pub struct LabelsSwitched;

#[cfg(test)]
impl Drop for LabelsSwitched {
    fn drop(&mut self) {
        LABELS_OVERRIDE.with(|o| o.set(None));
    }
}

/// Run `f` with labels on or off in place of the process's, on this thread.
#[cfg(test)]
pub fn with_domain_labels<T>(on: bool, f: impl FnOnce() -> T) -> T {
    let _switched = domain_labels_switched(on);
    f()
}

/// Whether this deployment's edition uses labels on domain objects
/// (ADR-0084 §8). On until the configuration says otherwise.
pub fn domain_labels_on() -> bool {
    #[cfg(test)]
    if let Some(on) = LABELS_OVERRIDE.with(std::cell::Cell::get) {
        return on;
    }
    LABELS.get().copied().unwrap_or(true)
}

#[cfg(test)]
thread_local! {
    static OVERRIDE: std::cell::RefCell<Option<Composition>> = const { std::cell::RefCell::new(None) };
}

/// Run `f` with `composition` in place of the process's, on this thread.
#[cfg(test)]
pub fn with<T>(composition: Composition, f: impl FnOnce() -> T) -> T {
    struct Reset;
    impl Drop for Reset {
        fn drop(&mut self) {
            OVERRIDE.with(|o| *o.borrow_mut() = None);
        }
    }
    OVERRIDE.with(|o| *o.borrow_mut() = Some(composition));
    let _reset = Reset;
    f()
}

fn current_kit_on(slug: &str) -> bool {
    #[cfg(test)]
    if let Some(on) = OVERRIDE.with(|o| o.borrow().as_ref().map(|c| c.kit_on(slug))) {
        return on;
    }
    CHOSEN.get().is_none_or(|c| c.kit_on(slug))
}

/// Whether kit `slug` runs in this deployment.
pub fn kit_on(slug: &str) -> bool {
    current_kit_on(slug)
}

/// Whether kit `slug` is available in this deployment, as the portal is told
/// (`available_in_deployment`): a kit this build links runs only while it is
/// switched on; any other kit (an official kit or an organization's own,
/// loaded at run time) is not the switch's to govern, so it is available.
pub fn kit_available(slug: &str) -> bool {
    kit_on(slug) || !linked_kits().contains(slug)
}

/// The kits gear `gear` belongs to, sorted; empty for a core gear.
pub fn kits_of(gear: &str) -> Vec<&'static str> {
    let mut kits: Vec<&'static str> = inventory::iter::<KitGear>
        .into_iter()
        .filter(|g| g.gear == gear)
        .map(|g| g.kit)
        .collect();
    kits.sort_unstable();
    kits.dedup();
    kits
}

#[cfg(test)]
/// A kit gear `gear` belongs to, when it is a kit's: the first by slug when
/// several kits bring it ([`kits_of`]).
pub fn kit_of(gear: &str) -> Option<&'static str> {
    kits_of(gear).into_iter().next()
}

/// Whether gear `gear` starts: a core gear always, a kit's gear while any
/// kit that brings it is switched on.
pub fn gear_on(gear: &str) -> bool {
    let kits = kits_of(gear);
    kits.is_empty() || kits.into_iter().any(kit_on)
}

/// The kits' gears this deployment does not run, by name, sorted: those no
/// switched-on kit brings. A gear an on kit shares with an off kit runs, so
/// what it holds is written here.
pub fn gears_off() -> Vec<&'static str> {
    let mut off: Vec<&'static str> = inventory::iter::<KitGear>
        .into_iter()
        .map(|g| g.gear)
        .filter(|g| !gear_on(g))
        .collect();
    off.sort_unstable();
    off.dedup();
    off
}

/// What a kit's gear asks first at `init`: `true`, and said in the log, when
/// its kit is switched off and the gear starts nothing.
pub fn stands_down(gear: &str) -> bool {
    if gear_on(gear) {
        return false;
    }
    tracing::info!(
        gear,
        kits = ?kits_of(gear),
        "kits: no kit that brings the gear runs in this deployment; the gear does not start"
    );
    true
}

/// Whether a contribution to a core port registered by `gear` counts.
pub fn contributes(gear: &str) -> bool {
    gear_on(gear)
}

#[cfg(test)]
#[path = "composition_tests.rs"]
mod tests;
