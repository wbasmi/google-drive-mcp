// Print the stored OAuth credentials as environment variable lines, ready to
// paste into a place that has no credentials.json or token.json on disk, such
// as a Claude Code cloud environment.
//
// The lines go to stdout and everything else to stderr, so the output can be
// piped or copied on its own: `npm run --silent print-env | pbcopy`.

import { existsSync, readFileSync } from 'node:fs';
import {
  CLIENT_ID_ENV,
  CLIENT_SECRET_ENV,
  REFRESH_TOKEN_ENV,
  TOKEN_PATH,
  readCredentials,
} from '../src/auth.js';

function main(): void {
  const config = readCredentials();

  if (!existsSync(TOKEN_PATH)) {
    throw new Error(
      `Token file not found at ${TOKEN_PATH}. Run \`npm run setup-auth\` first.`,
    );
  }

  const token = JSON.parse(readFileSync(TOKEN_PATH, 'utf-8')) as { refresh_token?: string };
  if (!token.refresh_token) {
    throw new Error(
      `Token file at ${TOKEN_PATH} holds no refresh token. Revoke the app at ` +
        `https://myaccount.google.com/permissions, then re-run \`npm run setup-auth\`.`,
    );
  }

  console.error(
    'These three values give full access to your Google Drive. ' +
      'Paste them only where you trust everyone who can read them.\n',
  );
  console.log(`${CLIENT_ID_ENV}=${config.client_id}`);
  console.log(`${CLIENT_SECRET_ENV}=${config.client_secret}`);
  console.log(`${REFRESH_TOKEN_ENV}=${token.refresh_token}`);
}

try {
  main();
} catch (err) {
  console.error(`print-env failed: ${(err as Error).message}`);
  process.exit(1);
}
