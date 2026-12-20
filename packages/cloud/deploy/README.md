# Deploying OpenPencil Cloud

OpenPencil Cloud runs as one Node 22+ process in front of PostgreSQL and an S3-compatible object
store, with optional SMTP for email, or on Cloudflare Workers by copying [`cloudflare/`](./cloudflare). The project's own deployments
live in [`openpencil/`](./openpencil). See
[security.md](./security.md) for hardening checks.

## Local development

From the repository root, with Docker running:

```sh
bun run cloud:dev
# OpenPencil Cloud: https://<branch>.cloud.open-pencil.localhost
# Captured email:  https://<branch>.mail.open-pencil.localhost
```

The command starts PostgreSQL, SeaweedFS, and Mailpit from [`compose.yml`](./compose.yml) as a
Compose project named after the branch, publishes them on free loopback ports, gives SeaweedFS and
Mailpit HTTPS addresses through Portless, writes an ignored TOML file with the branch's Portless
URLs under `generated/`, and runs the Cloud server on the host with `bun --watch` behind Portless.
Browsers upload straight to object storage, and Safari blocks plain HTTP requests from an HTTPS
page, so storage needs its HTTPS address too. Email and password sign-up is enabled, and every
message lands in Mailpit.

`bun run cloud:dev:down` stops the services and removes the Mailpit and storage routes; their volumes
are kept.

## Self-hosting

Building, configuring, and running a server, the editor address, the first administrator, operator
commands, email, storage, backups, and upgrades are covered in the
[self-hosting guide](https://openpencil.dev/cloud/self-hosting/)
(`packages/docs/cloud/self-hosting/`). The example files it refers to are here:
[`openpencil-cloud.example.toml`](./openpencil-cloud.example.toml) and [`.env.example`](./.env.example).
[`Dockerfile`](./Dockerfile) builds the published image, `ghcr.io/open-pencil/cloud`, from the
repository root once the HTML engine's WebAssembly module is built there (`bun run --filter
@open-pencil/html-engine build:wasm`, which needs Rust), and [`compose.self-hosted.yml`](./compose.self-hosted.yml) runs it on one machine
with [`self-hosted/openpencil-cloud.toml`](./self-hosted/openpencil-cloud.toml).

## End-to-end tests

```sh
bun --filter @open-pencil/cloud test:e2e         # PostgreSQL and SeaweedFS
bun --filter @open-pencil/cloud test:e2e:garage  # Garage S3 compatibility
bun --filter @open-pencil/cloud test:e2e:cloudflare  # the Worker under wrangler dev
```

The Cloudflare run needs `dist-cloud/` (`bun run build:cloud`), which the Worker serves, and the
package build (`bun run build:packages`), which it runs.

Each runner starts an isolated Compose project and removes it with its volumes afterwards. The main
suite checks object-store readiness, a presigned single PUT and a 33 MiB three-part multipart upload
(ordered ETags, metadata SHA-256, size, verified GET, deletion), then the full revision flow against
real PostgreSQL: migrations, idempotent commits, stale-base conflicts, multipart cleanup, usage, and
soft deletion.

The Garage profile ([`compose.garage.yml`](./compose.garage.yml)) pins Garage `v2.3.0` as a single
node. Configure Cloud for it with `region = "garage"`, `force_path_style = true`, and
`checksum_verification = "metadata"`, and leave server-side encryption unset.

### Optional proxy sign-in domain policy

On the private Node listener with `OPENPENCIL_PROXY_SSO=on`, set
`OPENPENCIL_PROXY_SSO_DOMAINS=example.org,design.example.org` to allow only these exact
email domains during proxy sign-in. The gateway must validate the identity and supply
the identity headers itself. Use domains your identity provider verifies. Omit this
variable to preserve the existing policy. Empty lists and wildcards fail at startup.
This setting does not expire sessions, revoke tokens, restrict other login methods
or provision groups. Test an administrator login on staging before rollout.

### Pilot controls for a self-hosted deployment

These settings are opt-in. In the existing `[deployment]` table, `workspace_creation = "admins"` limits creation to deployment administrators signing in interactively. A new non-admin account needs an invitation or a default team. Ordinary team administrators cannot make another team. Omit the setting for the previous behaviour. `share_lifetime_days = 14` caps new and existing document links at 14 days from the original creation time. Values from 1 to 3650 are accepted. A shorter explicit expiry still wins. Removing the cap can make older links without a stored expiry usable again. Revoke them to prevent reuse. This setting does not control independently published sites or guest presentations.

For the Node gateway, `OPENPENCIL_SESSION_IDLE_SECONDS=1800` limits an authenticated session to 30 minutes between authenticated HTTP requests, including background requests. The range is 60 to 604800 seconds. A socket alone does not renew the session. Applying a shorter interval at startup also shortens existing sessions. A trusted gateway that still authenticates a user can issue a new session on the next login page. Configure the IdP timeout separately.

In proxy mode, `OPENPENCIL_PROXY_SSO_DOMAINS` contains comma-separated exact domains. On startup, sessions of proxy accounts outside this list are removed. This does not change the domain policy of other login providers or disable personal tokens. Set `OPENPENCIL_PROXY_SSO_DEFAULT_TEAMS` to a JSON array such as `[{"domain":"studio.example","workspaceId":"b9b07e94-2b49-42a7-a552-01f52fad77c1"}]`. Each domain must be on the approved list exactly once in the mapping. Replace the example UUID with an existing workspace. Only newly registered proxy identities receive viewer access. Subsequent logins never overwrite an explicit removal or a changed role.

### Directory synchronization

For installations using proxy SSO without seat billing, run the following from `packages/cloud` with the deployment TOML and its normal database environment. Keep both input files outside the served site. Run with a trusted administrator account.

```sh
bun src/runtime/node/directory.ts /private/roles.json /private/users.json
bun src/runtime/node/directory.ts /private/roles.json /private/users.json --apply
```

The first command validates and reports counts without writing. The second applies one serializable transaction. The role mapping is an array such as `[{"value":"design","workspaceId":"b9b07e94-2b49-42a7-a552-01f52fad77c1","role":"editor"}]`. Each managed workspace may appear once. Use viewer or editor. **The feed replaces membership in the listed workspaces for each listed person**, including assignments made by hand. An empty role array removes those memberships. Unlisted people and unrelated workspaces are untouched. Removing or downgrading a membership also revokes old individual grants within that workspace.

Supply a complete [SCIM ListResponse](https://www.rfc-editor.org/rfc/rfc7644.html#section-3.4.2) of 1–250 [User records](https://www.rfc-editor.org/rfc/rfc7643.html#section-4.1), each with the core schema URN, userName matching an existing proxy login, exactly one primary email, explicit active flag and roles array. Every role value must be mapped. Files must be at most 4 MiB each. Unknown identities, conflicting assignments, administrative memberships, deployment administrators and manual bans stop the batch. The command consumes a file, with no network SCIM endpoint.

Setting active to false blocks the account across the deployment and revokes browser, device, personal and OAuth credentials. Restoring active status requires a fresh login. Directory actions, transfers and manual role changes appear in the administrative activity feed. To reverse a change supply the previous membership snapshot. Revoked credentials and individual grants are deliberately not recreated. Retain a separate backup for data recovery.

### Monthly AI relay limits

Run the Services database migrations through `002_budget_lease` before enabling the new relay. This is a Services migration with its own ledger. Drain older relay workers before switching traffic. Use the same database, clock synchronization and monthly cap on all workers.

With `monthly_credit_cap` configured, the relay reserves an account's remaining allowance for one request across all its workspaces. A competing request receives HTTP 429 until usage settles. After exhaustion the next request receives HTTP 402. A rejected upstream request releases the reservation. A crashed worker's reservation can be replaced after the configured upstream timeout plus one minute. The month is determined by the admission time in UTC. Stop and drain workers before rolling back. The additional table can remain in place.

This threshold controls admission. The upstream reports actual usage only after generation, so a single accepted request can still exceed the balance. Missing usage is reported as a metering error and is not charged. Keep provider limits and monitor meter failures. Without the monthly cap, existing per-process concurrency behaviour is unchanged.
