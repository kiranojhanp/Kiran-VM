# Memos Stack

Compose file: `stacks/memos/compose.yaml`

[Memos](https://usememos.com) is a lightweight, self-hosted notes and memo service. This stack runs Memos against the shared infra Postgres, plus an internal whisper.cpp server for speech-to-text.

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

## Whisper (speech-to-text)

The stack also runs `whisper-server` from [whisper.cpp](https://github.com/ggml-org/whisper.cpp) as a second service. It is **internal-only** — no Traefik labels, no hostname — and is reachable from other containers on `internal-network` at `http://whisper:8080`.

- Image: `ghcr.io/ggml-org/whisper.cpp:main-arm64` (matches the OCI ARM VM)
- Model: `ggml-nepali-small-q5_1` (182 MB), a Nepali fine-tune of Whisper small (`Dragneel/whisper-small-nepali`, ggml build by `Anurag9817`). Zero-shot Whisper is unusable for Nepali (~95-116% WER even with large-v3); fine-tuning is what fixes it, not model size. On a clean FLEURS Nepali clip the fine-tune reproduces the reference almost exactly, where zero-shot small mangles it. The entrypoint downloads it into the `whisper_models` volume on first start. The 2 GB memory limit covers the model plus inference buffers.
- Language: `-l auto`, so whisper.cpp detects the spoken language instead of defaulting to English
- Endpoint: `--inference-path /v1/audio/transcriptions`, so it serves the OpenAI transcription path instead of `/inference`
- Conversion: `--convert` lets it accept MP3/OGG/M4A as well as WAV
- Threads: `-t 2`, leaving CPU for the rest of the VM

### Memos

Memos 26.11.3 has built-in audio transcription through an OpenAI-compatible provider. `config/ai.json` is mounted at `/etc/memos/config` and declares the whisper.cpp provider plus the transcription capability. Memos applies it at startup, and the AI setting becomes read-only in the UI ("Managed by configuration").

Set `transcription.language` to the language you actually speak — `ne` here, for Nepali. An empty value means auto-detect, but whisper's detection is unreliable on short Nepali clips: it guessed English at 41% confidence and returned no text. Forcing `ne` also skips the detection pass, so a 24 s Nepali note transcribes in ~52 s instead of ~69 s. This value applies to every Memos transcription; Open WebUI sends no language and still uses the server's `-l auto`. English notes recorded in Memos will not transcribe correctly while this is `ne` — change it back to empty if English becomes the main use.

Because the provider is declared declaratively, Memos does not call `/v1/models`; that check only runs when a provider is saved through **Settings → AI**. whisper.cpp does not implement `/v1/models`, so edit the config file instead of adding the provider through the UI.

Transcription is an editor action on an existing audio attachment; it is not automatic on upload. The transcript is inserted into the draft for review.

### Open WebUI

`stacks/openwebui/compose.yaml` points the STT engine at the same endpoint:

```
AUDIO_STT_ENGINE=openai
AUDIO_STT_OPENAI_API_BASE_URL=http://whisper:8080/v1
AUDIO_STT_OPENAI_API_KEY=whisper   # ignored by whisper.cpp
AUDIO_STT_MODEL=whisper-1          # ignored by whisper.cpp
```

Open WebUI appends `/audio/transcriptions`, so it calls `http://whisper:8080/v1/audio/transcriptions`.

### Direct request

```bash
curl http://whisper:8080/v1/audio/transcriptions \
  -F file=@voice-memo.m4a \
  -F response_format=json
```

The default response is `{"text": "..."}`. Do not publish this service directly. `whisper-server` has no authentication and accepts file uploads. If remote access is needed, put it behind Cloudflare Access or an Authentik forward-auth middleware first. To change models, edit the `-m` path and the `download-ggml-model.sh` argument in `compose.yaml` (for example `small` or `large-v3-turbo-q5_0`); the filename must match the model name. Quantized variants (`-q5_0`, `-q8_0`) trade a little accuracy for much less memory.

## SSO (optional)

Memos supports OAuth2/OIDC providers, configured in the admin UI under identity providers. Use `https://<MEMOS_HOST>/auth/callback` as the redirect URI. `MEMOS_INSTANCE_URL` is set from `MEMOS_HOST`, which Memos 26.11.3+ requires for SSO callbacks.

## Security

This stack includes Docker security hardening:

- **No new privileges**: Prevents privilege escalation attacks
- **Memory limits**: `mem_limit` and `memswap_limit` set to prevent resource exhaustion
- **Process limits**: `pids_limit` prevents fork bombs
- **Health check**: `/healthz` verifies the database connection
