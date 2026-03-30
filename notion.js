import { Client } from '@notionhq/client';

/**
 * Creates a new contact page in your Notion CRM database.
 */
export async function createNotionContact(config, {
  name,
  company,
  role,
  email,
  researchSummary,
  outreachDraft,
}) {
  if (!config.notionToken || !config.notionDbId) {
    throw new Error('Notion credentials are incomplete. Add a token and database ID.');
  }

  const notion = new Client({ auth: config.notionToken });
  const page = await notion.pages.create({
    parent: { database_id: config.notionDbId },
    properties: {
      Name: {
        title: [{ text: { content: name || 'Unknown' } }],
      },
      Company: {
        rich_text: [{ text: { content: company || '' } }],
      },
      Role: {
        rich_text: [{ text: { content: role || '' } }],
      },
      Email: {
        email: email || null,
      },
      Status: {
        select: { name: 'New' },
      },
      Source: {
        select: { name: 'Inbound' },
      },
    },
    children: [
      notion_heading('Company Research'),
      notion_paragraph(researchSummary || 'No research available.'),
      notion_divider(),
      notion_heading('Outreach Draft'),
      notion_paragraph(outreachDraft || 'No draft generated.'),
      notion_divider(),
      notion_heading('Next Actions'),
      notion_paragraph('[ ] Review and send draft\n[ ] Follow up in 3 days'),
    ],
  });

  return page.url;
}

// ── helpers ──────────────────────────────────────

function notion_heading(text) {
  return {
    object: 'block',
    type: 'heading_2',
    heading_2: {
      rich_text: [{ type: 'text', text: { content: text } }],
    },
  };
}

function notion_paragraph(text) {
  return {
    object: 'block',
    type: 'paragraph',
    paragraph: {
      rich_text: [{ type: 'text', text: { content: text } }],
    },
  };
}

function notion_divider() {
  return { object: 'block', type: 'divider', divider: {} };
}
