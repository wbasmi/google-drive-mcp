/**
 * Sync tools: change tracking and local-disk sync.
 *
 * These tools let Claude (1) capture a Drive "changes" page token as a
 * baseline, (2) replay everything that changed since that baseline, and
 * (3) move file bytes between Drive and the local filesystem.
 *
 * Every handler runs through {@link withDriveError} so a failure surfaces as
 * an `isError` text result rather than throwing out of the MCP server.
 */

import { createReadStream, createWriteStream, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import mime from 'mime-types';
import { z } from 'zod';

import { getDriveClient, withDriveError, type McpResult } from '../drive-client.js';
import { getExportConfig, isWorkspaceFile } from '../utils/mime.js';

/**
 * Adapt a {@link McpResult} promise to the SDK's `CallToolResult` shape.
 *
 * `McpResult` is structurally compatible but lacks the open index signature
 * the SDK's tool callback type requires, so a single explicit widen keeps the
 * four handlers below clean without touching the shared drive-client module.
 */
function toCallToolResult(result: Promise<McpResult>): Promise<CallToolResult> {
  return result as Promise<CallToolResult>;
}

/** Pipe a readable stream into a write stream and resolve with bytes written. */
function pipeToFile(source: NodeJS.ReadableStream, destPath: string): Promise<number> {
  return new Promise((resolve, reject) => {
    let bytesWritten = 0;
    const writeStream = createWriteStream(destPath);

    source.on('data', (chunk: Buffer | string) => {
      bytesWritten += Buffer.byteLength(chunk);
    });
    source.on('error', reject);
    writeStream.on('error', reject);
    writeStream.on('finish', () => resolve(bytesWritten));

    source.pipe(writeStream);
  });
}

export function registerSyncTools(server: McpServer): void {
  server.registerTool(
    'get_changes_token',
    {
      title: 'Get changes token',
      description:
        'Get the current Drive changes page token. Save this as your baseline ' +
        'before monitoring for changes. Pass it to `list_changes` later to see ' +
        'what changed.',
      inputSchema: {},
    },
    async () =>
      toCallToolResult(withDriveError(
        async () => {
          const drive = getDriveClient();
          const res = await drive.changes.getStartPageToken();
          return res.data.startPageToken;
        },
        (startPageToken) =>
          JSON.stringify(
            {
              startPageToken,
              message:
                'Save this token and pass it to list_changes to track future changes.',
            },
            null,
            2,
          ),
      )),
  );

  server.registerTool(
    'list_changes',
    {
      title: 'List changes',
      description:
        'List all Drive changes (creates, edits, deletes) since a saved page ' +
        'token. Returns a new token to use as the baseline for the next call.',
      inputSchema: {
        pageToken: z
          .string()
          .describe('Token from get_changes_token or a previous list_changes call.'),
        pageSize: z
          .number()
          .int()
          .min(1)
          .max(1000)
          .optional()
          .describe('Max changes per page (default 100, max 1000).'),
        includeRemoved: z
          .boolean()
          .optional()
          .describe('Include removed/trashed items (default true).'),
        spaces: z
          .string()
          .optional()
          .describe("Comma-separated spaces to query (default 'drive')."),
      },
    },
    async ({ pageToken, pageSize, includeRemoved, spaces }) =>
      toCallToolResult(withDriveError(
        async () => {
          const drive = getDriveClient();
          const res = await drive.changes.list({
            pageToken,
            pageSize: pageSize ?? 100,
            includeRemoved: includeRemoved ?? true,
            spaces: spaces ?? 'drive',
          });
          return res.data;
        },
        (data) =>
          JSON.stringify(
            {
              changes: data.changes ?? [],
              newStartPageToken: data.newStartPageToken ?? null,
              nextPageToken: data.nextPageToken ?? null,
            },
            null,
            2,
          ),
      )),
  );

  server.registerTool(
    'download_file',
    {
      title: 'Download file',
      description:
        'Download a Drive file to a local path. Automatically exports Google ' +
        'Workspace files (Docs, Sheets, Slides) to their text format. Creates ' +
        'parent directories if needed.',
      inputSchema: {
        fileId: z.string().describe('The Drive file ID to download.'),
        localPath: z
          .string()
          .describe('Absolute path where the file should be saved.'),
      },
    },
    async ({ fileId, localPath }) =>
      toCallToolResult(withDriveError(
        async () => {
          const drive = getDriveClient();

          const meta = await drive.files.get({
            fileId,
            fields: 'name, mimeType',
          });
          const mimeType = meta.data.mimeType ?? 'application/octet-stream';
          const name = meta.data.name ?? fileId;

          mkdirSync(dirname(localPath), { recursive: true });

          let bytesWritten: number;
          if (isWorkspaceFile(mimeType)) {
            const exportConfig = getExportConfig(mimeType);
            const res = await drive.files.export(
              { fileId, mimeType: exportConfig.mimeType },
              { responseType: 'stream' },
            );
            bytesWritten = await pipeToFile(res.data, localPath);
          } else {
            const res = await drive.files.get(
              { fileId, alt: 'media' },
              { responseType: 'stream' },
            );
            bytesWritten = await pipeToFile(res.data, localPath);
          }

          return { localPath, bytesWritten, mimeType, name };
        },
        (result) => JSON.stringify(result, null, 2),
      )),
  );

  server.registerTool(
    'upload_file',
    {
      title: 'Upload file',
      description:
        'Upload a local file to Google Drive. Auto-detects MIME type from the ' +
        'file extension if not specified.',
      inputSchema: {
        localPath: z.string().describe('Absolute path of the local file to upload.'),
        name: z.string().describe('Filename to use in Drive.'),
        parentId: z
          .string()
          .optional()
          .describe('Destination folder ID (defaults to Drive root).'),
        mimeType: z
          .string()
          .optional()
          .describe('MIME type (auto-detected from the extension if omitted).'),
      },
    },
    async ({ localPath, name, parentId, mimeType }) =>
      toCallToolResult(withDriveError(
        async () => {
          const drive = getDriveClient();
          const resolvedMimeType =
            mimeType ?? (mime.lookup(localPath) || 'application/octet-stream');

          const res = await drive.files.create({
            requestBody: {
              name,
              ...(parentId ? { parents: [parentId] } : {}),
            },
            media: {
              mimeType: resolvedMimeType,
              body: createReadStream(localPath),
            },
            fields: 'id, name, mimeType, size, parents, webViewLink',
          });

          return res.data;
        },
        (data) => JSON.stringify(data, null, 2),
      )),
  );
}
