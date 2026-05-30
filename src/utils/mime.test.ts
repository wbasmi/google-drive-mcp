import { describe, it, expect } from 'vitest';
import {
  WORKSPACE_EXPORT_MAP,
  isWorkspaceFile,
  getExportConfig,
  isFolder,
  isImageFile,
  isBinaryFile,
} from './mime.js';

const FOLDER = 'application/vnd.google-apps.folder';

describe('WORKSPACE_EXPORT_MAP', () => {
  it('maps Google Docs to text/plain (.txt)', () => {
    expect(WORKSPACE_EXPORT_MAP['application/vnd.google-apps.document']).toEqual({
      mimeType: 'text/plain',
      ext: '.txt',
    });
  });

  it('maps Google Sheets to text/csv (.csv)', () => {
    expect(WORKSPACE_EXPORT_MAP['application/vnd.google-apps.spreadsheet']).toEqual({
      mimeType: 'text/csv',
      ext: '.csv',
    });
  });

  it('maps Google Slides to text/plain (.txt)', () => {
    expect(WORKSPACE_EXPORT_MAP['application/vnd.google-apps.presentation']).toEqual({
      mimeType: 'text/plain',
      ext: '.txt',
    });
  });

  it('maps Google Drawings to image/svg+xml (.svg)', () => {
    expect(WORKSPACE_EXPORT_MAP['application/vnd.google-apps.drawing']).toEqual({
      mimeType: 'image/svg+xml',
      ext: '.svg',
    });
  });

  it('maps Apps Script to script+json (.json)', () => {
    expect(WORKSPACE_EXPORT_MAP['application/vnd.google-apps.script']).toEqual({
      mimeType: 'application/vnd.google-apps.script+json',
      ext: '.json',
    });
  });
});

describe('isWorkspaceFile', () => {
  it('returns true for Workspace files', () => {
    expect(isWorkspaceFile('application/vnd.google-apps.document')).toBe(true);
    expect(isWorkspaceFile('application/vnd.google-apps.spreadsheet')).toBe(true);
  });

  it('returns false for a folder mimeType', () => {
    expect(isWorkspaceFile(FOLDER)).toBe(false);
  });

  it('returns false for non-Workspace mimeTypes', () => {
    expect(isWorkspaceFile('text/plain')).toBe(false);
    expect(isWorkspaceFile('application/pdf')).toBe(false);
  });
});

describe('getExportConfig', () => {
  it('returns the mapped config for known Workspace types', () => {
    expect(getExportConfig('application/vnd.google-apps.spreadsheet')).toEqual({
      mimeType: 'text/csv',
      ext: '.csv',
    });
  });

  it('falls back to text/plain for unknown types', () => {
    expect(getExportConfig('application/vnd.google-apps.unknown')).toEqual({
      mimeType: 'text/plain',
      ext: '.txt',
    });
  });
});

describe('isFolder', () => {
  it('returns true only for the folder mimeType', () => {
    expect(isFolder(FOLDER)).toBe(true);
    expect(isFolder('application/vnd.google-apps.document')).toBe(false);
    expect(isFolder('text/plain')).toBe(false);
  });
});

describe('isImageFile', () => {
  it('returns true for image mimeTypes', () => {
    expect(isImageFile('image/png')).toBe(true);
    expect(isImageFile('image/jpeg')).toBe(true);
    expect(isImageFile('image/svg+xml')).toBe(true);
  });

  it('returns false for non-image mimeTypes', () => {
    expect(isImageFile('text/plain')).toBe(false);
    expect(isImageFile('application/pdf')).toBe(false);
  });
});

describe('isBinaryFile', () => {
  it('returns false for text/plain and application/json', () => {
    expect(isBinaryFile('text/plain')).toBe(false);
    expect(isBinaryFile('application/json')).toBe(false);
  });

  it('returns false for text/*, xml, and Workspace files', () => {
    expect(isBinaryFile('text/csv')).toBe(false);
    expect(isBinaryFile('application/xml')).toBe(false);
    expect(isBinaryFile('image/svg+xml')).toBe(false);
    expect(isBinaryFile('application/vnd.google-apps.document')).toBe(false);
  });

  it('returns true for binary mimeTypes', () => {
    expect(isBinaryFile('application/pdf')).toBe(true);
    expect(isBinaryFile('image/png')).toBe(true);
    expect(isBinaryFile('application/octet-stream')).toBe(true);
    expect(isBinaryFile('video/mp4')).toBe(true);
  });
});
