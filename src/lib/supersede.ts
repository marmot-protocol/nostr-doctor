import {
  getReplaceableIdentifier,
  isReplaceable,
  type EventTemplate,
  type NostrEvent,
} from "applesauce-core/helpers";

/**
 * Dates a new version after the stored one. A stored event from the same second
 * or with a future date would otherwise win, and the edit would be lost.
 */
export function supersedeStored(
  template: EventTemplate,
  getStored: (kind: number, identifier: string) => NostrEvent | undefined,
): EventTemplate {
  if (!isReplaceable(template.kind)) return template;
  const stored = getStored(
    template.kind,
    getReplaceableIdentifier(template as NostrEvent) ?? "",
  );
  if (!stored || stored.created_at < template.created_at) return template;
  return { ...template, created_at: stored.created_at + 1 };
}
