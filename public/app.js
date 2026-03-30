const authView = document.querySelector('#auth-view');
const appView = document.querySelector('#app-view');
const flashBanner = document.querySelector('#flash-banner');
const sessionBar = document.querySelector('#session-bar');
const userName = document.querySelector('#user-name');
const userEmail = document.querySelector('#user-email');
const signupForm = document.querySelector('#signup-form');
const loginForm = document.querySelector('#login-form');
const logoutButton = document.querySelector('#logout-button');
const credentialsForm = document.querySelector('#credentials-form');
const connectGmailButton = document.querySelector('#connect-gmail');
const saveCredentialsButton = document.querySelector('#save-credentials');
const runNowButton = document.querySelector('#run-now');
const togglePollingButton = document.querySelector('#toggle-polling');
const pollingStatus = document.querySelector('#polling-status');
const processingStatus = document.querySelector('#processing-status');
const lastRun = document.querySelector('#last-run');
const lastSuccess = document.querySelector('#last-success');
const runSummary = document.querySelector('#run-summary');
const runsContainer = document.querySelector('#runs');
const logsContainer = document.querySelector('#logs');
const credentialsSummary = document.querySelector('#credentials-summary');
const runTemplate = document.querySelector('#run-template');
const page = document.body.dataset.page || 'home';
const notionDbIdInput = document.querySelector('#notion-db-id');
const gmailClientIdInput = document.querySelector('#gmail-client-id');
const gmailRedirectUriInput = document.querySelector('#gmail-redirect-uri');

let currentUser = null;
let refreshHandle = null;

async function request(path, options = {}) {
  const response = await fetch(path, {
    method: options.method || 'GET',
    headers: { 'Content-Type': 'application/json' },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });

  const data = await response.json().catch(() => ({ error: 'Request failed' }));
  if (!response.ok) {
    throw new Error(data.error || 'Request failed');
  }

  return data;
}

function formDataToObject(form) {
  return Object.fromEntries(new FormData(form).entries());
}

function formatTime(value) {
  return value ? new Date(value).toLocaleString() : 'Never';
}

function statusBadge(label, tone = '') {
  return `<span class="badge ${tone}">${label}</span>`;
}

function toneForStatus(status) {
  if (status === 'completed' || status === 'lead' || status === true) {
    return 'success';
  }
  if (status === 'completed_with_errors' || status === 'not_lead' || status === 'skipped') {
    return 'warn';
  }
  if (status === 'failed' || status === 'error') {
    return 'error';
  }
  return '';
}

function showBanner(message, tone = '') {
  flashBanner.textContent = message;
  flashBanner.className = `flash-banner${tone ? ` ${tone}` : ''}`;
}

function clearBanner() {
  flashBanner.className = 'flash-banner hidden';
  flashBanner.textContent = '';
}

function renderCredentialSummary(status = {}) {
  const items = [
    ['Groq', status.groqApiKey],
    ['Notion Token', status.notionToken],
    ['Notion DB', status.notionDbId],
    ['Gmail Client ID', status.gmailClientId],
    ['Gmail Secret', status.gmailClientSecret],
    ['Gmail Redirect', status.gmailRedirectUri],
    ['Gmail Refresh', status.gmailRefreshToken],
  ];

  credentialsSummary.innerHTML = items
    .map(([label, value]) => statusBadge(label, value ? 'success' : 'warn'))
    .join('');
}

function renderRuns(runs = []) {
  if (!runs.length) {
    runsContainer.className = 'run-list empty';
    runsContainer.textContent = 'Waiting for the first sync.';
    runSummary.textContent = 'No data yet.';
    return;
  }

  runsContainer.className = 'run-list';
  runsContainer.innerHTML = '';
  const latest = runs[0];
  runSummary.textContent = `${latest.summary.checked} checked, ${latest.summary.leads} leads, ${latest.summary.skipped} skipped, ${latest.summary.errors} errors.`;

  for (const run of runs) {
    const fragment = runTemplate.content.cloneNode(true);
    fragment.querySelector('.run-time').textContent = formatTime(run.startedAt);
    fragment.querySelector('.run-status').innerHTML = statusBadge(
      run.status.replaceAll('_', ' '),
      toneForStatus(run.status)
    );
    fragment.querySelector('.run-stats').textContent =
      `${run.summary.checked} checked • ${run.summary.leads} leads • ${run.summary.errors} errors`;

    const emailList = fragment.querySelector('.email-list');
    if (!run.emails.length) {
      emailList.innerHTML = '<p class="email-meta">No new emails in this run.</p>';
    } else {
      for (const email of run.emails) {
        const div = document.createElement('div');
        div.className = 'email-item';
        const links = [];
        if (email.notionUrl) {
          links.push(`<a href="${email.notionUrl}" target="_blank" rel="noreferrer">Open Notion</a>`);
        }
        if (email.draftId) {
          links.push(`<span>Draft ID: ${email.draftId}</span>`);
        }

        div.innerHTML = `
          <p class="email-subject">${email.subject || '(No subject)'}</p>
          <p class="email-meta">${email.from}</p>
          <p class="email-meta">
            ${statusBadge(email.classification.replaceAll('_', ' '), toneForStatus(email.classification))}
            ${statusBadge(email.status.replaceAll('_', ' '), toneForStatus(email.status))}
          </p>
          ${email.error ? `<p class="email-meta">Error: ${email.error}</p>` : ''}
          ${links.length ? `<p class="link-row">${links.join('')}</p>` : ''}
        `;
        emailList.appendChild(div);
      }
    }

    runsContainer.appendChild(fragment);
  }
}

function renderLogs(logs = []) {
  if (!logs.length) {
    logsContainer.className = 'log-list empty';
    logsContainer.textContent = 'No activity recorded yet.';
    return;
  }

  logsContainer.className = 'log-list';
  logsContainer.innerHTML = logs
    .map(
      (log) => `
        <div class="log-entry">
          <strong>${formatTime(log.timestamp)}</strong>
          <div>${log.message}</div>
        </div>
      `
    )
    .join('');
}

function renderState(state) {
  if (!state) {
    if (pollingStatus) {
      pollingStatus.textContent = '-';
      processingStatus.textContent = '-';
      lastRun.textContent = '-';
      lastSuccess.textContent = '-';
      renderRuns([]);
      renderLogs([]);
    }
    return;
  }

  if (!pollingStatus) {
    return;
  }

  pollingStatus.innerHTML = state.isPolling
    ? statusBadge('Running', 'success')
    : statusBadge('Paused', 'warn');
  processingStatus.innerHTML = state.isProcessing
    ? statusBadge('Processing', 'warn')
    : statusBadge('Idle', '');
  lastRun.textContent = formatTime(state.lastRunAt);
  lastSuccess.textContent = formatTime(state.lastSuccessAt);
  togglePollingButton.textContent = state.isPolling ? 'Pause Polling' : 'Resume Polling';
  runNowButton.disabled = state.isProcessing;
  togglePollingButton.disabled = state.isProcessing;
  renderRuns(state.runs);
  renderLogs(state.logs);
}

function renderUser(user, state) {
  currentUser = user;

  if (!user) {
    if (page === 'settings') {
      window.location.href = '/';
      return;
    }
    authView?.classList.remove('hidden');
    appView?.classList.add('hidden');
    sessionBar?.classList.add('hidden');
    clearInterval(refreshHandle);
    refreshHandle = null;
    renderState(null);
    return;
  }

  authView?.classList.add('hidden');
  appView?.classList.remove('hidden');
  sessionBar?.classList.remove('hidden');
  if (userName) {
    userName.textContent = user.name;
    userEmail.textContent = user.email;
  }
  if (credentialsSummary) {
    renderCredentialSummary(user.credentialsStatus);
  }
  renderState(state);

  if (!refreshHandle) {
    refreshHandle = setInterval(refreshState, 5000);
  }
}

async function refreshSession() {
  const result = await request('/api/me');
  renderUser(result.user, result.state);
}

async function refreshSettings() {
  if (!currentUser || page !== 'settings') {
    return;
  }

  const result = await request('/api/settings');
  renderCredentialSummary(result.user.credentialsStatus);

  if (notionDbIdInput) {
    notionDbIdInput.value = result.settings.notionDbId || '';
  }
  if (gmailClientIdInput) {
    gmailClientIdInput.value = result.settings.gmailClientId || '';
  }
  if (gmailRedirectUriInput) {
    gmailRedirectUriInput.value = result.settings.gmailRedirectUri || '';
  }
}

async function refreshState() {
  if (!currentUser) {
    return;
  }

  try {
    const state = await request('/api/status');
    renderState(state);
  } catch (error) {
    if (error.message.includes('Authentication')) {
      await refreshSession();
      return;
    }
    showBanner(error.message, 'error');
  }
}

signupForm?.addEventListener('submit', async (event) => {
  event.preventDefault();
  clearBanner();
  try {
    const result = await request('/api/auth/signup', {
      method: 'POST',
      body: formDataToObject(signupForm),
    });
    signupForm.reset();
    renderUser(result.user, result.state);
    showBanner('Account created. Open Settings to save your credentials.', 'success');
  } catch (error) {
    showBanner(error.message, 'error');
  }
});

loginForm?.addEventListener('submit', async (event) => {
  event.preventDefault();
  clearBanner();
  try {
    const result = await request('/api/auth/login', {
      method: 'POST',
      body: formDataToObject(loginForm),
    });
    loginForm.reset();
    renderUser(result.user, result.state);
  } catch (error) {
    showBanner(error.message, 'error');
  }
});

logoutButton?.addEventListener('click', async () => {
  await request('/api/auth/logout', { method: 'POST' });
  currentUser = null;
  clearBanner();
  renderUser(null, null);
});

credentialsForm?.addEventListener('submit', async (event) => {
  event.preventDefault();
  clearBanner();
  saveCredentialsButton.disabled = true;
  try {
    const result = await request('/api/settings/credentials', {
      method: 'POST',
      body: formDataToObject(credentialsForm),
    });
    credentialsForm.reset();
    renderUser(result.user, result.state);
    await refreshSettings();
    showBanner('Credentials saved for this account.', 'success');
  } catch (error) {
    showBanner(error.message, 'error');
  } finally {
    saveCredentialsButton.disabled = false;
  }
});

connectGmailButton?.addEventListener('click', async () => {
  clearBanner();
  try {
    const result = await request('/api/gmail/oauth/start', { method: 'POST' });
    window.location.href = result.url;
  } catch (error) {
    showBanner(error.message, 'error');
  }
});

runNowButton?.addEventListener('click', async () => {
  clearBanner();
  runNowButton.disabled = true;
  try {
    const result = await request('/api/run', { method: 'POST' });
    renderState(result.state);
  } catch (error) {
    showBanner(error.message, 'error');
  } finally {
    runNowButton.disabled = false;
  }
});

togglePollingButton?.addEventListener('click', async () => {
  clearBanner();
  try {
    const route = togglePollingButton.textContent.includes('Pause')
      ? '/api/polling/stop'
      : '/api/polling/start';
    const result = await request(route, { method: 'POST' });
    renderState(result.state);
  } catch (error) {
    showBanner(error.message, 'error');
  }
});

function handleOauthBanner() {
  const params = new URLSearchParams(window.location.search);
  const gmail = params.get('gmail');
  if (!gmail) {
    return;
  }

  const messages = {
    connected: ['Gmail OAuth connected. Your refresh token is now stored for this account.', 'success'],
    'missing-session': ['OAuth callback returned without an active session.', 'error'],
    'invalid-state': ['OAuth callback state did not match the current login session.', 'error'],
    'missing-refresh-token': ['Google did not return a refresh token. Re-run OAuth with consent enabled.', 'error'],
    'oauth-error': ['Google token exchange failed. Recheck your client credentials and redirect URI.', 'error'],
  };

  const [message, tone] = messages[gmail] || ['Gmail OAuth status updated.', ''];
  showBanner(message, tone);
  window.history.replaceState({}, '', '/');
}

await refreshSession();
await refreshSettings();
handleOauthBanner();
