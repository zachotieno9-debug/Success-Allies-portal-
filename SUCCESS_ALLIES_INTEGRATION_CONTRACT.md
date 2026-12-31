# SUCCESS ALLIES – SHARED INTEGRATION CONTRACT

**Version:** 2.1 (Website Central Controller + AllyMember Smart USSD v2 + Allies Treasurer)
**Firebase Project ID:** `success-allies-2026-za`
**Live Website Portal URL:** `https://success-allies-2026-za.web.app`
**Primary Accounting Timezone:** Africa/Nairobi (`EAT`, UTC+3)

---

## 1. System Architecture & Authority Model

Success Allies runs **three client applications** sharing one Firebase project (`success-allies-2026-za` — Cloud Firestore `(default)` database + Firebase Authentication):

| Application | Role | Authority |
|---|---|---|
| **Success Allies Website** (React + TypeScript + PWA) | Central Integration Controller | Canonical member portal, officer governance, ledger posting (`contributions`, `transactions`, `receipts`, `repayments`, `loans`), `paymentRequests` & `treasurerSubmissions` verification UI, and audit logs. |
| **AllyMember** (Android Companion App) | Ordinary Member Companion | Reads `officialContacts/support`, `groupConfig/settings`, `meetings`, `paymentRequests`, and `receipts`. Handles `allymember://pay` deep link, launches Safaricom `*334#` M-Pesa USSD, submits member M-Pesa codes, and queues offline meeting RSVPs/apologies into `meetingResponses`. |
| **Allies Treasurer** (Android App) | Treasurer Payment Detection & Verification Assistant | Reads authorized pending `paymentRequests`, `directory`, `groupConfig/settings`, and `officialContacts/support`. Listens for genuine incoming Safaricom M-Pesa SMS confirmations, runs multi-signal matching, submits candidates to `treasurerSubmissions`, and displays real-time verification/receipt status back from Firestore. |

> **Core Invariant:** Neither Android app may directly mint `contributions`, `receipts`, or `transactions` bypassing verification & duplicate-reference checks. Every financial ledger posting MUST be tied to an authorized Treasurer action and write an immutable `auditLogs` entry.

---

## 2. Authentication & Role Authorization

- **Authentication:** Firebase Auth (`email` + `password`).
- **Email Verification Requirement:** `request.auth.token.email_verified == true` (`isVerified()` in `firestore.rules`) is required for **all** authenticated writes and sensitive reads.
- **Role Lookup Document:** `users/{uid}`
  - `uid`: string (`== auth.uid`)
  - `displayName`: string (2..80)
  - `mpesaName` *(optional)*: string (0..80) — Optional Safaricom M-Pesa registered sender name used when portal name differs from M-Pesa SMS sender name.
  - `role`: `'pending' | 'member' | 'secretary' | 'treasurer' | 'chairperson' | 'admin'`
  - `status`: `'pending' | 'approved' | 'rejected' | 'suspended'`
  - `memberCode`: string (`SA-xxx`)
  - `joinedDate`: string (`YYYY-MM-DD`)
- **Authorization Rules Enforced Across All 3 Apps:**
  - `AllyMember`: Requires `status == 'approved'` and `email_verified == true`. Members can read/create/submit code on their **own** `paymentRequests` (`memberUid == auth.uid`) only. Members have **zero** read/write access to `treasurerSubmissions` or other members' `paymentRequests`, `loans`, or `users/{otherUid}/private/*`.
  - `Allies Treasurer`: Requires `status == 'approved'`, `email_verified == true`, and `role in ['treasurer', 'admin']`. Attempting to sign in as an ordinary member/secretary must display an access-denied screen and must not upload SMS data.

---

## 3. Shared Firestore Collections & Exact Contracts

All existing collections are preserved without renaming or breaking migrations.

### 3.1 `directory/{memberId}` (Approved Non-PII Roster)
- Readable by all approved verified users (`email_verified == true`, `status == 'approved'`).
- Fields: `uid`, `displayName`, `role`, `status`, `memberCode`, `joinedDate`, `updatedAt`.
- **No phone numbers or emails** are stored in `directory`.

### 3.2 `users/{uid}/private/info` (Protected PII)
- Readable only by document owner (`uid == auth.uid`) or `isTreasurer()` (`treasurer` | `admin`) / `isOfficer()`. Ordinary members and Secretary have zero access to other members' phone numbers or M-Pesa names.
- Fields: `uid`, `email`, `phone`, `nextOfKin`, `mpesaName` *(optional)*, `updatedAt`.
- `Allies Treasurer` (signed in as Treasurer/Admin) may query `users/{uid}/private/info` on authorized devices solely to correlate registered member phone numbers and `mpesaName` aliases during incoming M-Pesa SMS verification.

### 3.3 `officialContacts/support` (Approved Receiving Number)
- Readable by all approved verified users (`isApprovedUser()`).
- Fields:
  - `chairpersonName`, `chairpersonPhone`
  - `secretaryName`, `secretaryPhone`
  - `treasurerName`: string (max 80) — **Official recipient name**
  - `treasurerPhone`: string (max 32) — **Official Safaricom M-Pesa receiving number**
  - `treasurerWhatsappEnabled`: boolean
  - `technicalEmail`, `note`, `updatedByUid`, `updatedByName`, `updatedAt`

### 3.4 `groupConfig/settings`
- Fields: `weeklyContributionKes` (200), `growthPercentage` (25), `savingsPercentage` (75), `loanEligibilityMonths` (12), `absencePenaltyKes` (100), `latePenaltyKes` (50), `meetingDay` ('Monday'), `meetingTime` ('9:10 PM EAT'), `loanInterestRatePercent` (3), `groupStartDate` ('2026-10-26').

### 3.5 `paymentRequests/{requestId}` (Central Payment Intent Record)
Created by Website (`source: 'website'`) or `AllyMember` (`source: 'ally_member'`).

| Field | Type | Rules & Constraints |
|---|---|---|
| `memberUid` | `string` | Must equal `request.auth.uid` on create; immutable. |
| `memberName` | `string` | 2..80 chars; immutable. |
| `memberCode` | `string` | 1..24 chars; immutable. |
| `category` | `string` | `'contribution' \| 'fine' \| 'loan_repayment' \| 'other'` |
| `amountKes` | `number` | `> 0` and `<= 10000000`; immutable. |
| `notes` | `string` | `<= 300` chars (may prefix `[Target: Individual Savings]` or `[Target: Group Growth Fund]` for `'other'`). |
| `relatedEntityType` | `string` | `'' \| 'loan' \| 'attendance' \| 'contribution'` |
| `relatedEntityId` | `string` | `<= 128` chars (e.g. target `loanId`). |
| `treasurerName` | `string` | Snapshot from `officialContacts/support`. |
| `treasurerPhone` | `string` | Snapshot from `officialContacts/support`. |
| `source` | `string` | `'website' \| 'ally_member'` |
| `selectedSimSlot` | `number` | `0 \| 1 \| 2` (`0` = prompt on device, `1` = SIM 1, `2` = SIM 2). |
| `status` | `string` | `'initiated' \| 'awaiting_verification' \| 'under_review' \| 'verified' \| 'rejected' \| 'cancelled'` |
| `categoryId` *(v2 optional)* | `string` | `'WEEKLY_CONTRIBUTION' \| 'MEETING_PENALTY' \| 'LOAN_REPAYMENT' \| 'OTHER_GROUP_PAYMENT'` |
| `categoryName` *(v2 optional)* | `string` | Human-readable category label snapshot (<= 80 chars). |
| `currency` *(v2 optional)* | `string` | `'KES'` |
| `memberMpesaName` *(v2 optional)* | `string` | Member's optional Registered M-Pesa Name snapshot (`<= 80`). |
| `targetAccount` *(v2 optional)* | `string` | Target accounting ledger destination snapshot (`<= 120`). |
| `expiresAtIso` *(v2 optional)* | `string` | Request expiry ISO timestamp (12h default window). |
| `schemaVersion` *(v2 optional)* | `string` | `'1.0' \| '2.0'` |
| `ussdStatus` *(v2 optional)* | `string` | `'not_started' \| 'launched' \| 'completed_awaiting_sms' \| 'failed' \| 'cancelled'` |
| `reconciliationStatus` *(v2 optional)* | `string` | `'pending' \| 'matched' \| 'posted' \| 'rejected'` |
| `mpesaCode` | `string` | Starts `''`; member sets `>= 4` chars when moving to `'awaiting_verification'`. |
| `rejectionReason` | `string` | Set by Treasurer on `'rejected'` (`>= 2` chars). |
| `submittedAt` | `timestamp \| null` | `null` on create; `request.time` when member submits M-Pesa code. |
| `verifiedByUid` | `string` | `''` until Treasurer verifies/rejects (`== request.auth.uid`). |
| `verifiedByName` | `string` | `''` until Treasurer verifies/rejects. |
| `verifiedAt` | `timestamp \| null` | `null` until `'verified'` (`== request.time`). |
| `postedEntityType` | `string` | `''` until `'verified'`, then `'contribution' \| 'repayment' \| 'transaction'`. |
| `postedEntityId` | `string` | `''` until `'verified'`, then receipt number or transaction ID. |
| `createdAt` | `timestamp` | Server timestamp (`== request.time`). |
| `updatedAt` | `timestamp` | Server timestamp (`== request.time`). |

**Allowed Status Transitions (`firestore.rules`):**
- Member Create: `status == 'initiated'`, all verification fields empty/null; all v2 Smart USSD fields are optional (`schemaVersion`, `categoryId`, `categoryName`, `currency`, `memberMpesaName`, `targetAccount`, `expiresAtIso`, `ussdStatus`, `reconciliationStatus`) so v1 Android writes remain 100% compatible.
- Member Update (owner only, while `existing.status in ['initiated', 'awaiting_verification']`):
  - `-> 'awaiting_verification'` (sets `mpesaCode`, `submittedAt = request.time`, `updatedAt = request.time`, optional `ussdStatus`)
  - `-> 'cancelled'` (sets `updatedAt = request.time`, optional `ussdStatus`)
  - Telemetry-only update while `status` remains unchanged (owner sets `ussdStatus` and `updatedAt = request.time` without escalating financial/verification status)
- Treasurer/Admin Update (while `existing.status in ['initiated', 'awaiting_verification', 'under_review']`):
  - `-> 'under_review'` (optional `reconciliationStatus`)
  - `-> 'rejected'` (requires `rejectionReason.size() >= 2`, `verifiedByUid == auth.uid`, optional `reconciliationStatus == 'rejected'`)
  - `-> 'verified'` (requires `mpesaCode.size() >= 4`, `verifiedByUid == auth.uid`, `verifiedAt == request.time`, `postedEntityType in ['contribution', 'repayment', 'transaction']`, `postedEntityId.size() >= 1`, optional `reconciliationStatus`).

### 3.6 `treasurerSubmissions/{submissionId}` (Allies Treasurer M-Pesa Candidate Queue)
Written by **Allies Treasurer** Android app (`sourceApp: 'allies_treasurer'`) or Website SMS Intake (`sourceApp: 'website_sms_import'`). **Strictly readable/writable only by `role in ['treasurer', 'admin']` with `status == 'approved'` and `email_verified == true`.** Ordinary members have zero access.

| Field | Type | Description |
|---|---|---|
| `mpesaCode` | `string` | Uppercase M-Pesa code (4..40 chars). Immutable after create. |
| `senderName` | `string` | Parsed sender name from M-Pesa SMS (`<= 80`). Immutable. |
| `senderPhone` | `string` | Normalized or masked sender phone (`<= 32`). Immutable. |
| `amountKes` | `number` | Positive numeric KES amount (`> 0`). Immutable. |
| `recipientPhone` | `string` | Receiving number if present in SMS (`<= 32`). Immutable. |
| `recipientName` | `string` | Receiving name if present (`<= 80`). Immutable. |
| `txDate` | `string` | ISO date `YYYY-MM-DD` (4..20). Immutable. |
| `txTime` | `string` | Parsed time e.g. `8:15 PM` (`<= 20`). Immutable. |
| `smsReceivedAtIso` | `string` | Device SMS receipt ISO timestamp (`<= 40`). Immutable. |
| `rawSummary` | `string` | Short sanitized M-Pesa receipt snippet (`<= 300`). Never upload non-M-Pesa SMS. Immutable. |
| `matchedRequestId` | `string` | `paymentRequests/{id}` if correlated, else `''`. |
| `matchedMemberUid` | `string` | Correlated `memberUid` or `''`. |
| `matchedMemberName` | `string` | Correlated member display name or `''`. |
| `matchingResult` | `string` | `'exact_match' \| 'ambiguous_review' \| 'unmatched' \| 'duplicate_reference' \| 'mismatch'` |
| `matchingConfidence` | `number` | `0..100` |
| `matchingExplanation` | `string` | Human-readable rationale (`<= 300`). |
| `candidateRequestIds` | `string[]` | Up to 15 candidate `paymentRequests` IDs. |
| `processingStatus` | `string` | `'pending_review' \| 'auto_eligible' \| 'verified' \| 'rejected' \| 'duplicate_blocked'` |
| `sourceApp` | `string` | `'allies_treasurer' \| 'website_sms_import'` |
| `sourceDeviceId` | `string` | Sanitized installation/device tag (`<= 128`). Immutable. |
| `rejectionReason` | `string` | Mandatory (`>= 2` chars) when `processingStatus in ['rejected', 'duplicate_blocked']`. |
| `verifiedByUid` | `string` | Treasurer/Admin UID upon verify/reject. |
| `verifiedByName` | `string` | Treasurer/Admin name upon verify/reject. |
| `verifiedAt` | `timestamp \| null` | Server timestamp upon `'verified'`. |
| `postedEntityType` | `string` | `'contribution' \| 'repayment' \| 'transaction'` once verified. |
| `postedEntityId` | `string` | Posted contribution receipt / loan repayment receipt / transaction ID. |
| `receiptNumber` | `string` | Official issued receipt number (`SA-RCP-...`). |
| `submittedByUid` | `string` | Authenticated Treasurer/Admin UID (`== request.auth.uid`). Immutable. |
| `createdAt` | `timestamp` | `== request.time` |
| `updatedAt` | `timestamp` | `== request.time` |

### 3.7 Ledger, Receipts & Loans (`contributions`, `transactions`, `receipts`, `loans`, `repayments`)
When any payment is verified and posted:
- `category == 'contribution'`:
  - Creates `contributions/{id}` (75% `savingsAllocationKes`, 25% `growthAllocationKes`, `referenceCode: mpesaCode`, `receiptNumber`)
  - Creates up to 2 `transactions/{id}` rows (`contribution_savings` -> `individual_savings`; `contribution_growth` -> `group_growth`)
  - Creates `receipts/{id}` (`category: 'Weekly Contribution'`)
- `category == 'loan_repayment'`:
  - Creates `repayments/{id}` (principal/interest split; 3%/mo reducing balance interest -> `interest_income` / Group Growth)
  - Creates `transactions/{id}` (`loan_repayment`, `loan_interest`)
  - Creates `receipts/{id}` (`category: 'Loan Repayment'`)
  - Updates `loans/{loanId}` (`status = 'repaid_clearance_pending'` if balance <= KSh 0.50)
- `category == 'fine'`:
  - Creates `transactions/{id}` (`type: 'penalty_absence'`, `direction: 'credit'`, `fundCategory: 'penalty_income'`) + `receipts/{id}`
- `category == 'other'`:
  - Creates `transactions/{id}` (`type: 'adjustment'`, `direction: 'credit'`, `fundCategory: 'individual_savings' | 'group_growth'`) + `receipts/{id}`
- Always appends an immutable `auditLogs/{id}` entry and sends a `notifications/{id}` alert to `memberUid`.

### 3.8 Meetings, Attendance & RSVPs (`meetings`, `meetingResponses`, `attendance`)
- **`meetings/{meetingId}`**: Meeting schedule (`meetingNumber`, `title`, `date`, `time`, `venue`, `status: 'scheduled' | 'completed' | 'archived'`).
- **`meetingResponses/{meetingId}_{memberUid}`**: Pre-meeting RSVPs and apologies synced between Website and `AllyMember` (works any day of the week & safe for offline WorkManager retry queues without touching Monday penalty rules; `firestore.rules` allows `get` when `resource == null` if `responseId` ends with `_{auth.uid}` so first-time reads succeed):
  - Fields: `meetingId`, `meetingNumber`, `meetingDate`, `memberUid`, `memberName`, `memberCode`, `responseStatus` (`'attending' | 'apology' | 'tentative'`), `apologyReason`, `source` (`'website' | 'ally_member'`), `createdAt`, `updatedAt`.
- **`attendance/{YYYY-MM-DD}_{memberUid}`**: Strict Monday meeting check-in (`isMondayNairobi()`, 7:00 PM – 9:15 PM EAT rules; `proposedPenaltyKes` + `chairDecision` defaulted to `'pending'`).

### 3.9 Per-Member Notices & Notification Sync (`announcements`, `notifications`, `noticeReceipts`)
Every member receives unique, account-scoped notices and alerts synced directly between the Website and `AllyMember` even without opening the Website:
- **`announcements/{announcementId}`**: Active/archived group notices (`intendedAudience in ['all_approved', 'members_only']`, `recipientUids`, `category`, `publishedAtIso`, `publishedAtEatLabel`, `status: 'active' | 'archived'`).
  - `AllyMember` member query: `announcements` where `intendedAudience in ['all_approved', 'members_only']` (further filtered client-side if `recipientUids` is non-empty: `recipientUids.contains(auth.uid)` and `status != 'archived'`).
- **`notifications/{notificationId}`**: Per-member alerts (`targetUid == auth.uid`) automatically fanned out when:
  - an officer publishes a notice (`dedupeKey: "ann_<announcementId>_<uid>"`, `relatedEntityType: "announcement"`),
  - the Chairperson confirms attendance / approves apology / confirms penalty (`dedupeKey: "att_<attendanceId>_<decision>_<penalty>"`), or
  - a loan decision or payment verification completes.
  - `AllyMember` listens to `notifications` where `targetUid == auth.uid` to display unread notices & schedule local Android notifications offline/without visiting the website, and sets `read: true` once viewed.
- **`noticeReceipts/{announcementId}_{uid}`**: Per-member read acknowledgments (`noticeId`, `uid == auth.uid`, `readerName`, `acknowledgedAtIso`, `acknowledgedAt`).

---

## 4. Website -> AllyMember Deep-Link & Background USSD Contract

- **Scheme:** `allymember://pay`
- **Generated URI Format (`buildAllyMemberPayUri` in `src/lib/portalService.ts`):**
  ```text
  allymember://pay?requestId=<ID>&category=<category>&categoryId=<CATEGORY_ID>&targetFund=<fund>&amountKes=<int>&currency=KES&sim=<0|1|2>&ussd=*334%23&mode=background&treasurerPhone=<phone>&treasurerName=<name>&memberCode=<code>&memberName=<name>
  ```
- **Security & Routing Rules:**
  1. Website **always** saves `paymentRequests/{requestId}` (`status: 'initiated'`, `selectedSimSlot`, `category`, `amountKes`, `treasurerPhone`) to Firestore **before** triggering `AllyMember`.
  2. Website prevents duplicate active requests on double-click/retry by checking open `'initiated'` requests (`findReusableOpenPaymentRequest`) and blocking duplicate `'awaiting_verification'` duplicates.
  3. **AllyMember MUST NOT trust query parameters for authorization, user identity, or final payment details.** Upon receiving a trigger, `AllyMember` verifies Firebase Auth (`email_verified == true`, `status == 'approved'`), loads `paymentRequests/{requestId}` (`memberUid == auth.uid`, `status in ['initiated', 'awaiting_verification']`), and verifies `treasurerPhone` against `officialContacts/support`.
  4. Safaricom USSD dialing (`*334#`) runs locally on Android (`TelecomManager` / `Intent.ACTION_CALL` subject to device `CALL_PHONE` permission & `selectedSimSlot`); **no M-Pesa PINs are ever requested, logged, or stored**.

### 4B. Background / In-Dashboard `*334#` Execution (Never Leave the Website)
Because Android Chrome blocks hidden `<iframe>` custom-scheme navigation after asynchronous Firestore writes, a browser alone cannot force a closed native app to place a background call without user action unless `AllyMember` uses **one or both** of these patterns:
1. **Primary — Firestore Background Listener (`PaymentTriggerService`):**
   - `AllyMember` keeps a lightweight foreground-service / WorkManager-backed Firestore snapshot listener on `paymentRequests` (`whereEqualTo("memberUid", auth.uid).whereEqualTo("status", "initiated")`).
   - The instant the member clicks **Initiate & Dial `*334#` via AllyMember** on the Website, `AllyMember` detects the newly created `paymentRequests/{requestId}`, validates `createdAt` is recent, and immediately dials `*334#` on `selectedSimSlot` via `TelecomManager.placeCall(Uri.parse("tel:" + Uri.encode("*334#")), extras)` (selecting the PhoneAccountHandle matching SIM 1 or SIM 2).
   - Because `TelecomManager` places the USSD call without launching an `AllyMember` UI `Activity`, the **Safaricom USSD pop-up appears directly over the Website dashboard**.
2. **Secondary — Translucent Deep-Link Trampoline (`mode=background`):**
   - When the member taps **Dial `*334#` in Background via AllyMember** (`allymember://pay?...&mode=background`), `AllyMember` routes the deep link to a dedicated **translucent, no-history Activity** (`android:theme="@android:style/Theme.Translucent.NoTitleBar"`, `android:noHistory="true"`).
   - That trampoline Activity fetches `paymentRequests/{requestId}`, places `*334#` on `selectedSimSlot`, and immediately calls `finish()` so `AllyMember`'s own dashboard never opens over the Website.

### 4C. Payment Overlay Status Lifecycle (Website + `202626` / `#2026#` USSD Entry)
- While `AllyMember` prepares `*334#` via its Accessibility Service / translucent overlay, it updates `paymentRequests/{requestId}.ussdStatus` (and optional `preparationNote`) in Firestore using these exact allowed values:
  1. `request_received` -> Website shows `"Preparing your M-Pesa payment. Please wait."` (`Payment request received`)
  2. `preparing_ussd` -> Website shows `"Preparing your M-Pesa payment. Please wait."` (`Payment preparation started`)
  3. `waiting_mpesa_confirmation` -> `Waiting for M-Pesa confirmation` (Safaricom M-Pesa PIN prompt is active; **never** capture or store PINs)
  4. `payment_confirmed` -> `Payment confirmed` (USSD step completed; contribution/loan ledger still remains unposted until Treasurer SMS verification marks `status: 'verified'`)
  5. `cancelled` -> `Payment cancelled`
  6. `failed` -> `Payment failed`
  7. `timed_out` -> `Preparation timed out`
- **Direct USSD Code Entry (`202626` or `#2026#`):** When a member dials `202626` or `#2026#` inside `AllyMember` (intercepted via `CallRedirectionService` and OEM dialer `AccessibilityService`) and selects a payment option (Weekly Contribution, Inattendance Penalty Fee, Late Penalty Fee, or Loan Repayment), `AllyMember` creates an authenticated `paymentRequests/{requestId}` (`source: 'ally_member'`, `status: 'initiated'`, `treasurerPhone` read from `officialContacts/support`), shows its translucent M-Pesa preparation overlay, drives `*334#`, and updates `ussdStatus` through the same lifecycle above.

---

## 5. Multi-Signal Matching Rules (`Allies Treasurer` & Website Queue)

Because Safaricom M-Pesa confirmation SMS messages **do not contain** `paymentRequests/{requestId}`, `Allies Treasurer` and Website matching MUST follow the deterministic rules in `src/lib/integrationMatching.ts`:

1. **Inbound Filter Only:** Ignore outbound "sent to" messages, promotional texts, failed payment notices, and non-M-Pesa messages. Never upload non-M-Pesa SMS content to Firebase.
2. **Duplicate Transaction Code Block:** Check `mpesaCode` (case-insensitive) against posted `contributions.referenceCode`, `transactions.referenceNumber`, and verified `paymentRequests.mpesaCode`. If already present -> `matchingResult = 'duplicate_reference'`, `processingStatus = 'duplicate_blocked'`.
3. **Recipient Phone Verification:** If `recipientPhone` is extracted and `officialContacts/support.treasurerPhone` is set, normalize Kenyan formats (`07xx`, `01xx`, `+2547xx`, `2547xx`, masked `0712***890`) and reject mismatches (`matchingResult = 'mismatch'`).
4. **Exact Amount Filter:** Candidate `paymentRequests` must match `Math.round(req.amountKes) == Math.round(candidate.amountKes)`.
5. **Sender Name Alone Is NEVER Sufficient Proof:** A candidate matching *only* `senderName` without independent corroboration (`mpesaCode` already submitted on request OR normalized `senderPhone` matching member's registered phone in `users/{uid}/private/info` OR explicit `preferredRequestId`) MUST be classified as `'ambiguous_review'` (`processingStatus = 'pending_review'`), never `'exact_match'` or `'auto_eligible'`.
6. **Multiple Candidates:** If >1 pending request matches with close scores (`< 15` points gap) -> `'ambiguous_review'` with `candidateRequestIds` populated for Treasurer manual selection.
7. **Unmatched Incoming Payment:** If no pending `paymentRequest` matches -> `'unmatched'` (`processingStatus = 'pending_review'`). Treasurer can pair it manually or record it via the Treasurer Desk.

---

## 6. Idempotent Verification & Receipt Sync Back to Android Apps

1. Before posting ledger records, `verifyAndPostPaymentRequest()` executes a live `getDoc(doc(db, 'paymentRequests', requestId))` check to block concurrent double-verification if both the Website and `Allies Treasurer` act on the same request.
2. Both `paymentRequests/{requestId}` and `treasurerSubmissions/{submissionId}` (when linked) are updated in one atomic `writeBatch` to `'verified'` with `postedEntityType`, `postedEntityId` (`receiptNumber`), `verifiedByUid`, `verifiedByName`, and `verifiedAt`.
3. `AllyMember` and `Allies Treasurer` listen to `paymentRequests` and `treasurerSubmissions` / `receipts` in real time to reflect **Verified + Receipt Number** or **Rejected + Rejection Reason** immediately.
4. Note on Cloud Functions: `/functions/src/index.ts` in this repository is currently a retired stub (`export {}`) while Firebase runs Spark-compatible client-authoritative Treasurer verification protected by `firestore.rules`. If automated server-side verification of `auto_eligible` `treasurerSubmissions` is later deployed on Blaze plan, it must call the exact same duplicate-reference check and batch writes (`contributions` / `transactions` / `receipts` / `auditLogs`) under Admin SDK.

---

## 7. Remaining Work Required in Separate Android Projects

This AI Studio workspace contains **only the Website portal**. Complete these corresponding tasks inside the two separate Android repositories:

### A. In `AllyMember` Android Repository
1. Ensure `google-services.json` points to Firebase project **`success-allies-2026-za`**.
2. Implement **Section 4B** background `*334#` execution: a Firestore listener (`paymentRequests` where `memberUid == auth.uid && status == 'initiated'`) plus a translucent `noHistory` `allymember://pay` (`mode=background`) trampoline Activity that reads `requestId`, verifies signed-in Firebase user (`email_verified == true`, `status == 'approved'`), loads `paymentRequests/{requestId}` + `officialContacts/support`, dials `*334#` on `selectedSimSlot` via `TelecomManager` (`CALL_PHONE`), and calls `finish()` so Safaricom's pop-up appears over the Website dashboard.
3. Implement **Section 3.9** notice & notification sync: subscribe to `announcements` (`intendedAudience in ['all_approved', 'members_only']`) and per-member `notifications` (`targetUid == auth.uid`) so members receive local Android notifications and read all notices offline inside `AllyMember` without visiting the Website.
4. Keep `submitPaymentMpesaCode` aligned with `paymentRequests` update rules (updating only `mpesaCode`, `submittedAt = FieldValue.serverTimestamp()`, `status = "awaiting_verification"`, `updatedAt = FieldValue.serverTimestamp()`).
5. Sync `meetingResponses/{meetingId}_{memberUid}` using `WorkManager` offline retry queue for **Confirm Attendance** / **Send Apology**.
6. Build release APK and configure `VITE_ALLY_MEMBER_APK_URL` in Website environment if distributing directly.

### B. In `Allies Treasurer` Android Repository
1. Ensure `google-services.json` points to Firebase project **`success-allies-2026-za`**.
2. Enforce role gate on login (`users/{uid}.role in ['treasurer', 'admin']` and `status == 'approved'` and `email_verified == true`).
3. Subscribe to open `paymentRequests` (`status in ['initiated', 'awaiting_verification', 'under_review']`), `directory`, `officialContacts/support`, and authorized member phones (`users/{uid}/private/info`) for multi-signal matching.
4. Keep existing M-Pesa SMS detection & encrypted local Room/SQLite store intact; respect Android SMS / Notification Listener permission rules (never use hidden Accessibility Services; never transmit non-M-Pesa SMS).
5. Run the Section 5 multi-signal matcher locally and push matched/ambiguous/unmatched candidates to `treasurerSubmissions/{submissionId}` (`submittedByUid == auth.uid`, `processingStatus in ['pending_review', 'auto_eligible', 'duplicate_blocked']`).
6. Listen to `treasurerSubmissions` + `paymentRequests` so Website Treasurer verifications, receipt numbers, and rejections reflect immediately on the Treasurer's phone.
7. When posting directly from the Treasurer Android app (authorized `role in ['treasurer', 'admin']`), follow the exact atomic writes for `contributions` / `transactions` / `receipts` / `repayments` / `auditLogs` / `paymentRequests` / `treasurerSubmissions` defined in Section 3.5–3.7 and `firestore.rules`.

---

## 8. Firebase Rules & Deployment Checklist

Before testing Android writes against production Firestore:
1. Deploy updated `firestore.rules` (includes `treasurerSubmissions` and `meetingResponses`):
   ```bash
   firebase deploy --only firestore:rules
   ```
2. Build and deploy updated Website bundle:
   ```bash
   npm run build && firebase deploy --only hosting
   ```
