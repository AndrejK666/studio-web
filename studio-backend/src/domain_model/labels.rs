//! Labels on domain objects (ADR-0084).
//!
//! An object carries the ids of its labels in its payload, `_labels`, and
//! who set each one, when and from where in `_label_meta`; both are system
//! fields of every node type (`gts::derived_node_schema`). A label id is
//! `<namespace>/<key>[=<value>]`: `org/audit`, `org/client=acme`,
//! `project/blocked-by-vendor`.
//!
//! The words come from vocabularies: the organization's (`org/…`) and each
//! project's (`project/…`), one object of the core type `label` per key,
//! scoped as the vocabulary is. Phase 1 has no kit vocabularies; an id of
//! another namespace is refused rather than stored unchecked.
//!
//! Writes:
//!
//! * the vocabulary, by whoever holds `labels.manage` at its level
//!   ([`DomainModelService::put_label`], [`DomainModelService::delete_label`]):
//!   a `label` object is never written through `POST /mutate` or a gear's
//!   port ([`refuse_vocabulary_write`]), so that privilege is the only way;
//! * an object's labels, by whoever may write the object
//!   ([`DomainModelService::label_object`], the `label` operation of
//!   `POST /mutate`), plus the privilege a label asks for (`assign`);
//! * every other write keeps them: an upsert or a gear's sync drops what it
//!   brings under the label fields ([`drop_label_fields`]), and the store
//!   copies the stored ones in (`store::keeps_labels`).
//!
//! Whether the product uses labels at all is the edition's
//! (`composition::domain_labels_on`): off, every route and write here
//! answers [`LabelError::Off`].

use std::collections::BTreeSet;
use std::fmt;

use async_trait::async_trait;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use time::OffsetDateTime;
use time::format_description::well_known::Rfc3339;
use toolkit_security::SecurityContext;
use uuid::Uuid;

use super::access::{self, AccessError};
use super::gts::{self, LABEL_META_FIELD, LABELS_FIELD, SCOPE_FIELD};
use super::ontology::Ontology;
use super::service::{DomainModelService, refuse_dormant};
use super::store::{DELETED_FIELD, NodeUpsert, ObjectNode};

/// The core type a vocabulary entry is an object of.
pub const LABEL_ENTITY: &str = "label";
/// Who keeps a vocabulary: in the organization for `org`, in the project
/// (or the organization) for `project`.
pub const MANAGE_PRIVILEGE: &str = "labels.manage";
/// The organization's vocabulary.
pub const NS_ORG: &str = "org";
/// A project's own vocabulary.
pub const NS_PROJECT: &str = "project";
/// A label anyone who may write the object may set: the default `assign`.
pub const ASSIGN_MEMBERS: &str = "members";
/// `assign: privilege:<name>`: a label only holders of `<name>` may set.
const ASSIGN_PRIVILEGE: &str = "privilege:";
/// `applies_to` naming every type.
const EVERY_TYPE: &str = "*";
/// The longest key, value, name and description.
const TOKEN_MAX: usize = 64;
const NAME_MAX: usize = 120;
const DESCRIPTION_MAX: usize = 2_000;
/// The most values an enum lists, and labels one object carries.
const VALUES_MAX: usize = 100;
const LABELS_PER_OBJECT_MAX: usize = 200;

/// Why a label route or write was refused.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LabelError {
    /// The edition does not use labels (`vendor.studio.domain.labels`).
    Off,
    /// The vocabulary is kept by holders of `labels.manage` at its level.
    ManageRequired,
    /// The label asks for a privilege the caller does not hold.
    PrivilegeRequired { label: String, privilege: String },
    /// No such label (or vocabulary entry) where it was asked for.
    NotFound(String),
    /// The request itself is wrong: an id, a definition, a label that does
    /// not apply to the object's type.
    Invalid(String),
    /// A `label` object written other than through the vocabulary routes.
    VocabularyOnly,
}

impl fmt::Display for LabelError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Off => f.write_str("labels are off in this deployment"),
            Self::ManageRequired => write!(
                f,
                "changing a label vocabulary needs `{MANAGE_PRIVILEGE}` at its level"
            ),
            Self::PrivilegeRequired { label, privilege } => {
                write!(f, "setting `{label}` needs the privilege `{privilege}`")
            }
            Self::NotFound(m) | Self::Invalid(m) => f.write_str(m),
            Self::VocabularyOnly => write!(
                f,
                "`{LABEL_ENTITY}` objects are the label vocabulary's: change them through \
                 /studio-domain-model/v1/labels"
            ),
        }
    }
}

impl std::error::Error for LabelError {}

/// The `LabelError` an error carries, if it is one.
pub fn label_error(e: &anyhow::Error) -> Option<&LabelError> {
    e.downcast_ref::<LabelError>()
}

/// Refuse unless this deployment's edition uses labels.
pub fn require_on() -> Result<(), LabelError> {
    if crate::composition::domain_labels_on() {
        Ok(())
    } else {
        Err(LabelError::Off)
    }
}

/// A `label` object is the vocabulary's, written only by the label routes,
/// which ask for `labels.manage`; a generic write (`POST /mutate`, a gear's
/// port) would let `domain.edit` stand in for it.
pub fn refuse_vocabulary_write(entity_id: &str) -> anyhow::Result<()> {
    if entity_id == LABEL_ENTITY {
        return Err(LabelError::VocabularyOnly.into());
    }
    Ok(())
}

/// Drop what a write brings under the label fields: only the label write
/// sets them, and the store then keeps the stored ones.
pub fn drop_label_fields(payload: &mut Value) {
    if let Some(obj) = payload.as_object_mut() {
        obj.remove(LABELS_FIELD);
        obj.remove(LABEL_META_FIELD);
    }
}

/// Where a label write comes from, as `_label_meta` records it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LabelSource {
    /// A person, in a screen or through the API.
    Person,
    /// An agent acting for a person (an MCP tool): its labels are applied
    /// as a person's are, and recorded as an agent's, with the person who
    /// started it as `by`.
    Agent,
}

impl LabelSource {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Person => "person",
            Self::Agent => "agent",
        }
    }

    /// `person` (also when absent) or `agent`.
    pub fn parse(raw: Option<&str>) -> Result<Self, String> {
        match raw.map(str::trim).unwrap_or("") {
            "" | "person" => Ok(Self::Person),
            "agent" => Ok(Self::Agent),
            other => Err(format!("`actor` is `person` or `agent`, not `{other}`")),
        }
    }
}

/// Does the caller hold a privilege at a place: the organization (`None`)
/// or one of its projects? Answered by studio-user's `OrgAuthority` behind
/// the routes.
#[async_trait]
pub trait LabelRights: Send + Sync {
    async fn holds(&self, ctx: &SecurityContext, project: Option<Uuid>, privilege: &str) -> bool;
}

/// Nobody holds anything: what a write with no authority behind it gets.
/// Labels of `assign: members` are still set by whoever may write the
/// object.
pub struct NoRights;

#[async_trait]
impl LabelRights for NoRights {
    async fn holds(&self, _: &SecurityContext, _: Option<Uuid>, _: &str) -> bool {
        false
    }
}

/// [`LabelRights`] from studio-user's authority: the organization's
/// administration for the organization, the project's grants or the
/// organization's for a project.
pub struct AuthorityRights(pub Option<std::sync::Arc<dyn crate::user_profile::OrgAuthority>>);

#[async_trait]
impl LabelRights for AuthorityRights {
    async fn holds(&self, ctx: &SecurityContext, project: Option<Uuid>, privilege: &str) -> bool {
        let Some(authority) = &self.0 else {
            return false;
        };
        let org = ctx.subject_tenant_id();
        match project {
            None => authority.may_administer(ctx, org, privilege).await,
            Some(p) => {
                authority
                    .may_administer_project(ctx, org, p, privilege)
                    .await
            }
        }
    }
}

/// A label id, read.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LabelRef {
    pub namespace: String,
    pub key: String,
    pub value: Option<String>,
}

impl LabelRef {
    /// `<namespace>/<key>[=<value>]`.
    pub fn parse(id: &str) -> Result<Self, String> {
        let id = id.trim();
        let bad = |why: &str| {
            format!("`{id}` is not a label id ({why}): write `org/audit` or `org/client=acme`")
        };
        let (namespace, rest) = id.split_once('/').ok_or_else(|| bad("no namespace"))?;
        let (key, value) = match rest.split_once('=') {
            Some((k, v)) => (k, Some(v)),
            None => (rest, None),
        };
        if namespace.is_empty() {
            return Err(bad("no namespace"));
        }
        if !is_token(key) {
            return Err(bad(
                "the key is lower-case letters, digits, `.`, `_` and `-`",
            ));
        }
        if let Some(v) = value
            && !is_token(v)
        {
            return Err(bad(
                "the value is lower-case letters, digits, `.`, `_` and `-`",
            ));
        }
        Ok(Self {
            namespace: namespace.to_owned(),
            key: key.to_owned(),
            value: value.map(str::to_owned),
        })
    }

    /// `<namespace>/<key>`: the vocabulary entry's id.
    pub fn key_id(&self) -> String {
        format!("{}/{}", self.namespace, self.key)
    }

    /// The whole id.
    pub fn id(&self) -> String {
        match &self.value {
            Some(v) => format!("{}={v}", self.key_id()),
            None => self.key_id(),
        }
    }
}

/// A key or a value: lower-case letters and digits, then also `.`, `_` and
/// `-`, at most [`TOKEN_MAX`].
fn is_token(s: &str) -> bool {
    let mut chars = s.chars();
    s.len() <= TOKEN_MAX
        && chars
            .next()
            .is_some_and(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
        && chars
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, '.' | '_' | '-'))
}

/// One value of an enum.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct LabelValue {
    pub value: String,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
}

/// What a vocabulary says of one key.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LabelDef {
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    /// `flag` or `enum`.
    pub kind: String,
    /// An enum whose object carries one value at most.
    #[serde(default)]
    pub exclusive: bool,
    #[serde(default)]
    pub values: Vec<LabelValue>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    /// The types it may be set on, subtypes included; `*` every type.
    #[serde(default = "every_type")]
    pub applies_to: Vec<String>,
    /// `members` or `privilege:<name>`.
    #[serde(default = "members")]
    pub assign: String,
}

fn every_type() -> Vec<String> {
    vec![EVERY_TYPE.to_owned()]
}

fn members() -> String {
    ASSIGN_MEMBERS.to_owned()
}

const KIND_FLAG: &str = "flag";
const KIND_ENUM: &str = "enum";

impl LabelDef {
    /// The privilege `assign` asks for, if any.
    pub fn privilege(&self) -> Option<&str> {
        self.assign.strip_prefix(ASSIGN_PRIVILEGE)
    }

    /// Everything a definition must be on its own; the types it names are
    /// checked against the model by [`DomainModelService::put_label`].
    pub fn check(&self) -> Result<(), String> {
        let name = self.name.trim();
        if name.is_empty() || name.chars().count() > NAME_MAX {
            return Err(format!("`name` is 1 to {NAME_MAX} characters"));
        }
        if self
            .description
            .as_ref()
            .is_some_and(|d| d.chars().count() > DESCRIPTION_MAX)
        {
            return Err(format!(
                "`description` is at most {DESCRIPTION_MAX} characters"
            ));
        }
        check_look(self.color.as_deref(), self.icon.as_deref(), "the label")?;
        match self.kind.as_str() {
            KIND_FLAG => {
                if !self.values.is_empty() || self.exclusive {
                    return Err("a `flag` has no `values` and is not `exclusive`".to_owned());
                }
            }
            KIND_ENUM => {
                if self.values.is_empty() || self.values.len() > VALUES_MAX {
                    return Err(format!("an `enum` lists 1 to {VALUES_MAX} `values`"));
                }
                let mut seen = BTreeSet::new();
                for v in &self.values {
                    if !is_token(&v.value) {
                        return Err(format!(
                            "value `{}` is not lower-case letters, digits, `.`, `_` and `-`",
                            v.value
                        ));
                    }
                    if !seen.insert(v.value.as_str()) {
                        return Err(format!("value `{}` is listed twice", v.value));
                    }
                    if v.name.trim().is_empty() || v.name.chars().count() > NAME_MAX {
                        return Err(format!(
                            "value `{}`: `name` is 1 to {NAME_MAX} characters",
                            v.value
                        ));
                    }
                    check_look(
                        v.color.as_deref(),
                        v.icon.as_deref(),
                        &format!("value `{}`", v.value),
                    )?;
                }
            }
            other => return Err(format!("`kind` is `flag` or `enum`, not `{other}`")),
        }
        if self.applies_to.is_empty() {
            return Err("`applies_to` names types, or `*` for every type".to_owned());
        }
        match self.privilege() {
            None if self.assign == ASSIGN_MEMBERS => {}
            Some(p) if is_privilege(p) => {}
            _ => {
                return Err(format!(
                    "`assign` is `members` or `privilege:<resource>.<action>`, not `{}`",
                    self.assign
                ));
            }
        }
        Ok(())
    }
}

/// `<resource>.<action>`, the shape of every privilege.
fn is_privilege(p: &str) -> bool {
    p.split_once('.')
        .is_some_and(|(r, a)| is_token(r) && is_token(a) && !a.contains('.'))
}

/// A colour is a theme token's name, never a hex value; an icon is
/// `lucide:<name>`.
fn check_look(color: Option<&str>, icon: Option<&str>, what: &str) -> Result<(), String> {
    if let Some(c) = color
        && !(is_token(c) && c.chars().next().is_some_and(|ch| ch.is_ascii_lowercase()))
    {
        return Err(format!(
            "{what}: `color` is a theme token name such as `danger`, not `{c}`"
        ));
    }
    if let Some(i) = icon
        && !i.strip_prefix("lucide:").is_some_and(is_token)
    {
        return Err(format!("{what}: `icon` is `lucide:<name>`, not `{i}`"));
    }
    Ok(())
}

/// One entry of a vocabulary as stored: a key and what it says.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LabelEntry {
    pub namespace: String,
    pub key: String,
    /// The project whose vocabulary it is; `None` for the organization's.
    pub project: Option<Uuid>,
    pub def: LabelDef,
    pub updated_by: Option<String>,
    pub updated_at: Option<String>,
}

impl LabelEntry {
    /// `<namespace>/<key>`.
    pub fn id(&self) -> String {
        format!("{}/{}", self.namespace, self.key)
    }

    /// A stored `label` object, read; `None` for one that does not read as
    /// an entry.
    fn from_object(o: &ObjectNode) -> Option<Self> {
        let v = &o.value;
        let namespace = v.get("namespace")?.as_str()?.to_owned();
        let key = v.get("key")?.as_str()?.to_owned();
        let project = v
            .get(SCOPE_FIELD)
            .and_then(Value::as_str)
            .and_then(|s| Uuid::parse_str(s.trim()).ok());
        let def: LabelDef = serde_json::from_value(v.clone()).ok()?;
        Some(Self {
            namespace,
            key,
            project,
            def,
            updated_by: v
                .get("updated_by")
                .and_then(Value::as_str)
                .map(str::to_owned),
            updated_at: v
                .get("updated_at")
                .and_then(Value::as_str)
                .map(str::to_owned),
        })
    }

    /// The entry as `GET /labels` answers it. `source` is the vocabulary it
    /// comes from (`org`, `project`, a kit's in phase 2), `state` whether it
    /// shows (`active`; a kit's dormant labels are phase 2's).
    pub fn to_json(&self) -> Value {
        let mut out = match serde_json::to_value(&self.def) {
            Ok(Value::Object(m)) => m,
            _ => Map::new(),
        };
        out.insert("id".into(), json!(self.id()));
        out.insert("namespace".into(), json!(self.namespace));
        out.insert("key".into(), json!(self.key));
        out.insert("source".into(), json!(self.namespace));
        out.insert(
            "level".into(),
            json!(if self.project.is_some() {
                "project"
            } else {
                "organization"
            }),
        );
        out.insert("project_id".into(), json!(self.project));
        out.insert("state".into(), json!("active"));
        out.insert("updated_by".into(), json!(self.updated_by));
        out.insert("updated_at".into(), json!(self.updated_at));
        Value::Object(out)
    }
}

/// The labels a place sees: the organization's, and one project's when the
/// place is in a project.
#[derive(Debug, Clone, Default)]
pub struct Vocabulary {
    pub entries: Vec<LabelEntry>,
}

impl Vocabulary {
    fn find(&self, namespace: &str, key: &str) -> Option<&LabelEntry> {
        self.entries
            .iter()
            .find(|e| e.namespace == namespace && e.key == key)
    }
}

/// What a label change does to one object.
#[derive(Debug, Clone, PartialEq)]
pub struct LabelChange {
    pub labels: Vec<String>,
    pub meta: Map<String, Value>,
    /// The privileges the labels added or removed ask for.
    pub privileges: Vec<(String, String)>,
}

/// Remove `remove`, then add `add`, to an object of the type `chain` (the
/// entity, then its bases) carrying `current` with `meta`, against the
/// vocabulary its place sees. `stamp` is what each added label records.
///
/// Removing an id the object does not carry is nothing; removing a key
/// without a value (`org/client`) removes every value of it. Adding a value
/// of an `exclusive` enum replaces the value the object had. A label of a
/// deleted entry can still be removed: it is the object's.
pub fn change_labels(
    current: &[String],
    meta: &Map<String, Value>,
    add: &[String],
    remove: &[String],
    vocabulary: &Vocabulary,
    chain: &[String],
    stamp: &Value,
) -> Result<LabelChange, LabelError> {
    let mut labels: Vec<String> = current.to_vec();
    let mut meta = meta.clone();
    let mut privileges: Vec<(String, String)> = Vec::new();
    let mut needs = |entry: Option<&LabelEntry>, id: &str| {
        if let Some(p) = entry.and_then(|e| e.def.privilege())
            && !privileges.iter().any(|(_, q)| q == p)
        {
            privileges.push((id.to_owned(), p.to_owned()));
        }
    };
    for raw in remove {
        let r = LabelRef::parse(raw).map_err(LabelError::Invalid)?;
        let whole = r.id();
        let prefix = format!("{whole}=");
        let gone: Vec<String> = labels
            .iter()
            .filter(|l| **l == whole || (r.value.is_none() && l.starts_with(&prefix)))
            .cloned()
            .collect();
        if gone.is_empty() {
            continue;
        }
        needs(vocabulary.find(&r.namespace, &r.key), &whole);
        labels.retain(|l| !gone.contains(l));
        for g in gone {
            meta.remove(&g);
        }
    }
    for raw in add {
        let r = LabelRef::parse(raw).map_err(LabelError::Invalid)?;
        let id = r.id();
        if r.namespace != NS_ORG && r.namespace != NS_PROJECT {
            return Err(LabelError::Invalid(format!(
                "`{id}`: only `org/…` and `project/…` labels are set here; a kit's labels come with the kit"
            )));
        }
        let entry = vocabulary.find(&r.namespace, &r.key).ok_or_else(|| {
            LabelError::NotFound(format!(
                "no label `{}` where this object is: add it to the {} vocabulary first",
                r.key_id(),
                if r.namespace == NS_ORG {
                    "organization's"
                } else {
                    "project's"
                }
            ))
        })?;
        match (entry.def.kind.as_str(), &r.value) {
            (KIND_FLAG, None) => {}
            (KIND_FLAG, Some(_)) => {
                return Err(LabelError::Invalid(format!(
                    "`{}` is a flag: set it without a value",
                    r.key_id()
                )));
            }
            (_, Some(v)) if entry.def.values.iter().any(|x| &x.value == v) => {}
            _ => {
                let listed: Vec<&str> = entry.def.values.iter().map(|x| x.value.as_str()).collect();
                return Err(LabelError::Invalid(format!(
                    "`{}` takes one of its values: {}",
                    r.key_id(),
                    listed.join(", ")
                )));
            }
        }
        let applies = entry
            .def
            .applies_to
            .iter()
            .any(|t| t == EVERY_TYPE || chain.contains(t));
        if !applies {
            return Err(LabelError::Invalid(format!(
                "`{}` applies to {}, not to `{}`",
                r.key_id(),
                entry.def.applies_to.join(", "),
                chain.first().map_or("", String::as_str)
            )));
        }
        if labels.contains(&id) {
            continue;
        }
        needs(Some(entry), &id);
        if entry.def.exclusive {
            let prefix = format!("{}=", r.key_id());
            let replaced: Vec<String> = labels
                .iter()
                .filter(|l| l.starts_with(&prefix))
                .cloned()
                .collect();
            labels.retain(|l| !replaced.contains(l));
            for g in replaced {
                meta.remove(&g);
            }
        }
        labels.push(id.clone());
        meta.insert(id, stamp.clone());
    }
    if labels.len() > LABELS_PER_OBJECT_MAX {
        return Err(LabelError::Invalid(format!(
            "an object carries at most {LABELS_PER_OBJECT_MAX} labels"
        )));
    }
    Ok(LabelChange {
        labels,
        meta,
        privileges,
    })
}

/// The project an object is in: its `_scope`, when that is a tenant id.
fn project_of(value: &Value) -> Option<Uuid> {
    value
        .get(SCOPE_FIELD)
        .and_then(Value::as_str)
        .and_then(|s| Uuid::parse_str(s.trim()).ok())
}

fn now() -> String {
    OffsetDateTime::now_utc()
        .format(&Rfc3339)
        .unwrap_or_default()
}

/// The labels an object carries.
pub fn labels_of(value: &Value) -> Vec<String> {
    value
        .get(LABELS_FIELD)
        .and_then(Value::as_array)
        .map(|l| {
            l.iter()
                .filter_map(|x| x.as_str().map(str::to_owned))
                .collect()
        })
        .unwrap_or_default()
}

impl DomainModelService {
    /// The `label` type's stored id in this model, if the model has it.
    fn label_type(ontology: &Ontology) -> Option<String> {
        ontology
            .resolve_entity_id(LABEL_ENTITY)
            .map(|e| ontology.type_id_of(&e))
    }

    /// The vocabulary a place sees: the organization's, and `project`'s
    /// own when given (ADR-0084 §2). Read whole and narrowed here: a
    /// vocabulary is tens of objects. Not narrowed by the PDP: a label is
    /// not a secret of its own, and whoever reaches the organization reads
    /// its words.
    pub async fn label_vocabulary(
        &self,
        ctx: &SecurityContext,
        project: Option<Uuid>,
    ) -> anyhow::Result<Vocabulary> {
        require_on()?;
        let ontology = self.model(ctx).await?;
        let Some(type_id) = Self::label_type(&ontology) else {
            return Ok(Vocabulary::default());
        };
        self.ensure_types(ctx).await?;
        let objects = self.store.list_objects(ctx, &[type_id], None, None).await?;
        let mut entries: Vec<LabelEntry> = objects
            .iter()
            .filter_map(LabelEntry::from_object)
            .filter(|e| match e.namespace.as_str() {
                NS_ORG => e.project.is_none(),
                NS_PROJECT => e.project.is_some() && e.project == project,
                _ => false,
            })
            .collect();
        entries.sort_by(|a, b| (&a.namespace, &a.key).cmp(&(&b.namespace, &b.key)));
        Ok(Vocabulary { entries })
    }

    /// The vocabulary's object for `namespace`/`key` at `project`, and its
    /// instance id: keyed as `POST /objects` keys a scoped object.
    fn vocabulary_key(
        ontology: &Ontology,
        namespace: &str,
        key: &str,
        project: Option<Uuid>,
    ) -> Result<(String, String), LabelError> {
        let type_id = Self::label_type(ontology).ok_or_else(|| {
            LabelError::NotFound("this organization's model has no `label` type yet".to_owned())
        })?;
        let id = format!("{namespace}/{key}");
        let instance_key = match project {
            Some(p) => format!("{p}|{id}"),
            None => id,
        };
        let instance_id = gts::instance_id(&type_id, &instance_key);
        Ok((type_id, instance_id))
    }

    /// Check a vocabulary write's place and the caller's right to make it.
    async fn admit_vocabulary_write(
        &self,
        ctx: &SecurityContext,
        rights: &dyn LabelRights,
        namespace: &str,
        key: &str,
        project: Option<Uuid>,
    ) -> Result<(), LabelError> {
        require_on()?;
        match (namespace, project) {
            (NS_ORG, None) | (NS_PROJECT, Some(_)) => {}
            (NS_ORG, Some(_)) => {
                return Err(LabelError::Invalid(
                    "an `org` label belongs to the organization: send no `project_id`".to_owned(),
                ));
            }
            (NS_PROJECT, None) => {
                return Err(LabelError::Invalid(
                    "a `project` label belongs to a project: send its `project_id`".to_owned(),
                ));
            }
            (other, _) => {
                return Err(LabelError::Invalid(format!(
                    "a vocabulary is `org` or `project`, not `{other}`"
                )));
            }
        }
        if !is_token(key) {
            return Err(LabelError::Invalid(format!(
                "key `{key}` is not lower-case letters, digits, `.`, `_` and `-`"
            )));
        }
        if !rights.holds(ctx, project, MANAGE_PRIVILEGE).await {
            return Err(LabelError::ManageRequired);
        }
        Ok(())
    }

    /// Add a key to a vocabulary, or change it (ADR-0084 §2). Its values
    /// may change too: an object keeps a value that is no longer listed,
    /// which then shows nowhere until it is listed again or removed.
    pub async fn put_label(
        &self,
        ctx: &SecurityContext,
        rights: &dyn LabelRights,
        namespace: &str,
        key: &str,
        project: Option<Uuid>,
        mut def: LabelDef,
    ) -> anyhow::Result<LabelEntry> {
        self.admit_vocabulary_write(ctx, rights, namespace, key, project)
            .await?;
        def.check().map_err(LabelError::Invalid)?;
        let ontology = self.model(ctx).await?;
        let mut applies_to = Vec::with_capacity(def.applies_to.len());
        for t in &def.applies_to {
            let t = t.trim();
            if t == EVERY_TYPE {
                applies_to.push(EVERY_TYPE.to_owned());
                continue;
            }
            let entity = ontology.resolve_entity_id(t).ok_or_else(|| {
                LabelError::Invalid(format!(
                    "`applies_to` names `{t}`, which is not a type here"
                ))
            })?;
            if !applies_to.contains(&entity) {
                applies_to.push(entity);
            }
        }
        def.applies_to = applies_to;
        def.name = def.name.trim().to_owned();
        let (type_id, instance_id) = Self::vocabulary_key(&ontology, namespace, key, project)?;
        let entry = LabelEntry {
            namespace: namespace.to_owned(),
            key: key.to_owned(),
            project,
            def,
            updated_by: Some(ctx.subject_id().to_string()),
            updated_at: Some(now()),
        };
        let mut payload = match serde_json::to_value(&entry.def)? {
            Value::Object(m) => m,
            _ => Map::new(),
        };
        payload.insert("namespace".into(), json!(entry.namespace));
        payload.insert("key".into(), json!(entry.key));
        payload.insert("updated_by".into(), json!(entry.updated_by));
        payload.insert("updated_at".into(), json!(entry.updated_at));
        if let Some(p) = project {
            payload.insert(SCOPE_FIELD.into(), json!(p.to_string()));
        }
        self.ensure_types(ctx).await?;
        self.store
            .upsert_nodes(
                ctx,
                &[NodeUpsert {
                    type_id,
                    node_key: instance_id.clone(),
                    name: Some(entry.def.name.clone()),
                    payload: Value::Object(payload),
                    expected_version: None,
                }],
            )
            .await?;
        self.notify.objects_changed(
            ctx,
            LABEL_ENTITY,
            std::slice::from_ref(&instance_id),
            "upsert",
        );
        Ok(entry)
    }

    /// Take a key out of a vocabulary. Its object is marked deleted, never
    /// removed (ADR-0084 §4); the objects keep the label, which shows
    /// nowhere until the key is added again. Removing it from the objects is
    /// a separate action.
    pub async fn delete_label(
        &self,
        ctx: &SecurityContext,
        rights: &dyn LabelRights,
        namespace: &str,
        key: &str,
        project: Option<Uuid>,
    ) -> anyhow::Result<()> {
        self.admit_vocabulary_write(ctx, rights, namespace, key, project)
            .await?;
        let ontology = self.model(ctx).await?;
        let (type_id, instance_id) = Self::vocabulary_key(&ontology, namespace, key, project)?;
        let stored = self
            .store
            .get_object(ctx, &instance_id)
            .await?
            .ok_or_else(|| {
                LabelError::NotFound(format!("no label `{namespace}/{key}` in this vocabulary"))
            })?;
        let mut payload = match stored.value {
            Value::Object(m) => m,
            _ => Map::new(),
        };
        payload.insert(DELETED_FIELD.into(), Value::Bool(true));
        payload.insert("_deleted_at".into(), json!(now()));
        payload.insert("updated_by".into(), json!(ctx.subject_id().to_string()));
        self.store
            .upsert_nodes_keeping_vectors(
                ctx,
                &[NodeUpsert {
                    type_id,
                    node_key: instance_id.clone(),
                    name: None,
                    payload: Value::Object(payload),
                    expected_version: None,
                }],
            )
            .await?;
        self.notify.objects_changed(
            ctx,
            LABEL_ENTITY,
            std::slice::from_ref(&instance_id),
            "delete",
        );
        Ok(())
    }

    /// Add and remove labels on one object, in one write (ADR-0084 §6).
    /// The caller must be able to write the object, and to hold what each
    /// label it adds or removes asks for (`assign: privilege:<name>`). Each
    /// added label records `source`, `by` (the caller: for an agent, the
    /// person it acts for) and `at`. Answers the labels the object carries
    /// now.
    ///
    /// A read, a change and a write of the object: the graph takes no
    /// expected version on a read, so two writers at once are last writer
    /// wins, as every update of an object is.
    pub async fn label_object(
        &self,
        ctx: &SecurityContext,
        rights: &dyn LabelRights,
        instance_id: &str,
        add: &[String],
        remove: &[String],
        source: LabelSource,
    ) -> anyhow::Result<Vec<String>> {
        require_on()?;
        let ontology = self.model(ctx).await?;
        let (entity_id, node) = self
            .endpoint_entity(ctx, &ontology, instance_id, "id")
            .await?;
        refuse_vocabulary_write(&entity_id)?;
        refuse_dormant(&ontology, &entity_id)?;
        let write = self
            .policy
            .access(ctx, access::WRITE, Some(&entity_id))
            .await?;
        if !write.admits(ctx, &node).await {
            return Err(AccessError::Denied.into());
        }
        let project = project_of(&node.value);
        let vocabulary = self.label_vocabulary(ctx, project).await?;
        let current = labels_of(&node.value);
        let meta = node
            .value
            .get(LABEL_META_FIELD)
            .and_then(Value::as_object)
            .cloned()
            .unwrap_or_default();
        let change = change_labels(
            &current,
            &meta,
            add,
            remove,
            &vocabulary,
            &ontology.ancestors(&entity_id),
            &stamp(ctx, source),
        )?;
        admit_privileges(ctx, rights, project, &change).await?;
        if change.labels == current && change.meta == meta {
            return Ok(current);
        }
        let mut payload = match node.value {
            Value::Object(m) => m,
            _ => Map::new(),
        };
        payload.insert(LABELS_FIELD.into(), json!(change.labels));
        payload.insert(LABEL_META_FIELD.into(), Value::Object(change.meta));
        let name = payload
            .get("name")
            .or_else(|| payload.get("title"))
            .and_then(Value::as_str)
            .map(str::to_owned);
        // Labels are not prose: the vectors stay as they are.
        self.store
            .upsert_nodes_keeping_vectors(
                ctx,
                &[NodeUpsert {
                    type_id: node.type_id,
                    node_key: node.instance_id.clone(),
                    name,
                    payload: Value::Object(payload),
                    expected_version: None,
                }],
            )
            .await?;
        self.notify.objects_changed(
            ctx,
            &entity_id,
            std::slice::from_ref(&node.instance_id),
            "label",
        );
        Ok(change.labels)
    }
}

/// What each added label records in its meta: where from, who, when.
fn stamp(ctx: &SecurityContext, source: LabelSource) -> Value {
    json!({
        "source": source.as_str(),
        "by": ctx.subject_id().to_string(),
        "at": now(),
    })
}

/// Refuse a change whose labels ask for a privilege the caller does not
/// hold at `project` (`assign: privilege:<name>`, ADR-0084 §6).
async fn admit_privileges(
    ctx: &SecurityContext,
    rights: &dyn LabelRights,
    project: Option<Uuid>,
    change: &LabelChange,
) -> Result<(), LabelError> {
    for (label, privilege) in &change.privileges {
        if !rights.holds(ctx, project, privilege).await {
            return Err(LabelError::PrivilegeRequired {
                label: label.clone(),
                privilege: privilege.clone(),
            });
        }
    }
    Ok(())
}

/// The domain type a project's spec documents are labelled as (ADR-0084
/// §3.1): a label applies to them when its `applies_to` names `document`,
/// one of its bases, or `*`.
pub const DOCUMENT_ENTITY: &str = "document";

/// Labels on records another gear keeps, not on domain objects (ADR-0084
/// §3.1): the documents gear stores a project's spec documents' labels next
/// to their type bindings, and asks here whether a change fits the
/// vocabulary. The same words, the same rules and the same refusals as
/// [`DomainModelService::label_object`]; storing the answer and deciding
/// who may change the record are the caller's.
#[async_trait]
pub trait RecordLabels: Send + Sync {
    /// Remove `remove`, then add `add`, to a record of the domain type
    /// `entity` in `project` carrying `current` with `meta`. Refuses with a
    /// [`LabelError`] when labels are off, a label is not in the vocabulary
    /// the project sees, does not apply to `entity`, takes another value, or
    /// asks for a privilege the caller does not hold.
    #[allow(clippy::too_many_arguments)]
    async fn change(
        &self,
        ctx: &SecurityContext,
        project: Option<Uuid>,
        entity: &str,
        current: &[String],
        meta: &Map<String, Value>,
        add: &[String],
        remove: &[String],
        source: LabelSource,
    ) -> anyhow::Result<LabelChange>;
}

/// [`RecordLabels`] over the domain model's vocabularies and studio-user's
/// authority: what the assembly registers for other gears.
pub struct ServiceRecordLabels {
    pub service: std::sync::Arc<DomainModelService>,
    pub rights: AuthorityRights,
}

#[async_trait]
impl RecordLabels for ServiceRecordLabels {
    async fn change(
        &self,
        ctx: &SecurityContext,
        project: Option<Uuid>,
        entity: &str,
        current: &[String],
        meta: &Map<String, Value>,
        add: &[String],
        remove: &[String],
        source: LabelSource,
    ) -> anyhow::Result<LabelChange> {
        self.service
            .change_record_labels(
                ctx,
                &self.rights,
                project,
                entity,
                current,
                meta,
                add,
                remove,
                source,
            )
            .await
    }
}

impl DomainModelService {
    /// [`RecordLabels::change`], with `rights` to ask about privileges.
    #[allow(clippy::too_many_arguments)]
    pub async fn change_record_labels(
        &self,
        ctx: &SecurityContext,
        rights: &dyn LabelRights,
        project: Option<Uuid>,
        entity: &str,
        current: &[String],
        meta: &Map<String, Value>,
        add: &[String],
        remove: &[String],
        source: LabelSource,
    ) -> anyhow::Result<LabelChange> {
        require_on()?;
        let ontology = self.model(ctx).await?;
        // A model without the type still labels the record as that type:
        // `*` and `applies_to: [entity]` fit it.
        let chain = match ontology.resolve_entity_id(entity) {
            Some(e) => ontology.ancestors(&e),
            None => vec![entity.to_owned()],
        };
        let vocabulary = self.label_vocabulary(ctx, project).await?;
        let change = change_labels(
            current,
            meta,
            add,
            remove,
            &vocabulary,
            &chain,
            &stamp(ctx, source),
        )?;
        admit_privileges(ctx, rights, project, &change).await?;
        Ok(change)
    }
}

/// Holds every privilege everywhere: for tests.
#[cfg(test)]
pub struct EveryRight;

#[cfg(test)]
#[async_trait]
impl LabelRights for EveryRight {
    async fn holds(&self, _: &SecurityContext, _: Option<Uuid>, _: &str) -> bool {
        true
    }
}

/// A [`RecordLabels`] over an in-memory model holding `entries` (`(namespace,
/// key, project, definition)`), for another gear's tests: the real rules,
/// and every privilege held when `privileged`.
#[cfg(test)]
pub async fn record_labels_for_tests(
    ctx: &SecurityContext,
    entries: Vec<(&str, &str, Option<Uuid>, Value)>,
    privileged: bool,
) -> std::sync::Arc<dyn RecordLabels> {
    struct InMemory {
        service: DomainModelService,
        privileged: bool,
    }

    #[async_trait]
    impl RecordLabels for InMemory {
        async fn change(
            &self,
            ctx: &SecurityContext,
            project: Option<Uuid>,
            entity: &str,
            current: &[String],
            meta: &Map<String, Value>,
            add: &[String],
            remove: &[String],
            source: LabelSource,
        ) -> anyhow::Result<LabelChange> {
            let rights: &dyn LabelRights = if self.privileged {
                &EveryRight
            } else {
                &NoRights
            };
            self.service
                .change_record_labels(
                    ctx, rights, project, entity, current, meta, add, remove, source,
                )
                .await
        }
    }

    let service = DomainModelService::new(std::sync::Arc::new(
        super::store::InMemoryDomainStore::default(),
    ));
    for (namespace, key, project, def) in entries {
        let def: LabelDef = serde_json::from_value(def).expect("a label definition");
        service
            .put_label(ctx, &EveryRight, namespace, key, project, def)
            .await
            .expect("a vocabulary entry");
    }
    std::sync::Arc::new(InMemory {
        service,
        privileged,
    })
}

#[cfg(test)]
#[path = "labels_tests.rs"]
mod tests;
