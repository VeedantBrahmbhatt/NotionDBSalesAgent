import { google } from 'googleapis';

function getAuthClient(config) {
  const {
    gmailClientId,
    gmailClientSecret,
    gmailRedirectUri,
    gmailRefreshToken,
  } = config;

  if (!gmailClientId || !gmailClientSecret || !gmailRedirectUri || !gmailRefreshToken) {
    throw new Error('Gmail credentials are incomplete. Add client ID, client secret, redirect URI, and refresh token.');
  }

  const auth = new google.auth.OAuth2(
    gmailClientId,
    gmailClientSecret,
    gmailRedirectUri
  );
  auth.setCredentials({ refresh_token: gmailRefreshToken });
  return auth;
}

export function getGmailClient(config) {
  return google.gmail({ version: 'v1', auth: getAuthClient(config) });
}

/**
 * Fetch unread inbox messages not yet processed.
 */
export async function fetchNewLeadEmails(config, seenMessageIds = []) {
  const gmail = getGmailClient(config);
  const seen = new Set(seenMessageIds);

  const res = await gmail.users.messages.list({
    userId: 'me',
    q: 'in:inbox is:unread',
    maxResults: 10,
  });

  const messages = res.data.messages || [];
  const newMessages = messages.filter((m) => !seen.has(m.id));

  const emails = [];
  for (const msg of newMessages) {
    const full = await gmail.users.messages.get({
      userId: 'me',
      id: msg.id,
      format: 'full',
    });

    const headers = full.data.payload.headers;
    const subject = headers.find((h) => h.name === 'Subject')?.value || '';
    const from = headers.find((h) => h.name === 'From')?.value || '';
    const body = extractBody(full.data.payload);

    emails.push({ id: msg.id, from, subject, body });
    seen.add(msg.id);
  }

  return {
    emails,
    seenMessageIds: [...seen],
  };
}

/**
 * Create a Gmail draft reply.
 */
export async function createGmailDraft(config, { to, subject, body }) {
  const gmail = getGmailClient(config);
  const raw = makeRawEmail({ to, subject, body });

  const draft = await gmail.users.drafts.create({
    userId: 'me',
    requestBody: {
      message: { raw },
    },
  });

  return draft.data.id;
}

function makeRawEmail({ to, subject, body }) {
  const msg = [
    `To: ${to}`,
    `Subject: Re: ${subject}`,
    'Content-Type: text/plain; charset=utf-8',
    'MIME-Version: 1.0',
    '',
    body,
  ].join('\n');

  return Buffer.from(msg).toString('base64url');
}

function extractBody(payload) {
  if (payload.body?.data) {
    return Buffer.from(payload.body.data, 'base64').toString('utf-8');
  }
  if (payload.parts) {
    for (const part of payload.parts) {
      if (part.mimeType === 'text/plain' && part.body?.data) {
        return Buffer.from(part.body.data, 'base64').toString('utf-8');
      }
    }
  }
  return '';
}
