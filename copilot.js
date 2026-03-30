import { fetchNewLeadEmails } from './gmail.js';
import { isLead, runSalesAgent } from './agent.js';
import { getUserRuntimeContext, updateSeenMessageIds } from './accounts.js';

const POLL_INTERVAL_MS = 60_000;
const MAX_LOGS = 200;
const MAX_RUNS = 25;

const states = new Map();

function nowIso() {
  return new Date().toISOString();
}

function getOrCreateState(userId) {
  if (!states.has(userId)) {
    states.set(userId, {
      isPolling: false,
      isProcessing: false,
      lastRunAt: null,
      lastSuccessAt: null,
      lastError: null,
      pollIntervalMs: POLL_INTERVAL_MS,
      timer: null,
      logs: [],
      runs: [],
    });
  }

  return states.get(userId);
}

function pushLog(userId, level, message) {
  const state = getOrCreateState(userId);
  const entry = {
    id: `${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
    timestamp: nowIso(),
    level,
    message,
  };

  state.logs.unshift(entry);
  if (state.logs.length > MAX_LOGS) {
    state.logs.length = MAX_LOGS;
  }

  const consoleMethod =
    level === 'error' ? console.error : level === 'warn' ? console.warn : console.log;
  consoleMethod(`[${entry.timestamp}] ${message}`);
}

function recordRun(userId, run) {
  const state = getOrCreateState(userId);
  state.runs.unshift(run);
  if (state.runs.length > MAX_RUNS) {
    state.runs.length = MAX_RUNS;
  }
}

export function getCopilotState(userId) {
  const state = getOrCreateState(userId);
  return {
    isPolling: state.isPolling,
    isProcessing: state.isProcessing,
    lastRunAt: state.lastRunAt,
    lastSuccessAt: state.lastSuccessAt,
    lastError: state.lastError,
    pollIntervalMs: state.pollIntervalMs,
    logs: state.logs,
    runs: state.runs,
  };
}

function validateRuntimeConfig(runtimeConfig) {
  if (!runtimeConfig.groqApiKey) {
    throw new Error('Missing Groq API key.');
  }
  if (!runtimeConfig.notionToken || !runtimeConfig.notionDbId) {
    throw new Error('Missing Notion token or database ID.');
  }
  if (
    !runtimeConfig.gmailClientId ||
    !runtimeConfig.gmailClientSecret ||
    !runtimeConfig.gmailRedirectUri ||
    !runtimeConfig.gmailRefreshToken
  ) {
    throw new Error('Missing Gmail OAuth credentials or refresh token.');
  }
}

export async function processMail(userId) {
  const state = getOrCreateState(userId);
  if (state.isProcessing) {
    pushLog(userId, 'warn', 'A mail check is already running. Skipping duplicate trigger.');
    return null;
  }

  const { runtimeConfig } = await getUserRuntimeContext(userId);
  validateRuntimeConfig(runtimeConfig);

  state.isProcessing = true;
  state.lastRunAt = nowIso();
  state.lastError = null;

  const run = {
    id: `${Date.now()}`,
    startedAt: state.lastRunAt,
    finishedAt: null,
    status: 'running',
    summary: {
      checked: 0,
      leads: 0,
      skipped: 0,
      errors: 0,
    },
    emails: [],
  };

  pushLog(userId, 'info', 'Checking inbox for new unread emails.');

  try {
    const { emails, seenMessageIds } = await fetchNewLeadEmails(
      runtimeConfig,
      runtimeConfig.seenMessageIds
    );
    await updateSeenMessageIds(userId, seenMessageIds);
    run.summary.checked = emails.length;

    if (emails.length === 0) {
      pushLog(userId, 'info', 'No new emails found.');
    } else {
      pushLog(userId, 'info', `Found ${emails.length} new email(s).`);
    }

    for (const email of emails) {
      const item = {
        id: email.id,
        from: email.from,
        subject: email.subject,
        classification: 'pending',
        status: 'pending',
        notionUrl: null,
        draftId: null,
        error: null,
      };
      run.emails.push(item);

      try {
        pushLog(userId, 'info', `Classifying "${email.subject}" from ${email.from}.`);

        const lead = await isLead(email, runtimeConfig);
        item.classification = lead ? 'lead' : 'not_lead';

        if (!lead) {
          item.status = 'skipped';
          run.summary.skipped += 1;
          pushLog(userId, 'info', `Skipped non-lead email from ${email.from}.`);
          continue;
        }

        run.summary.leads += 1;
        pushLog(userId, 'info', `Lead detected for ${email.from}. Running sales agent.`);

        const result = await runSalesAgent(email, runtimeConfig);
        item.status = 'completed';
        item.notionUrl = result.notionUrl;
        item.draftId = result.draftId;

        pushLog(
          userId,
          'info',
          `Completed lead workflow for ${email.from}${result.notionUrl ? ` | Notion: ${result.notionUrl}` : ''}${result.draftId ? ` | Draft: ${result.draftId}` : ''}.`
        );
      } catch (err) {
        item.status = 'error';
        item.error = err.message;
        run.summary.errors += 1;
        pushLog(userId, 'error', `Failed processing email ${email.id}: ${err.message}`);
      }
    }

    run.status = run.summary.errors > 0 ? 'completed_with_errors' : 'completed';
    state.lastSuccessAt = nowIso();
    return run;
  } catch (err) {
    run.status = 'failed';
    run.summary.errors += 1;
    state.lastError = err.message;
    pushLog(userId, 'error', `Inbox check failed: ${err.message}`);
    return run;
  } finally {
    run.finishedAt = nowIso();
    recordRun(userId, run);
    state.isProcessing = false;
  }
}

export function startPolling(userId) {
  const state = getOrCreateState(userId);
  if (state.isPolling) {
    return;
  }

  state.isPolling = true;
  state.timer = setInterval(() => {
    processMail(userId).catch((err) => {
      state.lastError = err.message;
      pushLog(userId, 'error', `Polling run crashed: ${err.message}`);
    });
  }, state.pollIntervalMs);

  pushLog(userId, 'info', `Auto-polling started. Interval: ${state.pollIntervalMs / 1000}s.`);
}

export function stopPolling(userId) {
  const state = getOrCreateState(userId);
  if (state.timer) {
    clearInterval(state.timer);
    state.timer = null;
  }

  if (state.isPolling) {
    pushLog(userId, 'info', 'Auto-polling stopped.');
  }

  state.isPolling = false;
}

export async function startWithInitialRun(userId) {
  startPolling(userId);
  return processMail(userId);
}
