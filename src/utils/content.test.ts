import { describe, it, expect } from 'vitest';
import { Readable } from 'node:stream';
import {
  MAX_CONTENT_BYTES,
  truncateIfNeeded,
  formatBytes,
  streamToBuffer,
} from './content.js';

describe('MAX_CONTENT_BYTES', () => {
  it('is 500KB', () => {
    expect(MAX_CONTENT_BYTES).toBe(500 * 1024);
  });
});

describe('truncateIfNeeded', () => {
  it('returns original content unchanged when under the limit', () => {
    const content = 'hello world';
    const result = truncateIfNeeded(content);
    expect(result.truncated).toBe(false);
    expect(result.content).toBe(content);
  });

  it('returns content unchanged when exactly at the limit', () => {
    const content = 'a'.repeat(MAX_CONTENT_BYTES);
    const result = truncateIfNeeded(content);
    expect(result.truncated).toBe(false);
    expect(result.content).toBe(content);
  });

  it('truncates and appends notice when content exceeds 500KB', () => {
    const content = 'a'.repeat(MAX_CONTENT_BYTES + 1000);
    const result = truncateIfNeeded(content);
    expect(result.truncated).toBe(true);
    expect(result.content).toContain('[TRUNCATED: Content exceeds 500KB. Use download_file for the full file.]');
    // The kept content is exactly MAX_CONTENT_BYTES of original data.
    const kept = result.content.slice(0, MAX_CONTENT_BYTES);
    expect(Buffer.from(kept, 'utf8').length).toBe(MAX_CONTENT_BYTES);
  });

  it('respects a custom max', () => {
    const result = truncateIfNeeded('abcdefghij', 5);
    expect(result.truncated).toBe(true);
    expect(result.content.startsWith('abcde')).toBe(true);
    expect(result.content).toContain('[TRUNCATED');
  });

  it('truncates on byte length for multi-byte characters', () => {
    // Each emoji is 4 bytes in UTF-8.
    const content = '😀'.repeat(100); // 400 bytes
    const result = truncateIfNeeded(content, 100);
    expect(result.truncated).toBe(true);
  });
});

describe('formatBytes', () => {
  it('formats bytes under 1KB as B', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1023)).toBe('1023 B');
  });

  it('formats kilobyte ranges as KB', () => {
    expect(formatBytes(1024)).toBe('1.0 KB');
    expect(formatBytes(46387)).toBe('45.3 KB');
  });

  it('formats megabyte ranges as MB', () => {
    expect(formatBytes(1024 * 1024)).toBe('1.0 MB');
    expect(formatBytes(1258291)).toBe('1.2 MB');
  });

  it('formats gigabyte ranges as GB', () => {
    expect(formatBytes(1024 * 1024 * 1024)).toBe('1.0 GB');
  });
});

describe('streamToBuffer', () => {
  it('collects a stream into a single buffer', async () => {
    const stream = Readable.from([Buffer.from('hello '), Buffer.from('world')]);
    const buffer = await streamToBuffer(stream);
    expect(buffer.toString('utf8')).toBe('hello world');
  });

  it('handles string chunks', async () => {
    const stream = Readable.from(['foo', 'bar']);
    const buffer = await streamToBuffer(stream);
    expect(buffer.toString('utf8')).toBe('foobar');
  });

  it('rejects when the stream errors', async () => {
    const stream = new Readable({
      read() {
        this.destroy(new Error('boom'));
      },
    });
    await expect(streamToBuffer(stream)).rejects.toThrow('boom');
  });
});
