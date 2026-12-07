//! Labels on a project's spec documents (ADR-0084 §3.1).
//!
//! A spec row is not a domain object: it is a repository file bound to a
//! type, or a document written in Studio. Its labels are the same words as
//! an object's — the organization's, the project's and the kits'
//! vocabularies — but this gear keeps them, one record per document per
//! project ([`super::entity::document_label`]), next to the binding.
//!
//! What a label may be is not decided here: every change is checked by the
//! domain model's [`RecordLabels`] port as the type `document`, so the
//! vocabulary, `applies_to`, an exclusive enum and `assign: privilege:` are
//! the same rules with the same refusals as on an object. Who may label a
//! document is this gear's: whoever may change its binding in the project.
//!
//! A document's labels go with it: deleting an authored document, forgetting
//! a binding or ruling the file not a document drops them
//! ([`super::data::DocumentsData::drop_document_labels`]).

use std::collections::HashMap;
use std::fmt;

use anyhow::Result;
use serde_json::{Map, Value, json};
use time::OffsetDateTime;
use toolkit_security::SecurityContext;
use uuid::Uuid;

use super::entity::document_label;
use super::repo::document_label_id;
use super::service::DocumentsService;
use crate::domain_model::port::{DOCUMENT_ENTITY, LabelSource, RecordLabels};

/// A repository file bound to a type.
pub const SUBJECT_BINDING: &str = "binding";
/// A document written in Studio.
pub const SUBJECT_DOCUMENT: &str = "document";

/// Why a document could not be labelled, before the vocabulary was asked.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DocLabelError {
    /// No binding or document of that id the project has.
    NotFound,
    /// A file ruled not a document, or not yet bound to a type: it is not
    /// one of the project's documents.
    NotADocument,
}

impl fmt::Display for DocLabelError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::NotFound => f.write_str("no such document in this project"),
            Self::NotADocument => f.write_str(
                "this file is not one of the project's documents: bind it to a type first",
            ),
        }
    }
}

impl std::error::Error for DocLabelError {}

/// One document's labels, as the label route and a spec row answer them.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct DocumentLabels {
    pub labels: Vec<String>,
    /// `{ id: { source, by, at } }`.
    pub meta: Map<String, Value>,
}

impl DocumentLabels {
    fn of(row: &document_label::Model) -> Self {
        Self {
            labels: row
                .labels
                .as_array()
                .map(|a| {
                    a.iter()
                        .filter_map(|v| v.as_str().map(str::to_owned))
                        .collect()
                })
                .unwrap_or_default(),
            meta: row.label_meta.as_object().cloned().unwrap_or_default(),
        }
    }
}

impl DocumentsService {
    /// Which kind of document `id` is in `project_id`: a binding the project
    /// sees (its own or the workspace's) that names a document, or an
    /// authored document it sees.
    async fn label_subject(
        &self,
        ctx: &SecurityContext,
        workspace_id: Uuid,
        project_id: Uuid,
        id: Uuid,
    ) -> Result<&'static str> {
        let data = self.data();
        if let Some(b) = data.get_binding(ctx, workspace_id, id).await? {
            if b.project_id.is_some_and(|p| p != project_id) {
                return Err(DocLabelError::NotFound.into());
            }
            if b.state == "not_a_document" {
                return Err(DocLabelError::NotADocument.into());
            }
            return Ok(SUBJECT_BINDING);
        }
        if let Some(d) = data.get_doc(ctx, workspace_id, id).await? {
            if d.project_id.is_some_and(|p| p != project_id) {
                return Err(DocLabelError::NotFound.into());
            }
            return Ok(SUBJECT_DOCUMENT);
        }
        Err(DocLabelError::NotFound.into())
    }

    /// Add and remove labels on one of a project's documents (a spec row's
    /// `id`), checked by `vocabulary` as the type `document` in the project.
    /// The caller has authorized the project. Answers the labels it carries
    /// now; removing the last drops the record.
    #[allow(clippy::too_many_arguments)]
    pub async fn label_spec_document(
        &self,
        ctx: &SecurityContext,
        vocabulary: &dyn RecordLabels,
        workspace_id: Uuid,
        project_id: Uuid,
        id: Uuid,
        add: &[String],
        remove: &[String],
        source: LabelSource,
    ) -> Result<DocumentLabels> {
        crate::domain_model::port::require_labels_on()?;
        let kind = self
            .label_subject(ctx, workspace_id, project_id, id)
            .await?;
        let data = self.data();
        let current = data
            .get_document_label(ctx, workspace_id, project_id, id)
            .await?
            .map(|r| DocumentLabels::of(&r))
            .unwrap_or_default();
        // The vocabularies are the organization's: asked as the caller acting
        // in it, whatever tenant the token names.
        let org_ctx = data.in_org_of(ctx, project_id).await;
        let change = vocabulary
            .change(
                &org_ctx,
                Some(project_id),
                DOCUMENT_ENTITY,
                &current.labels,
                &current.meta,
                add,
                remove,
                source,
            )
            .await?;
        if change.labels == current.labels && change.meta == current.meta {
            return Ok(current);
        }
        data.put_document_label(
            ctx,
            document_label::Model {
                id: document_label_id(project_id, id),
                tenant_id: workspace_id,
                project_id,
                subject_kind: kind.to_owned(),
                subject_id: id,
                labels: json!(change.labels),
                label_meta: Value::Object(change.meta.clone()),
                updated_at: OffsetDateTime::now_utc(),
            },
        )
        .await?;
        Ok(DocumentLabels {
            labels: change.labels,
            meta: change.meta,
        })
    }

    /// The labels a project put on its documents, by the spec row's `id`.
    pub async fn spec_row_labels(
        &self,
        ctx: &SecurityContext,
        workspace_id: Uuid,
        project_id: Uuid,
    ) -> Result<HashMap<String, DocumentLabels>> {
        Ok(self
            .data()
            .list_document_labels(ctx, workspace_id, project_id)
            .await?
            .iter()
            .map(|r| (r.subject_id.to_string(), DocumentLabels::of(r)))
            .collect())
    }
}

/// The `DocLabelError` an error carries, if it is one.
pub fn doc_label_error(e: &anyhow::Error) -> Option<&DocLabelError> {
    e.downcast_ref::<DocLabelError>()
}

#[cfg(test)]
#[path = "doc_labels_tests.rs"]
mod tests;
