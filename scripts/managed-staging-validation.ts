export type JsonRecord = Record<string, unknown>;

export const MAX_ID_BYTES = 256;

export function boundedText(
  value: string | undefined,
  label: string,
  maxBytes: number,
): string {
  const text = value?.trim() ?? "";
  if (
    !text ||
    new TextEncoder().encode(text).byteLength > maxBytes ||
    /[\u0000-\u001f\u007f]/u.test(text)
  )
    throw new Error(`${label} is required and bounded`);
  return text;
}

export function boundedTextValue(
  value: unknown,
  label: string,
  maxBytes: number,
): string {
  if (typeof value !== "string") throw new Error(`${label} must be a string`);
  return boundedText(value, label, maxBytes);
}

export function requiredIdentifier(
  value: string | undefined,
  label: string,
): string {
  const text = boundedText(value, label, MAX_ID_BYTES);
  if (!/^[A-Za-z0-9][A-Za-z0-9_.:-]*$/u.test(text))
    throw new Error(`${label} must be a bounded identifier`);
  return text;
}

export function assertExactKeys(
  value: JsonRecord,
  expected: readonly string[],
  label: string,
): void {
  const actual = Object.keys(value).sort();
  const keys = [...expected].sort();
  if (JSON.stringify(actual) !== JSON.stringify(keys)) {
    throw new Error(`${label} keys were not the closed contract`);
  }
}

export function assertClosedKeys(
  value: JsonRecord,
  required: readonly string[],
  optional: readonly string[],
  label: string,
): void {
  const allowed = new Set([...required, ...optional]);
  const actual = Object.keys(value);
  const missing = required.filter(
    (key) => !Object.prototype.hasOwnProperty.call(value, key),
  );
  const unexpected = actual.filter((key) => !allowed.has(key));
  if (missing.length !== 0 || unexpected.length !== 0) {
    const detail = [
      ...(missing.length !== 0 ? [`missing ${missing.join(",")}`] : []),
      ...(unexpected.length !== 0
        ? [`unexpected ${unexpected.join(",")}`]
        : []),
    ].join("; ");
    throw new Error(`${label} keys were not the closed contract (${detail})`);
  }
}

export function requiredString(value: unknown, label: string): string {
  if (typeof value !== "string" || !value.trim())
    throw new Error(`${label} was missing`);
  return value.trim();
}

export function requiredInteger(value: unknown, label: string): number {
  if (!Number.isSafeInteger(value))
    throw new Error(`${label} was not an integer`);
  return value as number;
}

export function nestedRecord(value: unknown, label: string): JsonRecord {
  if (!isRecord(value)) throw new Error(`${label} was not an object`);
  return value;
}

export function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
