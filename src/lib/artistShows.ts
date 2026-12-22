// An artist's NYC shows, split into upcoming and past.
//
// WHY: /artist/[id] was reviews-only. Pre-launch, when almost nothing has
// been reviewed, that made every artist page an empty page — so artist
// search, which exists to get people to those pages, delivered them
// somewhere with nothing on it.
//
// Scope matches the rest of the product: active-market venues only. An
// out-of-market show stays in the database and is simply not discoverable,
// exactly as showSearch.ts and artistSearch.ts treat it.

import type { PrismaClient } from "@prisma/client";
import { activeMarketVenueFilter } from "./markets.js";

/** Ten each is a long residency and then some. Deliberately not paginated:
 *  see the truncation flags, which say "there are more" without inventing
 *  a cursor nobody has needed yet. */
export const ARTIST_SHOWS_LIMIT = 10;

export type ArtistShow = {
  id: string;
  localDate: Date;
  venue: { name: string; city: string };
};

export type ArtistShowsResult = {
  upcoming: ArtistShow[];
  past: ArtistShow[];
  upcomingTruncated: boolean;
  pastTruncated: boolean;
};

/**
 * Today's calendar date in New York, as the UTC-midnight Date that
 * `Show.localDate` uses to represent a venue-local day.
 *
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

/**
 * A show is PAST only once its local calendar day is over.
 *
 * Neither field is sufficient alone:
 *
 *  - `startDatetimeUtc` is the true instant for provider-ingested shows,
 *    but `/shows/confirm` (the manual-add path) stores the parsed
 *    localDate — UTC midnight, not a real start time. Comparing it alone
 *    would file a manually-added gig TONIGHT under "past" from 7pm ET the
 *    previous day.
 *  - `localDate` alone is UTC midnight for everything, so an 8pm ET show
 *    tonight has already "started" by that measure at 7pm ET yesterday.
 *
 * Taking either as a reason to call it upcoming uses the real start time
 * when it is real and falls back to the calendar day when it is not. The
 * two predicates are exact complements, so every show lands in exactly
 * one bucket.
 *
 * This is PRESENTATION ONLY. Review eligibility lives in POST /reviews
 * and must not be derived from it — a show shown under "Upcoming" today
 * is still reviewable tonight.
 */
function bucketPredicates(now: Date) {
  const today = nycTodayUtcMidnight(now);
  return {
    upcoming: {
      OR: [
        { startDatetimeUtc: { gt: now } },
        { localDate: { gte: today } },
      ],
    },
    past: {
      AND: [
        { startDatetimeUtc: { lte: now } },
        { localDate: { lt: today } },
      ],
    },
  };
}

export async function getArtistShows(
  artistId: string,
  deps: { prisma: PrismaClient; now?: Date; limit?: number },
): Promise<ArtistShowsResult> {
  const now = deps.now ?? new Date();
  const limit = deps.limit ?? ARTIST_SHOWS_LIMIT;
  const { upcoming: upcomingWhen, past: pastWhen } = bucketPredicates(now);

  const base = {
    artistId,
    venue: activeMarketVenueFilter(),
  };

  const select = {
    id: true,
    localDate: true,
    venue: { select: { name: true, city: true } },
  };

  // limit + 1 is how truncation is detected without a second count query.
  const take = limit + 1;

  const [upcomingRows, pastRows] = await Promise.all([
    deps.prisma.show.findMany({
      where: { AND: [base, upcomingWhen] },
      orderBy: [{ localDate: "asc" }, { id: "asc" }],
      select,
      take,
    }),
    deps.prisma.show.findMany({
      where: { AND: [base, pastWhen] },
      orderBy: [{ localDate: "desc" }, { id: "desc" }],
      select,
      take,
    }),
  ]);

  return {
    upcoming: upcomingRows.slice(0, limit),
    past: pastRows.slice(0, limit),
    upcomingTruncated: upcomingRows.length > limit,
    pastTruncated: pastRows.length > limit,
  };
}
