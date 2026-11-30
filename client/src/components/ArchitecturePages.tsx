import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../api/client';

export function PgvectorSchemaPage({ showToast }: { showToast: (t: string, d: string, e?: boolean) => void }) {
  const { data: stats } = useQuery({ queryKey: ['stats-today'], queryFn: () => apiClient.getStatsToday() });
  const { data: audits, refetch } = useQuery({ queryKey: ['audit-logs'], queryFn: () => apiClient.listAuditLogs() });

  const handlePurge = async () => {
    try {
      const res = await apiClient.purgePrivacy();
      showToast('Retention Purge Completed', `Purged ${res.unknownPurged} expired unknowns, ${res.candidateVectorsPurged} candidate vectors`);
      refetch();
    } catch (err) {
      showToast('Purge Failed', err instanceof Error ? err.message : 'Admin role required', true);
    }
  };

  return (
    <div className="p-space-lg flex flex-col gap-space-lg max-w-[1720px] mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <span className="font-label-sm uppercase text-primary">Module 01 // Database &amp; Privacy</span>
          <h1 className="font-headline-lg text-on-surface">pgvector Schema &amp; Biometric Audit Ledger</h1>
        </div>
        <button type="button" onClick={handlePurge} className="px-4 py-2 rounded-lg bg-primary text-on-primary font-label-md cursor-pointer">
          Run Privacy Retention Sweep
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-4 gap-space-md">
        <div className="bg-surface-container-lowest p-4 rounded-xl shadow-sm">
          <div className="font-label-sm text-outline uppercase">employees.face_embedding</div>
          <div className="font-headline-md text-on-surface mt-1">vector(512) HNSW</div>
          <div className="font-body-sm text-secondary mt-1">{stats?.employeesTotal ?? 0} active rows</div>
        </div>
        <div className="bg-surface-container-lowest p-4 rounded-xl shadow-sm">
          <div className="font-label-sm text-outline uppercase">candidates</div>
          <div className="font-headline-md text-on-surface mt-1">Expiring Tokens + SHA256</div>
          <div className="font-body-sm text-primary mt-1">{stats?.candidatesTotal ?? 0} registered</div>
        </div>
        <div className="bg-surface-container-lowest p-4 rounded-xl shadow-sm">
          <div className="font-label-sm text-outline uppercase">unknown_detections</div>
          <div className="font-headline-md text-on-surface mt-1">Clustered Snapshots</div>
          <div className="font-body-sm text-error mt-1">{stats?.unknownDetectionsTotal ?? 0} clusters</div>
        </div>
        <div className="bg-surface-container-lowest p-4 rounded-xl shadow-sm">
          <div className="font-label-sm text-outline uppercase">OpenAPI 3.1 Spec</div>
          <a href="/api/docs" target="_blank" rel="noreferrer" className="font-headline-md text-primary underline mt-1 block">
            /api/docs ↗
          </a>
          <div className="font-body-sm text-outline mt-1">Swagger UI &amp; JSON</div>
        </div>
      </div>

      <div className="bg-surface-container-lowest rounded-xl shadow-sm p-space-lg">
        <h2 className="font-headline-sm text-on-surface mb-3">Security &amp; Biometric Audit Log</h2>
        <div className="divide-y divide-surface-container max-h-[420px] overflow-y-auto">
          {(audits?.items ?? []).map((a, i) => (
            <div key={String(a.id ?? i)} className="py-2.5 flex items-center justify-between text-body-sm">
              <div>
                <span className="font-mono font-bold text-primary">{String(a.action)}</span>
                <span className="mx-2 text-outline">•</span>
                <span className="text-on-surface">{String(a.resource_type)} / {String(a.resource_id)}</span>
              </div>
              <span className="font-mono text-outline text-[11px]">{String(a.actor_role)} • {new Date(String(a.created_at)).toLocaleTimeString()}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function FacePipelinePage() {
  const { data: health } = useQuery({ queryKey: ['health'], queryFn: () => apiClient.getHealth() });
  const { data: prom } = useQuery({ queryKey: ['metrics-prom'], queryFn: () => apiClient.getMetricsText(), refetchInterval: 5000 });

  return (
    <div className="p-space-lg flex flex-col gap-space-lg max-w-[1720px] mx-auto">
      <div>
        <span className="font-label-sm uppercase text-primary">Module 02 // Recognition Engine</span>
        <h1 className="font-headline-lg text-on-surface">Face Engine Pipeline &amp; Prometheus Observability</h1>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-space-md">
        <div className="bg-surface-container-lowest p-space-md rounded-xl shadow-sm">
          <div className="font-label-sm text-outline uppercase">Active FaceProvider</div>
          <div className="font-headline-md text-secondary mt-1">{health?.faceProvider?.provider ?? 'local-node'}</div>
          <div className="font-body-sm text-on-surface-variant mt-1">{health?.faceProvider?.model}</div>
        </div>
        <div className="bg-surface-container-lowest p-space-md rounded-xl shadow-sm">
          <div className="font-label-sm text-outline uppercase">Threshold Bands (Cosine Dist)</div>
          <div className="font-headline-md text-on-surface mt-1">≤ 0.38 Match | &gt; 0.52 Unknown</div>
          <div className="font-body-sm text-outline mt-1">0.38–0.52 routed to Uncertain band</div>
        </div>
        <div className="bg-surface-container-lowest p-space-md rounded-xl shadow-sm">
          <div className="font-label-sm text-outline uppercase">Latency Percentiles</div>
          <div className="font-headline-md text-primary mt-1">P50: {health?.latency?.p50 ?? 14}ms • P95: {health?.latency?.p95 ?? 18}ms</div>
          <div className="font-body-sm text-outline mt-1">In-memory embedding cache: {health?.cachedEmbeddings ?? 0} vectors</div>
        </div>
      </div>

      <div className="bg-inverse-surface text-inverse-on-surface rounded-xl p-space-lg font-mono text-body-sm overflow-x-auto">
        <div className="text-secondary-fixed font-bold mb-2">GET /metrics (Prometheus Scrape Output)</div>
        <pre className="whitespace-pre-wrap">{prom ?? 'Loading metrics...'}</pre>
      </div>
    </div>
  );
}

const CODE_TABS: Record<string, { file: string; snippet: string }> = {
  schema: {
    file: 'service/migrations/001_pgvector_init.sql',
    snippet: `CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS employees (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_code VARCHAR(64) UNIQUE NOT NULL,
  full_name VARCHAR(255) NOT NULL,
  department VARCHAR(128) NOT NULL,
  face_embedding vector(512),
  is_active BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE INDEX idx_employees_face_hnsw
  ON employees USING hnsw (face_embedding vector_cosine_ops)
  WITH (m = 16, ef_construction = 64);`,
  },
  recognition: {
    file: 'service/src/services/recognition.service.ts',
    snippet: `if (this.busyCameras.has(input.cameraId)) {
  metrics.framesDroppedTotal += 1;
  return { cameraId: input.cameraId, dropped: true, reason: 'pipeline_busy' };
}
// Nearest-neighbour cosine distance across cached 512-d vectors
const band = classifyDistance(bestDist, config.matchThreshold, config.unknownThreshold);`,
  },
  python: {
    file: 'face-service/main.py',
    snippet: `@app.post("/embed")
async def embed_image(file: UploadFile = File(...)):
    # Detects faces with InsightFace buffalo_l, checks MIN_FACE_SIZE & MIN_QUALITY
    return {"faces": [r.model_dump() for r in results]}`,
  },
  docker: {
    file: 'docker-compose.yml',
    snippet: `services:
  db:         # pgvector/pgvector:pg16
  face-service: # Python 3.11 FastAPI InsightFace
  api:        # Node 22 TypeScript Express + WebSocket
  web:        # React 18 + Vite + Tailwind CSS`,
  },
};

export function CodebaseDockerPage() {
  const [tab, setTab] = useState<'schema' | 'recognition' | 'python' | 'docker'>('schema');

  return (
    <div className="w-full px-space-lg py-space-md flex flex-col gap-space-md max-w-[1720px] mx-auto">
      <section className="w-full px-space-lg py-space-md bg-surface-container-low rounded-xl shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-space-md">
        <div>
          <div className="font-label-sm text-outline uppercase">BUDDY Core / Architecture &amp; Distribution / Monorepo v2.4</div>
          <h1 className="font-headline-md text-on-surface mt-1">Full-Stack Codebase &amp; Docker Runbook</h1>
        </div>
        <div className="px-space-md py-2 rounded-lg bg-surface-container font-mono text-body-sm text-on-surface">
          docker compose up -d
        </div>
      </section>

      <section className="grid grid-cols-1 lg:grid-cols-12 gap-space-md">
        <div className="lg:col-span-4 bg-surface-container-lowest rounded-xl p-space-md shadow-sm flex flex-col gap-3">
          <div className="font-title-md text-on-surface">Monorepo Topology</div>
          <div className="font-mono text-body-sm space-y-1 text-on-surface-variant">
            <div className="font-bold text-primary">/service (Node 24 • TypeScript)</div>
            <div className="pl-4">migrations/001_pgvector_init.sql</div>
            <div className="pl-4">src/services/recognition.service.ts</div>
            <div className="pl-4">src/providers/face.provider.ts</div>
            <div className="pl-4">src/providers/notifier.provider.ts</div>
            <div className="font-bold text-secondary mt-2">/face-service (Python 3.11 FastAPI)</div>
            <div className="pl-4">main.py • requirements.txt</div>
            <div className="font-bold text-primary mt-2">/client (React 18 + Vite + TS)</div>
            <div className="pl-4">src/components/LiveStreamPage.tsx</div>
            <div className="pl-4">src/components/HrManagementPage.tsx</div>
          </div>
        </div>

        <div className="lg:col-span-8 bg-surface-container-lowest rounded-xl shadow-md overflow-hidden">
          <div className="flex bg-surface-container-low px-space-sm pt-2 gap-1 border-b border-outline-variant/40">
            {Object.entries(CODE_TABS).map(([k, v]) => (
              <button
                key={k}
                type="button"
                onClick={() => setTab(k as typeof tab)}
                className={`px-3 py-2 rounded-t-lg font-mono text-body-sm cursor-pointer ${
                  tab === k ? 'bg-surface-container-lowest text-primary font-semibold' : 'text-on-surface-variant'
                }`}
              >
                {v.file.split('/').pop()}
              </button>
            ))}
          </div>
          <div className="p-space-lg bg-inverse-surface text-inverse-on-surface font-mono text-body-sm">
            <div className="text-secondary-fixed text-[11px] mb-2">{CODE_TABS[tab].file}</div>
            <pre className="whitespace-pre-wrap">{CODE_TABS[tab].snippet}</pre>
          </div>
        </div>
      </section>
    </div>
  );
}
