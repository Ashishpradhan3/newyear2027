import type { GuestRecord, PartyConfig } from '../types';
import { formatTimestamp } from './passService';

export interface CreatedGoogleForm {
  formId: string;
  responderUri: string;
  editUrl: string;
}

export interface CreatedGoogleSheet {
  spreadsheetId: string;
  spreadsheetUrl: string;
  tabName: string;
}

export interface ImportedFormEntry {
  responseId: string;
  guestName: string;
  empCode: string;
  department: string;
  memberCount: number;
  memberNames: string[];
  kidsCount: number;
  kidNames: string[];
  phone: string;
  note: string;
}

const SHEET_HEADERS = [
  'Pass ID',
  'Full Name',
  'Emp Code',
  'Department',
  'Adult Members',
  'Member Names',
  'Kids Count',
  'Kid Names',
  'Phone',
  'Note',
  'Registered At',
  'Gate Confirmation',
  'Checked-In At',
  'Source',
];

async function handleGoogleApiError(res: Response, actionName: string): Promise<never> {
  let detail = `HTTP ${res.status}`;
  try {
    const body = await res.json();
    detail = body?.error?.message || detail;
  } catch {
    // ignore json parse error
  }
  if (res.status === 401 || res.status === 403) {
    throw new Error(
      `Google permission expired or missing while trying to ${actionName}. Please click "Sign in with Google" again and grant Google Forms & Sheets access. (${detail})`
    );
  }
  throw new Error(`Failed to ${actionName}: ${detail}`);
}

/**
 * Creates a real Google Form inside the signed-in Google account
 * and populates it with English New Year 2027 RSVP questions.
 */
export async function createPartyGoogleForm(
  accessToken: string,
  partyConfig: PartyConfig
): Promise<CreatedGoogleForm> {
  const createRes = await fetch('https://forms.googleapis.com/v1/forms', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      info: {
        title: `${partyConfig.eventTitle} — Guest Registration`,
        documentTitle: `${partyConfig.eventTitle} RSVP Form`,
      },
    }),
  });

  if (!createRes.ok) {
    await handleGoogleApiError(createRes, 'create Google Form');
  }

  const created = await createRes.json();
  const formId: string = created.formId;
  const responderUri: string =
    created.responderUri || `https://docs.google.com/forms/d/${encodeURIComponent(formId)}/viewform`;
  const editUrl = `https://docs.google.com/forms/d/${encodeURIComponent(formId)}/edit`;

  const safeFormId = encodeURIComponent(formId.trim());
  const batchRes = await fetch(
    `https://forms.googleapis.com/v1/forms/${safeFormId}:batchUpdate`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        requests: [
          {
            updateFormInfo: {
              info: {
                description: `${partyConfig.welcomeNote}\n\nDate: ${partyConfig.eventDate} (${partyConfig.eventTime})\nVenue: ${partyConfig.venueName} — ${partyConfig.venueAddress}\nHost: ${partyConfig.hostName}`,
              },
              updateMask: 'description',
            },
          },
          {
            createItem: {
              item: {
                title: 'Full Name',
                questionItem: {
                  question: { required: true, textQuestion: { paragraph: false } },
                },
              },
              location: { index: 0 },
            },
          },
          {
            createItem: {
              item: {
                title: 'Employee Code (Emp Code)',
                questionItem: {
                  question: { required: true, textQuestion: { paragraph: false } },
                },
              },
              location: { index: 1 },
            },
          },
          {
            createItem: {
              item: {
                title: 'Department (Dept.)',
                questionItem: {
                  question: { required: true, textQuestion: { paragraph: false } },
                },
              },
              location: { index: 2 },
            },
          },
          {
            createItem: {
              item: {
                title: 'Total Adult Members',
                questionItem: {
                  question: { required: true, textQuestion: { paragraph: false } },
                },
              },
              location: { index: 3 },
            },
          },
          {
            createItem: {
              item: {
                title: 'Member Names (comma separated)',
                questionItem: {
                  question: { required: false, textQuestion: { paragraph: true } },
                },
              },
              location: { index: 4 },
            },
          },
          {
            createItem: {
              item: {
                title: 'Number of Kids',
                questionItem: {
                  question: { required: false, textQuestion: { paragraph: false } },
                },
              },
              location: { index: 5 },
            },
          },
          {
            createItem: {
              item: {
                title: 'Kid Names (comma separated)',
                questionItem: {
                  question: { required: false, textQuestion: { paragraph: false } },
                },
              },
              location: { index: 6 },
            },
          },
          {
            createItem: {
              item: {
                title: 'Phone / WhatsApp Number',
                questionItem: {
                  question: { required: false, textQuestion: { paragraph: false } },
                },
              },
              location: { index: 7 },
            },
          },
          {
            createItem: {
              item: {
                title: 'Song Request or Message for Host',
                questionItem: {
                  question: { required: false, textQuestion: { paragraph: true } },
                },
              },
              location: { index: 8 },
            },
          },
        ],
      }),
    }
  );

  if (!batchRes.ok) {
    await handleGoogleApiError(batchRes, 'add registration questions to Google Form');
  }

  return {
    formId,
    responderUri,
    editUrl,
  };
}

/**
 * Creates a Google Sheet in the signed-in Google account to store every guest registration
 * and live gate QR check-in confirmation.
 */
export async function createPartyGoogleSheet(
  accessToken: string,
  partyConfig: PartyConfig
): Promise<CreatedGoogleSheet> {
  const res = await fetch('https://sheets.googleapis.com/v4/spreadsheets', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      properties: {
        title: `${partyConfig.eventTitle} — Guest List & QR Confirmations`,
      },
      sheets: [
        {
          properties: {
            title: 'Party Guests',
            gridProperties: {
              frozenRowCount: 1,
            },
          },
        },
      ],
    }),
  });

  if (!res.ok) {
    await handleGoogleApiError(res, 'create Google Sheet');
  }

  const data = await res.json();
  const spreadsheetId: string = data.spreadsheetId;
  const spreadsheetUrl: string =
    data.spreadsheetUrl ||
    `https://docs.google.com/spreadsheets/d/${encodeURIComponent(spreadsheetId)}/edit`;
  const tabName: string = data.sheets?.[0]?.properties?.title || 'Party Guests';

  const safeSheetId = encodeURIComponent(spreadsheetId);
  const safeRange = encodeURIComponent(`'${tabName}'!A1:N1`);
  const headerRes = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${safeSheetId}/values/${safeRange}?valueInputOption=USER_ENTERED`,
    {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        values: [SHEET_HEADERS],
      }),
    }
  );

  if (!headerRes.ok) {
    await handleGoogleApiError(headerRes, 'initialize Google Sheet headers');
  }

  return {
    spreadsheetId,
    spreadsheetUrl,
    tabName,
  };
}

async function resolveSheetTabName(
  accessToken: string,
  spreadsheetId: string,
  preferredTab?: string
): Promise<string> {
  if (preferredTab && preferredTab.trim()) return preferredTab.trim();
  const safeSheetId = encodeURIComponent(spreadsheetId.trim());
  const metaRes = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${safeSheetId}?fields=sheets.properties.title`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  if (!metaRes.ok) {
    await handleGoogleApiError(metaRes, 'read Google Sheet metadata');
  }
  const meta = await metaRes.json();
  return meta.sheets?.[0]?.properties?.title || 'Party Guests';
}

export async function syncGuestsToGoogleSheet(
  accessToken: string,
  spreadsheetId: string,
  preferredTabName: string | undefined,
  guests: GuestRecord[]
): Promise<{ syncedCount: number; tabName: string }> {
  const tabName = await resolveSheetTabName(accessToken, spreadsheetId, preferredTabName);
  const safeSheetId = encodeURIComponent(spreadsheetId.trim());

  const rows: string[][] = [
    SHEET_HEADERS,
    ...guests.map((g) => [
      g.passId,
      g.guestName,
      g.empCode || '',
      g.department || '',
      String(g.memberCount),
      (g.memberNames || []).join(', '),
      String(g.kidsCount ?? 0),
      (g.kidNames || []).join(', '),
      g.phone || '',
      g.note || '',
      formatTimestamp(g.createdAt),
      g.checkedIn ? 'Confirmed (Verified)' : 'Pending Entry',
      g.checkedIn ? formatTimestamp(g.checkedInAt) : '',
      g.source,
    ]),
  ];

  const clearRange = encodeURIComponent(`'${tabName}'!A1:N1000`);
  const clearRes = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${safeSheetId}/values/${clearRange}:clear`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  if (!clearRes.ok) {
    await handleGoogleApiError(clearRes, 'clear existing Google Sheet rows');
  }

  const writeRange = encodeURIComponent(`'${tabName}'!A1:N${rows.length}`);
  const putRes = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${safeSheetId}/values/${writeRange}?valueInputOption=USER_ENTERED`,
    {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ values: rows }),
    }
  );
  if (!putRes.ok) {
    await handleGoogleApiError(putRes, 'write guest rows to Google Sheet');
  }

  return { syncedCount: guests.length, tabName };
}

function splitNames(raw: string): string[] {
  return raw
    .split(/[,;\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export async function fetchGoogleFormResponses(
  accessToken: string,
  formId: string
): Promise<ImportedFormEntry[]> {
  const safeFormId = encodeURIComponent(formId.trim());

  const [formRes, responsesRes] = await Promise.all([
    fetch(`https://forms.googleapis.com/v1/forms/${safeFormId}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    }),
    fetch(`https://forms.googleapis.com/v1/forms/${safeFormId}/responses`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    }),
  ]);

  if (!formRes.ok) {
    await handleGoogleApiError(formRes, 'read Google Form structure');
  }
  if (!responsesRes.ok) {
    await handleGoogleApiError(responsesRes, 'read Google Form responses');
  }

  const formMeta = await formRes.json();
  const responsesData = await responsesRes.json();

  type FieldKey =
    | 'guestName'
    | 'empCode'
    | 'department'
    | 'memberCount'
    | 'memberNames'
    | 'kidsCount'
    | 'kidNames'
    | 'phone'
    | 'note';

  const qMap = new Map<string, FieldKey>();
  const items: Array<{ title?: string; questionItem?: { question?: { questionId?: string } } }> =
    formMeta.items || [];

  for (const item of items) {
    const qId = item.questionItem?.question?.questionId;
    const title = (item.title || '').toLowerCase();
    if (!qId) continue;
    if (title.includes('emp')) {
      qMap.set(qId, 'empCode');
    } else if (title.includes('dept') || title.includes('department')) {
      qMap.set(qId, 'department');
    } else if (title.includes('kid') && title.includes('name')) {
      qMap.set(qId, 'kidNames');
    } else if (title.includes('kid')) {
      qMap.set(qId, 'kidsCount');
    } else if (title.includes('member') && title.includes('name')) {
      qMap.set(qId, 'memberNames');
    } else if (title.includes('member') || title.includes('count') || title.includes('adult')) {
      qMap.set(qId, 'memberCount');
    } else if (title.includes('phone') || title.includes('whatsapp') || title.includes('mobile')) {
      qMap.set(qId, 'phone');
    } else if (title.includes('note') || title.includes('song') || title.includes('message')) {
      qMap.set(qId, 'note');
    } else if (title.includes('name')) {
      qMap.set(qId, 'guestName');
    }
  }

  const rawResponses: Array<{
    responseId?: string;
    answers?: Record<string, { textAnswers?: { answers?: Array<{ value?: string }> } }>;
  }> = responsesData.responses || [];

  const entries: ImportedFormEntry[] = [];
  for (const resp of rawResponses) {
    const ans = resp.answers || {};
    let guestName = '';
    let empCode = '';
    let department = '';
    let memberCount = 1;
    let memberNames: string[] = [];
    let kidsCount = 0;
    let kidNames: string[] = [];
    let phone = '';
    let note = '';

    for (const [qId, fieldKey] of qMap.entries()) {
      const value = ans[qId]?.textAnswers?.answers?.[0]?.value?.trim() || '';
      if (!value) continue;
      if (fieldKey === 'guestName') guestName = value;
      if (fieldKey === 'empCode') empCode = value;
      if (fieldKey === 'department') department = value;
      if (fieldKey === 'memberCount') {
        const parsed = Number.parseInt(value.replace(/[^\d]/g, ''), 10);
        if (!Number.isNaN(parsed) && parsed >= 1 && parsed <= 20) memberCount = parsed;
      }
      if (fieldKey === 'memberNames') memberNames = splitNames(value);
      if (fieldKey === 'kidsCount') {
        const parsed = Number.parseInt(value.replace(/[^\d]/g, ''), 10);
        if (!Number.isNaN(parsed) && parsed >= 0 && parsed <= 15) kidsCount = parsed;
      }
      if (fieldKey === 'kidNames') kidNames = splitNames(value);
      if (fieldKey === 'phone') phone = value;
      if (fieldKey === 'note') note = value;
    }

    if (guestName) {
      entries.push({
        responseId: resp.responseId || `${guestName}-${empCode}`,
        guestName,
        empCode,
        department,
        memberCount,
        memberNames,
        kidsCount,
        kidNames,
        phone,
        note,
      });
    }
  }

  return entries;
}
