/**
 * MIME type detection and Google Workspace export format mapping.
 *
 * Google Workspace files (Docs, Sheets, Slides, etc.) are not downloadable
 * blobs — they must be exported via `drive.files.export()` into a concrete
 * format. This module centralizes that mapping plus a handful of MIME-type
 * classification helpers used across the tool implementations.
 */

const WORKSPACE_PREFIX = 'application/vnd.google-apps.';
const FOLDER_MIME_TYPE = 'application/vnd.google-apps.folder';

/**
 * Default export config for Workspace files that have no explicit mapping.
 * Falls back to plain text, which is the safest readable representation.
 */
const DEFAULT_EXPORT_CONFIG: { mimeType: string; ext: string } = {
  mimeType: 'text/plain',
  ext: '.txt',
};

/**
 * Maps a Google Workspace MIME type to the format it should be exported as.
 */
export const WORKSPACE_EXPORT_MAP: Record<string, { mimeType: string; ext: string }> = {
  'application/vnd.google-apps.document': { mimeType: 'text/plain', ext: '.txt' },
  'application/vnd.google-apps.spreadsheet': { mimeType: 'text/csv', ext: '.csv' },
  'application/vnd.google-apps.presentation': { mimeType: 'text/plain', ext: '.txt' },
  'application/vnd.google-apps.drawing': { mimeType: 'image/svg+xml', ext: '.svg' },
  'application/vnd.google-apps.script': {
    mimeType: 'application/vnd.google-apps.script+json',
    ext: '.json',
  },
};

/**
 * True when the MIME type is a Google Workspace file that must be exported
 * (Docs, Sheets, Slides, etc.). Folders share the Workspace prefix but are
 * not exportable, so they are explicitly excluded.
 */
export function isWorkspaceFile(mimeType: string): boolean {
  return mimeType.startsWith(WORKSPACE_PREFIX) && mimeType !== FOLDER_MIME_TYPE;
}

/**
 * Returns the export configuration (target MIME type + file extension) for a
 * Workspace MIME type. Unknown Workspace types fall back to plain text.
 */
export function getExportConfig(mimeType: string): { mimeType: string; ext: string } {
  return WORKSPACE_EXPORT_MAP[mimeType] ?? DEFAULT_EXPORT_CONFIG;
}

/**
 * True when the MIME type identifies a Google Drive folder.
 */
export function isFolder(mimeType: string): boolean {
  return mimeType === FOLDER_MIME_TYPE;
}

/**
 * True when the MIME type identifies an image (image/png, image/jpeg, etc.).
 */
export function isImageFile(mimeType: string): boolean {
  return mimeType.startsWith('image/');
}

/**
 * True when the MIME type is binary content that should not be treated as
 * readable text. Text, Workspace files, JSON, and XML are all considered
 * non-binary (text-representable).
 */
export function isBinaryFile(mimeType: string): boolean {
  if (mimeType.startsWith('text/')) return false;
  if (isWorkspaceFile(mimeType)) return false;
  if (mimeType === 'application/json' || mimeType.endsWith('+json')) return false;
  if (mimeType === 'application/xml' || mimeType.endsWith('+xml')) return false;
  return true;
}
