# Google Drive MCP Server

## What this is

An MCP server that gives Claude access to Google Drive. MCP servers are processes Claude spawns as subprocesses via stdio, speaking JSON-RPC. You expose tools (functions Claude can call), and Claude decides when to call them based on your descriptions.

## Tech stack

| Concern | Choice | Why |
|---|---|---|
| Language | TypeScript | Type-safe googleapis responses, better DX |
| MCP SDK | @modelcontextprotocol/sdk | Official SDK, handles protocol + routing |
| Drive API | googleapis | Official Google client, full Drive v3 support |
| Auth | google-auth-library | Built-in token refresh, bundled with googleapis |
| Dev runner | tsx | Run TS directly, no build step during dev |
| Production | tsc → compiled JS | Claude's config points to dist/index.js |

## Authentication strategy

OAuth2 with stored refresh token. MCP servers are stateless — Claude spawns a fresh process per session, so tokens must live on disk.

Two-step approach:
1. **Setup script** (run once manually): opens browser → user consents → exchanges code for tokens → writes `~/.google-drive-mcp/token.json` with chmod 600
2. **MCP server** (Claude runs automatically): reads token file → builds auth client → google-auth-library auto-refreshes access tokens and writes updates back to disk

## Project structure

```
google-drive-mcp/
├── src/
│   ├── index.ts              # Server entry, tool dispatch
│   ├── auth.ts               # OAuth2 client, token persistence
│   ├── drive-client.ts       # Thin googleapis wrapper + error normalization
│   ├── tools/
│   │   ├── index.ts          # Combines + exports all tool definitions
│   │   ├── read.ts           # list_files, read_file, search_files, get_metadata
│   │   ├── write.ts          # create_file, update_file, create_folder, delete_file, copy_file
│   │   └── sync.ts           # get_changes_token, list_changes, download_file, upload_file
│   └── utils/
│       ├── content.ts        # Size limits, truncation, base64 encoding
│       └── mime.ts           # Google Workspace export format mapping
├── scripts/
│   └── setup-auth.ts         # One-time interactive OAuth flow
├── package.json
├── tsconfig.json
└── .env.example
```

## Tool inventory (14 tools)

### Read (4 tools)

| Tool | What it does |
|---|---|
| `list_files` | List folder contents or query Drive (accepts folder ID, Drive query string, pagination) |
| `read_file` | Read file content — auto-exports Google Docs→text, Sheets→CSV, Slides→text; caps at 500KB |
| `get_file_metadata` | Name, MIME type, size, dates, owners, parents — no content download |
| `search_files` | Full-text search with Drive query syntax across all files |

### Write (5 tools)

| Tool | What it does |
|---|---|
| `create_file` | Create a new text/binary file with content |
| `update_file_content` | Replace a file's content in-place |
| `update_file_metadata` | Rename, move to another folder, update description |
| `create_folder` | Create a folder (optionally nested) |
| `delete_file` | Move to trash (default, reversible) or permanently delete (explicit flag) |
| `copy_file` | Copy a file to a destination folder |

### Sync (4 tools)

| Tool | What it does |
|---|---|
| `get_changes_token` | Get Drive's current page token — save this as your baseline |
| `list_changes` | All changes (creates/edits/deletes) since a saved token, returns new token |
| `download_file` | Download file to a local filesystem path (for disk sync workflows) |
| `upload_file` | Upload a local file into Drive with destination folder + name |

## Critical design decisions

**Google Workspace files** — Docs/Sheets/Slides are not downloadable blobs. Must call `drive.files.export()`. Auto-detect by `mimeType.startsWith('application/vnd.google-apps.')` and map:
- `vnd.google-apps.document` → `text/plain`
- `vnd.google-apps.spreadsheet` → `text/csv`
- `vnd.google-apps.presentation` → `text/plain`

**Content size cap** — Cap `read_file` at 500KB, return truncation notice so Claude knows there's more.

**Binary files** — Return base64 + MIME type for images (Claude can interpret them). For PDFs/videos return metadata + offer `download_file` instead.

**Error handling** — MCP tools should never throw. Return errors as content with `isError: true`. Map Google API status codes to human-readable messages:
- 401 → "Auth expired, run setup-auth script"
- 403 → "Permission denied on this file"
- 429 → "Drive API rate limit hit, retry in a moment"

**Tool descriptions are prompts** — Write descriptions that tell Claude *when* to use each tool, not just what it does. This determines how effectively Claude uses the server.

**Pagination** — Always paginate, always set a default `pageSize`. Drive can return thousands of files.

## Implementation phases

| Phase | Scope | Output |
|---|---|---|
| 1 — Scaffold | package.json, tsconfig.json, directory structure, .env.example | Runnable empty project |
| 2 — Auth | auth.ts + scripts/setup-auth.ts | Token on disk after running setup |
| 3 — Server core | index.ts, drive-client.ts, tool registry wiring | Server starts, Claude sees tool list |
| 4 — Read tools | tools/read.ts — all 4 tools | Claude can browse and read Drive |
| 5 — Write tools | tools/write.ts — all 5 tools | Claude can create, edit, organize files |
| 6 — Sync tools | tools/sync.ts — all 4 tools | Change tracking + local disk sync |
| 7 — Integration | Claude Desktop/Code config, test with MCP Inspector | End-to-end working |

## Google Cloud setup (manual prerequisite, ~15 min)

Before any code:
1. Create project at console.cloud.google.com
2. Enable Google Drive API
3. Create OAuth 2.0 credentials → Application type: Desktop app
4. Download `credentials.json` → place in project root (gitignored)
5. Add your email as a test user under OAuth consent screen

> If the OAuth app stays in "testing" mode, tokens expire after 7 days. Publish to production for long-lived tokens.

## Claude integration (end state)

**Claude Desktop** (`~/Library/Application Support/Claude/claude_desktop_config.json`):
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

**Claude Code** (global `~/.claude/settings.json`):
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

During development, skip the build: use `tsx src/index.ts` as the command.

## Testing

Use MCP Inspector to call tools manually before wiring to Claude:
```
npx @modelcontextprotocol/inspector node dist/index.js
```

## Scope risks

- **Large folder listings**: Drive can return thousands of files — always paginate
- **Shared drives (Team Drives)**: Slightly different API surface; flag as v2 scope if needed
- **Token expiry**: OAuth apps in "testing" mode expire after 7 days — publish to production
