# AI Sales Co-Pilot

Gmail -> Groq Agent -> Notion CRM -> Gmail Draft

---

## Browser UI

The app now runs as a multi-user local web app instead of a single-account terminal script.

This implementation is a local prototype: users and encrypted credentials are stored in `data/users.json`. For production you would replace that with a real database, persistent sessions, and managed secret storage.

Start it with:

```bash
npm start
```

Then open:

```text
http://localhost:3000
```

If you want a different dashboard port, set `UI_PORT` in `.env`. This is separate from the OAuth callback port used by `auth.js`.

Set an app secret in `.env` before you create users:

```bash
APP_SECRET=replace-this-with-a-long-random-string
UI_PORT=3000
```

From the UI you can:
- sign up and log in with local accounts
- save user-specific Groq, Notion, and Gmail credentials
- connect Gmail OAuth for the logged-in user
- trigger an inbox check manually
- pause or resume background polling
- review recent runs, lead decisions, Notion links, and Gmail draft IDs
- watch activity logs without keeping a terminal open

If you still want a background worker for one specific stored account, run:

```bash
WORKER_USER_EMAIL=alex@example.com npm run start:worker
```

## Setup in VS Code

### 1. Prerequisites
Make sure you have these installed:
- [Node.js 20+](https://nodejs.org) — check with `node -v`
- [VS Code](https://code.visualstudio.com)

---

### 2. Clone / open the project
Open VS Code, then open the `sales-copilot` folder:
```
File → Open Folder → select sales-copilot
```

Open the integrated terminal:
```
Terminal → New Terminal  (or Ctrl+`)
```

---

### 3. Install dependencies
```bash
npm install
```

---

### 4. Get your Groq API key (free)
1. Go to https://console.groq.com
2. Sign up — no credit card needed
3. Click **API Keys** → **Create API Key**
4. Copy the key

---

### 5. Set up Notion integration (free)
1. Go to https://www.notion.so/my-integrations
2. Click **+ New Integration** → name it "Sales Copilot" → Submit
3. Copy the **Internal Integration Secret**
4. Create a new Notion database with these fields:
   - `Name` (Title)
   - `Company` (Text)
   - `Role` (Text)
   - `Email` (Email)
   - `Status` (Select: New, Contacted, Replied)
   - `Source` (Select: Inbound, Outbound)
5. Open the database page → click `...` top right → **Add connections** → select your integration
6. Copy the database ID from the URL:
   `https://notion.so/YOUR_DB_ID?v=...`

---

### 6. Set up Gmail API (free)
1. Go to https://console.cloud.google.com
2. Create a new project (e.g. "Sales Copilot")
3. Enable **Gmail API**: APIs & Services → Library → search Gmail API → Enable
4. Create credentials: APIs & Services → Credentials → Create Credentials → OAuth client ID
   - Application type: **Web application**
   - Name: Sales Copilot
   - Authorized redirect URI: `http://localhost:3000/oauth/google/callback`
5. Download the JSON → note the `client_id` and `client_secret`
6. Set up OAuth consent screen:
   - User type: External
   - Add your Gmail as a test user

---

### 7. Fill in your .env
The server now only needs app-level settings. User API keys are entered in the UI after signup.

Open `.env` and set:

```
APP_SECRET=replace-this-with-a-long-random-string
UI_PORT=3000
```

---

### 8. Create a user and save credentials
1. Run `npm start`
2. Open `http://localhost:3000`
3. Sign up or log in
4. Save these values in the settings form for that user:
   - Groq API key
   - Notion token
   - Notion database ID
   - Gmail client ID
   - Gmail client secret
   - Gmail redirect URI
5. Click **Connect Gmail** to complete OAuth and store the refresh token on that user account

---

### 9. Run the app
```bash
npm start
```

The app will:
- start the local dashboard on `http://localhost:3000`
- let each logged-in user run against their own inbox and API keys
- check that user inbox every 60 seconds when polling is enabled
- classify each new email as a lead or not
- for leads, create a Notion page and a Gmail draft in that user workspace

---

## Project structure
```text
sales-copilot/
├── data/           <- local user accounts + encrypted credential storage
├── server.js       <- local web server + API
├── public/         <- browser dashboard assets
├── accounts.js     <- local accounts and credential persistence
├── security.js     <- password hashing and credential encryption
├── copilot.js      <- reusable mail processing + state
├── index.js        <- terminal worker entry point
├── agent.js        <- Groq agent + tool definitions
├── gmail.js        <- Gmail API (fetch emails, create drafts)
├── notion.js       <- Notion API (create contact pages)
├── auth.js         <- one-time Gmail OAuth flow
├── .env            <- app-level settings
└── package.json
```

---

## Testing without a real lead
Send yourself this email to trigger the agent:

**Subject:** Interested in a demo
**Body:**
> Hi, I'm Sarah Chen, Head of Growth at Stripe. We've been exploring AI tooling for our sales team and came across your product. Would love to learn more — do you have time for a quick call this week?

The agent will detect it as a lead, research Stripe, build a Notion page, and draft a personalized reply.
