// Client-side mirror of the backend review window (src/lib/reviewWindow.ts).
//
// THE BACKEND IS AUTHORITATIVE. POST /reviews refuses a future show with
// 422 show_in_future no matter how the request arrives — the show page,
// the review picker, a stale tab, or curl. Everything here exists only so
// the product stops INVITING an action it will refuse; none of it is a
// security boundary, and removing all of it would change what users see,
// not what they can do.
//
// Uses the NEW YORK calendar day, matching the backend exactly. The
// obvious shortcut — comparing against the browser's own local date —
// would disagree with the server for anyone outside Eastern Time, which
// is precisely the visitor most likely to be confused by the result.

/** Today in New York as YYYY-MM-DD. */
export function nycTodayISO(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/**
 * True when the show's local calendar day is today or already past.
 *
 * Accepts whatever the API hands over: an ISO instant or a bare
 * YYYY-MM-DD. Both compare correctly once trimmed to ten characters,
 * because the stored value is UTC midnight of the venue-local day.
 */
export function isShowReviewable(
  localDate: string | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!localDate) return false;
  const day = String(localDate).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  return day <= nycTodayISO(now);
}

/** The one sentence shown wherever a future show is refused. Matches
 *  SHOW_IN_FUTURE_MESSAGE on the server so the UI and the API cannot
 *  describe the same rule differently. */
export const SHOW_IN_FUTURE_MESSAGE =
  "You can review this show on the day of the concert.";
