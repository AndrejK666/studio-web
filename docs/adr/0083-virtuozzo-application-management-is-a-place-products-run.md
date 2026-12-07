---
type: adr
status: proposed
date: 2026-12-07
---

# ADR-0083: Virtuozzo Application Management is a place an organization's products run, natively as containers or through a Kubernetes cluster it hosts

**ID**: `cpt-studio-adr-virtuozzo-environments`

Status: **proposed** · Date: 2026-12-07 · Extends `cpt-studio-adr-deployment-environments` (ADR-0043), ADR-0048 (a product ships as images and a chart in the organization's registry) and ADR-0079 (the core knows no kit; kits contribute through core ports) · Follows the shape of `cpt-studio-adr-research-environments` (ADR-0049)

## Table of Contents

<!-- toc -->

- [Context and Problem Statement](#context-and-problem-statement)
- [Considered Options](#considered-options)
- [Decision Outcome](#decision-outcome)
  - [1. V/AM is a connection of the organization](#1-vam-is-a-connection-of-the-organization)
  - [2. A `virtuozzo` environment is a V/AM environment per product](#2-a-virtuozzo-environment-is-a-vam-environment-per-product)
  - [3. A deploy is a JPS manifest made from the rendered chart](#3-a-deploy-is-a-jps-manifest-made-from-the-rendered-chart)
  - [4. A Kubernetes cluster on V/AM is a `kubernetes` environment](#4-a-kubernetes-cluster-on-vam-is-a-kubernetes-environment)
  - [5. What Studio calls in V/AM](#5-what-studio-calls-in-vam)
  - [6. Phases](#6-phases)
- [Consequences](#consequences)
- [More Information](#more-information)
- [Traceability](#traceability)

<!-- /toc -->

## Context and Problem Statement

Virtuozzo Application Management (V/AM, formerly Virtuozzo Application
Platform, formerly Jelastic PaaS) is the platform-as-a-service that hosting
providers run on Virtuozzo infrastructure. A customer there gets
*environments*: groups of containers (Docker images or the platform's own
stacks) sized in cloudlets, with a public domain, SSL, scaling and billing,
driven by one REST API (`https://<api host>/1.0/<group>/<service>/rest/<method>`)
and by JPS manifests, a declarative description of an environment the
platform installs in one call.

Studio deploys a product into an organization's environments (ADR-0043) as
images and a Helm chart (ADR-0048). Today a place is a Kubernetes cluster or
a Constructor Research project (ADR-0049). An organization that hosts with a
Virtuozzo provider has neither: it has a V/AM account. It can run a product
there in two ways, and both are real customer setups:

- **natively**: each service of the product is a Docker container of one V/AM
  environment, with no Kubernetes in sight;
- **through Kubernetes**: V/AM installs a Kubernetes cluster from its
  marketplace (the `kubernetes` JPS), and the product's chart goes there as
  into any cluster.

What should Studio know of V/AM, and where does each way live?

## Considered Options

1. **Kubernetes only.** The organization installs a cluster in V/AM by hand
   and connects it as `kubernetes`. No new code, but the cluster is a paid
   extra on most providers, it is installed and upgraded outside Studio, and
   the customers who chose a PaaS precisely to avoid Kubernetes are left out.
2. **Native only.** A V/AM environment per product, made from the chart.
   Covers the PaaS customer, but an organization that already runs Kubernetes
   on V/AM would lose what the chart path gives (hooks, jobs, ingress rules).
3. **Both, on one connection.** One `virtuozzo` connection; a `virtuozzo`
   environment runs products natively; a cluster V/AM hosts is a `kubernetes`
   environment, which the same connection can create.

## Decision Outcome

Chosen option: **3, both, on one connection**. The native way is new work
and follows the Research shape (a chart becomes services). The Kubernetes way
reuses all of ADR-0043 and ADR-0048 and needs only a way to obtain the
cluster.

### 1. V/AM is a connection of the organization

A connection of the `virtuozzo` provider (category *cluster*: products are
deployed into it, nothing is browsed) holds:

- **address**: the platform's API host, `https://app.<platform domain>`
  (each provider runs its own platform; there is no default);
- **credential**: a V/AM *personal access token*, made in the dashboard
  (Settings › Access tokens) with the rights the deploy needs, and stored in
  credstore like every credential. Studio never signs in with a password:
  `users.Authentication.Signin` needs one, a token does not.

Everything V/AM brings is one kit, `virtuozzo-am` (Virtuozzo Application
Management), which requires `delivery`: a built-in kit, opt-in (an
organization that hosts with a Virtuozzo provider installs it), switched on or
off per deployment like any kit (ADR-0079 §5). Its gear is the driver, a
plugin gear `virtuozzo-connector-plugin` under studio-connector's
connector-driver port (ADR-0079), beside the delivery kit's
`kubernetes-connector-plugin`; it stands down when the kit is off. A
`virtuozzo` environment is added or changed only where the kit applies and
while the deployment runs it; otherwise the request is refused naming the kit
(`KIT_NOT_INSTALLED`). The kit's code lives in studio-environments
(`environments/virtuozzo/`), because the manifest is made from that gear's
`research_app::Application` and the kind and target are its model; the plugin
gear reaches only the driver there. *Test* reads the account the token belongs to
and lists its environments, and reports what it saw; a failed call says which
one and what V/AM answered.

An environment refuses a personal connection, as a cluster's does: a run is
the organization's service (ADR-0043).

### 2. A `virtuozzo` environment is a V/AM environment per product

`EnvironmentKind::Virtuozzo` joins `Kubernetes` and `Research`. Its target
(`VirtuozzoTarget`) names:

- `region`: the V/AM region (hardware node group) new environments go to;
  empty, the platform's default;
- `env_group`: the V/AM environment group the product's environments are
  filed under (`Studio` by default; an administrator names
  `Studio/<organization>` where one V/AM account serves several), so the
  provider's dashboard shows them together;
- `name_prefix`: what each V/AM environment name starts with (lowercase
  letters, digits and `-`, at most 20; the environment's name by default);
  the rest is the project's slug and the product, so two projects never
  meet.

V/AM keeps the images it runs pulled from a registry, so a `virtuozzo`
environment names the organization's registry like a cluster does (ADR-0048
§1), and the registry's pull credential goes into the manifest (§3). V/AM
has no shared database server for the product: the database mode is the
product's own (a container of the environment) or none.

Namespaces, bootstrap manifests and readiness do not apply: a V/AM
environment *is* the isolation.

### 3. A deploy is a JPS manifest made from the rendered chart

A deploy renders the product's chart with the build's images (`helm
template`) as a Research deploy does, and reads the same
`research_app::Application` from it: services, images, ports, variables,
secret variables, files from ConfigMaps, writable folders, the user. From it
Studio writes one JPS manifest (`type: install`):

- one node per service: `nodeType: docker`, `image`, its `nodeGroup` (the
  service name), `env` (variables and secret variables; V/AM keeps no
  separate secret store for containers), `cmd`/`entrypoint` from the chart,
  cloudlets (one cloudlet is 128 MiB and 400 MHz): meant to come from the
  chart's resource requests (fixed) and limits (flexible), but
  `research_app` does not read a container's resources yet, so every node
  gets 1 fixed and 8 flexible until it does; `count` from the replicas;
- `links` between services that call each other by name (in a variable or a
  configuration file), aliased to each name used -- the chart's own and
  Research's `svc-<name>`, which `research_app` rewrites an address to -- so
  the names resolve;
- the registry's address and pull login (`registry: { url, user, password }`)
  on every node whose image is under the environment's registry prefix;
- the service with the chart's ingress gets the environment's public domain
  and SSL.

Files from ConfigMaps and writable folders are baked into the image, as for
Research (ADR-0049 §3): the same overlay, the same build step.

The first deploy installs the manifest as a new V/AM environment; a later one
redeploys each node group to its new image and updates its variables, so the
domain, data volumes and the environment's history stay. An uninstall
deletes the environment. Previews (ADR-0055) are V/AM environments of their
own, deleted by the sweep.

The manifest is a pure function of the `Application` and the target
(`virtuozzo::jps`), tested without V/AM.

### 4. A Kubernetes cluster on V/AM is a `kubernetes` environment

A cluster V/AM hosts is an ordinary `kubernetes` connection and environment:
everything of ADR-0043, ADR-0048, ADR-0055 and ADR-0062 applies unchanged.
What V/AM adds is how to get one: from a `virtuozzo` connection, an
administrator can ask Studio to install the marketplace's `kubernetes` JPS
(topology, version, region), and Studio, when it is up, reads the cluster's
API address and a token for it and makes the `kubernetes` connection, then
applies the bootstrap manifest. Until then an administrator does those steps
by hand, and the connection they make works the same.

### 5. What Studio calls in V/AM

All calls go through one client of the delivery kit (`virtuozzo::api`, like
`research_api`), never from a request path for anything but *test*:

| What | V/AM API |
|---|---|
| who the token is | `users.Account` (account info) |
| the environments | `environment.Control.GetEnvs` |
| one environment | `environment.Control.GetEnvInfo` |
| install a manifest | `marketplace.Jps.Install` |
| a node group to a new image | `environment.Control.RedeployContainersByGroup` |
| a node group's variables | `environment.Control.AddContainerEnvVars` |
| remove an environment | `environment.Control.DeleteEnv` |

Every call passes the token as `session`; every answer carries `result` (0
is success) and, on failure, `error`. The method names and parameters above
are from the platform's public reference (API 8.15) and are **not yet
checked against a live platform**: the client keeps them in one place, and
phase 1 ends with a run against one. One known doubt: the reference's
`DeleteEnv` takes the account's password, which a token-only connection does
not have.

In phase 1 an environment's *test* is the only call on a request's path
(who the token is and how many environments it sees); a deploy, build,
preview, status or log of a `virtuozzo` environment is refused with
`ENVIRONMENT_VIRTUOZZO_NOT_YET`, never run as if it were a cluster.

### 6. Phases

1. **Foundation** (this ADR's first change): the connection and its driver
   with *test*; the environment kind and its target, checked; the JPS
   manifest from an `Application`, tested; the API client. A deploy into a
   `virtuozzo` environment is refused with a reason until phase 2.
2. **Native deploy**: the deploy task (install, redeploy, uninstall),
   previews, the deployment's status from `GetEnvInfo`, the Releases tab.
3. **Cluster from V/AM**: the `kubernetes` JPS install and the connection it
   yields.
4. **Metering**: V/AM's billing history per environment into the
   organization's costs (`studio-usage`), next to cluster estimates.

## Consequences

- An organization on a Virtuozzo provider deploys without running
  Kubernetes; one that runs Kubernetes on V/AM keeps the chart path.
- The chart stays the one description of a product (ADR-0048): the native way
  reads it, it does not replace it. What a chart says that V/AM cannot do
  (jobs, hooks, CRDs, network policies) is a refusal naming it, as for
  Research.
- Secret variables become ordinary container variables in V/AM. That is the
  platform's model; the connection's rights decide who can read them there.
- One more kit (`virtuozzo-am`, on top of delivery), one more driver and one
  more environment kind; the core learns nothing of V/AM (ADR-0079).

## More Information

- V/AM product page: <https://www.virtuozzo.com/application-management/>
- Platform API reference (8.15): <https://docs.jelastic.com/api/>
- JPS manifests (Cloud Scripting): <https://docs.cloudscripting.com/creating-manifest/basic-configs/>
- The `kubernetes` JPS: <https://github.com/jelastic-jps/kubernetes>

## Traceability

- Code: `studio-backend/src/environments/virtuozzo/`,
  `studio-backend/src/environments/plugins/virtuozzo/`
- Kit: `studio-backend/src/kit_registry/builtin/virtuozzo-am.kit.json`
- Extends: ADR-0043, ADR-0048, ADR-0079; follows ADR-0049
