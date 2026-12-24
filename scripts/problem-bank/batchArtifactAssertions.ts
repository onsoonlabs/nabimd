import { expect } from "vitest"
import type { readCommittedAuthoredBatch } from "./batchArtifactSupport"

type CommittedBatch = Awaited<ReturnType<typeof readCommittedAuthoredBatch>>
type CheckState = (committed: CommittedBatch) => {
  status: string
  errors: string[]
  committedIndependentReviews: number
}

export function expectReviewErrorsInOrder(sealed: CommittedBatch, check: CheckState) {
  const committed = structuredClone(sealed)
  const [first, second] = committed.reviews
  second.reviewerId = first.reviewerId
  second.reviewRunId = first.reviewRunId
  second.manifestDigest = "0".repeat(64)
  const [missing, duplicate, staleCandidate, staleFixtures, invalid] = second.verdicts
  second.verdicts.shift()
  second.verdicts.push(duplicate)
  staleCandidate.candidateDigest = "0".repeat(64)
  staleFixtures.fixtureResultsDigest = "0".repeat(64)
  invalid.verdict = "maybe"

  expect(check(committed)).toEqual({
    status: "invalid-review-evidence",
    errors: [
      `Duplicate reviewer identity: ${first.reviewerId}`,
      `Duplicate review run: ${first.reviewRunId}`,
      `Stale review scope: ${first.reviewerId}`,
      `Stale review digest: ${first.reviewerId}`,
      `Review ${first.reviewerId} requires one verdict for ${missing.candidateId}`,
      `Review ${first.reviewerId} requires one verdict for ${duplicate.candidateId}`,
      `Stale review evidence: ${staleCandidate.candidateId}/${first.reviewerId}`,
      `Stale review evidence: ${staleFixtures.candidateId}/${first.reviewerId}`,
      `Invalid review verdict: ${invalid.candidateId}/${first.reviewerId}`,
    ],
    committedIndependentReviews: 2,
  })
}

export function expectDriftErrorsInOrder(sealed: CommittedBatch, check: CheckState) {
  const committed = structuredClone(sealed)
  const errors: string[] = []
  for (const [key, label] of [
    ["raw", "raw candidates"],
    ["normalized", "normalized candidates"],
    ["fixtureArtifact", "fixture artifact"],
    ["engineContract", "engine contract"],
    ["verification", "verification"],
    ["manifest", "review manifest"],
    ["preparedSummary", "prepared summary"],
  ] as const) {
    committed[key].schemaVersion = 0
    errors.push(`Committed ${label} has deterministic drift`)
    expect(check(committed)).toEqual({
      status: "invalid-review-evidence",
      errors,
      committedIndependentReviews: 2,
    })
  }
}
