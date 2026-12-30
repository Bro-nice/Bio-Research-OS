import type {
  DatasetFile,
  DriftFinding,
  DriftReport,
  NegativeResultEntry,
  PipelineStepDef,
  ProvenanceBaseline,
  ResearchProject,
} from './types';

function makeAlertId(prefix: string): string {
  const token =
    typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID().slice(0, 8).toUpperCase()
      : Math.random().toString(36).slice(2, 10).toUpperCase();
  return `${prefix}-${token}`;
}

export function captureProvenanceBaseline(
  project: ResearchProject,
  actorName: string,
  label = 'Published Baseline'
): ProvenanceBaseline {
  const datasetChecksums: ProvenanceBaseline['datasetChecksums'] = {};
  for (const ds of project.datasets) {
    datasetChecksums[ds.id] = {
      name: ds.name,
      sha256: ds.checksumSha256,
      format: ds.format,
    };
  }

  const toolVersions: ProvenanceBaseline['toolVersions'] = {};
  const steps = project.pipelines[0]?.steps ?? [];
  for (const step of steps) {
    toolVersions[step.id] = {
      stepName: step.name,
      tool: step.tool,
      version: step.version,
      dockerImage: step.dockerImage,
    };
  }

  return {
    label: label.trim().slice(0, 80) || 'Published Baseline',
    lockedAt: new Date().toISOString(),
    lockedBy: actorName,
    datasetChecksums,
    toolVersions,
    thresholds: {
      minPhred: Number(steps[0]?.parameters?.min_phred ?? 30),
      kmerSize: Number(steps[1]?.parameters?.kmer_size ?? 11),
      lfcThreshold: Number(steps[2]?.parameters?.lfc_threshold ?? 1.0),
      padjThreshold: Number(steps[2]?.parameters?.padj_threshold ?? 0.05),
    },
    statMethod: project.statMethod ?? 'welch_log2cpm',
    excludedReplicates: [...(project.excludedReplicates ?? [])],
  };
}

function buildImplicitBaseline(project: ResearchProject): ProvenanceBaseline {
  const earliestRun =
    project.pipelineRuns.length > 0
      ? project.pipelineRuns[project.pipelineRuns.length - 1]
      : undefined;
  const datasetChecksums: ProvenanceBaseline['datasetChecksums'] = {};
  for (const ds of project.datasets) {
    datasetChecksums[ds.id] = {
      name: ds.name,
      sha256: ds.checksumSha256,
      format: ds.format,
    };
  }

  const toolVersions: ProvenanceBaseline['toolVersions'] = {};
  const pipeSteps = project.pipelines[0]?.steps ?? [];
  for (const step of pipeSteps) {
    const runStep = earliestRun?.steps.find((s) => s.stepId === step.id);
    toolVersions[step.id] = {
      stepName: runStep?.name ?? step.name,
      tool: runStep?.tool ?? step.tool,
      version: runStep?.version ?? step.version,
      dockerImage: step.dockerImage,
    };
  }

  return {
    label: 'Initial Recorded State (Unlocked)',
    lockedAt: earliestRun?.startedAt ?? project.createdAt,
    lockedBy: earliestRun?.triggeredBy ?? 'system',
    datasetChecksums,
    toolVersions,
    thresholds: {
      minPhred: Number(pipeSteps[0]?.parameters?.min_phred ?? 30),
      kmerSize: Number(pipeSteps[1]?.parameters?.kmer_size ?? 11),
      lfcThreshold: Number(pipeSteps[2]?.parameters?.lfc_threshold ?? 1.0),
      padjThreshold: Number(pipeSteps[2]?.parameters?.padj_threshold ?? 0.05),
    },
    statMethod: earliestRun?.statMethod ?? project.statMethod ?? 'welch_log2cpm',
    excludedReplicates: [...(earliestRun?.excludedReplicates ?? project.excludedReplicates ?? [])],
  };
}

/**
 * Computes deterministic, zero-fabrication drift findings by comparing the current
 * project state (dataset SHA-256 hashes, pipeline tool versions, statistical thresholds,
 * and epistemic claim evaluations) against its locked or initial baseline.
 */
export function analyzeProjectDrift(project: ResearchProject): DriftReport {
  const checkedAt = new Date().toISOString();
  const baselineLocked = Boolean(project.baseline);
  const baseline = project.baseline ?? buildImplicitBaseline(project);
  const findings: DriftFinding[] = [];

  // 1. Source dataset checksum & membership checks
  const currentDsMap = new Map<string, DatasetFile>(project.datasets.map((d) => [d.id, d]));
  for (const [dsId, expected] of Object.entries(baseline.datasetChecksums)) {
    const actual = currentDsMap.get(dsId);
    if (!actual) {
      findings.push({
        id: `DRIFT-DS-DEL-${dsId}`,
        category: 'source_data',
        severity: 'critical',
        targetId: dsId,
        title: `Source dataset ${dsId} removed`,
        detail: `${expected.name} (SHA-256 ${expected.sha256.slice(0, 12)}) is no longer present in the manifest.`,
        previousValue: `${expected.name} (${expected.sha256.slice(0, 10)})`,
        currentValue: 'MISSING',
        detectedAt: checkedAt,
        remediation: 'Restore the original dataset or re-run the workflow and lock a new baseline.',
      });
    } else if (actual.checksumSha256 !== expected.sha256) {
      findings.push({
        id: `DRIFT-DS-HASH-${dsId}`,
        category: 'source_data',
        severity: 'critical',
        targetId: dsId,
        title: `Checksum mismatch on ${dsId} (${actual.name})`,
        detail: `Source file bytes diverged from locked baseline SHA-256 digest.`,
        previousValue: expected.sha256.slice(0, 12),
        currentValue: actual.checksumSha256.slice(0, 12),
        detectedAt: checkedAt,
        remediation: 'Re-execute pipeline steps and verify all downstream claims before publishing.',
      });
    }
  }

  for (const ds of project.datasets) {
    if (!baseline.datasetChecksums[ds.id]) {
      findings.push({
        id: `DRIFT-DS-NEW-${ds.id}`,
        category: 'source_data',
        severity: 'warning',
        targetId: ds.id,
        title: `New unbaselined dataset ${ds.id} (${ds.name})`,
        detail: `Added after ${baseline.label} was captured (SHA-256 ${ds.checksumSha256.slice(0, 12)}).`,
        previousValue: 'Not in baseline',
        currentValue: `${ds.format.toUpperCase()} · ${ds.checksumSha256.slice(0, 12)}`,
        detectedAt: checkedAt,
        remediation: 'Confirm differential expression results reflect the updated cohort and lock baseline.',
      });
    }
  }

  // 2. Pipeline tool & container version checks
  const currentSteps = project.pipelines[0]?.steps ?? [];
  for (const step of currentSteps) {
    const expected = baseline.toolVersions[step.id];
    if (!expected) continue;
    if (
      expected.tool !== step.tool ||
      expected.version !== step.version ||
      expected.dockerImage !== step.dockerImage
    ) {
      findings.push({
        id: `DRIFT-TOOL-${step.id}`,
        category: 'tool_version',
        severity: 'critical',
        targetId: step.id,
        title: `Tool version drift in ${step.name}`,
        detail: `Workflow step changed from ${expected.tool} ${expected.version} to ${step.tool} ${step.version}.`,
        previousValue: `${expected.tool} ${expected.version} (${expected.dockerImage})`,
        currentValue: `${step.tool} ${step.version} (${step.dockerImage})`,
        detectedAt: checkedAt,
        remediation: 'Re-run pipeline with the updated container digest and re-verify linked claims.',
      });
    }
  }

  // 3. Threshold, method, and replicate exclusion drift
  const currentThresholds = {
    minPhred: Number(currentSteps[0]?.parameters?.min_phred ?? 30),
    kmerSize: Number(currentSteps[1]?.parameters?.kmer_size ?? 11),
    lfcThreshold: Number(currentSteps[2]?.parameters?.lfc_threshold ?? 1.0),
    padjThreshold: Number(currentSteps[2]?.parameters?.padj_threshold ?? 0.05),
  };

  for (const key of ['minPhred', 'kmerSize', 'lfcThreshold', 'padjThreshold'] as const) {
    if (baseline.thresholds[key] !== currentThresholds[key]) {
      findings.push({
        id: `DRIFT-PARAM-${key}`,
        category: 'parameter',
        severity: 'warning',
        targetId: key,
        title: `Parameter drift: ${key}`,
        detail: `Active threshold differs from baseline (${baseline.thresholds[key]} → ${currentThresholds[key]}).`,
        previousValue: String(baseline.thresholds[key]),
        currentValue: String(currentThresholds[key]),
        detectedAt: checkedAt,
        remediation: 'Re-evaluate claim significance under active cutoffs or restore baseline values.',
      });
    }
  }

  const activeMethod = project.statMethod ?? 'welch_log2cpm';
  if (baseline.statMethod !== activeMethod) {
    findings.push({
      id: 'DRIFT-PARAM-statMethod',
      category: 'parameter',
      severity: 'warning',
      targetId: 'statMethod',
      title: 'Statistical test lens diverged from baseline',
      detail: `Switched from ${baseline.statMethod} to ${activeMethod}.`,
      previousValue: baseline.statMethod,
      currentValue: activeMethod,
      detectedAt: checkedAt,
      remediation: 'Check Method-Sensitive loci before finalizing manuscript statements.',
    });
  }

  const prevExcl = [...baseline.excludedReplicates].sort().join(',');
  const currExcl = [...(project.excludedReplicates ?? [])].sort().join(',');
  if (prevExcl !== currExcl) {
    findings.push({
      id: 'DRIFT-PARAM-excludedReplicates',
      category: 'parameter',
      severity: 'warning',
      targetId: 'excludedReplicates',
      title: 'Replicate exclusion set changed',
      detail: `Excluded samples shifted from [${prevExcl || 'none'}] to [${currExcl || 'none'}].`,
      previousValue: prevExcl || 'none',
      currentValue: currExcl || 'none',
      detectedAt: checkedAt,
      remediation: 'Document exclusion rationale in the Negative Ledger and verify downstream p-values.',
    });
  }

  // 4. Published / linked claim validity checks
  const affectedClaimIds: string[] = [];
  for (const node of project.nodes) {
    if (node.type !== 'claim') continue;
    const status = node.epistemic?.status ?? 'VALID';
    if (status === 'INVALIDATED' || status === 'STALE') {
      affectedClaimIds.push(node.id);
      findings.push({
        id: `DRIFT-CLM-${node.id}`,
        category: 'claim_validity',
        severity: status === 'INVALIDATED' ? 'critical' : 'warning',
        targetId: node.id,
        title: `Claim ${node.id} is ${status}`,
        detail: node.epistemic?.reason ?? 'Claim requires re-verification.',
        previousValue: 'VALID',
        currentValue: status,
        detectedAt: node.epistemic?.evaluatedAt ?? checkedAt,
        remediation:
          status === 'INVALIDATED'
            ? 'Revise or retract this claim before external distribution.'
            : 'Re-run quantification and confirm claim assertion thresholds.',
      });
    }
  }

  const hasCritical = findings.some((f) => f.severity === 'critical');
  const hasWarning = findings.some((f) => f.severity === 'warning');
  const status: DriftReport['status'] = hasCritical
    ? 'COMPROMISED'
    : hasWarning
      ? 'DRIFTED'
      : baselineLocked
        ? 'VALID'
        : 'UNLOCKED';

  const summary =
    findings.length === 0
      ? baselineLocked
        ? `All source hashes, tool versions, parameters, and claims match "${baseline.label}".`
        : 'No drift detected against initial recorded state. Lock a Published Baseline to freeze provenance.'
      : `${findings.length} drift finding${findings.length === 1 ? '' : 's'} detected (${
          findings.filter((f) => f.severity === 'critical').length
        } critical, ${findings.filter((f) => f.severity === 'warning').length} warning).`;

  return {
    projectId: project.id,
    status,
    baselineLocked,
    baseline,
    checkedAt,
    findings,
    affectedClaimIds,
    summary,
  };
}

/**
 * Generates automated Negative Ledger entries when source datasets are uploaded/replaced.
 */
export function createSourceDriftAlert(
  project: ResearchProject,
  dataset: DatasetFile,
  actorName: string,
  reanalyzedGenes: number
): NegativeResultEntry {
  const previousSameFormat = [...project.datasets]
    .reverse()
    .find((d) => d.id !== dataset.id && d.format === dataset.format);
  const previousValue = previousSameFormat
    ? `${previousSameFormat.id} (${previousSameFormat.checksumSha256.slice(0, 12)})`
    : 'No prior dataset of this format';

  return {
    id: makeAlertId('AUTO'),
    projectId: project.id,
    kind: 'source_drift',
    title: previousSameFormat
      ? `Source data updated: ${dataset.name} supersedes ${previousSameFormat.id}`
      : `New source data registered: ${dataset.name}`,
    rationale:
      reanalyzedGenes > 0
        ? `Automated reproducibility guard detected a new ${dataset.format.toUpperCase()} count matrix (SHA-256 ${dataset.checksumSha256.slice(0, 12)}). Differential expression was recomputed across ${reanalyzedGenes} genes and dependent claims were flagged for re-verification.`
        : `Automated reproducibility guard detected a new ${dataset.format.toUpperCase()} input (SHA-256 ${dataset.checksumSha256.slice(0, 12)}). Downstream steps relying on ${dataset.format.toUpperCase()} inputs should be re-executed to prevent silent drift.`,
    parameters: {
      datasetId: dataset.id,
      format: dataset.format,
      sizeBytes: dataset.sizeBytes,
      reanalyzedGenes,
    },
    evidenceIds: previousSameFormat ? [dataset.id, previousSameFormat.id] : [dataset.id],
    archivedAt: new Date().toISOString(),
    archivedBy: actorName,
    autoGenerated: true,
    severity: previousSameFormat ? 'warning' : 'info',
    acknowledged: false,
    diffSummary: {
      field: `${dataset.format.toUpperCase()} source checksum`,
      previousValue,
      currentValue: `${dataset.id} (${dataset.checksumSha256.slice(0, 12)})`,
    },
  };
}

/**
 * Compares previous vs. next pipeline steps and returns automated Negative Ledger alerts
 * for every tool/version/container change or parameter threshold shift.
 */
export function detectPipelineChangeAlerts(
  project: ResearchProject,
  previousSteps: PipelineStepDef[],
  nextSteps: PipelineStepDef[],
  actorName: string
): NegativeResultEntry[] {
  const alerts: NegativeResultEntry[] = [];
  const now = new Date().toISOString();

  for (const nextStep of nextSteps) {
    const prevStep = previousSteps.find((s) => s.id === nextStep.id);
    if (!prevStep) continue;

    if (
      prevStep.tool !== nextStep.tool ||
      prevStep.version !== nextStep.version ||
      prevStep.dockerImage !== nextStep.dockerImage
    ) {
      alerts.push({
        id: makeAlertId('AUTO'),
        projectId: project.id,
        kind: 'tool_version_change',
        title: `Tool changed in ${nextStep.name}: ${prevStep.tool} ${prevStep.version} → ${nextStep.tool} ${nextStep.version}`,
        rationale: `Automated reproducibility guard intercepted a tool or container image update (${prevStep.dockerImage} → ${nextStep.dockerImage}). Prior outputs cannot be assumed bit-identical until this step is re-run and claims are verified.`,
        parameters: {
          stepId: nextStep.id,
          previousTool: `${prevStep.tool} ${prevStep.version}`,
          newTool: `${nextStep.tool} ${nextStep.version}`,
        },
        evidenceIds: [nextStep.id],
        archivedAt: now,
        archivedBy: actorName,
        autoGenerated: true,
        severity: 'critical',
        acknowledged: false,
        diffSummary: {
          field: `${nextStep.name} tool/version`,
          previousValue: `${prevStep.tool} ${prevStep.version}`,
          currentValue: `${nextStep.tool} ${nextStep.version}`,
        },
      });
    }

    const paramKeys = new Set([
      ...Object.keys(prevStep.parameters ?? {}),
      ...Object.keys(nextStep.parameters ?? {}),
    ]);
    for (const key of paramKeys) {
      const oldVal = prevStep.parameters?.[key];
      const newVal = nextStep.parameters?.[key];
      if (String(oldVal ?? '') !== String(newVal ?? '')) {
        alerts.push({
          id: makeAlertId('AUTO'),
          projectId: project.id,
          kind: 'parameter_drift',
          title: `Threshold changed in ${nextStep.name}: ${key} (${String(oldVal)} → ${String(newVal)})`,
          rationale: `Automated reproducibility guard recorded a parameter change in pipeline step "${nextStep.name}". Dependent claims were immediately re-evaluated against the new cutoff.`,
          parameters: {
            stepId: nextStep.id,
            parameter: key,
            previousValue: String(oldVal ?? ''),
            newValue: String(newVal ?? ''),
          },
          evidenceIds: [nextStep.id],
          archivedAt: now,
          archivedBy: actorName,
          autoGenerated: true,
          severity: 'warning',
          acknowledged: false,
          diffSummary: {
            field: `${nextStep.id}.${key}`,
            previousValue: String(oldVal ?? 'unset'),
            currentValue: String(newVal ?? 'unset'),
          },
        });
      }
    }
  }

  return alerts;
}

/**
 * Computes a deterministic cross-runtime (browser + Node) fingerprint over the
 * project's reproducibility-critical baseline inputs.
 */
export function computeBaselineFingerprint(baseline: ProvenanceBaseline): string {
  const payload = JSON.stringify({
    datasetChecksums: baseline.datasetChecksums,
    toolVersions: baseline.toolVersions,
    thresholds: baseline.thresholds,
    statMethod: baseline.statMethod,
    excludedReplicates: [...baseline.excludedReplicates].sort(),
  });
  let h1 = 0xdeadbeef ^ payload.length;
  let h2 = 0x41c6ce57 ^ payload.length;
  for (let i = 0; i < payload.length; i += 1) {
    const ch = payload.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `${(h2 >>> 0).toString(16).padStart(8, '0')}${(h1 >>> 0).toString(16).padStart(8, '0')}`;
}
