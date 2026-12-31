import type { OfficialContactsSupportDoc, UserRole } from '../types/portal';

export type OfficialRoleKey = 'chairperson' | 'secretary' | 'treasurer' | 'technical';

export interface OfficialContactInfo {
  key: OfficialRoleKey;
  title: string;
  officerName?: string;
  roleSubtitle: string;
  phoneDisplay?: string;
  phoneTel?: string;
  whatsappUrl?: string;
  email?: string;
  emailHref?: string;
  configNotice?: string;
  responsibilities: string[];
}

export function normalizeKenyaPhone(
  rawPhone: string | undefined | null
): { display: string; tel: string; waNumber: string } | null {
  const cleaned = (rawPhone || '').trim();
  if (!cleaned) return null;

  const digitsOnly = cleaned.replace(/[^\d]/g, '');
  if (digitsOnly.length < 9) return null;

  let intlDigits = digitsOnly;
  if (digitsOnly.startsWith('0') && digitsOnly.length === 10) {
    intlDigits = `254${digitsOnly.slice(1)}`;
  } else if (digitsOnly.startsWith('254') && digitsOnly.length === 12) {
    intlDigits = digitsOnly;
  }

  return {
    display: cleaned,
    tel: `tel:+${intlDigits}`,
    waNumber: intlDigits,
  };
}

export const OFFICIAL_TREASURER_PHONE = '0186458776';
export const LEGACY_TEST_TREASURER_PHONE = '0185615779';
export const TEST_TREASURER_FALLBACK_PHONE = OFFICIAL_TREASURER_PHONE;
export const OFFICIAL_WHATSAPP_GROUP_URL =
  'https://chat.whatsapp.com/CJUfyrJ45EE8hN0c4CFiGM?s=cl&p=a&iam=2';

/**
 * Resolves the Treasurer phone configured in officialContacts/support,
 * automatically upgrading empty values or the legacy test number (0185615779)
 * to the real Treasurer phone (0186458776).
 */
export function resolveOfficialTreasurerPhone(configuredPhone?: string | null): string {
  const trimmed = (configuredPhone || '').trim();
  if (!trimmed) return OFFICIAL_TREASURER_PHONE;
  const normalizedConfigured = normalizeKenyaPhone(trimmed)?.waNumber;
  const normalizedLegacy = normalizeKenyaPhone(LEGACY_TEST_TREASURER_PHONE)?.waNumber;
  if (
    trimmed.replace(/\s+/g, '') === LEGACY_TEST_TREASURER_PHONE ||
    (normalizedConfigured && normalizedLegacy && normalizedConfigured === normalizedLegacy)
  ) {
    return OFFICIAL_TREASURER_PHONE;
  }
  return trimmed;
}

export function buildResolvedSupportContacts(
  supportDoc: OfficialContactsSupportDoc | null | undefined
): Record<OfficialRoleKey, OfficialContactInfo> {
  const chairPhone = normalizeKenyaPhone(supportDoc?.chairpersonPhone);
  const secPhone = normalizeKenyaPhone(supportDoc?.secretaryPhone);
  const resolvedTreasRaw = resolveOfficialTreasurerPhone(supportDoc?.treasurerPhone);
  const treasPhone = normalizeKenyaPhone(resolvedTreasRaw);
  const techEmail =
    (supportDoc?.technicalEmail || '').trim() || 'help.successallies2026@gmail.com';
  const missingPhoneNotice =
    'Official phone number can be set by the Chairperson under Chairperson Oversight → Group Policy Rules.';

  return {
    chairperson: {
      key: 'chairperson',
      title: 'Chairperson',
      officerName: supportDoc?.chairpersonName?.trim() || undefined,
      roleSubtitle: 'Leadership, Governance & Membership',
      phoneDisplay: chairPhone?.display,
      phoneTel: chairPhone?.tel,
      configNotice: chairPhone ? undefined : missingPhoneNotice,
      responsibilities: [
        'General group inquiries',
        'Leadership, approvals and governance',
        'Membership matters and attendance confirmation',
        'Official group policy rules',
      ],
    },
    secretary: {
      key: 'secretary',
      title: 'Secretary',
      officerName: supportDoc?.secretaryName?.trim() || undefined,
      roleSubtitle: 'Meetings, Minutes & Administration',
      phoneDisplay: secPhone?.display,
      phoneTel: secPhone?.tel,
      configNotice: secPhone ? undefined : missingPhoneNotice,
      responsibilities: [
        'Meeting information and Monday schedules',
        'Meeting minutes and historical records',
        'Official group communication',
        'General administrative inquiries',
      ],
    },
    treasurer: {
      key: 'treasurer',
      title: 'Treasurer',
      officerName: supportDoc?.treasurerName?.trim() || undefined,
      roleSubtitle: 'Contributions, Savings & Loans',
      phoneDisplay: treasPhone?.display,
      phoneTel: treasPhone?.tel,
      // WhatsApp enabled strictly for Treasurer when explicitly enabled in protected Firestore doc
      whatsappUrl:
        treasPhone && (supportDoc?.treasurerWhatsappEnabled ?? true)
          ? `https://wa.me/${treasPhone.waNumber}`
          : undefined,
      configNotice: treasPhone ? undefined : missingPhoneNotice,
      responsibilities: [
        'Contributions and M-Shwari records',
        'Individual savings and digital receipts',
        'Group growth funds and ledger reversals',
        'Loan assessments, disbursements, repayments, and clearance certificates',
      ],
    },
    technical: {
      key: 'technical',
      title: 'Technical Support',
      roleSubtitle: 'Website, Sign-In & Portal Errors',
      email: techEmail,
      emailHref: `mailto:${techEmail}?subject=Success%20Allies%20Portal%20Support`,
      responsibilities: [
        'Website errors and bugs',
        'Login, verification, or dashboard problems',
        'Technical assistance',
      ],
    },
  };
}

export const SAVA_AVATAR_URL = '/assets/aistudio/WA_1798576254245_47abe03f.jpg';

/**
 * Removes accidental mentions of underlying model/vendor branding from SAVA UI text.
 */
export function stripInternalAiBranding(text: string): string {
  if (!text) return '';
  return text
    .replace(/\bfree[-\s]?tier\s+gemini\s*(?:ai)?\b/gi, 'SAVA intelligent')
    .replace(/\bgemini[-\s]?(?:\d+(?:\.\d+)?[-\s]?(?:flash|pro|lite|helium|hydrogen)?)?(?:\s*ai)?\b/gi, 'SAVA')
    .replace(/\bgoogle\s+ai(?:\s+studio)?\b/gi, 'SAVA')
    .replace(/Active\s+AI\s+Engine\s*:[^\n]*\n?/gi, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Detects when a user asks SAVA to generate/export a PDF or when SAVA produces a structured draft suitable for PDF download.
 */
export function detectSavaPdfExportIntent(prompt: string, answer: string): boolean {
  const q = (prompt || '').toLowerCase();
  const a = (answer || '').toLowerCase();
  if (
    /\b(pdf|download|export|print|printable|generate\s+(?:a\s+)?(?:document|doc|letter|report|notice|summary|draft|memo|pdf))\b/.test(
      q
    )
  ) {
    return answer.trim().length > 40;
  }
  if (
    /\b(draft|write|compose|prepare|create)\s+(?:a|an|the|me\s+a)?\s*(letter|notice|memo|message|announcement|report|summary|warning|invitation|minutes|proposal|apology|reminder)\b/.test(
      q
    ) &&
    answer.trim().length > 100
  ) {
    return true;
  }
  if (/^(subject:|dear\s+|to\s+all\s+members|official\s+notice|memorandum)/im.test(a) && answer.trim().length > 120) {
    return true;
  }
  return false;
}

export const SAVA_IDENTITY = {
  name: 'Success Allies Virtual Assistant (SAVA)',
  shortName: 'SAVA',
  welcomeMessage:
    'Hello! Welcome to your private Success Allies Virtual Assistant (SAVA).\n\nI combine live verified group records with smart role-aware reasoning tailored to your role—remembering at least 12 conversation messages, drafting letters or notices for instant copying and PDF export, and supporting text, voice, and camera/photo input. Ask me about balances, loan eligibility, meeting minutes, paid/unpaid trackers, or tell me to trigger an AllyMember *334# M-Pesa payment.\n\nHow can I assist you today?',
  unknownFallbackMessage:
    'I could not find a confident match for that question in the approved Success Allies records available to your account. Please reach the appropriate group official below.',
  unrelatedRefusalMessage:
    'I am restricted to assisting verified members with Success Allies portal workflows, group policies, meetings, and permitted financial records.',
  privateRefusalMessage:
    "I'm sorry, but I cannot provide that information because it is private or restricted to authorised group officials. For further clarification, please contact help.successallies2026@gmail.com.",
} as const;

export function getSuggestedQuestionsForRole(role: UserRole): string[] {
  const base = [
    'Pay KSh 200 weekly contribution via *334#',
    'How much loan can I get?',
    'Check my personal financial summary',
    'How do I download my statement?',
    'How do I register for a meeting?',
  ];

  if (role === 'treasurer' || role === 'assistant_treasurer') {
    return [
      'Who has paid and who has not paid this week?',
      'Show group financial & M-Shwari summary',
      'List unpaid penalties & pending AllyMember requests',
      'Open M-Pesa SMS recording wizard',
      'Open Ledger Reversal wizard',
      ...base.slice(0, 2),
    ];
  }

  if (role === 'secretary') {
    return [
      'Draft official minutes for the latest meeting',
      'Start 13-step guided minutes interview',
      'Show attendance & apologies roll call',
      'Show draft & pending minutes status',
      'How do I import Oct–Nov 2026 minutes?',
      ...base.slice(0, 2),
    ];
  }

  if (role === 'chairperson' || role === 'admin') {
    return [
      'Show live Chairperson oversight queue',
      'Show pending attendance & apologies to verify',
      'Who has not paid this week?',
      'Show fraud & anomaly alerts',
      'Show group financial & M-Shwari summary',
      base[0],
    ];
  }

  return [
    ...base,
    'What is the latest group announcement?',
    'Show official support contacts',
  ];
}

export function routeSupportContactsForQuery(
  query: string,
  supportDoc?: OfficialContactsSupportDoc | null
): OfficialContactInfo[] {
  const contacts = buildResolvedSupportContacts(supportDoc);
  const q = query.toLowerCase();

  if (
    /\b(login|sign\s*in|sign\s*up|register|password|reset|verify|verification|email|google|error|bug|broken|crash|blank|slow|loading|website|portal|locked|session|browser|technical)\b/.test(
      q
    ) &&
    !/\b(balance|contribution|saving|loan|repayment|interest|m-?shwari|receipt|penalty|fine|weekly|unpaid|paid)\b/.test(
      q
    )
  ) {
    return [contacts.technical];
  }

  if (
    /\b(contribution|saving|savings|growth|mshwari|m-shwari|loan|repay|repayment|interest|receipt|statement|balance|money|ksh|kes|mpesa|m-pesa|treasurer|finance|financial|discrepancy|penalty|penalties|fine|fines|expense|unpaid|paid|ledger|reversal|clearance)\b/.test(
      q
    )
  ) {
    return [contacts.treasurer];
  }

  if (
    /\b(meeting|minutes|attendance|monday|apolog|secretary|record|agenda|communication|schedule|venue|prayer|reminder|check-?in|checkin|historical)\b/.test(
      q
    )
  ) {
    return [contacts.secretary];
  }

  if (
    /\b(chairperson|chair|leader|governance|decision|membership|join|approval|suspend|rule|policy|constitution|bylaw|oversight)\b/.test(
      q
    )
  ) {
    return [contacts.chairperson];
  }

  return [contacts.chairperson, contacts.secretary];
}
