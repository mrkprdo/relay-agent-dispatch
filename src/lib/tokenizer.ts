import {
  ALL_SPECIAL_TOKENS,
  encode as encodeCl100k,
} from "gpt-tokenizer/encoding/cl100k_base"
import { encode as encodeO200k } from "gpt-tokenizer/encoding/o200k_base"

export type TokenEncoding = "o200k_base" | "cl100k_base"

const PERMISSIVE: { allowedSpecial: typeof ALL_SPECIAL_TOKENS; disallowedSpecial: Set<string> } = {
  allowedSpecial: ALL_SPECIAL_TOKENS,
  disallowedSpecial: new Set<string>(),
}

export function encodingForModel(modelID: string | null | undefined): TokenEncoding {
  const id = (modelID ?? "").toLowerCase()
  if (!id) return "o200k_base"
  if (
    id.includes("gpt-4o") ||
    id.includes("gpt-4.1") ||
    id.includes("gpt-4-1") ||
    id.includes("chatgpt") ||
    id.includes("gpt-5") ||
    /(^|[^a-z0-9])(o1|o3|o4)([^a-z0-9]|$)/.test(id)
  ) {
    return "o200k_base"
  }
  if (id.includes("gpt-3.5") || id.includes("gpt-35") || id.includes("gpt-4")) {
    return "cl100k_base"
  }
  return "o200k_base"
}

export function estimateTokenCount(text: string, modelID?: string | null): number {
  if (!text || !text.trim()) return 0
  const encode = encodingForModel(modelID) === "cl100k_base" ? encodeCl100k : encodeO200k
  try {
    return encode(text).length
  } catch {
    return encode(text, PERMISSIVE).length
  }
}
