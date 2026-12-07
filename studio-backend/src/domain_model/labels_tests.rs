//! Labels on domain objects (ADR-0084), over the in-memory store: the ids,
//! the definitions, the vocabularies, setting labels, and every other write
//! keeping them. The read model's half is in `mirror_tests.rs`.

use std::sync::Arc;

use async_trait::async_trait;
use serde_json::{Value, json};
use toolkit_security::SecurityContext;
use uuid::Uuid;

use super::*;
use crate::domain_model::mutate::{self, LabelWriter, MutateError, Operation};
use crate::domain_model::query::Query;
use crate::domain_model::store::InMemoryDomainStore;
use crate::domain_model::validate::ValidateMode;

const PROJECT: Uuid = Uuid::from_u128(0x9001);
const OTHER_PROJECT: Uuid = Uuid::from_u128(0x9002);

fn ctx() -> SecurityContext {
    SecurityContext::builder()
        .subject_id(Uuid::from_u128(7))
        .subject_tenant_id(Uuid::from_u128(1))
        .token_scopes(vec!["*".to_string()])
        .build()
        .expect("test security context")
}

/// Holds `labels.manage` in [`PROJECT`] only.
struct ProjectKeeper;

#[async_trait]
impl LabelRights for ProjectKeeper {
    async fn holds(&self, _: &SecurityContext, project: Option<Uuid>, privilege: &str) -> bool {
        project == Some(PROJECT) && privilege == MANAGE_PRIVILEGE
    }
}

fn def(v: Value) -> LabelDef {
    serde_json::from_value(v).expect("a label definition")
}

fn ops(v: Value) -> Vec<Operation> {
    serde_json::from_value(v).expect("operations")
}

/// A service with the organization's `audit` and `client`, and
/// [`PROJECT`]'s `blocked`.
async fn service() -> DomainModelService {
    let s = DomainModelService::new(Arc::new(InMemoryDomainStore::default()));
    s.put_label(
        &ctx(),
        &EveryRight,
        NS_ORG,
        "audit",
        None,
        def(json!({
            "name": "Under audit", "kind": "flag", "color": "warning", "icon": "lucide:shield"
        })),
    )
    .await
    .expect("org/audit");
    s.put_label(
        &ctx(),
        &EveryRight,
        NS_ORG,
        "client",
        None,
        def(json!({
            "name": "Client", "kind": "enum", "exclusive": true,
            "values": [{"value": "acme", "name": "Acme"}, {"value": "globex", "name": "Globex"}],
            "applies_to": ["team"]
        })),
    )
    .await
    .expect("org/client");
    s.put_label(
        &ctx(),
        &EveryRight,
        NS_PROJECT,
        "blocked",
        Some(PROJECT),
        def(json!({
            "name": "Blocked by vendor", "kind": "flag"
        })),
    )
    .await
    .expect("project/blocked");
    s
}

/// A team in [`PROJECT`], and its id.
async fn team(s: &DomainModelService, key: &str) -> String {
    let applied = mutate::run(
        s,
        &ctx(),
        ops(json!([{"op": "upsert", "type": "team", "key": key,
            "project_id": PROJECT.to_string(), "value": {"name": key}}])),
        ValidateMode::Off,
    )
    .await
    .unwrap_or_else(|e| panic!("{e:?}"));
    applied.results[0]["id"].as_str().unwrap().to_owned()
}

async fn label(
    s: &DomainModelService,
    id: &str,
    add: &[&str],
    remove: &[&str],
) -> anyhow::Result<Vec<String>> {
    let own = |l: &[&str]| l.iter().map(|x| (*x).to_owned()).collect::<Vec<_>>();
    s.label_object(
        &ctx(),
        &EveryRight,
        id,
        &own(add),
        &own(remove),
        LabelSource::Person,
    )
    .await
}

async fn stored(s: &DomainModelService, id: &str) -> Value {
    s.store
        .get_object(&ctx(), id)
        .await
        .unwrap()
        .expect("the object")
        .value
}

#[test]
fn a_label_id_is_a_namespace_a_key_and_maybe_a_value() {
    let r = LabelRef::parse("org/client=acme").unwrap();
    assert_eq!((r.namespace.as_str(), r.key.as_str()), ("org", "client"));
    assert_eq!(r.value.as_deref(), Some("acme"));
    assert_eq!(r.key_id(), "org/client");
    assert_eq!(r.id(), "org/client=acme");
    assert_eq!(
        LabelRef::parse("kit:compliance/pii").unwrap().namespace,
        "kit:compliance"
    );
    for bad in [
        "audit",
        "/audit",
        "org/",
        "org/Audit",
        "org/a b",
        "org/client=",
        "org/x=Y",
    ] {
        assert!(LabelRef::parse(bad).is_err(), "{bad}");
    }
}

#[test]
fn a_definition_is_checked_on_its_own() {
    let ok = def(json!({"name": "Audit", "kind": "flag"}));
    assert_eq!(ok.applies_to, vec!["*"]);
    assert_eq!(ok.assign, ASSIGN_MEMBERS);
    ok.check().unwrap();
    for (bad, says) in [
        (json!({"name": " ", "kind": "flag"}), "name"),
        (json!({"name": "A", "kind": "text"}), "kind"),
        (
            json!({"name": "A", "kind": "flag", "values": [{"value": "x", "name": "X"}]}),
            "flag",
        ),
        (json!({"name": "A", "kind": "enum"}), "enum"),
        (
            json!({"name": "A", "kind": "enum", "values": [
            {"value": "x", "name": "X"}, {"value": "x", "name": "Again"}]}),
            "twice",
        ),
        (
            json!({"name": "A", "kind": "flag", "color": "#ff0000"}),
            "theme token",
        ),
        (
            json!({"name": "A", "kind": "flag", "icon": "shield"}),
            "lucide",
        ),
        (
            json!({"name": "A", "kind": "flag", "applies_to": []}),
            "applies_to",
        ),
        (
            json!({"name": "A", "kind": "flag", "assign": "admins"}),
            "assign",
        ),
    ] {
        let e = def(bad.clone()).check().unwrap_err();
        assert!(e.contains(says), "{bad}: {e}");
    }
    let guarded = def(json!({"name": "A", "kind": "flag", "assign": "privilege:labels.manage"}));
    guarded.check().unwrap();
    assert_eq!(guarded.privilege(), Some("labels.manage"));
}

#[tokio::test]
async fn a_place_sees_the_organizations_labels_and_its_projects_own() {
    let s = service().await;
    let ids = |v: &Vocabulary| v.entries.iter().map(LabelEntry::id).collect::<Vec<_>>();
    let org = s.label_vocabulary(&ctx(), None).await.unwrap();
    assert_eq!(ids(&org), ["org/audit", "org/client"]);
    let project = s.label_vocabulary(&ctx(), Some(PROJECT)).await.unwrap();
    assert_eq!(
        ids(&project),
        ["org/audit", "org/client", "project/blocked"]
    );
    let other = s
        .label_vocabulary(&ctx(), Some(OTHER_PROJECT))
        .await
        .unwrap();
    assert_eq!(ids(&other), ["org/audit", "org/client"]);

    let entry = project
        .entries
        .iter()
        .find(|e| e.key == "client")
        .unwrap()
        .to_json();
    assert_eq!(entry["source"], "org");
    assert_eq!(entry["level"], "organization");
    assert_eq!(entry["state"], "active");
    assert_eq!(entry["applies_to"], json!(["team"]));
    let blocked = project
        .entries
        .iter()
        .find(|e| e.key == "blocked")
        .unwrap()
        .to_json();
    assert_eq!(blocked["project_id"], json!(PROJECT));
    assert_eq!(blocked["updated_by"], json!(Uuid::from_u128(7).to_string()));
}

#[tokio::test]
async fn a_vocabulary_is_kept_by_labels_manage_at_its_level() {
    let s = service().await;
    let flag = || def(json!({"name": "X", "kind": "flag"}));
    let e = s
        .put_label(&ctx(), &NoRights, NS_ORG, "x", None, flag())
        .await
        .unwrap_err();
    assert_eq!(label_error(&e), Some(&LabelError::ManageRequired));
    let e = s
        .put_label(&ctx(), &ProjectKeeper, NS_ORG, "x", None, flag())
        .await
        .unwrap_err();
    assert_eq!(label_error(&e), Some(&LabelError::ManageRequired));
    s.put_label(
        &ctx(),
        &ProjectKeeper,
        NS_PROJECT,
        "x",
        Some(PROJECT),
        flag(),
    )
    .await
    .expect("the project's keeper keeps the project's words");
    for (ns, project) in [(NS_ORG, Some(PROJECT)), (NS_PROJECT, None), ("kit:x", None)] {
        let e = s
            .put_label(&ctx(), &EveryRight, ns, "y", project, flag())
            .await
            .unwrap_err();
        assert!(
            matches!(label_error(&e), Some(LabelError::Invalid(_))),
            "{e}"
        );
    }
    let e = s
        .put_label(
            &ctx(),
            &EveryRight,
            NS_ORG,
            "y",
            None,
            def(json!({
            "name": "Y", "kind": "flag", "applies_to": ["no-such-type"]})),
        )
        .await
        .unwrap_err();
    assert!(e.to_string().contains("no-such-type"), "{e}");
}

#[tokio::test]
async fn labels_are_set_replaced_and_removed_with_who_set_them() {
    let s = service().await;
    let t = team(&s, "core").await;
    assert_eq!(
        label(
            &s,
            &t,
            &["org/audit", "org/client=acme", "project/blocked"],
            &[]
        )
        .await
        .unwrap(),
        ["org/audit", "org/client=acme", "project/blocked"]
    );
    let v = stored(&s, &t).await;
    assert_eq!(v["_label_meta"]["org/audit"]["source"], "person");
    assert_eq!(
        v["_label_meta"]["org/audit"]["by"],
        Uuid::from_u128(7).to_string()
    );
    assert!(v["_label_meta"]["org/audit"]["at"].is_string());

    // `client` is exclusive: another value replaces the one it had.
    assert_eq!(
        label(&s, &t, &["org/client=globex"], &[]).await.unwrap(),
        ["org/audit", "project/blocked", "org/client=globex"]
    );
    let v = stored(&s, &t).await;
    assert!(v["_label_meta"].get("org/client=acme").is_none());
    // A key without a value removes whichever value it has.
    assert_eq!(
        label(&s, &t, &[], &["org/client", "project/blocked"])
            .await
            .unwrap(),
        ["org/audit"]
    );
    // Setting what is there, or removing what is not, changes nothing.
    assert_eq!(
        label(&s, &t, &["org/audit"], &["org/nothing"])
            .await
            .unwrap(),
        ["org/audit"]
    );
}

#[tokio::test]
async fn a_label_must_exist_where_the_object_is_and_fit_it() {
    let s = service().await;
    let t = team(&s, "core").await;
    let refused = |r: anyhow::Result<Vec<String>>| {
        let e = r.unwrap_err();
        label_error(&e)
            .cloned()
            .unwrap_or_else(|| panic!("not a label refusal: {e}"))
    };
    assert!(matches!(
        refused(label(&s, &t, &["org/unknown"], &[]).await),
        LabelError::NotFound(_)
    ));
    assert!(matches!(
        refused(label(&s, &t, &["kit:compliance/pii"], &[]).await),
        LabelError::Invalid(_)
    ));
    assert!(matches!(
        refused(label(&s, &t, &["org/audit=yes"], &[]).await),
        LabelError::Invalid(_)
    ));
    assert!(matches!(
        refused(label(&s, &t, &["org/client"], &[]).await),
        LabelError::Invalid(_)
    ));
    assert!(matches!(
        refused(label(&s, &t, &["org/client=initech"], &[]).await),
        LabelError::Invalid(_)
    ));

    // `client` applies to teams (and what extends them), not to projects.
    let applied = mutate::run(
        &s,
        &ctx(),
        ops(json!([{"op": "upsert", "type": "project", "key": "apollo", "value": {"name": "Apollo"}}])),
        ValidateMode::Off,
    )
    .await
    .unwrap_or_else(|e| panic!("{e:?}"));
    let p = applied.results[0]["id"].as_str().unwrap().to_owned();
    let e = refused(label(&s, &p, &["org/client=acme"], &[]).await);
    assert!(e.to_string().contains("applies to team"), "{e}");
    // An organization-level object does not see a project's words.
    assert!(matches!(
        refused(label(&s, &p, &["project/blocked"], &[]).await),
        LabelError::NotFound(_)
    ));
    label(&s, &p, &["org/audit"], &[]).await.unwrap();
}

#[tokio::test]
async fn a_label_that_asks_for_a_privilege_is_set_by_its_holders_only() {
    let s = service().await;
    s.put_label(
        &ctx(),
        &EveryRight,
        NS_ORG,
        "legal-hold",
        None,
        def(json!({
        "name": "Legal hold", "kind": "flag", "assign": "privilege:labels.manage"})),
    )
    .await
    .unwrap();
    let t = team(&s, "core").await;
    let add = vec!["org/legal-hold".to_owned()];
    let e = s
        .label_object(&ctx(), &NoRights, &t, &add, &[], LabelSource::Person)
        .await
        .unwrap_err();
    assert_eq!(
        label_error(&e),
        Some(&LabelError::PrivilegeRequired {
            label: "org/legal-hold".into(),
            privilege: "labels.manage".into()
        })
    );
    s.label_object(&ctx(), &EveryRight, &t, &add, &[], LabelSource::Agent)
        .await
        .unwrap();
    let v = stored(&s, &t).await;
    assert_eq!(v["_label_meta"]["org/legal-hold"]["source"], "agent");
    assert_eq!(
        v["_label_meta"]["org/legal-hold"]["by"],
        Uuid::from_u128(7).to_string()
    );
    // Taking it off asks for the same.
    let e = s
        .label_object(&ctx(), &NoRights, &t, &[], &add, LabelSource::Person)
        .await
        .unwrap_err();
    assert!(matches!(
        label_error(&e),
        Some(LabelError::PrivilegeRequired { .. })
    ));
}

#[tokio::test]
async fn every_other_write_keeps_the_labels() {
    let s = service().await;
    let t = team(&s, "core").await;
    label(&s, &t, &["org/audit"], &[]).await.unwrap();

    // A person's upsert of the same object, bringing labels of its own.
    mutate::run(
        &s,
        &ctx(),
        ops(json!([{"op": "upsert", "type": "team", "key": "core",
            "project_id": PROJECT.to_string(),
            "value": {"name": "Core v2", "_labels": ["org/forged"], "_label_meta": {}}}])),
        ValidateMode::Off,
    )
    .await
    .unwrap_or_else(|e| panic!("{e:?}"));
    let v = stored(&s, &t).await;
    assert_eq!(v["name"], "Core v2");
    assert_eq!(v["_labels"], json!(["org/audit"]));
    assert_eq!(v["_label_meta"]["org/audit"]["source"], "person");

    // A gear's sync, which rewrites its records whole.
    s.put_objects_trusted(
        &ctx(),
        "team",
        vec![(t.clone(), PROJECT.to_string(), json!({"name": "Core v3"}))],
    )
    .await
    .unwrap();
    let v = stored(&s, &t).await;
    assert_eq!(v["name"], "Core v3");
    assert_eq!(v["_labels"], json!(["org/audit"]));

    // A patch: `_labels` is the store's, never a field to set.
    let e = mutate::run(
        &s,
        &ctx(),
        ops(json!([{"op": "patch", "id": t, "set": {"_labels": []}}])),
        ValidateMode::Off,
    )
    .await
    .unwrap_err();
    assert!(matches!(e, MutateError::Failed { .. }), "{e:?}");

    // Deleted and written again, it is a new object: no labels come back.
    mutate::run(
        &s,
        &ctx(),
        ops(json!([{"op": "delete", "id": t}])),
        ValidateMode::Off,
    )
    .await
    .unwrap_or_else(|e| panic!("{e:?}"));
    let again = team(&s, "core").await;
    assert_eq!(again, t);
    assert!(stored(&s, &t).await.get("_labels").is_none());
}

#[tokio::test]
async fn labels_go_through_mutate_and_filter_a_query() {
    let s = service().await;
    let a = team(&s, "a").await;
    team(&s, "b").await;
    let writer = LabelWriter {
        source: LabelSource::Person,
        rights: &EveryRight,
    };
    let applied = mutate::run_as(
        &s,
        &ctx(),
        ops(json!([{"op": "label", "id": a, "add": ["org/audit", "org/client=acme"]}])),
        ValidateMode::Off,
        &writer,
    )
    .await
    .unwrap_or_else(|e| panic!("{e:?}"));
    assert_eq!(
        applied.results[0]["labels"],
        json!(["org/audit", "org/client=acme"])
    );

    let names = |w: Value| {
        let s = &s;
        async move {
            let q = Query {
                type_ref: "team".to_string(),
                selection: serde_json::from_value(json!({"where": w})).unwrap(),
                ..Default::default()
            };
            s.query(&ctx(), &q)
                .await
                .unwrap_or_else(|e| panic!("{e:?}"))
                .rows
                .items
                .iter()
                .map(|r| r.value["name"].as_str().unwrap_or_default().to_owned())
                .collect::<Vec<_>>()
        }
    };
    assert_eq!(
        names(json!({"_labels": {"_contains": "org/audit"}})).await,
        ["a"]
    );
    assert_eq!(
        names(json!({"_labels": {"_contains": ["org/audit", "org/client=globex"]}})).await,
        Vec::<String>::new()
    );
    assert_eq!(
        names(json!({"_not": {"_labels": {"_contains": "org/audit"}}})).await,
        ["b"]
    );
    // Membership, never a substring.
    assert!(
        names(json!({"_labels": {"_contains": "org/aud"}}))
            .await
            .is_empty()
    );

    for (bad, says) in [
        (json!([{"op": "label", "id": a}]), "`add` or `remove`"),
        (
            json!([{"op": "upsert", "type": "label", "key": "org/x", "value": {}}]),
            "label vocabulary",
        ),
    ] {
        let e = mutate::run_as(&s, &ctx(), ops(bad), ValidateMode::Off, &writer)
            .await
            .unwrap_err();
        let m = match e {
            MutateError::Invalid(m) => m,
            MutateError::Failed { cause, .. } => cause.to_string(),
        };
        assert!(m.contains(says), "{m}");
    }
}

#[tokio::test]
async fn off_in_the_edition_labels_answer_that_they_are_off() {
    let s = service().await;
    let t = team(&s, "core").await;
    let _off = crate::composition::domain_labels_switched(false);
    let e = s.label_vocabulary(&ctx(), None).await.unwrap_err();
    assert_eq!(label_error(&e), Some(&LabelError::Off));
    let e = s
        .put_label(
            &ctx(),
            &EveryRight,
            NS_ORG,
            "x",
            None,
            def(json!({"name": "X", "kind": "flag"})),
        )
        .await
        .unwrap_err();
    assert_eq!(label_error(&e), Some(&LabelError::Off));
    match mutate::run(
        &s,
        &ctx(),
        ops(json!([{"op": "label", "id": t, "add": ["org/audit"]}])),
        ValidateMode::Off,
    )
    .await
    {
        Err(MutateError::Failed {
            applied: 0, cause, ..
        }) => {
            assert_eq!(label_error(&cause), Some(&LabelError::Off));
        }
        other => panic!("expected the batch refused, got {other:?}"),
    }
}

#[tokio::test]
async fn a_deleted_key_leaves_the_vocabulary_and_stays_on_the_objects() {
    let s = service().await;
    let t = team(&s, "core").await;
    label(&s, &t, &["org/audit"], &[]).await.unwrap();
    s.delete_label(&ctx(), &EveryRight, NS_ORG, "audit", None)
        .await
        .unwrap();
    let org = s.label_vocabulary(&ctx(), None).await.unwrap();
    assert!(org.entries.iter().all(|e| e.key != "audit"));
    assert_eq!(stored(&s, &t).await["_labels"], json!(["org/audit"]));
    let e = label(&s, &t, &["org/audit"], &[]).await.unwrap_err();
    assert!(matches!(label_error(&e), Some(LabelError::NotFound(_))));
    // Still removable: it is the object's.
    assert!(label(&s, &t, &[], &["org/audit"]).await.unwrap().is_empty());
    let e = s
        .delete_label(&ctx(), &EveryRight, NS_ORG, "audit", None)
        .await
        .unwrap_err();
    assert!(matches!(label_error(&e), Some(LabelError::NotFound(_))));
}

/// A project's spec documents are labelled by the documents gear, which asks
/// here (ADR-0084 §3.1): the same vocabulary the project sees, `applies_to`
/// read against `document` and its bases, and the same refusals.
#[tokio::test]
async fn a_record_another_gear_keeps_is_labelled_from_the_same_vocabulary() {
    let s = service().await;
    s.put_label(
        &ctx(),
        &EveryRight,
        NS_ORG,
        "pii",
        None,
        def(
            json!({"name": "Personal data", "kind": "flag", "applies_to": ["document"],
                   "assign": "privilege:compliance.label"}),
        ),
    )
    .await
    .expect("org/pii");
    let own = |l: &[&str]| l.iter().map(|x| (*x).to_owned()).collect::<Vec<_>>();
    let sref = &s;
    let change = move |rights: &'static dyn LabelRights, add: Vec<String>, remove: Vec<String>| async move {
        sref.change_record_labels(
            &ctx(),
            rights,
            Some(PROJECT),
            DOCUMENT_ENTITY,
            &[],
            &Map::new(),
            &add,
            &remove,
            LabelSource::Person,
        )
        .await
    };

    // `*` (org/audit) and the project's own flag fit a document.
    let c = change(&EveryRight, own(&["org/audit", "project/blocked"]), vec![])
        .await
        .expect("labels that apply to every type");
    assert_eq!(c.labels, own(&["org/audit", "project/blocked"]));
    assert_eq!(c.meta["org/audit"]["source"], "person");

    // `org/client` applies to teams only.
    let e = change(&EveryRight, own(&["org/client=acme"]), vec![])
        .await
        .unwrap_err();
    assert!(matches!(label_error(&e), Some(LabelError::Invalid(_))));

    // Not in the vocabulary, and another project's label.
    let e = change(&EveryRight, own(&["org/nope"]), vec![])
        .await
        .unwrap_err();
    assert!(matches!(label_error(&e), Some(LabelError::NotFound(_))));

    // A label that names `document` asks for its privilege.
    let e = change(&NoRights, own(&["org/pii"]), vec![])
        .await
        .unwrap_err();
    assert!(matches!(
        label_error(&e),
        Some(LabelError::PrivilegeRequired { .. })
    ));
    let c = change(&EveryRight, own(&["org/pii"]), vec![])
        .await
        .expect("org/pii on a document");
    assert_eq!(c.labels, own(&["org/pii"]));

    let _off = crate::composition::domain_labels_switched(false);
    let e = change(&EveryRight, own(&["org/audit"]), vec![])
        .await
        .unwrap_err();
    assert_eq!(label_error(&e), Some(&LabelError::Off));
}
