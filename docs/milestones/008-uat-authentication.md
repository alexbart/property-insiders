# M008 Slice 2 — Local UAT administrator and role checks

Use the existing seeded `property_insiders_uat` database. Preserve the portfolio during account setup. Create or confirm `admin@property-insiders.com` in the `propertyinsiders-uat` Supabase project (`zewpacxxgskuwcmrhmfh`), another dedicated test project, or a local Supabase instance with a fresh UAT-only password. Keep passwords and provider keys in approved local secret storage.

Load these settings in an untracked local environment before running the provisioning command.

| Setting | Purpose |
| --- | --- |
| `NODE_ENV=development` and `UAT_MODE=true` | Select local UAT |
| `UAT_DATABASE_URL` | Exact native loopback URL for the seeded local UAT database |
| `UAT_SUPABASE_URL` | Isolated test Auth project origin or local Supabase origin |
| `UAT_SUPABASE_SERVICE_ROLE_KEY` | Server-only service credential for the isolated project |

Run `pnpm --filter @property-insiders/backend auth:provision:uat <verified-auth-uuid> admin@property-insiders.com ADMIN`. The command checks the database identity and dataset marker, validates the Auth URL and invokes the existing confirmed-identity provisioner. It writes the application profile to the seeded local database.

For the backend runtime, set `DATABASE_URL` to the same UAT database and `SUPABASE_URL` and `SUPABASE_ANON_KEY` to the isolated test provider. Set the frontend Auth URL and publishable key for that same provider. Use the existing local API and frontend endpoints. Do not send test credentials to production or modify production configuration.

Record evidence for successful login and the ADMIN role, unauthenticated and unauthorised denial, existing-session denial after deactivation, and role updates. User creation through the application registers a pending profile. Test credential provisioning remains a separate provider operation. Verify isolation using isolated provider configuration and an unauthorised or foreign-project token in the disposable harness. Recount the portfolio after local testing.

M006 remains open. All five production restrictions remain disabled and the PR #38 retry remains separately gated.
## Local UAT password option

Use this option for the native loopback PostgreSQL UAT database when no Supabase test provider is available. The backend requires development mode, `UAT_MODE=true`, `UAT_PASSWORD_AUTH=true`, the exact seeded database and a loopback request. Vercel and production runtime environments retain the regular Auth flow. The frontend option is available only in Vite development mode.

Set `UAT_PASSWORD_AUTH=true` in the untracked backend `.env.uat.local` and `VITE_UAT_PASSWORD_AUTH=true` in the untracked frontend `.env.uat.local`. Keep the backend database URL and frontend API URL on loopback. Load the backend settings and a fresh `UAT_ADMIN_PASSWORD` through local secret handling, then run `pnpm --filter backend auth:seed:uat-password`. The command verifies the existing dataset marker before adding one administrator. It stores a salted password hash and refuses to overwrite an existing account.

From the repository root, run `pnpm dev:uat`. It loads the two `.env.uat.local` files, verifies the existing dataset, and starts both apps on loopback. The backend port comes from `PORT`, and the frontend port comes from `CORS_ORIGIN`. Set `VITE_API_URL` to the local backend port. Open the URL printed by Vite and use Ctrl+C to stop both processes. Sign in as `admin@property-insiders.com` with the UAT-only password. The browser keeps the token in memory. Reloading requires sign-in again. Tokens expire after one hour and are revoked on logout or account status changes. Password recovery and profile credential editing are unavailable in this mode.

Provisioning adds two local Auth tables and an administrator audit event. The base portfolio stays in place. The seed reset refuses the modified dataset after account setup.
### Activate a pending local test user

In User Management, use Add User to select roles from the assignable catalogue. The profile begins as Pending. In the local UAT password mode, use Set UAT password on that pending profile and enter a unique password of at least 8 characters. The action installs a salted hash and activates the profile in one transaction. The UAT_PASSWORD_ACTIVATED audit event records the administrator and status transition.

When operating in production, use the Supabase invitation and identity verification workflow. Keep test credentials out of production and have users set their own production password through the provider.
