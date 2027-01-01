/**
 * Bio-Research OS — Staging REST API Load Test (Grafana k6)
 *
 * SAFETY GUARD: Refuses to run against production (`bioresearch.ai.studio`).
 *
 * Target SLOs (excluding async compute):
 *   - Availability: >= 99.5% (< 0.5% HTTP error rate)
 *   - Latency: p95 REST latency < 300 ms
 *
 * Usage (staging only):
 *   BASE_URL=https://staging.bio-research-os.internal k6 run loadtests/api.k6.js
 *   BASE_URL=http://localhost:3000 VUS=10 DURATION=30s k6 run loadtests/api.k6.js
 */
import http from 'k6/http';
import { check, group, sleep } from 'k6';
import { Rate, Trend } from 'k6/metrics';

const BASE_URL = (__ENV.BASE_URL || 'http://localhost:3000').replace(/\/+$/, '');

if (/bioresearch\.ai\.studio/i.test(BASE_URL)) {
  throw new Error(
    `ABORTED: Refusing to run load test against production host (${BASE_URL}). Target staging or localhost only.`
  );
}

const restLatencyMs = new Trend('bioos_rest_latency_ms', true);
const availabilityErrors = new Rate('bioos_availability_errors');

const MAX_VUS = Number(__ENV.VUS || 20);
const HOLD_DURATION = __ENV.DURATION || '1m';

export const options = {
  scenarios: {
    staging_rest_traffic: {
      executor: 'ramping-vus',
      startVUs: 1,
      stages: [
        { duration: '15s', target: Math.max(2, Math.floor(MAX_VUS / 2)) },
        { duration: HOLD_DURATION, target: MAX_VUS },
        { duration: '15s', target: 0 },
      ],
      gracefulRampDown: '10s',
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.005'], // < 0.5% error rate (>= 99.5% availability)
    bioos_availability_errors: ['rate<0.005'],
    'http_req_duration{kind:rest}': ['p(95)<300'], // p95 REST latency < 300 ms
    bioos_rest_latency_ms: ['p(95)<300'],
    checks: ['rate>=0.995'],
  },
};

function makeHeaders(token) {
  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

export function setup() {
  const healthRes = http.get(`${BASE_URL}/api/health`, {
    tags: { kind: 'rest', endpoint: 'health' },
  });
  check(healthRes, {
    'setup health 200': (r) => r.status === 200,
  });

  // Authenticate via staging/demo session endpoint or supplied STAGING_BEARER_TOKEN
  if (__ENV.STAGING_BEARER_TOKEN) {
    return { token: __ENV.STAGING_BEARER_TOKEN };
  }

  const authRes = http.post(`${BASE_URL}/api/auth/demo`, JSON.stringify({}), {
    headers: makeHeaders(),
    tags: { kind: 'rest', endpoint: 'auth_demo' },
  });
  const ok = check(authRes, {
    'setup auth 200': (r) => r.status === 200,
  });
  let token = '';
  if (ok) {
    try {
      const body = authRes.json();
      token = body && body.token ? String(body.token) : '';
    } catch {
      token = '';
    }
  }
  return { token };
}

export default function (data) {
  const headers = makeHeaders(data.token);
  const jar = http.cookieJar();
  let projectId = __ENV.PROJECT_ID || 'PRJ-KRAS-01';

  group('health_and_features', () => {
    const res = http.get(`${BASE_URL}/api/health`, {
      tags: { kind: 'rest', endpoint: 'health' },
    });
    restLatencyMs.add(res.timings.duration);
    const ok = check(res, {
      'health status 200': (r) => r.status === 200,
      'health has status ok': (r) => {
        try {
          return r.json('status') === 'ok';
        } catch {
          return false;
        }
      },
    });
    availabilityErrors.add(!ok);

    const featRes = http.get(`${BASE_URL}/api/config/features`, {
      tags: { kind: 'rest', endpoint: 'config_features' },
    });
    restLatencyMs.add(featRes.timings.duration);
    const featOk = check(featRes, {
      'features status 200': (r) => r.status === 200,
    });
    availabilityErrors.add(!featOk);
  });

  group('project_read_and_evidence_graph', () => {
    const listRes = http.get(`${BASE_URL}/api/projects`, {
      headers,
      jar,
      tags: { kind: 'rest', endpoint: 'projects_list' },
    });
    restLatencyMs.add(listRes.timings.duration);
    const listOk = check(listRes, {
      'projects list 200': (r) => r.status === 200,
    });
    availabilityErrors.add(!listOk);

    if (listRes.status === 200) {
      try {
        const projects = listRes.json('projects');
        if (Array.isArray(projects) && projects.length > 0 && projects[0].id) {
          projectId = String(projects[0].id);
        }
      } catch {
        // retain fallback projectId
      }
    }

    const detailRes = http.get(`${BASE_URL}/api/projects/${encodeURIComponent(projectId)}`, {
      headers,
      jar,
      tags: { kind: 'rest', endpoint: 'project_detail' },
    });
    restLatencyMs.add(detailRes.timings.duration);
    const detailOk = check(detailRes, {
      'project detail / evidence graph 200': (r) => r.status === 200,
    });
    availabilityErrors.add(!detailOk);
  });

  group('filtered_list_queries', () => {
    const jobsRes = http.get(
      `${BASE_URL}/api/projects/${encodeURIComponent(projectId)}/jobs?status=completed`,
      {
        headers,
        jar,
        tags: { kind: 'rest', endpoint: 'jobs_list' },
      }
    );
    restLatencyMs.add(jobsRes.timings.duration);
    const jobsOk = check(jobsRes, {
      'jobs list 200': (r) => r.status === 200,
    });
    availabilityErrors.add(!jobsOk);

    const driftRes = http.get(
      `${BASE_URL}/api/projects/${encodeURIComponent(projectId)}/drift`,
      {
        headers,
        jar,
        tags: { kind: 'rest', endpoint: 'drift_audit' },
      }
    );
    restLatencyMs.add(driftRes.timings.duration);
    const driftOk = check(driftRes, {
      'drift audit 200': (r) => r.status === 200,
    });
    availabilityErrors.add(!driftOk);
  });

  sleep(0.5);
}
