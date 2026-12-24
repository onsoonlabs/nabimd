import { useId, useRef, useState } from "react"
import {
  analyticsLoaded,
  loadAnalytics,
  readConsent,
  storeConsent,
} from "../consent/consent"
import { useText } from "../i18n/useText"
import { focusOnMount } from "./focusOnMount"

/**
 * The hub's cookie window as a React component (plan §4.6): necessary only,
 * accept all, or choose items. Closing without a choice on the first visit
 * stores "necessary only".
 */
export function ConsentBanner({ onClose, opener }: {
  onClose: () => void
  opener?: HTMLButtonElement
}) {
  const { t } = useText()
  const titleId = useId()
  const bodyId = useId()
  const previous = useRef<HTMLElement | null>(null)
  const [choosing, setChoosing] = useState<"keyboard" | "pointer" | null>(null)
  const [withdrawFailed, setWithdrawFailed] = useState(false)
  const [analytics, setAnalytics] = useState(
    () => readConsent()?.analytics === true,
  )

  function close() {
    const target = opener ?? previous.current
    target?.focus()
    if (document.activeElement?.closest(".rd-consent")) {
      document.querySelector<HTMLElement>(".rd-logo")?.focus({ preventScroll: true })
    }
    onClose()
  }

  const choose = (allow: boolean) => {
    const applied = storeConsent(allow)
    if (!allow && !applied) {
      setWithdrawFailed(true)
      return
    }
    setWithdrawFailed(false)
    if (allow) {
      loadAnalytics()
    } else if (analyticsLoaded()) {
      // A running beacon cannot be unloaded and keeps counting address
      // changes, so withdrawing consent reloads the page without it.
      window.location.reload()
      return
    }
    close()
  }

  return (
    <section
      aria-describedby={bodyId}
      aria-labelledby={titleId}
      className="rd-consent"
      data-testid="consent"
      role="dialog"
      onFocus={({ currentTarget, relatedTarget }) => {
        if (currentTarget.contains(relatedTarget)) return
        // An automatic banner has no opener. Never send a tap back into a text field.
        previous.current =
          relatedTarget instanceof HTMLButtonElement || relatedTarget instanceof HTMLAnchorElement
            ? relatedTarget
            : null
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return
        event.stopPropagation()
        if (!readConsent()) storeConsent(false)
        close()
      }}
    >
      <h2
        className="rd-consent__title"
        id={titleId}
        ref={opener ? focusOnMount : undefined}
        tabIndex={-1}
      >
        {t("consent.title")}
      </h2>
      <p className="rd-consent__body" id={bodyId}>
        {t("consent.body")}
      </p>
      {choosing ? (
        <div className="rd-consent__items">
          <label className="rd-consent__item">
            <input checked disabled type="checkbox" />
            <span>
              <strong>{t("consent.need")}</strong>
              <span>{t("consent.needNote")}</span>
            </span>
          </label>
          <label className="rd-consent__item">
            <input
              autoFocus={choosing === "keyboard"}
              checked={analytics}
              data-testid="consent-stats"
              onChange={(event) => setAnalytics(event.target.checked)}
              type="checkbox"
            />
            <span>
              <strong>{t("consent.stats")}</strong>
              <span>{t("consent.statsNote")}</span>
            </span>
          </label>
          <p className="rd-consent__note">{t("consent.totals")}</p>
        </div>
      ) : null}
      {withdrawFailed && (
        <p className="rd-consent__note" role="alert">
          {t("consent.withdrawFailed")}
        </p>
      )}
      <div className="rd-consent__actions">
        {choosing ? (
          <button
            className="rd-btn rd-btn--ghost"
            data-testid="consent-save"
            onClick={() => choose(analytics)}
            type="button"
          >
            {t("consent.save")}
          </button>
        ) : (
          <button
            aria-expanded={false}
            className="rd-btn rd-btn--ghost"
            onClick={(event) => setChoosing(event.detail === 0 ? "keyboard" : "pointer")}
            type="button"
          >
            {t("consent.choose")}
          </button>
        )}
        <button
          className="rd-btn rd-btn--ghost"
          data-testid="consent-reject"
          onClick={() => choose(false)}
          type="button"
        >
          {t("consent.reject")}
        </button>
        <button
          className="rd-btn rd-btn--primary"
          data-testid="consent-accept"
          onClick={() => choose(true)}
          type="button"
        >
          {t("consent.accept")}
        </button>
      </div>
    </section>
  )
}
