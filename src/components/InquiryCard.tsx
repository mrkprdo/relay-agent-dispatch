import { useState } from "react"
import type {
  InquiryAnswer,
  InquiryCondition,
  InquiryField,
  PendingInquiry,
} from "../../shared/types"
import { formatRelative } from "../lib/format"
import { Icon } from "./Icon"

type InquiryValue = string | number | boolean | string[]

interface InquiryCardProps {
  inquiry: PendingInquiry
  now: number
  busy: boolean
  onAnswer: (inquiry: PendingInquiry, answer: InquiryAnswer) => void
}

function initialValues(fields: InquiryField[]): Record<string, InquiryValue> {
  const values: Record<string, InquiryValue> = {}
  for (const field of fields) {
    if (field.type === "boolean") {
      values[field.key] = field.defaultValue === true
      continue
    }
    if (field.type === "multiselect") {
      values[field.key] = Array.isArray(field.defaultValue) ? [...field.defaultValue] : []
      continue
    }
    if (field.type === "number" || field.type === "integer") {
      values[field.key] =
        typeof field.defaultValue === "number" ? field.defaultValue : ""
      continue
    }
    if (field.type === "string") {
      values[field.key] =
        typeof field.defaultValue === "string" ? field.defaultValue : ""
    }
  }
  return values
}

function conditionMet(
  condition: InquiryCondition,
  values: Record<string, InquiryValue>,
): boolean {
  const current = values[condition.key]
  const expected = String(condition.value)
  const equal = Array.isArray(current)
    ? current.some((item) => item === expected)
    : current !== undefined && String(current) === expected
  return condition.op === "eq" ? equal : !equal
}

function visibleFields(
  fields: InquiryField[],
  values: Record<string, InquiryValue>,
): InquiryField[] {
  return fields.filter(
    (field) =>
      !field.hidden &&
      field.when.every((condition) => conditionMet(condition, values)),
  )
}

function missingValue(
  field: InquiryField,
  values: Record<string, InquiryValue>,
): boolean {
  if (!field.required || field.type === "external") return false
  if (field.type === "boolean") return false
  const value = values[field.key]
  if (field.type === "multiselect") {
    return !Array.isArray(value) || value.length < Math.max(1, field.minItems ?? 1)
  }
  if (field.type === "number" || field.type === "integer") {
    return value === "" || value === undefined || !Number.isFinite(Number(value))
  }
  return String(value ?? "").trim() === ""
}

function buildAnswer(
  fields: InquiryField[],
  values: Record<string, InquiryValue>,
): InquiryAnswer {
  const answer: InquiryAnswer = {}
  for (const field of fields) {
    const value = values[field.key]
    if (field.type === "external") continue
    if (field.type === "boolean") {
      answer[field.key] = value === true
      continue
    }
    if (field.type === "multiselect") {
      if (Array.isArray(value) && value.length > 0) answer[field.key] = value
      continue
    }
    if (field.type === "number" || field.type === "integer") {
      if (value === "" || value === undefined) continue
      const number = Number(value)
      if (Number.isFinite(number)) answer[field.key] = number
      continue
    }
    const text = String(value ?? "").trim()
    if (text) answer[field.key] = text
  }
  return answer
}

export function InquiryCard({ inquiry, now, busy, onAnswer }: InquiryCardProps) {
  const [values, setValues] = useState<Record<string, InquiryValue>>(() =>
    initialValues(inquiry.fields),
  )
  const [error, setError] = useState<string | null>(null)
  const visible = visibleFields(inquiry.fields, values)

  function setValue(key: string, value: InquiryValue) {
    setValues((current) => ({ ...current, [key]: value }))
    setError(null)
  }

  function submit() {
    const missing = visible.filter((field) => missingValue(field, values))
    if (missing.length > 0) {
      setError(
        missing.length === 1
          ? `Answer “${missing[0]?.title ?? "the required field"}” before sending.`
          : `Answer ${missing.length} required fields before sending.`,
      )
      return
    }
    const short = visible.find(
      (field) =>
        field.type === "multiselect" &&
        Array.isArray(values[field.key]) &&
        field.minItems !== null &&
        (values[field.key] as string[]).length > 0 &&
        (values[field.key] as string[]).length < field.minItems,
    )
    if (short) {
      setError(`Select at least ${short.minItems} options for “${short.title}”.`)
      return
    }
    setError(null)
    onAnswer(inquiry, buildAnswer(visible, values))
  }

  return (
    <article className="inquiry">
      <header className="inquiry__head">
        <div>
          <div className="inquiry__source">
            {inquiry.source} · asked {formatRelative(inquiry.at, now)}
          </div>
          <h4 className="inquiry__title">{inquiry.title}</h4>
        </div>
        <span className="status-chip status-chip--warn">Waiting</span>
      </header>

      <div className="inquiry__fields">
        {visible.map((field) => (
          <InquiryFieldControl
            key={field.key}
            inquiryID={inquiry.id}
            field={field}
            value={values[field.key]}
            onChange={(value) => setValue(field.key, value)}
          />
        ))}
      </div>

      {error ? (
        <div className="inline-error" role="alert">
          <Icon name="alert" size={15} />
          {error}
        </div>
      ) : null}

      <div className="inquiry__actions">
        <button
          className="button button--small button--primary"
          onClick={submit}
          disabled={busy}
        >
          <Icon name={busy ? "loader" : "check"} size={13} className={busy ? "spin" : ""} />
          Send answer
        </button>
      </div>
    </article>
  )
}

function InquiryFieldControl({
  inquiryID,
  field,
  value,
  onChange,
}: {
  inquiryID: string
  field: InquiryField
  value: InquiryValue | undefined
  onChange: (value: InquiryValue) => void
}) {
  if (field.type === "boolean") {
    return (
      <label className="inquiry-check">
        <input
          type="checkbox"
          checked={value === true}
          onChange={(event) => onChange(event.target.checked)}
        />
        <span className="inquiry-check__text">
          <span className="inquiry-check__label">
            {field.title}
            {field.required ? " *" : ""}
          </span>
          {field.description ? (
            <span className="inquiry-check__desc">{field.description}</span>
          ) : null}
        </span>
      </label>
    )
  }

  if (field.type === "external") {
    return (
      <div className="inquiry-field">
        <span className="inquiry-field__label">{field.title}</span>
        {field.description ? (
          <p className="inquiry-field__desc">{field.description}</p>
        ) : null}
        {field.url ? (
          <a className="text-button text-button--small" href={field.url} target="_blank" rel="noreferrer">
            <Icon name="external" size={12} />
            Open link
          </a>
        ) : null}
      </div>
    )
  }

  if (field.type === "multiselect") {
    const selected = Array.isArray(value) ? value : []
    const optionValues = field.options.map((option) => option.value)
    const extras = selected.filter((item) => !optionValues.includes(item))
    return (
      <fieldset className="inquiry-field">
        <legend className="inquiry-field__label">
          {field.title}
          {field.required ? " *" : ""}
        </legend>
        {field.description ? (
          <p className="inquiry-field__desc">{field.description}</p>
        ) : null}
        <div className="inquiry-options">
          {field.options.map((option) => {
            const checked = selected.includes(option.value)
            const blocked =
              Boolean(field.maxItems) &&
              !checked &&
              selected.length >= (field.maxItems ?? 0)
            return (
              <label
                key={option.value}
                className={`inquiry-option${checked ? " is-selected" : ""}${blocked ? " is-blocked" : ""}`}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={blocked}
                  onChange={() => {
                    onChange(
                      checked
                        ? selected.filter((item) => item !== option.value)
                        : [...selected, option.value],
                    )
                  }}
                />
                <span className="inquiry-option__body">
                  <span className="inquiry-option__label">{option.label}</span>
                  {option.description ? (
                    <span className="inquiry-option__desc">{option.description}</span>
                  ) : null}
                </span>
              </label>
            )
          })}
        </div>
        {field.custom ? (
          <input
            className="input inquiry-field__input"
            value={extras.join(", ")}
            onChange={(event) => {
              const chosen = selected.filter((item) => optionValues.includes(item))
              const custom = event.target.value
                .split(",")
                .map((item) => item.trim())
                .filter(Boolean)
              onChange([...chosen, ...custom])
            }}
            placeholder="Other answers, comma separated"
          />
        ) : null}
        {field.minItems !== null && field.minItems > 1 ? (
          <span className="inquiry-field__hint">
            Select at least {field.minItems}
            {field.maxItems ? `, up to ${field.maxItems}` : ""}.
          </span>
        ) : null}
      </fieldset>
    )
  }

  if (field.type === "number" || field.type === "integer") {
    const numberValue =
      typeof value === "number" || typeof value === "string" ? value : ""
    return (
      <label className="inquiry-field">
        <span className="inquiry-field__label">
          {field.title}
          {field.required ? " *" : ""}
        </span>
        {field.description ? (
          <span className="inquiry-field__desc">{field.description}</span>
        ) : null}
        <input
          className="input inquiry-field__input"
          type="number"
          value={numberValue}
          min={field.min ?? undefined}
          max={field.max ?? undefined}
          step={field.type === "integer" ? 1 : "any"}
          placeholder={field.placeholder ?? undefined}
          onChange={(event) => onChange(event.target.value)}
        />
      </label>
    )
  }

  const text = typeof value === "string" ? value : ""
  const optionSelected = field.options.some((option) => option.value === text)
  const inputType =
    field.format === "email"
      ? "email"
      : field.format === "uri"
        ? "url"
        : field.format === "date"
          ? "date"
          : "text"
  return (
    <fieldset className="inquiry-field">
      <legend className="inquiry-field__label">
        {field.title}
        {field.required ? " *" : ""}
      </legend>
      {field.description ? (
        <p className="inquiry-field__desc">{field.description}</p>
      ) : null}
      {field.options.length > 0 ? (
        <div className="inquiry-options">
          {field.options.map((option) => (
            <label
              key={option.value}
              className={`inquiry-option${text === option.value ? " is-selected" : ""}`}
            >
              <input
                type="radio"
                name={`${inquiryID}-${field.key}`}
                checked={text === option.value}
                onChange={() => onChange(option.value)}
              />
              <span className="inquiry-option__body">
                <span className="inquiry-option__label">{option.label}</span>
                {option.description ? (
                  <span className="inquiry-option__desc">{option.description}</span>
                ) : null}
              </span>
            </label>
          ))}
        </div>
      ) : null}
      {field.options.length === 0 || field.custom ? (
        <input
          className="input inquiry-field__input"
          type={inputType}
          value={optionSelected ? "" : text}
          minLength={field.minLength ?? undefined}
          maxLength={field.maxLength ?? undefined}
          placeholder={
            field.placeholder ??
            (field.options.length > 0 ? "Other answer" : "Type your answer")
          }
          onChange={(event) => onChange(event.target.value)}
        />
      ) : null}
    </fieldset>
  )
}
