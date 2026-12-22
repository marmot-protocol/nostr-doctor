import { manager } from "../../lib/accounts.ts";
import { draftEvents$ } from "../../lib/draftEvents.ts";
import { sectionOutcomes$ } from "../../lib/sectionOutcomes.ts";
import { subjectPubkey$ } from "../../lib/subjectPubkey.ts";

export function startOver() {
  // Leave the page first, so RequireSubject never sees a summary without a subject.
  window.location.href = "/";
  queueMicrotask(() => {
    manager.clearActive();
    subjectPubkey$.next(null);
    draftEvents$.next({});
    sectionOutcomes$.next({});
  });
}
