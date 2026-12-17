# CardVault

A Next.js sports-card inventory app for a single card business. It tracks purchases, sales, trades, photos, show results and net spend. Predictions stay separate from recorded prices.

## Local setup

1. Install Node.js and PostgreSQL. Create an empty development database.
2. Run `npm ci`.
3. Set `DATABASE_URL` and `DIRECT_DATABASE_URL` to your development PostgreSQL connection strings. Set a unique `NEXTAUTH_SECRET` and set `NEXTAUTH_URL` to `http://localhost:3000`. Keep credentials outside source control.
4. Run `npx prisma db push` against that empty database and then `npm run dev`.
5. Open [the local app](http://localhost:3000) and register a new account.

Run `npm run check` for TypeScript checks. Review dependencies, registration, session security, data handling and provider permissions before hosting. Use separate databases and keys for development and production.

This is a standalone source snapshot. Personal records, exports, deployment credentials, account configuration, tests using owner-specific examples, and the private repository history are excluded. Provider integrations require your own accounts and credentials. The hosted coding-agent workflows are outside this snapshot.
