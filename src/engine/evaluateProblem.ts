import type { GradableProblem } from "../content/types"
import { evaluateEditorial } from "./evaluateEditorial"
import { evaluateMatch } from "./evaluateMatch"
import { createEvaluationContext, type EvaluationContext } from "./evaluationContext"
import type { Evaluation } from "./types"

export function evaluateProblem(
  problem: GradableProblem,
  source: string | EvaluationContext,
): Evaluation {
  const context = typeof source === "string" ? createEvaluationContext(source) : source
  const matchFailure = evaluateMatch(problem, context)

  if (matchFailure) return matchFailure

  const reviewItems = evaluateEditorial(problem, context)

  return { status: "matched", reviewItems }
}
