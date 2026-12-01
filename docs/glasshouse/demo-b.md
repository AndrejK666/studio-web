# Glasshouse demo B: a gear changed in the browser, built and deployed by Studio

Demo B runs in our cluster (kube context `webstudio`). The flow:

1. Sign in to the Glasshouse portal (a Studio installation of edition
   `glasshouse`, see [the plan](../glasshouse-plan.md)).
2. Create a project from `constructorfabric/gears-rust` (a fork that carries
   its own Dockerfile and chart, see below).
3. Open the IDE session. An AI agent changes a gear on a branch;
   `make test GEAR=<gear>` in the session terminal.
4. In the terminal: `gear-demo-ship <environment-id>`. A notification asks
   the people at the IDE to allow it; one clicks **Allow**.
5. The script pushes the branch, Studio builds it in a Job in the cluster,
   deploys that build and the script prints the gear's address.
6. Call `https://<host>/api/v1/<gear>/...` from two browsers.

Nothing here was checked on the cluster yet. The delegation (broker, window,
helper) and `gear-demo-ship` are unit-tested against fakes; see "Tested".
Everything is opt-in: Dev and Test render exactly as before.

## What is built

| Piece | Where |
|---|---|
| Session size, workspace claim, extra env (Helm → env → `studio-session`) | `deploy/helm/studio-web/values.yaml` (`backend.sessions.resources`, `.workspace`, `.extraEnv`), `templates/backend/deployment.yaml`, `studio-backend/config/k8s.yaml` |
| Extra env reaches the session container, never a `STUDIO_*` name | `studio-backend/src/studio_session/k8s.rs` (`with_extra_env`), `config.rs` (`k8s_session_extra_env`) |
| The installation's values | `deploy/helm/values-glasshouse.example.yaml` |
| The ship command, run in the session | `scripts/glasshouse/gear-demo-ship` (+ `gear-demo-ship.test.mjs`) |
| A terminal acting as the person, without their token | `theia/studio/src/common/session-delegation-protocol.ts`, `node/session-delegation-broker.ts`, `node/session-delegation-contribution.ts`, `browser/session-delegation-window.ts`, `browser/session-delegation-contribution.ts`; the helper `scripts/glasshouse/studio-session-api` |
| A starting point for the repository's own chart (app `gear`) | `scripts/glasshouse/gear-demo-chart/` |

## Nothing is built in the session

The session builds and tests (`make test`), but what runs in the cluster is
built by Studio, from the pushed branch, the way every project build runs
([ADR-0048](../adr/0048-a-product-ships-as-images-and-a-chart-in-the-organizations-registry.md) §9,
[ADR-0054](../adr/0054-a-project-keeps-environments-of-its-own-on-places-the-organization-opens.md) §7,
`studio-backend/src/environments/build.rs`). So the session needs no registry
credential, no image tooling and no Kubernetes access
(`automountServiceAccountToken: false` in `studio_session/k8s.rs`), and the
build and deploy are recorded in the project's Builds and Deploys like any
other. `gear-demo-ship`:

1. pushes the current branch to `origin` (the session's git credential
   helper) and waits until `git ls-remote` shows HEAD;
2. asks for a grant (below);
3. `POST /studio-environments/v1/builds?project_id=` with
   `{environment_id, ref: <branch>}` (and `profile`, `product_file` when
   set): a Job in the environment's cluster clones the branch, builds the
   images and publishes them and the chart under the environment's registry;
4. follows `GET /builds/{id}/log` (each step's tail, printed once) until
   `GET /builds/{id}` is `passed` (or stops at `failed` with its step and
   cause);
5. `POST /studio-environments/v1/deployments` with `{environment_id,
   profile, product, build}`: the backend reads the chart and images the
   build published (`service.rs`, `what_build_published`; `BUILD_NOT_PASSED`,
   `BUILD_PUBLISHED_NO_CHART`);
6. polls `GET /deployments/{id}/status` until `deployment.state` is
   `succeeded` and prints `https://<host>/` for each of its `hosts`. A
   protected environment answers `awaiting_approval`: the script stops there.

The project must build **its own** way (ADR-0054 §7, set in the portal's
project build settings, `/studio-environments/v1/project-build`): one image
with app `gear`, the repository's Dockerfile, and a chart folder. The chart
in `scripts/glasshouse/gear-demo-chart/` is that chart's starting point:
copy it into the gears-rust fork, set `gearName` and `host` in its
`values.yaml`. The Dockerfile must produce an image whose entrypoint runs
`cf-gears-example-server --config <config>` with the api-gateway on
`0.0.0.0:8087` and `prefix_path: /api`. **Neither is in gears-rust yet.**

## The person's token stays in their browser

A hosted session holds no person's token: several people share it
([ADR-0030](../adr/0030-a-shared-session-is-many-people-each-as-themselves.md)),
and a Glasshouse session keeps no secrets. The token is only in each
person's browser window (the portal bridge, `StudioApi.token`), refreshed
there. So a terminal command does not get a token; it borrows a window:

- The IDE backend starts a **delegation broker** on loopback and puts
  `STUDIO_SESSION_DELEGATE=http://127.0.0.1:<port>#<secret>` in its own
  environment before any window opens, so every terminal, task and agent
  inherits it (only in a hosted session: `STUDIO_SESSION_TOKEN` set, no
  `STUDIO_DESKTOP_URL`; the desktop has its own token broker).
- `studio-session-api grant <environment>` asks the broker for a grant. The
  broker asks every open window; each shows a notification ("a command in
  this session's terminal asks to build this project in environment … and
  deploy that build there, as <you>, for 30 min") with **Allow** / **Deny**.
  The first person to allow binds the grant to their window; the other
  windows' questions are withdrawn. Nobody answers in 2 minutes: refused.
- `studio-session-api call <grant> METHOD PATH [body]` relays one call. The
  broker checks it against the grant, then **the window makes it** with its
  own token through the same-origin `/studio-api` bridge, and only the
  answer comes back. The window checks it again against what it allowed:
  the IDE backend is reachable by anything in the container, the token is not.
- A grant covers exactly, for this session's project P (its workspace id,
  never the caller's choice) and one environment E:
  `POST /builds?project_id=P` naming E; `GET /builds/{id}` and
  `/builds/{id}/log`; `POST /deployments?project_id=P` naming E and a
  `build`, with no `chart`, `chart_ref`, `images`, `redeploy_of`, `preview`
  or non-install `action`; `GET /deployments/{id}/status`. The query is
  exactly `project_id=P`. Nothing else: no push tokens, no other project,
  environment or gear (`permits` in `session-delegation-protocol.ts`).
- It lasts 30 minutes, ends when its window closes, and `gear-demo-ship`
  revokes it on exit. What the terminal holds is a grant id, worthless for
  anything else.
- Studio records the build and the deployment as the person who allowed
  them.

Limits, stated: anyone in the container can ask (the broker's secret is in
every process's environment, as the session is shared by design); what
stops misuse is a person clicking Allow, and the grant's narrow list. The
window must stay open while the build runs (it makes the calls). In a
shared session the deploy is the approver's, not necessarily the typist's.

`STUDIO_TOKEN` is gone from the ship flow: the earlier draft fell back to
the agent's provider key (`ANTHROPIC_AUTH_TOKEN` under
`STUDIO_LLM_AUTH=bearer`), which is the person's full portal token in a
process environment. Not used any more.

## Tested

- `theia/studio`: `session-delegation-protocol.test.ts` (what a grant
  covers and refuses, paths that could mean something else past a proxy,
  expiry), `session-delegation-broker.test.ts` (first approver wins, others
  withdrawn, nothing relayed outside the grant, expiry/revoke/window close,
  hosted-session only; and `studio-session-api` against the real broker over
  HTTP, wrong secret refused), `session-delegation-window.test.ts` (no token
  → no lending, the window's own re-check, withdrawn questions, revoke,
  expiry). Run with jest in CI; locally they were run under Node 24's
  TypeScript support with a jest stand-in (no `node_modules` on the box).
- `node --test scripts/glasshouse/gear-demo-ship.test.mjs`: a local bare
  remote and a fake broker in front of a fake `studio-environments`: the
  branch reaches the remote, the build log is printed once per line, the
  exact call sequence (build, build status, deployment, deployment status,
  revoke), a failed build deploys nothing, outside a session it calls nothing.
- Not run: the IDE in a browser (the notification, the relay over the
  websocket), any real Studio build or deploy, the cluster.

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
   The session itself pushes only to the git host; the registry is the
   build Job's egress, which Studio's builds already need.
6. **The environment** in the portal (an administrator of the demo
   organization): Environments › add one of kind `kubernetes` on the
   `webstudio` cluster connection, namespace e.g. `studio-web-dev`, a registry
   connection whose registry has a token service (ghcr.io or Harbor), not
   protected, no `promote_from`. Bind it to the project; note its id for
   `gear-demo-ship <id>` (or `STUDIO_ENVIRONMENT_ID`).
7. **The project's build** (a project administrator): build its own way,
   one image (app `gear`, the fork's Dockerfile) and the fork's chart folder
   (`PUT /studio-environments/v1/project-build`, or the portal).

## What the session image needs (for the image owner)

`cf-studio-theia-rust` (the Rust stage of `theia/Dockerfile`) must carry:

- `git` and `node` (already there);
- `scripts/glasshouse/gear-demo-ship` as `/usr/local/bin/gear-demo-ship` and
  `scripts/glasshouse/studio-session-api` as `/usr/local/bin/studio-session-api`
  (the Dockerfile copies both);
- an IDE built from this tree (the delegation broker and the window's half
  are in the `studio` extension);
- the prewarm: with `CARGO_NET_OFFLINE=true` the first build on an empty
  claim needs the registry in `/workspace/.cargo`. Either the image carries a
  `cargo fetch`ed `CARGO_HOME` that the entrypoint copies onto an empty claim,
  or the prewarm runs once with `CARGO_NET_OFFLINE=false` where egress is open.

`crane` and `helm` are still installed by that stage (the first draft
pushed and packaged from the session); demo B no longer needs them.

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
4. On a branch with the change committed: `gear-demo-ship <environment-id>`
   (or ask the agent to run it), click **Allow** in the notification, keep
   the window open. It prints the build's log and then the gear's URL.
5. Open `https://studio-glasshouse.cfabric.org/api/v1/<gear>/…` in two
   browsers. The example config has `auth_disabled: true`: the API is open to
   whoever reaches the host. Keep the host private (the chart's ingress is,
   unless `ingress.annotations` make it public).

## Reset

- The release: the portal's deployments list › uninstall, or
  `POST /studio-environments/v1/deployments` with `action: uninstall` and
  `product: gear-demo-<gear>`.
- The images: delete the build's tags under the project's prefix in the registry.
- The session: stop it in the portal; delete its workspace claim
  (`kubectl -n studio-glasshouse delete pvc cf-studio-session-<id>-workspace`)
  for a cold start, keep it for a warm one.
