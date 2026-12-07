//! Labels on a project's spec documents (ADR-0084 §3.1), against the gear's
//! Postgres and the domain model's real label rules.

#![allow(clippy::expect_used, clippy::unwrap_used)]

use std::collections::HashMap;
use std::sync::Arc;

use serde_json::json;
use time::OffsetDateTime;
use toolkit_security::SecurityContext;
use uuid::Uuid;

use super::*;
use crate::documents::confirm_types_tests::Tree;
use crate::documents::entity::document;
use crate::documents::repo::DocumentsRepo;
use crate::documents::repo_tests::binding;
use crate::domain_model::port::{LabelError, RecordLabels, label_error, record_labels_for_tests};

struct Rig {
    service: DocumentsService,
    repo: Arc<DocumentsRepo>,
    workspace: Uuid,
    project: Uuid,
    other_project: Uuid,
}

impl Rig {
    async fn new() -> Self {
        let org = Uuid::new_v4();
        let workspace = Uuid::new_v4();
        let project = Uuid::new_v4();
        let other_project = Uuid::new_v4();
        let parents = HashMap::from([
            (workspace, org),
            (project, workspace),
            (other_project, workspace),
        ]);
        let repo = Arc::new(crate::documents::repo_tests::repo().await);
        let service = DocumentsService::new(Arc::clone(&repo), Arc::new(Tree { parents }));
        Self {
            service,
            repo,
            workspace,
            project,
            other_project,
        }
    }

    async fn bind(&self, project: Option<Uuid>, path: &str, state: &str) -> Uuid {
        let row = binding(
            self.workspace,
            project,
            &format!("node:{path}"),
            path,
            Some("prd"),
            state,
        );
        let id = row.id;
        self.repo.upsert_binding(row).await.expect("seed binding");
        id
    }

    async fn write(&self, project: Option<Uuid>, title: &str) -> Uuid {
        let now = OffsetDateTime::now_utc();
        let id = Uuid::new_v4();
        self.repo
            .upsert_doc(document::Model {
                id,
                tenant_id: self.workspace,
                project_id: project,
                type_key: "prd".to_string(),
                title: title.to_string(),
                content: String::new(),
                status: 0,
                conforms: false,
                validation: "{}".to_string(),
                capabilities: "[]".to_string(),
                requirements: "[]".to_string(),
                inferred_capabilities: "[]".to_string(),
                created_by: "someone".to_string(),
                created_at: now,
                updated_at: now,
            })
            .await
            .expect("seed document");
        id
    }

    async fn label(
        &self,
        vocabulary: &dyn RecordLabels,
        id: Uuid,
        add: &[&str],
        remove: &[&str],
    ) -> anyhow::Result<DocumentLabels> {
        let own = |l: &[&str]| l.iter().map(|x| (*x).to_owned()).collect::<Vec<_>>();
        self.service
            .label_spec_document(
                &ctx(),
                vocabulary,
                self.workspace,
                self.project,
                id,
                &own(add),
                &own(remove),
                LabelSource::Person,
            )
            .await
    }

    async fn labels_of(&self, id: Uuid) -> Vec<String> {
        self.service
            .spec_row_labels(&ctx(), self.workspace, self.project)
            .await
            .unwrap()
            .remove(&id.to_string())
            .map(|l| l.labels)
            .unwrap_or_default()
    }
}

fn ctx() -> SecurityContext {
    SecurityContext::builder()
        .subject_id(Uuid::from_u128(7))
        .subject_tenant_id(Uuid::from_u128(1))
        .token_scopes(vec!["*".to_string()])
        .build()
        .expect("test security context")
}

/// The organization's `audit` (every type), `stage` (an exclusive enum on
/// documents), `client` (teams only) and `pii` (documents, privileged).
async fn vocabulary(privileged: bool) -> Arc<dyn RecordLabels> {
    record_labels_for_tests(
        &ctx(),
        vec![
            ("org", "audit", None, json!({"name": "Under audit", "kind": "flag"})),
            (
                "org",
                "stage",
                None,
                json!({"name": "Stage", "kind": "enum", "exclusive": true,
                       "values": [{"value": "draft", "name": "Draft"}, {"value": "final", "name": "Final"}],
                       "applies_to": ["document"]}),
            ),
            (
                "org",
                "client",
                None,
                json!({"name": "Client", "kind": "flag", "applies_to": ["team"]}),
            ),
            (
                "org",
                "pii",
                None,
                json!({"name": "Personal data", "kind": "flag", "applies_to": ["document"],
                       "assign": "privilege:compliance.label"}),
            ),
        ],
        privileged,
    )
    .await
}

#[tokio::test]
async fn a_bound_file_and_an_authored_document_carry_labels_from_the_vocabulary() {
    let r = Rig::new().await;
    let v = vocabulary(true).await;
    let file = r.bind(Some(r.project), "docs/prd.md", "confirmed").await;
    let inherited = r.bind(None, "docs/shared.md", "detected").await;
    let written = r.write(Some(r.project), "Vision").await;

    let got = r
        .label(v.as_ref(), file, &["org/audit", "org/stage=draft"], &[])
        .await
        .unwrap();
    assert_eq!(got.labels, vec!["org/audit", "org/stage=draft"]);
    assert_eq!(got.meta["org/audit"]["source"], "person");
    // An exclusive enum replaces its value.
    let got = r
        .label(v.as_ref(), file, &["org/stage=final"], &[])
        .await
        .unwrap();
    assert_eq!(got.labels, vec!["org/audit", "org/stage=final"]);
    r.label(v.as_ref(), written, &["org/pii"], &[])
        .await
        .unwrap();
    r.label(v.as_ref(), inherited, &["org/audit"], &[])
        .await
        .unwrap();

    assert_eq!(
        r.labels_of(file).await,
        vec!["org/audit", "org/stage=final"]
    );
    assert_eq!(r.labels_of(written).await, vec!["org/pii"]);
    assert_eq!(r.labels_of(inherited).await, vec!["org/audit"]);
    // Another project inheriting the same file has labels of its own.
    assert!(
        r.service
            .spec_row_labels(&ctx(), r.workspace, r.other_project)
            .await
            .unwrap()
            .is_empty()
    );

    // Removing the last label leaves nothing behind.
    let got = r
        .label(v.as_ref(), written, &[], &["org/pii"])
        .await
        .unwrap();
    assert!(got.labels.is_empty());
    assert!(r.labels_of(written).await.is_empty());
}

#[tokio::test]
async fn a_document_label_is_refused_as_an_objects_would_be() {
    let r = Rig::new().await;
    let v = vocabulary(true).await;
    let file = r.bind(Some(r.project), "docs/prd.md", "manual").await;

    let e = r
        .label(v.as_ref(), file, &["org/client"], &[])
        .await
        .unwrap_err();
    assert!(matches!(label_error(&e), Some(LabelError::Invalid(_))));
    let e = r
        .label(v.as_ref(), file, &["org/nope"], &[])
        .await
        .unwrap_err();
    assert!(matches!(label_error(&e), Some(LabelError::NotFound(_))));
    let e = r
        .label(v.as_ref(), file, &["org/stage=gone"], &[])
        .await
        .unwrap_err();
    assert!(matches!(label_error(&e), Some(LabelError::Invalid(_))));

    let unprivileged = vocabulary(false).await;
    let e = r
        .label(unprivileged.as_ref(), file, &["org/pii"], &[])
        .await
        .unwrap_err();
    assert!(matches!(
        label_error(&e),
        Some(LabelError::PrivilegeRequired { .. })
    ));
    assert!(r.labels_of(file).await.is_empty(), "nothing was stored");

    let _off = crate::composition::domain_labels_switched(false);
    let e = r
        .label(v.as_ref(), file, &["org/audit"], &[])
        .await
        .unwrap_err();
    assert_eq!(label_error(&e), Some(&LabelError::Off));
}

#[tokio::test]
async fn only_the_projects_documents_are_labelled() {
    let r = Rig::new().await;
    let v = vocabulary(true).await;
    let rejected = r
        .bind(Some(r.project), "src/main.rs", "not_a_document")
        .await;
    let others = r
        .bind(Some(r.other_project), "docs/theirs.md", "confirmed")
        .await;
    let theirs = r.write(Some(r.other_project), "Theirs").await;

    let e = r
        .label(v.as_ref(), rejected, &["org/audit"], &[])
        .await
        .unwrap_err();
    assert_eq!(doc_label_error(&e), Some(&DocLabelError::NotADocument));
    for id in [others, theirs, Uuid::new_v4()] {
        let e = r
            .label(v.as_ref(), id, &["org/audit"], &[])
            .await
            .unwrap_err();
        assert_eq!(doc_label_error(&e), Some(&DocLabelError::NotFound));
    }
}

#[tokio::test]
async fn a_documents_labels_go_with_it() {
    let r = Rig::new().await;
    let v = vocabulary(true).await;
    let forgotten = r.bind(Some(r.project), "docs/a.md", "confirmed").await;
    let ruled_out = r.bind(Some(r.project), "docs/b.md", "detected").await;
    let deleted = r.write(Some(r.project), "Gone").await;
    let kept = r.bind(Some(r.project), "docs/c.md", "confirmed").await;
    for id in [forgotten, ruled_out, deleted, kept] {
        r.label(v.as_ref(), id, &["org/audit"], &[]).await.unwrap();
    }

    let data = r.service.data();
    data.delete_bindings(&ctx(), r.workspace, &[forgotten])
        .await
        .unwrap();
    let mut row = r
        .repo
        .get_binding(r.workspace, ruled_out)
        .await
        .unwrap()
        .unwrap();
    row.state = "not_a_document".to_string();
    data.upsert_bindings(&ctx(), &[row]).await.unwrap();
    assert!(data.delete_doc(&ctx(), r.workspace, deleted).await.unwrap());

    for id in [forgotten, ruled_out, deleted] {
        assert!(r.labels_of(id).await.is_empty(), "{id} kept its labels");
    }
    assert_eq!(r.labels_of(kept).await, vec!["org/audit"]);
}
