import type { ModelChoice, ServerModel } from "../../shared/types"

export function modelKey(model: ModelChoice | null): string {
  return model ? `${model.providerID}|${model.id}` : ""
}

export function parseModelKey(key: string): ModelChoice | null {
  if (!key) return null
  const [providerID, ...rest] = key.split("|")
  const id = rest.join("|")
  if (!providerID || !id) return null
  return { providerID, id }
}

export function findModel(
  models: ServerModel[],
  choice: ModelChoice | null,
): ServerModel | null {
  if (!choice) return null
  return (
    models.find(
      (model) => model.providerID === choice.providerID && model.id === choice.id,
    ) ?? null
  )
}

export function variantsFor(
  models: ServerModel[],
  choice: ModelChoice | null,
): string[] {
  return findModel(models, choice)?.variants ?? []
}

export function effortOptions(variants: string[], current: string): string[] {
  if (!current || variants.includes(current)) return variants
  return [...variants, current]
}
