# Vaultwarden Stack

Compose file: `stacks/vaultwarden/compose.yaml`

## In Komodo

1. Create or open the `vaultwarden` stack.
2. Set compose path to `stacks/vaultwarden/compose.yaml`.
3. Add the variables below in the stack Environment.
4. Deploy (or Redeploy), then open `https://<VAULTWARDEN_HOST>`.

## Stack environment variables

- `VAULTWARDEN_HOST` (required): public hostname. Example: `vaultwarden.fewa.app`.
- `VAULTWARDEN_SIGNUPS_ALLOWED` (optional): allow signup (`true` or `false`). Default: `false`.
- `SHARED_DOCKER_NETWORK` (optional): shared proxy network. Default: `internal-network`.

## Data volume ownership

The container runs as `1000:1000` with a read-only root filesystem, so the
`vaultwarden_vaultwarden_data` volume must be writable by UID 1000. Docker
creates new named volumes as `root:root`, which makes Vaultwarden panic with
`attempt to write a readonly database` on first start. After the volume exists,
fix ownership once:

```bash
sudo chown -R 1000:1000 /var/lib/docker/volumes/vaultwarden_vaultwarden_data/_data
```

Existing deployments where the volume is already owned by UID 1000 need no action.

## Backups

Litestream for continuous SQLite replication to Garage S3. This is managed via Ansible in `provision/roles/vaultwarden-litestream`. Enable by setting `vaultwarden_litestream_enabled: true` in `group_vars/all.yml` and adding credentials to `secrets.yml`.

## Security

This stack includes Docker security hardening:

- **Read-only root filesystem**: Prevents container from writing to root filesystem
- **No new privileges**: Prevents privilege escalation attacks
- **Dropped all capabilities**: Removes all Linux capabilities (`cap_drop: ALL`)
- **Memory limits**: `mem_limit` and `memswap_limit` set to prevent resource exhaustion
- **Process limits**: `pids_limit: 200` prevents fork bombs
- **No `nproc` ulimit**: `RLIMIT_NPROC` is per-UID host-wide, and UID 1000 is
  shared with other containers; a low `nproc` makes the healthcheck fail with
  `resource temporarily unavailable`
