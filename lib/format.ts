/** Up to two initials from a name: "Sofía Morales" -> "SM". */
export function initials(name?: string | null): string {
  if (!name) return "?"
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return "?"
  const first = parts[0][0] ?? ""
  const last = parts.length > 1 ? (parts[parts.length - 1][0] ?? "") : ""
  return (first + last).toUpperCase()
}

export function firstName(name?: string | null): string {
  return name?.trim().split(/\s+/)[0] ?? ""
}

/** "$90" for whole amounts, "$90.50" otherwise. */
export function formatMoney(amount?: number | null): string {
  const value = Number(amount ?? 0)
  return `$${Number.isInteger(value) ? value : value.toFixed(2)}`
}

export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`
}
