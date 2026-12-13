"use client";

import { useState } from "react";
import { reviewedOf, sameReview, type Reviewed } from "@/lib/mcp-registry";

/** The service refused an approval because the server moved since the view reviewed (409 `changed`). */
export interface Moved {
  /** The service's sentence. */
  said: string;
  /** The list read that the refusal started has answered; until then Approve is held. */
  landed: boolean;
  /** The approval is asked again over the server as that read shows it. */
  reloaded: boolean;
  /** That read shows the same digests as the view refused (the stored row has not moved yet, or the refusal named none). */
  same: boolean;
}

/** What an approval view needs of a server: its digests. The dialog draws the whole server as captured. */
type Viewed = { registration_digest?: string; pin: { digest: string } | null };

/**
 * The view an approver opened, and what follows a 409 `changed`. The server is captured when the dialog opens
 * (`shown`), and the approval is bound to that captured view's digests (`reviewed`): the dialog draws `shown`, never
 * the live row, so a list read that lands while the dialog is open cannot put newer tools under older digests or the
 * other way round (W3-onboarding-16). On a refusal (`refused`) nothing is re-posted: Approve is held while the list is
 * read again, and once that read answers (whether or not the digests moved, and whether or not it succeeded) the view
 * is captured again from the server as it is now. Keyed on the read the refusal started, so a read already in flight
 * does not count.
 */
export function useApprovalView<S extends Viewed>(s: S, reread: () => Promise<unknown> | void) {
  const [shown, setShown] = useState<S>(s);
  const [moved, setMoved] = useState<Moved | null>(null);
  const reviewed: Reviewed = reviewedOf(shown);
  // The read has answered: this render carries the list it read, so ask again over that view.
  if (moved && moved.landed && !moved.reloaded) {
    setShown(s);
    setMoved({ ...moved, reloaded: true, same: sameReview(reviewed, reviewedOf(s)) });
  }
  const open = () => {
    setShown(s);
    setMoved(null);
  };
  const refused = (said: string) => {
    setMoved({ said, landed: false, reloaded: false, same: false });
    const landed = () => setMoved((m) => (m && !m.landed ? { ...m, landed: true } : m));
    Promise.resolve(reread()).then(landed, landed);
  };
  return { shown, reviewed, moved, held: Boolean(moved && !moved.reloaded), open, refused };
}
