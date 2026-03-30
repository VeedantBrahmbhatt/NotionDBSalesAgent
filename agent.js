import Groq from 'groq-sdk';
import { createNotionContact } from './notion.js';
import { createGmailDraft } from './gmail.js';
const MODEL = 'llama-3.3-70b-versatile';

// ── Tool definitions (sent to Groq) ──────────────

const TOOLS = [
  {
    type: 'function',
    function: {
      name: 'create_notion_contact',
      description:
        'Creates a new contact page in the Notion CRM with lead info, company research, and outreach draft.',
      parameters: {
        type: 'object',
        properties: {
          name:             { type: 'string', description: 'Full name of the lead' },
          company:          { type: 'string', description: 'Company name' },
          role:             { type: 'string', description: 'Job title or role' },
          email:            { type: 'string', description: 'Email address' },
          researchSummary:  { type: 'string', description: 'Summary of company research (2-4 sentences)' },
          outreachDraft:    { type: 'string', description: 'Personalized outreach email draft (under 120 words)' },
        },
        required: ['name', 'company', 'email', 'researchSummary', 'outreachDraft'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'create_gmail_draft',
      description: 'Saves the outreach email as a Gmail draft for human review before sending.',
      parameters: {
        type: 'object',
        properties: {
          to:      { type: 'string', description: 'Recipient email address' },
          subject: { type: 'string', description: 'Original email subject' },
          body:    { type: 'string', description: 'The outreach email body' },
        },
        required: ['to', 'subject', 'body'],
      },
    },
  },
];

// ── Tool executor ─────────────────────────────────

function getGroqClient(apiKey) {
  if (!apiKey) {
    throw new Error('Groq API key is missing. Add it in settings.');
  }

  return new Groq({ apiKey });
}

async function executeTool(name, args, runtimeConfig) {
  console.log(`  🔧 Executing tool: ${name}`);

  if (name === 'create_notion_contact') {
    const url = await createNotionContact(runtimeConfig, args);
    return { success: true, notion_url: url };
  }

  if (name === 'create_gmail_draft') {
    const draftId = await createGmailDraft(runtimeConfig, args);
    return { success: true, draft_id: draftId };
  }

  return { error: `Unknown tool: ${name}` };
}

// ── Lead classifier (cheap call, no tools) ────────

export async function isLead(email, runtimeConfig) {
  const groq = getGroqClient(runtimeConfig.groqApiKey);
  const res = await groq.chat.completions.create({
    model: MODEL,
    max_tokens: 10,
    messages: [
      {
        role: 'system',
        content:
          'You are a lead classifier. Reply only YES or NO. Be permissive for testing: count genuine inquiries, demo requests, pricing questions, partnership interest, referrals, and exploratory outreach as leads even when they come from personal email accounts like Gmail, Outlook, or iCloud. If a message appears to be from a real human showing possible interest in the product or asking to learn more, answer YES. Only answer NO for clear spam, newsletters, automated system mail, bounce messages, out-of-office replies, receipts, job applications, or obviously unrelated personal notes.',
      },
      {
        role: 'user',
        content: `From: ${email.from}\nSubject: ${email.subject}\n\n${email.body.slice(0, 500)}`,
      },
    ],
  });
  const answer = res.choices[0].message.content.trim().toUpperCase();
  return answer.includes('YES');
}

// ── Main agent loop ───────────────────────────────

export async function runSalesAgent(email, runtimeConfig) {
  console.log(`\n🤖 Agent starting for: ${email.from}`);
  const groq = getGroqClient(runtimeConfig.groqApiKey);

  const messages = [
    {
      role: 'system',
      content: `You are an AI sales co-pilot. When given a lead email:
1. Extract the lead's name, company, role, and email address.
2. Create a brief research summary using only the email content and cautious general knowledge. Do not browse the web, cite sources, or invent specific news events.
3. Call create_notion_contact with all extracted info, your research summary, and a personalized outreach draft.
4. After that tool returns, call create_gmail_draft to save the outreach for human review.

Outreach email rules:
- Under 120 words
- Mention ONE specific thing from the sender's context or company description
- Warm and conversational tone, not salesy
- End with a soft CTA (e.g. "worth a quick chat?")

Tool rules:
- Use only these tools: create_notion_contact and create_gmail_draft
- Call exactly one tool at a time
- Arguments must be valid JSON matching the tool schema
- If a field is unknown, use an empty string, except use the sender email when available
- Do not ask clarifying questions
- Always call both tools in this order: create_notion_contact, then create_gmail_draft.`,
    },
    {
      role: 'user',
      content: `New lead email received:\n\nFrom: ${email.from}\nSubject: ${email.subject}\n\n${email.body.slice(0, 1500)}`,
    },
  ];

  // Agentic loop — keep going until no more tool calls
  while (true) {
    const response = await groq.chat.completions.create({
      model: MODEL,
      max_tokens: 1024,
      tools: TOOLS,
      tool_choice: 'auto',
      messages,
    });

    const msg = response.choices[0].message;
    messages.push(msg);

    // No tool calls → agent is done
    if (!msg.tool_calls || msg.tool_calls.length === 0) {
      console.log('  ✅ Agent finished.');
      break;
    }

    // Execute each tool call and feed results back
    for (const call of msg.tool_calls) {
      const args = JSON.parse(call.function.arguments);
      const result = await executeTool(call.function.name, args, runtimeConfig);

      messages.push({
        role: 'tool',
        tool_call_id: call.id,
        content: JSON.stringify(result),
      });
    }
  }

  const toolResults = summarizeToolResults(messages);

  return {
    messages,
    notionUrl: toolResults.notionUrl,
    draftId: toolResults.draftId,
  };
}

function summarizeToolResults(messages) {
  const result = {
    notionUrl: null,
    draftId: null,
  };

  for (const message of messages) {
    if (message.role !== 'tool' || typeof message.content !== 'string') {
      continue;
    }

    try {
      const parsed = JSON.parse(message.content);
      if (parsed.notion_url) {
        result.notionUrl = parsed.notion_url;
      }
      if (parsed.draft_id) {
        result.draftId = parsed.draft_id;
      }
    } catch {
      // Ignore malformed tool output and keep scanning.
    }
  }

  return result;
}
