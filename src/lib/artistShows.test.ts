import { describe, it, expect, vi } from "vitest";
import {
  getArtistShows,
  nycTodayUtcMidnight,
  ARTIST_SHOWS_LIMIT,
} from "./artistShows.js";

// The bucketing rule is the whole point of this file, so most of these
// tests inspect the WHERE clauses rather than stubbed rows: the bug this
// guards against is a show landing in the wrong bucket, and that is
// decided by the predicate, not by what the database happens to return.

type Bucket = "upcoming" | "past";

function bucketOf(args: any): Bucket | null {
  const when = args?.where?.AND?.[1] ?? {};
  if ("OR" in when) return "upcoming";
  if ("AND" in when) return "past";
  return null;
}

function makeMockPrisma(rows: Partial<Record<Bucket, unknown[]>> = {}) {
  const findManyShows = vi.fn(async (args: any) => {
    const b = bucketOf(args);
    return (b ? rows[b] : []) ?? [];
  });
  return {
    prisma: {
      show: { findMany: findManyShows },
    } as unknown as import("@prisma/client").PrismaClient,
    mocks: { findManyShows },
  };
}

const argsFor = (
  mock: ReturnType<typeof makeMockPrisma>["mocks"],
  bucket: Bucket,
) =>
  mock.findManyShows.mock.calls
    .map((c) => c[0] as any)
    .find((a) => bucketOf(a) === bucket);

const show = (id: string, localDate: string) => ({
  id,
  localDate: new Date(localDate),
  venue: { name: "Knockdown Center", city: "Maspeth" },
});

describe("nycTodayUtcMidnight", () => {
  it("uses the NEW YORK calendar day, not the UTC one", () => {
    // 02:30 UTC on 23 Dec is still 21:30 on 22 Dec in New York. Using the
    // UTC date here would roll the day over five hours early and push
    // tonight's concerts into the past.
    expect(
      nycTodayUtcMidnight(new Date("2026-12-23T02:30:00.000Z")).toISOString(),
    ).toBe("2026-12-22T00:00:00.000Z");
  });

  it("rolls over at local midnight, not before", () => {
    // 04:59 UTC = 23:59 ET on the 22nd — still the 22nd.
    expect(
      nycTodayUtcMidnight(new Date("2026-12-23T04:59:00.000Z")).toISOString(),
    ).toBe("2026-12-22T00:00:00.000Z");
    // 05:00 UTC = 00:00 ET on the 23rd — now the 23rd.
    expect(
      nycTodayUtcMidnight(new Date("2026-12-23T05:00:00.000Z")).toISOString(),
    ).toBe("2026-12-23T00:00:00.000Z");
  });

  it("handles daylight saving (EDT is UTC-4, not UTC-5)", () => {
    // 03:30 UTC on 1 July is 23:30 on 30 June in New York.
    expect(
      nycTodayUtcMidnight(new Date("2026-07-01T03:30:00.000Z")).toISOString(),
    ).toBe("2026-06-30T00:00:00.000Z");
  });
});

describe("getArtistShows — bucketing", () => {
  const NOW = new Date("2026-12-22T20:00:00.000Z"); // 3pm ET on the 22nd
  const TODAY = "2026-12-22T00:00:00.000Z";

  it("treats a show as upcoming if EITHER its start time is ahead or its calendar day is today or later", async () => {
    const { prisma, mocks } = makeMockPrisma();
    await getArtistShows("a1", { prisma, now: NOW });

    const up = argsFor(mocks, "upcoming").where.AND[1];
    expect(up.OR).toEqual([
      { startDatetimeUtc: { gt: NOW } },
      { localDate: { gte: new Date(TODAY) } },
    ]);
  });

  it("treats a show as past only when BOTH its start time has passed and its calendar day is over", async () => {
    const { prisma, mocks } = makeMockPrisma();
    await getArtistShows("a1", { prisma, now: NOW });

    const past = argsFor(mocks, "past").where.AND[1];
    expect(past.AND).toEqual([
      { startDatetimeUtc: { lte: NOW } },
      { localDate: { lt: new Date(TODAY) } },
    ]);
  });

  it("the two predicates are exact complements, so no show can fall in both or neither", async () => {
    // upcoming = A OR B ; past = (NOT A) AND (NOT B). De Morgan.
    const { prisma, mocks } = makeMockPrisma();
    await getArtistShows("a1", { prisma, now: NOW });
    const up = argsFor(mocks, "upcoming").where.AND[1].OR;
    const past = argsFor(mocks, "past").where.AND[1].AND;

    expect(up[0].startDatetimeUtc.gt).toEqual(past[0].startDatetimeUtc.lte);
    expect(up[1].localDate.gte).toEqual(past[1].localDate.lt);
  });

  it("a MANUALLY ADDED show tonight is upcoming, not past", async () => {
    // /shows/confirm stores startDatetimeUtc as UTC midnight of the local
    // day. At 3pm ET today that instant is already in the past, so the
    // start-time half says "past" — the calendar-day half is what rescues
    // it. This is the exact bug the rule exists for.
    const todayMidnight = new Date(TODAY);
    const { prisma, mocks } = makeMockPrisma();
    await getArtistShows("a1", { prisma, now: NOW });

    const up = argsFor(mocks, "upcoming").where.AND[1].OR;
    expect(todayMidnight > NOW).toBe(false); // start-time test fails...
    expect(todayMidnight >= up[1].localDate.gte).toBe(true); // ...day test saves it
  });

  it("a PROVIDER show earlier today is still upcoming by calendar day", async () => {
    // An 8pm ET show tonight has startDatetimeUtc of 01:00Z tomorrow, so
    // it passes the start-time test outright. A 1pm ET matinee today does
    // not — and must still show under Upcoming until the day is over.
    const matinee = new Date("2026-12-22T18:00:00.000Z"); // 1pm ET today
    const { prisma, mocks } = makeMockPrisma();
    await getArtistShows("a1", { prisma, now: NOW });
    const up = argsFor(mocks, "upcoming").where.AND[1].OR;

    expect(matinee > NOW).toBe(false);
    expect(new Date(TODAY) >= up[1].localDate.gte).toBe(true);
  });

  it("yesterday is past and tomorrow is upcoming", async () => {
    const { prisma, mocks } = makeMockPrisma();
    await getArtistShows("a1", { prisma, now: NOW });
    const dayBound = argsFor(mocks, "upcoming").where.AND[1].OR[1].localDate
      .gte as Date;

    expect(new Date("2026-12-21T00:00:00.000Z") >= dayBound).toBe(false);
    expect(new Date("2026-12-23T00:00:00.000Z") >= dayBound).toBe(true);
  });
});

describe("getArtistShows — scope, ordering and bounds", () => {
  const NOW = new Date("2026-12-22T20:00:00.000Z");

  it("restricts BOTH buckets to the artist and to active-market venues", async () => {
    const { prisma, mocks } = makeMockPrisma();
    await getArtistShows("a1", { prisma, now: NOW });

    for (const b of ["upcoming", "past"] as Bucket[]) {
      expect(argsFor(mocks, b).where.AND[0]).toEqual({
        artistId: "a1",
        venue: { markets: { some: { market: { isActive: true } } } },
      });
    }
  });

  it("orders upcoming soonest-first and past most-recent-first", async () => {
    const { prisma, mocks } = makeMockPrisma();
    await getArtistShows("a1", { prisma, now: NOW });

    expect(argsFor(mocks, "upcoming").orderBy).toEqual([
      { localDate: "asc" },
      { id: "asc" },
    ]);
    expect(argsFor(mocks, "past").orderBy).toEqual([
      { localDate: "desc" },
      { id: "desc" },
    ]);
  });

  it("caps each bucket and reports truncation", async () => {
    const eleven = Array.from({ length: ARTIST_SHOWS_LIMIT + 1 }, (_, i) =>
      show(`u${i}`, "2027-01-02"),
    );
    const { prisma } = makeMockPrisma({ upcoming: eleven, past: [] });
    const res = await getArtistShows("a1", { prisma, now: NOW });

    expect(res.upcoming).toHaveLength(ARTIST_SHOWS_LIMIT);
    expect(res.upcomingTruncated).toBe(true);
    expect(res.pastTruncated).toBe(false);
  });

  it("does not report truncation at exactly the limit", async () => {
    const ten = Array.from({ length: ARTIST_SHOWS_LIMIT }, (_, i) =>
      show(`p${i}`, "2026-01-02"),
    );
    const { prisma } = makeMockPrisma({ upcoming: [], past: ten });
    const res = await getArtistShows("a1", { prisma, now: NOW });

    expect(res.past).toHaveLength(ARTIST_SHOWS_LIMIT);
    expect(res.pastTruncated).toBe(false);
  });

  it("asks for limit + 1 so truncation needs no extra count query", async () => {
    const { prisma, mocks } = makeMockPrisma();
    await getArtistShows("a1", { prisma, now: NOW, limit: 4 });
    expect(argsFor(mocks, "upcoming").take).toBe(5);
    expect(argsFor(mocks, "past").take).toBe(5);
  });

  it("returns only id, localDate and venue name/city", async () => {
    const { prisma, mocks } = makeMockPrisma({
      upcoming: [show("s1", "2027-01-02")],
    });
    const res = await getArtistShows("a1", { prisma, now: NOW });

    expect(res.upcoming[0]).toEqual({
      id: "s1",
      localDate: new Date("2027-01-02"),
      venue: { name: "Knockdown Center", city: "Maspeth" },
    });
    expect(argsFor(mocks, "upcoming").select).toEqual({
      id: true,
      localDate: true,
      venue: { select: { name: true, city: true } },
    });
  });
});
