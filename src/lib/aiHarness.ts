import { z } from 'zod';
import { CO_PILOT_RUO_DISCLAIMER, hasClinicalTerms } from './provenance';

/**
 * Deterministic Code-Enforced Harness Gate (NOT prompt-only).
 * Prevents unguided AI outputs from directly mutating Manuscript claims (CLM-*),
 * Evidence Graph epistemic states, or datasets without:
 *  1. Strict Zod schema validation
 *  2. Verified artifact binding (DS-*, RES-*, NR-*)
 *  3. Explicit user confirmation & SHA-256 proposal digest
 *  4. Sandboxed execution target tagging (WebWorker Pyodide / isolated container)
 */

export const ARTIFACT_ID_RE = /^(?:DS|RES|NR)-[A-Za-z0-9-]+$/i;

export const HarnessClaimAssertionSchema = z.object({
  target: z.string().trim().min(1).max(64),
  metric: z.enum(['log2FC', 'padj', 'controlMeanCpm', 'treatedMeanCpm', 'meanPhred']),
  op: z.enum(['<', '<=', '>', '>=']),
  value: z.number().finite(),
  maxPadj: z.number().finite().gt(0).max(1).optional(),
});

export const HarnessClaimDraftProposalSchema = z.object({
  kind: z.literal('claim_draft'),
  label: z.string().trim().min(3).max(140),
  description: z.string().trim().min(6).max(2000),
  artifactIds: z
    .array(z.string().trim().regex(ARTIFACT_ID_RE, 'Artifact ID must start with DS-, RES-, or NR-.'))
    .min(1, 'Every AI-proposed claim draft must bind to at least one verified DS-*, RES-*, or NR-* artifact ID.')
    .max(20),
  assertion: HarnessClaimAssertionSchema.optional(),
  rationale: z.string().trim().min(4).max(1000).optional(),
});

export const HarnessPipelineParameterProposalSchema = z.object({
  kind: z.literal('pipeline_parameter'),
  stepId: z.string().trim().min(1).max(64),
  parameters: z
    .object({
      lfc_threshold: z.number().finite().min(0.1).max(10).optional(),
      padj_threshold: z.number().finite().gt(0).max(0.5).optional(),
      min_phred: z.number().int().min(10).max(42).optional(),
      threads: z.number().int().min(1).max(64).optional(),
    })
    .strict(),
  artifactIds: z
    .array(z.string().trim().regex(ARTIFACT_ID_RE, 'Artifact ID must start with DS-, RES-, or NR-.'))
    .min(1)
    .max(10),
  executionTarget: z.literal('container_sandbox').default('container_sandbox'),
  rationale: z.string().trim().min(4).max(1000),
});

export const HarnessNotebookCodeProposalSchema = z.object({
  kind: z.literal('notebook_code'),
  title: z.string().trim().min(3).max(120),
  language: z.enum(['python', 'r']).default('python'),
  code: z.string().trim().min(1).max(20_000),
  artifactIds: z
    .array(z.string().trim().regex(ARTIFACT_ID_RE, 'Artifact ID must start with DS-, RES-, or NR-.'))
    .min(1)
    .max(10),
  executionTarget: z.literal('pyodide_webworker_sandbox').default('pyodide_webworker_sandbox'),
  rationale: z.string().trim().min(4).max(1000),
});

export const HarnessProposalSchema = z.discriminatedUnion('kind', [
  HarnessClaimDraftProposalSchema,
  HarnessPipelineParameterProposalSchema,
  HarnessNotebookCodeProposalSchema,
]);

export type HarnessProposal = z.infer<typeof HarnessProposalSchema>;

const UNSAFE_CODE_PATTERNS: ReadonlyArray<{ label: string; pattern: RegExp }> = [
  { label: 'os_system_exec', pattern: /\bos\.(?:system|popen|exec\w*|remove|unlink|rmdir)\s*\(/i },
  { label: 'subprocess_call', pattern: /\bsubprocess\./i },
  { label: 'dynamic_eval_exec', pattern: /\b(?:eval|exec|compile)\s*\(/i },
  { label: 'raw_network_socket', pattern: /\b(?:import\s+socket|__import__\s*\(\s*['"]socket|urllib\.request\.urlopen|requests\.(?:get|post|put|delete))\b/i },
  { label: 'host_filesystem_escape', pattern: /\/etc\/passwd|\/proc\/self|\.\.\/\.\.\//i },
];

export const FORBIDDEN_AI_DIRECT_MUTATION_KEYS = [
  'epistemic',
  'epistemicStatus',
  'verified',
  'datasets',
  'degResults',
  'auditLog',
  'discardedBranches',
] as const;

function canonicalStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((v) => canonicalStringify(v)).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
    a.localeCompare(b)
  );
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalStringify(v)}`).join(',')}}`;
}

export async function computeProposalSha256(proposal: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(canonicalStringify(proposal));
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export interface HarnessValidationResult {
  allowed: boolean;
  code:
    | 'HARNESS_PROPOSAL_VALIDATED'
    | 'HARNESS_DIRECT_MUTATION_BLOCKED'
    | 'HARNESS_CONFIRMATION_REQUIRED'
    | 'HARNESS_VALIDATION_FAILED'
    | 'HARNESS_ARTIFACT_UNVERIFIED'
    | 'HARNESS_UNSAFE_CODE_BLOCKED'
    | 'HARNESS_PROPOSAL_HASH_MISMATCH';
  requiresUserConfirmation: boolean;
  executionTarget?: 'pyodide_webworker_sandbox' | 'container_sandbox' | 'human_review_queue';
  proposalSha256?: string;
  boundArtifactIds: string[];
  errors: string[];
  warnings: string[];
  proposal?: HarnessProposal;
}

export function isAgentActor(actor?: string): boolean {
  if (!actor) return false;
  return /^(?:agent|ai|ai-copilot|copilot|agent-suggested|llm)/i.test(actor.trim());
}

/**
 * Deterministic check preventing AI actors from directly mutating CLM-* nodes,
 * epistemic verification states, or datasets without explicit user confirmation.
 */
export function guardDirectAiMutation(input: {
  actorType?: string;
  targetType?: string;
  userConfirmed?: boolean;
  proposalSha256?: string;
  expectedProposalSha256?: string;
  evidenceId?: string;
  artifactIds?: string[];
  payload?: Record<string, unknown>;
  validArtifactIds?: string[];
}): { allowed: boolean; status: number; code: HarnessValidationResult['code']; error?: string } {
  const fromAgent = isAgentActor(input.actorType);
  if (!fromAgent) {
    return { allowed: true, status: 200, code: 'HARNESS_PROPOSAL_VALIDATED' };
  }

  // Block any attempt to overwrite immutable fields directly
  if (input.payload) {
    for (const key of FORBIDDEN_AI_DIRECT_MUTATION_KEYS) {
      if (key in input.payload && input.payload[key] !== undefined) {
        return {
          allowed: false,
          status: 403,
          code: 'HARNESS_DIRECT_MUTATION_BLOCKED',
          error: `AI Co-Pilot cannot directly mutate protected field "${key}". Route changes through a confirmed harness proposal.`,
        };
      }
    }
  }

  // Never allow AI to write/mutate datasets or overwrite existing CLM-* directly
  if (input.targetType === 'dataset' || input.targetType === 'epistemic_state') {
    return {
      allowed: false,
      status: 403,
      code: 'HARNESS_DIRECT_MUTATION_BLOCKED',
      error: `AI Co-Pilot is forbidden from directly mutating ${input.targetType} records.`,
    };
  }

  if (input.userConfirmed !== true) {
    return {
      allowed: false,
      status: 403,
      code: 'HARNESS_CONFIRMATION_REQUIRED',
      error: 'AI-proposed mutations require explicit user confirmation (userConfirmed: true) before committing.',
    };
  }

  const candidateIds = Array.from(
    new Set(
      [...(input.artifactIds ?? []), ...(input.evidenceId ? [input.evidenceId] : [])]
        .map((id) => id.trim())
        .filter(Boolean)
    )
  );
  const validArtifactRefs = candidateIds.filter((id) => ARTIFACT_ID_RE.test(id));
  if (validArtifactRefs.length === 0) {
    return {
      allowed: false,
      status: 400,
      code: 'HARNESS_ARTIFACT_UNVERIFIED',
      error: 'AI-proposed claims must bind to at least one verified DS-*, RES-*, or NR-* artifact ID.',
    };
  }

  if (input.validArtifactIds && input.validArtifactIds.length > 0) {
    const allowedSet = new Set(input.validArtifactIds.map((id) => id.toUpperCase()));
    const unknown = validArtifactRefs.filter((id) => !allowedSet.has(id.toUpperCase()));
    if (unknown.length > 0) {
      return {
        allowed: false,
        status: 400,
        code: 'HARNESS_ARTIFACT_UNVERIFIED',
        error: `Referenced artifact ID(s) do not exist in this project: ${unknown.join(', ')}.`,
      };
    }
  }

  if (
    input.expectedProposalSha256 &&
    (!input.proposalSha256 ||
      input.proposalSha256.toLowerCase() !== input.expectedProposalSha256.toLowerCase())
  ) {
    return {
      allowed: false,
      status: 409,
      code: 'HARNESS_PROPOSAL_HASH_MISMATCH',
      error: 'Proposal SHA-256 digest mismatch. Re-review the proposal before confirming.',
    };
  }

  return { allowed: true, status: 200, code: 'HARNESS_PROPOSAL_VALIDATED' };
}

export async function validateHarnessProposal(
  raw: unknown,
  validArtifactIds: string[],
  options?: { isDemoFixture?: boolean }
): Promise<HarnessValidationResult> {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    for (const key of FORBIDDEN_AI_DIRECT_MUTATION_KEYS) {
      if (key in obj && obj[key] !== undefined) {
        return {
          allowed: false,
          code: 'HARNESS_DIRECT_MUTATION_BLOCKED',
          requiresUserConfirmation: true,
          boundArtifactIds: [],
          errors: [`Proposal attempts direct mutation of protected field "${key}".`],
          warnings,
        };
      }
    }
  }

  const parsed = HarnessProposalSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      allowed: false,
      code: 'HARNESS_VALIDATION_FAILED',
      requiresUserConfirmation: true,
      boundArtifactIds: [],
      errors: parsed.error.issues.map((i) => `${i.path.join('.') || 'proposal'}: ${i.message}`),
      warnings,
    };
  }

  const proposal = parsed.data;
  const allowedSet = new Set(validArtifactIds.map((id) => id.toUpperCase()));
  const boundArtifactIds = Array.from(new Set(proposal.artifactIds.map((id) => id.trim())));
  const missing = boundArtifactIds.filter((id) => !allowedSet.has(id.toUpperCase()));
  if (missing.length > 0) {
    return {
      allowed: false,
      code: 'HARNESS_ARTIFACT_UNVERIFIED',
      requiresUserConfirmation: true,
      boundArtifactIds,
      errors: [`Artifact ID(s) not verified in project provenance: ${missing.join(', ')}.`],
      warnings,
    };
  }

  let executionTarget: HarnessValidationResult['executionTarget'] = 'human_review_queue';
  if (proposal.kind === 'notebook_code') {
    const unsafe = UNSAFE_CODE_PATTERNS.filter((r) => r.pattern.test(proposal.code)).map((r) => r.label);
    if (unsafe.length > 0) {
      return {
        allowed: false,
        code: 'HARNESS_UNSAFE_CODE_BLOCKED',
        requiresUserConfirmation: true,
        executionTarget: 'pyodide_webworker_sandbox',
        boundArtifactIds,
        errors: [`Proposed code blocked by sandbox policy: ${unsafe.join(', ')}.`],
        warnings,
      };
    }
    executionTarget = 'pyodide_webworker_sandbox';
  } else if (proposal.kind === 'pipeline_parameter') {
    executionTarget = 'container_sandbox';
  }

  if (options?.isDemoFixture) {
    warnings.push('Proposal operates on a synthetic demo fixture; results cannot support clinical claims.');
  }

  const proposalSha256 = await computeProposalSha256(proposal);
  return {
    allowed: true,
    code: 'HARNESS_PROPOSAL_VALIDATED',
    requiresUserConfirmation: true,
    executionTarget,
    proposalSha256,
    boundArtifactIds,
    errors,
    warnings,
    proposal,
  };
}

export function bindResponseArtifacts(params: {
  prompt: string;
  answer: string;
  validArtifactIds: string[];
  isDemoFixture: boolean;
}): {
  boundArtifactIds: string[];
  unboundReferences: string[];
  ruoDisclaimer?: string;
  demoFixtureTag?: string;
} {
  const validSet = new Set(params.validArtifactIds.map((id) => id.toUpperCase()));
  const rawRefs = Array.from(
    new Set(params.answer.match(/\[(?:DS|RES|NR)-[A-Za-z0-9-]+\]/gi) ?? [])
  ).map((m) => m.slice(1, -1));

  const boundArtifactIds: string[] = [];
  const unboundReferences: string[] = [];
  for (const ref of rawRefs) {
    if (validSet.has(ref.toUpperCase())) boundArtifactIds.push(ref);
    else unboundReferences.push(ref);
  }

  const ruoDisclaimer =
    hasClinicalTerms(params.prompt) || hasClinicalTerms(params.answer)
      ? CO_PILOT_RUO_DISCLAIMER
      : undefined;

  const demoFixtureTag = params.isDemoFixture
    ? '[SYNTHETIC DEMO FIXTURE — non-clinical illustrative data only]'
    : undefined;

  return { boundArtifactIds, unboundReferences, ruoDisclaimer, demoFixtureTag };
}
