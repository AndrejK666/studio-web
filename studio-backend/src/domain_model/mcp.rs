//! The Studio domain model as MCP tools (`crate::mcp`): Studio's own types and
//! objects, not a project's domain model (what a project's documents say,
//! `crate::documents::mcp`).
//!
//! Reads, and the model edits the gear records as versions: a field added,
//! changed or removed is one version with its inverse, so whatever an agent
//! does to the model, `domain_model_revert` undoes. Objects and relations are
//! not offered for writing, because nothing records a version of them.
//!
//! Labels are the one exception (ADR-0084 §6): an agent sets and removes
//! labels itself, with its person's rights, and every label it sets is
//! recorded as an agent's (`actor: agent`) with that person as `by`, so it
//! can be seen and taken off.

use serde_json::{Map, Value, json};

use crate::mcp::sdk::{Api, Effect, Run, Tool, ToolError, ToolFuture, object, optional_text};

/// The most objects one `domain_label_objects` call labels: one `label`
/// operation each, within `POST /mutate`'s 500.
const LABEL_OBJECTS_MAX: usize = 200;

pub fn tools() -> Vec<Tool> {
    vec![
        Tool {
            name: "domain_model_types",
            description: "Every type of the Studio domain model (Studio's own objects, not a \
                project's: that is `project_domain_model_facts`) with its fields and \
                relations, as stored. Most fields live on base types: a type lists what it declares and \
                names what it `extends`. To see one type with everything it inherits, call \
                `domain_type`. Large: call it once and keep the answer.",
            input_schema: || object(json!({}), &[]),
            effect: Effect::Read,
            experimental: false,
            run: Run::Get("/studio-domain-model/v1/types"),
        },
        Tool {
            name: "domain_type",
            description: "One domain type as it actually is: every field, its own and \
                inherited (each marked with where it comes from), and every relation it or \
                its bases take part in. Use it before writing code or a spec that names the \
                type's fields.",
            input_schema: || {
                object(
                    json!({ "id": { "type": "string",
                        "description": "The type: an ontology id such as `project`, or a node type id." } }),
                    &["id"],
                )
            },
            effect: Effect::Read,
            experimental: false,
            run: Run::Get("/studio-domain-model/v1/types/{id}"),
        },
        Tool {
            name: "domain_type_conformance",
            description: "How the objects already stored measure up against a type as it is \
                now: how many conform, which fields are missing or wrongly shaped, and which \
                fields they carry that the type no longer declares. Call it after a model \
                change to see what it does to existing data.",
            input_schema: || {
                object(
                    json!({ "id": { "type": "string", "description": "The type, as for `domain_type`." } }),
                    &["id"],
                )
            },
            effect: Effect::Read,
            experimental: false,
            run: Run::Get("/studio-domain-model/v1/types/{id}/conformance"),
        },
        Tool {
            name: "domain_model_query",
            description: "Read the objects of one type: filtered with `where` (Hasura-style: \
                `{\"status\": {\"_eq\": \"active\"}}`, operators _eq _neq _gt _gte _lt _lte _in \
                _nin _contains _ilike _nilike _is_null, combined with _and _or _not), ordered, projected to \
                `fields`, with declared relations followed through `include` up to three \
                levels. A type reads the types that extend it too (each row names its own \
                `entity`); `{\"_type\": {\"_in\": [...]}}` in `where` narrows by it. Pages go \
                by `cursor`: send back an answer's `next_cursor` for the rows after it. \
                `aggregate` counts the matches per group, with sums, averages, minimums and \
                maximums. A field or relation the type does not have is refused with the list \
                of what it has. Experimental: the shape may change.",
            input_schema: || {
                object(
                    json!({
                        "type": { "type": "string", "description": "The type to read, as for `domain_type`." },
                        "project_id": { "type": "string", "description": "Only this project's objects." },
                        "project_ids": { "type": "array", "items": { "type": "string" }, "maxItems": 200,
                            "description": "Several projects' objects at once; each must be one you may read. Not with `project_id`." },
                        "where": { "type": "object" },
                        "order_by": { "type": "array", "items": { "type": "object",
                            "properties": { "field": { "type": "string" },
                                "direction": { "type": "string", "enum": ["asc", "desc"] } } } },
                        "fields": { "type": "array", "items": { "type": "string" } },
                        "include": { "type": "object",
                            "description": "Relation name to {where, order_by, fields, limit, include}." },
                        "offset": { "type": "integer", "minimum": 0,
                            "description": "Rows to skip. Prefer `cursor`; not with it." },
                        "cursor": { "type": "string",
                            "description": "The previous answer's `next_cursor`, with the same type, project, where and order_by." },
                        "aggregate": { "type": "object",
                            "description": "Counts per group of the matches, answered as `groups`.",
                            "properties": {
                                "group_by": { "type": "array", "items": { "type": "string" }, "maxItems": 3 },
                                "bucket": { "type": "object",
                                    "description": "A grouped timestamp field to `day`, `week` or `month`.",
                                    "additionalProperties": { "type": "string", "enum": ["day", "week", "month"] } },
                                "sum": { "type": "array", "items": { "type": "string" } },
                                "avg": { "type": "array", "items": { "type": "string" } },
                                "min": { "type": "array", "items": { "type": "string" } },
                                "max": { "type": "array", "items": { "type": "string" } }
                            } },
                        "limit": { "type": "integer", "minimum": 1, "maximum": 200 }
                    }),
                    &["type"],
                )
            },
            effect: Effect::Read,
            experimental: true,
            run: Run::Post {
                path: "/studio-domain-model/v1/query",
                query: &[],
            },
        },
        Tool {
            name: "domain_labels",
            description: "The labels objects can carry where you are (ADR-0084): the \
                organization's (`org/<key>`) and, with `project_id`, that project's own \
                (`project/<key>`). A flag is set as its id; an enum as `<id>=<value>` with one \
                of its `values`; `applies_to` names the types it may be set on. Labels on an \
                object are in its `_labels`; `domain_model_query` filters by one with \
                `{\"_labels\": {\"_contains\": \"org/audit\"}}`.",
            input_schema: || object(json!({ "project_id": crate::mcp::sdk::project_id() }), &[]),
            effect: Effect::Read,
            experimental: true,
            run: Run::Get("/studio-domain-model/v1/labels"),
        },
        Tool {
            name: "domain_label_objects",
            description: "Add and remove labels on domain objects, by object id, with your \
                person's rights: the labels must be in the vocabulary the object's place sees \
                (`domain_labels`). Each label you add is recorded as set by an agent for your \
                person, so people can see it and take it off. Setting another value of an \
                exclusive enum replaces the one the object had; removing `org/client` removes \
                any value of it. Tell your person what you are labelling. Answers each \
                object's labels now.",
            input_schema: || {
                object(
                    json!({
                        "ids": { "type": "array", "items": { "type": "string" },
                            "minItems": 1, "maxItems": LABEL_OBJECTS_MAX,
                            "description": "The objects' ids, as `domain_model_query` answers them." },
                        "add": { "type": "array", "items": { "type": "string" },
                            "description": "Label ids to set: `org/audit`, `org/client=acme`." },
                        "remove": { "type": "array", "items": { "type": "string" },
                            "description": "Label ids to take off." }
                    }),
                    &["ids"],
                )
            },
            effect: Effect::Write,
            experimental: true,
            run: Run::Custom(label_objects),
        },
        Tool {
            name: "domain_model_graph",
            description: "The model as a graph, as last synced into Graph Storage: object \
                types and their inherits/declares edges. For how the types connect; the \
                fields themselves are in `domain_type`.",
            input_schema: || object(json!({}), &[]),
            effect: Effect::Read,
            experimental: false,
            run: Run::Get("/studio-domain-model/v1/model/graph"),
        },
        Tool {
            name: "domain_model_versions",
            description: "The model's change history, newest first: each version's number, \
                who made it and when, a one-line summary, and the patch with its inverse. \
                The number is what `domain_model_revert` takes.",
            input_schema: || object(json!({}), &[]),
            effect: Effect::Read,
            experimental: false,
            run: Run::Get("/studio-domain-model/v1/model/versions"),
        },
        Tool {
            name: "domain_type_add_field",
            description: "Add a field to a domain type the model defines. Recorded as a model \
                version, so `domain_model_revert` undoes it. Tell your person what you are \
                adding before you call it: the model is shared by everyone in the organization.",
            input_schema: || {
                object(
                    json!({
                        "id": { "type": "string", "description": "The type, as for `domain_type`." },
                        "name": { "type": "string", "description": "The new field's name." },
                        "type": { "type": "string",
                            "description": "A domain-model type expression: `string`, `integer`, `EntityId`, …" },
                        "description": { "type": "string" },
                        "required": { "type": "boolean" }
                    }),
                    &["id", "name", "type"],
                )
            },
            effect: Effect::Write,
            experimental: true,
            run: Run::Post {
                path: "/studio-domain-model/v1/types/{id}/fields",
                query: &[],
            },
        },
        Tool {
            name: "domain_type_edit_field",
            description: "Rename a field a type declares, change its type, its description, or \
                whether it is required. A rename also moves the stored objects onto the new \
                name unless `migrate` is false. Only the type's own fields: an inherited one \
                is edited on the base that declares it (`domain_type` says which). Recorded \
                as a model version; ask your person first.",
            input_schema: || {
                object(
                    json!({
                        "id": { "type": "string", "description": "The type, as for `domain_type`." },
                        "name": { "type": "string", "description": "The field to change." },
                        "rename_to": { "type": "string" },
                        "type": { "type": "string" },
                        "description": { "type": "string" },
                        "required": { "type": "boolean" },
                        "migrate": { "type": "boolean", "description": "Move stored objects on a rename. Default true." }
                    }),
                    &["id", "name"],
                )
            },
            effect: Effect::Destructive,
            experimental: true,
            run: Run::Patch("/studio-domain-model/v1/types/{id}/fields/{name}"),
        },
        Tool {
            name: "domain_type_remove_field",
            description: "Remove a field from a type's definition. Stored objects keep what \
                they hold under it; `domain_type_conformance` then reports it as undeclared. \
                Recorded as a model version; ask your person first.",
            input_schema: || {
                object(
                    json!({
                        "id": { "type": "string", "description": "The type, as for `domain_type`." },
                        "name": { "type": "string", "description": "The field to remove." }
                    }),
                    &["id", "name"],
                )
            },
            effect: Effect::Destructive,
            experimental: true,
            run: Run::Delete("/studio-domain-model/v1/types/{id}/fields/{name}"),
        },
        Tool {
            name: "domain_model_revert",
            description: "Restore the model to an earlier version from `domain_model_versions`, \
                by applying the inverse of every change since. The revert is a new version \
                itself, so it can be reverted too. Refused when a change in the range has no \
                inverse (an import of a whole model). Ask your person first.",
            input_schema: || {
                object(
                    json!({ "to": { "type": "integer", "minimum": 0,
                        "description": "The version to restore." } }),
                    &["to"],
                )
            },
            effect: Effect::Destructive,
            experimental: true,
            run: Run::Post {
                path: "/studio-domain-model/v1/model/revert",
                query: &[],
            },
        },
    ]
}

/// `domain_label_objects`: one `label` operation per object, in one
/// `POST /mutate`, recorded as an agent's.
fn label_objects(api: Api, args: Map<String, Value>) -> ToolFuture {
    Box::pin(async move {
        let list = |name: &str| -> Vec<Value> {
            args.get(name)
                .and_then(Value::as_array)
                .map(|l| {
                    l.iter()
                        .filter_map(Value::as_str)
                        .map(|x| Value::String(x.trim().to_owned()))
                        .collect()
                })
                .unwrap_or_default()
        };
        let ids = list("ids");
        let (add, remove) = (list("add"), list("remove"));
        if ids.is_empty() || ids.len() > LABEL_OBJECTS_MAX {
            return Err(ToolError::new(format!(
                "`ids` names 1 to {LABEL_OBJECTS_MAX} objects"
            )));
        }
        if add.is_empty() && remove.is_empty() {
            return Err(ToolError::new("name labels to `add` or `remove`"));
        }
        let operations: Vec<Value> = ids
            .into_iter()
            .map(|id| json!({ "op": "label", "id": id, "add": add, "remove": remove }))
            .collect();
        let mut query = Vec::new();
        if let Some(org) = optional_text(&args, "organization_id") {
            query.push(("organization_id".to_owned(), org));
        }
        api.post(
            "/studio-domain-model/v1/mutate",
            &query,
            &json!({ "operations": operations, "actor": "agent" }),
        )
        .await
    })
}
