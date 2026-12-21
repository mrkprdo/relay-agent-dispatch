import { useEffect, useRef, useState } from "react"
import { hasStructuredParts, splitMessage } from "../../shared/message-parts"
import { formatTranscript, sessionTranscriptFilename } from "../../shared/transcript"
import type { Transcript } from "../../shared/types"
import { api } from "../api"
import { downloadBlob } from "../lib/download"
import { formatClock, shortID } from "../lib/format"
import { Icon } from "./Icon"
import { MessageContent } from "./MessageContent"
import { Sheet } from "./Sheet"

const REFRESH_MS = 2_000

interface TranscriptSheetProps {
  sessionID: string | null
  title: string
  onFollowUp?: (sessionID: string) => void
  onClose: () => void
}

export function TranscriptSheet({ sessionID, title, onFollowUp, onClose }: TranscriptSheetProps) {
  const [transcript, setTranscript] = useState<Transcript | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const scrollRef = useRef<HTMLDivElement>(null)
  const inFlightRef = useRef<number | null>(null)
  const requestRef = useRef(0)

  async function load(id: string, initial: boolean) {
    if (inFlightRef.current !== null) return
    const seq = ++requestRef.current
    inFlightRef.current = seq
    if (initial) {
      setLoading(true)
      setError(null)
    }
    try {
      const next = await api.transcript(id)
      if (requestRef.current !== seq) return
      const node = scrollRef.current
      const nearBottom =
        !node || node.scrollHeight - node.scrollTop - node.clientHeight <= 80
      setError(null)
      setTranscript(next)
      if (initial || nearBottom) {
        requestAnimationFrame(() => {
          const current = scrollRef.current
          if (current) current.scrollTop = current.scrollHeight
        })
      }
    } catch (caught) {
      if (requestRef.current !== seq) return
      setError(caught instanceof Error ? caught.message : "Could not load the transcript")
    } finally {
      if (inFlightRef.current === seq) inFlightRef.current = null
      if (initial && requestRef.current === seq) setLoading(false)
    }
  }

  useEffect(() => {
    requestRef.current += 1
    inFlightRef.current = null
    setTranscript(null)
    setCopied(false)
    if (!sessionID) {
      setLoading(false)
      setError(null)
      return
    }
    void load(sessionID, true)
    const timer = window.setInterval(() => void load(sessionID, false), REFRESH_MS)
    return () => window.clearInterval(timer)
  }, [sessionID])

  return (
    <Sheet
      open={Boolean(sessionID)}
      onClose={onClose}
      title={title || "Session transcript"}
      meta={sessionID ? `Session ${shortID(sessionID)}` : "Session"}
      size="lg"
      footer={
        <>
          <span className="sheet__hint">
            {transcript ? `${transcript.messages.length} messages` : ""}
          </span>
          <div className="sheet__actions">
            {sessionID && onFollowUp ? (
              <button
                className="button button--ghost button--small"
                onClick={() => onFollowUp(sessionID)}
              >
                <Icon name="message" size={13} />
                Follow up
              </button>
            ) : null}
            {sessionID ? (
              <button
                className="button button--ghost button--small"
                onClick={() => {
                  void navigator.clipboard.writeText(sessionID).then(() => {
                    setCopied(true)
                    window.setTimeout(() => setCopied(false), 1500)
                  })
                }}
              >
                <Icon name={copied ? "check" : "link"} size={13} />
                {copied ? "Copied" : "Copy session ID"}
              </button>
            ) : null}
            <button
              className="button button--ghost button--small"
              onClick={() => {
                if (transcript && sessionID) {
                  downloadBlob(
                    formatTranscript(transcript, title),
                    sessionTranscriptFilename(sessionID, title),
                  )
                }
              }}
              disabled={!transcript || !sessionID}
            >
              <Icon name="download" size={13} />
              Download .txt
            </button>
          </div>
        </>
      }
    >
      <div className="transcript" ref={scrollRef}>
        {loading && !transcript ? (
          <div className="transcript__state">
            <Icon name="loader" size={18} className="spin" />
            Loading messages…
          </div>
        ) : null}
        {error ? (
          <div className="inline-error" role="alert">
            <Icon name="alert" size={15} />
            {error}
          </div>
        ) : null}
        {!loading && transcript && transcript.messages.length === 0 ? (
          <div className="transcript__state">No messages yet.</div>
        ) : null}
        {transcript?.messages.map((message) => {
          const parts = splitMessage(message.text)
          const structured = hasStructuredParts(parts)
          return (
            <article
              key={message.id}
              className={`message message--${message.role}${structured ? " message--wide" : ""}`}
            >
              <header className="message__head">
                <span className="message__role">
                  {message.role === "assistant" ? "Agent" : message.role === "user" ? "Prompt" : "System"}
                </span>
                <span className="message__time">{formatClock(message.at)}</span>
              </header>
              {message.text ? <MessageContent parts={parts} /> : null}
              {message.reasoning ? (
                <details className="message__reasoning">
                  <summary>Reasoning</summary>
                  <div>{message.reasoning}</div>
                </details>
              ) : null}
              {message.tools.length > 0 ? (
                <div className="tool-list">
                  {message.tools.map((tool) => (
                    <div key={tool.id} className={`tool tool--${tool.status}`}>
                      <span className="tool__name">
                        <Icon name="terminal" size={12} />
                        {tool.name}
                      </span>
                      <span className="tool__status">{tool.status}</span>
                      {tool.input ? <code className="tool__input">{tool.input}</code> : null}
                      {tool.error ? <div className="tool__error">{tool.error}</div> : null}
                    </div>
                  ))}
                </div>
              ) : null}
            </article>
          )
        })}
      </div>
    </Sheet>
  )
}
