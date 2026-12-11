# Memos Stack

Compose file: `stacks/memos/compose.yaml`

[Memos](https://usememos.com) is a lightweight, self-hosted notes and memo service. This stack runs the single Memos container against the shared infra Postgres.

## In Komodo

1. Create or open the `memos` stack.
2. Set compose path to `stacks/memos/compose.yaml`.
3. Add the variables below in the stack Environment.
4. Deploy (or Redeploy), then open `https://<MEMOS_HOST>`.

## Stack environment variables

- `MEMOS_HOST` (required): public hostname. Example: `memos.fewa.app`.
- `MEMOS_DB_PASSWORD` (required): password for the `MEMOS_DB_USER` Postgres user. Use the shared `shared_postgres_password` from `provision/secrets.yml`.
- `MEMOS_DB_NAME` (optional): database name. Default: `memos`.
- `MEMOS_DB_USER` (optional): database user. Default: `memos`.
- `SHARED_POSTGRES_HOST` (optional): shared Postgres host. Default: `postgres`.
- `SHARED_POSTGRES_PORT` (optional): shared Postgres port. Default: `5432`.
- `SHARED_DOCKER_NETWORK` (optional): shared proxy network. Default: `internal-network`.
- `SHARED_INFRA_NETWORK` (optional): shared infra network for Postgres. Default: `infra_net`.
- `TZ` (optional): timezone. Default: `UTC`.

## Database

Memos uses the shared centralized Postgres (`infra-postgres-1`). The `memos` database and user are provisioned automatically via `postgres_databases_list` in `provision/group_vars/all.yml`. Run `task update` to re-provision infra and create the database. See [DATABASE.md](../DATABASE.md) for details.

`MEMOS_DSN` is assembled from the variables above, so the database password must be URL-safe (alphanumeric is recommended, matching the `shared_postgres_password` generation guidance).

## Data & backups

Memos stores attachments in the database by default, so the Postgres WAL-G backup covers both notes and attachments. The `memos_data` volume is mounted at `/var/opt/memos` for the app's working data and is not the primary backup target.

If you switch attachment storage to the local filesystem or S3 in the Memos admin UI, back up that storage separately.

## SSO (optional)

Memos supports OAuth2/OIDC providers, configured in the admin UI under identity providers. Use `https://<MEMOS_HOST>/auth/callback` as the redirect URI. `MEMOS_INSTANCE_URL` is set from `MEMOS_HOST`, which Memos 26.11.3+ requires for SSO callbacks.

## Security

This stack includes Docker security hardening:

- **No new privileges**: Prevents privilege escalation attacks
- **Memory limits**: `mem_limit` and `memswap_limit` set to prevent resource exhaustion
- **Process limits**: `pids_limit` prevents fork bombs
- **Health check**: `/healthz` verifies the database connection
