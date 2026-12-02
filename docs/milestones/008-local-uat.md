# M008 Slice 1 — Local UAT portfolio

Keep the existing development database `property_insiders`. Reserve a separate local database named `property_insiders_uat` for the synthetic portfolio. Apply the existing application migrations to that database before the seed. Use a separate local backend environment file and a local Supabase Auth instance or dedicated test Auth project. Keep the file untracked and use the test provider in both the backend and frontend.

### Local environment settings

Set the backend application database and the UAT CLI connection to the dedicated database. Use your local PostgreSQL credentials in the untracked environment file.

    NODE_ENV=development
    DATABASE_URL=postgresql://LOCAL_USER:LOCAL_PASSWORD@127.0.0.1:5432/property_insiders_uat?schema=public
    UAT_DATABASE_URL=postgresql://LOCAL_USER:LOCAL_PASSWORD@127.0.0.1:5432/property_insiders_uat?schema=public
    UAT_MODE=true
    SUPABASE_URL=<isolated-test-auth-url>
    SUPABASE_ANON_KEY=<isolated-test-auth-publishable-key>

Set the frontend's VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to that same test provider. Point VITE_API_URL to the local backend. Any service-role credential belongs in the local backend environment.

The seed CLI reads `UAT_DATABASE_URL` explicitly and requires `UAT_MODE=true`. Set the URL to the dedicated database on loopback, with `schema=public` if specified. The command refuses production mode, remote endpoints, alternative databases and unexpected URL options. It verifies the live database name and address before acquiring locks or making changes. The ordinary application `DATABASE_URL` is separate from the seed target. For a local Docker PostgreSQL instance with a loopback-published port, set `UAT_DOCKER_SERVER_IP` to the exact container IPv4 address reported by your local Docker engine. The URL must still use loopback and the connected database name and server address must both match. Native PostgreSQL requires no Docker setting.

After approval, run the following commands from the repository root with the appropriate environment already loaded.

```pwsh
pnpm --filter @property-insiders/backend db:seed:uat seed:kenya-portfolio-v1
pnpm --filter @property-insiders/backend db:reset:uat reset:kenya-portfolio-v1
```

The seed installs five properties, five buildings, 60 units, 40 tenants, four landlords, six contractors, six ownership episodes, 45 leases and a dataset audit record. The five expired leases precede their active renewals. The first property has a historical ownership transfer. IDs and quantities are fixed, and date offsets use the Nairobi date captured at first install. A repeat verifies the recorded inventory and leaves the existing dataset intact.

The reset is transactional and limited to the exact tracked dataset in an otherwise empty dedicated database. It refuses a missing marker, changed inventory, extra schema, or a dependency outside the verified table list. It preserves migrations and the authorisation catalogue. Once UAT journeys or account linking modify the fixture, use a separately approved disposal and rebuild of that dedicated database. Treat reset as destructive and stop the UAT app before attempting it.

Authentication accounts, financial movements, maintenance requests, work orders and inspections are outside this initial portfolio seed. Provision synthetic identities through the separate test Auth provider before running role journeys. Use the application to create the related workflow records so their normal posting and audit rules apply.

[Supplied Property Insiders logo](https://res.cloudinary.com/dqumfdwvz/image/upload/v1795848824/propertyinsiders_mogp0s.jpg)

M006 remains open. Former-owner disclosures, landlord financial reporting, property-manager financial access, automatic deletion and production penalty posting remain disabled. The PR #38 retry remains separately gated.