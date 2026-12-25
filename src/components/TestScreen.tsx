import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from "react"
import { markNameKey } from "../app/marks"
import { questions, quizMarks, remaining } from "../app/quiz"
import { navigate } from "../app/routes"
import type { BankState } from "../app/useBank"
import { derivePlaintextStarter } from "../content/plaintextStarter"
import { normalizeWonSign } from "../editor/koreanInput"
import { useText } from "../i18n/useText"
import { CopyButton } from "./CopyButton"
import { canTakeScreenFocus, focusOnMount } from "./focusOnMount"
import { MarkdownKeys } from "./MarkdownKeys"
import { RenderedDocumentBody } from "./RenderedDocument"
import { useRenderLabels } from "./useRenderLabels"

function preventRepeatedEnter(event: KeyboardEvent<HTMLButtonElement>) {
  if (event.key === "Enter" && event.repeat) event.preventDefault()
}

function ShareResult({ score }: { score: string }) {
  const { t } = useText()
  const [copy, setCopy] = useState(typeof navigator.share !== "function")
  const text = "Nabi Markdown · " + score + "\nhttps://onsoonlabs.com/nabimd/test"
  async function share() {
    try {
      await navigator.share({ text })
    } catch (err) {
      if ((err as Error).name !== "AbortError") setCopy(true)
    }
  }
  return (
    <details>
      <summary>{t("quiz.share")}</summary>
      <pre>{text}</pre>
      {copy ? (
        <CopyButton value={text} label="quiz.copy" />
      ) : (
        <button type="button" className="rd-btn rd-btn--ghost" onClick={share}>
          {t("quiz.confirm")}
        </button>
      )}
    </details>
  )
}

export function TestScreen({ bank }: { bank: BankState }) {
  const { t } = useText()
  const labels = useRenderLabels()
  const [prepared, prepare] = useState(false)
  const [keyboardStart, setKeyboardStart] = useState(false)
  const [end, start] = useState<number>()
  const [seconds, update] = useState(60)
  const [round, retry] = useState(0)
  const [results, record] = useState<boolean[]>([])
  const [input, write] = useState("")
  const composing = useRef(false)
  const scoreHeading = useRef<HTMLHeadingElement>(null)
  const [announceScore, setAnnounceScore] = useState(false)
  const choices = useMemo(() => (bank.status === "ready" ? questions(bank.items) : []), [bank])
  const items = choices.map((list) => list[round % list.length]!)
  const item = items[results.length]
  const finished = !!end && (!seconds || !item)
  const goal = useMemo(() => (item ? derivePlaintextStarter(item.line) : ""), [item])
  useEffect(() => {
    const heading = scoreHeading.current
    if (!finished || !heading) return
    // Time can run out while the learner is in the header, so leave them there.
    const inHeader = document.activeElement?.closest(".rd-header")
    if (!inHeader && canTakeScreenFocus(heading)) heading.focus()
    else setAnnounceScore(true)
  }, [finished])
  useEffect(() => {
    let live = true
    Promise.resolve(document.fonts?.ready).then(() => {
      if (live) prepare(true)
    })
    return () => {
      live = false
    }
  }, [])
  useEffect(() => {
    if (!end || finished) return
    function tick() {
      update(remaining(end!, Date.now()))
    }
    const timer = setInterval(tick, 200)
    document.addEventListener("visibilitychange", tick)
    window.addEventListener("focus", tick)
    return () => {
      clearInterval(timer)
      document.removeEventListener("visibilitychange", tick)
      window.removeEventListener("focus", tick)
    }
  }, [end, finished])
  function begin(fromKeyboard: boolean) {
    setKeyboardStart(fromKeyboard)
    composing.current = false
    write("")
    record([])
    setAnnounceScore(false)
    update(60)
    start(Date.now() + 60000)
  }
  function submit(skip: boolean) {
    if (!end || !item || finished) return
    if (Date.now() >= end) {
      update(0)
      return
    }
    record([...results, !skip && item.grade(input)])
    write("")
  }
  const score = t("quiz.score", { count: results.filter(Boolean).length })
  const missed = items.find((_, index) => !results[index])
  // Keep the same live region mounted before the first question and on retry.
  const announcement = (
    <span id="quiz-question" className="visually-hidden" aria-live="polite" aria-atomic="true">
      {end && !finished && item
        ? t("quiz.question", { number: results.length + 1, mark: t(markNameKey(item.mark)), goal })
        : finished && announceScore ? score : null}
    </span>
  )
  if (!end)
    return (
      <main className="page intro">
        {announcement}
        <h1>{t("nav.test")}</h1>
        <h2>{t("quiz.intro")}</h2>
        <p>{t("quiz.info")}</p>
        {bank.status === "failed" || items.some((question) => !question) ? (
          <p role="alert">{t("home.loadFailed")}</p>
        ) : (
          <button
            className="rd-btn rd-btn--primary"
            type="button"
            disabled={!prepared || items.length !== 5}
            onClick={(event) => begin(event.detail === 0)}
          >
            {t("quiz.go")}
          </button>
        )}
      </main>
    )
  if (finished || !item)
    return (
      <main className="page score">
        {announcement}
        <h1 ref={scoreHeading} tabIndex={-1}>{score}</h1>
        {items.map(({ mark }, index) => (
          <div className="result-line" key={mark}>
            {t(markNameKey(mark))}
            {results[index] ? (
              <strong>✓ {t("quiz.yes")}</strong>
            ) : (
              <button
                className="rd-link"
                type="button"
                aria-label={t("quiz.review", {
                  result: t(index >= results.length ? "quiz.late" : "quiz.no"),
                  mark: t(markNameKey(mark)),
                })}
                onClick={() => navigate({ name: "practice", mark })}
              >
                {t(index >= results.length ? "quiz.late" : "quiz.no")} →
              </button>
            )}
          </div>
        ))}
        <div className="actions">
          {missed && (
            <button
              type="button"
              className="rd-btn rd-btn--primary"
              onClick={() => navigate({ name: "practice", mark: missed.mark })}
            >
              {t("quiz.practice")}
            </button>
          )}
          <button
            type="button"
            className="rd-btn rd-btn--ghost"
            onClick={(event) => {
              retry(round + 1)
              begin(event.detail === 0)
            }}
          >
            {t("quiz.again")}
          </button>
        </div>
        <ShareResult score={score} />
      </main>
    )
  return (
    <main className="rd-main rd-practice quiz" data-question={item.id}>
      {announcement}
      <h1 ref={keyboardStart ? undefined : focusOnMount} tabIndex={-1}>
        {t("nav.test")} · {results.length + 1}/5{" "}
        <time role="timer">{t("quiz.time", { seconds })}</time>
      </h1>
      <section className="welcome">
        <div className="rd-doc">
          <RenderedDocumentBody labels={labels} source={item.line} />
        </div>
        <span className="visually-hidden" id="quiz-gap">
          {t("quiz.gap", { before: item.prefix, after: goal.slice(item.prefix.length) })}
        </span>
        <div className="quiz-row">
          {item.prefix}
          <label className="quiz-field">
            {Array.from({ length: Math.max(input.length, item.size) }, (_, i) => (
              <i
                key={i}
                className={
                  "puzzle-cell " +
                  (input[i] ? "" : "cm-mark-slot--empty") +
                  (i === Math.min(input.length, item.size - 1) ? " cm-mark-slot--active" : "")
                }
              >
                {input[i] === " " ? "␣" : input[i]}
              </i>
            ))}
            <input
              autoFocus={keyboardStart}
              type="text"
              aria-label={t("quiz.input")}
              aria-describedby="quiz-question quiz-gap"
              value={input}
              maxLength={8}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.repeat && !composing.current && !e.nativeEvent.isComposing)
                  submit(false)
              }}
              onCompositionStart={() => {
                composing.current = true
              }}
              onCompositionEnd={(e) => {
                composing.current = false
                write(normalizeWonSign(e.currentTarget.value))
              }}
              onChange={(e) => {
                const value = e.currentTarget.value
                write(composing.current ? value : normalizeWonSign(value))
              }}
              autoComplete="off"
              spellCheck={false}
            />
          </label>
          {item.suffix}
        </div>
      </section>
      <div className="rd-bar">
        <div className="rd-bar__inner">
          <MarkdownKeys
            fill={false}
            marks={quizMarks}
            onKey={(key) =>
              write(key === "delete" ? input.slice(0, -1) : (input + key).slice(0, 8))
            }
          />
          <div className="rd-bar__left">
            <button
              type="button"
              className="rd-btn rd-btn--ghost"
              onKeyDown={preventRepeatedEnter}
              onClick={(event) => {
                if (event.detail <= 1) submit(true)
              }}
            >
              {t("quiz.skip")}
            </button>
          </div>
          <button
            type="button"
            className="rd-btn rd-btn--primary"
            onKeyDown={preventRepeatedEnter}
            onClick={(event) => {
              if (event.detail <= 1) submit(false)
            }}
          >
            {t("quiz.submit")}
          </button>
        </div>
      </div>
    </main>
  )
}
