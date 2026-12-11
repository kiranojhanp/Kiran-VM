# Memos Stack

Compose file: `stacks/memos/compose.yaml`

[Memos](https://usememos.com) is a lightweight, self-hosted notes and memo service. This stack runs Memos against the shared infra Postgres, plus Parakeet speech-to-text, a Node-RED automation flow, and Vikunja for tasks.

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

Node-RED:

- `NODERED_HOST` (optional): public hostname. Default: `nodered.fewa.app`.
- `NODERED_ADMIN_USER` (optional): editor username. Default: `admin`.
- `NODERED_ADMIN_PASSWORD` (required): editor password.
- `NODERED_CREDENTIAL_SECRET` (required): key used to encrypt stored Node-RED credentials. Changing it invalidates anything saved in the editor.
- `MEMOS_WEBHOOK_SECRET` (required for the flow): `whsec_...` signing secret of the Memos webhook.
- `MEMOS_API_TOKEN` (optional): Memos API token, used only when a webhook payload has no memo content.
- `VIKUNJA_API_TOKEN` (required for the flow): Vikunja API token with project and task permissions.
- `VIKUNJA_PROJECT_NAME` (optional): project to find or create. Default: `Memos`.
- `VIKUNJA_PROJECT_ID` (optional): pin a project id instead of looking it up.

Vikunja:

- `VIKUNJA_HOST` (optional): public hostname. Default: `vikunja.fewa.app`.
- `VIKUNJA_JWT_SECRET` (required): strong random secret for JWT.
- `VIKUNJA_DB_NAME` (required): database name. Use `vikunja`.
- `VIKUNJA_DB_USER` (required): database user. Use `vikunja`.
- `VIKUNJA_DB_PASSWORD` (required): database password.
- `VIKUNJA_AUTH_OPENID_AUTHURL` (optional): Authentik provider URL.
- `VIKUNJA_AUTH_OPENID_CLIENTID` (optional): Authentik client id.
- `VIKUNJA_AUTH_OPENID_CLIENTSECRET` (optional): Authentik client secret.
- `VIKUNJA_AUTH_LOCAL_ENABLED` (optional): `true` to keep local login. Default: `true`.

## Database

Memos uses the shared centralized Postgres (`infra-postgres-1`). The `memos` database and user are provisioned automatically via `postgres_databases_list` in `provision/group_vars/all.yml`. Run `task update` to re-provision infra and create the database. See [DATABASE.md](../DATABASE.md) for details.

`MEMOS_DSN` is assembled from the variables above, so the database password must be URL-safe (alphanumeric is recommended, matching the `shared_postgres_password` generation guidance).

## Data & backups

Memos stores attachments in the database by default, so the Postgres WAL-G backup covers both notes and attachments. The `memos_data` volume is mounted at `/var/opt/memos` for the app's working data and is not the primary backup target.

If you switch attachment storage to the local filesystem or S3 in the Memos admin UI, back up that storage separately.

## Speech-to-text (Parakeet)

The stack also runs [parakeet-api](https://github.com/likeablob/parakeet-api) as a second service. It serves NVIDIA Parakeet TDT 0.6B through sherpa-onnx behind the OpenAI transcription API. It is **internal-only** — no Traefik labels, no hostname — and is reachable from other containers on `internal-network` at `http://parakeet:8816`.

- Image: `ghcr.io/likeablob/parakeet-api:latest` (multi-arch, includes `linux/arm64`)
- Model: `sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8`, 25 European languages with English as the strongest. The entrypoint downloads it into the `parakeet_models` volume on first start.
- **No Nepali.** Parakeet covers English and 24 other European languages; Nepali recordings will come back wrong or empty. Use a different provider for Nepali.
- Formats: the image bundles ffmpeg, so MP3/OGG/M4A/WebM are converted to 16 kHz mono before inference. No `--convert` flag needed.
- Threads: `cpus: "2.0"` and `STT__SHERPA__NUM_THREADS=2`, leaving CPU for the rest of the VM.

### Memos

`config/ai.json` is mounted at `/etc/memos/config` and declares the Parakeet provider plus the transcription capability. Memos applies it at startup, and the AI setting becomes read-only in the UI ("Managed by configuration").

`transcription.language` is empty. Parakeet detects the language itself and only uses the field as a fallback, so there is nothing to pin. The configured `model` is ignored by parakeet-api, which serves a single model.

Unlike whisper.cpp, parakeet-api implements `/v1/models`, so the provider check that runs when saving through **Settings → AI** also succeeds.

Transcription is an editor action on an existing audio attachment; it is not automatic on upload. The transcript is inserted into the draft for review.

### Open WebUI

`stacks/openwebui/compose.yaml` points the STT engine at the same endpoint:

```
AUDIO_STT_ENGINE=openai
AUDIO_STT_OPENAI_API_BASE_URL=http://parakeet:8816/v1
AUDIO_STT_OPENAI_API_KEY=parakeet   # unused unless SERVER__API_KEY is set
AUDIO_STT_MODEL=parakeet-tdt-0.6b-v3
```

Open WebUI appends `/audio/transcriptions`, so it calls `http://parakeet:8816/v1/audio/transcriptions`.

### Direct request

```bash
curl http://parakeet:8816/v1/audio/transcriptions \
  -F file=@voice-memo.m4a \
  -F response_format=json
```

The default response is `{"text": "..."}`. Do not publish this service directly: there is no authentication unless `SERVER__API_KEY` is set. If remote access is needed, put it behind Cloudflare Access or an Authentik forward-auth middleware first. To change the model, set `STT__SHERPA__MODEL_ID` in `compose.yaml` and delete the model directory in the `parakeet_models` volume so the entrypoint downloads the new one.

## Automation (Node-RED)

Node-RED runs at `https://<NODERED_HOST>` and is the automation layer between Memos and Vikunja. The editor is protected by `NODERED_ADMIN_USER` / `NODERED_ADMIN_PASSWORD`; the HTTP-in endpoints are deliberately unauthenticated so Memos can deliver to them, and the container is only on `internal-network`.

The committed flow (`nodered/flows.json`) does this:

1. accepts `POST /memos-webhook` and verifies the Standard Webhooks HMAC signature (`webhook-id`.`webhook-timestamp`.`raw-body`, SHA-256), rejecting stale timestamps and replayed `webhook-id`s;
2. ignores anything that is not `memos.memo.created` / `memos.memo.updated` or whose content does not contain `#task`;
3. reads `TODO:` lines from the memo — from the webhook payload, or via `GET /api/v1/memos/<uid>` when the payload has no content;
4. finds or creates a Vikunja project named by `VIKUNJA_PROJECT_NAME` and caches its id in file-backed flow context;
5. creates one task per **new** `TODO:` line with a link to the memo, records it in `processedTodos`, and stores the Vikunja task id in `createdTasks`;
6. deletes the matching Vikunja task when a `TODO:` line is removed from the memo, and deletes all of them when the memo itself is deleted.

Memos rejects private webhook targets by default, so the Memos service sets `MEMOS_WEBHOOK_PRIVATE_NETWORK_ALLOWLIST=nodered`.

Setup after the first deploy:

1. Memos → Settings → Webhooks: add `http://nodered:1880/memos-webhook`, copy the `whsec_...` secret.
2. Set `MEMOS_WEBHOOK_SECRET` in the stack Environment and redeploy.
3. Vikunja → Settings → API Tokens: create a token with **Projects → Read all**, **Projects → Create**, **Tasks → Create**, and **Tasks → Delete**; set `VIKUNJA_API_TOKEN`.
4. Optional: create a Memos API token (Settings → API Access) and set `MEMOS_API_TOKEN`, used only when a webhook arrives without memo content.

Tasks created before this delete support have no stored Vikunja id, so they will not be removed automatically; delete those once by hand (or recreate them) after upgrading the token and flow.

The committed flow is seeded into the `nodered_data` volume on first start. Edits made in the editor are stored in that volume, not in git; export the flow and commit it if you want the change versioned. To reset to the committed flow, remove the `memos_nodered_data` volume and redeploy.

## Tasks (Vikunja)

Vikunja is part of this stack now. It uses the shared Postgres and stores attachments in the pinned `vikunja_vikunja_files` volume, so data from the previous standalone stack is reused. It is exposed at `https://<VIKUNJA_HOST>`.

For Authentik SSO, the redirect URI is `https://<VIKUNJA_HOST>/auth/openid/authentik`.

## SSO (optional)

Memos supports OAuth2/OIDC providers, configured in the admin UI under identity providers. Use `https://<MEMOS_HOST>/auth/callback` as the redirect URI. `MEMOS_INSTANCE_URL` is set from `MEMOS_HOST`, which Memos 26.11.3+ requires for SSO callbacks.

## Security

This stack includes Docker security hardening:

- **No new privileges**: Prevents privilege escalation attacks
- **Memory limits**: `mem_limit` and `memswap_limit` set to prevent resource exhaustion
- **Process limits**: `pids_limit` prevents fork bombs
- **Health check**: `/healthz` verifies the database connection
