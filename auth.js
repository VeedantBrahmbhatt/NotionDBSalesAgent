/**
 * Run once to get your Gmail refresh token.
 * Usage: npm run auth
 */

import { google } from 'googleapis';
import * as http from 'http';
import * as url from 'url';
import * as fs from 'fs';
import 'dotenv/config';

const { GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, GMAIL_REDIRECT_URI, PORT } = process.env;

const PORT_NUM = PORT || 5000;

const oauth2Client = new google.auth.OAuth2(
  GMAIL_CLIENT_ID,
  GMAIL_CLIENT_SECRET,
  GMAIL_REDIRECT_URI
);

const SCOPES = [
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.compose',
];

const authUrl = oauth2Client.generateAuthUrl({
  access_type: 'offline',
  scope: SCOPES,
  prompt: 'consent',
});

console.log('\n──────────────────────────────────────────────');
console.log('Open this URL in your browser to authorize Gmail:');
console.log('\n' + authUrl + '\n');
console.log('──────────────────────────────────────────────\n');

// Spin up a temporary local server to catch the OAuth redirect
const server = http.createServer(async (req, res) => {
  const reqUrl = new url.URL(req.url, `http://localhost:${PORT_NUM}`);
  const code = reqUrl.searchParams.get('code');

  console.log(`  → Incoming request: ${req.url}`);

  if (!code) {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end('<h2>No code found — make sure your redirect URI in Google Console and .env match exactly.</h2>');
    return;
  }

  try {
    const { tokens } = await oauth2Client.getToken(code);

    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end('<h2>✅ Auth successful! Check your terminal for the refresh token.</h2>');

    console.log('\n✅ Your refresh token:');
    console.log(tokens.refresh_token);
    console.log('\nAdd this to your .env as GMAIL_REFRESH_TOKEN=<token above>\n');

    // Also save to token.json as backup
    fs.writeFileSync('token.json', JSON.stringify(tokens, null, 2));
    console.log('Also saved to token.json\n');

    server.close();
  } catch (err) {
    console.error('❌ Token exchange failed:', err.message);
    res.writeHead(500);
    res.end('Token exchange failed — check your terminal.');
  }
});

server.listen(PORT_NUM, () => {
  console.log(`Waiting for OAuth redirect on http://localhost:${PORT_NUM} ...\n`);
});