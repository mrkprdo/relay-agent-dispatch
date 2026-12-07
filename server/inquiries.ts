import type { FormField, FormInfo } from "@opencode/client"
import type {
  InquiryCondition,
  InquiryField,
  InquiryOption,
  PendingInquiry,
} from "../shared/types"

function finiteNumber(value: unknown): number | null {
  const number =
    typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN
  return Number.isFinite(number) ? number : null
}

function optionList(field: FormField): InquiryOption[] {
  if (!("options" in field) || !Array.isArray(field.options)) return []
  return field.options.map((option) => ({
    value: option.value,
    label: option.label,
    description: option.description ?? null,
  }))
}

function conditions(field: FormField): InquiryCondition[] {
  if (!("when" in field) || !field.when) return []
  return field.when.map((condition) => ({
    key: condition.key,
    op: condition.op,
    value: condition.value,
  }))
}

function defaultValue(field: FormField): InquiryField["defaultValue"] {
  if (field.type === "number" || field.type === "integer") {
    return finiteNumber(field.default)
  }
  if (field.type === "boolean") {
    return typeof field.default === "boolean" ? field.default : null
  }
  if (field.type === "multiselect") {
    return Array.isArray(field.default) ? [...field.default] : null
  }
  if (field.type === "string") {
    return typeof field.default === "string" ? field.default : null
  }
  return null
}

export function toInquiryField(field: FormField): InquiryField {
  const base = {
    key: field.key,
    title: field.title?.trim() || (field.type === "external" ? field.url : field.key),
    description: field.description?.trim() || null,
    type: field.type,
    required: "required" in field && field.required === true,
    hidden: "hidden" in field && field.hidden === true,
    when: conditions(field),
    options: optionList(field),
    custom: "custom" in field && field.custom === true,
    placeholder: "placeholder" in field ? field.placeholder ?? null : null,
    format: "format" in field ? field.format ?? null : null,
    min: "minimum" in field ? finiteNumber(field.minimum) : null,
    max: "maximum" in field ? finiteNumber(field.maximum) : null,
    minLength: "minLength" in field ? field.minLength ?? null : null,
    maxLength: "maxLength" in field ? field.maxLength ?? null : null,
    minItems: "minItems" in field ? field.minItems ?? null : null,
    maxItems: "maxItems" in field ? field.maxItems ?? null : null,
    url: field.type === "external" ? field.url : null,
    defaultValue: defaultValue(field),
  }
  return base
}

export function toPendingInquiry(
  form: FormInfo,
  taskID: string,
  source: string,
  at = Date.now(),
): PendingInquiry {
  return {
    id: form.id,
    sessionID: form.sessionID,
    taskID,
    source,
    title: form.title.trim() || "The agent needs a decision.",
    fields: form.fields.map(toInquiryField),
    at,
  }
}
