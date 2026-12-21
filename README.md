# Meta Ads Lead Dashboard & Parallel ERP Sync System

Production-ready Next.js, Node.js, Tailwind CSS, PostgreSQL (Prisma), and Redis/BullMQ system that runs **in parallel** with your existing ERP Meta mapping—capturing leads via Meta Webhooks in <200ms, normalizing & deduplicating them by `leadgen_id`, syncing to your ERP with exponential backoff + Dead Letter Queue (DLQ), receiving ERP status updates, and sending Meta Conversions API (CAPI for CRM) events back to Meta.

## Architecture Phases Implemented

1. **Phase 1 — OAuth 2.0 Authentication & Token Vault**
   - `GET /api/meta/oauth/login` & `GET /api/meta/oauth/callback`
   - Scopes: `leads_retrieval`, `pages_show_list`, `pages_read_engagement`, `pages_manage_metadata`, `ads_read`, `ads_management`
   - AES-256-GCM encrypted token storage in `meta_connections` & `meta_pages`
   - `GET /api/meta/health` for DB/Redis/Token expiry monitoring and `ALERT_WEBHOOK_URL` alerts
2. **Phase 2 — Discovery & Form Field Mapping UI (`/mappings`)**
   - Endpoints: `/api/meta/pages`, `/api/meta/pages/[pageId]/subscribe`, `/api/meta/ad-accounts`, `/api/meta/campaigns`, `/api/meta/adsets`, `/api/meta/forms`, `/api/mappings`
   - Interactive UI to subscribe Pages to `leadgen` and map `field_data` keys to Dashboard & ERP schema (`meta_form_mappings`)
3. **Phase 3 — Real-Time Webhook Ingestion**
   - `GET /api/webhooks/meta` (`hub.verify_token` verification)
   - `POST /api/webhooks/meta` (`X-Hub-Signature-256` HMAC-SHA256 verification, raw `webhook_logs` persistence, BullMQ `lead-ingestion` enqueue, `<200ms` HTTP `200 OK`)
4. **Phase 4 — Async Worker, Normalization & Idempotency**
   - `src/workers/lead-ingestion.worker.ts` fetches `GET /{leadgen_id}?fields=created_time,ad_id,form_id,field_data`
   - E.164 + 10-digit phone normalization (`libphonenumber-js`) & lowercase email normalization
   - Unique index on `leads.leadgen_id` + transactional `lead_events` & `outbox_events`
5. **Phase 5 — Parallel ERP Sync, Return Webhook & Meta CAPI Feedback Loop**
   - `src/workers/erp-sync.worker.ts` (5 exponential retries -> `erp-sync-dlq`)
   - `POST /api/webhooks/erp` (receives `QUALIFIED`, `DISQUALIFIED`, `CONVERTED` by `leadgen_id`)
   - `src/workers/capi-sync.worker.ts` (sends `POST /{dataset_id}/events` with `action_source: "system_generated"`, `event_source: "crm"`, Unix `event_time`, `user_data.lead_id`)
6. **Phase 6 — Dashboard UI, Monitoring & Reconciliation (`/`, `/monitoring`)**
   - Funnel KPIs, campaign breakdown, searchable/filterable leads table, "Mark Qualified", "Mark Converted", and "Re-Sync" actions
   - `webhook_logs` & `X-App-Usage` rate-limit monitor
   - Daily BullMQ cron + manual script (`npm run reconcile`) for 24–48h Graph API lead backfill

## Quick Start

```bash
cp .env.example .env
docker compose up -d
npm install
npm run db:generate
npm run db:push

# Terminal 1: Next.js Web & API Server
npm run dev

# Terminal 2: BullMQ Background Workers & Daily Reconciliation Cron
npm run worker
```
