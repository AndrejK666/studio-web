//! Which browser may open an IDE: the Construct Browser check.
//!
//! Glasshouse (docs/glasshouse-plan.md) lets a partner's people work in a
//! vendor's code, and the vendor wants that code opened only on a device it
//! handed out: Construct Browser (github.com/constructorfabric/construct),
//! whose Glasshouse panel appends `Construct/<version>` to its User-Agent.
//! With [`StudioSessionConfig::require_construct_browser`] on, a launch
//! (`POST /studio-session/v1/sessions`) and every request through the IDE
//! proxy (`/studio-session/v1/ide/{id}/…`) without that token is refused with
//! 403 `DEVICE_NOT_TRUSTED`, so a session link copied into Chrome does not
//! open the IDE.
//!
//! **This is a demo-grade device check, not a security boundary.** A
//! User-Agent is whatever the client says it is: any browser extension, curl
//! or devtools "network conditions" panel can send `Construct/1.0`. It keeps
//! an honest person in the right browser and shows the product's shape; a
//! real device check needs something the device proves (a client certificate,
//! a platform attestation, a key held by the browser), which this is not.
//!
//! Two more limits, both by construction:
//! - A Docker (Loopback) session is opened by the browser directly on its
//!   published port and never passes the backend, so only the launch is
//!   checked there. The Kubernetes driver, which every deployed stand runs,
//!   proxies every request through here and is checked throughout.
//! - The setting is not tied to the Glasshouse edition. A Glasshouse
//!   deployment that wants the check turns it on (`STUDIO_IDE_REQUIRES_CONSTRUCT`
//!   / Helm `backend.sessions.requireConstructBrowser`); coupling it to the
//!   edition would lock every person testing a Glasshouse stand in plain
//!   Chrome out of the IDE, for a check that protects nothing a spoofed
//!   header cannot get past.
//!
//! [`StudioSessionConfig::require_construct_browser`]: super::config::StudioSessionConfig::require_construct_browser

use axum::http::{HeaderMap, header};

/// The product token Construct Browser adds to its User-Agent, before its
/// version.
pub const CONSTRUCT_PRODUCT: &str = "Construct";

/// The refusal's machine-readable reason (`context.reason` of the 403), what
/// the portal branches on to tell the person which browser to use.
pub const DEVICE_NOT_TRUSTED: &str = "DEVICE_NOT_TRUSTED";

/// Whether `user_agent` carries the `Construct/<version>` product token.
///
/// A token, not a substring: it starts the header or follows whitespace, and
/// a version follows the slash, so `NotConstruct/1` or a bare `Construct/`
/// is not it. Spoofable all the same — see the module's documentation.
pub fn is_construct_browser(user_agent: Option<&str>) -> bool {
    let Some(ua) = user_agent else {
        return false;
    };
    ua.split_whitespace().any(|token| {
        token
            .strip_prefix(CONSTRUCT_PRODUCT)
            .and_then(|rest| rest.strip_prefix('/'))
            .is_some_and(|version| !version.is_empty())
    })
}

/// Whether a request with these headers may open an IDE: always when the
/// check is off, and only from Construct Browser when it is on.
pub fn device_allowed(required: bool, headers: &HeaderMap) -> bool {
    !required
        || is_construct_browser(
            headers
                .get(header::USER_AGENT)
                .and_then(|v| v.to_str().ok()),
        )
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::http::HeaderValue;

    const CHROME: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 \
                          (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

    #[test]
    fn construct_browser_is_known_by_its_product_token() {
        assert!(is_construct_browser(Some(&format!(
            "{CHROME} Construct/0.4.2"
        ))));
        assert!(is_construct_browser(Some("Construct/1")));
        assert!(is_construct_browser(Some(&format!(
            "{CHROME} Construct/0.4.2 Electron/33.0.0"
        ))));
    }

    #[test]
    fn anything_else_is_not_construct_browser() {
        assert!(!is_construct_browser(None));
        assert!(!is_construct_browser(Some("")));
        assert!(!is_construct_browser(Some(CHROME)));
        // The token needs a version and must be a token of its own.
        assert!(!is_construct_browser(Some(&format!("{CHROME} Construct/"))));
        assert!(!is_construct_browser(Some(&format!("{CHROME} Construct"))));
        assert!(!is_construct_browser(Some(&format!(
            "{CHROME} NotConstruct/1.0"
        ))));
        assert!(!is_construct_browser(Some("construct/1.0")));
    }

    #[test]
    fn the_check_off_lets_every_browser_in() {
        assert!(device_allowed(false, &HeaderMap::new()));
        let mut chrome = HeaderMap::new();
        chrome.insert(header::USER_AGENT, HeaderValue::from_static(CHROME));
        assert!(device_allowed(false, &chrome));
    }

    #[test]
    fn the_check_on_lets_only_construct_browser_in() {
        assert!(!device_allowed(true, &HeaderMap::new()));
        let mut chrome = HeaderMap::new();
        chrome.insert(header::USER_AGENT, HeaderValue::from_static(CHROME));
        assert!(!device_allowed(true, &chrome));
        let mut construct = HeaderMap::new();
        construct.insert(
            header::USER_AGENT,
            HeaderValue::from_static("Mozilla/5.0 Chrome/131.0.0.0 Construct/0.4.2"),
        );
        assert!(device_allowed(true, &construct));
    }
}
