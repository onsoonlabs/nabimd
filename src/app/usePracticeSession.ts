import { useCallback, useEffect, useRef, useState } from "react"
import type { Lang, TextKey } from "../i18n/text"
import { type LangProgress, type LearningProgress, recordCheck } from "../progress/learning"
import {
  createLearningStore,
  type LearningChange,
  LEARNING_STORAGE_KEY,
  resolveLearningStorage,
} from "../progress/learningStore"
import { localDay } from "../progress/collection"
import { createRunStore } from "../progress/runStore"
import { playFeedbackSound } from "../sound/feedbackSound"
import { reportUsage } from "../usage/reportUsage"
import type { MarkId } from "./marks"
import * as session from "./practiceSession"
import type { SheetResult } from "./practiceSheet"
import { navigate, type Route } from "./routes"
import { pickAnotherForMark, pickForMark, pickMixed, pickTodayFive } from "./selection"
import type { BankState } from "./useBank"

function selectionProgress(progress: LearningProgress, lang: Lang) {
  return { ...progress[lang], passedDocs: progress.collection?.docs }
}

// Retried and credited checks must not retain the sheet's draft.
function checkChange(lang: Lang, check: Parameters<typeof recordCheck>[2]): LearningChange {
  return (current) => recordCheck(current, lang, check)
}

export function usePracticeSession(route: Route, bank: BankState, lang: Lang, savedLang: Lang) {
  const opening = useRef<string | undefined>(undefined)
  const credited = useRef<{ sheet: string; change: LearningChange }>(undefined)
  const [reward, setReward] = useState<{ sheet: string; from: number }>()
  const [storage] = useState(resolveLearningStorage)
  const [runStore] = useState(() => createRunStore(storage))
  const [learningStore] = useState(() => createLearningStore(storage))
  const [learning, setLearning] = useState(learningStore.current)
  const progress = learning
  const blankPage = learning.blankPage === true
  const [run, setRun] = useState<session.Run | null>(null)
  const [runSaveFailed, setRunSaveFailed] = useState(false)
  // History can revisit /done while a different set is in progress.
  const [completed, setCompleted] = useState<{ run: session.Run; after: LangProgress } | null>(null)
  const [single, setSingle] = useState<session.Single | null>(null)
  // Set when the learner advanced from the editor by keyboard, so the next
  // document's editor takes focus and typing carries on.
  const [focusEditor, setFocusEditor] = useState(false)
  const sequence = useRef(0)
  const progressRef = useRef(progress)
  progressRef.current = progress

  const target = session.practiceTarget(route)
  const inRun = target === "run"
  const practicing = !!target
  // The request belongs to that next document alone, not to one opened later
  // by touch after a language change or a visit to another screen.
  useEffect(() => setFocusEditor(false), [lang, practicing])
  const resetRun = useCallback(() => {
    setRun(null)
    setCompleted(null)
    if (inRun) navigate({ name: "home" })
  }, [inRun])

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== LEARNING_STORAGE_KEY && event.key !== null) return
      const next = learningStore.sync(event)
      if (event.key === null || event.newValue === null) resetRun()
      if (!next) return
      setReward(undefined)
      setLearning(next)
    }
    window.addEventListener("storage", onStorage)
    return () => window.removeEventListener("storage", onStorage)
  }, [learningStore, resetRun])

  const onBlankPageChange = useCallback((blank: boolean) => {
    const { before, after } = learningStore.update((current) =>
      current.blankPage === blank ? current : { ...current, blankPage: blank },
    )
    if (before !== learning) setReward(undefined)
    setLearning(after)
  }, [learning, learningStore])

  const clearProgress = useCallback(() => {
    const learningCleared = learningStore.clear()
    const runCleared = runStore.clear()
    if (runCleared) resetRun()
    if (learningCleared) {
      setReward(undefined)
      setLearning(learningStore.current)
    }
    return learningCleared && runCleared
  }, [learningStore, resetRun, runStore])

  // A guide or its single sheet can temporarily use another language.
  const previousLang = useRef(savedLang)
  useEffect(() => {
    if (previousLang.current === savedLang) return
    previousLang.current = savedLang
    runStore.clear()
    setRun(null)
    setCompleted(null)
  }, [savedLang, runStore])

  useEffect(() => {
    setRunSaveFailed(run?.lang === savedLang && runStore.save(run) === "failed")
  }, [savedLang, run, runStore])

  // Opens what the practice address asks for once the bank is ready: a new
  // today's five, or one document for a mark or a linked id.
  useEffect(() => {
    if (!target) {
      if (single?.key) setSingle({ ...single, key: null, skippedIds: undefined })
      return
    }
    if (inRun && single?.skippedIds) setSingle({ ...single, skippedIds: undefined })
    if (bank.status !== "ready") return
    const langProgress = selectionProgress(progressRef.current, lang)
    if (!inRun) {
      const key = session.singleKey(lang, target)
      if (single?.key === key) return
      const linked = target.doc
        ? bank.items.find((item) => item.problem.id === target.doc)
        : undefined
      // A linked id from the other language falls back to its mark, and the
      // address follows so a reload opens the same mark.
      const mark = target.mark ?? single?.item?.marks[0]
      if (target.doc && !linked && mark) {
        navigate({ name: "practice", mark }, { replace: true })
        return
      }
      const avoid = single?.item ? [single.item.problem.id] : []
      const item = linked ?? (mark ? pickForMark(bank.items, mark, langProgress, avoid) : null)
      sequence.current += 1
      setSingle({ key, seq: sequence.current, item })
      return
    }
    const day = localDay(new Date())
    if (run && run.lang === lang && run.index < run.items.length) return
    sequence.current += 1
    const base = { id: sequence.current, lang, before: progressRef.current[lang] }
    const saved = runStore.open(lang, bank.items, !!opening.current)
    if (saved) {
      setRun({ ...base, ...saved, restored: true })
      return
    }
    const items = pickTodayFive(bank.items, langProgress)
    if (items[0] && opening.current) items[0] = { ...items[0], openingKey: opening.current }
    opening.current = undefined
    setRun({ ...base, day, items, index: 0, results: items.map(() => undefined) })
    reportUsage("run_start")
  }, [bank, lang, route, target, inRun, run, single, runStore])

  const view = session.practiceView(route, bank, run, single, lang, focusEditor)
  const currentItem = view.status === "ready" ? view.item : null
  const sheet = view.status === "ready" ? view.sheetKey : ""
  const { collection } = learning
  const earned = sheet && reward?.sheet === sheet ? collection?.ids.slice(reward.from) : null

  const onChecked = useCallback((result: SheetResult) => {
    if (!currentItem) return
    const { problemId, passed } = result
    playFeedbackSound(passed ? "matched" : "retry")
    // One pass per sheet, unless a deletion has undone it since.
    if (credited.current?.sheet !== sheet || !learningStore.stands(credited.current.change)) {
      const check = { problemId, marks: currentItem.marks, passed, at: Date.now() }
      const change = checkChange(lang, check)
      const { before, after } = learningStore.update(change)
      setLearning(after)
      if (passed) {
        credited.current = { sheet, change }
        setReward({ sheet, from: before.collection?.ids.length ?? 0 })
      }
    }
    if (inRun) setRun((current) => current && session.setResult(current, result))
  }, [currentItem, inRun, lang, learningStore, sheet])

  const pickAnotherSingle = useCallback((action: "skip" | "next") => {
    if (bank.status !== "ready" || !currentItem || !target || inRun) return
    const mark = currentItem.marks[0]
    const state = selectionProgress(progressRef.current, lang)
    const avoidIds = [currentItem.problem.id]
    const item = action === "skip"
      ? pickAnotherForMark(bank.items, mark, state, { avoidIds, skippedIds: single?.skippedIds })
      : pickForMark(bank.items, mark, state, avoidIds)
    if (!item) return
    const skippedIds = action === "skip" ? session.skipSheet(currentItem, item, single?.skippedIds) : undefined
    const nextRoute = { name: "practice" as const, mark }
    if (target.doc) navigate(nextRoute, { replace: true })
    sequence.current += 1
    setSingle({ key: session.singleKey(lang, nextRoute), seq: sequence.current, item, skippedIds })
  }, [bank, currentItem, lang, target, inRun, single])

  const onNext = useCallback((fromKeyboard: boolean) => {
    setFocusEditor(fromKeyboard)
    if (!inRun) return pickAnotherSingle("next")
    if (!run) return
    const { run: advanced, completed } = session.advanceRun(run)
    setRun(advanced)
    if (completed) {
      setCompleted({ run: advanced, after: progressRef.current[run.lang] })
      reportUsage("run_complete")
      navigate({ name: "done" })
    }
  }, [inRun, pickAnotherSingle, run])

  const onAnother = useCallback(() => {
    setFocusEditor(false)
    if (!inRun) return pickAnotherSingle("skip")
    if (!run || bank.status !== "ready" || !currentItem) return
    const history = { avoidIds: run.items.map((item) => item.problem.id), skippedIds: run.skippedIds }
    const state = selectionProgress(progressRef.current, lang)
    const replacement = currentItem.mixed
      ? pickMixed(bank.items, run.items.slice(0, run.index), state, history)
      : pickAnotherForMark(bank.items, currentItem.marks[0], state, history)
    if (!replacement) return
    sequence.current += 1
    setRun(session.replaceItem(run, replacement, sequence.current))
  }, [bank, currentItem, inRun, lang, run])

  const startRun = useCallback((key?: string) => {
    opening.current = key
    if (key || !run || run.index >= run.items.length || !runStore.canContinue(run)) {
      setRun(null)
    }
    navigate({ name: "practice" })
  }, [run, runStore])

  const onPickMark = useCallback((mark: MarkId) => navigate({ name: "practice", mark }), [])

  const saveNotice: TextKey | null = learningStore.isTemporary()
    ? "book.temporary"
    : runSaveFailed ? "practice.saveFailed" : null

  return {
    collection, clearProgress, saveNotice,
    sheet, earned,
    home: { progress: progress[lang], onPickMark, onStart: startRun },
    practice: {
      view, progress: progress[lang], blankPage,
      onAnother, onBlankPageChange, onChecked, onNext,
    },
    done: {
      onAgain: () => startRun(),
      progress: completed?.after ?? progress[lang],
      summary: completed?.run.lang === lang ? completed.run : null,
    },
  }
}
