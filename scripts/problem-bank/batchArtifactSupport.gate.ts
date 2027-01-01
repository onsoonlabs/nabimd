import { execFileSync } from "node:child_process"
import { appendFile, cp, mkdir, mkdtemp, readFile, rename, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { relative, resolve } from "node:path"
import { describe, expect, it, onTestFinished } from "vitest"
import policy from "../../curriculum/problem-bank/engine-contract-policy.json"
import { provenanceErrors } from "./batchArtifactSupport"
import {
  expectDriftErrorsInOrder,
  expectReviewErrorsInOrder,
} from "./batchArtifactAssertions"
import { buildReviewManifest, sealEditorial, sealReview } from "./batchPipeline.mjs"
import { sha256 } from "./pipeline.mjs"
import {
  buildHeadingBatch002Artifacts,
  checkHeadingBatch002State,
  readCommittedHeadingBatch002,
} from "./headingBatch002Support"
import {
  buildImageBatch029Artifacts,
  buildImageBatch029Publication,
  checkImageBatch029State,
  readCommittedImageBatch029,
} from "./imageBatch029Support"
import { buildSeedBatchArtifacts, SEED_BATCH_ID } from "./seedBatchSupport"
import {
  buildWorkplaceNotesBatch021Artifacts,
  checkWorkplaceNotesBatch021State,
  readCommittedWorkplaceNotesBatch021,
} from "./workplaceNotesBatch021Support"

const repositoryRoot = process.cwd()
const NONEXISTENT_SHA = "0".repeat(40)

describe("sealed authored batch evidence", async () => {
  const computed = await buildHeadingBatch002Artifacts({ repositoryRoot })
  const sealed = await readCommittedHeadingBatch002({ repositoryRoot })

  it.each([
    [0, "awaiting-independent-review"],
    [1, "awaiting-second-independent-review"],
    [2, "awaiting-editorial"],
  ] as const)("preserves the prior bank with %i reviews", (count, status) => {
    const committed = {
      ...sealed,
      reviews: sealed.reviews.slice(0, count),
      editorial: null,
      summary: null,
      runtimeProjections: computed.priorRuntimeProjections,
      tracker: computed.priorTracker,
    }
    expect(checkHeadingBatch002State({ computed, committed })).toEqual({
      status,
      errors: [],
      committedIndependentReviews: count,
    })
  })

  it("reports duplicate IDs and stale scope before digest and verdict errors", () => {
    expectReviewErrorsInOrder(sealed, (committed) =>
      checkHeadingBatch002State({ computed, committed }),
    )
  })

  it("rejects a sealed extra verdict for an unknown candidate", () => {
    const committed = structuredClone(sealed)
    const review = committed.reviews[0]
    review.verdicts.push({ ...review.verdicts[0], candidateId: "unknown" })
    committed.reviews[0] = sealReview(review)
    expect(checkHeadingBatch002State({ computed, committed })).toEqual({
      status: "invalid-review-evidence",
      errors: [`Unknown review verdict: unknown@1/${review.reviewerId}`],
      committedIndependentReviews: 2,
    })
  })

  it("fails closed after a sealed editorial rejection", () => {
    const committed = structuredClone(sealed)
    const decision = committed.editorial.decisions[0]
    decision.status = "rejected"
    committed.editorial = sealEditorial(committed.editorial, committed.reviews)
    expect(checkHeadingBatch002State({ computed, committed })).toEqual({
      status: "invalid-editorial-evidence",
      errors: [
        `Batch ${sealed.normalized.batchId} is fail-closed after editorial rejection: ${decision.candidateId}`,
      ],
      committedIndependentReviews: 2,
    })
  })

  it("reports each mechanical drift in artifact order", () => {
    expectDriftErrorsInOrder(sealed, (committed) =>
      checkHeadingBatch002State({ computed, committed }),
    )
  })
})

describe("regression engine contract", () => {
  async function copySeedInputs() {
    const root = await mkdtemp(resolve(tmpdir(), "nabimd-engine-contract-"))
    onTestFinished(() => rm(root, { recursive: true, force: true }))
    const inputs = new Set([
      "package.json",
      "curriculum/problem-bank/engine-contract-policy.json",
      `curriculum/problem-bank/batches/${SEED_BATCH_ID}`,
      "src/markdown/parser.ts",
      ...policy.files,
    ])
    for (const path of inputs) {
      await cp(resolve(repositoryRoot, path), resolve(root, path), { recursive: true })
    }
    return root
  }

  it("changes only the current contract when only parser.ts changes", async () => {
    const root = await copySeedInputs()
    const before = await buildSeedBatchArtifacts({ repositoryRoot: root })
    await appendFile(resolve(root, "src/markdown/parser.ts"), "\n// Parser change\n")
    const after = await buildSeedBatchArtifacts({ repositoryRoot: root })

    expect(after.engineContract).toEqual(before.engineContract)
    expect(after.verification).toEqual(before.verification)
    expect(after.regressionEngineContract.engineContractDigest).not.toBe(
      before.regressionEngineContract.engineContractDigest,
    )
  })

  it("rejects a parser dependency that is not pinned to the policy version", async () => {
    const root = await copySeedInputs()
    const path = resolve(root, "package.json")
    const manifest = JSON.parse(await readFile(path, "utf8"))
    const version = manifest.dependencies["mdast-util-from-markdown"]
    manifest.dependencies["mdast-util-from-markdown"] = `^${version}`
    await writeFile(path, JSON.stringify(manifest))
    await expect(buildSeedBatchArtifacts({ repositoryRoot: root })).rejects.toThrow(
      `Engine dependency mdast-util-from-markdown must be pinned to ${version}; received ^${version}`,
    )
  })
})

function isProvenanceError(error: string) {
  return (
    error.includes("sourceBuzzEventId") ||
    error.includes("reviewedHead") ||
    error.includes("is not an ancestor of HEAD")
  )
}

// Real batch 029 is, by now, actually squash-merged into origin/main (PR #163), so its
// review and editorial records genuinely exist there — that's what makes it a valid
// merged-batch pass pair. Pointing the lookup at a batchId nothing was ever published
// under lets the destructive cases model the publish-to-merge window without inventing
// a second evidence record.
function withUnmergedBatchId(
  computed: Awaited<ReturnType<typeof buildImageBatch029Artifacts>>,
) {
  return {
    ...computed,
    config: { ...computed.config, batchId: "issue-170-not-yet-merged-probe" },
  }
}

describe("issue #170: reviewedHead/sourceBuzzEventId provenance gate", () => {
  it("passes with zero provenance errors on real batch-029 evidence (positive control: its exact evidence exists on origin/main after squash removed the reviewed branch commit)", async () => {
    const computed = await buildImageBatch029Artifacts({ repositoryRoot })
    const committed = await readCommittedImageBatch029({ repositoryRoot })
    const state = checkImageBatch029State({ computed, committed })
    expect(state.errors.filter(isProvenanceError)).toEqual([])

    const publication = buildImageBatch029Publication({ computed, committed })
    expect(publication.errors.filter(isProvenanceError)).toEqual([])
  })

  it("does not require the fields on a pre-027 batch (sequence 21, grandfathered)", async () => {
    const computed = await buildWorkplaceNotesBatch021Artifacts({ repositoryRoot })
    const committed = await readCommittedWorkplaceNotesBatch021({ repositoryRoot })
    expect(committed.reviews.some((review) => "reviewedHead" in review)).toBe(false)
    const state = checkWorkplaceNotesBatch021State({ computed, committed })
    expect(state.errors.filter(isProvenanceError)).toEqual([])
  })

  it("catches a reviewedHead that is not an ancestor of HEAD while the batch is still unpublished (the core destructive case)", async () => {
    // Ancestry is always attempted (see provenanceErrors in batchArtifactSupport.ts); it
    // only passes without being an ancestor when the batch's own summary.generated.json
    // is already on origin/main — withUnmergedBatchId forces that lookup to miss.
    const computed = withUnmergedBatchId(await buildImageBatch029Artifacts({ repositoryRoot }))
    const committed = structuredClone(await readCommittedImageBatch029({ repositoryRoot }))
    committed.summary = null
    committed.reviews[0].reviewedHead = NONEXISTENT_SHA
    const state = checkImageBatch029State({ computed, committed })
    expect(
      state.errors.some((error) =>
        error.includes(`reviewedHead ${NONEXISTENT_SHA} is not an ancestor of HEAD`),
      ),
    ).toBe(true)
  })

  it("still catches a tampered reviewedHead once the batch is published but not yet merged to origin/main (the cherry-pick/rebase window issue #170 was actually about)", async () => {
    // Same setup as the prior test, except committed.summary stays non-null (genuinely
    // published) — proving the check is keyed on origin/main state, not local publish
    // state. issue #170's real risk window is exactly this: published, not yet merged.
    const computed = withUnmergedBatchId(await buildImageBatch029Artifacts({ repositoryRoot }))
    const committed = structuredClone(await readCommittedImageBatch029({ repositoryRoot }))
    expect(committed.summary).not.toBeNull()
    committed.reviews[0].reviewedHead = NONEXISTENT_SHA
    const state = checkImageBatch029State({ computed, committed })
    expect(
      state.errors.some((error) =>
        error.includes(`reviewedHead ${NONEXISTENT_SHA} is not an ancestor of HEAD`),
      ),
    ).toBe(true)
    // Format is still enforced forever: a well-formed-but-bogus SHA is still a 40-char
    // lowercase hex string, so it passes format regardless of merge state — that part
    // relies on the review's own reviewDigest (sha256 of everything except itself) to
    // make tampering with this field detectable without git ancestry.
  })

  it("does not let a local published summary exempt evidence that differs from origin/main", async () => {
    const computed = await buildImageBatch029Artifacts({ repositoryRoot })
    const committed = structuredClone(await readCommittedImageBatch029({ repositoryRoot }))
    expect(committed.summary).not.toBeNull()
    committed.reviews[0] = sealReview({
      ...committed.reviews[0],
      reviewedHead: NONEXISTENT_SHA,
    })
    const state = checkImageBatch029State({ computed, committed })
    expect(
      state.errors.some((error) =>
        error.includes(`reviewedHead ${NONEXISTENT_SHA} is not an ancestor of HEAD`),
      ),
    ).toBe(true)
  })

  it("fails closed when origin/main cannot be resolved", async () => {
    const repositoryWithoutRemote = await mkdtemp(
      resolve(tmpdir(), "nabimd-provenance-no-origin-"),
    )
    onTestFinished(() => rm(repositoryWithoutRemote, { recursive: true, force: true }))
    const errors = provenanceErrors({
      sequence: 23,
      role: "review",
      record: {
        sourceBuzzEventId: "a".repeat(64),
        reviewedHead: "b".repeat(40),
      },
      label: "Review isolated-checkout",
      repositoryRoot: repositoryWithoutRemote,
      batchPath: "curriculum/problem-bank/batches/example",
    })
    expect(errors).toContain(
      "Review isolated-checkout origin/main is unavailable; cannot verify merged provenance evidence",
    )
  })

  it("rejects an empty reviewedHead", async () => {
    const computed = await buildImageBatch029Artifacts({ repositoryRoot })
    const committed = structuredClone(await readCommittedImageBatch029({ repositoryRoot }))
    const review = committed.reviews[0]
    review.reviewedHead = ""
    const missing = review.verdicts.shift()
    review.verdicts.push({ ...missing, candidateId: "unknown" })
    const state = checkImageBatch029State({ computed, committed })
    expect(state).toEqual({
      status: "invalid-review-evidence",
      errors: [
        `Stale review digest: ${review.reviewerId}`,
        `Review ${review.reviewerId} reviewedHead must be a 40-character lowercase hex string`,
        `Unknown review verdict: unknown@${missing.revision}/${review.reviewerId}`,
        `Review ${review.reviewerId} requires one verdict for ${missing.candidateId}`,
      ],
      committedIndependentReviews: 2,
    })
  })

  it("rejects a reviewedHead of the wrong length (a valid commit truncated by one char)", async () => {
    const computed = await buildImageBatch029Artifacts({ repositoryRoot })
    const committed = structuredClone(await readCommittedImageBatch029({ repositoryRoot }))
    committed.reviews[0].reviewedHead = String(committed.reviews[0].reviewedHead).slice(0, 39)
    const state = checkImageBatch029State({ computed, committed })
    expect(
      state.errors.some((error) =>
        error.includes("reviewedHead must be a 40-character lowercase hex string"),
      ),
    ).toBe(true)
  })

  it("rejects an empty sourceBuzzEventId", async () => {
    const computed = await buildImageBatch029Artifacts({ repositoryRoot })
    const committed = structuredClone(await readCommittedImageBatch029({ repositoryRoot }))
    committed.reviews[0].sourceBuzzEventId = ""
    const state = checkImageBatch029State({ computed, committed })
    expect(
      state.errors.some((error) =>
        error.includes("sourceBuzzEventId must be a 64-character lowercase hex string"),
      ),
    ).toBe(true)
  })

  it("rejects a sourceBuzzEventId of the wrong length (64-char pattern must not accept a 40-char SHA)", async () => {
    const computed = await buildImageBatch029Artifacts({ repositoryRoot })
    const committed = structuredClone(await readCommittedImageBatch029({ repositoryRoot }))
    committed.reviews[0].sourceBuzzEventId = String(committed.reviews[0].reviewedHead)
    const state = checkImageBatch029State({ computed, committed })
    expect(
      state.errors.some((error) =>
        error.includes("sourceBuzzEventId must be a 64-character lowercase hex string"),
      ),
    ).toBe(true)
  })

  it("catches a typo'd key name (reviewedHead written as reviewdHead)", async () => {
    const computed = await buildImageBatch029Artifacts({ repositoryRoot })
    const committed = structuredClone(await readCommittedImageBatch029({ repositoryRoot }))
    const review = committed.reviews[0] as Record<string, unknown>
    review.reviewdHead = review.reviewedHead
    delete review.reviewedHead
    const state = checkImageBatch029State({ computed, committed })
    expect(
      state.errors.some((error) =>
        error.includes("reviewedHead must be a 40-character lowercase hex string"),
      ),
    ).toBe(true)
  })

  it("catches a non-ancestor reviewedHead on editorial evidence, not just reviews", async () => {
    const computed = withUnmergedBatchId(await buildImageBatch029Artifacts({ repositoryRoot }))
    const committed = structuredClone(await readCommittedImageBatch029({ repositoryRoot }))
    if (committed.editorial === null) {
      throw new Error("Fixture assumption broken: batch 029 must have editorial evidence")
    }
    committed.summary = null
    committed.editorial.reviewedHead = NONEXISTENT_SHA
    const publication = buildImageBatch029Publication({ computed, committed })
    expect(
      publication.errors.some((error) =>
        error.includes(`Editorial reviewedHead ${NONEXISTENT_SHA} is not an ancestor of HEAD`),
      ),
    ).toBe(true)
  })
})

describe("GitHub PR comment provenance", async () => {
  const base = await buildImageBatch029Artifacts({ repositoryRoot })
  const sealed = await readCommittedImageBatch029({ repositoryRoot })
  const head = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim()

  async function fixture(sequence = 28, reuseReviewRun = false) {
    const root = await mkdtemp(resolve(repositoryRoot, ".provenance-"))
    onTestFinished(() => rm(root, { recursive: true, force: true }))
    const config = { ...base.config, sequence, bankRoot: relative(repositoryRoot, root) }
    const dir = resolve(root, "batches", config.batchId)
    await mkdir(resolve(dir, "sources"), { recursive: true })
    const { artifactDigest: _digest, ...artifact } = base.normalized
    artifact.sequence = sequence
    const normalized = { ...artifact, artifactDigest: sha256(artifact) }
    const manifest = buildReviewManifest({ ...base, normalized })
    const computed = { ...base, config, normalized, manifest }
    const committed = {
      ...structuredClone(sealed), normalized, manifest, summary: null,
      runtimeProjections: base.priorRuntimeProjections, tracker: base.priorTracker,
    }

    async function snapshot(record: Record<string, unknown>, id: number, model: string) {
      delete record.sourceBuzzEventId
      delete record.reviewDigest
      delete record.editorialDigest
      record.reviewedHead = head
      record.manifestDigest = manifest.manifestDigest
      const json = JSON.stringify({ model, ...record }, null, 2).replaceAll("\n", "\r\n")
      const body = "Verdict\r\n```json\r\n" + json + "\r\n```\r\n"
      const snapshot = `sources/${id}.md`
      await writeFile(resolve(dir, snapshot), body)
      record.source = {
        kind: "github-pr-comment",
        url: `https://github.com/onsoonlabs/nabimd/pull/1#issuecomment-${id}`,
        snapshot, sha256: sha256(body), model, runId: record.reviewRunId ?? record.editorialRunId,
      }
    }
    const [first, second] = committed.reviews
    await snapshot(first, 1, "claude-test")
    await snapshot(second, 2, "gpt-test")
    committed.reviews = committed.reviews.map(sealReview)
    if (reuseReviewRun) committed.editorial.editorialRunId = first.reviewRunId
    committed.editorial = sealEditorial(committed.editorial, committed.reviews)
    await snapshot(committed.editorial, 3, "gpt-test")
    committed.editorial = sealEditorial(committed.editorial, committed.reviews)
    return { computed, committed, dir, first: committed.reviews[0], second: committed.reviews[1] }
  }

  it("accepts matching review and editorial comments with fresh seals", async () => {
    const { computed, committed } = await fixture()
    expect(buildImageBatch029Publication({ computed, committed }).errors).toEqual([])
    committed.editorial = null
    expect(checkImageBatch029State({ computed, committed }).errors).toEqual([])
  })

  type Fixture = Awaited<ReturnType<typeof fixture>>
  async function editComment({ dir, first }: Fixture, edit: (body: string) => string) {
    const path = resolve(dir, first.source.snapshot)
    const body = edit(await readFile(path, "utf8"))
    await writeFile(path, body)
    first.source.sha256 = sha256(body)
  }

  it.each<[string, (data: Fixture) => void | Promise<void>, string | null, number?]>([
    ["duplicate key", (data) => editComment(data, (body) =>
      body.replace('"model":', '"model": "gpt-other",\r\n  "model":')), "JSON.stringify"],
    ["invisible reviewer character", async (data) => {
      const id = data.first.reviewerId
      data.first.reviewerId = data.second.reviewerId + "\u200b"
      await editComment(data, (body) => body.replace(JSON.stringify(id), JSON.stringify(data.first.reviewerId)))
    }, "reviewerId"],
    ["shared reviewer", ({ first, second }) => { second.reviewerId = first.reviewerId }, "must not share a reviewerId"],
    ["shared review run", ({ first, second }) => { second.reviewRunId = first.reviewRunId }, "must not share a reviewRunId"],
    ["one pending review", ({ committed }) => { committed.reviews.pop() }, null],
    ["second non-JSON block", (data) => editComment(data, (body) =>
      body + "```text\r\nfail\r\n```\r\n"), "one json block"],
    ["different PR", ({ second }) => { second.source.url = second.source.url.replace("/1#", "/2#") }, "same PR"],
    ["one byte changed", async ({ dir }) => appendFile(resolve(dir, "sources/1.md"), "!"), "sha256"],
    ["another repository", ({ first }) => { first.source.url = first.source.url.replace("nabimd", "other") }, "source.url"],
    ["shared comment", ({ first, second }) => { second.source = first.source }, "Duplicate source.url"],
    ["shared hash", ({ first, second }) => { second.source.sha256 = first.source.sha256 }, "Duplicate source.sha256"],
    ["misspelled field", ({ first }) => {
      first.source.modle = first.source.model
      delete first.source.model
    }, "source keys"],
    ["extra field", ({ first }) => { first.source.extra = true }, "source keys"],
    ["neither key", ({ first }) => { delete first.source }, "exactly one"],
    ["both keys", ({ first }) => { first.sourceBuzzEventId = "" }, "exactly one"],
    ["sequence 27", () => {}, "sequence 28", 27],
    ["grandfathered batch", () => {}, "sequence 28", 21],
    ["same provider", ({ second }) => { second.source.model = "claude-other" }, "Claude and GPT"],
    ["changed model", ({ second }) => { second.source.model = "gpt-other" }, "does not match"],
    ["changed verdict", ({ first }) => { first.verdicts[0].verdict = "fail" }, "does not match"],
    ["mixed reviews", ({ second }) => {
      delete second.source
      second.sourceBuzzEventId = sealed.reviews[1].sourceBuzzEventId
    }, "same source kind"],
    ["path traversal", ({ first }) => { first.source.snapshot = "sources/../sources/1.md" }, "source.snapshot"],
    ["symlink", async ({ dir }) => {
      const path = resolve(dir, "sources/1.md")
      await rename(path, path + ".original")
      await symlink(path + ".original", path)
    }, "source.snapshot"],
    ["two blocks", (data) => editComment(data, (body) => body.repeat(2)), "one json block"],
    ["different run", ({ first }) => { first.source.runId = "other" }, "source.runId"],
    ["unreachable head", ({ first }) => { first.reviewedHead = NONEXISTENT_SHA }, "not an ancestor"],
  ])("checks %s before editorial", async (_, change, expected, sequence) => {
    const data = await fixture(sequence)
    await change(data)
    const { computed, committed } = data
    const state = checkImageBatch029State({
      computed, committed: { ...committed, reviews: committed.reviews.map(sealReview), editorial: null },
    })
    if (expected === null) {
      expect(state).toEqual({
        status: "awaiting-second-independent-review", errors: [], committedIndependentReviews: 1,
      })
      expect(buildImageBatch029Publication({ computed, committed }).errors).toContainEqual(
        expect.stringContaining("requires 2 independent reviews"),
      )
    } else {
      expect(state.errors).toContainEqual(expect.stringContaining(expected))
    }
  })

  it.each(["PR", "Buzz"])("rejects a review run reused for %s editorial", async (kind) => {
    const { computed, committed } = await fixture(28, true)
    if (kind === "Buzz") {
      delete committed.editorial.source
      committed.editorial.sourceBuzzEventId = sealed.editorial.sourceBuzzEventId
      committed.editorial = sealEditorial(committed.editorial, committed.reviews)
    }
    expect(buildImageBatch029Publication({ computed, committed }).errors).toEqual([
      `Duplicate source.runId: ${committed.editorial.editorialRunId}`,
    ])
  })
})
