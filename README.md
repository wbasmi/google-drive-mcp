# Google Drive MCP

A [Model Context Protocol](https://modelcontextprotocol.io) server that gives
Claude full read, write, and sync access to your Google Drive. It exposes 14
tools — listing, reading, searching, creating, updating, copying, deleting, and
syncing files — over stdio, so it works with both Claude Desktop and Claude
Code.

---

## Prerequisites

You need a Google Cloud project with the Drive API enabled and an OAuth 2.0
**Desktop** client credential. This is a one-time setup (~15 minutes).

1. **Create a Google Cloud project**
   - Go to the [Google Cloud Console](https://console.cloud.google.com/).
   - Click the project picker in the top bar and choose **New Project**.
   - Give it a name (e.g. `google-drive-mcp`) and click **Create**.

2. **Enable the Google Drive API**
   - With the project selected, open
     [APIs & Services → Library](https://console.cloud.google.com/apis/library).
   - Search for **Google Drive API**, open it, and click **Enable**.

3. **Configure the OAuth consent screen**
   - Open [APIs & Services → OAuth consent screen](https://console.cloud.google.com/apis/credentials/consent).
   - Choose **External** user type and click **Create**.
   - Fill in the required app name, your support email, and developer contact
     email, then save.
   - On the **Test users** step, click **Add Users** and add the Google account
     you will authorize with (e.g. `contact@wadiibasmi.com`). While the app is
     in *Testing* mode, only listed test users can authorize it.

4. **Create OAuth 2.0 Desktop credentials**
   - Open [APIs & Services → Credentials](https://console.cloud.google.com/apis/credentials).
   - Click **Create Credentials → OAuth client ID**.
   - Choose **Application type: Desktop app**, name it, and click **Create**.
   - In the dialog, click **Download JSON**.

5. **Save the credentials file**
   - Rename the downloaded file to `credentials.json` and place it in the root
     of this project. It is gitignored and must never be committed.

> The OAuth setup script listens on `http://localhost:3000/callback` during
> authorization. Desktop-app credentials allow loopback redirects automatically,
> so no extra redirect-URI configuration is required.

---

## Installation

```bash
git clone https://github.com/wbasmi/google-drive-mcp.git
cd google-drive-mcp
npm install
```

Then place your downloaded `credentials.json` (see Prerequisites) in the project
root:

```
google-drive-mcp/
├── credentials.json   ← here
├── package.json
├── src/
└── ...
```

---

## Authentication setup

Run the one-time OAuth flow to generate and store an access/refresh token:

```bash
npm run setup-auth
```

What to expect:

1. Your default browser opens to the Google consent screen. (If it does not open
   automatically, the script prints a URL you can paste into a browser.)
2. Sign in with the Google account you added as a test user and grant access.
3. The script captures the redirect on `http://localhost:3000/callback`,
   exchanges the code for tokens, and prints `Success! Token saved.`
4. The token is written to `~/.google-drive-mcp/token.json` (with `0600`
   permissions). It contains a refresh token, so you do not need to re-run this
   unless the token is revoked or expires (see [Troubleshooting](#troubleshooting)).

> **Path overrides (optional):** Set `CREDENTIALS_PATH` to point at a
> credentials file elsewhere, or `TOKEN_PATH` to change where the token is
> stored. Defaults are `./credentials.json` and `~/.google-drive-mcp/token.json`.

### Credentials from the environment (optional)

The server can take its credentials from environment variables, for places
where `credentials.json` and `token.json` do not exist. It checks three sources
and uses the first one it finds:

| Order | Source | Refreshes itself |
|---|---|---|
| 1 | `GOOGLE_DRIVE_CLIENT_ID`, `GOOGLE_DRIVE_CLIENT_SECRET` and `GOOGLE_DRIVE_REFRESH_TOKEN`, all three | Yes |
| 2 | `GOOGLE_DRIVE_ACCESS_TOKEN` | No |
| 3 | `credentials.json` and `token.json` | Yes |

With either environment source, the server reads neither file and writes
nothing to disk. An empty or whitespace-only value is treated as unset. If only
one or two of the three refresh variables are set, the server reports which are
missing and does not fall back to another source.

**Refresh credentials (recommended).** After `npm run setup-auth`, print the
three lines to set:

```bash
npm run --silent print-env
```

```
GOOGLE_DRIVE_CLIENT_ID=...
GOOGLE_DRIVE_CLIENT_SECRET=...
GOOGLE_DRIVE_REFRESH_TOKEN=...
```

Together these values give full access to your Google Drive for as long as the
refresh token lives, so set them only where you trust everyone who can read
them. The refresh token lasts 7 days while the OAuth app is in *Testing* mode
(see [Troubleshooting](#troubleshooting)).

**Access token only.** If you already have a Google OAuth access token with the
Drive scope, set it in `GOOGLE_DRIVE_ACCESS_TOKEN`. The server cannot refresh
it. Access tokens last about an hour. When Drive calls fail with
`Google rejected the access token`, set a fresh token and restart the server.

In an MCP client config, the variables go in the server's `env` block:

```json
{
  "mcpServers": {
    "google-drive": {
      "command": "node",
      "args": ["/absolute/path/to/google-drive-mcp/dist/index.js"],
      "env": {
        "GOOGLE_DRIVE_CLIENT_ID": "<client-id>",
        "GOOGLE_DRIVE_CLIENT_SECRET": "<client-secret>",
        "GOOGLE_DRIVE_REFRESH_TOKEN": "<refresh-token>"
      }
    }
  }
}
```

### Claude Code cloud sessions

A cloud session runs in a fresh VM that holds only the cloned repo, so it has no
token files and no MCP servers from your machine. To use this server there:

1. **Create an environment** (Environment → New Environment) and paste the three
   lines from `npm run --silent print-env` into **Environment variables**.
   Anyone who can use the environment can read them.
2. **Install the server** with the environment's **Setup script**:

   ```bash
   git clone --depth 1 https://github.com/<owner>/google-drive-mcp.git /opt/google-drive-mcp
   cd /opt/google-drive-mcp && npm ci && npm run build
   ```

3. **Register it** in a `.mcp.json` committed to the repo the session opens.
   Cloud sessions load MCP servers only from that file:

   ```json
   {
     "mcpServers": {
       "google-drive": {
         "command": "node",
         "args": ["/opt/google-drive-mcp/dist/index.js"],
         "env": {
           "GOOGLE_DRIVE_CLIENT_ID": "${GOOGLE_DRIVE_CLIENT_ID}",
           "GOOGLE_DRIVE_CLIENT_SECRET": "${GOOGLE_DRIVE_CLIENT_SECRET}",
           "GOOGLE_DRIVE_REFRESH_TOKEN": "${GOOGLE_DRIVE_REFRESH_TOKEN}"
         }
       }
     }
   }
   ```

4. **Start a session** with that environment, run `/mcp`, and check that
   `google-drive` is connected.

Keep the environment's network access on its default: the server needs
`*.googleapis.com`, which that default allows.

---

## Build

The server runs from compiled JavaScript in `dist/`. Build it once before
configuring a client:

```bash
npm run build
```

This produces `dist/index.js`, the entry point both Claude Desktop and Claude
Code launch.

---

## Claude Desktop configuration

Edit (or create) `~/Library/Application Support/Claude/claude_desktop_config.json`
and add the server. Use the **absolute** path to `dist/index.js`:

```json
{
  "mcpServers": {
    "google-drive": {
      "command": "node",
      "args": ["/absolute/path/to/google-drive-mcp/dist/index.js"]
    }
  }
}
```

Restart Claude Desktop. The Google Drive tools appear in the tools menu once the
server connects.

---

## Claude Code configuration

Add the same server block to `~/.claude/settings.json`:

```json
{
  "mcpServers": {
    "google-drive": {
      "command": "node",
      "args": ["/absolute/path/to/google-drive-mcp/dist/index.js"]
    }
  }
}
```

Restart Claude Code (or reload the window) to pick up the new server.

> Replace `/absolute/path/to/google-drive-mcp` with the real path on your
> machine — for example `/Users/you/Projects/google-drive-mcp/dist/index.js`.
> Relative paths do not work because the client launches the process from its
> own working directory.

---

## Development workflow

| Command               | What it does                                                        |
| --------------------- | ------------------------------------------------------------------- |
| `npm run dev`         | Run the server from TypeScript via `tsx` — no build step needed.    |
| `npm run build`       | Compile to `dist/index.js` with `tsup`.                             |
| `npm run setup-auth`  | Run the one-time OAuth flow to store a token.                       |
| `npm run print-env`   | Print the stored credentials as environment variable lines.         |
| `npm run inspector`   | Launch the MCP Inspector against the built server.                  |
| `npm test`            | Run the test suite with `vitest`.                                   |

During development, `npm run dev` runs `src/index.ts` directly so you can iterate
without rebuilding. The packaged build (`npm run build`) is what Claude Desktop
and Claude Code launch.

---

## Available tools

The server registers **14 tools** across three domains: 4 read, 6 write, and 4
sync.

### Read

| Tool                | Description                                                                                  |
| ------------------- | -------------------------------------------------------------------------------------------- |
| `list_files`        | List files in a folder or filter with a Drive query; supports pagination.                    |
| `read_file`         | Read a file's content; auto-exports Google Docs→text, Sheets→CSV, Slides→text; images base64.|
| `get_file_metadata` | Get a file's metadata (size, type, owner) without downloading its content.                   |
| `search_files`      | Search by full-text content or raw Drive query syntax.                                        |

### Write

| Tool                   | Description                                                              |
| ---------------------- | ------------------------------------------------------------------------ |
| `create_file`          | Create a new file with text content, optionally inside a folder.         |
| `update_file_content`  | Replace the full content of an existing file.                            |
| `update_file_metadata` | Rename, move between folders, star/unstar, or update the description.    |
| `create_folder`        | Create a new folder, optionally nested inside another.                   |
| `delete_file`          | Move a file to trash (default) or permanently delete it.                 |
| `copy_file`            | Copy a file to a destination folder, optionally renaming it.             |

### Sync

| Tool                | Description                                                                         |
| ------------------- | ----------------------------------------------------------------------------------- |
| `get_changes_token` | Get the current Drive changes page token to use as a baseline for monitoring.       |
| `list_changes`      | List all changes since a saved page token; returns a fresh token for the next call. |
| `download_file`     | Download a Drive file to a local path, auto-exporting Workspace files to text.      |
| `upload_file`       | Upload a local file to Drive, auto-detecting the MIME type from the extension.      |

---

## Testing with the MCP Inspector

The [MCP Inspector](https://github.com/modelcontextprotocol/inspector) is a
browser UI for exercising the server's tools directly. After building, run:

```bash
npx @modelcontextprotocol/inspector node dist/index.js
```

Or use the bundled script:

```bash
npm run inspector
```

The Inspector opens in your browser. Under **Tools**, you should see all **14
tools** listed. A quick end-to-end smoke test:

1. `list_files` — list your Drive root; confirm files come back.
2. `get_file_metadata` — pass a `fileId` from the listing; confirm metadata.
3. `read_file` — pass the same `fileId`; confirm content (or exported text).
4. `create_file` — create a test file; note the returned `fileId`.
5. `delete_file` — trash the file you just created using its `fileId`.
6. `get_changes_token` — confirm a page token is returned.

If those six calls succeed, the server, credentials, and token are all wired up
correctly.

---

## Troubleshooting

**"Token expired" / re-authorization required after ~7 days.**
While your OAuth consent screen is in *Testing* mode, refresh tokens issued to
external users expire after 7 days. Re-run `npm run setup-auth` to get a fresh
token. To make tokens long-lived, publish the app (move it to *In production*)
on the OAuth consent screen.

**`Google rejected the access token`.**
The token in `GOOGLE_DRIVE_ACCESS_TOKEN` has expired or lacks the Drive scope.
Set a fresh token and restart the server.

**`Google rejected the refresh token`.**
The token in `GOOGLE_DRIVE_REFRESH_TOKEN` has expired or been revoked. Run
`npm run setup-auth`, then `npm run print-env`, set the new value and restart
the server.

**No `refresh_token` returned during setup.**
Google only returns a refresh token on first consent. If `setup-auth` warns that
no refresh token came back, revoke the app at
[myaccount.google.com/permissions](https://myaccount.google.com/permissions),
then re-run `npm run setup-auth`.

**`Error 403: access_denied` on the consent screen.**
Your Google account is not on the test-user list. Add it under
**APIs & Services → OAuth consent screen → Test users**.

**Rate limits (HTTP 403 `userRateLimitExceeded` / 429).**
The Drive API enforces per-user quotas. Space out high-volume operations, use
pagination (`pageSize` / `pageToken`) instead of huge single requests, and retry
after a short backoff.

**File permission errors (HTTP 403 `insufficientFilePermissions` / 404).**
The authorized account must own or have access to the file, and the requested
operation must be allowed. Verify the `fileId` is correct and that the account
can perform the action in the Drive web UI.

**`credentials.json` not found.**
Ensure the file sits in the project root (or set `CREDENTIALS_PATH`). It must be
the **Desktop app** OAuth client JSON downloaded from Google Cloud Console.

**Tools do not appear in Claude.**
Confirm you ran `npm run build`, that the config uses an **absolute** path to
`dist/index.js`, and restart the client. Server diagnostics are written to
stderr, which the client logs.

---

## Project layout

```
src/
├── index.ts            MCP server entry point (registers all 14 tools)
├── auth.ts             OAuth2 client + token storage
├── drive-client.ts     Google Drive API client wrapper
├── tools/
│   ├── index.ts        Tool registry
│   ├── read.ts         4 read tools
│   ├── write.ts        6 write tools
│   └── sync.ts         4 sync tools
└── utils/
    ├── mime.ts         MIME-type helpers
    └── content.ts      Content formatting helpers
scripts/
└── setup-auth.ts       One-time OAuth setup flow
```

---

## License

MIT
