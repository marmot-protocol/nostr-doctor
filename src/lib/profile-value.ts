/** A short text form of an untrusted profile value. */
export function shortValue(value: unknown, max = 100): string {
  let text: string;
  try {
    text =
      typeof value === "object" && value !== null
        ? JSON.stringify(value)
        : String(value);
  } catch {
    // Nested too deeply to print.
    return "…";
  }
  return text.length > max ? `${text.slice(0, max)}…` : text;
}
