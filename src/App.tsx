import { useCallback, useEffect, useRef, useState } from "react"
import type { MarkId } from "./app/marks"
import type { PracticeItem } from "./app/practiceItem"
import type { SheetResult } from "./app/practiceSheet"
import { navigate, type Route, useRoute } from "./app/routes"
import { pickForMark, pickMixed, pickTodayFive, RUN_SIZE } from "./app/selection"
import { type BankState, useBank } from "./app/useBank"
import { ButterflyIcon, CollectionScreen } from "./components/CollectionScreen"
import { GuideScreen } from "./components/GuideScreen"
import { TestScreen } from "./components/TestScreen"
import { ConvertScreen } from "./components/ConvertScreen"
import { AppHeader, type Panel } from "./components/AppHeader"
import { ConsentBanner } from "./components/ConsentBanner"
import { DoneScreen } from "./components/DoneScreen"
import { SettingsMenu, SoundToggle } from "./components/HeaderTools"
import { HomeScreen } from "./components/HomeScreen"
import { PracticeScreen, type PracticeView } from "./components/PracticeScreen"
import type { Lang } from "./i18n/text"
import { LanguageProvider, useText } from "./i18n/useText"
import { readConsent } from "./consent/consent"
import { type LangProgress, recordCheck } from "./progress/learning"
import {
  createLearningStore,
  LEARNING_STORAGE_KEY,
  resolveLearningStorage,
} from "./progress/learningStore"
import { localDay } from "./progress/collection"
import { createRunStore } from "./progress/runStore"
import { playFeedbackSound } from "./sound/feedbackSound"
import { reportUsage } from "./usage/reportUsage"
import "./styles/tokens.css"
import "./styles/app.css"
import "./styles/workbook.css"

/** Today's five in progress. `index === items.length` means finished. */
type Run = {
  day: string
  id: number
  lang: Lang
  restored?: boolean
  skippedMixedIds?: string[]
  items: PracticeItem[]
  index: number
  results: (SheetResult | { passed: true } | undefined)[]
  /** Progress when the bundle started; the summary shows what changed. */
  before: LangProgress
}

/** One mark (or one linked document) practised open-endedly. */
type Single = {
  /** Null after leaving practice. Keep the item for avoidance and language changes. */
  key: string | null
  seq: number
  item: PracticeItem | null
}

function singleKey(lang: Lang, route: Extract<Route, { name: "practice" }>) {
  return `${lang}|${route.doc ?? ""}|${route.mark ?? ""}`
}

function practiceView(
  route: Route,
  bank: BankState,
  run: Run | null,
  single: Single | null,
  lang: Lang,
  focusEditor: boolean,
): PracticeView {
  if (route.name !== "practice") return { status: "loading" }
  if (bank.status === "loading") return { status: "loading" }
  if (bank.status === "failed") return { status: "failed" }

  if (route.doc || route.mark) {
    if (!single || single.key !== singleKey(lang, route)) {
      return { status: "loading" }
    }
    if (!single.item) return { status: "empty" }
    return {
      status: "ready",
      item: single.item,
      sheetKey: `single-${single.seq}-${single.item.problem.id}`,
      isLast: false,
      focusEditor,
    }
  }

  const item = run && run.lang === lang ? run.items[run.index] : undefined
  if (!run || !item) {
    return run && run.items.length === 0 ? { status: "empty" } : { status: "loading" }
  }
  const result = run.results[run.index]
  return {
    status: "ready",
    item,
    sheetKey: `run-${run.id}-${run.index}-${item.problem.id}`,
    passed: result?.passed,
    initialRetries: result?.passed === false ? result.retriesBefore + 1 : 0,
    position: { current: run.index + 1, total: run.items.length },
    isLast: run.index === run.items.length - 1,
    focusEditor,
  }
}

function Shell({ route }: { route: Route }) {
  const { lang, t } = useText()
  const bank = useBank(lang, ["practice", "home", "test"].includes(route.name))
  const [panel, setPanel] = useState<Panel | null>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const opening = useRef<string | undefined>(undefined)
  const credited = useRef("")
  const [reward, setReward] = useState<{ sheet: string; from: number }>()
  useEffect(() => setPanel(null), [route])
  useEffect(() => {
    if (panel) dialog.current?.showModal()
  }, [panel])
  const [storage] = useState(resolveLearningStorage)
  const [runStore] = useState(() => createRunStore(storage))
  const [learningStore] = useState(() => createLearningStore(storage))
  const [learning, setLearning] = useState(learningStore.current)
  const progress = learning
  const blankPage = learning.blankPage === true
  const [consentOpen, setConsentOpen] = useState(() => readConsent() === null)
  const [run, setRun] = useState<Run | null>(null)
  const [runSaveFailed, setRunSaveFailed] = useState(false)
  // History can revisit /done while a different set is in progress.
  const [completed, setCompleted] = useState<{ run: Run; after: LangProgress } | null>(null)
  const [single, setSingle] = useState<Single | null>(null)
  // Set when the learner advanced from the editor by keyboard, so the next
  // document's editor takes focus and typing carries on.
  const [focusEditor, setFocusEditor] = useState(false)
  const sequence = useRef(0)
  const progressRef = useRef(progress)
  progressRef.current = progress

  const inRun = route.name === "practice" && !route.doc && !route.mark
  const resetRun = useCallback(() => {
    setRun(null)
    setCompleted(null)
    if (inRun) navigate({ name: "home" })
  }, [inRun])

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== LEARNING_STORAGE_KEY && event.key !== null) return
      const next = learningStore.sync()
      if (event.key === null || event.newValue === null) {
        resetRun()
        // A delayed deletion can predate the pass on the current single sheet.
        if (next) credited.current = ""
      }
      if (!next) return
      setReward(undefined)
      setLearning(next)
    }
    window.addEventListener("storage", onStorage)
    return () => window.removeEventListener("storage", onStorage)
  }, [learningStore, resetRun])

  const setBlankPage = useCallback((blank: boolean) => {
    const { before, after } = learningStore.update((current) => ({ ...current, blankPage: blank }))
    if (before !== learning) setReward(undefined)
    setLearning(after)
  }, [learning, learningStore])

  const clearProgress = useCallback(() => {
    const learningCleared = learningStore.clear()
    const runCleared = runStore.clear()
    if (runCleared) resetRun()
    if (learningCleared || runCleared) credited.current = ""
    if (learningCleared) {
      setReward(undefined)
      setLearning(learningStore.current)
    }
    return learningCleared && runCleared
  }, [learningStore, resetRun, runStore])

  const previousLang = useRef(lang)
  useEffect(() => {
    if (previousLang.current === lang) return
    previousLang.current = lang
    runStore.clear()
    setRun(null)
    setCompleted(null)
  }, [lang, runStore])

  useEffect(() => {
    setRunSaveFailed(run?.lang === lang && runStore.save(run) === "failed")
  }, [lang, run, runStore])

  // Opens what the practice address asks for once the bank is ready: a new
  // today's five, or one document for a mark or a linked id.
  useEffect(() => {
    if (route.name !== "practice") {
      if (single?.key) setSingle({ ...single, key: null })
      return
    }
    if (bank.status !== "ready") return
    const langProgress = progressRef.current[lang]
    if (route.doc || route.mark) {
      const key = singleKey(lang, route)
      if (single?.key === key) return
      const linked = route.doc
        ? bank.items.find((item) => item.problem.id === route.doc)
        : undefined
      // A linked id from the other language falls back to its mark, and the
      // address follows so a reload opens the same mark.
      const mark = route.mark ?? single?.item?.marks[0]
      if (route.doc && !linked && mark) {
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
    const saved = runStore.open(lang, bank.items, !!opening.current)
    if (saved) {
      setRun({
        ...saved,
        restored: true,
        id: sequence.current,
        lang,
        before: langProgress,
      })
      return
    }
    const items = pickTodayFive(bank.items, langProgress)
    if (items[0] && opening.current) items[0] = { ...items[0], openingKey: opening.current }
    opening.current = undefined
    setRun({
      id: sequence.current,
      day,
      lang,
      items,
      index: 0,
      results: items.map(() => undefined),
      before: langProgress,
    })
    reportUsage("run_start")
  }, [bank, lang, route, run, single, runStore])

  const view = practiceView(route, bank, run, single, lang, focusEditor)
  const currentItem = view.status === "ready" ? view.item : null

  const sheet = view.status === "ready" ? view.sheetKey : ""
  const earned =
    sheet && reward?.sheet === sheet ? learning.collection?.ids.slice(reward.from) : null
  const recordResult = useCallback(
    (result: SheetResult) => {
      if (!currentItem) return
      playFeedbackSound(result.passed ? "matched" : "retry")
      if (credited.current !== sheet) {
        const check = {
          problemId: result.problemId,
          marks: currentItem.marks,
          passed: result.passed,
          at: Date.now(),
        }
        const { before, after } = learningStore.update((current) => recordCheck(current, lang, check))
        setLearning(after)
        if (result.passed) {
          credited.current = sheet
          setReward({ sheet, from: before.collection?.ids.length ?? 0 })
        }
      }
      if (inRun) {
        setRun((current) => {
          if (!current) return current
          const results = [...current.results]
          results[current.index] = result
          return { ...current, results }
        })
      }
    },
    [currentItem, inRun, lang, learningStore, sheet],
  )

  const pickAnotherSingle = useCallback(() => {
    if (bank.status !== "ready" || !currentItem || route.name !== "practice") {
      return
    }
    const mark = currentItem.marks[0]
    const item = pickForMark(bank.items, mark, progressRef.current[lang], [currentItem.problem.id])
    const nextRoute = { name: "practice" as const, mark }
    if (route.doc) navigate(nextRoute, { replace: true })
    sequence.current += 1
    setSingle({ key: singleKey(lang, nextRoute), seq: sequence.current, item })
  }, [bank, currentItem, lang, route])

  const next = useCallback(
    (fromKeyboard: boolean) => {
      setFocusEditor(fromKeyboard)
      if (!inRun) {
        pickAnotherSingle()
        return
      }
      if (!run) return
      const advanced = { ...run, index: run.index + 1 }
      setRun(advanced)
      if (
        advanced.index === run.items.length &&
        run.items.length === RUN_SIZE &&
        run.results.every((result) => result?.passed)
      ) {
        setCompleted({ run: advanced, after: progressRef.current[run.lang] })
        reportUsage("run_complete")
        navigate({ name: "done" })
      }
    },
    [inRun, pickAnotherSingle, run],
  )

  const another = useCallback(() => {
    setFocusEditor(false)
    if (!inRun) {
      pickAnotherSingle()
      return
    }
    if (!run || bank.status !== "ready" || !currentItem) return
    const inRunIds = run.items.map((item) => item.problem.id)
    const replacement = currentItem.mixed
      ? pickMixed(
          bank.items,
          run.items.slice(0, run.index),
          progressRef.current[lang],
          { avoidIds: inRunIds, skippedIds: run.skippedMixedIds },
        )
      : pickForMark(bank.items, currentItem.marks[0], progressRef.current[lang], inRunIds)
    if (!replacement) return
    const items = [...run.items]
    items[run.index] = replacement
    sequence.current += 1
    const results = [...run.results]
    results[run.index] = undefined
    const skippedMixedIds = currentItem.mixed
      ? [
          ...(run.skippedMixedIds ?? []).filter((id) => id !== replacement.problem.id),
          currentItem.problem.id,
        ]
      : run.skippedMixedIds
    setRun({ ...run, id: sequence.current, items, results, skippedMixedIds })
  }, [bank, currentItem, inRun, lang, run])

  const startRun = useCallback((key?: string) => {
    opening.current = key
    if (key || !run || run.index >= run.items.length || !runStore.canContinue(run)) {
      setRun(null)
    }
    navigate({ name: "practice" })
  }, [run, runStore])

  const closeConsent = useCallback(() => setConsentOpen(false), [])

  const pickMark = useCallback((mark: MarkId) => {
    navigate({ name: "practice", mark })
  }, [])

  const learningTemporary = learningStore.isTemporary()
  return (
    <div className="rd">
      <AppHeader
        route={route}
        onPanel={setPanel}
        tools={
          <>
            <SoundToggle />
            <SettingsMenu onClearProgress={clearProgress} />
          </>
        }
      />
      {(learningTemporary || runSaveFailed) && (
        <p role="alert" className="notice">
          {t(learningTemporary ? "book.temporary" : "practice.saveFailed")}
        </p>
      )}
      {learning.collection?.ids.length && !learning.collection.docs.length ? (
        <p className="notice">{t("book.legacy")}</p>
      ) : null}
      {panel && (
        <dialog aria-label={t(`nav.${panel}`)} ref={dialog} onClose={() => setPanel(null)}>
          <button
            className="rd-btn rd-btn--ghost dismiss"
            type="button"
            onClick={() => dialog.current?.close()}
          >
            {t("close")}
          </button>
          {panel === "guide" ? (
            <GuideScreen embedded />
          ) : (
            <CollectionScreen collection={learning.collection} />
          )}
        </dialog>
      )}
      {route.name === "collection" ? (
        <main>
          <CollectionScreen collection={learning.collection} />
        </main>
      ) : route.name === "guide" ? (
        <main>
          <GuideScreen mark={route.mark} />
        </main>
      ) : route.name === "test" ? (
        <TestScreen key={lang} bank={bank} />
      ) : route.name === "convert" ? (
        <ConvertScreen />
      ) : route.name === "home" ? (
        <HomeScreen
          bank={bank}
          onOpenCookies={() => setConsentOpen(true)}
          onPickMark={pickMark}
          onStart={startRun}
          progress={progress[lang]}
        />
      ) : route.name === "practice" ? (
        <PracticeScreen
          key={sheet}
          reward={
            earned?.length ? (
              <button className="reward" type="button" onClick={() => setPanel("collection")}>
                {earned.map((id) => (
                  <ButterflyIcon key={id} id={id} />
                ))}
                <span role="status">
                  {t("book.won")} · {earned.map((id) => t(`book.${id}`)).join(", ")}
                </span>
              </button>
            ) : null
          }
          blankPage={blankPage}
          onAnother={another}
          onBlankPageChange={setBlankPage}
          onChecked={recordResult}
          onNext={next}
          progress={progress[lang]}
          view={view}
        />
      ) : (
        <DoneScreen
          onAgain={() => startRun()}
          onHome={() => navigate({ name: "home" })}
          progress={completed?.after ?? progress[lang]}
          summary={completed?.run.lang === lang ? completed.run : null}
        />
      )}
      {consentOpen ? <ConsentBanner onClose={closeConsent} /> : null}
    </div>
  )
}

export function App() {
  const route = useRoute()
  const first = useRef(route).current
  return (
    <LanguageProvider
      screenPath={route.name === "guide" ? (route.lang === "en" ? "en/guide" : "guide") : route.name}
      initialLang={first.name === "guide" ? first.lang : undefined}
      guide={route.name === "guide" ? route.mark : undefined}
      routeLang={route.name === "guide" ? route.lang : undefined}
    >
      <Shell route={route} />
    </LanguageProvider>
  )
}
