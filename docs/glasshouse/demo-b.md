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
