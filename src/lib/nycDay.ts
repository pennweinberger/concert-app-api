// The New York calendar day, as the UTC-midnight Date that
// `Show.localDate` uses to represent a venue-local day.
//
// Extracted from artistShows.ts so the review window can share it
// without importing a listing module. Two features now depend on the
// same notion of "today in New York", and they must not drift: an
// artist page that files tonight's concert under Upcoming while the
// review gate calls it tomorrow would be a contradiction users would
// hit on exactly the nights they care about.

/**
 * `en-CA` is chosen because it formats as YYYY-MM-DD, which is what we
 * need to rebuild a UTC-midnight instant.
 */
export function nycTodayUtcMidnight(now: Date = new Date()): Date {
  const ymd = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  return new Date(`${ymd}T00:00:00.000Z`);
}
