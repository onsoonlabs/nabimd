import { readFile, readdir, mkdir, writeFile } from "node:fs/promises"
import { resolve } from "node:path"
import { level12SeedFixtures } from "../../src/content/level12SeedFixtures"
import { level12SeedProblems } from "../../src/content/level12SeedProblems"
import { level35SeedFixtures } from "../../src/content/level35SeedFixtures"
import { level35SeedProblems } from "../../src/content/level35SeedProblems"
import { validateProblemBank } from "../../src/content/validateProblemBank"
import {
  buildFixtureArtifact,
  buildPublicationArtifacts,
  evidenceBatch,
  mechanicalDriftErrors,
  reviewIdentityAndScopeErrors,
  reviewVerdictErrors,
  toBatchCandidate,
  verifyWithRealEngine,
} from "./batchArtifactSupport"
import {
  buildReviewManifest,
  buildTracker,
  compileAcceptedBank,
  createRuntimeProjections,
  evaluateBatchEvidence,
  normalizeBatch,
} from "./batchPipeline.mjs"
import { buildEngineContract } from "./engineContract"
import { canonicalJson, sha256 } from "./pipeline.mjs"

export const SEED_BATCH_ID = "2026-07-19-milestone-1-foundation-001"

const BANK_ROOT = "curriculum/problem-bank"
const BATCH_ROOT = `${BANK_ROOT}/batches/${SEED_BATCH_ID}`

type JsonRecord = Record<string, unknown>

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

export async function buildSeedBatchArtifacts({
  repositoryRoot,
}: {
  repositoryRoot: string
}) {
  const prompt = await readFile(
    resolve(repositoryRoot, BATCH_ROOT, "generation-prompt.md"),
    "utf8",
  )
  const fixtures = [...level12SeedFixtures, ...level35SeedFixtures]
  const seedProblems = [...level12SeedProblems, ...level35SeedProblems]
  const sourceValidationErrors = validateProblemBank(seedProblems, fixtures)
  if (sourceValidationErrors.length > 0) {
    throw new Error(`Schema-v2 seed validation failed:\n${sourceValidationErrors.join("\n")}`)
  }

  const raw = {
    schemaVersion: 2,
    batchId: SEED_BATCH_ID,
    sequence: 1,
    curriculumVersion: "2026-07-19",
    generatedBy: "codex-build-time-seed-materializer",
    generatedOn: "2026-07-19",
    candidates: seedProblems.map(toBatchCandidate),
  }
  const normalized = normalizeBatch(raw, prompt)
  const fixtureArtifact = buildFixtureArtifact(SEED_BATCH_ID, fixtures, "Seed fixture")
  const regressionEngineContract = await buildEngineContract({ repositoryRoot })
  const regressionVerification = await verifyWithRealEngine(
    normalized,
    fixtureArtifact,
    regressionEngineContract.engineContractDigest,
  )
  const batchDir = resolve(repositoryRoot, BATCH_ROOT)
  const reviewFiles = (await readdir(resolve(batchDir, "reviews"), {
    withFileTypes: true,
  })).filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
  const sealed =
    reviewFiles.length > 0 || Boolean(await optionalJson(resolve(batchDir, "editorial.json")))
  const engineContract = sealed
    ? await readJson(resolve(batchDir, "engine-contract.json"))
    : regressionEngineContract
  const verification = sealed
    ? await readJson(resolve(batchDir, "verification.json"))
    : regressionVerification
  const manifest = buildReviewManifest({
    normalized,
    fixtureArtifact,
    verification,
  })

  const pendingCompiled = compileAcceptedBank([])
  const runtimeProjections = createRuntimeProjections(pendingCompiled)
  const tracker = buildTracker(pendingCompiled)
  const preparedSummaryBase = {
    schemaVersion: 2,
    batchId: SEED_BATCH_ID,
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
    requiredIndependentReviews: 2,
    committedIndependentReviews: 0,
    editorialPresent: false,
    publishedAcceptedTotal: 0,
  }
  const preparedSummary = {
    ...preparedSummaryBase,
    preparedSummaryDigest: sha256(preparedSummaryBase),
  }

  return {
    raw,
    normalized,
    fixtureArtifact,
    engineContract,
    verification,
    regressionEngineContract,
    regressionVerification,
    manifest,
    runtimeProjections,
    tracker,
    preparedSummary,
  }
}

export async function writeSeedBatchArtifacts({
  repositoryRoot,
  computed,
}: {
  repositoryRoot: string
  computed: Awaited<ReturnType<typeof buildSeedBatchArtifacts>>
}) {
  const batchDir = resolve(repositoryRoot, BATCH_ROOT)
  await mkdir(resolve(batchDir, "reviews"), { recursive: true })
  const artifacts = [
    ["candidates.raw.json", computed.raw],
    ["candidates.normalized.json", computed.normalized],
    ["fixtures.json", computed.fixtureArtifact],
    ["engine-contract.json", computed.engineContract],
    ["verification.json", computed.verification],
    ["review-manifest.json", computed.manifest],
    ["prepared-summary.generated.json", computed.preparedSummary],
  ] as const
  const reviewFiles = (await readdir(resolve(batchDir, "reviews"), {
    withFileTypes: true,
  })).filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
  if (reviewFiles.length > 0 || (await optionalJson(resolve(batchDir, "editorial.json")))) {
    throw new Error(
      `Batch ${SEED_BATCH_ID} is immutable after review or editorial evidence exists`,
    )
  }
  for (const [file, expected] of artifacts) {
    const existing = await optionalJson(resolve(batchDir, file))
    if (existing !== null && canonicalJson(existing) !== canonicalJson(expected)) {
      throw new Error(
        `Batch ${SEED_BATCH_ID} is immutable; create a new batch instead of replacing ${file}`,
      )
    }
  }
  await Promise.all(
    artifacts.map(([file, value]) =>
      writeFile(resolve(batchDir, file), prettyJson(value), "utf8"),
    ),
  )
  await Promise.all([
    writeFile(
      resolve(repositoryRoot, BANK_ROOT, "runtime-projections.generated.json"),
      prettyJson(computed.runtimeProjections),
      "utf8",
    ),
    writeFile(
      resolve(repositoryRoot, BANK_ROOT, "tracker.generated.json"),
      prettyJson(computed.tracker),
      "utf8",
    ),
  ])
}

export async function readCommittedSeedBatch({
  repositoryRoot,
}: {
  repositoryRoot: string
}) {
  const batchDir = resolve(repositoryRoot, BATCH_ROOT)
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
      resolve(repositoryRoot, BANK_ROOT, "runtime-projections.generated.json"),
    ),
    tracker: await readJson(
      resolve(repositoryRoot, BANK_ROOT, "tracker.generated.json"),
    ),
  }
}

function validateCommittedReviews({
  computed,
  reviews,
}: {
  computed: Awaited<ReturnType<typeof buildSeedBatchArtifacts>>
  reviews: JsonRecord[]
}) {
  const errors: string[] = []
  const seen = { reviewerIds: new Set<string>(), reviewRunIds: new Set<string>() }
  for (const review of reviews) {
    errors.push(...reviewIdentityAndScopeErrors(computed, review, seen))
    const verdicts = Array.isArray(review.verdicts) ? review.verdicts : []
    errors.push(...reviewVerdictErrors(computed, review.reviewerId, verdicts))
  }
  return errors
}

export function buildSeedBatchPublication({
  computed,
  committed,
}: {
  computed: Awaited<ReturnType<typeof buildSeedBatchArtifacts>>
  committed: Awaited<ReturnType<typeof readCommittedSeedBatch>>
}) {
  const errors = [
    ...mechanicalDriftErrors({ computed, committed }),
    ...validateCommittedReviews({ computed, reviews: committed.reviews }),
  ]
  if (committed.reviews.length < 2) {
    errors.push("Foundation seed batch requires two independent reviews")
  }
  if (committed.editorial === null) {
    errors.push("Foundation seed batch requires separate editorial evidence")
  } else if (
    committed.reviews.some(
      (review) => review.reviewerId === committed.editorial?.editorialActor,
    )
  ) {
    errors.push("Foundation editorial actor must differ from every reviewer")
  }
  const batch = evidenceBatch(committed)
  const evaluated = evaluateBatchEvidence(batch)
  errors.push(...evaluated.errors)
  const compiled = compileAcceptedBank([batch])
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
  expected: ReturnType<typeof buildSeedBatchPublication>
  committed: Awaited<ReturnType<typeof readCommittedSeedBatch>>
}) {
  const errors: string[] = []
  if (canonicalJson(expected.summary) !== canonicalJson(committed.summary)) {
    errors.push("Published batch summary is stale; foundation history must not be rewritten")
  }

  const foundationTrackerEntry = committed.tracker.batches?.find(
    (batch: { batchId?: string }) => batch.batchId === SEED_BATCH_ID,
  )
  if (
    !foundationTrackerEntry ||
    foundationTrackerEntry.batchDigest !== expected.summary.batchDigest ||
    foundationTrackerEntry.accepted !== expected.summary.accepted
  ) {
    errors.push("Published tracker no longer contains the sealed foundation batch")
  }

  const committedProblems = Object.values(
    committed.runtimeProjections.levels ?? {},
  ).flat() as JsonRecord[]
  const expectedProblems = Object.values(
    expected.runtimeProjections.levels ?? {},
  ).flat() as JsonRecord[]
  for (const problem of expectedProblems) {
    const published = committedProblems.find(
      (candidate) => candidate.id === problem.id,
    )
    if (!published) {
      errors.push(
        `Published runtime bank no longer contains foundation problem ${String(problem.id)}@${String(problem.revision)}`,
      )
      continue
    }

    const publishedRevision = published.revision ?? 1
    const foundationRevision = problem.revision ?? 1
    if (
      typeof publishedRevision !== "number" ||
      !Number.isInteger(publishedRevision) ||
      publishedRevision < 1
    ) {
      errors.push(
        `Published runtime bank has invalid revision ${String(publishedRevision)} for foundation problem ${String(problem.id)}`,
      )
      continue
    }
    if (
      typeof foundationRevision !== "number" ||
      !Number.isInteger(foundationRevision) ||
      foundationRevision < 1
    ) {
      errors.push(
        `Sealed foundation problem ${String(problem.id)} has invalid revision ${String(foundationRevision)}`,
      )
      continue
    }
    if (publishedRevision < foundationRevision) {
      errors.push(
        `Published runtime bank regressed foundation problem ${String(problem.id)} from revision ${foundationRevision} to ${publishedRevision}`,
      )
      continue
    }

    if (
      publishedRevision === foundationRevision &&
      canonicalJson(published) !== canonicalJson(problem)
    ) {
      errors.push(
        `Published runtime bank changed sealed foundation problem ${String(problem.id)}@${foundationRevision}`,
      )
    }
  }
  return errors
}

export function checkSeedBatchState({
  computed,
  committed,
}: {
  computed: Awaited<ReturnType<typeof buildSeedBatchArtifacts>>
  committed: Awaited<ReturnType<typeof readCommittedSeedBatch>>
}) {
  const errors = [
    ...mechanicalDriftErrors({ computed, committed }),
    ...validateCommittedReviews({ computed, reviews: committed.reviews }),
  ]
  const committedIndependentReviews = committed.reviews.length
  if (errors.length > 0) {
    return { status: "invalid-review-evidence", errors, committedIndependentReviews }
  }
  if (committed.editorial === null) {
    if (canonicalJson(computed.runtimeProjections) !== canonicalJson(committed.runtimeProjections)) {
      errors.push("Runtime projections must remain empty before editorial acceptance")
    }
    if (canonicalJson(computed.tracker) !== canonicalJson(committed.tracker)) {
      errors.push("Tracker must remain empty before editorial acceptance")
    }
    if (committed.summary !== null) {
      errors.push("Batch summary must be absent before editorial acceptance")
    }
    const status =
      committedIndependentReviews === 0
        ? "awaiting-independent-review"
        : committedIndependentReviews === 1
          ? "awaiting-second-independent-review"
          : "awaiting-editorial"
    return { status, errors, committedIndependentReviews }
  }

  const publication = buildSeedBatchPublication({ computed, committed })
  if (publication.errors.length > 0) {
    return {
      status: "invalid-editorial-evidence",
      errors: publication.errors,
      committedIndependentReviews,
    }
  }
  const publicationErrors = publicationDriftErrors({
    expected: publication,
    committed,
  })
  return {
    status: publicationErrors.length > 0 ? "ready-to-publish" : "published",
    errors: publicationErrors,
    committedIndependentReviews,
  }
}

export async function publishSeedBatchArtifacts({
  repositoryRoot,
  computed,
}: {
  repositoryRoot: string
  computed: Awaited<ReturnType<typeof buildSeedBatchArtifacts>>
}) {
  const committed = await readCommittedSeedBatch({ repositoryRoot })
  const publication = buildSeedBatchPublication({ computed, committed })
  if (publication.errors.length > 0) {
    throw new Error(
      `Cannot publish ${SEED_BATCH_ID}:\n${publication.errors.join("\n")}`,
    )
  }
  await Promise.all([
    writeFile(
      resolve(repositoryRoot, BANK_ROOT, "runtime-projections.generated.json"),
      prettyJson(publication.runtimeProjections),
      "utf8",
    ),
    writeFile(
      resolve(repositoryRoot, BANK_ROOT, "tracker.generated.json"),
      prettyJson(publication.tracker),
      "utf8",
    ),
    writeFile(
      resolve(repositoryRoot, BATCH_ROOT, "summary.generated.json"),
      prettyJson(publication.summary),
      "utf8",
    ),
  ])
}
