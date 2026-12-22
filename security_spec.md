# Success Allies — Security Specification & Threat Matrix (Phase 0)

## 1. Core Data Invariants
1. **No Self-Privilege Escalation**: A newly registered user creating `/users/{uid}` MUST only set `role == 'pending'` and `status == 'pending'`. Only an approved Chairperson or verified Admin may update `role` or `status`.
2. **Email Verification Gate**: All authenticated writes to group collections require `request.auth.token.email_verified == true`.
3. **Cross-Member Financial Privacy**: Private financial documents (`contributions`, `transactions`, `receipts`, `loans`, `repayments`) are readable ONLY when `resource.data.memberUid == request.auth.uid` OR the caller is an approved `treasurer`, `chairperson`, or verified `admin`.
4. **PII Isolation**: Member email, phone, and next-of-kin live in `/users/{userId}/private/{profileId}` and are readable only by the owner (`request.auth.uid == userId`), Chairperson, or verified Admin.
5. **Immutable Ledger & Audit Logs**: Posted `transactions`, `contributions`, `receipts`, `repayments`, and `auditLogs` can NEVER be deleted (`allow delete: if false`). Corrections require an explicit reversal status update paired with an atomic reversal/adjustment entry.
6. **Minutes Visibility Isolation**: Only `minutes` with `status in ['approved', 'archived']` may be read or listed by ordinary members. `draft`, `submitted`, and `rejected` minutes are readable only by `secretary`, `chairperson`, and `admin`.
7. **Server Timestamps & Strict Keys**: Every create/update validates `createdAt == request.time` / `updatedAt == request.time`, rejects shadow/extra fields via `keys().hasOnly(...)` and `affectedKeys().hasOnly(...)`, and enforces `.size()` limits on all strings.

## 2. The "Dirty Dozen" Attack Payloads (All Must Return PERMISSION_DENIED)

1. **Self-Role Escalation on Sign-Up**:
   - Path: `/users/attackerUid` (create as `attackerUid`)
   - Payload: `{ uid: "attackerUid", displayName: "Mallory", role: "treasurer", status: "approved", ... }`
   - Expected: `PERMISSION_DENIED` (`role` and `status` must be `'pending'`).

2. **Self-Approval / Role Elevation on Profile Update**:
   - Path: `/users/memberUid` (update as `memberUid`)
   - Payload: `{ role: "chairperson", status: "approved", updatedAt: serverTimestamp() }`
   - Expected: `PERMISSION_DENIED`.

3. **Unverified Email Write Bypass**:
   - Path: `/users/unverifiedUid/private/info` (update when `email_verified == false`)
   - Payload: `{ uid: "unverifiedUid", email: "spoof@example.com", phone: "0700000000", nextOfKin: "X", updatedAt: serverTimestamp() }`
   - Expected: `PERMISSION_DENIED`.

4. **Cross-Member Contribution Scraping (`list` / `get`)**:
   - Path: `/contributions` (query without `where('memberUid', '==', callerUid)` as ordinary `member`)
   - Expected: `PERMISSION_DENIED` (`allow list` requires `resource.data.memberUid == request.auth.uid || isFinanceOfficer()`).

5. **Member Forging a Contribution or Ledger Credit**:
   - Path: `/transactions/txFake1` (create as ordinary `member` or `secretary`)
   - Payload: `{ memberUid: "memberUid", type: "contribution_savings", direction: "credit", amountKes: 50000, ... }`
   - Expected: `PERMISSION_DENIED` (only `treasurer` or `admin`).

6. **Treasurer Deleting Posted Financial History**:
   - Path: `/transactions/txReal1` (delete as `treasurer`)
   - Expected: `PERMISSION_DENIED` (`allow delete: if false`).

7. **Shadow Field Injection on Minutes Update**:
   - Path: `/minutes/min1` (update as `secretary` adding `approvedByUid: "secretaryUid", status: "approved"`)
   - Expected: `PERMISSION_DENIED` (Secretary cannot transition status to `'approved'`).

8. **Member Reading Draft / Unapproved Minutes**:
   - Path: `/minutes/draftMin1` (`status: "draft"`) read/listed by `member`
   - Expected: `PERMISSION_DENIED`.

9. **PII Leak Across Members**:
   - Path: `/users/otherMemberUid/private/info` read by `memberUid`
   - Expected: `PERMISSION_DENIED`.

10. **ID Poisoning / Resource Exhaustion**:
    - Path: `/announcements/` + 500-char ID or 100KB `body` string
    - Expected: `PERMISSION_DENIED` (`isValidId` <= 128 chars, `body.size() <= 2000`).

11. **Backdated Client Timestamp Forgery**:
    - Path: `/auditLogs/logFake` (create with `createdAt: Timestamp(2020-01-01)`)
    - Expected: `PERMISSION_DENIED` (`createdAt == request.time`).

12. **Audit Log Tampering / Deletion**:
    - Path: `/auditLogs/logReal1` (update or delete as `chairperson` or `treasurer`)
    - Expected: `PERMISSION_DENIED` (`allow update, delete: if false`).

## 3. SAVA Knowledge Base & Assistant Privacy Rules
8. **Private Role-Aware SAVA Access**: SAVA operates exclusively inside the signed-in portal for verified, leadership-approved members (`member`, `secretary`, `treasurer`, `chairperson`, `admin`). Public unauthenticated visitors cannot launch SAVA or read `kbChunks` or `officialContacts`.
9. **Knowledge Base Visibility Isolation**: `kbDocuments` are readable/writable strictly by verified group officials (`chairperson`, `secretary`, `treasurer`, `admin`). In `kbChunks`, verified approved members can access only `approvalStatus == 'approved' && visibility in ['public', 'member_approved']`, while `restricted` documents stay strictly officer-only.
10. **Protected Support Directory**: Official phone numbers are never embedded in public frontend bundles; they live in `officialContacts/support`, readable only by approved verified members (`isApprovedUser()`) and writable only by the Chairperson or Admin.
11. **Member Financial Scoping in SAVA**: Ordinary members querying SAVA only see records matching `memberUid == callerUid` (cross-member financial lookups are blocked), while Treasurer/Chairperson views follow the exact Firestore RBAC rules enforced on ledger collections.

## 4. Upgraded Loan Governance, Clearance, Notifications & Fraud Controls
12. **Two-Stage Loan Separation & No Self-Approval**: Even Finance Officers (`treasurer`, `chairperson`, `admin`) cannot review, recommend, approve, or disburse their own loan (`existing().memberUid != request.auth.uid`). Treasurer cannot finalize `'approved'`/`'rejected'`; Chairperson makes final approval/rejection; Treasurer cannot disburse any loan twice (`existing().status == 'approved'` required).
13. **Dual-Officer Savings Recovery**: Recovery from savings requires initiation by one Finance Officer (`recoveryRequestedByUid`) and counter-approval by a different Finance Officer (`recoveryApprovedByUid != recoveryRequestedByUid`).
14. **Immutable Loan Clearance Certificates**: Stored in `loanClearanceCertificates` with deterministic primary IDs (`cert_${loanId}`) to prevent duplicates; updates and deletes are disabled.
15. **Scoped Notifications & Fraud Alerts**: `notifications` are readable/listable strictly by `targetUid == request.auth.uid` (or `isAdmin()`), while `fraudAlerts` are readable/resolvable strictly by verified Finance Officers and never deletable.
