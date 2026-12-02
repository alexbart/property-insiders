# M008 Slice 2 — Local UAT administrator and role checks

Use the existing seeded `property_insiders_uat` database. Preserve the portfolio during account setup. Create or confirm `admin@property-insiders.com` in a separate test Supabase project or a local Supabase instance with a fresh UAT-only password. Keep passwords and provider keys in approved local secret storage.

Load these settings in an untracked local environment before running the provisioning command.

| Setting | Purpose |
| --- | --- |
| `NODE_ENV=development` and `UAT_MODE=true` | Select local UAT |
| `UAT_DATABASE_URL` | Exact native loopback URL for the seeded local UAT database |
| `UAT_SUPABASE_URL` | Isolated test Auth project origin or local Supabase origin |
| `UAT_SUPABASE_SERVICE_ROLE_KEY` | Server-only service credential for the isolated project |

Run `pnpm --filter @property-insiders/backend auth:provision:uat <verified-auth-uuid> admin@property-insiders.com ADMIN`. The command checks the database identity and dataset marker, rejects the production Auth project and invokes the existing confirmed-identity provisioner.

For the backend runtime, set `DATABASE_URL` to the same UAT database and `SUPABASE_URL` and `SUPABASE_ANON_KEY` to the isolated test provider. Set the frontend Auth URL and publishable key for that same provider. Use the existing local API and frontend endpoints. Do not send test credentials to production or modify production configuration.

Record evidence for successful login and the ADMIN role, unauthenticated and unauthorised denial, existing-session denial after deactivation, and role updates. User creation through the application registers a pending profile. Test credential provisioning remains a separate provider operation. Verify isolation using isolated provider configuration and an unauthorised or foreign-project token in the disposable harness. Recount the portfolio after local testing.

M006 remains open. All five production restrictions remain disabled and the PR #38 retry remains separately gated.