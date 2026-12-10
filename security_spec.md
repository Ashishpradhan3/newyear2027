# Security Specification — New Year 2027 Gala RSVP & QR Pass

## 1. Data Invariants

1. **Host Admin Gate**: Only the verified host email (`ashishpradhan0311@gmail.com` with `request.auth.token.email_verified == true`) can list all passes, read PII contacts, check guests in/out, update event settings, or access Google Forms/Sheets sync configuration.
2. **PII Isolation (Split Collection)**: Guest phone numbers and private notes live exclusively in `/pass_contacts/{passId}` and are NEVER exposed to unauthenticated users or other guests.
3. **Atomic Registration**: Creating `/pass_contacts/{passId}` requires `existsAfter(/databases/$(database)/documents/passes/$(passId))` in the same Firestore batch so orphaned PII records cannot exist.
4. **Immutable Core Fields**: `passId`, `source`, and `createdAt` can never be altered after creation. Timestamps must strictly equal `request.time`.
5. **Anti-Spoofing Registration**: Public RSVP creation can ONLY create passes with `checkedIn == false`, `syncedToGoogle == false`, and `source == 'web_form'`.
6. **Strict Path & Schema Validation**: Every document ID matches `^[a-zA-Z0-9_\-]+$` (<= 128 chars), every string enforces explicit `.size()` bounds, and every payload enforces `keys().hasAll(...)` and `keys().hasOnly(...)`.

## 2. The "Dirty Dozen" Attack Payloads (All Must Return PERMISSION_DENIED)

1. **Unverified Admin Email Spoof**: Authenticated user with email `ashishpradhan0311@gmail.com` but `email_verified: false` attempting `list` on `/passes`.
2. **Guest Roster Scraping**: Unauthenticated or non-host user attempting `list` on `/passes`.
3. **PII Leak Attempt**: Unauthenticated or non-host user attempting `get` or `list` on `/pass_contacts/NY27-TEST01`.
4. **Self Check-In Bypass**: Unauthenticated guest creating `/passes/NY27-FAKE01` with `checkedIn: true`.
5. **Shadow Ghost Field Injection**: Guest creating `/passes/NY27-GHOST1` with extra field `isAdmin: true`.
6. **Oversized String Resource Exhaustion**: Guest creating `/passes/NY27-HUGE01` with `familyName` length > 80 chars.
7. **ID Poisoning**: Creating `/passes/../../bad$id` with invalid characters or length > 32.
8. **Client Timestamp Forgery**: Creating `/passes/NY27-TIME01` with a forged past `createdAt` instead of `request.time`.
9. **Orphaned PII Contact**: Creating `/pass_contacts/NY27-ORPHAN` without creating `/passes/NY27-ORPHAN` in the same atomic batch.
10. **Non-Host Check-In Mutation**: Non-host user attempting `update` on `/passes/NY27-TEST01` to toggle `checkedIn`.
11. **Immutable Field Tampering**: Host attempting `update` on `/passes/NY27-TEST01` modifying `createdAt` or `passId`.
12. **Private Settings Exfiltration**: Non-host user attempting `get` on `/host_settings/google_sync`.
