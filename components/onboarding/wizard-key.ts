/**
 * The page's key for the wizard (W3-onboarding-V3-01): one per edited record and one for the tab's new submission. Next
 * keeps a page's client state when only the search parameters change (an in-app link from `?edit=` to `/onboarding`), so
 * without a key the wizard would carry the edit over as the tab's new submission. The prefix keeps a record named "new"
 * apart from the new submission. A module of its own, with no imports, because the server page reads it.
 */
export const wizardKey = (edit: string | undefined): string => (edit ? `edit:${edit}` : "new");
