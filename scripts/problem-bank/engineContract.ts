import { readFile } from "node:fs/promises"
import { resolve } from "node:path"
import { sha256 } from "./pipeline.mjs"

async function readJson(path: string) {
  return JSON.parse(await readFile(path, "utf8"))
}

export async function buildEngineContract({
  repositoryRoot,
  policyFile = "curriculum/problem-bank/engine-contract-policy.json",
}: {
  repositoryRoot: string
  policyFile?: string
}) {
  const policy = await readJson(resolve(repositoryRoot, policyFile))
  const files = await Promise.all(
    policy.files.map(async (path: string) => ({
      path,
      sha256: sha256(await readFile(resolve(repositoryRoot, path), "utf8")),
    })),
  )
  const packageJson = await readJson(resolve(repositoryRoot, "package.json"))
  const dependencies = policy.dependencies.map(
    ({ name, version }: { name: string; version: string }) => {
      const actual = packageJson.dependencies?.[name]
      if (actual !== version) {
        throw new Error(
          `Engine dependency ${name} must be pinned to ${version}; received ${String(actual)}`,
        )
      }
      return { name, version }
    },
  )
  const policyDigest = sha256(policy)
  const artifact = {
    schemaVersion: 2,
    policyId: policy.policyId,
    policyDigest,
    files,
    dependencies,
  }
  return { ...artifact, engineContractDigest: sha256(artifact) }
}
