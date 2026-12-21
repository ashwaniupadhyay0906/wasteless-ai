# Security notes (WAI v.1.02)

- **Sessions**: HttpOnly, SameSite cookies + CSRF token; Bearer tokens for API clients; scrypt password hashes;
  TOTP two-step verification with QR code and recovery codes; account lockout.
- **API keys**: SHA-256 hashed, shown once, scopes `read` / `pos` / `iot` / `write`; read-only keys cannot change data.
- **Secrets** (AI, SMS, social, payment keys): AES-256-GCM in the database, key derived from `JWT_SECRET`;
  only hints are ever returned to the browser.
- **View as user**: super admins only, never as another admin, 1-hour session, read-only, both start and stop audited.
- **Volunteer logins** can reach only the volunteer panel.
- **Webhooks** are HMAC-SHA256 signed; private-network URLs are refused in production.
- **Twilio / Razorpay / Telegram** callbacks are signature- or secret-checked.
- **Tamper-proof ledger**: every delivery, donor collection, receipt and certificate is hash-chained; `/verify` and the
  transparency page show if anything was altered.
- **Privacy (DPDP Act 2023)**: consent at registration, data export (`/api/me/export`), account deletion
  (`/api/me/delete`), roll numbers in RSVP and research exports are hashed / anonymised, hotspots are private.
- **Headers**: Content-Security-Policy, X-Frame-Options DENY, nosniff, strict referrer, Permissions-Policy.
- Run `npm run security-check` before a release and `npm run load-test` against a staging server.
