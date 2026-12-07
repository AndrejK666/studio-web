---
type: adr
status: proposed
date: 2026-12-07
---

# ADR-0084: Domain-model objects carry labels from the organization's, the project's and the kits' vocabularies

**ID**: `cpt-studio-adr-domain-labels`

Status: **proposed** · Date: 2026-12-07 · Amended 2026-12-07 (§3.1: a project's spec documents carry labels too; revises decision 2's reach) · Extends ADR-0066 (the domain read model and `/query`), ADR-0070 (the core model; kits bring types; installed, dormant, absent) and ADR-0079 (the core knows no kit) · Uses ADR-0035 (who reads and writes domain objects) and ADR-0069 §4 (which kits act where)

## Table of Contents

<!-- toc -->

- [Context and Problem Statement](#context-and-problem-statement)
- [Considered Options](#considered-options)
- [Decision Outcome](#decision-outcome)
  - [1. A label](#1-a-label)
  - [2. Vocabularies on levels](#2-vocabularies-on-levels)
  - [3. What carries labels](#3-what-carries-labels)
    - [3.1 A project's spec documents](#31-a-projects-spec-documents)
  - [4. Storage and the write path](#4-storage-and-the-write-path)
  - [5. Query](#5-query)
  - [6. Who labels](#6-who-labels)
  - [7. Screens](#7-screens)
  - [8. The edition decides](#8-the-edition-decides)
  - [9. Phases](#9-phases)
- [Consequences](#consequences)
- [More Information](#more-information)
- [Traceability](#traceability)

<!-- /toc -->

## Context and Problem Statement

The organization's domain model (ADR-0066, ADR-0070) holds projects, risks,
documents, pull requests, reports and the objects of every type a kit brings.
What is not a field of a type cannot be said about an object: "under audit",
"client: Acme", "personal data", "deprecated", "Q1". Each such mark needs a new
field, which is a model administrator's decision, and nothing can be filtered,
grouped or coloured by it.

People need to mark objects with words of their own organization and project,
and kits need to bring marks of their domain (a compliance kit: `pii`,
`gdpr`). How are labels declared, stored, queried, set and shown?

Out of scope: the entities and terms extracted from a project's documents
(`documents/spec_model/`) have a mechanism of their own. A project's spec
documents themselves (the Specs tab's rows) are in scope since the amendment
of 2026-12-07 (§3.1).

## Considered Options

1. **A field per mark.** Each mark is a property of its type. Exact, but every
   mark is a model change, and a mark that cuts across types is a field on
   each.
2. **Labels in a kit.** One kit owns the storage, the query and the screens.
   Switching it off would break filters on other kits' screens, and a kit
   would have to reach into the core's write path and both query executors.
3. **Labels in the core, vocabularies on levels.** Every object carries
   labels as a system field, like `_scope`; the organization, each project and
   kits keep vocabularies; the edition decides whether the product uses them.

## Decision Outcome

Chosen option: **3**.

### 1. A label

A label's id is `<namespace>/<key>[=<value>]`: `org/audit`,
`project/blocked-by-vendor`, `kit:compliance/gdpr=art9`.

| Kind | Example | Declared as |
|---|---|---|
| `flag` | `audit` | a key without a value; a project's free tag is a flag added to the vocabulary first, then set |
| `enum` | `client=acme` | the values are listed; `exclusive: true` allows one value per object |

`text` (a free value, `owner=team-payments`) comes in phase 2.

A key and each value have `name`, `description`, `color` (a theme token
name, never a hex value) and `icon` (`lucide:*`). A key may narrow the types
it applies to (`applies_to`: type names or `*`, subtypes included) and may
ask for a privilege to set it (`assign`, §6).

### 2. Vocabularies on levels

- `org/…`: the organization's, kept by whoever holds `labels.manage` in the
  organization.
- `project/…`: each project's own, kept by whoever holds `labels.manage` in
  the project.
- `kit:<slug>/…`: brought by a kit for the levels it declares, read-only,
  versioned with the kit (§2.1).

A project sees the labels of the kits acting in it (ADR-0069 §4), `org/*` and
its own `project/*`. The same vocabularies label the project's spec documents
(§3.1): there is no vocabulary of documents' own. An object of the organization's level sees `org/*` and
the kits' `organization` labels.

The same key in two vocabularies is two labels: `org/pii` and
`kit:compliance/pii` never merge or shadow each other. A chip shows the short
name, and adds the source only when two labels on the screen share a key; a
filter and the API always use the full id.

The organization may **hide** a kit's label and change its name, colour and
icon (an override layer, as for kit properties, ADR-0070 §5); its key and
values stay the kit's. A project may not hide an organization's label: those
are the organization's common words, and a project says its own with its own
labels.

A kit switched off or uninstalled is dormant (ADR-0070 §4): its labels stay on
the objects and disappear from chips, pickers and filters until it comes
back. A deleted `org` or `project` label behaves the same way; removing it from
the objects is a separate action.

#### 2.1 In `kit.json`

An optional top-level `labels`; `manifest_version` stays `"1"`. Each label's
`level` must be one of the kit's `levels`, which `kit_registry` checks as it
checks `screens[].level`.

```json
"labels": [
  { "level": "organization", "key": "pii", "name": "Personal data", "kind": "flag",
    "color": "danger", "icon": "lucide:shield-alert",
    "applies_to": ["document", "report"], "assign": "privilege:compliance.label" },
  { "level": "project", "key": "gdpr", "name": "GDPR basis", "kind": "enum", "exclusive": true,
    "values": [ { "value": "art6", "name": "Art. 6" },
                { "value": "art9", "name": "Art. 9", "color": "danger" } ],
    "applies_to": ["*"] }
]
```

### 3. What carries labels

Every object of every domain type: the core's (ADR-0070 §1) and every type a
kit brings, subtypes and dormant types included. A kit does nothing for its
types to carry labels: the field is added to every node type's schema by the
core, as `_scope` is.

Labels on a **type itself** (an `object-type` node: "`risk` is deprecated")
come in phase 3, shown on the type's objects as inherited; until then and
afterwards a filter matches the object's own labels. Labels on **fields and
relations** are phase 4; a relation's labels would live on its source object,
since the read model's edges carry no payload.

#### 3.1 A project's spec documents

*Amended 2026-12-07. This revises the reach of decision 2: the vocabularies
were the objects' only; they now label a project's documents as well.*

A Specs tab row is not a domain object: it is a repository file bound to a
type (a binding, `studio_document_bindings`) or a document written in Studio
(`studio_documents`), merged by `documents/spec_rows.rs`. It carries labels
from **the same vocabularies**, shown with the same chips, picker and filter,
and checked by the same rules; only the storage differs.

- **Storage is the documents gear's**, not `_labels` on a domain object: one
  record per document per project, `studio_document_labels` (`m0032`; the
  `document-label` row type under the `model` storage, ADR-0066 §8a), keyed by
  `(project, subject)` where the subject is the spec row's own id — the
  binding's or the authored document's. A workspace document several projects
  inherit carries each project's own labels. The record holds `labels` and
  `label_meta` in the shape §4 gives an object.
- **What applies to a document.** A spec document is labelled as the core type
  `document` (ADR-0070 §1), so no reserved target is needed: a label applies to
  documents when its `applies_to` names `document`, one of its bases, or `*`.
  `*` therefore covers documents too. A subtype of `document` (`adr`, a kit's
  `policy`) does not: a spec row is typed by the workspace's document types,
  not by the model's subtypes.
- **Validation is the domain model's.** The documents gear never decides what
  a label may be: it asks the domain model's `RecordLabels` port
  (`domain_model::port`), which runs the very `change_labels` that
  `POST /mutate` runs — the vocabulary the project sees, a flag without a
  value, an enum's listed values, `exclusive` replacing the old value,
  `assign: privilege:<name>` — and answers the new labels and meta. The core
  knows nothing of the documents gear (ADR-0079); the gear stores the answer.
- **Who labels a document**: whoever may change the document's binding in
  that project (a member of the project, as for `PUT …/document-bindings/{id}`
  and the bulk Confirm), plus the privilege a label asks for (§6).
- **The write** is `POST /studio-documents/v1/spec-rows/{id}/labels`,
  `{ project_id, add, remove, actor }` shaped like the `label` operation of
  `/mutate`, answering the document's labels and meta. The refusals carry the
  same codes as on objects: `DOMAIN_LABELS_OFF`,
  `DOMAIN_LABEL_PRIVILEGE_REQUIRED`, `DOMAIN_LABEL` not found, an invalid
  argument for a label that does not fit. A file nothing has bound, or one
  ruled not a document, takes no labels (`400`); an id the project does not
  have answers `404`.
- **The read**: `GET /studio-documents/v1/spec-rows` carries each row's
  `labels` and `label_meta`; the Specs tab filters by label in the browser, as
  it filters by queue.
- **Labels go with the document**: deleting an authored document, forgetting
  a binding, or ruling the file not a document (by a person or a scan) drops
  its labels in every project. Resetting a binding to undecided keeps them:
  it is still the project's document, its type reopened.
- **Off** in the edition (§8), the write answers `DOMAIN_LABELS_OFF` and the
  rows carry no `labels`.

### 4. Storage and the write path

- An object's labels are in its payload: `_labels`, an array of ids, and
  `_label_meta`, `{ id: { source, by, at } }` with `source` one of
  `person`, `agent`, `gear:<id>`, `rule:<id>`.
- A vocabulary entry is an object of the core type `label`, one per key with
  its values inside, scoped to the organization or the project. A kit's
  labels are synced from its manifest by `kit_registry` as objects it holds.
- Every write goes through `DomainStore` (`IndexedDomainStore`), per
  `studio-backend/AGENTS.md`. A label is never deleted from the graph; it is
  marked deleted (`store::DELETED_FIELD`).
- **Setting labels** is the `label` operation of `POST /mutate`
  (`{ "op": "label", "id", "add": [...], "remove": [...] }`): a
  read-modify-write of `_labels`/`_label_meta`, last writer wins. The graph
  reports no version on reads, so there is no `if_version` on it; a lost
  update costs one label, which the person sees and sets again. Every other
  write (`upsert`, `PATCH`, a gear's `put_objects`) drops incoming `_labels`
  and keeps the stored ones; `PATCH` refuses `_`-fields as before.
- The vocabulary is `PUT`/`DELETE /studio-domain-model/v1/labels/{namespace}/{key}`
  (`labels.manage`); the generic object routes refuse to write type `label`.
- **A gear's write keeps the labels.** A gear that writes an object (a sync's
  `put_objects`) replaces the payload it owns and keeps `_labels` and
  `_label_meta`: `IndexedDomainStore` merges them. A gear sets and removes
  only its own kit's labels. Without this the first sync after a person's
  labelling would erase it.
- **History** comes with the domain event journal (ADR-0067). Until it
  exists, `_label_meta` keeps the last change of each label: who, when, from
  where.

### 5. Query

`POST /studio-domain-model/v1/query` filters by label with the existing
array operator: `where: { "_labels": { "_contains": "org/audit" } }`, in both
executors (`query.rs`, `query/sql.rs`). `_labels` is a system field the
`where` check accepts, like `_type`; a list (`_contains: [a, b]`) asks for
all of them. The read model needs no new index: the SQL executor asks
`payload @> '{"_labels": [id]}'`, which the existing GIN index on `payload`
(`jsonb_path_ops`) serves.

Phase 2 adds `_has_key` (`org/client` with any value) and `group_by` over
`_labels` (facets with counts), each in both executors and in
`mirror_tests.rs`.

`GET /studio-domain-model/v1/labels?organization_id=&project_id=` answers the
vocabulary a place sees, already combined: levels, kits' states, hidden
labels and overrides.

### 6. Who labels

- Reading: whoever may read the object (ADR-0035). A label is not a secret of
  its own.
- Setting and removing: whoever may write the object, unless the label says
  `assign: privilege:<name>`, a privilege a kit registers through the access
  rules port (ADR-0079 §4). `assign: members` is the default.
- An **agent** sets labels itself, with the rights of the person it acts for,
  and `_label_meta` records `source: agent` and who started it, so its labels
  are visible as such and can be removed. An agent calls REST with its
  person's token, so the backend cannot tell it apart: the MCP tool
  `domain_label_objects` says so with `"actor": "agent"` on `/mutate`, by
  convention.
- A **gear** sets and removes only its own kit's labels (§4).
- A **project's spec document** (§3.1): whoever may change its binding in the
  project, plus the privilege a label asks for, exactly as for an object.

### 7. Screens

The core's components, in `mfe_packages/shared/src/domain/` so the core's
screens and every kit's screens use them without depending on each other:
`LabelChips`, `LabelPicker`, `LabelFilter`, `useLabelVocabulary`.

Phase 1 puts them on the screens that show domain objects:

| Screen | Adds |
|---|---|
| a level's type tabs (`admin-mfe` `TypeObjects`) | chips, a label filter, setting labels on one or several rows |
| a level's attributes (`ObjectAttributes`) | chips and the picker on the level's own object |
| Admin › Views (`ViewEditor`, `ViewTable`) | "has label" in a view's condition, a Labels column |
| Organization › Labels, Project › Settings › Labels | the vocabulary: add, change, delete `org`/`project` labels; kits' labels read-only, with hide and display overrides (phase 2) |

The project's Specs tab (`projects-mfe` `SpecsTable`) shows a Labels column
with the chips, sets a row's labels through the picker narrowed to labels that
apply to documents, and filters by label in its toolbar (§3.1).

Phase 2 colours the type graph by label, adds facets and overview tiles
(including the project's overview, which needs the overview-blocks port on
the project level).

### 8. The edition decides

Labels are the core's, and whether the product uses them is the edition's
choice (`vendor.studio.domain.labels`, set by the edition's values; on in the
`studio` edition). Off, the field is still part of every schema, the screens
show no chips or pickers, the vocabulary screens are absent, and the label
routes and label writes answer that labels are off in this deployment
(`DOMAIN_LABELS_OFF`). The switch is `STUDIO_DOMAIN_LABELS` in the profiles
and `backend.domainLabels` in the Helm chart; the frontend reads it as
`labels_enabled` in `GET /types`.

### 9. Phases

| Phase | What |
|---|---|
| 1 | `_labels`/`_label_meta` on every type; gear writes keep them (tested); `_contains` filter (served by the payload GIN index); type `label`; `org` and `project` vocabularies (`flag`, `enum`); `GET /labels`; the edition switch; setting labels on one or many objects; chips and filter on the screens of §7; the vocabulary screens; labels on a project's spec documents (§3.1) |
| 2 | `labels` in `kit.json` and a sample `compliance` kit; dormant, hide and overrides; `_has_key`, `group_by` facets; graph colouring; overview tiles; gears' own labels at sync; `text` |
| 3 | labels on types, shown as inherited; rules that set labels; history through the ADR-0067 journal once it exists |
| 4 | labels on fields and relations; policies over labels as findings |

## Consequences

- A mark that cuts across types costs no model change; a mark every object of
  a type needs is still a field of the type.
- Every gear that writes domain objects keeps labels it does not own; a new
  write path on `DomainStore` must too (an `IndexedDomainStore` override).
- The query language grows by one system field now and two operators in
  phase 2, each in both executors.
- An agent's labels are applied without review; the record of who started it
  is what makes them accountable.
- A document's labels are stored apart from the objects' (§3.1): a domain
  query (`_labels._contains`) does not find spec documents, and the Specs tab
  filters its own rows. One vocabulary and one rule set keep the two from
  drifting; a query across both would need the documents gear to answer it.

## More Information

- Design discussion: the decisions taken on 2026-12-07 are this ADR's §2–§8.
- Amendment 2026-12-07: documents carry labels from the same vocabularies,
  stored by the documents gear (§3.1); this revises the reach of decision 2.

## Traceability

- Code: `studio-backend/src/domain_model/` (`gts.rs`, `store.rs`, `query.rs`,
  `query/sql.rs`, `migrations.rs`, `labels.rs` with the `RecordLabels` port,
  labels routes), `studio-backend/src/documents/` (`doc_labels.rs`,
  `entity.rs` `document_label`, `migrations.rs` `m0032`, `data.rs`, the
  `spec-rows` routes), `studio-backend/src/kit_registry/` (phase 2),
  `studio-frontend/src-app/mfe_packages/shared/src/domain/`,
  `studio-frontend/src-app/mfe_packages/admin-mfe/`,
  `studio-frontend/src-app/mfe_packages/projects-mfe/src/screens/project/sections/specs/`
- Extends: ADR-0066, ADR-0070, ADR-0079
