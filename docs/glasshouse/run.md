# Running the Glasshouse demo: local and in the cluster

One runbook for both places. The demo flow and Studio's code path are the
same in both: Studio builds the project in a Kubernetes Job
(`studio-backend/src/environments/build.rs`: prepare, rootless BuildKit,
publish; an optional BuildKit cache claim) and deploys the build with helm
into an environment of kind `kubernetes`, reached through an organization
connection (`studio-backend/src/environments/README.md`). There is no Docker
environment kind. What differs is only where the cluster, the registry and
Studio itself run:

| | Local | Cluster |
|---|---|---|
| Studio | the compose stand + `docker-compose.glasshouse-local.yml` | Helm release, `scripts/glasshouse/install.sh` |
| Kubernetes | kind cluster `glasshouse` (`scripts/glasshouse/local-cluster.sh`) | `webstudio` |
| The deployer's RBAC | `local-cluster.sh up` applies `deploy/k8s/studio-environments/bootstrap.yaml` | the cluster administrator applies it ([admin-request.md](admin-request.md)) |
| Registry | `kind-registry:5000`, anonymous, plain http | ghcr.io or Harbor, with a token service |
| Ingress | traefik on `127.0.0.1:8088`, hosts `*.localhost` | the cluster's traefik, real DNS and TLS |
| IDE sessions | Docker containers on the same host (studio-session's Docker driver, `config/docker.yaml`) | Pods (`config/k8s.yaml`) |

Locally only builds and deploys go to the kind cluster; the IDE sessions stay
containers next to the stand, as on every compose stand.

## Local

Needs: Docker (Desktop) with about 12 GB for its VM, `kubectl`, `helm`,
`curl`, `node`. `kind` is fetched by the script (pinned v0.33.0) when it is
not on the PATH.

```sh
# 1. The cluster, the registry, the ingress, the deployer.
bash scripts/glasshouse/local-cluster.sh up
#    -> ~/.glasshouse-local/{kubeconfig,deployer.kubeconfig,stand.env}

# 2. The stand, on the kind network, edition glasshouse.
set -a; . ~/.glasshouse-local/stand.env; set +a
docker compose -f docker-compose.yml -f docker-compose.glasshouse-local.yml up -d --build

# 3. The organization's connections and environment `demo` (and, with
#    PROJECT_ID, the project's build and binding).
STUDIO_TOKEN=<admin bearer> ORG_ID=<org id> [PROJECT_ID=<project id>] \
  bash scripts/glasshouse/local-setup.sh
```

What `local-cluster.sh up` makes, and why it is what Studio needs:

- **kind**, one node (`kindest/node:v1.36.4`, pinned by digest). Its
  kubeconfig lives in `~/.glasshouse-local/kubeconfig`: the script never
  writes `~/.kube/config` and never names another context, so `webstudio`
  is not touched.
- **The registry** `kind-registry` (the kind local-registry pattern): on the
  `kind` network as `kind-registry:5000`, on the host as `localhost:5001`.
  Each node's containerd pulls `kind-registry:5000` over http
  (`/etc/containerd/certs.d/*/hosts.toml`). BuildKit in the build Job pushes
  there, kubelet pulls from there, the backend reads it there.
- **Plain http, on the stand only.** Studio's registry connection refuses
  `http://` everywhere, except the exact `host:port` a stand lists in
  `STUDIO_PLAIN_HTTP_REGISTRIES` (`connectors/url_guard.rs`,
  `HostRule::Registry`; registry connections only). helm needs
  `--plain-http` for it, which Studio never passes: the stand runs helm
  through `scripts/glasshouse/local/helm-plain-http` (the backend's
  `STUDIO_HELM`, and `helm` in the stand's builder image). BuildKit gets
  `http = true` for that host from `scripts/glasshouse/local/buildkitd.toml`
  in the stand's BuildKit image. Both images are the pinned ones plus that
  file, pushed to the local registry and named by digest in `stand.env`
  (`STUDIO_BUILDER_IMAGE`, `STUDIO_BUILDKIT_IMAGE`). The registry is
  anonymous: the connection's credential is a placeholder; Studio finds no
  token service and pushes with the connection's login (`build.rs`,
  `give_push_token`), which the registry ignores.
- **The ingress**: traefik (chart 42.4.0), ingress class `traefik` as the
  demo chart asks, NodePort 30080 published as `127.0.0.1:8088`. A browser
  and curl resolve `*.localhost` to the loopback, so the gear answers at
  `http://gear.localhost:8088/api/v1/<gear>/…`.
- **Storage**: kind's default StorageClass `standard` (local-path) makes
  world-writable directories, so the build cache claim works for uid 1000
  without `fsGroup`; `build.rs`'s `cache-owner` init container covers it
  anyway. `local-setup.sh` asks for the cache without a storage class (the
  overlay's `cinder-postgres` is the cluster's) and 20Gi.
- **Pod Security**: kind runs no Pod Security admission, so the build
  namespace is effectively PSA `privileged`, which rootless BuildKit
  (seccomp and AppArmor `Unconfined`) needs. In the cluster the build
  namespace must stay `privileged` ([demo-b.md](demo-b.md)).
- **The deployer**: `bootstrap.yaml` applied as the cluster administrator
  would; `~/.glasshouse-local/deployer.kubeconfig` holds the
  `studio-environments:deployer` token, the cluster's CA and the server
  `https://glasshouse-control-plane:6443`: the control-plane container's
  name, which is in the API server's certificate and which the backend
  resolves once it is on the `kind` network (`docker-compose.glasshouse-local.yml`).
  `local-cluster.sh kubeconfig` prints it, for the portal's "Connect a
  cluster" form instead of `local-setup.sh`.

The builder image: `GLASSHOUSE_BUILDER_BASE` (default
`ghcr.io/andrejk666/studio-web/studio-builder:edge`, needs a `docker login
ghcr.io`), or a local one: `docker build --target builder -f
studio-backend/Dockerfile -t studio-builder:local studio-backend` and
`GLASSHOUSE_BUILDER_BASE=studio-builder:local`. The stand's own backend image
(`Dockerfile.src`) cannot be the builder: it switches user through gosu.

Build size: the compose override asks 500m / 1Gi and allows 4 CPU / 6Gi
(`GLASSHOUSE_BUILD_{CPU,MEMORY}_{REQUEST,LIMIT}`); `local-setup.sh` builds
the gear with `BUILD_PROFILE=dev`. A cold gears-rust build still takes long
on a laptop: run one before the demo.

Stop: `bash scripts/glasshouse/local-cluster.sh down` (cluster and registry;
start the stand again without the override, the `kind` network is gone).
`status` shows the registry's catalogue, the nodes, traefik, Studio's
namespaces and whether the backend is on the network.

## Cluster

`scripts/glasshouse/install.sh` installs Studio (edition `glasshouse`) into
`webstudio` and checks what the cluster administrator provides
([admin-request.md](admin-request.md)): the namespace, the bootstrap
manifest, the build namespace's PSA `privileged`, Postgres, Secrets.

```sh
bash scripts/glasshouse/install.sh --tag sha-<commit> -f my.yaml           # checks + helm template
bash scripts/glasshouse/install.sh --tag sha-<commit> -f my.yaml --apply
```

Then, in the portal or over the API, as the organization's administrator
(the same calls `local-setup.sh` makes, with other values):

- a `kubernetes` connection, scope organization: the deployer's kubeconfig
  from the administrator, the cluster's own API address;
- a `registry` connection, scope organization: ghcr.io or Harbor, a token
  that may push and pull and not administer (`REGISTRY_TOKEN_TOO_BROAD`);
- the environment `demo` with both, the registry prefix
  (`ghcr.io/<org>/glasshouse`), strictness `dev`;
- the project's build and binding: `gears-rust-overlay/deploy/glasshouse/studio/`
  as in [demo-b.md](demo-b.md) "Build in Kubernetes" (cache on
  `cinder-postgres`, the host `studio-glasshouse.cfabric.org`).

## The demo

The same in both places. `API` is `http://localhost:8090/cf` locally, the
installation's `/cf` in the cluster; `E` the environment, `P` the project
(`local-setup.sh` prints both).

1. Sign in to the portal; create the project from the gears-rust fork that
   carries `deploy/glasshouse/` (the overlay).
2. Open the IDE; change the gear on a branch; `make test GEAR=<gear>`;
   `git push origin demo/<gear>`.
3. Plan, build, follow, deploy:

   ```sh
   AUTH="Authorization: Bearer $TOKEN"
   curl -fsS -X POST -H "$AUTH" -H 'content-type: application/json' \
     "$API/studio-environments/v1/builds/plan?project_id=$P" \
     -d "{\"environment_id\":\"$E\",\"ref\":\"demo/<gear>\"}"        # refusal: null
   curl -fsS -X POST -H "$AUTH" -H 'content-type: application/json' \
     "$API/studio-environments/v1/builds?project_id=$P" \
     -d "{\"environment_id\":\"$E\",\"ref\":\"demo/<gear>\"}"        # -> build_id
   curl -fsS -H "$AUTH" "$API/studio-environments/v1/builds/<build_id>/log?project_id=$P"
   curl -fsS -X POST -H "$AUTH" -H 'content-type: application/json' \
     "$API/studio-environments/v1/deployments?project_id=$P" \
     -d "{\"environment_id\":\"$E\",\"build\":\"<build_id>\"}"
   ```

   Or, in a session image that carries it, `gear-demo-ship $E` (it prints
   `https://<host>/`; locally the address is `http://<host>:8088/`).
4. Call the gear: locally `http://gear.localhost:8088/api/v1/<gear>/…`, in
   the cluster `https://<host>/api/v1/<gear>/…`.

## To verify (nothing here has run yet)

Written 2026-12-01 without creating a cluster. Checked: `bash -n` and
shellcheck on the scripts, `docker compose config` of the override, the
plain-http guard and registry access by unit tests. To check on the first
run, in order:

Local:

- [ ] `local-cluster.sh up` finishes; `status` shows the node Ready, traefik
      Running, `standard` default, the ClusterRole with
      `bootstrap-version: 2`.
- [ ] `curl http://localhost:5001/v2/_catalog` lists `studio/buildkit` and
      `studio/studio-builder`; the builder image's `helm` is the wrapper
      (`docker run --rm --entrypoint sh <builder> -c 'head -2 $(command -v helm)'`).
- [ ] The backend is on the `kind` network and resolves
      `glasshouse-control-plane` and `kind-registry`
      (`docker exec studio-backend getent hosts kind-registry`).
- [ ] `local-setup.sh`: both connections are made (their driver tests pass:
      the cluster answers with the deployer's token, the registry `/v2/`
      over http); the environment test lists the three bootstrap rights;
      readiness is `bootstrapped`.
- [ ] `POST /builds/plan` answers no refusal (`BUILDER_NOT_PINNED`,
      `REGISTRY_*`, `CLUSTER_*`).
- [ ] The build Job starts in `<slug>-build`: the builder and BuildKit images
      pull from `kind-registry:5000` (containerd over http); a pod resolves
      `kind-registry` (CoreDNS forwards to Docker's DNS on the kind network);
      `cache-owner` and rootless BuildKit start inside the kind node
      (nested user namespaces; AppArmor `Unconfined` on a node without
      AppArmor); the push and the chart's `helm push --plain-http` succeed.
- [ ] The deploy: `helm pull`/`upgrade` through the wrapper, the pull secret
      written (ignored by the anonymous registry), the pod pulls the gear's
      image, `http://gear.localhost:8088/api/v1/<gear>/…` answers.
- [ ] A second build reuses the cache claim (`studio-buildkit-cache` Bound on
      `standard`).
- [ ] The portal shows the edition Glasshouse; an IDE session starts as a
      container and has no Docker socket.

Cluster: the list in [demo-b.md](demo-b.md) "Not checked yet" and
`install.sh`'s checks.
