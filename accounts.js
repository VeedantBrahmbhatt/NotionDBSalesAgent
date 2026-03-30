import { mkdir, readFile, writeFile } from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import { decryptSecret, encryptSecret, hashPassword, randomId, verifyPassword } from './security.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const dataDir = path.join(__dirname, 'data');
const usersPath = path.join(dataDir, 'users.json');

const EMPTY_DB = { users: [] };

function normalizeDb(db) {
  if (!db || typeof db !== 'object' || Array.isArray(db)) {
    return { ...EMPTY_DB };
  }

  return {
    users: Array.isArray(db.users) ? db.users : [],
  };
}

async function ensureDb() {
  await mkdir(dataDir, { recursive: true });
  try {
    await readFile(usersPath, 'utf8');
  } catch {
    await writeFile(usersPath, JSON.stringify(EMPTY_DB, null, 2));
  }
}

async function readDb() {
  await ensureDb();
  const raw = await readFile(usersPath, 'utf8');
  return normalizeDb(JSON.parse(raw));
}

async function writeDb(db) {
  await ensureDb();
  await writeFile(usersPath, JSON.stringify(normalizeDb(db), null, 2));
}

function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

function publicCredentials(credentials = {}) {
  return {
    groqApiKey: Boolean(credentials.groqApiKey),
    notionToken: Boolean(credentials.notionToken),
    notionDbId: Boolean(credentials.notionDbId),
    gmailClientId: Boolean(credentials.gmailClientId),
    gmailClientSecret: Boolean(credentials.gmailClientSecret),
    gmailRedirectUri: Boolean(credentials.gmailRedirectUri),
    gmailRefreshToken: Boolean(credentials.gmailRefreshToken),
  };
}

function toPublicUser(user) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    createdAt: user.createdAt,
    credentialsStatus: publicCredentials(user.credentials),
  };
}

export async function getUserSettings(userId) {
  const db = await readDb();
  const user = db.users.find((entry) => entry.id === userId);
  if (!user) {
    throw new Error('User not found.');
  }

  const credentials = user.credentials || {};
  return {
    user: toPublicUser(user),
    settings: {
      notionDbId: credentials.notionDbId || '',
      gmailClientId: credentials.gmailClientId || '',
      gmailRedirectUri: credentials.gmailRedirectUri || '',
      hasGroqApiKey: Boolean(credentials.groqApiKey),
      hasNotionToken: Boolean(credentials.notionToken),
      hasGmailClientSecret: Boolean(credentials.gmailClientSecret),
      hasGmailRefreshToken: Boolean(credentials.gmailRefreshToken),
    },
  };
}

export async function createUser({ name, email, password }) {
  const normalizedEmail = normalizeEmail(email);
  if (!normalizedEmail || !password || password.length < 8) {
    throw new Error('Name, email, and a password with at least 8 characters are required.');
  }

  const db = await readDb();
  if (db.users.some((user) => user.email === normalizedEmail)) {
    throw new Error('An account with that email already exists.');
  }

  const passwordInfo = hashPassword(password);
  const user = {
    id: randomId(16),
    name: String(name || '').trim() || normalizedEmail.split('@')[0],
    email: normalizedEmail,
    passwordSalt: passwordInfo.salt,
    passwordHash: passwordInfo.hash,
    createdAt: new Date().toISOString(),
    credentials: {},
    seenMessageIds: [],
  };

  db.users.push(user);
  await writeDb(db);
  return toPublicUser(user);
}

export async function authenticateUser({ email, password }) {
  const normalizedEmail = normalizeEmail(email);
  const db = await readDb();
  const user = db.users.find((entry) => entry.email === normalizedEmail);
  if (!user || !verifyPassword(password, user.passwordSalt, user.passwordHash)) {
    throw new Error('Invalid email or password.');
  }

  return toPublicUser(user);
}

export async function getPublicUserById(userId) {
  const db = await readDb();
  const user = db.users.find((entry) => entry.id === userId);
  return user ? toPublicUser(user) : null;
}

export async function getPublicUserByEmail(email) {
  const db = await readDb();
  const user = db.users.find((entry) => entry.email === normalizeEmail(email));
  return user ? toPublicUser(user) : null;
}

export async function updateUserCredentials(userId, credentials) {
  const db = await readDb();
  const user = db.users.find((entry) => entry.id === userId);
  if (!user) {
    throw new Error('User not found.');
  }

  const existing = user.credentials || {};
  user.credentials = {
    groqApiKey: credentials.groqApiKey ? encryptSecret(credentials.groqApiKey.trim()) : (existing.groqApiKey || ''),
    notionToken: credentials.notionToken ? encryptSecret(credentials.notionToken.trim()) : (existing.notionToken || ''),
    notionDbId: String(credentials.notionDbId || '').trim() || existing.notionDbId || '',
    gmailClientId: String(credentials.gmailClientId || '').trim() || existing.gmailClientId || '',
    gmailClientSecret: credentials.gmailClientSecret
      ? encryptSecret(credentials.gmailClientSecret.trim())
      : (existing.gmailClientSecret || ''),
    gmailRedirectUri: String(credentials.gmailRedirectUri || '').trim() || existing.gmailRedirectUri || '',
    gmailRefreshToken: credentials.gmailRefreshToken
      ? encryptSecret(credentials.gmailRefreshToken.trim())
      : (existing.gmailRefreshToken || ''),
  };

  await writeDb(db);
  return toPublicUser(user);
}

export async function saveUserRefreshToken(userId, refreshToken) {
  const db = await readDb();
  const user = db.users.find((entry) => entry.id === userId);
  if (!user) {
    throw new Error('User not found.');
  }

  user.credentials = user.credentials || {};
  user.credentials.gmailRefreshToken = refreshToken ? encryptSecret(refreshToken) : '';
  await writeDb(db);
  return toPublicUser(user);
}

export async function getUserRuntimeContext(userId) {
  const db = await readDb();
  const user = db.users.find((entry) => entry.id === userId);
  if (!user) {
    throw new Error('User not found.');
  }

  const credentials = user.credentials || {};
  return {
    user: toPublicUser(user),
    runtimeConfig: {
      groqApiKey: decryptSecret(credentials.groqApiKey),
      notionToken: decryptSecret(credentials.notionToken),
      notionDbId: credentials.notionDbId || '',
      gmailClientId: credentials.gmailClientId || '',
      gmailClientSecret: decryptSecret(credentials.gmailClientSecret),
      gmailRedirectUri: credentials.gmailRedirectUri || '',
      gmailRefreshToken: decryptSecret(credentials.gmailRefreshToken),
      seenMessageIds: Array.isArray(user.seenMessageIds) ? user.seenMessageIds : [],
    },
  };
}

export async function updateSeenMessageIds(userId, seenMessageIds) {
  const db = await readDb();
  const user = db.users.find((entry) => entry.id === userId);
  if (!user) {
    throw new Error('User not found.');
  }

  user.seenMessageIds = [...new Set(seenMessageIds || [])];
  await writeDb(db);
}
