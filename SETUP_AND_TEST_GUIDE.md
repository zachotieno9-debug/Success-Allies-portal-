# Success Allies — Group Management Portal Setup & Test Guide

## 1. Connected Firebase Services (`success-allies-2026-za`)
- **Connected & Active**:
  - **Firebase Authentication**: Email/Password sign-up, sign-in, password reset, email verification, and session persistence.
  - **Cloud Firestore (`(default)` in `africa-south1`)**: Stores users, isolated PII subcollection (`/users/{uid}/private/info`), directory, configurable group policy, meetings, minutes, contributions, immutable ledger transactions, digital receipts, loans, repayments, announcements, and audit logs.
- **Intentionally Not Connected**:
  - **Firebase Storage**: Disabled for v1; official logo is served from `public/success-allies-logo.jpg`.
  - **Cloud Functions / Admin SDK Custom Claims**: Not enabled on the Spark free plan; role enforcement runs via `firestore.rules` with verified email + `/users/{uid}` role checks.
  - **M-Shwari / Safaricom API**: Not integrated; all M-Shwari records are marked as manually entered by the Treasurer.

## 2. Testing Workflow (Dummy Records Only)
1. **Activate Administrator**:
   - Register `zachotieno9@gmail.com` in the portal, verify the email link, click **Refresh Status**, and click **Activate Administrator Workspace**.
2. **Test Pending Member Registration**:
   - Register test accounts for David Oliver, John Okise, and Raymax using test emails you control.
   - Verify each account begins in `pending` state and cannot read or write group financial collections.
3. **Approve & Assign Roles**:
   - Sign in as Administrator / Chairperson -> **Chairperson & Admin → Members & Roles**.
   - Assign `chairperson` (David Oliver), `treasurer` (John Okise), `secretary` (Zacheus Okoth), and `member` (Raymax).
4. **Verify Accounting & Privacy**:
   - As Treasurer, post a dummy **KSh 200** contribution -> verify **KSh 50 (25%) Growth** and **KSh 150 (75%) Individual Savings** split and download the numbered PDF receipt.
   - Post a reversal entry and verify posted transactions cannot be deleted.
   - Sign in as Member (Raymax) on a Samsung A06 mobile browser -> verify only Raymax's savings, receipts, and approved minutes are visible.
5. **Security Verification**:
   - Review `security_spec.md` and `firestore.rules.test.ts` (Dirty Dozen adversarial checks) via Firebase Console Rules Playground or Local Emulator Suite before entering real group funds.

## 3. Production Launch (After Member Consultation)
1. Purge all dummy test records from Firestore and remove test accounts.
2. Register the four real member accounts, verify emails, and assign verified roles.
3. Build and deploy to Firebase Hosting (`https://success-allies-2026-za.web.app`):
   ```bash
   npm run build
   firebase deploy --only hosting,firestore:rules
   ```
