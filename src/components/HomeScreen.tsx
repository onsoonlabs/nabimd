import { ArrowRight, ChevronRight } from "lucide-react"
import { navigate } from "../app/routes"
import { type MouseEventHandler, useId } from "react"
import { MARK_EXAMPLES, MARKS, markNameKey, type MarkId } from "../app/marks"
import type { PracticeItem } from "../app/practiceItem"
import { hasDocumentForMark, INTRO_ORDER } from "../app/selection"
import { changelogEntries } from "../content/changelog"
import type { BankState } from "../app/useBank"
import type { TextKey } from "../i18n/ko"
import { useText } from "../i18n/useText"
import { type LangProgress, markState } from "../progress/learning"
import { useCarvedLines } from "../signatures/carvedLines"
import { CarvedBoard } from "./CarvedLines"

const SOURCE_URL = "https://github.com/onsoonlabs/nabimd"

function markExample(mark: MarkId, t: (key: TextKey) => string): string {
  const example = MARK_EXAMPLES[mark]
  return example.startsWith("markExample.") ? t(example as TextKey) : example
}

function MarkMap({
  items,
  progress,
  onPickMark,
}: {
  /** Null while the bank is loading: cells show progress but wait. */
  items: readonly PracticeItem[] | null
  progress: LangProgress
  onPickMark: (mark: MarkId) => void
}) {
  const { t } = useText()
  // The first untried mark in today's five order: the start button opens it
  // too, so the map says where a newcomer begins.
  const startHere =
    items === null
      ? undefined
      : INTRO_ORDER.find(
          (mark) => hasDocumentForMark(items, mark) && markState(progress, mark) === "new",
        )
  return (
    <ul className="rd-map" data-testid="mark-map">
      {MARKS.map((mark) => {
        const available = items === null || hasDocumentForMark(items, mark)
        const state = available ? markState(progress, mark) : "unavailable"
        const stateText = t(`markState.${state}`)
        return (
          <li key={mark}>
            <button
              className="rd-map__cell"
              data-mark={mark}
              data-start-here={mark === startHere ? "true" : undefined}
              data-state={state}
              disabled={!available || items === null}
              onClick={() => onPickMark(mark)}
              type="button"
            >
              <span className="rd-map__name">{t(markNameKey(mark))}</span>
              <code className="rd-map__example">{markExample(mark, t).trimEnd()}</code>
              <ChevronRight aria-hidden="true" className="rd-map__arrow" size={18} />
              <span className="rd-map__state">
                <span aria-hidden="true" className="rd-map__dot" />
                {mark === startHere ? (
                  <span className="rd-map__start" data-testid="start-here">
                    {t("home.startHere")}
                  </span>
                ) : (
                  stateText
                )}
              </span>
            </button>
          </li>
        )
      })}
    </ul>
  )
}

function Changes() {
  const { lang, t } = useText()
  return (
    <details className="rd-footer__changes" data-testid="changes">
      <summary>{t("footer.changes")}</summary>
      {changelogEntries[lang].map((entry) => (
        <section className="rd-footer__entry" key={entry.date}>
          <h2 className="rd-footer__entry-title">
            {entry.date} · {entry.title}
          </h2>
          <ul>
            {entry.items.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </section>
      ))}
    </details>
  )
}

function Footer({ onOpenCookies }: { onOpenCookies: MouseEventHandler<HTMLButtonElement> }) {
  const { t } = useText()
  const base = import.meta.env.BASE_URL
  return (
    <footer className="rd-footer">
      <a href={SOURCE_URL} rel="noreferrer" target="_blank">
        {t("footer.source")}
        <span className="visually-hidden"> ({t("footer.newTab")})</span>
      </a>
      <a href={`${base}third-party-licenses.html`} rel="noreferrer" target="_blank">
        {t("footer.licenses")}
        <span className="visually-hidden"> ({t("footer.newTab")})</span>
      </a>
      <button
        className="rd-link rd-footer__button"
        data-testid="open-cookies"
        onClick={onOpenCookies}
        type="button"
      >
        {t("footer.cookies")}
      </button>
      <span>{t("footer.version", { version: __APP_VERSION__ })}</span>
      <Changes />
    </footer>
  )
}

export function HomeScreen({
  bank,
  progress,
  onStart,
  onPickMark,
  onOpenCookies,
}: {
  bank: BankState
  progress: LangProgress
  onStart: (key?: string) => void
  onPickMark: (mark: MarkId) => void
  onOpenCookies: MouseEventHandler<HTMLButtonElement>
}) {
  const { t, lang } = useText()
  const { lines } = useCarvedLines()
  const mapHeadingId = useId()
  const ready = bank.status === "ready"

  return (
    <>
      <main className="rd-main rd-home">
        <section className="welcome">
          <div>
            <h1>{t("home.puzzle")}</h1>
            <p>{t("home.lead")}</p>
            <div className="actions">
              <button
                className="rd-btn rd-btn--primary rd-btn--large"
                data-testid="start-run"
                disabled={!ready}
                onClick={() => onStart()}
                type="button"
              >
                {t("home.start")} <ArrowRight aria-hidden="true" size={22} />
              </button>
              <button
                type="button"
                className="rd-btn rd-btn--ghost"
                onClick={() => navigate({ name: "test" })}
              >
                {t("nav.test")}
              </button>
            </div>
          </div>
          {!Object.keys(progress.marks).length ? (
            <div className="demo">
              <div className="demo-row">
                <i />
                <i />
                {t("home.example")}
              </div>
              <div className="actions">
                {["#", " ", "*", ">"].map((key) => (
                  <button
                    key={key}
                    className={key === " " ? "rd-key rd-key--text" : "rd-key"}
                    type="button"
                    disabled={!ready}
                    onClick={() => onStart(key)}
                  >
                    {key === " " ? t("editor.space") : key}
                  </button>
                ))}
              </div>
              <p>{t("home.demo")}</p>
            </div>
          ) : (
            <div className="demo">
              <h2>
                {t("home.progress", {
                  count: MARKS.filter((mark) => markState(progress, mark) === "familiar").length,
                })}
              </h2>
              <button
                type="button"
                className="rd-btn rd-btn--ghost"
                onClick={() => navigate({ name: "collection" })}
              >
                {t("nav.collection")} <ArrowRight aria-hidden="true" />
              </button>
            </div>
          )}
        </section>
        <section aria-labelledby={mapHeadingId} className="rd-home__map">
          <h2 className="rd-home__map-title" id={mapHeadingId}>
            {t("home.mapHeading")}
          </h2>
          {bank.status === "failed" ? (
            <p className="rd-note" role="alert">
              {t("home.loadFailed")}
            </p>
          ) : (
            <MarkMap
              items={ready ? bank.items : null}
              onPickMark={onPickMark}
              progress={progress}
            />
          )}
          {bank.status === "loading" ? (
            <p aria-live="polite" className="rd-note">
              {t("home.loading")}
            </p>
          ) : null}
        </section>
        <CarvedBoard lines={lines} />
      </main>
      <Footer onOpenCookies={onOpenCookies} />
    </>
  )
}
