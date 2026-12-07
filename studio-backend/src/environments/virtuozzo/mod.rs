//! Virtuozzo Application Management (V/AM, formerly Jelastic PaaS) as a place
//! an organization's products run (ADR-0083,
//! `docs/adr/0083-virtuozzo-application-management-is-a-place-products-run.md`).
//!
//! The `virtuozzo-am` kit's code, kept in one place:
//!
//! - [`api`]: the one client of V/AM's REST API, with the connection's
//!   personal access token (ADR-0083 §5);
//! - [`jps`]: the JPS manifest a product's rendered chart becomes, one
//!   Docker node per service (ADR-0083 §3), a pure function;
//! - [`driver`]: the `virtuozzo` connection's driver, registered under
//!   studio-connector's connector-driver port by the kit's plugin gear,
//!   `virtuozzo-connector-plugin` (`plugins/virtuozzo/mod.rs`).
//!
//! It lives inside studio-environments because what it reads is that gear's:
//! the manifest is made from `research_app::Application`, and the environment
//! kind and target are the gear's model. The plugin gear reaches only
//! [`driver`] (as kubernetes-connector-plugin reaches `cluster_driver`).
//!
//! Phase 1 (this module): the connection and its test, the environment kind
//! and its target, the manifest, the client. A deploy into a `virtuozzo`
//! environment is refused until phase 2.

pub mod api;
pub(crate) mod driver;
pub mod jps;

/// The connection provider a `virtuozzo` environment runs through.
pub const PROVIDER: &str = "virtuozzo";

/// The kit everything here belongs to: an environment of this kind is added
/// or changed only where it applies and while this deployment runs it.
pub use crate::kit_registry::port::VIRTUOZZO_AM_KIT as VIRTUOZZO_KIT;

#[cfg(test)]
mod tests {
    use toolkit::client_hub::ClientHub;
    use toolkit_security::SecurityContext;
    use uuid::Uuid;

    use super::VIRTUOZZO_KIT;
    use crate::composition::{Composition, known_kits, with};
    use crate::kit_registry::port::{KitRefusal, require_kit};

    /// The gate studio-environments puts before a `virtuozzo` environment is
    /// added or changed: with the kit switched off in this deployment it is
    /// refused, naming the kit; with it on (and nothing installed to ask, as
    /// here) it passes.
    #[test]
    fn a_virtuozzo_environment_needs_its_kit_switched_on() {
        let ctx = SecurityContext::builder()
            .subject_id(Uuid::from_u128(1))
            .subject_tenant_id(Uuid::from_u128(2))
            .token_scopes(vec!["*".to_string()])
            .build()
            .unwrap();
        let hub = ClientHub::new();
        let rt = tokio::runtime::Builder::new_current_thread()
            .build()
            .unwrap();
        let ask = || rt.block_on(require_kit(&hub, &ctx, Uuid::from_u128(2), VIRTUOZZO_KIT));
        assert_eq!(VIRTUOZZO_KIT, "virtuozzo-am");
        let off = Composition::Only(
            known_kits()
                .into_iter()
                .filter(|k| k != VIRTUOZZO_KIT)
                .collect(),
        );
        match with(off, ask) {
            Err(KitRefusal::NotInstalled { kit }) => assert_eq!(kit, "virtuozzo-am"),
            other => panic!("refused for the kit, not {other:?}"),
        }
        assert!(with(Composition::All, ask).is_ok());
    }
}
