import { useEffect } from "react"
import { MANUAL_SECTIONS, manualSectionById } from "../manual/content"
import { SHORTCUT_HELP } from "../lib/shortcuts"
import { TERMINAL_SHORTCUT_HELP } from "../lib/terminal-keys"
import { Sheet } from "./Sheet"

export interface ManualSheetBodyProps {
  topic?: string | null
  showOnStartup: boolean
  onShowOnStartupChange: (show: boolean) => void
  onClose: () => void
  showFooter?: boolean
  open?: boolean
}

export interface ManualSheetProps {
  open: boolean
  topic?: string | null
  showOnStartup: boolean
  onShowOnStartupChange: (show: boolean) => void
  onClose: () => void
}

function scrollToManualSection(id: string) {
  if (typeof document === "undefined") return
  document.getElementById(`manual-${id}`)?.scrollIntoView({ block: "start" })
}

function activeSectionId(topic: string | null | undefined): string {
  if (topic && manualSectionById(topic)) return topic
  return MANUAL_SECTIONS[0]?.id ?? ""
}

function ManualFooter({
  showOnStartup,
  onShowOnStartupChange,
  onClose,
}: {
  showOnStartup: boolean
  onShowOnStartupChange: (show: boolean) => void
  onClose: () => void
}) {
  return (
    <div className="manual__foot">
      <label className="manual__startup">
        <input
          type="checkbox"
          checked={showOnStartup}
          onChange={(event) => onShowOnStartupChange(event.target.checked)}
        />
        <span className="manual__startup-text">
          <span className="manual__startup-label">Show on startup</span>
          <span className="manual__startup-hint">
            This manual opens by itself on first launch. Check this to also open
            it on every launch; uncheck to stop that. The Book button in the top
            bar always opens it.
          </span>
        </span>
      </label>
      <button type="button" className="button button--filled" onClick={onClose}>
        Close
      </button>
    </div>
  )
}

export function ManualSheetBody({
  topic,
  showOnStartup,
  onShowOnStartupChange,
  onClose,
  showFooter = true,
}: ManualSheetBodyProps) {
  const activeId = activeSectionId(topic)
  return (
    <>
      <div className="manual">
        <nav className="manual__nav" aria-label="Manual sections">
          <span className="manual__nav-title">Manual</span>
          {MANUAL_SECTIONS.map((section) => (
            <button
              key={section.id}
              type="button"
              className="manual__nav-item"
              aria-current={section.id === activeId ? "true" : undefined}
              onClick={() => scrollToManualSection(section.id)}
            >
              {section.title}
            </button>
          ))}
        </nav>
        <div className="manual__content">
          {MANUAL_SECTIONS.map((section) => (
            <section
              key={section.id}
              id={`manual-${section.id}`}
              data-manual-section={section.id}
              className="manual__section"
            >
              <h3 className="manual__section-title">{section.title}</h3>
              {section.paragraphs.map((paragraph, index) => (
                <p key={index}>{paragraph}</p>
              ))}
              {section.bullets ? (
                <ul className="manual__list">
                  {section.bullets.map((bullet, index) => (
                    <li key={index}>{bullet}</li>
                  ))}
                </ul>
              ) : null}
              {section.id === "shortcuts" ? (
                <>
                  <h4 className="manual__subtitle">App shortcuts</h4>
                  <div className="manual__table-wrap">
                    <table className="manual__table">
                      <thead>
                        <tr>
                          <th scope="col">Key</th>
                          <th scope="col">Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {SHORTCUT_HELP.map((entry) => (
                          <tr key={entry.keys}>
                            <td>
                              <kbd className="kbd">{entry.keys}</kbd>
                            </td>
                            <td>{entry.label}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <h4 className="manual__subtitle">Terminal shortcuts</h4>
                  <div className="manual__table-wrap">
                    <table className="manual__table">
                      <thead>
                        <tr>
                          <th scope="col">Key</th>
                          <th scope="col">Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {TERMINAL_SHORTCUT_HELP.map((entry) => (
                          <tr key={entry.keys}>
                            <td>
                              <kbd className="kbd">{entry.keys}</kbd>
                            </td>
                            <td>{entry.label}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              ) : null}
            </section>
          ))}
        </div>
      </div>
      {showFooter ? (
        <ManualFooter
          showOnStartup={showOnStartup}
          onShowOnStartupChange={onShowOnStartupChange}
          onClose={onClose}
        />
      ) : null}
    </>
  )
}

export function ManualSheet({
  open,
  topic,
  showOnStartup,
  onShowOnStartupChange,
  onClose,
}: ManualSheetProps) {
  useEffect(() => {
    if (!open) return
    if (typeof window === "undefined" || typeof document === "undefined") return
    const id = activeSectionId(topic)
    if (!id) return
    const frame = window.requestAnimationFrame(() => {
      scrollToManualSection(id)
    })
    return () => {
      window.cancelAnimationFrame(frame)
    }
  }, [open, topic])

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Relay manual"
      meta="What Relay is, how jobs run, and every keyboard shortcut."
      variant="dialog"
      size="xl"
      footer={
        <ManualFooter
          showOnStartup={showOnStartup}
          onShowOnStartupChange={onShowOnStartupChange}
          onClose={onClose}
        />
      }
    >
      <ManualSheetBody
        topic={topic}
        showOnStartup={showOnStartup}
        onShowOnStartupChange={onShowOnStartupChange}
        onClose={onClose}
        showFooter={false}
      />
    </Sheet>
  )
}
