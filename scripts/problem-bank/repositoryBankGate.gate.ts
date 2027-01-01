import { execFile } from "node:child_process"
import { promisify } from "node:util"
import { cp, mkdtemp, readdir, readFile, rename, rm, symlink } from "node:fs/promises"
import { tmpdir } from "node:os"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"
import {
  batchSourceErrors,
  type LoadedBatch,
  PROVENANCE_MIN_SEQUENCE,
  provenanceErrors,
} from "./batchArtifactSupport"
import {
  evaluateBankGate,
  evaluateBatchEvidence,
  loadBatchDirectories,
  publishedBatchHistory,
  verifyLegacyEvidence,
} from "./batchPipeline.mjs"

const run = promisify(execFile)
const repositoryRoot = process.cwd()
const bankRoot = resolve(repositoryRoot, "curriculum/problem-bank")

async function readJson(path: string) {
  return JSON.parse(await readFile(path, "utf8"))
}

async function resolveBaselineSha(): Promise<string | null> {
  const explicit = process.env.NABI_BASE_SHA?.trim()
  if (explicit && !/^0+$/.test(explicit)) return explicit

  try {
    const { stdout } = await run("git", ["merge-base", "origin/main", "HEAD"], {
      cwd: repositoryRoot,
    })
    const mergeBase = stdout.trim()
    if (mergeBase) return mergeBase
  } catch {
    // A local checkout without origin/main falls through to the parent commit.
  }

  try {
    return (await run("git", ["rev-parse", "HEAD^"], { cwd: repositoryRoot })).stdout.trim()
  } catch {
    return null
  }
}

async function readBaselineTracker() {
  const sha = await resolveBaselineSha()
  if (!sha) return null

  const trackerPath = "curriculum/problem-bank/tracker.generated.json"
  const { stdout: trackedPaths } = await run(
    "git",
    ["ls-tree", "--name-only", sha, "--", trackerPath],
    { cwd: repositoryRoot },
  )
  if (!trackedPaths.trim()) return null

  const { stdout } = await run("git", ["show", `${sha}:${trackerPath}`], {
    cwd: repositoryRoot,
    maxBuffer: 10 * 1024 * 1024,
  })
  return JSON.parse(stdout)
}

async function immutableBaselineBatchErrors(): Promise<string[]> {
  const sha = await resolveBaselineSha()
  if (!sha) return []

  const batchesPath = "curriculum/problem-bank/batches"
  const { stdout: baselineEntries } = await run(
    "git",
    ["ls-tree", "-d", "--name-only", `${sha}:${batchesPath}`],
    { cwd: repositoryRoot },
  )
  const baselineDirectories = new Set(
    baselineEntries.split("\n").map((entry) => entry.trim()).filter(Boolean),
  )
  if (baselineDirectories.size === 0) return []

  const { stdout: changedPaths } = await run(
    "git",
    ["diff", "--name-only", sha, "--", batchesPath],
    { cwd: repositoryRoot },
  )
  return changedPaths
    .split("\n")
    .map((path) => path.trim())
    .filter(Boolean)
    .flatMap((path) => {
      const relative = path.slice(`${batchesPath}/`.length)
      const batchDirectory = relative.split("/")[0]
      return baselineDirectories.has(batchDirectory)
        ? [`Immutable baseline batch path changed: ${path}`]
        : []
    })
}

const [batches, published, committedTracker, baselineTracker, legacyIndex] =
  await Promise.all([
    loadBatchDirectories(bankRoot),
    readJson(resolve(bankRoot, "runtime-projections.generated.json")),
    readJson(resolve(bankRoot, "tracker.generated.json")),
    readBaselineTracker(),
    readJson(resolve(bankRoot, "legacy/v1-128.index.json")),
  ])

const editoriallyCompletedBatches = batches.filter(
  (batch) => batch.editorial !== null && batch.editorial !== undefined,
)
const publishedBatches = publishedBatchHistory(editoriallyCompletedBatches)

// Batches 1 to 21 predate provenance. A new batch cannot claim an old number to skip it.
const LEGACY_BATCH_COUNT = 21

function sequenceErrors(loaded: LoadedBatch[]) {
  const sequences = loaded.map(({ normalized }) => normalized?.sequence)
  const errors = sequences
    .filter((sequence, index) => sequences.indexOf(sequence) !== index)
    .map((sequence) => `Duplicate batch sequence: ${sequence}`)
  const legacy = sequences.filter((sequence) => !(Number(sequence) >= PROVENANCE_MIN_SEQUENCE))
  if (legacy.length > LEGACY_BATCH_COUNT) {
    errors.push(`New batches must use sequence ${PROVENANCE_MIN_SEQUENCE} or later`)
  }
  return errors
}

function repositoryEvidenceErrors(loaded: LoadedBatch[]) {
  return loaded.flatMap((batch) => {
    const { normalized, reviews = [], editorial, loaderErrors = [] } = batch
    const { batchId, sequence } = normalized ?? {}
    if (loaderErrors.length || typeof sequence !== "number" || sequence < PROVENANCE_MIN_SEQUENCE) {
      return loaderErrors
    }
    const context = { repositoryRoot, batchPath: `curriculum/problem-bank/batches/${batchId}`, sequence }
    const errors = reviews.flatMap((record) => provenanceErrors({
      ...context, record, role: "review", label: `Review ${record.reviewerId}`,
    }))
    if (editorial != null) {
      errors.push(...provenanceErrors({
        ...context, record: editorial, role: "editorial", label: "Editorial",
      }))
      // publishedBatchHistory drops unpublished batches, so check every editorial decision here.
      if (new Set(reviews.map((review) => review.reviewerId)).size < 2) {
        errors.push("Editorial decisions require 2 independent reviews")
      }
      errors.push(...evaluateBatchEvidence(batch).errors)
    }
    errors.push(...batchSourceErrors(reviews, editorial))
    return errors.map((error) => `${batchId}: ${error}`)
  })
}

describe("repository-wide problem-bank integrity", () => {
  it("loads every batch and enforces current publication plus append-only history", () => {
    expect(repositoryEvidenceErrors(batches)).toEqual([])
    expect(sequenceErrors(batches)).toEqual([])
    const result = evaluateBankGate({
      batches: publishedBatches,
      published,
      committedTracker,
      baselineTracker,
    })
    expect(result.errors).toEqual([])
  })

  it("rejects missing provenance in an unregistered batch before editorial", async () => {
    const { stdout } = await run("git", ["rev-parse", "HEAD"])
    const errors = repositoryEvidenceErrors([{
      normalized: { batchId: "unregistered", sequence: 28 },
      reviews: [{ reviewerId: "pending", reviewedHead: stdout.trim() }],
      editorial: null,
    }])
    expect(errors).toContainEqual(expect.stringContaining("requires exactly one of sourceBuzzEventId and source"))
  })

  it.each<[string, (batch: LoadedBatch) => void, string]>([
    ["one review", (batch) => { batch.reviews!.pop() }, "require 2 independent reviews"],
    ["a reviewer as editor", (batch) => {
      batch.editorial!.editorialActor = batch.reviews![0]!.reviewerId
    }, "Editorial actor must differ from reviewers"],
  ])("rejects an unpublished editorial decision with %s", (_, change, expected) => {
    const batch = structuredClone(batches.at(-1)!)
    change(batch)
    expect(repositoryEvidenceErrors([batch])).toContainEqual(expect.stringContaining(expected))
  })

  it.each([21, 22])("rejects a new batch that claims sequence %i", (sequence) => {
    expect(sequenceErrors([...batches, { normalized: { batchId: "new", sequence } }])).toContainEqual(
      expect.stringContaining("New batches must use sequence"),
    )
  })

  it("rejects a review hidden behind a symbolic link", async () => {
    const root = await mkdtemp(resolve(tmpdir(), "nabimd-bank-"))
    try {
      const name = "2026-08-29-l1-tables-031"
      await cp(resolve(bankRoot, "batches", name), resolve(root, "batches", name), { recursive: true })
      const review = (await readdir(resolve(root, "batches", name, "reviews"))).find((file) => file.endsWith(".json"))!
      const path = resolve(root, "batches", name, "reviews", review)
      await rename(path, resolve(root, "moved.json"))
      await symlink(resolve(root, "moved.json"), path)
      const [batch] = await loadBatchDirectories(root)
      expect(batch?.loaderErrors).toContainEqual(expect.stringContaining("must be a regular file"))
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it("keeps frozen legacy evidence intact without promoting its counts", async () => {
    expect(await verifyLegacyEvidence({ repositoryRoot, index: legacyIndex })).toEqual([])
  })

  it("allows only new batch directories beyond the baseline", async () => {
    expect(await immutableBaselineBatchErrors()).toEqual([])
  })

  it("keeps the generic generation alias read-only after batches are sealed", async () => {
    const packageJson = await readJson(resolve(repositoryRoot, "package.json"))
    expect(packageJson.scripts["bank:batch:generate"]).toBe(
      "npm run bank:batch:generate:check",
    )
  })
})
