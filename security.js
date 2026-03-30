import crypto from 'crypto';
import 'dotenv/config';

const DEFAULT_SECRET = 'dev-only-secret-change-me';
const APP_SECRET = process.env.APP_SECRET || DEFAULT_SECRET;
const KEY = crypto.scryptSync(APP_SECRET, 'sales-copilot-app', 32);

export function randomId(size = 24) {
  return crypto.randomBytes(size).toString('hex');
}

export function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const derivedKey = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash: derivedKey };
}

export function verifyPassword(password, salt, expectedHash) {
  const derivedKey = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHash, 'hex');
  return derivedKey.length === expected.length && crypto.timingSafeEqual(derivedKey, expected);
}

export function encryptSecret(value) {
  if (!value) {
    return '';
  }

  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', KEY, iv);
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv.toString('hex'), tag.toString('hex'), encrypted.toString('hex')].join(':');
}

export function decryptSecret(payload) {
  if (!payload) {
    return '';
  }

  const [ivHex, tagHex, encryptedHex] = payload.split(':');
  const decipher = crypto.createDecipheriv('aes-256-gcm', KEY, Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(encryptedHex, 'hex')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}
