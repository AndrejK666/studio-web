---
type: design
---

# Domain model

<!-- Kept by Constructor Studio from the Domain model tab: one section per entity. Edit it here or there; Studio rewrites only the section of the entity it saves. -->

What Constructor Studio keeps and acts on, one section per entity, and how each
relates to the others. Every statement here is already made by an ADR, a design
or a feature document; this page says it once, in one place, in the words
`docs/` uses, so the Domain model tab can draw it. Where a document goes deeper,
the section links to it.

## Tenant

A tenant is an organization, a workspace or a project, held by account-management.
Organizations, workspaces and projects are tenants of their own tenant types, under
the platform root ([ADR-0010](adr/0010-projects-are-am-tenants.md)).

| Field | What it holds |
|---|---|
| type | organization, workspace or project |
| parent_id | the tenant it sits under |

- Tenant has parent **Tenant**.
- Tenant holds **Tenant metadata**.

## Tenant metadata

A typed record attached to a tenant: project config, workspace settings and a
member's personal connections are tenant metadata.

- Tenant metadata belongs to **Tenant**.

## Platform root

The tenant every organization is created under. A membership of the platform root
makes a platform administrator ([ADR-0019](adr/0019-a-role-narrows-what-a-member-may-do.md)).

- Platform root is a **Tenant**.
- Platform root contains **Organization**.

## Organization

The top level of the ownership hierarchy: a tenant of the organization type,
created under the platform root.

| Field | What it holds |
|---|---|
| name | what members call it |
| owner | the person who created it |

- Organization is a **Tenant**.
- Organization contains **Workspace**.
- Organization has **Membership**.
- Organization defines **Document type**.
- Organization keeps **Installation**.
- Organization has **Connection**.

## Workspace

A working context with one purpose inside an organization: a tenant of the
workspace type. A workspace inherits its organization's catalogue
([ADR-0010](adr/0010-projects-are-am-tenants.md)).

- Workspace is a **Tenant**.
- Workspace belongs to **Organization**.
- Workspace contains **Project**.
- Workspace owns **Document**.
- Workspace has **Session**.
- Workspace holds **Workspace settings**.

## Workspace settings

What a workspace is configured with; the workspace level has only Projects until
its settings exist.

- Workspace settings belongs to **Workspace**.
- Workspace settings is **Tenant metadata**.

## Project

An effort inside a workspace, with its own members, in the chain Organization →
Workspace → Project; a tenant of the project type
([ADR-0010](adr/0010-projects-are-am-tenants.md)). The product is the project's
result.

| Field | What it holds |
|---|---|
| name | what members call it |
| status | where the project is on its path |

- Project is a **Tenant**.
- Project belongs to **Workspace**.
- Project holds **Project config**.
- Project has **Source**.
- Project has **Project artifact**.
- Project selects **Journey stage**.
- Project has **Specification**.
- Project makes **Product**.
- Project has **Project-scoped grant**.

## Project config

Tenant metadata of the project config type holding mode, stages, status, brief and
sources ([project-create](feature/project-create.md)).

| Field | What it holds |
|---|---|
| mode | how the project is run |
| stages | the journey stages it selected |
| status | the project status |
| brief | what the project is for |
| sources | the repositories it reads |

- Project config belongs to **Project**.
- Project config is **Tenant metadata**.
- Project config lists **Source**.

## Journey stage

A step of a project's path, from a catalogue a project selects from
([ADR-0005](adr/0005-projects-domain-gear.md)).

- Journey stage is selected by **Project**.

## Person

The canonical person: one human in Studio, reachable from any gear, who may sign in
with several logins ([ADR-0018](adr/0018-an-identity-proves-it-is-you-and-decides-nothing-else.md),
[ADR-0025](adr/0025-the-person-is-the-key-not-the-login.md)).

- Person has **Identity**.
- Person has **Profile**.
- Person holds **Membership**.
- Person owns **Connection**.
- Person owns **Provider key**.

## Profile

What a person shows of themselves: name, photo and the identities hanging off it.

- Profile belongs to **Person**.
- Profile shows **Identity**.

## Identity

A login that proves it is the person signing in and decides nothing else: it holds
facts about signing in and no product state
([ADR-0018](adr/0018-an-identity-proves-it-is-you-and-decides-nothing-else.md)).

| Field | What it holds |
|---|---|
| provider | the identity provider |
| subject | the provider's id for the login |

- Identity belongs to **Person**.
- Identity is confirmed by **Proof of control**.
- Identity has **Alias**.

## FederatedAccount

A brokered login as Keycloak keeps it, with provider, user_id and user_name
([ADR-0015](adr/0015-a-brokered-login-is-a-proof-of-control.md)).

- FederatedAccount is an **Identity**.

## DirectoryIdentity

A login as the identity directory lists it, for resolving who wrote what
([ADR-0015](adr/0015-a-brokered-login-is-a-proof-of-control.md)).

- DirectoryIdentity is an **Identity**.

## Alias

Another spelling of the same person in a source system, such as a commit author or
a GitHub login ([ADR-0012](adr/0012-self-service-identity-resolution.md)).

- Alias belongs to **Identity**.
- Alias is confirmed by **Proof of control**.

## Proof of control

A brokered login that shows the person controls an identity or an alias
([ADR-0015](adr/0015-a-brokered-login-is-a-proof-of-control.md)).

- Proof of control confirms **Identity**.

## Membership

A person in an organization, with the role they hold there. Authentication does not
grant it; it is recorded where assignment happens
([ADR-0011](adr/0011-authentication-does-not-grant-organization-membership.md),
[ADR-0016](adr/0016-membership-is-recorded-where-assignment-happens.md)).

| Field | What it holds |
|---|---|
| person | who |
| organization | where |
| role | what they may do there |

- Membership belongs to **Person**.
- Membership belongs to **Organization**.
- Membership carries **Role**.
- Membership is created by **Invite**.

## Invite

How a person is brought into an organization ([ADR-0004](adr/0004-users-onboarding-roles.md)).

- Invite creates **Membership**.

## Role

What a member may do, narrowed from what the platform allows
([ADR-0019](adr/0019-a-role-narrows-what-a-member-may-do.md)).

- Role carries **Privilege**.
- Role is granted by **Role grant**.

## Privilege

One thing a role permits.

- Privilege is carried by **Role**.

## Role grant

Access as member, role and scope together ([ADR-0004](adr/0004-users-onboarding-roles.md)).

- Role grant grants **Role**.
- Role grant is given to **Membership**.
- Role grant applies to **Scope**.

## Owner grant

The role grant that follows an owner membership
([ADR-0016](adr/0016-membership-is-recorded-where-assignment-happens.md)).

- Owner grant is a **Role grant**.

## Project-scoped grant

A role grant whose scope is one project ([ADR-0009](adr/0009-roles-over-tenant.md)).

- Project-scoped grant is a **Role grant**.
- Project-scoped grant applies to **Project**.

## Scope

The tenant a role grant applies to: an organization, a workspace or a project.

- Scope is a **Tenant**.

## Platform administrator

A membership of the platform root, not a privilege inside an organization
([ADR-0019](adr/0019-a-role-narrows-what-a-member-may-do.md)).

- Platform administrator is a **Membership**.
- Platform administrator belongs to **Platform root**.

## Connection

A connection to a source host, a model provider or a chat platform: provider,
label, base URL, scope and owner tenant, with a credstore reference. It carries
the identity of one person ([ADR-0030](adr/0030-a-shared-session-is-many-people-each-as-themselves.md)).

| Field | What it holds |
|---|---|
| provider | GitHub, GitLab, a model provider, a chat platform |
| base_url | where the host answers |
| credential | the credstore reference to its secret |

- Connection belongs to **Organization**.
- Connection is created by **Person**.
- Connection holds **Credential**.
- Connection has **Connection health**.
- Connection lists **Repository**.

## Credential

The secret a connection uses, kept in credstore and never shown back.

- Credential belongs to **Connection**.

## Connection health

Whether a connection still works, as a member reads it
([connection-create](feature/connection-create.md)).

- Connection health describes **Connection**.

## Provider key

A person's own key to a model provider, on their profile; Studio's model calls use
the requesting person's key.

- Provider key belongs to **Person**.

## Repository

A Git repository on a connection's host: the unit of sync and retry
([project-artifacts](feature/project-artifacts.md)).

- Repository belongs to **Connection**.
- Repository is read by **Source**.
- Repository has **Pull request**.
- Repository has **Issue**.

## Source

A repository a project reads, recorded in the project config's sources
([ADR-0010](adr/0010-projects-are-am-tenants.md)).

- Source belongs to **Project**.
- Source reads **Repository**.
- Source uses **Connection**.
- Source has **Import**.

## Import

One sync of a source into the project's artifacts; the first import fills the
artifacts section, later ones keep it current
([project-artifacts](feature/project-artifacts.md)).

- Import reads **Source**.
- Import writes **Project artifact**.

## Project artifact

A file that belongs to a project and can be opened in the editor: synced from a
repository, uploaded, or generated by Studio
([project-artifacts](feature/project-artifacts.md)).

| Field | What it holds |
|---|---|
| repository | where it came from |
| path | where it sits there |
| sync state | whether it matches the repository |

- Project artifact belongs to **Project**.
- Project artifact comes from **Repository**.
- Project artifact has **Finding**.

## Pull request

A pull request of a project's repository, synced as an artifact node.

- Pull request belongs to **Repository**.

## Issue

An issue of a project's repository, synced as an artifact node.

- Issue belongs to **Repository**.

## Document

An authored document: a specification, a design, an ADR. It is created from a
document type and bound to a project's file.

- Document is created from **Document type**.
- Document belongs to **Workspace**.
- Document has **Finding**.
- Document declares **Requirement**.

## Document type

A template, section checklist, rules and questionnaire a document is validated
against. Organizations define the document types their projects fill in
([ADR-0014](adr/0014-document-types-are-components.md)).

- Document type is a **Component**.
- Document type is defined by **Organization**.
- Document type is distributed in **Kit**.

## Specification

The documents that say what a project's product must do: the PRD, the design, the
decomposition, the features.

- Specification belongs to **Project**.
- Specification is a **Document**.
- Specification requires **Capability**.

## Requirement

One thing a specification says the product must do, under a `cpt-` id.

- Requirement is declared by **Document**.
- Requirement needs **Capability**.

## Finding

What Studio reports about a document or an artifact: a contradiction, a gap, an
unclear passage, at the place in the text it is about.

- Finding is about **Document**.
- Finding is about **Project artifact**.

## Capability

A key of the capability vocabulary a specification declares, from which gears are
suggested ([ADR-0014](adr/0014-document-types-are-components.md)).

- Capability is required by **Specification**.
- Capability is realized by **Gear**.
- Capability is proposed in **Mapping proposal**.

## Mapping proposal

A proposal mapping a capability to a gear.

- Mapping proposal maps **Capability**.
- Mapping proposal proposes **Gear**.

## Component

A catalogue entry as publishable bytes, versioned, with a manifest; its publisher
changes it ([ADR-0014](adr/0014-document-types-are-components.md)).

- Component is published in **Kit**.
- Component is used through **Installation**.

## Installation

What a tenant actually uses of a component, and its local edits as an override
([ADR-0014](adr/0014-document-types-are-components.md)).

- Installation installs **Component**.
- Installation belongs to **Organization**.
- Installation has **Override**.

## Override

A tenant's local edit of an installed component, written against the component's
version.

- Override belongs to **Installation**.

## Kit

A versioned bundle of document types, templates, prompts and checklists in its own
Git repository, listed in the kit catalogue
([kit-registry-prototype](kit-registry-prototype.md)).

- Kit contains **Document type**.
- Kit contains **Component**.
- Kit is listed by **Registry entry**.

## Registry entry

One kit in the kit catalogue; the first official entry is sdlc.

- Registry entry lists **Kit**.

## Gear

A backend unit with its own database, a catalogue node; gears realize capabilities
and make up the product.

- Gear realizes **Capability**.
- Gear is part of **Product**.
- Gear has **Gear version**.

## Gear version

A published version of a gear, which a product uses by version.

- Gear version belongs to **Gear**.

## Product

What a project makes: the gears assembled into a running application.

- Product is made by **Project**.
- Product has **Gear**.
- Product runs in **Environment**.

## Environment

Where a product runs: a deployment with its own address and configuration.

- Environment runs **Product**.

## Session

A running Theia IDE container or Pod for one workspace, managed by studio-session;
it opens with the project's repositories.

- Session belongs to **Workspace**.
- Session opens **Repository**.
- Session has **Presence**.

## Desktop session

A session whose IDE runs on the member's machine and whose secrets stay on the
server, kept as a lease ([ADR-0027](adr/0027-a-desktop-session-keeps-the-secrets-on-the-server.md)).

- Desktop session is a **Session**.
- Desktop session holds **Lease**.

## Lease

How long a desktop session may use the server's secrets before it renews.

- Lease belongs to **Desktop session**.

## Presence

Who is in a session or on a screen now, tracked by studio-presence.

- Presence belongs to **Person**.
- Presence is shown in **Session**.

## Direct message

A message from one member to another, served by studio-presence.

- Direct message is sent by **Person**.

## Announcement

A message to the shell — project opened, workspace named, tenant written by an
overlay ([ADR-0020](adr/0020-one-contract-with-the-frontend.md)).

- Announcement names **Tenant**.

## Domain type

A type of the domain model stored in graph-storage and cataloged in the
types-registry ([ADR-0024](adr/0024-domain-model-in-graph-storage.md)).

- Domain type is a **GTS type**.
- Domain type declares **Relation kind**.
- Domain type has **Object type**.

## Object type

A domain entity of the knowledge graph; it inherits from the base entity it extends.

- Object type is a **Domain type**.

## Relation kind

How two domain types are joined — member, owns, references, composes.

- Relation kind is declared by **Domain type**.

## GTS type

A type Studio registers in both the platform types-registry and the graph-storage
ontology ([ADR-0013](adr/0013-types-registry-catalogs-meaning-graph-storage-contracts-storage.md)).

- GTS type is cataloged in **Types registry**.

## Types registry

The platform's catalogue of what every GTS type means.

- Types registry catalogs **GTS type**.
