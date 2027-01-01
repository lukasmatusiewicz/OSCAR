import { PII_CORPUS_10 } from '../e2e/fixtures/piiCorpus10.ts';

function normalizeBaseUrl(raw) {
  if (typeof raw !== 'string') {
    return '';
  }
  return raw.trim().replace(/\/+$/, '');
}

function formatSeconds(durationMs) {
  const tenths = Math.round(durationMs / 100) / 10;
  return `${tenths.toFixed(1)} s`;
}

async function main() {
  const baseUrl = normalizeBaseUrl(process.env.VITE_NER_WORKER_URL);
  if (!baseUrl) {
    console.error('Error: VITE_NER_WORKER_URL environment variable is required.');
    process.exit(1);
  }

  const authToken =
    typeof process.env.NER_WORKER_AUTH_TOKEN === 'string'
      ? process.env.NER_WORKER_AUTH_TOKEN.trim()
      : '';

  const endpoint = `${baseUrl}/api/ner/analyze`;
  const headers = {
    'Content-Type': 'application/json',
  };
  if (authToken.length > 0) {
    headers.Authorization = `Bearer ${authToken}`;
  }

  const rows = [];

  for (const doc of PII_CORPUS_10) {
    const startedAt = Date.now();
    let status = 'ERR';
    let durationMs = 0;
    let entityCount = 0;
    let typesSummary = '-';

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({ text: doc.text }),
      });

      durationMs = Date.now() - startedAt;

      if (!response.ok) {
        status = `HTTP ${response.status}`;
      } else {
        const data = await response.json();
        const entities = Array.isArray(data?.entities) ? data.entities : [];
        entityCount = entities.length;
        const uniqueTypes = [...new Set(entities.map((e) => e?.type).filter(Boolean))].sort();
        typesSummary = uniqueTypes.length > 0 ? uniqueTypes.join(', ') : '(none)';
        status = 'OK';
      }
    } catch {
      durationMs = Date.now() - startedAt;
      status = 'NETWORK_ERROR';
    }

    rows.push({
      doc: doc.name,
      status,
      time: formatSeconds(durationMs),
      entities: entityCount,
      types: typesSummary,
    });
  }

  const embedEndpoint = `${baseUrl}/api/embed`;
  const embedStartedAt = Date.now();
  let embedStatus = 'ERR';
  let embedDurationMs = 0;
  let dimSummary = '-';

  try {
    const response = await fetch(embedEndpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({ texts: ['synthetic live smoke query'], mode: 'query' }),
    });

    embedDurationMs = Date.now() - embedStartedAt;

    if (response.status !== 200) {
      embedStatus = `HTTP ${response.status}`;
    } else {
      const data = await response.json();
      const valid =
        Array.isArray(data?.embeddings) &&
        data.embeddings.length === 1 &&
        typeof data?.dimension === 'number' &&
        Number.isInteger(data.dimension) &&
        data.dimension > 0 &&
        Array.isArray(data.embeddings[0]) &&
        data.embeddings[0].length === data.dimension &&
        data.embeddings[0].every((v) => typeof v === 'number' && Number.isFinite(v));

      if (valid) {
        embedStatus = 'OK';
        dimSummary = `dim=${data.dimension}`;
      } else {
        embedStatus = 'INVALID_RESPONSE';
      }
    }
  } catch {
    embedDurationMs = Date.now() - embedStartedAt;
    embedStatus = 'NETWORK_ERROR';
  }

  rows.push({
    doc: 'POST /api/embed (query)',
    status: embedStatus,
    time: formatSeconds(embedDurationMs),
    entities: '-',
    types: dimSummary,
  });

  console.table(rows);

  const failed = rows.filter((row) => row.status !== 'OK');
  if (failed.length > 0) {
    console.error(`${failed.length} of ${rows.length} live smoke requests failed.`);
    process.exit(1);
  }
}

void main();
