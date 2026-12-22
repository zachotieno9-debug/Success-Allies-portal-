# SUCCESS ALLIES – WEBSITE SMART USSD INTEGRATION REPORT

**Firebase Project ID:** `success-allies-2026-za`  
**Live Website Portal URL:** `https://success-allies-2026-za.web.app`  
**Contract Version:** 2.1 (`SUCCESS_ALLIES_INTEGRATION_CONTRACT.md`)  

---

## 1. Project & Architecture Verification

- Verified `.firebaserc`, `firebase-applet-config.json`, `src/lib/firebaseApp.ts`, and `src/lib/integration.test.ts` all target the single shared Firebase project **`success-allies-2026-za`** without modifying or duplicating project credentials.
- Preserved the core financial security architecture: neither the Website client actions for ordinary members nor `AllyMember` can mint posted ledger entries (`contributions`, `transactions`, `receipts`, `repayments`, `loans`) directly. Every payment must pass Treasurer/Admin verification (`treasurerSubmissions` / `paymentRequests` -> atomic `writeBatch` with duplicate M-Pesa code checks and immutable `auditLogs`).
- Confirmed Safaricom **Daraja STK Push is NOT implemented** in this upgrade: Master Prompt 1 specifies **Smart USSD (`*334#`) via `AllyMember`** rather than server-side Daraja API calls, and no Daraja API credentials or Blaze Cloud Functions webhook backend exist in this project.

---

## 2. Root Causes Identified & Fixed

### A. Meeting Registration ("Register as Present" / "Send Apology") Permission Error
- **Root Cause:** `submitMeetingResponse` reads `meetingResponses/{meetingId}_{uid}` (`getDoc`) prior to creating or updating the RSVP/apology document. Previously, `firestore.rules` evaluated `existing().memberUid == request.auth.uid` on `allow get`, which failed with `Missing or insufficient permissions` whenever `resource == null` (first-time RSVP or apology). Additionally, `submitSelfAttendanceCheckIn` needed `chairDecision: 'pending'` explicitly permitted in `/attendance/{attendanceId}` update `affectedKeys`, and empty fallback metadata needed clamping.
- **Fix Applied:**
  - Updated `/meetingResponses/{responseId}` `allow get` in `firestore.rules` to permit reads when `(resource == null && responseId.matches('^[a-zA-Z0-9_\\-]+_' + request.auth.uid + '$')) || existing().memberUid == request.auth.uid || isOfficer()`.
  - Updated `/attendance/{attendanceId}` member update rule in `firestore.rules` to permit `'chairDecision'` (strictly locked to `'pending'`).
  - Hardened `submitSelfAttendanceCheckIn` and `submitMeetingResponse` in `src/lib/portalService.ts` with safe non-empty fallback strings for `meetingNumber`, `displayName`, and `memberCode`.

### B. Member Dashboard Approved Roster Visibility
- **Root Cause:** `MemberWorkspace` received the `directory` snapshot but only used it for loan eligibility metrics and did not display approved group members and roles on the dashboard. `MemberDirectoryView` also displayed non-approved entries (e.g. `suspended`).
- **Fix Applied:**
  - Added an **Approved Group Members & Roles** card directly on the Member Dashboard (`MemberWorkspace.tsx` Overview tab) displaying only `status === 'approved'` members with `displayName`, `memberCode`, `role`, and `joinedDate` — strictly **zero PII** (no phone numbers, emails, `mpesaName`, or balances).
  - Filtered `MemberDirectoryView` in `SharedViews.tsx` strictly to `m.status === 'approved'`.

### C. Registered M-Pesa Name (`mpesaName`) Support & Treasurer Matching
- **Root Cause:** Members whose Safaricom M-Pesa registered SIM name differs from their Success Allies portal name (e.g., portal `Zacheus Okoth` vs M-Pesa SMS `Zacheus Otieno`) could not store their M-Pesa name for verification matching.
- **Fix Applied:**
  - Added optional `mpesaName` to `UserAccount`, `UserPrivateProfile`, and `PaymentRequestRecord` (`memberMpesaName`), synced via `ProfileSettingsView` (`updateOwnProfile`) to both `users/{uid}` and `users/{uid}/private/info`.
  - Updated `firestore.rules` to validate optional `mpesaName` (max 80 chars) and granted `isTreasurer()` (`treasurer` | `admin`) read access on `users/{uid}/private/info` so `Allies Treasurer` and Website Treasurer Desk can correlate registered phones and `mpesaName` values while keeping ordinary members and the Secretary blocked.
  - Updated `matchTransactionToPaymentRequests` (`src/lib/integrationMatching.ts`) and `parseMpesaSms` / `parseMultipleMpesaSms` (`src/lib/accounting.ts`) to match against both `displayName` and `mpesaName`, while strictly enforcing the invariant that **sender name alone (`mpesaName` or `displayName`) NEVER yields `exact_match` or `auto_eligible`** without phone, submitted code, or explicit request corroboration.

### D. Smart USSD Payment Request v2 & Deterministic Category Routing
- **Fix Applied:**
  - Added `resolvePaymentCategoryMetadata` mapping each button (`contribution`, `fine`, `loan_repayment`, `other`) to deterministic `categoryId` (`WEEKLY_CONTRIBUTION`, `MEETING_PENALTY`, `LOAN_REPAYMENT`, `OTHER_GROUP_PAYMENT`), `categoryName`, and `targetAccount`.
  - Extended `paymentRequests` creation (`createPaymentRequest`), deep-link URI builder (`buildAllyMemberPayUri`), and `firestore.rules` with optional v2 fields (`categoryId`, `categoryName`, `currency: 'KES'`, `memberMpesaName`, `targetAccount`, `expiresAtIso`, `schemaVersion: '2.0'`, `ussdStatus`, `reconciliationStatus`) while preserving 100% backwards compatibility with v1 Android payloads.
  - Added `updatePaymentRequestUssdStatus`, expiry checks in `findReusableOpenPaymentRequest`, and real-time `reconciliationStatus` updates during Treasurer verification/rejection.

---

## 3. Implementation Status Matrix

| Capability | Status | Scope / Notes |
|---|---|---|
| Firebase Project Alignment (`success-allies-2026-za`) | **Fully Implemented (Website & Rules)** | Verified in `firebase-applet-config.json`, `.firebaserc`, and tests. |
| Meeting Registration & Apology Permission Fix | **Fully Implemented (Website & Rules)** | Fixed `meetingResponses` `allow get` on `resource == null`, `attendance` `chairDecision`, and fallback strings. Requires `firebase deploy --only firestore:rules`. |
| Approved Group Members & Roles on Member Dashboard | **Fully Implemented (Website)** | Strictly `status === 'approved'`, zero PII exposed. |
| Optional Registered M-Pesa Name (`mpesaName`) & Matching | **Fully Implemented (Website & Rules)** | Profile edit UI, `users/{uid}` + `private/info` sync, Treasurer read rules, multi-signal matcher & SMS parser support. |
| Smart USSD v2 `paymentRequests` & `allymember://pay` Params | **Fully Implemented (Website & Rules)** | Deterministic `categoryId`/`targetAccount`, 12h expiry, `ussdStatus`/`reconciliationStatus` rules, backwards-compatible with v1. |
| Native Background `*334#` Dialing & Offline Sync in `AllyMember` | **Pending Separate Android Repo** | Android Kotlin/Compose code is outside this workspace; must implement Section 4B & `categoryId`/`mpesaName` handling in the `AllyMember` project. |
| Native SMS M-Pesa Listener in `Allies Treasurer` | **Pending Separate Android Repo** | Android SMS reader & `users/{uid}/private/info` phone/`mpesaName` correlation must be synced in the `Allies Treasurer` project. |
| Safaricom Daraja STK Push | **Intentionally Not Implemented** | Excluded per Master Prompt 1 (Smart USSD via `AllyMember` is the selected method; no Daraja credentials/backend exist). |

---

## 4. Modified & Added Files

- `src/types/portal.ts`
- `firebase-blueprint.json`
- `firestore.rules`
- `firestore.rules.test.ts`
- `src/lib/integrationMatching.ts`
- `src/lib/accounting.ts`
- `src/lib/portalService.ts`
- `src/components/AuthenticatedPortal.tsx`
- `src/components/SharedViews.tsx`
- `src/components/MemberWorkspace.tsx`
- `src/components/TreasurerWorkspace.tsx`
- `src/lib/integration.test.ts`
- `SUCCESS_ALLIES_INTEGRATION_CONTRACT.md`
- `SUCCESS_ALLIES_WEBSITE_INTEGRATION_REPORT.md` *(new)*

---

## 5. Production Deployment Checklist (Google Cloud Shell)

Deploy the updated Firestore security rules and Hosting bundle together:
```bash
npm run build && firebase deploy --only firestore:rules,hosting
```
