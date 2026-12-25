import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { lstatSync, readFileSync, realpathSync } from "node:fs"
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises"
import { resolve } from "node:path"
import type { Code, Nodes } from "mdast"
import { normalizeProblem } from "../../src/content/normalizeProblem"
import type {
  NormalizedProblem,
  ProblemFixture,
  ProblemInput,
} from "../../src/content/types"
import { validateProblemBank } from "../../src/content/validateProblemBank"
import { evaluateProblem } from "../../src/engine/evaluateProblem"
import { parseMarkdownSource } from "../../src/markdown/parser"
import {
  buildReviewManifest,
  buildTracker,
  compileAcceptedBank,
  createRuntimeProjections,
  evaluateBatchEvidence,
  loadBatchDirectories,
  normalizeBatch,
  publishedBatchHistory,
  verifyBatchFixtures,
} from "./batchPipeline.mjs"
import { buildEngineContract } from "./engineContract"
import { canonicalJson, sha256 } from "./pipeline.mjs"

const DEFAULT_BANK_ROOT = "curriculum/problem-bank"

// Nostr event ids are 64-character lowercase hex; git commit SHAs are 40. Reviews and
// editorial evidence carry both, so they must be checked with different patterns —
// checking reviewedHead against the 64-char pattern lets every reviewedHead through.
const SOURCE_BUZZ_EVENT_ID_PATTERN = /^[0-9a-f]{64}$/
const REVIEWED_HEAD_PATTERN = /^[0-9a-f]{40}$/

// Batch 027 (2026-08-28-l1-images-027, sequence 23; sequence 22 was never authored) is
// the first authored batch whose review/editorial evidence carries sourceBuzzEventId and
// reviewedHead. Earlier batches predate the fields and are not required to backfill them
// — see issue #170.
export const PROVENANCE_MIN_SEQUENCE = 23
const PR_COMMENT_MIN_SEQUENCE = 28
const PR_COMMENT_URL = /^https:\/\/github\.com\/onsoonlabs\/nabimd\/pull\/([1-9]\d*)#issuecomment-([1-9]\d*)$/
const PR_ID_PATTERN = /^[a-z0-9][a-z0-9._:-]*$/
const PR_SOURCE_KEYS = ["kind", "url", "snapshot", "sha256", "model", "runId"]

const fixtureRoleMap = {
  canonical: "canonical",
  "different-prose": "alternate-prose",
  "case-spelling-variation": "case-or-spelling",
  missing: "missing-required",
  malformed: "malformed-required",
  "matched-with-review": "matched-with-review",
  "edge-case": "edge-case",
} as const

type JsonRecord = Record<string, unknown>

export type AuthoredBatchConfig = {
  batchId: string
  sequence: number
  curriculumVersion: string
  generatedBy: string
  generatedOn: string
  bankRoot?: string
  policyFile?: string
  requiredIndependentReviews?: number
}

export type LoadedBatch = {
  normalized?: JsonRecord
  fixtureArtifact?: JsonRecord
  verification?: JsonRecord
  manifest?: JsonRecord
  reviews?: JsonRecord[]
  editorial?: JsonRecord | null
  loaderErrors?: string[]
}

export function classifyAuthoredBatchDependencies({
  batches,
  batchId,
  sequence,
}: {
  batches: LoadedBatch[]
  batchId: string
  sequence: number
}) {
  const otherBatches = batches.filter(
    (batch) => batch.normalized?.batchId !== batchId,
  )
  const previousBatches = otherBatches.filter(
    (batch) =>
      typeof batch.normalized?.sequence === "number" &&
      batch.normalized.sequence < sequence,
  )
  const laterBatches = otherBatches.filter(
    (batch) =>
      typeof batch.normalized?.sequence === "number" &&
      batch.normalized.sequence > sequence,
  )
  const sameSequence = otherBatches.filter(
    (batch) => batch.normalized?.sequence === sequence,
  )
  const unclassifiedBatches = otherBatches.filter(
    (batch) => typeof batch.normalized?.sequence !== "number",
  )
  const invalidPreviousErrors = previousBatches.flatMap((batch) =>
    (batch.loaderErrors ?? []).map(
      (error) =>
        `${String(batch.normalized?.batchId ?? "<unknown>")}: ${error}`,
    ),
  )
  const invalidUnclassifiedErrors = unclassifiedBatches.flatMap((batch) => {
    const loaderErrors = batch.loaderErrors ?? []
    const reasons = loaderErrors.length > 0
      ? loaderErrors
      : ["missing numeric batch sequence"]
    return reasons.map(
      (error) =>
        `${String(batch.normalized?.batchId ?? "<unknown>")}: ${error}`,
    )
  })
  const invalidDependencyErrors = [
    ...invalidPreviousErrors,
    ...invalidUnclassifiedErrors,
  ]

  return {
    previousBatches,
    laterBatches,
    sameSequence,
    invalidDependencyErrors,
  }
}

async function readJson(path: string) {
  return JSON.parse(await readFile(path, "utf8"))
}

async function optionalJson(path: string) {
  try {
    return await readJson(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null
    throw error
  }
}

function prettyJson(value: unknown) {
  return `${JSON.stringify(value, null, 2)}\n`
}

function withoutDigest(value: JsonRecord, field: string) {
  return Object.fromEntries(Object.entries(value).filter(([key]) => key !== field))
}

// True when reviewedHead is reachable from HEAD — the normal state whether a batch is
// still under review or has been published but not yet squash-merged (both live on the
// reviewed branch until merge). See provenanceErrors below for what happens when it is
// not reachable.
function isAncestorOfHead(repositoryRoot: string, reviewedHead: string) {
  try {
    execFileSync("git", ["merge-base", "--is-ancestor", reviewedHead, "HEAD"], {
      cwd: repositoryRoot,
      stdio: "ignore",
    })
    return true
  } catch {
    return false
  }
}

function evidenceOnMain({
  repositoryRoot,
  batchPath,
  record,
}: {
  repositoryRoot: string
  batchPath: string
  record: JsonRecord
}) {
  try {
    execFileSync("git", ["rev-parse", "--verify", "origin/main"], {
      cwd: repositoryRoot,
      stdio: "ignore",
    })
  } catch {
    return {
      present: false,
      error: "origin/main is unavailable; cannot verify merged provenance evidence",
    }
  }

  let paths: string[]
  try {
    if ("editorialActor" in record) {
      paths = [`${batchPath}/editorial.json`]
    } else {
      paths = execFileSync(
        "git",
        ["ls-tree", "-r", "--name-only", "origin/main", "--", `${batchPath}/reviews`],
        { cwd: repositoryRoot, encoding: "utf8" },
      )
        .split("\n")
        .filter((path) => path.endsWith(".json"))
    }
  } catch {
    return { present: false, error: null }
  }

  for (const path of paths) {
    try {
      const committed = JSON.parse(
        execFileSync("git", ["show", `origin/main:${path}`], {
          cwd: repositoryRoot,
          encoding: "utf8",
          stdio: ["ignore", "pipe", "ignore"],
        }),
      )
      if (canonicalJson(committed) === canonicalJson(record)) {
        return { present: true, error: null }
      }
    } catch {
      // A missing or unreadable candidate is not proof that this record merged.
    }
  }
  return { present: false, error: null }
}

function commentJsonBlock(body: string) {
  const blocks: Code[] = []
  function visit(node: Nodes) {
    if (node.type === "code") blocks.push(node)
    if ("children" in node) node.children.forEach(visit)
  }
  visit(parseMarkdownSource(body))
  const [block] = blocks
  if (blocks.length !== 1 || !block?.position) return null
  // Markdown can strip indentation from block.value. Compare the original text.
  const fence = body.slice(block.position.start.offset, block.position.end.offset).replaceAll("\r\n", "\n")
  return /^```json[ \t]*\n([\s\S]*)\n *```[ \t]*$/.exec(fence)?.[1] ?? null
}

// PR snapshots bind content more strictly than Buzz, but identity is weaker.
// One GitHub account posts all comments unsigned. Model and run IDs are self-reported,
// and this check cannot prove that a model ran.
function commentSourceError(
  record: JsonRecord,
  role: "review" | "editorial",
  batchDir: string,
) {
  const source = record.source
  if (
    !source || typeof source !== "object" || Array.isArray(source) ||
    Object.keys(source).length !== PR_SOURCE_KEYS.length ||
    !PR_SOURCE_KEYS.every((key) => Object.hasOwn(source, key))
  ) {
    return `source keys must be exactly ${PR_SOURCE_KEYS.join(", ")}`
  }
  const { kind, url, snapshot, sha256: hash, model, runId } = source as JsonRecord
  if (kind !== "github-pr-comment") return "source.kind must be github-pr-comment"
  const commentId = typeof url === "string" && PR_COMMENT_URL.exec(url)?.[2]
  if (!commentId) return "source.url must identify an onsoonlabs/nabimd PR comment"
  if (snapshot !== `sources/${commentId}.md`) return "source.snapshot must match the comment ID"
  if (typeof model !== "string" || !/^(claude|gpt)-[a-z0-9][a-z0-9.-]*$/.test(model)) {
    return "source.model must name a claude- or gpt- model"
  }
  const runKey = `${role}RunId`
  for (const key of [role === "review" ? "reviewerId" : "editorialActor", runKey]) {
    const id = record[key]
    if (typeof id !== "string" || !PR_ID_PATTERN.test(id)) {
      return `${key} must match ${PR_ID_PATTERN.source}`
    }
  }
  if (runId !== record[runKey]) return `source.runId must match ${runKey}`

  let bytes: Buffer
  try {
    const path = resolve(batchDir, snapshot)
    if (realpathSync(path) !== path || !lstatSync(path).isFile()) {
      return "source.snapshot must be a regular file without symlinks"
    }
    bytes = readFileSync(path)
  } catch {
    return "source.snapshot cannot be read"
  }
  if (createHash("sha256").update(bytes).digest("hex") !== hash) {
    return "source.sha256 does not match snapshot bytes"
  }
  try {
    const block = commentJsonBlock(new TextDecoder("utf-8", { fatal: true }).decode(bytes))
    if (block === null) return "source.snapshot must contain exactly one json block"
    const value = JSON.parse(block)
    if (block !== JSON.stringify(value, null, 2)) {
      return "source.snapshot JSON must match JSON.stringify(value, null, 2)"
    }
    const { source: _source, [`${role}Digest`]: _digest, ...payload } = record
    if (
      Object.hasOwn(payload, "model") ||
      canonicalJson(value) !== canonicalJson({ ...payload, model })
    ) {
      return "source.snapshot does not match the record and model"
    }
  } catch {
    return "source.snapshot must contain valid UTF-8 and JSON"
  }
  return null
}

// Checks sourceBuzzEventId format (64-char hex) and reviewedHead format (40-char hex)
// plus reachability: reviewedHead must be an ancestor of HEAD, UNLESS this repo has
// already squash-merged the batch into origin/main (single-parent commits only,
// verified against jiwonschol/nabimd's merged history) — a squash rewrites main so the
// reviewer's original branch commit stops being an ancestor, which is normal history
// compaction, not the rebase/force-push-during-review this check exists to catch. That
// exemption is checked against the exact evidence record on origin/main, not inferred
// from a local summary file. A stale/premature summary therefore cannot disable the
// check, while an unchanged record remains valid after squash-merge removes its branch
// commit from main ancestry. An unavailable origin/main fails closed.
// Identity of sourceBuzzEventId (does this event id really belong to the named
// reviewer?) is NOT checked here — the gate has no network access to query the relay,
// and must not gain one, so that stays a human cross-check against the signed event.
export function provenanceErrors({
  record,
  label,
  repositoryRoot,
  batchPath,
  sequence,
  role,
}: {
  record: JsonRecord
  label: string
  repositoryRoot: string
  batchPath: string
  sequence: number
  role: "review" | "editorial"
}) {
  const errors: string[] = []
  const hasSource = Object.hasOwn(record, "source")
  if (sequence < PROVENANCE_MIN_SEQUENCE && !hasSource) return errors
  const mergedEvidence = evidenceOnMain({ repositoryRoot, batchPath, record })
  if (mergedEvidence.error) errors.push(`${label} ${mergedEvidence.error}`)
  const sourceBuzzEventId = record.sourceBuzzEventId
  if (Object.hasOwn(record, "sourceBuzzEventId") === hasSource) {
    errors.push(`${label} requires exactly one of sourceBuzzEventId and source`)
  } else if (hasSource) {
    const error = sequence >= PR_COMMENT_MIN_SEQUENCE
      ? commentSourceError(record, role, resolve(repositoryRoot, batchPath))
      : `source is only allowed from sequence ${PR_COMMENT_MIN_SEQUENCE}`
    if (error) errors.push(`${label} ${error}`)
  } else if (
    typeof sourceBuzzEventId !== "string" ||
    !SOURCE_BUZZ_EVENT_ID_PATTERN.test(sourceBuzzEventId)
  ) {
    errors.push(`${label} sourceBuzzEventId must be a 64-character lowercase hex string`)
  }
  const reviewedHead = record.reviewedHead
  if (typeof reviewedHead !== "string" || !REVIEWED_HEAD_PATTERN.test(reviewedHead)) {
    errors.push(`${label} reviewedHead must be a 40-character lowercase hex string`)
  } else if (
    !isAncestorOfHead(repositoryRoot, reviewedHead) &&
    !mergedEvidence.present
  ) {
    errors.push(`${label} reviewedHead ${reviewedHead} is not an ancestor of HEAD`)
  }
  return errors
}

type FixtureLabel = "Seed fixture" | "Fixture"

function toBatchFixture(fixture: ProblemFixture, label: FixtureLabel) {
  if (!fixture.id || !fixture.role) {
    throw new Error(`${label} for ${fixture.problemId} lacks schema-v2 identity metadata`)
  }
  return {
    id: fixture.id,
    problemId: fixture.problemId,
    problemRevision: fixture.problemRevision ?? 1,
    role: fixtureRoleMap[fixture.role],
    ...(fixture.exercisesCheckId
      ? { exercisesCheckId: fixture.exercisesCheckId }
      : {}),
    source: fixture.source,
    expectedStatus: fixture.expectedStatus,
    ...(fixture.expectedFeedbackId
      ? { expectedFeedbackId: fixture.expectedFeedbackId }
      : {}),
    ...(fixture.expectedReviewIds
      ? { expectedReviewIds: [...fixture.expectedReviewIds] }
      : {}),
  }
}

export function buildFixtureArtifact(
  batchId: string,
  fixtures: readonly ProblemFixture[],
  label: FixtureLabel,
) {
  return {
    schemaVersion: 2,
    batchId,
    fixtures: fixtures
      .map((fixture) => toBatchFixture(fixture, label))
      .sort((left, right) => left.id.localeCompare(right.id)),
  }
}

export function toBatchCandidate(problem: NormalizedProblem) {
  const { sourceBatchId: _sourceBatchId, ...candidate } = structuredClone(problem)
  return candidate
}

export function verifyWithRealEngine(
  normalized: ReturnType<typeof normalizeBatch>,
  fixtureArtifact: ReturnType<typeof buildFixtureArtifact>,
  engineContractDigest: string,
) {
  return verifyBatchFixtures({
    normalized,
    fixtureArtifact,
    engineContractDigest,
    materialize: (candidate: JsonRecord) => {
      const { candidateDigest: _candidateDigest, sourceBatch, ...input } = candidate
      return normalizeProblem({
        ...input,
        sourceBatchId: sourceBatch,
      } as ProblemInput)
    },
    evaluate: evaluateProblem,
  })
}

function batchDirectory(config: AuthoredBatchConfig) {
  return `${config.bankRoot ?? DEFAULT_BANK_ROOT}/batches/${config.batchId}`
}

function bankDirectory(config: AuthoredBatchConfig) {
  return config.bankRoot ?? DEFAULT_BANK_ROOT
}

async function loadPreviousBatches({
  repositoryRoot,
  config,
}: {
  repositoryRoot: string
  config: AuthoredBatchConfig
}) {
  const bankRoot = resolve(repositoryRoot, bankDirectory(config))
  const batches = (await loadBatchDirectories(bankRoot)) as LoadedBatch[]
  const {
    previousBatches,
    laterBatches,
    sameSequence,
    invalidDependencyErrors,
  } = classifyAuthoredBatchDependencies({
    batches,
    batchId: config.batchId,
    sequence: config.sequence,
  })
  if (invalidDependencyErrors.length > 0) {
    throw new Error(
      `Cannot prepare ${config.batchId} while a dependency batch is invalid:\n${invalidDependencyErrors.join("\n")}`,
    )
  }
  if (sameSequence.length > 0) {
    throw new Error(
      `Batch sequence ${config.sequence} is already used by ${sameSequence
        .map((batch) => String(batch.normalized?.batchId))
        .join(", ")}`,
    )
  }
  const compiled = compileAcceptedBank(previousBatches)
  if (compiled.errors.length > 0) {
    throw new Error(
      `Cannot prepare ${config.batchId} while prior batch evidence is invalid:\n${compiled.errors.join("\n")}`,
    )
  }
  const publishedPreviousBatches = publishedBatchHistory(previousBatches)
  const publishedPreviousBatchIds = new Set(
    publishedPreviousBatches.map((batch) => batch.normalized?.batchId),
  )
  const unpublishedAcceptedBatches: string[] = []
  for (const batch of previousBatches) {
    const previousBatchId = String(batch.normalized?.batchId ?? "<unknown>")
    if (publishedPreviousBatchIds.has(batch.normalized?.batchId)) continue
    if (evaluateBatchEvidence(batch).summary.accepted > 0) {
      unpublishedAcceptedBatches.push(previousBatchId)
    }
  }
  if (unpublishedAcceptedBatches.length > 0) {
    throw new Error(
      `Cannot prepare ${config.batchId} after accepted but unpublished batches:\n${unpublishedAcceptedBatches.join("\n")}`,
    )
  }
  const published = compileAcceptedBank(publishedPreviousBatches)
  if (published.errors.length > 0) {
    throw new Error(
      `Cannot prepare ${config.batchId} while published batch evidence is invalid:\n${published.errors.join("\n")}`,
    )
  }
  return {
    previousBatches,
    laterBatches,
    compiled,
    runtimeProjections: createRuntimeProjections(published),
    tracker: buildTracker(published),
  }
}

async function sealedEngineEvidence({
  repositoryRoot,
  config,
}: {
  repositoryRoot: string
  config: AuthoredBatchConfig
}) {
  const batchDir = resolve(repositoryRoot, batchDirectory(config))
  const reviewsDir = resolve(batchDir, "reviews")
  let hasReview = false
  try {
    hasReview = (await readdir(reviewsDir, { withFileTypes: true })).some(
      (entry) => entry.isFile() && entry.name.endsWith(".json"),
    )
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
  }
  const hasEditorial = Boolean(await optionalJson(resolve(batchDir, "editorial.json")))
  if (!hasReview && !hasEditorial) return null

  return {
    engineContract: await readJson(resolve(batchDir, "engine-contract.json")),
    verification: await readJson(resolve(batchDir, "verification.json")),
  }
}

export async function buildAuthoredBatchArtifacts({
  repositoryRoot,
  config,
  problems,
  fixtures,
}: {
  repositoryRoot: string
  config: AuthoredBatchConfig
  problems: readonly NormalizedProblem[]
  fixtures: readonly ProblemFixture[]
}) {
  const requiredIndependentReviews = config.requiredIndependentReviews ?? 2
  if (requiredIndependentReviews < 2) {
    throw new Error("Authored batches require at least two independent reviews")
  }
  const sourceBatchMismatches = problems
    .filter((problem) => problem.sourceBatchId !== config.batchId)
    .map((problem) => problem.id)
  if (sourceBatchMismatches.length > 0) {
    throw new Error(
      `Source batch metadata must match ${config.batchId}: ${sourceBatchMismatches.join(", ")}`,
    )
  }

  const sourceValidationErrors = validateProblemBank(problems, fixtures)
  if (sourceValidationErrors.length > 0) {
    throw new Error(
      `Schema-v2 authored batch validation failed:\n${sourceValidationErrors.join("\n")}`,
    )
  }

  const prompt = await readFile(
    resolve(repositoryRoot, batchDirectory(config), "generation-prompt.md"),
    "utf8",
  )
  const raw = {
    schemaVersion: 2,
    batchId: config.batchId,
    sequence: config.sequence,
    curriculumVersion: config.curriculumVersion,
    generatedBy: config.generatedBy,
    generatedOn: config.generatedOn,
    candidates: problems.map(toBatchCandidate),
  }
  const normalized = normalizeBatch(raw, prompt)
  const fixtureArtifact = buildFixtureArtifact(config.batchId, fixtures, "Fixture")
  const regressionEngineContract = await buildEngineContract({
    repositoryRoot,
    policyFile: config.policyFile,
  })
  const regressionVerification = await verifyWithRealEngine(
    normalized,
    fixtureArtifact,
    regressionEngineContract.engineContractDigest,
  )
  const sealedEvidence = await sealedEngineEvidence({ repositoryRoot, config })
  const engineContract = sealedEvidence?.engineContract ?? regressionEngineContract
  const verification = sealedEvidence?.verification ?? regressionVerification
  const manifest = buildReviewManifest({ normalized, fixtureArtifact, verification })
  const previous = await loadPreviousBatches({ repositoryRoot, config })
  const preparedSummaryBase = {
    schemaVersion: 2,
    batchId: config.batchId,
    status: "awaiting-independent-review",
    candidateCount: normalized.candidateCount,
    fixtureCount: fixtureArtifact.fixtures.length,
    passingCandidateCount: verification.candidates.filter(
      (candidate: { passed: boolean }) => candidate.passed,
    ).length,
    normalizedArtifactDigest: normalized.artifactDigest,
    verificationDigest: verification.verificationDigest,
    manifestDigest: manifest.manifestDigest,
    engineContractDigest: engineContract.engineContractDigest,
    requiredIndependentReviews,
    committedIndependentReviews: 0,
    editorialPresent: false,
    publishedAcceptedTotal: previous.tracker.acceptedTotal,
  }
  const preparedSummary = {
    ...preparedSummaryBase,
    preparedSummaryDigest: sha256(preparedSummaryBase),
  }

  return {
    repositoryRoot,
    config: { ...config, requiredIndependentReviews },
    raw,
    normalized,
    fixtureArtifact,
    engineContract,
    verification,
    regressionEngineContract,
    regressionVerification,
    manifest,
    preparedSummary,
    previousBatches: previous.previousBatches,
    laterBatches: previous.laterBatches,
    priorRuntimeProjections: previous.runtimeProjections,
    priorTracker: previous.tracker,
  }
}

export async function writeAuthoredBatchArtifacts({
  repositoryRoot,
  computed,
}: {
  repositoryRoot: string
  computed: Awaited<ReturnType<typeof buildAuthoredBatchArtifacts>>
}) {
  const batchDir = resolve(repositoryRoot, batchDirectory(computed.config))
  const reviewsDir = resolve(batchDir, "reviews")
  await mkdir(reviewsDir, { recursive: true })
  const reviewFiles = (await readdir(reviewsDir, { withFileTypes: true })).filter(
    (entry) => entry.isFile() && entry.name.endsWith(".json"),
  )
  if (reviewFiles.length > 0 || (await optionalJson(resolve(batchDir, "editorial.json")))) {
    throw new Error(
      `Batch ${computed.config.batchId} is immutable after review or editorial evidence exists`,
    )
  }

  const artifacts = [
    ["candidates.raw.json", computed.raw],
    ["candidates.normalized.json", computed.normalized],
    ["fixtures.json", computed.fixtureArtifact],
    ["engine-contract.json", computed.engineContract],
    ["verification.json", computed.verification],
    ["review-manifest.json", computed.manifest],
    ["prepared-summary.generated.json", computed.preparedSummary],
  ] as const
  for (const [file, expected] of artifacts) {
    const existing = await optionalJson(resolve(batchDir, file))
    if (existing !== null && canonicalJson(existing) !== canonicalJson(expected)) {
      throw new Error(
        `Batch ${computed.config.batchId} is immutable; create a new batch instead of replacing ${file}`,
      )
    }
  }
  await Promise.all(
    artifacts.map(([file, value]) =>
      writeFile(resolve(batchDir, file), prettyJson(value), "utf8"),
    ),
  )
}

export async function readCommittedAuthoredBatch({
  repositoryRoot,
  config,
}: {
  repositoryRoot: string
  config: AuthoredBatchConfig
}) {
  const batchDir = resolve(repositoryRoot, batchDirectory(config))
  const reviewFiles = (await readdir(resolve(batchDir, "reviews"), {
    withFileTypes: true,
  }))
    .filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
    .map((entry) => entry.name)
    .sort()
  return {
    raw: await readJson(resolve(batchDir, "candidates.raw.json")),
    normalized: await readJson(resolve(batchDir, "candidates.normalized.json")),
    fixtureArtifact: await readJson(resolve(batchDir, "fixtures.json")),
    engineContract: await readJson(resolve(batchDir, "engine-contract.json")),
    verification: await readJson(resolve(batchDir, "verification.json")),
    manifest: await readJson(resolve(batchDir, "review-manifest.json")),
    preparedSummary: await readJson(
      resolve(batchDir, "prepared-summary.generated.json"),
    ),
    summary: await optionalJson(resolve(batchDir, "summary.generated.json")),
    reviews: await Promise.all(
      reviewFiles.map((file) => readJson(resolve(batchDir, "reviews", file))),
    ),
    editorial: await optionalJson(resolve(batchDir, "editorial.json")),
    runtimeProjections: await readJson(
      resolve(repositoryRoot, bankDirectory(config), "runtime-projections.generated.json"),
    ),
    tracker: await readJson(
      resolve(repositoryRoot, bankDirectory(config), "tracker.generated.json"),
    ),
  }
}

type BatchArtifacts = Pick<
  Awaited<ReturnType<typeof buildAuthoredBatchArtifacts>>,
  | "raw"
  | "normalized"
  | "fixtureArtifact"
  | "engineContract"
  | "verification"
  | "manifest"
  | "preparedSummary"
>
type CommittedBatch = Awaited<ReturnType<typeof readCommittedAuthoredBatch>>

export function mechanicalDriftErrors({
  computed,
  committed,
}: {
  computed: BatchArtifacts
  committed: CommittedBatch
}) {
  const errors: string[] = []
  for (const [label, expected, actual] of [
    ["raw candidates", computed.raw, committed.raw],
    ["normalized candidates", computed.normalized, committed.normalized],
    ["fixture artifact", computed.fixtureArtifact, committed.fixtureArtifact],
    ["engine contract", computed.engineContract, committed.engineContract],
    ["verification", computed.verification, committed.verification],
    ["review manifest", computed.manifest, committed.manifest],
    ["prepared summary", computed.preparedSummary, committed.preparedSummary],
  ] as const) {
    if (canonicalJson(expected) !== canonicalJson(actual)) {
      errors.push(`Committed ${label} has deterministic drift`)
    }
  }
  return errors
}

export function reviewIdentityAndScopeErrors(
  computed: BatchArtifacts,
  review: JsonRecord,
  { reviewerIds, reviewRunIds }: { reviewerIds: Set<string>; reviewRunIds: Set<string> },
) {
  const errors: string[] = []
  const reviewerId = review.reviewerId
  const reviewRunId = review.reviewRunId
  if (review.schemaVersion !== 2) {
    errors.push(`Invalid review schema: ${String(reviewerId ?? "<unknown>")}`)
  }
  if (review.declaredIndependent !== true) {
    errors.push(`Review must declare independence: ${String(reviewerId ?? "<unknown>")}`)
  }
  if (typeof reviewerId !== "string" || !reviewerId.trim()) {
    errors.push("Review reviewerId must be a non-empty string")
  } else if (reviewerIds.has(reviewerId)) {
    errors.push(`Duplicate reviewer identity: ${reviewerId}`)
  } else {
    reviewerIds.add(reviewerId)
  }
  if (typeof reviewRunId !== "string" || !reviewRunId.trim()) {
    errors.push("Review reviewRunId must be a non-empty string")
  } else if (reviewRunIds.has(reviewRunId)) {
    errors.push(`Duplicate review run: ${reviewRunId}`)
  } else {
    reviewRunIds.add(reviewRunId)
  }
  if (
    review.batchId !== computed.normalized.batchId ||
    review.manifestDigest !== computed.manifest.manifestDigest
  ) {
    errors.push(`Stale review scope: ${String(reviewerId ?? "<unknown>")}`)
  }
  if (
    typeof review.reviewDigest !== "string" ||
    review.reviewDigest !== sha256(withoutDigest(review, "reviewDigest"))
  ) {
    errors.push(`Stale review digest: ${String(reviewerId ?? "<unknown>")}`)
  }
  return errors
}

export function reviewVerdictErrors(
  computed: BatchArtifacts,
  reviewerId: unknown,
  verdicts: JsonRecord[],
) {
  const errors: string[] = []
  for (const candidate of computed.normalized.candidates) {
    const evidence = computed.verification.candidates.find(
      (item: { candidateId: string; revision: number }) =>
        item.candidateId === candidate.id && item.revision === candidate.revision,
    )
    const matching = verdicts.filter(
      (verdict) =>
        verdict.candidateId === candidate.id &&
        verdict.revision === candidate.revision,
    )
    if (matching.length !== 1) {
      errors.push(
        `Review ${String(reviewerId ?? "<unknown>")} requires one verdict for ${candidate.id}`,
      )
      continue
    }
    const verdict = matching[0]!
    if (
      verdict.candidateDigest !== candidate.candidateDigest ||
      verdict.fixtureResultsDigest !== evidence?.fixtureResultsDigest
    ) {
      errors.push(
        `Stale review evidence: ${candidate.id}/${String(reviewerId ?? "<unknown>")}`,
      )
    }
    if (!["pass", "fail"].includes(String(verdict.verdict))) {
      errors.push(
        `Invalid review verdict: ${candidate.id}/${String(reviewerId ?? "<unknown>")}`,
      )
    }
  }
  return errors
}

export function batchSourceErrors(reviews: JsonRecord[], editorial?: JsonRecord | null) {
  const errors: string[] = []
  const commentReviews = reviews.filter((review) => Object.hasOwn(review, "source"))
  if (commentReviews.length > 0) {
    if (commentReviews.length !== reviews.length) {
      errors.push("Reviews must use the same source kind")
    }
    const providers = new Set(commentReviews.map((review) => {
      const model = (review.source as JsonRecord)?.model
      return typeof model === "string" ? model.split("-", 1)[0] : undefined
    }))
    if (reviews.length >= 2 && (!providers.has("claude") || !providers.has("gpt"))) {
      errors.push("PR comment reviews require both Claude and GPT")
    }
    for (const key of ["reviewerId", "reviewRunId"]) {
      if (new Set(reviews.map((review) => review[key])).size !== reviews.length) {
        errors.push(`PR comment reviews must not share a ${key}`)
      }
    }
  }
  // Each PR runId must match its record, so compare record IDs across both transports.
  if (
    typeof editorial?.editorialRunId === "string" &&
    reviews.some((review) => review.reviewRunId === editorial.editorialRunId)
  ) {
    errors.push(`Duplicate source.runId: ${editorial.editorialRunId}`)
  }
  const records = editorial ? [...reviews, editorial] : reviews
  const pullRequests = new Set<string>()
  for (const key of ["url", "sha256"]) {
    const seen = new Set<string>()
    for (const record of records) {
      const value = (record.source as JsonRecord)?.[key]
      if (typeof value !== "string") continue
      if (key === "url") {
        const pr = PR_COMMENT_URL.exec(value)?.[1]
        if (pr) pullRequests.add(pr)
      }
      if (seen.has(value)) errors.push(`Duplicate source.${key}: ${value}`)
      seen.add(value)
    }
  }
  if (pullRequests.size > 1) errors.push("All PR comments must belong to the same PR")
  return errors
}

function validateCommittedReviews({
  computed,
  reviews,
  editorial,
  batchPath,
}: {
  computed: Awaited<ReturnType<typeof buildAuthoredBatchArtifacts>>
  reviews: JsonRecord[]
  editorial?: JsonRecord | null
  batchPath: string
}) {
  const errors: string[] = []
  const seen = { reviewerIds: new Set<string>(), reviewRunIds: new Set<string>() }
  const candidateKeys = new Set(
    computed.normalized.candidates.map(
      (candidate: { id: string; revision: number }) =>
        `${candidate.id}@${candidate.revision}`,
    ),
  )
  for (const review of reviews) {
    const reviewerId = review.reviewerId
    errors.push(...reviewIdentityAndScopeErrors(computed, review, seen))
    errors.push(
      ...provenanceErrors({
        record: review,
        label: `Review ${String(reviewerId ?? "<unknown>")}`,
        repositoryRoot: computed.repositoryRoot,
        batchPath,
        sequence: computed.normalized.sequence,
        role: "review",
      }),
    )

    const verdicts = Array.isArray(review.verdicts)
      ? (review.verdicts as JsonRecord[])
      : []
    for (const verdict of verdicts) {
      const key = `${String(verdict.candidateId)}@${String(verdict.revision)}`
      if (!candidateKeys.has(key)) {
        errors.push(`Unknown review verdict: ${key}/${String(reviewerId ?? "<unknown>")}`)
      }
    }
    errors.push(...reviewVerdictErrors(computed, reviewerId, verdicts))
  }
  if (computed.normalized.sequence >= PROVENANCE_MIN_SEQUENCE) {
    errors.push(...batchSourceErrors(reviews, editorial))
  }
  return errors
}

export function evidenceBatch(committed: CommittedBatch) {
  return {
    normalized: committed.normalized,
    fixtureArtifact: committed.fixtureArtifact,
    verification: committed.verification,
    manifest: committed.manifest,
    reviews: committed.reviews,
    editorial: committed.editorial,
  }
}

export function buildPublicationArtifacts(
  computed: BatchArtifacts,
  committed: CommittedBatch,
  evaluated: ReturnType<typeof evaluateBatchEvidence>,
  compiled: ReturnType<typeof compileAcceptedBank>,
) {
  const runtimeProjections = createRuntimeProjections(compiled)
  const tracker = buildTracker(compiled)
  const summaryBase = {
    schemaVersion: 2,
    batchId: computed.normalized.batchId,
    status: "published",
    batchDigest: evaluated.batchDigest,
    bankDigest: compiled.bankDigest,
    projectionDigest: runtimeProjections.projectionDigest,
    trackerDigest: tracker.trackerDigest,
    generated: evaluated.summary.generated,
    accepted: evaluated.summary.accepted,
    rejected: evaluated.summary.rejected,
    blocked: evaluated.summary.blocked,
    counts: {
      byLevel: tracker.counts.byLevel,
      byFamily: tracker.counts.byFamily,
      byLevelAndFamily: tracker.counts.byLevelAndFamily,
      byFlavor: tracker.counts.byFlavor,
    },
    manifestDigest: computed.manifest.manifestDigest,
    reviewDigests: committed.reviews
      .map((review) => review.reviewDigest)
      .sort(),
    editorialDigest: committed.editorial?.editorialDigest ?? null,
  }
  const summary = { ...summaryBase, summaryDigest: sha256(summaryBase) }
  return {
    runtimeProjections,
    tracker,
    summary,
  }
}

export function buildAuthoredBatchPublication({
  computed,
  committed,
}: {
  computed: Awaited<ReturnType<typeof buildAuthoredBatchArtifacts>>
  committed: Awaited<ReturnType<typeof readCommittedAuthoredBatch>>
}) {
  const batchPath = batchDirectory(computed.config)
  const errors = [
    ...mechanicalDriftErrors({ computed, committed }),
    ...validateCommittedReviews({
      computed,
      reviews: committed.reviews,
      editorial: committed.editorial,
      batchPath,
    }),
  ]
  const requiredReviews = computed.config.requiredIndependentReviews ?? 2
  if (committed.reviews.length < requiredReviews) {
    errors.push(
      `Batch ${computed.config.batchId} requires ${requiredReviews} independent reviews`,
    )
  }
  if (committed.editorial === null) {
    errors.push(`Batch ${computed.config.batchId} requires separate editorial evidence`)
  } else {
    if (
      committed.reviews.some(
        (review) => review.reviewerId === committed.editorial?.editorialActor,
      )
    ) {
      errors.push("Editorial actor must differ from every reviewer")
    }
    errors.push(
      ...provenanceErrors({
        record: committed.editorial,
        label: "Editorial",
        repositoryRoot: computed.repositoryRoot,
        batchPath,
        sequence: computed.normalized.sequence,
        role: "editorial",
      }),
    )
  }

  for (const review of committed.reviews) {
    for (const verdict of Array.isArray(review.verdicts) ? review.verdicts : []) {
      if (verdict.verdict !== "pass") {
        errors.push(
          `Batch ${computed.config.batchId} is fail-closed after reviewer disagreement: ${String(verdict.candidateId)}/${String(review.reviewerId)}`,
        )
      }
    }
  }
  if (committed.editorial !== null) {
    for (const decision of Array.isArray(committed.editorial.decisions)
      ? committed.editorial.decisions
      : []) {
      if (decision.status !== "accepted") {
        errors.push(
          `Batch ${computed.config.batchId} is fail-closed after editorial rejection: ${String(decision.candidateId)}`,
        )
      }
    }
  }

  const currentBatch = evidenceBatch(committed)
  const evaluated = evaluateBatchEvidence(currentBatch)
  errors.push(...evaluated.errors)
  const compiled = compileAcceptedBank([...computed.previousBatches, currentBatch])
  errors.push(...compiled.errors)
  return {
    errors: [...new Set(errors)],
    ...buildPublicationArtifacts(computed, committed, evaluated, compiled),
  }
}

function publicationDriftErrors({
  expected,
  committed,
}: {
  expected: ReturnType<typeof buildAuthoredBatchPublication>
  committed: Awaited<ReturnType<typeof readCommittedAuthoredBatch>>
}) {
  const errors: string[] = []
  for (const [label, expectedValue, committedValue] of [
    ["batch summary", expected.summary, committed.summary],
  ] as const) {
    if (canonicalJson(expectedValue) !== canonicalJson(committedValue)) {
      errors.push(`Published ${label} is stale; run the batch publication command`)
    }
  }
  return errors
}

export function checkAuthoredBatchState({
  computed,
  committed,
}: {
  computed: Awaited<ReturnType<typeof buildAuthoredBatchArtifacts>>
  committed: Awaited<ReturnType<typeof readCommittedAuthoredBatch>>
}) {
  const errors = [
    ...mechanicalDriftErrors({ computed, committed }),
    ...validateCommittedReviews({
      computed,
      reviews: committed.reviews,
      batchPath: batchDirectory(computed.config),
    }),
  ]
  const committedIndependentReviews = committed.reviews.length
  if (errors.length > 0) {
    return { status: "invalid-review-evidence", errors, committedIndependentReviews }
  }

  if (committed.editorial === null) {
    if (
      canonicalJson(computed.priorRuntimeProjections) !==
      canonicalJson(committed.runtimeProjections)
    ) {
      errors.push("Runtime projections must preserve the prior published bank before editorial acceptance")
    }
    if (canonicalJson(computed.priorTracker) !== canonicalJson(committed.tracker)) {
      errors.push("Tracker must preserve the prior published bank before editorial acceptance")
    }
    if (committed.summary !== null) {
      errors.push("Batch summary must be absent before editorial acceptance")
    }
    const requiredReviews = computed.config.requiredIndependentReviews ?? 2
    const status =
      committedIndependentReviews === 0
        ? "awaiting-independent-review"
        : committedIndependentReviews < requiredReviews
          ? "awaiting-second-independent-review"
          : "awaiting-editorial"
    return { status, errors, committedIndependentReviews }
  }

  const publication = buildAuthoredBatchPublication({ computed, committed })
  if (publication.errors.length > 0) {
    return {
      status: "invalid-editorial-evidence",
      errors: publication.errors,
      committedIndependentReviews,
    }
  }
  const publicationErrors = publicationDriftErrors({ expected: publication, committed })
  if (computed.laterBatches.length === 0) {
    for (const [label, expectedValue, committedValue] of [
      ["runtime projections", publication.runtimeProjections, committed.runtimeProjections],
      ["tracker", publication.tracker, committed.tracker],
    ] as const) {
      if (canonicalJson(expectedValue) !== canonicalJson(committedValue)) {
        publicationErrors.push(
          `Published ${label} is stale; run the batch publication command`,
        )
      }
    }
  }
  return {
    status: publicationErrors.length > 0 ? "ready-to-publish" : "published",
    errors: publicationErrors,
    committedIndependentReviews,
  }
}

export async function publishAuthoredBatchArtifacts({
  repositoryRoot,
  computed,
}: {
  repositoryRoot: string
  computed: Awaited<ReturnType<typeof buildAuthoredBatchArtifacts>>
}) {
  if (computed.laterBatches.length > 0) {
    throw new Error(
      `Cannot republish ${computed.config.batchId} after later batches exist; publish the latest batch instead`,
    )
  }
  const committed = await readCommittedAuthoredBatch({
    repositoryRoot,
    config: computed.config,
  })
  const publication = buildAuthoredBatchPublication({ computed, committed })
  if (publication.errors.length > 0) {
    throw new Error(
      `Cannot publish ${computed.config.batchId}:\n${publication.errors.join("\n")}`,
    )
  }
  await Promise.all([
    writeFile(
      resolve(repositoryRoot, bankDirectory(computed.config), "runtime-projections.generated.json"),
      prettyJson(publication.runtimeProjections),
      "utf8",
    ),
    writeFile(
      resolve(repositoryRoot, bankDirectory(computed.config), "tracker.generated.json"),
      prettyJson(publication.tracker),
      "utf8",
    ),
    writeFile(
      resolve(repositoryRoot, batchDirectory(computed.config), "summary.generated.json"),
      prettyJson(publication.summary),
      "utf8",
    ),
  ])
}
