import http from 'http';
import { readFile } from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import { google } from 'googleapis';
import 'dotenv/config';
import {
  authenticateUser,
  createUser,
  getPublicUserById,
  getUserSettings,
  getUserRuntimeContext,
  saveUserRefreshToken,
  updateUserCredentials,
} from './accounts.js';
import { getCopilotState, processMail, startPolling, stopPolling } from './copilot.js';
import { randomId } from './security.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const publicDir = path.join(__dirname, 'public');
const PORT = Number(process.env.UI_PORT || 3000);
const SESSION_COOKIE = 'sales_copilot_session';
const GMAIL_SCOPES = [
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.compose',
];

const sessions = new Map();

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

function sendJson(res, statusCode, payload, headers = {}) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(JSON.stringify(payload));
}

function sendRedirect(res, location) {
  res.writeHead(302, { Location: location });
  res.end();
}

function parseCookies(req) {
  const header = req.headers.cookie || '';
  const cookies = {};
  for (const pair of header.split(';')) {
    const [rawKey, ...rest] = pair.trim().split('=');
    if (!rawKey) {
      continue;
    }
    cookies[rawKey] = decodeURIComponent(rest.join('='));
  }
  return cookies;
}

function getSession(req) {
  const cookies = parseCookies(req);
  const token = cookies[SESSION_COOKIE];
  if (!token || !sessions.has(token)) {
    return null;
  }
  return { token, ...sessions.get(token) };
}

function createSession(userId) {
  const token = randomId(24);
  sessions.set(token, { userId, pendingOauthState: null });
  return token;
}

function destroySession(token) {
  if (token) {
    sessions.delete(token);
  }
}

function sessionCookie(token) {
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax`;
}

function clearSessionCookie() {
  return `${SESSION_COOKIE}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`;
}

async function readJsonBody(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(chunk);
  }

  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw) {
    return {};
  }

  try {
    return JSON.parse(raw);
  } catch {
    throw new Error('Invalid JSON body.');
  }
}

async function serveStatic(req, res, pathname) {
  const safePath = pathname === '/' ? '/index.html' : pathname;
  const filePath = path.join(publicDir, safePath);

  if (!filePath.startsWith(publicDir)) {
    sendJson(res, 403, { error: 'Forbidden' });
    return;
  }

  try {
    const body = await readFile(filePath);
    const ext = path.extname(filePath);
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    });
    res.end(body);
  } catch {
    sendJson(res, 404, { error: 'Not found' });
  }
}

async function requireUser(req, res) {
  const session = getSession(req);
  if (!session) {
    sendJson(res, 401, { error: 'Authentication required.' });
    return null;
  }

  const user = await getPublicUserById(session.userId);
  if (!user) {
    destroySession(session.token);
    sendJson(res, 401, { error: 'Session expired.' }, { 'Set-Cookie': clearSessionCookie() });
    return null;
  }

  return { session, user };
}

async function handleAuthSignup(req, res) {
  const body = await readJsonBody(req);
  const user = await createUser(body);
  const token = createSession(user.id);
  sendJson(
    res,
    201,
    { ok: true, user, state: getCopilotState(user.id) },
    { 'Set-Cookie': sessionCookie(token) }
  );
}

async function handleAuthLogin(req, res) {
  const body = await readJsonBody(req);
  const user = await authenticateUser(body);
  const token = createSession(user.id);
  sendJson(
    res,
    200,
    { ok: true, user, state: getCopilotState(user.id) },
    { 'Set-Cookie': sessionCookie(token) }
  );
}

async function handleMe(req, res) {
  const session = getSession(req);
  if (!session) {
    sendJson(res, 200, { user: null, state: null });
    return;
  }

  const user = await getPublicUserById(session.userId);
  if (!user) {
    destroySession(session.token);
    sendJson(res, 200, { user: null, state: null }, { 'Set-Cookie': clearSessionCookie() });
    return;
  }

  sendJson(res, 200, { user, state: getCopilotState(user.id) });
}

async function handleCredentialSave(req, res, auth) {
  const body = await readJsonBody(req);
  const user = await updateUserCredentials(auth.user.id, body);
  sendJson(res, 200, { ok: true, user, state: getCopilotState(auth.user.id) });
}

async function handleGmailOauthStart(req, res, auth) {
  const { runtimeConfig } = await getUserRuntimeContext(auth.user.id);
  if (!runtimeConfig.gmailClientId || !runtimeConfig.gmailClientSecret || !runtimeConfig.gmailRedirectUri) {
    sendJson(res, 400, {
      error: 'Save Gmail client ID, client secret, and redirect URI before starting OAuth.',
    });
    return;
  }

  const oauthState = randomId(12);
  sessions.set(auth.session.token, {
    userId: auth.user.id,
    pendingOauthState: oauthState,
  });

  const client = new google.auth.OAuth2(
    runtimeConfig.gmailClientId,
    runtimeConfig.gmailClientSecret,
    runtimeConfig.gmailRedirectUri
  );

  const url = client.generateAuthUrl({
    access_type: 'offline',
    scope: GMAIL_SCOPES,
    prompt: 'consent',
    state: oauthState,
  });

  sendJson(res, 200, { ok: true, url });
}

async function handleGmailOauthCallback(req, res, url) {
  const session = getSession(req);
  if (!session) {
    sendRedirect(res, '/?gmail=missing-session');
    return;
  }

  const state = url.searchParams.get('state');
  const code = url.searchParams.get('code');
  if (!state || !code || state !== session.pendingOauthState) {
    sendRedirect(res, '/?gmail=invalid-state');
    return;
  }

  try {
    const { runtimeConfig } = await getUserRuntimeContext(session.userId);
    const client = new google.auth.OAuth2(
      runtimeConfig.gmailClientId,
      runtimeConfig.gmailClientSecret,
      runtimeConfig.gmailRedirectUri
    );
    const { tokens } = await client.getToken(code);

    if (!tokens.refresh_token) {
      sendRedirect(res, '/?gmail=missing-refresh-token');
      return;
    }

    await saveUserRefreshToken(session.userId, tokens.refresh_token);
    sessions.set(session.token, { userId: session.userId, pendingOauthState: null });
    sendRedirect(res, '/?gmail=connected');
  } catch {
    sendRedirect(res, '/?gmail=oauth-error');
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

  try {
    if (req.method === 'GET' && url.pathname === '/api/me') {
      await handleMe(req, res);
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/auth/signup') {
      await handleAuthSignup(req, res);
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/auth/login') {
      await handleAuthLogin(req, res);
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/auth/logout') {
      const session = getSession(req);
      destroySession(session?.token);
      sendJson(res, 200, { ok: true }, { 'Set-Cookie': clearSessionCookie() });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/status') {
      const auth = await requireUser(req, res);
      if (!auth) {
        return;
      }
      sendJson(res, 200, getCopilotState(auth.user.id));
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/settings/credentials') {
      const auth = await requireUser(req, res);
      if (!auth) {
        return;
      }
      await handleCredentialSave(req, res, auth);
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/settings') {
      const auth = await requireUser(req, res);
      if (!auth) {
        return;
      }
      sendJson(res, 200, await getUserSettings(auth.user.id));
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/gmail/oauth/start') {
      const auth = await requireUser(req, res);
      if (!auth) {
        return;
      }
      await handleGmailOauthStart(req, res, auth);
      return;
    }

    if (req.method === 'GET' && url.pathname === '/oauth/google/callback') {
      await handleGmailOauthCallback(req, res, url);
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/run') {
      const auth = await requireUser(req, res);
      if (!auth) {
        return;
      }

      const run = await processMail(auth.user.id);
      sendJson(res, 200, { ok: true, run, state: getCopilotState(auth.user.id) });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/polling/start') {
      const auth = await requireUser(req, res);
      if (!auth) {
        return;
      }

      startPolling(auth.user.id);
      sendJson(res, 200, { ok: true, state: getCopilotState(auth.user.id) });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/polling/stop') {
      const auth = await requireUser(req, res);
      if (!auth) {
        return;
      }

      stopPolling(auth.user.id);
      sendJson(res, 200, { ok: true, state: getCopilotState(auth.user.id) });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/health') {
      sendJson(res, 200, { ok: true });
      return;
    }

    if (req.method === 'GET') {
      await serveStatic(req, res, url.pathname);
      return;
    }

    sendJson(res, 405, { error: 'Method not allowed' });
  } catch (err) {
    sendJson(res, 500, { error: err.message || 'Unexpected server error.' });
  }
});

server.on('error', (err) => {
  console.error(`Failed to start UI server on port ${PORT}: ${err.message}`);
});

server.listen(PORT, () => {
  console.log(`Sales Co-Pilot UI available at http://localhost:${PORT}`);
});
