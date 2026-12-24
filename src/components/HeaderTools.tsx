import { Settings, Volume2, VolumeX } from "lucide-react"
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react"
import { useText } from "../i18n/useText"
import { focusOnMount } from "./focusOnMount"
import {
  readSoundMuted,
  setSoundMuted,
  subscribeSoundMuted,
} from "../sound/feedbackSound"

export function SoundToggle() {
  const { t } = useText()
  const muted = useSyncExternalStore(subscribeSoundMuted, readSoundMuted, () => false)
  return (
    <button
      aria-label={t("sound.label")}
      aria-pressed={!muted}
      className="rd-tool"
      data-testid="sound-toggle"
      onClick={() => setSoundMuted(!muted)}
      type="button"
    >
      {muted ? <VolumeX aria-hidden="true" /> : <Volume2 aria-hidden="true" />}
      <span>{muted ? t("sound.off") : t("sound.on")}</span>
    </button>
  )
}

/**
 * Settings holds one thing: clearing progress, behind one confirmation
 * (plan §4.5).
 */
export function SettingsMenu({ onClearProgress }: { onClearProgress: () => boolean }) {
  const { t } = useText()
  const panelId = useId()
  const [open, setOpen] = useState(false)
  const [step, setStep] = useState<"idle" | "confirm" | "failed" | "cleared">("idle")
  const rootRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)

  const close = (returnFocus: boolean) => {
    setOpen(false)
    setStep("idle")
    if (returnFocus) buttonRef.current?.focus()
  }

  useEffect(() => {
    if (!open) return
    const onPointer = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) close(false)
    }
    document.addEventListener("pointerdown", onPointer)
    return () => document.removeEventListener("pointerdown", onPointer)
  }, [open])

  return (
    <div
      className="rd-settings"
      ref={rootRef}
      onBlur={(event) => {
        if (open && event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) {
          close(false)
        }
      }}
      onKeyDown={(event) => {
        if (open && event.key === "Escape") {
          event.stopPropagation()
          close(true)
        }
      }}
    >
      <button
        aria-controls={open ? panelId : undefined}
        aria-expanded={open}
        aria-label={t("settings.open")}
        className="rd-tool"
        data-testid="settings"
        onClick={() => {
          if (open) close(false)
          else setOpen(true)
        }}
        ref={buttonRef}
        type="button"
      >
        <Settings aria-hidden="true" />
        <span>{t("settings.open")}</span>
      </button>
      {open ? (
        <div className="rd-settings__panel" id={panelId}>
          <p className="rd-settings__note">{t("book.local")}</p>
          {step === "cleared" ? (
            <p aria-live="polite" className="rd-settings__note" ref={focusOnMount} tabIndex={-1}>
              {t("settings.cleared")}
            </p>
          ) : step !== "idle" ? (
            <>
              <p className="rd-settings__note" ref={focusOnMount} tabIndex={-1}>
                {t("settings.clearConfirm")}
              </p>
              {step === "failed" && (
                <p className="rd-settings__note" role="alert">{t("settings.clearFailed")}</p>
              )}
              <div className="rd-settings__row">
                <button
                  className="rd-btn rd-btn--primary"
                  data-testid="clear-progress-confirm"
                  onClick={() => setStep(onClearProgress() ? "cleared" : "failed")}
                  type="button"
                >
                  {t("settings.clearYes")}
                </button>
                <button
                  className="rd-btn rd-btn--ghost"
                  onClick={() => setStep("idle")}
                  type="button"
                >
                  {t("settings.clearNo")}
                </button>
              </div>
            </>
          ) : (
            <button
              autoFocus
              className="rd-btn rd-btn--ghost"
              data-testid="clear-progress"
              onClick={() => setStep("confirm")}
              type="button"
            >
              {t("settings.clear")}
            </button>
          )}
        </div>
      ) : null}
    </div>
  )
}
