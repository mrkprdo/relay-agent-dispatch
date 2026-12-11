import { useEffect, useRef, useState } from "react"

export const SCRAMBLE_CHARSET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"

const SCRAMBLE_CHAR_MS = 24
const SCRAMBLE_MAX_MS = 640

export function scrambleFrame(
  target: string,
  revealed: number,
  random: () => number = Math.random,
): string {
  let frame = ""
  for (let index = 0; index < target.length; index += 1) {
    const char = target[index] ?? ""
    if (index < revealed || char === " ") {
      frame += char
    } else {
      frame += SCRAMBLE_CHARSET[Math.floor(random() * SCRAMBLE_CHARSET.length)] ?? ""
    }
  }
  return frame
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true
  )
}

export function useScrambledText(text: string): string {
  const [display, setDisplay] = useState(text)
  const previous = useRef(text)

  useEffect(() => {
    if (previous.current === text) return
    previous.current = text
    if (!text || prefersReducedMotion() || typeof requestAnimationFrame !== "function") {
      setDisplay(text)
      return
    }
    const duration = Math.min(SCRAMBLE_MAX_MS, SCRAMBLE_CHAR_MS * text.length)
    const startedAt = performance.now()
    let frame = 0
    const tick = (now: number) => {
      const progress = Math.min(1, (now - startedAt) / duration)
      if (progress >= 1) {
        setDisplay(text)
        return
      }
      setDisplay(scrambleFrame(text, Math.floor(progress * text.length)))
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [text])

  return display
}

export function ScrambleText({
  text,
  className,
}: {
  text: string
  className?: string
}) {
  return <span className={className}>{useScrambledText(text)}</span>
}
