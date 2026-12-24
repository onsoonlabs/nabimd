import { type MouseEvent, type ReactNode, useState } from "react"
import { markNameKey } from "../app/marks"
import type { PracticeItem } from "../app/practiceItem"
import type { SheetResult } from "../app/practiceSheet"
import { navigate, routeHref } from "../app/routes"
import { useText } from "../i18n/useText"
import type { LangProgress } from "../progress/learning"
import { PracticeSheetView } from "./PracticeSheetView"

export type PracticeView =
  | { status: "loading" }
  | { status: "failed" }
  | { status: "empty" }
  | {
      status: "ready"
      item: PracticeItem
      /** Changes whenever a new document opens, remounting the sheet. */
      sheetKey: string
      /** Today's five only: which document of how many. */
      position?: { current: number; total: number }
      passed?: boolean
      initialRetries?: number
      isLast: boolean
      /** Focus the editor on open (the learner advanced by keyboard). */
      focusEditor: boolean
    }

/** Today's five as five short bars: done, this one, still to come. */
function RunBars({ position }: { position: { current: number; total: number } }) {
  return (
    <span aria-hidden="true" className="rd-run-bars">
      {Array.from({ length: position.total }, (_, index) => (
        <i
          data-state={
            index + 1 < position.current ? "done" : index + 1 === position.current ? "now" : "next"
          }
          key={index}
        />
      ))}
    </span>
  )
}

export function PracticeScreen({
  reward,
  view,
  progress,
  blankPage,
  onBlankPageChange,
  onChecked,
  onNext,
  onAnother,
}: {
  reward?: ReactNode
  view: PracticeView
  progress: LangProgress
  blankPage: boolean
  onBlankPageChange: (blank: boolean) => void
  onChecked: (result: SheetResult) => void
  onNext: (fromKeyboard: boolean) => void
  onAnother: () => void
}) {
  const { t } = useText()
  const base = import.meta.env.BASE_URL
  // Keyed by sheet. A pass in this editor keeps its full review until we leave.
  const [resumedPass] = useState(view.status === "ready" && view.passed)

  const goHome = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) {
      return
    }
    event.preventDefault()
    navigate({ name: "home" })
  }

  return (
    <main
      className="rd-main rd-practice"
      data-problem-id={view.status === "ready" ? view.item.problem.id : undefined}
      data-testid="practice"
    >
      <nav className="rd-topline">
        <a
          className="rd-link rd-topline__home"
          href={routeHref({ name: "home" }, base)}
          onClick={goHome}
        >
          <svg aria-hidden="true" fill="none" height="14" viewBox="0 0 14 14" width="14">
            <path
              d="M8.5 3 4.5 7l4 4"
              stroke="currentColor"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth="1.5"
            />
          </svg>
          {t("practice.home")}
        </a>
        {view.status === "ready" && view.position ? (
          <>
            <span aria-hidden="true" className="rd-topline__sep" />
            <span className="rd-topline__progress" data-testid="run-progress">
              {t("practice.runProgress", view.position)}
            </span>
            <RunBars position={view.position} />
          </>
        ) : null}
      </nav>
      {view.status === "ready" && resumedPass ? (
        <section className="rd-instruction-block">
          <div className="rd-instruction-block__text">
            <h1 className="puzzle-title">{view.item.problem.title}</h1>
            <p className="puzzle-lead">
              {t("verdict.pass", {
                marks: view.item.marks.map((m) => t(markNameKey(m))).join(t("mark.separator")),
              })}
            </p>
            <div className="rd-done__actions">
              <button
                className="rd-btn rd-btn--primary rd-btn--large"
                type="button"
                data-testid="next"
                onClick={(event) => onNext(event.detail === 0)}
              >
                {view.isLast ? t("bar.finish") : t("bar.next")}
              </button>
            </div>
          </div>
        </section>
      ) : view.status === "ready" ? (
        <PracticeSheetView
          reward={reward}
          blankPage={blankPage}
          focusOnOpen={view.focusEditor}
          initialRetries={view.initialRetries}
          item={view.item}
          nextLabel={view.isLast ? t("bar.finish") : t("bar.next")}
          onBlankPageChange={onBlankPageChange}
          onChecked={onChecked}
          onAnother={onAnother}
          onNext={onNext}
          progress={progress}
        />
      ) : (
        <p aria-live="polite" className="rd-note">
          {view.status === "loading"
            ? t("practice.loading")
            : view.status === "failed"
              ? t("home.loadFailed")
              : t("practice.empty")}
        </p>
      )}
    </main>
  )
}
