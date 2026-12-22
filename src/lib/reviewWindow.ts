// When is a show reviewable?
//
// A review asserts attendance, so a concert scheduled for a FUTURE New
// York calendar date cannot honestly be reviewed. Historical and
// same-day concerts can.
//
// This was previously unenforced: POST /reviews gated on a verified,
// active, in-market user and nothing else, and the only date guard in
// the product lived in /review/new's manual-show form — which governs
// CREATING a show by hand, never reviewing one that already exists. A
// show dated tomorrow rendered "Write Review" and invited the visitor
// to "be the first".
//
// THE RULE IS THE CALENDAR DAY, NOT THE START TIME. `localDate` is the
// venue-local day stored as UTC midnight; `startDatetimeUtc` is a real
// instant for provider-ingested shows but UTC midnight for manually
// added ones, so using it here would make the gate mean different
// things depending on where a show came from. The calendar day means
// the same thing for every show, and matches the product rule as
// stated: no FUTURE CALENDAR DATES.
//
// Note this is a different question from the artist page's
// upcoming/past split, which exists to decide where to DISPLAY a show.
// Both read "today in New York" from lib/nycDay.ts so they cannot
// drift, but a show can legitimately sit under "Upcoming" and still be
// reviewable — that is the whole of tonight.

import { nycTodayUtcMidnight } from "./nycDay.js";

export type ReviewWindowShow = {
  /** UTC-midnight Date (or ISO string) for the venue-local calendar day. */
  localDate: Date | string;
};

/**
 * True when the show's local calendar day is today or already past.
 */
export function isShowReviewable(
  show: ReviewWindowShow,
  now: Date = new Date(),
): boolean {
  const localDate =
    show.localDate instanceof Date ? show.localDate : new Date(show.localDate);
  if (Number.isNaN(localDate.getTime())) return false;
  return localDate.getTime() <= nycTodayUtcMidnight(now).getTime();
}

/** The one message used wherever a future show is refused, so the API and
 *  the UI cannot say different things about the same rule. */
export const SHOW_IN_FUTURE_MESSAGE =
  "You can review this show on the day of the concert.";

export const SHOW_IN_FUTURE_CODE = "show_in_future";
