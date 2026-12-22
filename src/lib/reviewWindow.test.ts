import { describe, it, expect } from "vitest";
import {
  isShowReviewable,
  SHOW_IN_FUTURE_CODE,
  SHOW_IN_FUTURE_MESSAGE,
} from "./reviewWindow.js";

// A review asserts attendance, so a concert on a FUTURE New York calendar
// date cannot honestly be reviewed. Historical and same-day can.
//
// The boundary cases are the point: "today" has to mean today in New
// York, not in UTC, or the rule flips five hours early every evening —
// exactly when people are at concerts.

/** 3pm ET on 22 Dec 2026 (UTC-5). */
const AFTERNOON = new Date("2026-12-22T20:00:00.000Z");
/** UTC-midnight Dates, the shape Show.localDate holds. */
const day = (d: string) => new Date(`${d}T00:00:00.000Z`);

describe("isShowReviewable — the three everyday cases", () => {
  it("yesterday is reviewable", () => {
    expect(isShowReviewable({ localDate: day("2026-12-21") }, AFTERNOON)).toBe(
      true,
    );
  });

  it("TODAY is reviewable", () => {
    expect(isShowReviewable({ localDate: day("2026-12-22") }, AFTERNOON)).toBe(
      true,
    );
  });

  it("tomorrow is NOT reviewable", () => {
    expect(isShowReviewable({ localDate: day("2026-12-23") }, AFTERNOON)).toBe(
      false,
    );
  });

  it("a show months out is not reviewable", () => {
    expect(isShowReviewable({ localDate: day("2027-03-16") }, AFTERNOON)).toBe(
      false,
    );
  });
});

describe("isShowReviewable — New York midnight boundaries", () => {
  it("is still 'today' at 23:59 ET, five hours after UTC rolled over", () => {
    // 04:59Z on the 23rd is 23:59 ET on the 22nd. A concert on the 22nd
    // must still be reviewable — someone leaving the venue at 11:30pm is
    // the single most likely person to be writing a review.
    const lateNight = new Date("2026-12-23T04:59:00.000Z");
    expect(isShowReviewable({ localDate: day("2026-12-22") }, lateNight)).toBe(
      true,
    );
    // ...and the 23rd is still not reviewable at that moment.
    expect(isShowReviewable({ localDate: day("2026-12-23") }, lateNight)).toBe(
      false,
    );
  });

  it("rolls over at local midnight, so the 23rd opens at 05:00Z", () => {
    const justAfterMidnight = new Date("2026-12-23T05:00:00.000Z");
    expect(
      isShowReviewable({ localDate: day("2026-12-23") }, justAfterMidnight),
    ).toBe(true);
  });

  it("respects daylight saving — EDT is UTC-4, not UTC-5", () => {
    // 03:30Z on 1 July is 23:30 ET on 30 June.
    const summerLateNight = new Date("2026-07-01T03:30:00.000Z");
    expect(
      isShowReviewable({ localDate: day("2026-06-30") }, summerLateNight),
    ).toBe(true);
    expect(
      isShowReviewable({ localDate: day("2026-07-01") }, summerLateNight),
    ).toBe(false);
  });
});

describe("isShowReviewable — provenance must not change the answer", () => {
  it("treats a MANUALLY ADDED show the same as a provider-ingested one", () => {
    // /shows/confirm stores startDatetimeUtc as UTC midnight of the local
    // day, while providers store a real instant. Keying this rule on
    // localDate rather than startDatetimeUtc is what keeps the gate
    // meaning the same thing for both.
    const manualToday = { localDate: day("2026-12-22") };
    const providerToday = { localDate: day("2026-12-22") };
    expect(isShowReviewable(manualToday, AFTERNOON)).toBe(true);
    expect(isShowReviewable(providerToday, AFTERNOON)).toBe(true);
  });

  it("an evening show today is reviewable even before it starts", () => {
    // Deliberate: the rule is the calendar day. Someone with a ticket for
    // tonight can post at 3pm. That is accepted — the alternative is
    // refusing people who got home at 1am, which is far worse.
    expect(isShowReviewable({ localDate: day("2026-12-22") }, AFTERNOON)).toBe(
      true,
    );
  });
});

describe("isShowReviewable — input handling", () => {
  it("accepts an ISO string as well as a Date", () => {
    expect(
      isShowReviewable({ localDate: "2026-12-21T00:00:00.000Z" }, AFTERNOON),
    ).toBe(true);
    expect(
      isShowReviewable({ localDate: "2026-12-23T00:00:00.000Z" }, AFTERNOON),
    ).toBe(false);
  });

  it("refuses rather than throws on an unparseable date", () => {
    // Failing closed: a show we cannot date is not one we can confirm
    // somebody attended.
    expect(isShowReviewable({ localDate: "not-a-date" }, AFTERNOON)).toBe(
      false,
    );
  });
});

describe("the refusal is stated once", () => {
  it("exports the code and message the API and UI both use", () => {
    expect(SHOW_IN_FUTURE_CODE).toBe("show_in_future");
    expect(SHOW_IN_FUTURE_MESSAGE).toBe(
      "You can review this show on the day of the concert.",
    );
  });
});
