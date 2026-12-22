import { addDoc, collection, serverTimestamp } from 'firebase/firestore';
import { db } from './firebase';
import {
  buildResolvedSupportContacts,
  type OfficialContactInfo,
} from './savaDirectory';
import {
  SCHEMA_LIMITS,
  type OfficialContactsSupportDoc,
  type UserRole,
} from '../types/portal';

export type SupportTargetKey =
  | 'none'
  | 'chairperson'
  | 'secretary'
  | 'treasurer'
  | 'technical'
  | 'chairperson_and_secretary'
  | 'all';

export interface SavaPersonalSummaryPayload {
  memberName: string;
  memberCode: string;
  role: string;
  joinedDate: string;
  individualSavingsBalanceKes: number;
  totalContributedKes: number;
  growthAllocatedFromMemberKes: number;
  penaltiesAssessedKes: number;
  penaltiesPaidKes: number;
  netPenaltiesOwedKes: number;
  activeLoanPrincipalKes: number;
  totalRepaidPrincipalKes: number;
  totalRepaidInterestKes: number;
  outstandingLoanKes: number;
  postedContributionCount: number;
  paidThisWeekKes: number;
  weeklyTargetKes: number;
  behindKes: number;
  loanEligible: boolean;
  loanEligibilityNote: string;
}

export interface SavaHistoryItem {
  role: 'user' | 'assistant';
  text: string;
}

export function resolveOfficialContactsForKey(
  key: SupportTargetKey,
  officialContactsDoc?: OfficialContactsSupportDoc | null
): OfficialContactInfo[] {
  const contacts = buildResolvedSupportContacts(officialContactsDoc);
  switch (key) {
    case 'chairperson':
      return [contacts.chairperson];
    case 'secretary':
      return [contacts.secretary];
    case 'treasurer':
      return [contacts.treasurer];
    case 'technical':
      return [contacts.technical];
    case 'chairperson_and_secretary':
      return [contacts.chairperson, contacts.secretary];
    case 'all':
      return [
        contacts.chairperson,
        contacts.secretary,
        contacts.treasurer,
        contacts.technical,
      ];
    default:
      return [];
  }
}

export async function submitSavaFeedback(params: {
  rating: 'helpful' | 'not_helpful';
  questionSummary: string;
  responseExcerpt: string;
  citedDocs: string[];
  routedContact: string;
  callerUid: string;
  callerRole: UserRole;
}): Promise<void> {
  if (!params.callerUid) return;
  await addDoc(collection(db, 'savaFeedback'), {
    rating: params.rating,
    questionSummary: (params.questionSummary || 'General SAVA inquiry')
      .trim()
      .slice(0, SCHEMA_LIMITS.FEEDBACK_QUESTION_MAX),
    responseExcerpt: (params.responseExcerpt || '')
      .trim()
      .slice(0, SCHEMA_LIMITS.FEEDBACK_RESPONSE_MAX),
    citedDocs: params.citedDocs.join(' · ').slice(0, 300),
    routedContact: (params.routedContact || 'none').slice(0, 80),
    callerRole: params.callerRole,
    callerUid: params.callerUid,
    resolvedByOfficial: false,
    createdAt: serverTimestamp(),
  });
}
