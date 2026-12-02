# vendor-code-mfe

Organization › Vendor snapshots, the Vendor code kit's screen (`kits/vendor-code/kit.json`, Glasshouse edition).

- **The list**: `GET /cf/studio-vendor-code/v1/snapshots?tenant=<org>`, the snapshots this organization published, newest first: source repository @ ref → the company's organization / repository, the commit, when, by whom and the run's status.
- **Publish a snapshot**: the source is one of this organization's Git connections (GitHub, GitLab, Gitea) and a repository it reaches, at a ref (the repository's default branch unless changed); the target is an organization the caller sees (every organization for the platform administrator, else their memberships), one of its Git connections and the company's repository (`<owner>/<source name>`, the owner being the organization the connection's repositories live in, else `glasshouse`). `POST /cf/studio-vendor-code/v1/snapshots`, then `GET /cf/studio-tasks/v1/runs/{run_id}?tenant=<org>` until the run ends: the commit and a link to the company's repository, or why it failed.

```
npm run build && npm run preview   # port 3390
npm run test:unit
```
