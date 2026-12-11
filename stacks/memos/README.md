# Memos Stack

Compose file: `stacks/memos/compose.yaml`

[Memos](https://usememos.com) is a lightweight, self-hosted notes and memo service. This stack runs Memos against the shared infra Postgres, plus an internal Parakeet speech-to-text server.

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

## SSO (optional)

Memos supports OAuth2/OIDC providers, configured in the admin UI under identity providers. Use `https://<MEMOS_HOST>/auth/callback` as the redirect URI. `MEMOS_INSTANCE_URL` is set from `MEMOS_HOST`, which Memos 26.11.3+ requires for SSO callbacks.

## Security

This stack includes Docker security hardening:

- **No new privileges**: Prevents privilege escalation attacks
- **Memory limits**: `mem_limit` and `memswap_limit` set to prevent resource exhaustion
- **Process limits**: `pids_limit` prevents fork bombs
- **Health check**: `/healthz` verifies the database connection
