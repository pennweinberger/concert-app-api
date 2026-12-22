import { describe, it, expect } from "vitest";
import {
  isShowReviewable,
  nycTodayISO,
  SHOW_IN_FUTURE_MESSAGE,
} from "./reviewWindow";

// The client mirror of the server rule. The backend is authoritative —
// POST /reviews returns 422 show_in_future however the request arrives —
// so these guard the UX promise, not a security boundary: the product
// must not OFFER an action the server will refuse.
//
// The timezone cases are the reason this file exists. Comparing against
// the browser's own local date would disagree with the server for anyone
// outside Eastern Time, which is exactly the visitor least able to work
// out why the button vanished.

/** 3pm ET on 22 Dec 2026. */
const AFTERNOON = new Date("2026-12-22T20:00:00.000Z");

describe("isShowReviewable — yesterday, today, tomorrow", () => {
  it("yesterday is reviewable", () => {
    expect(isShowReviewable("2026-12-21", AFTERNOON)).toBe(true);
  });

  it("TODAY is reviewable", () => {
    expect(isShowReviewable("2026-12-22", AFTERNOON)).toBe(true);
  });

  it("tomorrow is not", () => {
    expect(isShowReviewable("2026-12-23", AFTERNOON)).toBe(false);
  });
});

describe("isShowReviewable — New York midnight boundaries", () => {
  it("is still today at 23:59 ET, five hours after UTC rolled over", () => {
    // 04:59Z on the 23rd is 23:59 ET on the 22nd. Somebody walking out of
    // the venue is the single most likely person to be reviewing it.
    const lateNight = new Date("2026-12-23T04:59:00.000Z");
    expect(isShowReviewable("2026-12-22", lateNight)).toBe(true);
    expect(isShowReviewable("2026-12-23", lateNight)).toBe(false);
  });

  it("opens the next day at 05:00Z, which is local midnight", () => {
    expect(
      isShowReviewable("2026-12-23", new Date("2026-12-23T05:00:00.000Z")),
    ).toBe(true);
  });

  it("respects daylight saving — EDT is UTC-4", () => {
    const summerLateNight = new Date("2026-07-01T03:30:00.000Z");
    expect(isShowReviewable("2026-06-30", summerLateNight)).toBe(true);
    expect(isShowReviewable("2026-07-01", summerLateNight)).toBe(false);
  });

  it("nycTodayISO reports the New York day, not the UTC one", () => {
    expect(nycTodayISO(new Date("2026-12-23T02:30:00.000Z"))).toBe(
      "2026-12-22",
    );
  });
});

describe("isShowReviewable — the shapes the API actually returns", () => {
  it("accepts a full ISO instant, as /shows/:id returns", () => {
    // Provider-ingested rows arrive as ISO datetimes...
    expect(isShowReviewable("2026-12-21T00:00:00.000Z", AFTERNOON)).toBe(true);
    expect(isShowReviewable("2026-12-23T00:00:00.000Z", AFTERNOON)).toBe(false);
  });

  it("accepts a bare YYYY-MM-DD, as the search flow carries", () => {
    // ...while the picker slices them to a date before merging sources.
    // Both must give the same answer or the gate would depend on which
    // screen you came from.
    expect(isShowReviewable("2026-12-21", AFTERNOON)).toBe(true);
  });

  it("treats manually added and provider-ingested shows identically", () => {
    // The rule keys on the calendar day, which both kinds of row carry.
    // Keying on a start time would not work: /shows/confirm stores UTC
    // midnight rather than a real instant.
    expect(isShowReviewable("2026-12-22T00:00:00.000Z", AFTERNOON)).toBe(true);
    expect(isShowReviewable("2026-12-22", AFTERNOON)).toBe(true);
  });
});

describe("isShowReviewable — fails closed", () => {
  it("refuses when the date is missing or unparseable", () => {
    expect(isShowReviewable(null, AFTERNOON)).toBe(false);
    expect(isShowReviewable(undefined, AFTERNOON)).toBe(false);
    expect(isShowReviewable("", AFTERNOON)).toBe(false);
    expect(isShowReviewable("not-a-date", AFTERNOON)).toBe(false);
  });
});

describe("the copy matches the server", () => {
  it("uses the agreed sentence", () => {
    expect(SHOW_IN_FUTURE_MESSAGE).toBe(
      "You can review this show on the day of the concert.",
    );
  });
});
