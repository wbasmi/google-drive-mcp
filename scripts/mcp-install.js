#!/usr/bin/env node

import { execSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

const TOKEN_PATH = join(homedir(), '.google-drive-mcp', 'token.json');
const SETTINGS_PATH = join(homedir(), '.claude', 'settings.json');
const DIST_PATH = join(process.cwd(), 'dist', 'index.js');

console.log('Building...');
execSync('npm run build', { stdio: 'inherit' });

if (!existsSync(TOKEN_PATH)) {
  console.error(`Token not found at ${TOKEN_PATH}. Run 'npm run setup-auth' first.`);
  process.exit(1);
}

mkdirSync(dirname(SETTINGS_PATH), { recursive: true });

const settings = existsSync(SETTINGS_PATH)
  ? JSON.parse(readFileSync(SETTINGS_PATH, 'utf-8'))
  : {};

settings.mcpServers ??= {};
settings.mcpServers['google-drive'] = {
  command: 'node',
  args: [DIST_PATH],
  model: 'claude-opus-4-8',
};

writeFileSync(SETTINGS_PATH, JSON.stringify(settings, null, 2) + '\n');

console.log(`google-drive MCP server registered in ${SETTINGS_PATH}`);
console.log(`  command: node ${DIST_PATH}`);
