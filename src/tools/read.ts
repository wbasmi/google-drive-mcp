// Read-only Drive tools: list_files, read_file, get_file_metadata, search_files.
//
// Every tool is registered on the shared McpServer via `registerReadTools`.
// All Drive calls route through `withDriveError` (or, where a non-text content
// block is needed, through `normalizeGoogleError` directly) so a tool handler
// never throws — failures come back as `isError: true` results.

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import {
  getDriveClient,
  type McpResult,
  normalizeGoogleError,
  withDriveError,
} from '../drive-client.js';
import {
  getExportConfig,
  isBinaryFile,
  isImageFile,
  isWorkspaceFile,
} from '../utils/mime.js';
import { formatBytes, streamToBuffer, truncateIfNeeded } from '../utils/content.js';

/**
 * Adapt the project's text-only {@link McpResult} into the SDK's
 * {@link CallToolResult}. The two are structurally compatible; this returns a
 * fresh object literal so it satisfies `CallToolResult`'s index signature.
 */
function toResult(result: McpResult): CallToolResult {
  return { content: result.content, isError: result.isError };
}

/** Drive enforces a hard cap of 1000 items per page. */
const MAX_PAGE_SIZE = 1000;

/** Fields requested for each file in list/search responses. */
const LIST_FIELDS =
  'nextPageToken, files(id,name,mimeType,size,modifiedTime,createdTime,parents,owners,starred,trashed,webViewLink)';

/** Fields requested for the full metadata tool. */
const METADATA_FIELDS =
  'id, name, mimeType, size, createdTime, modifiedTime, owners, parents, webViewLink, iconLink, starred, trashed, version, description, quotaBytesUsed';

/** Clamp a caller-supplied page size into the range Drive accepts. */
function clampPageSize(pageSize: number): number {
  return Math.min(Math.max(1, Math.floor(pageSize)), MAX_PAGE_SIZE);
}

/**
 * Run a `files.list` call and format the response into the shared shape used
 * by both `list_files` and `search_files`:
 *   { files: [...], nextPageToken?, totalItems }
 */
async function runFileList(params: {
  q?: string;
  pageSize: number;
  pageToken?: string;
  orderBy?: string;
}): Promise<McpResult> {
  const drive = getDriveClient();
  return withDriveError(
    async () => {
      const res = await drive.files.list({
        q: params.q,
        pageSize: clampPageSize(params.pageSize),
        pageToken: params.pageToken,
        orderBy: params.orderBy,
        fields: LIST_FIELDS,
      });
      return res.data;
    },
    (data) => {
      const files = data.files ?? [];
      return JSON.stringify(
        {
          files,
          nextPageToken: data.nextPageToken ?? undefined,
          totalItems: files.length,
        },
        null,
        2,
      );
    },
  );
}

/**
 * Combine an optional folder constraint with an optional raw Drive query.
 * Returns `undefined` when neither is present so Drive lists everything.
 */
function buildListQuery(folderId?: string, query?: string): string | undefined {
  const clauses: string[] = [];
  if (folderId) clauses.push(`'${folderId}' in parents`);
  // Wrap the caller's raw query so an internal `or` cannot escape the folder
  // constraint: `'X' in parents and (a or b)` rather than `... and a or b`.
  if (query) clauses.push(`(${query})`);
  if (clauses.length === 0) return undefined;
  return clauses.join(' and ');
}

/**
 * Implementation of `read_file`. Returns its own CallToolResult (rather than
 * going through `withDriveError`) because the success path can emit an image
 * content block, which the text-only formatter cannot express.
 */
async function readFile(fileId: string): Promise<CallToolResult> {
  const drive = getDriveClient();

  try {
    // 1. Metadata first — drives the branch we take below.
    const metaRes = await drive.files.get({
      fileId,
      fields: 'id, name, mimeType, size',
    });
    const meta = metaRes.data;
    const mimeType = meta.mimeType ?? 'application/octet-stream';
    const name = meta.name ?? fileId;

    // 2. Google Workspace files must be exported to a concrete format.
    if (isWorkspaceFile(mimeType)) {
      const { mimeType: exportMime } = getExportConfig(mimeType);
      const exportRes = await drive.files.export(
        { fileId, mimeType: exportMime },
        { responseType: 'stream' },
      );
      const buffer = await streamToBuffer(exportRes.data as NodeJS.ReadableStream);
      const { content, truncated } = truncateIfNeeded(buffer.toString('utf8'));
      return textResult(
        `File: ${name}\nExported from ${mimeType} as ${exportMime}` +
          (truncated ? '\n[Content truncated — see notice below]' : '') +
          `\n\n${content}`,
      );
    }

    // 3. Images come back as a base64 image content block Claude can view.
    if (isImageFile(mimeType)) {
      const imgRes = await drive.files.get(
        { fileId, alt: 'media' },
        { responseType: 'stream' },
      );
      const buffer = await streamToBuffer(imgRes.data as NodeJS.ReadableStream);
      return {
        content: [
          { type: 'text', text: `Image file: ${name} (${mimeType})` },
          { type: 'image', data: buffer.toString('base64'), mimeType },
        ],
      };
    }

    // 4. Other binary files: don't dump bytes — point at download_file.
    if (isBinaryFile(mimeType)) {
      const size = meta.size ? formatBytes(Number(meta.size)) : 'unknown size';
      return textResult(
        `File: ${name}\nType: ${mimeType}\nSize: ${size}\n\n` +
          'This is a binary file. Use `download_file` to save it locally.',
      );
    }

    // 5. Text-representable content: download, then truncate if oversized.
    const textRes = await drive.files.get(
      { fileId, alt: 'media' },
      { responseType: 'stream' },
    );
    const buffer = await streamToBuffer(textRes.data as NodeJS.ReadableStream);
    const { content, truncated } = truncateIfNeeded(buffer.toString('utf8'));
    return textResult(
      `File: ${name} (${mimeType})` +
        (truncated ? '\n[Content truncated — see notice below]' : '') +
        `\n\n${content}`,
    );
  } catch (error) {
    return {
      content: [{ type: 'text', text: `Error: ${normalizeGoogleError(error)}` }],
      isError: true,
    };
  }
}

/** Convenience builder for a plain-text success result. */
function textResult(text: string): CallToolResult {
  return { content: [{ type: 'text', text }] };
}

/**
 * Register all four read tools on the given server.
 */
export function registerReadTools(server: McpServer): void {
  server.tool(
    'list_files',
    'List files in a Google Drive folder or filter with a Drive query. Prefer `search_files` if you know a name or content pattern. Supports pagination via pageToken.',
    {
      folderId: z
        .string()
        .optional()
        .describe('Folder ID to list contents of; omit to list from root.'),
      query: z
        .string()
        .optional()
        .describe("Raw Drive query filter, e.g. \"name contains 'report'\"."),
      pageSize: z
        .number()
        .int()
        .min(1)
        .max(MAX_PAGE_SIZE)
        .optional()
        .describe('Items per page (default 50, max 1000).'),
      pageToken: z
        .string()
        .optional()
        .describe('Pagination cursor returned by a previous response.'),
      orderBy: z
        .string()
        .optional()
        .describe('Sort order (default "modifiedTime desc").'),
    },
    async ({ folderId, query, pageSize, pageToken, orderBy }) =>
      toResult(
        await runFileList({
          q: buildListQuery(folderId, query),
          pageSize: pageSize ?? 50,
          pageToken,
          orderBy: orderBy ?? 'modifiedTime desc',
        }),
      ),
  );

  server.tool(
    'read_file',
    'Read a file\'s content. Auto-exports Google Docs→plain text, Sheets→CSV, Slides→plain text. Images returned as base64. For PDFs and large binaries, use `download_file` instead.',
    {
      fileId: z.string().describe('Google Drive file ID.'),
    },
    async ({ fileId }) => readFile(fileId),
  );

  server.tool(
    'get_file_metadata',
    'Get metadata for a Drive file without downloading content. Use this to check properties (size, type, owner) before deciding how to read or modify a file.',
    {
      fileId: z.string().describe('Google Drive file ID.'),
    },
    async ({ fileId }) => {
      const drive = getDriveClient();
      return toResult(
        await withDriveError(
          async () => {
            const res = await drive.files.get({
              fileId,
              fields: METADATA_FIELDS,
            });
            return res.data;
          },
          (data) => JSON.stringify(data, null, 2),
        ),
      );
    },
  );

  server.tool(
    'search_files',
    "Search for files by content or Drive query syntax. For plain text searches (e.g. 'meeting notes'), use `searchType: 'fullText'`. For structured queries (e.g. `mimeType='application/pdf'`), use `searchType: 'query'`.",
    {
      query: z.string().describe('Search term or raw Drive query string.'),
      pageSize: z
        .number()
        .int()
        .min(1)
        .max(MAX_PAGE_SIZE)
        .optional()
        .describe('Items per page (default 20, max 1000).'),
      pageToken: z
        .string()
        .optional()
        .describe('Pagination cursor returned by a previous response.'),
      searchType: z
        .enum(['fullText', 'query'])
        .optional()
        .describe(
          "'fullText' wraps the term as a content search; 'query' passes a raw Drive query. Default 'fullText'.",
        ),
    },
    async ({ query, pageSize, pageToken, searchType }) => {
      const effectiveType = searchType ?? 'fullText';
      const q =
        effectiveType === 'fullText'
          ? `fullText contains '${query.replace(/'/g, "\\'")}'`
          : query;
      return toResult(
        await runFileList({
          q,
          pageSize: pageSize ?? 20,
          pageToken,
        }),
      );
    },
  );
}
