import type { BioConnectorRecord, BioConnectorResponse, BioConnectorSource } from './types';

export interface ConnectorDescriptor {
  id: BioConnectorSource;
  label: string;
  version: string;
  placeholder: string;
  description: string;
  baseUrl: string;
}

export const BIO_CONNECTORS: ConnectorDescriptor[] = [
  {
    id: 'pubmed',
    label: 'PubMed (NCBI)',
    version: 'E-utilities v2.0',
    placeholder: 'e.g. KRAS G12C DUSP6 resistance',
    description: 'Peer-reviewed biomedical literature records via NCBI E-utilities.',
    baseUrl: 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils',
  },
  {
    id: 'uniprot',
    label: 'UniProtKB',
    version: 'REST API v2025',
    placeholder: 'e.g. EGFR or P00533',
    description: 'Curated protein sequences, domains, and human gene annotations.',
    baseUrl: 'https://rest.uniprot.org/uniprotkb',
  },
  {
    id: 'ensembl',
    label: 'Ensembl',
    version: 'REST API v15',
    placeholder: 'e.g. DUSP6',
    description: 'GRCh38 locus coordinates, biotype, and stable ENSG identifiers.',
    baseUrl: 'https://rest.ensembl.org',
  },
  {
    id: 'string',
    label: 'STRING',
    version: 'API v12',
    placeholder: 'e.g. KRAS',
    description: 'Protein–protein functional interaction partners (Homo sapiens, taxon 9606).',
    baseUrl: 'https://string-db.org/api',
  },
  {
    id: 'quickgo',
    label: 'Gene Ontology',
    version: 'QuickGO REST',
    placeholder: 'e.g. MAPK cascade',
    description: 'Controlled ontology terms from EMBL-EBI QuickGO.',
    baseUrl: 'https://www.ebi.ac.uk/QuickGO/services',
  },
];

export function sanitizeConnectorQuery(raw: string): string {
  return raw.replace(/[^\w\s\-.:()/]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
}

export function getConnectorDescriptor(source: BioConnectorSource): ConnectorDescriptor {
  return BIO_CONNECTORS.find((c) => c.id === source) ?? BIO_CONNECTORS[0];
}

export function buildConnectorLookupUrl(source: BioConnectorSource, query: string): string {
  const q = encodeURIComponent(query);
  switch (source) {
    case 'pubmed':
      return `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=pubmed&term=${q}&retmax=5&retmode=json`;
    case 'uniprot':
      return `https://rest.uniprot.org/uniprotkb/search?query=${encodeURIComponent(`(${query}) AND organism_id:9606`)}&size=5&format=json`;
    case 'ensembl':
      return `https://rest.ensembl.org/lookup/symbol/homo_sapiens/${q}?content-type=application/json`;
    case 'string':
      return `https://string-db.org/api/json/network?identifiers=${q}&species=9606&limit=6`;
    case 'quickgo':
      return `https://www.ebi.ac.uk/QuickGO/services/ontology/go/search?query=${q}&limit=5`;
  }
}

export async function performBioConnectorLookup(
  source: BioConnectorSource,
  rawQuery: string,
  timeoutMs = 5500
): Promise<BioConnectorResponse> {
  const desc = getConnectorDescriptor(source);
  const query = sanitizeConnectorQuery(rawQuery);
  const retrievedAt = new Date().toISOString();

  if (!query) {
    return {
      source,
      sourceLabel: desc.label,
      query: '',
      url: desc.baseUrl,
      retrievedAt,
      version: desc.version,
      status: 'error',
      notice: 'Enter a valid gene symbol, protein ID, or search phrase.',
      records: [],
    };
  }

  const url = buildConnectorLookupUrl(source, query);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': 'Bio-Research-OS/1.0',
      },
      signal: controller.signal,
    });

    if (res.status === 404) {
      return {
        source,
        sourceLabel: desc.label,
        query,
        url,
        retrievedAt,
        version: desc.version,
        status: 'empty',
        notice: `No matching record found in ${desc.label} for "${query}".`,
        records: [],
      };
    }

    if (!res.ok) {
      return {
        source,
        sourceLabel: desc.label,
        query,
        url,
        retrievedAt,
        version: desc.version,
        status: 'error',
        notice: `${desc.label} returned HTTP ${res.status}. No synthetic records were fabricated.`,
        records: [],
      };
    }

    const data = await res.json();
    let records: BioConnectorRecord[] = [];

    if (source === 'pubmed') {
      const idList: string[] = Array.isArray(data?.esearchresult?.idlist)
        ? data.esearchresult.idlist.slice(0, 5)
        : [];
      if (idList.length > 0) {
        const sumUrl = `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?db=pubmed&id=${idList.join(',')}&retmode=json`;
        const sumRes = await fetch(sumUrl, {
          headers: { Accept: 'application/json', 'User-Agent': 'Bio-Research-OS/1.0' },
          signal: controller.signal,
        });
        if (sumRes.ok) {
          const sumJson = await sumRes.json();
          records = idList.map((pmid) => {
            const item = sumJson?.result?.[pmid];
            return {
              id: `PMID:${pmid}`,
              title: typeof item?.title === 'string' ? item.title : `PubMed Article ${pmid}`,
              subtitle: [item?.fulljournalname || item?.source, item?.pubdate].filter(Boolean).join(' · '),
              detail: Array.isArray(item?.authors)
                ? item.authors
                    .slice(0, 3)
                    .map((a: { name?: string }) => a?.name)
                    .filter(Boolean)
                    .join(', ')
                : undefined,
              url: `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`,
            };
          });
        }
      }
    } else if (source === 'uniprot') {
      const results = Array.isArray(data?.results) ? data.results.slice(0, 5) : [];
      records = results.map((entry: Record<string, unknown>) => {
        const acc = String(entry.primaryAccession ?? '');
        const pDesc = entry.proteinDescription as { recommendedName?: { fullName?: { value?: string } } } | undefined;
        const genes = entry.genes as Array<{ geneName?: { value?: string } }> | undefined;
        const geneSym = genes?.[0]?.geneName?.value;
        const recName = pDesc?.recommendedName?.fullName?.value ?? String(entry.uniProtkbId ?? acc);
        const seq = entry.sequence as { length?: number } | undefined;
        return {
          id: acc || 'UniProt',
          title: recName,
          subtitle: geneSym ? `Gene: ${geneSym} · Homo sapiens` : 'Homo sapiens',
          detail: seq?.length ? `Length: ${seq.length} aa` : undefined,
          url: `https://www.uniprot.org/uniprotkb/${acc}`,
        };
      });
    } else if (source === 'ensembl') {
      if (data?.id) {
        records = [
          {
            id: String(data.id),
            title: String(data.display_name ?? query),
            subtitle: `${String(data.biotype ?? 'feature')} · ${String(data.assembly_name ?? 'GRCh38')}`,
            detail: `chr${data.seq_region_name}:${data.start}-${data.end} (${data.strand === -1 ? '-' : '+'} strand)`,
            url: `https://www.ensembl.org/Homo_sapiens/Gene/Summary?g=${data.id}`,
          },
        ];
      }
    } else if (source === 'string') {
      const edges = Array.isArray(data) ? data.slice(0, 6) : [];
      records = edges.map((e: Record<string, unknown>, i: number) => {
        const a = String(e.preferredName_A ?? e.stringId_A ?? query);
        const b = String(e.preferredName_B ?? e.stringId_B ?? `Partner-${i + 1}`);
        const score = typeof e.score === 'number' ? e.score.toFixed(3) : 'n/a';
        return {
          id: `${a}–${b}`,
          title: `${a} interacts with ${b}`,
          subtitle: `Combined score: ${score}`,
          detail: 'Homo sapiens (taxon 9606)',
          url: `https://string-db.org/network/9606.${encodeURIComponent(a)}`,
        };
      });
    } else if (source === 'quickgo') {
      const results = Array.isArray(data?.results) ? data.results.slice(0, 5) : [];
      records = results.map((item: Record<string, unknown>) => {
        const goId = String(item.id ?? '');
        return {
          id: goId,
          title: String(item.name ?? goId),
          subtitle: String(item.aspect ?? 'gene_ontology').replace(/_/g, ' '),
          detail: typeof item.definition === 'object' && item.definition ? String((item.definition as { text?: string }).text ?? '').slice(0, 140) : undefined,
          url: `https://www.ebi.ac.uk/QuickGO/term/${goId}`,
        };
      });
    }

    return {
      source,
      sourceLabel: desc.label,
      query,
      url,
      retrievedAt,
      version: desc.version,
      status: records.length > 0 ? 'live' : 'empty',
      notice:
        records.length > 0
          ? `Live response from ${desc.label} (${desc.version}).`
          : `No matching records returned by ${desc.label}.`,
      records,
    };
  } catch (err) {
    const reason =
      err instanceof Error && err.name === 'AbortError'
        ? `Timed out contacting ${desc.label} after ${timeoutMs}ms.`
        : `${desc.label} is unreachable in this environment (offline/network blocked).`;
    return {
      source,
      sourceLabel: desc.label,
      query,
      url,
      retrievedAt,
      version: desc.version,
      status: 'offline',
      notice: `${reason} No fallback or fabricated records were inserted.`,
      records: [],
    };
  } finally {
    clearTimeout(timer);
  }
}
