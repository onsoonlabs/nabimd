import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { onTestFinished, expect, it, vi } from "vitest"
import { listApproved, tidyBoard, type SignatureEnv } from "../worker/signatures"

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite")
const now = 1_800_000_000

function fixture() {
  const database = new DatabaseSync(":memory:")
  onTestFinished(() => database.close())
  database.exec(readFileSync("migrations/0003_create_signatures.sql", "utf8"))
  const insert = database.prepare(
    "INSERT INTO signatures (id, initials, message, status, attempts, created_at) VALUES (?, 'AB', ?, ?, ?, ?)",
  )
  function add(id: string, status: string, age: number, attempts = 0) {
    insert.run(id, id, status, attempts, now - age)
  }
  const run = vi.fn(async () => ({ response: "ALLOW" }))
  const env = {
    AI: { run },
    NABIMD_DB: {
      prepare(query: string) {
        const statement = database.prepare(query)
        return {
          bind(...values: Array<string | number | null>) {
            return {
              async all() { return { results: statement.all(...values) } },
              async run() { return statement.run(...values) },
            }
          },
        }
      },
    },
  } as unknown as SignatureEnv
  async function tidy() {
    const report = vi.fn()
    await tidyBoard(env, now, report)
    expect(report).not.toHaveBeenCalled()
    return database.prepare("SELECT id, status, attempts FROM signatures ORDER BY created_at, id").all()
  }
  return { add, tidy, run, env }
}

it("shows only the newest 12 approved lines, newest first", async () => {
  const { add, env } = fixture()
  add("hidden", "pending", 1)
  add("blocked", "rejected", 2)
  const ids = Array.from({ length: 13 }, (_, i) => String(i))
  for (const id of ids) add(id, "approved", 10 + Number(id))
  const lines = await listApproved(env.NABIMD_DB)
  expect(lines.map((line) => line.id)).toEqual(ids.slice(0, 12))
})

it("retries pending lines at 600 seconds through the fifth attempt", async () => {
  const { add, tidy, run } = fixture()
  add("public", "approved", 602)
  add("blocked", "rejected", 601)
  add("eligible", "pending", 600, 4)
  add("spent", "pending", 600, 5)
  add("young", "pending", 599, 4)
  expect(await tidy()).toEqual([
    { id: "public", status: "approved", attempts: 0 },
    { id: "blocked", status: "rejected", attempts: 0 },
    { id: "eligible", status: "approved", attempts: 5 },
    { id: "spent", status: "pending", attempts: 5 },
    { id: "young", status: "pending", attempts: 4 },
  ])
  expect(run).toHaveBeenCalledTimes(1)
})

it("retries only the oldest 20 eligible lines", async () => {
  const { add, tidy } = fixture()
  for (let i = 0; i < 21; i++) add(String(i), "pending", 600 + i)
  const rows = await tidy()
  expect(rows.filter((row) => row.status === "approved")).toHaveLength(20)
  expect(rows.at(-1)).toEqual({ id: "0", status: "pending", attempts: 0 })
})

it("deletes only rejected lines aged 30 days or more", async () => {
  const { add, tidy } = fixture()
  const age = 30 * 86400
  add("public", "approved", age + 3)
  add("spent", "pending", age + 2, 5)
  add("older", "rejected", age + 1)
  add("expired", "rejected", age)
  add("recent", "rejected", age - 1)
  expect((await tidy()).map((row) => row.id)).toEqual(["public", "spent", "recent"])
})
