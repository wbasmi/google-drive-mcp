// Write tools for the Google Drive MCP server.
//
// Registers the six mutating Drive operations: create_file,
// update_file_content, update_file_metadata, create_folder, delete_file and
// copy_file. Every handler routes through `withDriveError` so the server never
// throws out of a tool call — failures are reported as text with isError: true.

import { Readable } from 'node:stream';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { drive_v3 } from 'googleapis';
import { getDriveClient, withDriveError, type McpResult } from '../drive-client.js';

const FOLDER_MIME_TYPE = 'application/vnd.google-apps.folder';

/** Fields requested for file responses, shared across the write tools. */
const FILE_FIELDS = 'id, name, mimeType, webViewLink, size, parents';

/** Fields requested for folder responses. */
const FOLDER_FIELDS = 'id, name, webViewLink, parents';

/**
 * Adapt the shared McpResult to the SDK's CallToolResult shape. The two are
 * structurally identical except CallToolResult carries an index signature; this
 * keeps the single source of truth in drive-client.ts without widening it.
 */
function toToolResult(result: Promise<McpResult>): Promise<CallToolResult> {
  return result as Promise<CallToolResult>;
}

/**
 * Render a Drive file resource as pretty-printed JSON for the tool response.
 * Undefined fields are dropped by JSON.stringify, keeping the output tidy.
 */
function formatFile(file: drive_v3.Schema$File): string {
  return JSON.stringify(
    {
      id: file.id,
      name: file.name,
      mimeType: file.mimeType,
      webViewLink: file.webViewLink,
      size: file.size,
      parents: file.parents,
    },
    null,
    2,
  );
}

/** Render a Drive folder resource as pretty-printed JSON. */
function formatFolder(file: drive_v3.Schema$File): string {
  return JSON.stringify(
    {
      id: file.id,
      name: file.name,
      webViewLink: file.webViewLink,
      parents: file.parents,
    },
    null,
    2,
  );
}

/**
 * Register all write tools on the given MCP server.
 */
export function registerWriteTools(server: McpServer): void {
  server.registerTool(
    'create_file',
    {
      description:
        'Create a new file in Google Drive with text content. Specify a parentId to place it in a folder.',
      inputSchema: {
        name: z.string().describe('Name for the new file, including extension.'),
        content: z.string().describe('Text content to write into the file.'),
        mimeType: z
          .string()
          .optional()
          .describe("MIME type of the content. Defaults to 'text/plain'."),
        parentId: z
          .string()
          .optional()
          .describe('ID of the folder to create the file in. Defaults to My Drive root.'),
      },
    },
    async ({ name, content, mimeType, parentId }) =>
      toToolResult(
        withDriveError(
          async () => {
            const drive = getDriveClient();
            const resolvedMimeType = mimeType ?? 'text/plain';
            const res = await drive.files.create({
              requestBody: {
                name,
                mimeType: resolvedMimeType,
                ...(parentId ? { parents: [parentId] } : {}),
              },
              media: {
                mimeType: resolvedMimeType,
                body: Readable.from(content),
              },
              uploadType: 'multipart',
              fields: FILE_FIELDS,
            });
            return res.data;
          },
          (file) => formatFile(file),
        ),
      ),
  );

  server.registerTool(
    'update_file_content',
    {
      description:
        'Replace the full content of an existing Drive file. The file must already exist — use create_file for new files.',
      inputSchema: {
        fileId: z.string().describe('ID of the existing file to overwrite.'),
        content: z.string().describe('New text content that replaces the file body.'),
        mimeType: z
          .string()
          .optional()
          .describe('Optional MIME type override for the uploaded content.'),
      },
    },
    async ({ fileId, content, mimeType }) =>
      toToolResult(
        withDriveError(
          async () => {
            const drive = getDriveClient();
            const res = await drive.files.update({
              fileId,
              media: {
                ...(mimeType ? { mimeType } : {}),
                body: Readable.from(content),
              },
              fields: FILE_FIELDS,
            });
            return res.data;
          },
          (file) => formatFile(file),
        ),
      ),
  );

  server.registerTool(
    'update_file_metadata',
    {
      description:
        'Rename a file, move it to another folder, or update its description. Can add and remove parent folders in one operation.',
      inputSchema: {
        fileId: z.string().describe('ID of the file to update.'),
        name: z.string().optional().describe('New name for the file.'),
        addParentId: z
          .string()
          .optional()
          .describe('ID of a folder to move the file into.'),
        removeParentId: z
          .string()
          .optional()
          .describe('ID of a folder to remove the file from. Required when moving folders.'),
        description: z.string().optional().describe('New description for the file.'),
        starred: z.boolean().optional().describe('Whether the file should be starred.'),
      },
    },
    async ({ fileId, name, addParentId, removeParentId, description, starred }) =>
      toToolResult(
        withDriveError(
          async () => {
            const drive = getDriveClient();
            const requestBody: drive_v3.Schema$File = {};
            if (name !== undefined) requestBody.name = name;
            if (description !== undefined) requestBody.description = description;
            if (starred !== undefined) requestBody.starred = starred;

            const res = await drive.files.update({
              fileId,
              requestBody,
              ...(addParentId ? { addParents: addParentId } : {}),
              ...(removeParentId ? { removeParents: removeParentId } : {}),
              fields: FILE_FIELDS,
            });
            return res.data;
          },
          (file) => formatFile(file),
        ),
      ),
  );

  server.registerTool(
    'create_folder',
    {
      description:
        'Create a new folder in Google Drive. Optionally nest it inside another folder via parentId.',
      inputSchema: {
        name: z.string().describe('Name for the new folder.'),
        parentId: z
          .string()
          .optional()
          .describe('ID of the parent folder. Defaults to My Drive root.'),
      },
    },
    async ({ name, parentId }) =>
      toToolResult(
        withDriveError(
          async () => {
            const drive = getDriveClient();
            const res = await drive.files.create({
              requestBody: {
                name,
                mimeType: FOLDER_MIME_TYPE,
                ...(parentId ? { parents: [parentId] } : {}),
              },
              fields: FOLDER_FIELDS,
            });
            return res.data;
          },
          (file) => formatFolder(file),
        ),
      ),
  );

  server.registerTool(
    'delete_file',
    {
      description:
        'Move a file to trash (default, reversible) or permanently delete it. CAUTION: permanent deletion cannot be undone.',
      inputSchema: {
        fileId: z.string().describe('ID of the file to delete.'),
        permanent: z
          .boolean()
          .optional()
          .describe(
            'When true, permanently delete the file (irreversible). Defaults to false (move to trash).',
          ),
      },
    },
    async ({ fileId, permanent }) =>
      toToolResult(
        withDriveError(
          async () => {
            const drive = getDriveClient();
            if (permanent === true) {
              await drive.files.delete({ fileId });
              return { success: true, message: 'File permanently deleted.' };
            }
            await drive.files.update({
              fileId,
              requestBody: { trashed: true },
            });
            return { success: true, message: 'File moved to trash.' };
          },
          (result) => JSON.stringify(result, null, 2),
        ),
      ),
  );

  server.registerTool(
    'copy_file',
    {
      description: 'Copy a Drive file to a destination folder, optionally renaming it.',
      inputSchema: {
        fileId: z.string().describe('ID of the file to copy.'),
        name: z
          .string()
          .optional()
          .describe("Name for the copy. Defaults to 'Copy of {original name}'."),
        destinationFolderId: z
          .string()
          .optional()
          .describe('ID of the folder to place the copy in. Defaults to the source location.'),
      },
    },
    async ({ fileId, name, destinationFolderId }) =>
      toToolResult(
        withDriveError(
          async () => {
            const drive = getDriveClient();
            const requestBody: drive_v3.Schema$File = {};
            if (name !== undefined) requestBody.name = name;
            if (destinationFolderId !== undefined) requestBody.parents = [destinationFolderId];

            const res = await drive.files.copy({
              fileId,
              requestBody,
              fields: FILE_FIELDS,
            });
            return res.data;
          },
          (file) => formatFile(file),
        ),
      ),
  );
}
