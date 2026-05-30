/**
 * Content size limits, truncation, and stream utilities.
 *
 * `read_file` and related tools cap returned content so a single Drive file
 * cannot blow past the model's context. When content is too large we truncate
 * on a byte boundary and append a notice pointing at `download_file`.
 */

/** Maximum number of content bytes returned to the caller (500KB). */
export const MAX_CONTENT_BYTES = 500 * 1024;

const TRUNCATION_NOTICE =
  '\n\n[TRUNCATED: Content exceeds 500KB. Use download_file for the full file.]';

/**
 * Truncates `content` to at most `max` bytes (default {@link MAX_CONTENT_BYTES}).
 *
 * Byte length — not string length — is what matters, since multi-byte UTF-8
 * characters can make a short-looking string exceed the limit. When over the
 * limit, the underlying buffer is sliced to `max` bytes and a truncation notice
 * is appended so the model knows there is more.
 */
export function truncateIfNeeded(
  content: string,
  max: number = MAX_CONTENT_BYTES
): { content: string; truncated: boolean } {
  const buffer = Buffer.from(content, 'utf8');
  if (buffer.length <= max) {
    return { content, truncated: false };
  }

  const truncated = buffer.subarray(0, max).toString('utf8');
  return { content: truncated + TRUNCATION_NOTICE, truncated: true };
}

/**
 * Formats a byte count as a human-readable string, e.g. "512 B", "45.3 KB",
 * "1.2 MB". Uses binary (1024) units and one decimal place for KB and above.
 */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }

  const units = ['KB', 'MB', 'GB', 'TB', 'PB'];
  let value = bytes / 1024;
  let unitIndex = 0;

  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }

  return `${value.toFixed(1)} ${units[unitIndex]}`;
}

/**
 * Collects a Node.js readable stream into a single Buffer. Used to materialize
 * Drive download/export streams before encoding or truncation.
 */
export function streamToBuffer(stream: NodeJS.ReadableStream): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    stream.on('data', (chunk: Buffer | string) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    });
    stream.on('end', () => resolve(Buffer.concat(chunks)));
    stream.on('error', reject);
  });
}
