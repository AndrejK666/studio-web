//! The routes under `/studio-vendor-code/v1`: the vendor's snapshot of its
//! code, published into a company's repository in the installation's Git.
//!
//! Who may publish is who may use both connections: the vendor's (to read its
//! repository) and the installation Git's (to write the company's). Both are
//! resolved with the caller's identity before the run is queued, so a wrong id
//! or an unreadable token is answered at once rather than found by a poll.

use std::sync::Arc;

use axum::{Extension, Router};
use toolkit::api::canonical_prelude::*;
use toolkit::api::operation_builder::{CORE_GLOBAL_BASE_LICENSE_FEATURE, LicenseFeature};
use toolkit::api::{OpenApiRegistry, OperationBuilder};
use toolkit::client_hub::{ClientHub, ClientScope};
use toolkit_canonical_errors::resource_error;
use toolkit_security::SecurityContext;
use uuid::Uuid;

use super::snapshot::ref_ok;
use super::task::{Side, SnapshotPayload, TASK_TYPE};

#[resource_error(gts_id!("cf.studio._.vendor_code.v1~"))]
pub struct VendorCodeError;

struct License;
impl AsRef<str> for License {
    fn as_ref(&self) -> &'static str {
        CORE_GLOBAL_BASE_LICENSE_FEATURE
    }
}
impl LicenseFeature for License {}

pub struct State {
    pub hub: Arc<ClientHub>,
}

fn invalid(field: &str, why: impl Into<String>) -> CanonicalError {
    VendorCodeError::invalid_argument()
        .with_field_violation(field, why.into(), "INVALID")
        .create()
}

fn unavailable(why: impl Into<String>) -> CanonicalError {
    CanonicalError::service_unavailable()
        .with_detail(why.into())
        .create()
}

/// A repository path: `owner/name`, or a GitLab group path of any depth.
pub fn repository_ok(r: &str) -> bool {
    let r = r.trim().trim_matches('/');
    r.contains('/')
        && r.split('/').all(|s| {
            !s.is_empty()
                && s != "."
                && s != ".."
                && !s.starts_with('-')
                && s.chars()
                    .all(|c| c.is_ascii_alphanumeric() || "._-".contains(c))
        })
}

/// One side of a snapshot.
#[derive(Debug)]
#[toolkit_macros::api_dto(request)]
pub struct SnapshotSideRequest {
    /// The connection that reaches the repository.
    pub connection_id: Uuid,
    /// The tenant the connection is looked up from; the caller's when absent.
    pub tenant: Option<Uuid>,
    /// `group/subgroup/name` (GitLab) or `owner/name` (GitHub).
    pub repository: String,
}

/// A snapshot to publish.
#[derive(Debug)]
#[toolkit_macros::api_dto(request)]
pub struct VendorSnapshotRequest {
    /// The vendor's repository, read through the vendor's connection.
    pub source: SnapshotSideRequest,
    /// The vendor's branch, tag or commit to take the tree of.
    pub git_ref: String,
    /// The company's repository in the installation's Git; made when missing.
    pub target: SnapshotSideRequest,
    /// The product's name in the commit's subject, "Learn v1.4 snapshot";
    /// the source repository's last segment when absent.
    pub label: Option<String>,
    /// The company the snapshot is for, as the record names it.
    pub company: Option<String>,
    /// Whether a repository made by the run is private (default true).
    pub private: Option<bool>,
}

/// The queued snapshot.
#[derive(Debug)]
#[toolkit_macros::api_dto(response)]
pub struct VendorSnapshotAcceptedDto {
    /// The studio-tasks run: `GET /studio-tasks/v1/runs/{run_id}`; its result
    /// is the snapshot's record.
    pub run_id: String,
    pub status: String,
}

fn side(
    field: &str,
    s: &SnapshotSideRequest,
    ctx: &SecurityContext,
) -> Result<Side, CanonicalError> {
    if !repository_ok(&s.repository) {
        return Err(invalid(
            &format!("{field}.repository"),
            "a repository is owner/name or group/subgroup/name",
        ));
    }
    Ok(Side {
        tenant: s.tenant.unwrap_or_else(|| ctx.subject_tenant_id()),
        connection_id: s.connection_id,
        repository: s.repository.trim().trim_matches('/').to_owned(),
    })
}

/// The payload a request asks for, checked.
pub fn payload_of(
    req: VendorSnapshotRequest,
    ctx: &SecurityContext,
) -> Result<SnapshotPayload, CanonicalError> {
    let source = side("source", &req.source, ctx)?;
    let target = side("target", &req.target, ctx)?;
    let git_ref = req.git_ref.trim().to_owned();
    if !ref_ok(&git_ref) {
        return Err(invalid("git_ref", "a branch, tag or commit"));
    }
    let label = req
        .label
        .map(|l| l.trim().to_owned())
        .filter(|l| !l.is_empty() && l.len() <= 80 && !l.contains('\n'))
        .unwrap_or_else(|| {
            let last = source.repository.rsplit('/').next().unwrap_or("Vendor");
            let mut c = last.chars();
            c.next()
                .map(|f| f.to_uppercase().collect::<String>() + c.as_str())
                .unwrap_or_default()
        });
    Ok(SnapshotPayload {
        source,
        git_ref,
        target,
        label,
        private: req.private.unwrap_or(true),
        company: req
            .company
            .map(|c| c.trim().to_owned())
            .filter(|c| !c.is_empty()),
    })
}

async fn publish_snapshot(
    Extension(ctx): Extension<SecurityContext>,
    Extension(st): Extension<Arc<State>>,
    Json(req): Json<VendorSnapshotRequest>,
) -> ApiResult<(StatusCode, JsonBody<VendorSnapshotAcceptedDto>)> {
    let payload = payload_of(req, &ctx)?;
    let connectors = crate::connectors::sdk::Connectors::new(Arc::clone(&st.hub))
        .get()
        .ok_or_else(|| unavailable("connections are not available in this deployment"))?;
    for (field, s) in [("source", &payload.source), ("target", &payload.target)] {
        connectors
            .driver_and_auth(&ctx, s.tenant, s.connection_id)
            .await
            .map_err(|e| {
                invalid(
                    &format!("{field}.connection_id"),
                    format!("the connection cannot be used: {e:#}"),
                )
            })?;
    }
    let queue = st
        .hub
        .get_scoped::<dyn crate::tasks::TaskQueue>(&ClientScope::gts_id(
            crate::tasks::TASK_QUEUE_INSTANCE_ID,
        ))
        .map_err(|_| unavailable("background work is not available in this deployment"))?;
    // One company repository takes one snapshot at a time.
    let partition = format!(
        "{}:{}",
        payload.target.connection_id, payload.target.repository
    );
    let value = serde_json::to_value(&payload)
        .map_err(|e| CanonicalError::internal(format!("{e:#}")).create())?;
    let run_id = queue
        .enqueue(
            &ctx,
            crate::tasks::sdk::NewRun {
                tenant: ctx.subject_tenant_id(),
                task_type: TASK_TYPE,
                payload: value,
                partition_key: Some(&partition),
                idempotency_key: None,
                coalesce_queued: true,
                notify_workspace_id: None,
            },
        )
        .await
        .map_err(|e| unavailable(format!("the snapshot could not be queued: {e:#}")))?;
    Ok((
        StatusCode::ACCEPTED,
        Json(VendorSnapshotAcceptedDto {
            run_id: run_id.to_string(),
            status: "queued".to_owned(),
        }),
    ))
}

pub fn register_routes(router: Router, openapi: &dyn OpenApiRegistry, state: Arc<State>) -> Router {
    let router = OperationBuilder::post("/studio-vendor-code/v1/snapshots")
        .operation_id("studio_vendor_code.create_snapshot")
        .summary("Publish the vendor's code at a ref into a company's repository")
        .description(
            "Takes the tree of the vendor's repository at `git_ref`, through the vendor's \
             connection, and pushes it as one commit, without the vendor's history, into the \
             company's repository in the installation's Git, which the run makes (empty) when it \
             is missing. The first snapshot is `main`'s first commit; a later one goes on the \
             `vendor` branch over the previous snapshot, for the company to merge. The commit's \
             trailers record the source repository, the ref and the vendor's commit. Answers 202 \
             with the studio-tasks `run_id`: follow `GET /studio-tasks/v1/runs/{run_id}`, whose \
             result is the snapshot's record.",
        )
        .tag("StudioVendorCode")
        .authenticated()
        .require_license_features::<License>([])
        .handler(publish_snapshot)
        .json_request::<VendorSnapshotRequest>(openapi, "The source, its ref and the target")
        .json_response_with_schema::<VendorSnapshotAcceptedDto>(
            openapi,
            StatusCode::ACCEPTED,
            "The run to follow",
        )
        .error_400(openapi)
        .error_401(openapi)
        .error_500(openapi)
        .register(router, openapi);

    router.layer(Extension(state))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nested_groups_are_repositories_and_paths_that_climb_are_not() {
        for good in ["frontend/learn", "glasshouse/acme/learn", "a/b/c/d.e_f-g"] {
            assert!(repository_ok(good), "{good}");
        }
        for bad in [
            "learn",
            "",
            "a//b",
            "a/../b",
            "a/-b",
            "a/b c",
            "https://x/a/b",
        ] {
            assert!(!repository_ok(bad), "{bad}");
        }
    }
}
