import { createServer } from 'node:http';
import { URL } from 'node:url';
import { OAuth2Client } from 'google-auth-library';
import open from 'open';
import { readCredentials, saveToken, SCOPES } from '../src/auth.js';

const REDIRECT_PORT = 3000;
const REDIRECT_URI = `http://localhost:${REDIRECT_PORT}/callback`;

async function main(): Promise<void> {
  const config = readCredentials();

  const oauth2Client = new OAuth2Client({
    clientId: config.client_id,
    clientSecret: config.client_secret,
    redirectUri: REDIRECT_URI,
  });

  const authUrl = oauth2Client.generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent',
    scope: SCOPES,
  });

  console.log('\nOpening your browser to authorize Google Drive access...');
  console.log(`If it does not open automatically, visit:\n\n${authUrl}\n`);

  try {
    await open(authUrl);
  } catch {
    // Browser failed to open — the printed URL above is the fallback.
  }

  const code = await waitForAuthCode();

  console.log('\nAuthorization code received. Exchanging for tokens...');
  const { tokens } = await oauth2Client.getToken(code);

  if (!tokens.refresh_token) {
    console.warn(
      '\nWarning: no refresh_token was returned. You may need to revoke prior ' +
        'access at https://myaccount.google.com/permissions and re-run setup.',
    );
  }

  saveToken(tokens);
  console.log('\nSuccess! Token saved. You can now run the MCP server.');
  console.log(
    'To run it where these files do not exist, such as a cloud environment, ' +
      'run `npm run print-env` and set the lines it prints as environment variables.',
  );
  process.exit(0);
}

/**
 * Start a local HTTP server on the redirect port and resolve with the OAuth
 * `code` query parameter once Google redirects back to /callback.
 */
function waitForAuthCode(): Promise<string> {
  return new Promise((resolvePromise, rejectPromise) => {
    const server = createServer((req, res) => {
      if (!req.url) {
        res.writeHead(400).end('Bad request');
        return;
      }

      const requestUrl = new URL(req.url, REDIRECT_URI);
      if (requestUrl.pathname !== '/callback') {
        res.writeHead(404).end('Not found');
        return;
      }

      const code = requestUrl.searchParams.get('code');
      const error = requestUrl.searchParams.get('error');

      if (error) {
        res.writeHead(400, { 'Content-Type': 'text/html' });
        res.end(`<h1>Authorization failed</h1><p>${error}</p>`);
        server.close();
        rejectPromise(new Error(`OAuth authorization failed: ${error}`));
        return;
      }

      if (!code) {
        res.writeHead(400, { 'Content-Type': 'text/html' });
        res.end('<h1>Missing authorization code</h1>');
        return;
      }

      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(
        '<h1>Authorization complete</h1>' +
          '<p>You can close this tab and return to the terminal.</p>',
      );
      server.close();
      resolvePromise(code);
    });

    server.on('error', rejectPromise);
    server.listen(REDIRECT_PORT, () => {
      console.log(`Listening for the OAuth callback on ${REDIRECT_URI}`);
    });
  });
}

main().catch((err: unknown) => {
  console.error(`\nSetup failed: ${(err as Error).message}`);
  process.exit(1);
});
