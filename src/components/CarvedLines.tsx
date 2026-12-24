import { type FormEvent, useId, useState } from "react"
import { useText } from "../i18n/useText"
import type { CarveOutcome, CarvedLine } from "../signatures/carvedLines"
import {
  characterCount,
  clipCharacters as clip,
  SIGNATURE_INITIALS_MAX,
  SIGNATURE_MESSAGE_MAX,
} from "../signatures/signatureRules"

type FormState = "idle" | "sending" | Exclude<CarveOutcome, "carved">

/**
 * After today's five: carve initials and a line, or don't. Nothing here is
 * required and nothing changes if it is left empty.
 */
export function CarveForm({
  onCarve,
}: {
  onCarve: (initials: string, message: string, website: string) => Promise<CarveOutcome>
}) {
  const { t } = useText()
  const initialsId = useId()
  const messageId = useId()
  const privacyId = useId()
  const [initials, setInitials] = useState("")
  const [message, setMessage] = useState("")
  const [website, setWebsite] = useState("")
  const [state, setState] = useState<FormState>("idle")
  const [carved, setCarved] = useState(false)

  if (carved) {
    return (
      <p aria-live="polite" className="rd-carve__done" data-testid="carve-done">
        {t(import.meta.env.PROD ? "carve.done" : "carve.local")}
      </p>
    )
  }

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!message.trim() || state === "sending") return
    setState("sending")
    const outcome = await onCarve(initials, message, website)
    if (outcome === "carved") setCarved(true)
    else setState(outcome)
  }

  const statusKey =
    state === "contact"
      ? "carve.contact"
      : state === "initials" || state === "message"
        ? "carve.invalid"
        : state === "limited"
          ? "carve.limited"
          : state === "error"
            ? "carve.error"
            : null

  return (
    <form className="rd-carve" data-testid="carve-form" onSubmit={submit}>
      <p className="rd-carve__lead">{t("carve.lead")}</p>
      <div className="rd-carve__row">
        <label className="visually-hidden" htmlFor={initialsId}>
          {t("carve.initials")}
        </label>
        <input
          aria-describedby={privacyId}
          autoCapitalize="characters"
          autoComplete="off"
          className="rd-carve__field rd-carve__initials"
          disabled={state === "sending"}
          id={initialsId}
          onChange={(event) => {
            setInitials(clip(event.target.value, SIGNATURE_INITIALS_MAX))
            if (state !== "sending") setState("idle")
          }}
          placeholder={t("carve.initialsPlaceholder")}
          spellCheck={false}
          type="text"
          value={initials}
        />
        <label className="visually-hidden" htmlFor={messageId}>
          {t("carve.message")}
        </label>
        <input
          aria-describedby={privacyId}
          autoComplete="off"
          className="rd-carve__field rd-carve__message"
          disabled={state === "sending"}
          id={messageId}
          onChange={(event) => {
            setMessage(clip(event.target.value, SIGNATURE_MESSAGE_MAX))
            if (state !== "sending") setState("idle")
          }}
          placeholder={t("carve.messagePlaceholder")}
          type="text"
          value={message}
        />
        <button
          className="rd-btn rd-btn--ghost"
          data-testid="carve-submit"
          disabled={!message.trim() || state === "sending"}
          type="submit"
        >
          {state === "sending" ? t("carve.sending") : t("carve.submit")}
        </button>
      </div>
      <div className="rd-carve__foot">
        <p className="rd-carve__privacy" id={privacyId}>
          {t(import.meta.env.PROD ? "carve.privacy" : "carve.local")}
        </p>
        <span aria-live="polite" className="rd-carve__count">
          {t("carve.count", {
            count: characterCount(message),
            max: SIGNATURE_MESSAGE_MAX,
          })}
        </span>
      </div>
      {statusKey ? (
        <p aria-live="polite" className="rd-carve__status">
          {t(statusKey)}
        </p>
      ) : null}
      <input
        aria-hidden="true"
        autoComplete="off"
        className="rd-carve__honeypot"
        name="website"
        onChange={(event) => setWebsite(event.target.value)}
        tabIndex={-1}
        type="text"
        value={website}
      />
    </form>
  )
}

function shortDate(seconds: number): string {
  const date = new Date(seconds * 1_000)
  return `${date.getMonth() + 1}.${date.getDate()}`
}

/** Newest first, no ranking: a guest book on the cabinet, not a league. */
export function CarvedBoard({ lines }: { lines: readonly CarvedLine[] }) {
  const { t } = useText()
  const headingId = useId()
  if (lines.length === 0) return null
  return (
    <section aria-labelledby={headingId} className="rd-board" data-testid="carved-board">
      <h2 className="rd-board__title" id={headingId}>
        {t("board.title")}
      </h2>
      <ol className="rd-board__list">
        {lines.map((line) => (
          <li className="rd-board__line" key={line.id}>
            <span className="rd-board__initials">
              {line.initials || t("board.noInitials")}
            </span>
            <span className="rd-board__message">{line.message}</span>
            <span className="rd-board__meta">
              {line.mine ? (
                <span className="rd-board__mine">{t("board.mine")}</span>
              ) : null}
              <time dateTime={new Date(line.createdAt * 1_000).toISOString()}>
                {shortDate(line.createdAt)}
              </time>
            </span>
          </li>
        ))}
      </ol>
    </section>
  )
}
