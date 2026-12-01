# Glasshouse demo B: a gear changed, built and deployed from the browser

Demo B runs in our cluster (kube context `webstudio`), not on one Docker host
(demo A, `docker-compose.glasshouse.yml`). The flow:

1. Sign in to the Glasshouse portal (a Studio installation of edition
   `glasshouse`, see [the plan](../glasshouse-plan.md)).
2. Create a project from `constructorfabric/gears-rust`.
3. Open the IDE session. An AI agent changes a gear.
4. In the session terminal: `make test GEAR=<gear>`, then
   `gear-demo-deploy-k8s <gear>`.
5. Call `https://<host>/api/v1/<gear>/...` from two browsers.

Nothing here was checked on the cluster yet. The chart renders and lints; the
script was syntax-checked, and its chart packaging and payload were run
locally. Everything is opt-in: Dev and Test render exactly as before.

## What is built

| Piece | Where |
|---|---|
| Session size, workspace claim, extra env (Helm → env → `studio-session`) | `deploy/helm/studio-web/values.yaml` (`backend.sessions.resources`, `.workspace`, `.extraEnv`), `templates/backend/deployment.yaml`, `studio-backend/config/k8s.yaml` |
| Extra env reaches the session container, never a `STUDIO_*` name | `studio-backend/src/studio_session/k8s.rs` (`with_extra_env`), `config.rs` (`k8s_session_extra_env`) |
| The installation's values | `deploy/helm/values-glasshouse.example.yaml` |
| The deploy command, run in the session | `scripts/glasshouse/gear-demo-deploy-k8s` |
| The gear's chart (Deployment, Service, Ingress) | `scripts/glasshouse/gear-demo-chart/` |

## Why the deploy goes through the delivery kit, not kubectl

The task first asked for a ServiceAccount in the session and `kubectl cp` of
the binary into a running demo Pod. That is not what was built, because:

- A session Pod mounts no ServiceAccount token
  (`automountServiceAccountToken: false` in `studio_session/k8s.rs`), and a
  Glasshouse session must hold no secrets (the plan's first rule). A token in
  the session is a second way into the cluster beside Studio, with nobody
  recording who used it.
- Studio already deploys into a cluster, as the person, with a record:
  [ADR-0043](../adr/0043-an-organization-deploys-products-to-its-environments.md)
  (environments, the `studio-environments` gear),
  [ADR-0048](../adr/0048-a-product-ships-as-images-and-a-chart-in-the-organizations-registry.md)
  (images and a chart in the organization's registry, push tokens) and
  [ADR-0062](../adr/0062-a-projects-build-and-its-images-are-its-own-not-the-platforms.md)
  (only images under the project's own path). Studio and the demo namespace
  `studio-web-dev` already run a release through it (`studio-web-api-gateway`).

So `gear-demo-deploy-k8s` does, over the backend's API with the person's token:

1. `POST /studio-environments/v1/environments/{env}/push-tokens?project_id=`
   with `repositories: ["gear-demo"]`: a short-lived registry token for
   `<project prefix>/gear-demo` only. The stored registry login never leaves the
   server.
2. `crane append` one layer (`/app/cf-gears-example-server`, `/app/config.yaml`
   with the gateway on `0.0.0.0:8087` and `prefix_path: /api`) onto
   `debian:bookworm-slim`, then `crane mutate` the entrypoint and port. No
   Docker daemon and no image build in the Pod: the binary `make test` just
   tested is what runs.
3. `helm package` `gear-demo-chart` with the gear and host written into its
   defaults (a deploy carries no values of its own).
4. `POST /studio-environments/v1/deployments?project_id=` with
   `images: [{app: gear, image}]` and the chart (base64, at most 512 KiB), then
   poll `GET /deployments/{id}` until `succeeded`.

**Spike findings (read from the code, not run):**

- `POST /deployments` takes an uploaded chart without a build: `build` is
  optional, `chart` and `chart_ref` are one or the other
  (`environments/service.rs`, `request_deploy`). The run sets
  `gear.image.repository/tag` and `global.imagePullSecrets` (`model.rs`,
  `image_values`) and refuses a chart whose rendering names none of the images
  (`CHART_IGNORES_BUILT_IMAGES`); the demo chart reads exactly those keys.
- Refusals to expect: `IMAGE_NOT_IN_PROJECT_PATH` (the image must be under the
  push token's `prefix`), `RELEASE_NOT_PROMOTED` (an environment with
  `promote_from`: use one without), `ENVIRONMENT_HAS_NO_REGISTRY`, and
  `awaiting_approval` on a protected environment (the script stops and says
  so).
- The session's `/studio-api/*` bridge (`theia/docker/entrypoint.sh`) forwards
  any gateway path, `/studio-environments/*` included, when the call carries
  its own `Authorization`. The script does not need it: it calls
  `STUDIO_GATEWAY_URL` (the backend Service), which the session NetworkPolicy
  already admits.
- **Open: the person's token in a terminal.** The IDE hands the member's
  Studio token to an agent run as its provider key (`agent-credentials.ts`,
  `STUDIO_LLM_AUTH=bearer`). The script takes `STUDIO_TOKEN`, else that token
  (`ANTHROPIC_AUTH_TOKEN` / `ANTHROPIC_API_KEY`) when an agent runs it. That
  the Claude Code process really carries it in its environment is not
  verified. A plain terminal has no token; an IDE command that writes the
  window's token into the terminal's environment is the follow-up.
- A [preview](../adr/0055-a-build-is-previewed-in-a-namespace-of-its-own-that-expires.md)
  (`preview: {}` in the same request) would give each deploy a namespace and
  host of its own, expiring. Not used: the demo wants one stable address on
  the Studio host, and a preview needs a wildcard host for the environment.

## Helm values

`deploy/helm/values-glasshouse.example.yaml` is the whole installation, based
on Test. What matters for the demo:

| Value | Glasshouse | Why |
|---|---|---|
| `backend.kits.edition` | `glasshouse` | ADR-0079 §5 |
| `backend.sessions.image.repository` | `…/cf-studio-theia-rust` | the Rust stage of `theia/Dockerfile` |
| `backend.sessions.resources` | requests 4 CPU / 10Gi, limits 8 CPU / 14Gi | a worker node is 8 CPU / ~15.5Gi allocatable |
| `backend.sessions.workspace` | persistent, 50Gi, `cinder-postgres` | Cargo's registry and target dir survive a relaunch |
| `backend.sessions.extraEnv` | `CARGO_HOME=/workspace/.cargo`, `CARGO_TARGET_DIR=/workspace/.target`, `CARGO_BUILD_JOBS=6`, `CARGO_NET_OFFLINE=true` | warm, offline builds; 6 of 8 CPUs leaves the IDE responsive |
| `capacity` | limits 24 CPU / 40Gi, requests 10 CPU / 24Gi, `containerDefaults.max` 8 CPU / 16Gi | one session, one terminating, the platform |

The workspace class is `cinder-postgres`, not the default: the session runs
as uid 1000 and relies on `fsGroup`, which reaches a Cinder claim only when
its class sets `fsType` (#854). `cinder-default` sets none (checked with
`kubectl get sc`) and would mount `/workspace` root-owned and unwritable.
The backend's own claims use the `claimOwner` init container instead; a
session Pod has no such container.

A workspace claim is never deleted with its session (`destroy` keeps it, by
design). Each project that opens an IDE holds 50Gi until someone deletes
`cf-studio-session-<id>-workspace` by hand.

## What a cluster administrator does

The chart's deployer cannot do these (Argo CD project and RBAC limits).

1. **Namespace** `studio-glasshouse` for the installation, with the Postgres
   (CloudNativePG cluster and its `studio-postgres-app` /
   `studio-postgres-bootstrap` secrets), the IdP and app secrets as on Test,
   and DNS + TLS for `studio-glasshouse.cfabric.org` at Traefik.
2. **Session RBAC**: the namespaced Role/RoleBinding over pods, services
   **and persistentvolumeclaims** (create/get/list/watch/delete) for the
   backend's ServiceAccount (`rbac.create: false` as on Dev). With
   `rbac.create: true` the chart's `sessions-rbac.yaml` adds the claims rule
   itself when `workspace.persistent` is on; a Role bootstrapped by hand needs
   it added, or the first launch fails creating the workspace claim.
3. **Quota and LimitRange**: apply the chart's `capacity` block (or let the
   chart do it). The live LimitRange `max` is 4 CPU / 8Gi per container and
   refuses an 8 CPU / 14Gi session until raised.
4. **Kube API egress** for the backend (`kubeApiEgress` stays false; the
   CiliumNetworkPolicy goes into cluster-specific-bundles, as for Dev).
5. **Session egress**, only if the image is not prewarmed: a
   CiliumNetworkPolicy for `cf.studio.session: "1"` Pods with `toFQDNs`
   `crates.io`, `index.crates.io`, `static.crates.io`, `github.com`,
   `codeload.github.com`, plus the registry the demo pushes to and pulls its
   base from (`ghcr.io`, `pkg-containers.githubusercontent.com`,
   `registry-1.docker.io`, `auth.docker.io`, `production.cloudflare.docker.com`,
   or `harbor.constr.dev`). The chart's NetworkPolicy cannot name hosts.
   Without it the push in step 2 fails: the registry is the one egress the
   deploy itself needs.
6. **The environment** in the portal (an administrator of the demo
   organization): Environments › add one of kind `kubernetes` on the
   `webstudio` cluster connection, namespace e.g. `studio-web-dev`, a registry
   connection whose registry has a token service (ghcr.io or Harbor), not
   protected, no `promote_from`. Bind it to the project; note its id for
   `STUDIO_ENVIRONMENT_ID`.

## What the session image needs (for the image owner)

`cf-studio-theia-rust` (the Rust stage of `theia/Dockerfile`) must carry:

- `crane` (go-containerregistry, ≥ 0.15 for `mutate --exposed-ports`) and
  `helm` 3, besides `curl` and `node` (already there);
- `scripts/glasshouse/gear-demo-deploy-k8s` as
  `/usr/local/bin/gear-demo-deploy-k8s`, and `scripts/glasshouse/gear-demo-chart/`
  as `/usr/local/share/glasshouse/gear-demo-chart/`;
- a Debian base whose glibc is not newer than `debian:bookworm-slim`'s, or
  `GEAR_DEMO_BASE_IMAGE` set to the matching base: the binary runs there;
- the prewarm: with `CARGO_NET_OFFLINE=true` the first build on an empty
  claim needs the registry in `/workspace/.cargo`. Either the image carries a
  `cargo fetch`ed `CARGO_HOME` that the entrypoint copies onto an empty claim,
  or the prewarm runs once with `CARGO_NET_OFFLINE=false` where egress is open.

## Rehearsal

1. `helm template` with the Glasshouse values and read the session env:
   `STUDIO_SESSION_CPU_LIMIT=8`, `STUDIO_WORKSPACE_PERSISTENT=true`,
   `STUDIO_SESSION_EXTRA_ENV=CARGO_…`.
2. Install, sign in, create the project from gears-rust, open the IDE. Check
   the Pod: `kubectl -n studio-glasshouse get pod -l cf.studio.session=1 -o
   jsonpath='{.items[0].spec.containers[0].resources}'` and that
   `/workspace` is writable (`touch /workspace/x` in the terminal).
3. In the terminal: `cargo --version`, `ls $CARGO_HOME/registry`, then
   `make test GEAR=<gear>` (time it: the second run is the warm one).
4. `export STUDIO_ENVIRONMENT_ID=… GEAR_DEMO_HOST=studio-glasshouse.cfabric.org`
   and `gear-demo-deploy-k8s <gear>` (or ask the agent to run it). It prints
   the gear's URL.
5. Open `https://studio-glasshouse.cfabric.org/api/v1/<gear>/…` in two
   browsers. The example config has `auth_disabled: true`: the API is open to
   whoever reaches the host. Keep the host private (the chart's ingress is,
   unless `ingress.annotations` make it public).

## Reset

- The release: the portal's deployments list › uninstall, or
  `POST /studio-environments/v1/deployments` with `action: uninstall` and
  `product: gear-demo-<gear>`.
- The images: delete `<project prefix>/gear-demo` tags in the registry.
- The session: stop it in the portal; delete its workspace claim
  (`kubectl -n studio-glasshouse delete pvc cf-studio-session-<id>-workspace`)
  for a cold start, keep it for a warm one.

## Build in Kubernetes

The other way to ship the changed gear: the developer pushes the branch from
the IDE, and Studio builds that commit in the cluster and deploys it. No
binary leaves the session, no registry token enters it, and no product
assembly (`gearbox generate`, `product.gdl`) is involved: the project builds
the repository's own Dockerfile and chart (an *own build*, ADR-0054 §7).

### What runs

`POST /studio-environments/v1/builds?project_id=` starts a Job in the
project's build namespace (`<slug>-build`, ADR-0062 §7):

1. `prepare` (the pinned `studio-builder`) clones the repository at the ref
   and names the image `gear-demo` and the chart `gear-demo`; Studio then
   mints a push token for exactly `<project path>/gear-demo` and
   `<project path>/charts/gear-demo`.
2. `cache-owner` (only with a cache) hands the cache claim's mount point to
   uid 1000.
3. `build` runs rootless BuildKit:
   `buildctl-daemonless.sh build --frontend dockerfile.v0 … --opt
   build-arg:GEAR=<gear>` on `deploy/glasshouse/Dockerfile`, pushing
   `<project path>/gear-demo:sha-<commit>`.
4. `publish` packages and pushes `deploy/glasshouse/chart`.

Then `POST /studio-environments/v1/deployments?project_id=` with
`{"environment_id": …, "build": "<build id>"}` installs the chart with the
built image (`gear.image.repository/tag`) and the binding's values
(`gearName`, `host`). The gear answers at `https://<host>/api/v1/<gear>/…`.

### What Studio gained for it (studio-web)

| Piece | Where |
|---|---|
| `build_args` per image, checked (`[A-Z0-9_]` names, one-line values), passed as `--opt build-arg:K=V` | `environments/model.rs` (`OwnImage`, `checked_build_args`), `build.rs` (`build_args_env`, `BUILD_SCRIPT`) |
| `cache` per own build: BuildKit's state on the claim `studio-buildkit-cache`, `cache-owner` init, GC at ¾ of the claim, one build at a time (`flock`) | `model.rs` (`BuildCache`), `build.rs` (`cache_claim_manifest`, `ensure_cache_claim`, `job_manifest`) |
| The `build` container's size from the installation | `build.rs` (`BuildResources`), env `STUDIO_BUILD_{CPU,MEMORY}_{REQUEST,LIMIT}`, Helm `backend.builds.resources` |
| An own build needs no saved product | `service.rs` (`OWN_BUILD_PRODUCT_FILE`) |
| `build_args` and `cache` over REST | `rest.rs` (`OwnImageDto.build_args`, `ProjectBuildDto.cache`) |

None of it is Rust's: build args are any Dockerfile's `ARG`s, and the cache
keeps whatever a Dockerfile mounts with `RUN --mount=type=cache` (a .NET
service's `--mount=type=cache,target=/root/.nuget/packages` before
`dotnet restore`, npm's, Maven's) and every layer, for every image of a
multi-service repository (each image is its own BuildKit run on the same
state, one after another).

Build args and the cache live in the Job the backend writes, not in
`prepare`, so they work with the builder image the installation already
pins; a new backend is enough.

Why a claim and not a registry cache (`--export-cache type=registry`): a
registry cache carries layers only, never the contents of
`RUN --mount=type=cache`, so Cargo would rebuild every crate whose layer
changed, which, with `COPY . .`, is all of them. With BuildKit's state on a
claim, Cargo's registry and `target/` survive between Jobs, and a change to
one gear recompiles that gear and the server. The price: one build per
project at a time (RWO claim, BuildKit's state lock; a second build waits),
and a 60Gi claim per project that nobody deletes but an administrator.

### Files for the project's repository (gears-rust)

`scripts/glasshouse/gears-rust-overlay/` holds what to commit into the
project's fork of `constructorfabric/gears-rust`, at the same paths:

- `deploy/glasshouse/Dockerfile`: `rust:1.98.1-bookworm` (as
  `rust-toolchain.toml` and `deploy/docker/oop-gear.Dockerfile`), `ARG GEAR`,
  builds `cf-gears-example-server` with the features `make run GEAR=$GEAR`
  uses (`--no-default-features --features
  $GEAR,static-tenants,static-authn,static-authz`, plus mini-chat's and
  construct's extras), release as `make build` (`BUILD_PROFILE=dev` builds
  faster; `RELEASE_CODEGEN_UNITS=16` too). `make build GEAR=$GEAR` alone
  builds only the gear's crates, not a server, so the Dockerfile follows
  `make run`. Cargo's registry and `target/` are cache mounts; since every
  build clones afresh, the RUN gives unchanged files an old mtime and changed
  ones (by content hash, kept in `target/`) the current one, so Cargo
  recompiles only what changed. Runtime: `debian:bookworm-slim`,
  `config/quickstart.yaml` with the gateway on `0.0.0.0:8087` under `/api`,
  user 65532, `… --config /app/config.yaml run`.
- `deploy/glasshouse/chart/`: `gear-demo-chart` with the gear and host read
  from the binding's values instead of being written in by a script.
- `deploy/glasshouse/studio/project-build.json`: the body of
  `PUT /studio-environments/v1/project-build?project_id=` (`kind: own`, one
  image `gear` → `gear-demo`, `build_args.GEAR`, the chart, `cache` 60Gi on
  `cinder-postgres`). Kept out of `.cf-studio/`, which belongs to the
  `cf-studio` tool.
- `deploy/glasshouse/studio/bindings.json`: the body of
  `PUT /studio-environments/v1/bindings?project_id=` (profile `dev`, the
  environment's id, values `gearName` and `host`). The PUT replaces all of
  the project's bindings; the profile is the one `POST /builds` uses (the
  bound one when the request names none).

To change the gear, change `GEAR` (project build) and `gearName` (binding)
together.

### What the demo organization configures

What would stop a build before it is queued (`readiness.rs`, README "Before
a build or a deploy is queued"), and what to set so it does not:

| Refusal | Configure |
|---|---|
| `BUILDER_NOT_PINNED` | the installation's `backend.builds.builderImage` = `…/studio-builder@sha256:…` (or the backend image CI baked one into); `STUDIO_BUILDER_ALLOW_TAG=1` only on a stand |
| `REPOSITORY_CONNECTION_PERSONAL` / `…_UNREADABLE` | the project's repository (the gears-rust fork) reached through an **organization** GitHub connection that can read it, not a member's personal one |
| `ENVIRONMENT_HAS_NO_REGISTRY`, `REGISTRY_CONNECTION_PERSONAL`, `REGISTRY_TOKEN_TOO_BROAD` | an organization `registry` connection on the environment, to a registry with a token service (ghcr.io, Harbor), whose token can push but not administer or delete (`write:packages`, not `repo`/`delete:*`), or `allow_broad_registry_token` on the environment |
| `CLUSTER_*`, `NAMESPACE_*` | the environment's `kubernetes` connection is the bootstrapped `studio-environments:deployer` (version 2): it creates `<slug>-build` and `<slug>-<env>` labelled as Studio's and is admin there (PVCs, Jobs, Secrets) |
| `PRODUCT_NOT_SAVED` | none any more for an own build |
| `RELEASE_NOT_PROMOTED`, `awaiting_approval` | an environment without `promote_from`, not protected |

The cluster, checked read-only on `webstudio` (2026-12-01): workers are
3 × 8 CPU / ~15.5Gi; Studio-made namespaces carry no PSA label, LimitRange or
quota, which the `build` container needs (BuildKit runs seccomp and AppArmor
`Unconfined`: the build namespace must stay PSA `privileged`); the only
admission policy, `constructor-studio-environments`, governs namespaces and
role bindings, not PVCs or Pods. `cinder-postgres` sets `fsType: ext4`, so
`fsGroup` reaches it; `cinder-default` does not, which `cache-owner` covers.
Build Pods need egress to crates.io, `static.crates.io`, `index.crates.io`,
github.com (PDFium for `file-parser`), Docker Hub (`rust`, `debian`,
`moby/buildkit`) and the registry: open on `webstudio` today.

The installation's Helm values:

```yaml
backend:
  builds:
    builderImage: "ghcr.io/…/studio-builder@sha256:…"
    resources:
      requests: { cpu: "6", memory: 12Gi }
      limits: { cpu: "8", memory: 14Gi }
```

8 CPU / 14Gi fits one worker only while the session does not hold it too
(the session asks 4 CPU / 10Gi): the build Pod then waits for a node. A
build Pod on the node with the cache claim attached elsewhere waits for the
detach (tens of seconds).

### Run it

```sh
API=https://studio-glasshouse.cfabric.org/cf
P=<project id>; E=<environment id>; AUTH="Authorization: Bearer $TOKEN"
curl -fsS -X PUT -H "$AUTH" -H 'content-type: application/json' \
  "$API/studio-environments/v1/project-build?project_id=$P" \
  -d @deploy/glasshouse/studio/project-build.json
curl -fsS -X PUT -H "$AUTH" -H 'content-type: application/json' \
  "$API/studio-environments/v1/bindings?project_id=$P" \
  -d @deploy/glasshouse/studio/bindings.json      # environment_id filled in
# after `git push origin demo/<gear>` in the IDE:
curl -fsS -X POST -H "$AUTH" -H 'content-type: application/json' \
  "$API/studio-environments/v1/builds?project_id=$P" \
  -d "{\"environment_id\":\"$E\",\"ref\":\"demo/<gear>\"}"   # -> build_id
curl -fsS -H "$AUTH" "$API/studio-environments/v1/builds/<build_id>/log?project_id=$P"
curl -fsS -X POST -H "$AUTH" -H 'content-type: application/json' \
  "$API/studio-environments/v1/deployments?project_id=$P" \
  -d "{\"environment_id\":\"$E\",\"build\":\"<build_id>\"}"
```

`POST /builds/plan` with the same body says what the build would do and the
refusal it would meet, without starting it: run it first.

Expect the first build cold (all of gears-rust's dependencies, release:
tens of minutes on 8 CPU; the Job's deadline is 60 minutes: use
`BUILD_PROFILE=dev` if it does not fit) and later ones to compile the
changed gear, the server and the link only. Run one warm-up build before
the demo.

### Not checked yet

Nothing of this section ran on a cluster: no build Job has run in a
`*-build` namespace on `webstudio`, and the Dockerfile was not built (no
image builds on the authoring host). Checked: the backend's unit tests
(manifest, build args, cache, sizes, validation), the `build` step's shell
script with a stub `buildctl` (each build arg one argument, nothing
expanded), the Dockerfile's mtime step on a scratch tree, the chart with
`helm lint`/`helm template`, and the Helm env with `helm template`. To see
on the first run: rootless BuildKit's snapshotter on an ext4 claim, `flock`
in the `moby/buildkit` rootless image (without it, two concurrent builds of
one project fail instead of waiting), and how long the cold and warm builds
take.
