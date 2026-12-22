import { describe, it, expect } from "vitest";
import {
  BOWERY_NYC_ALLOWLIST,
  BOWERY_NYC_ALLOWLIST_IDS,
} from "./boweryVenues.js";

// The allowlist is a deliberate, hand-curated gate: everything else in
// the AEG feed is skipped. These tests pin that it stays deliberate —
// a venue appearing here by accident would start ingesting events into
// a venue nobody has quality-checked.

const KNOCKDOWN_FEED_ID = "126624";

describe("BOWERY_NYC_ALLOWLIST", () => {
  it("includes Knockdown Center by its feed venueId", () => {
    expect(BOWERY_NYC_ALLOWLIST_IDS.has(KNOCKDOWN_FEED_ID)).toBe(true);
    const entry = BOWERY_NYC_ALLOWLIST.find(
      (v) => v.venueId === KNOCKDOWN_FEED_ID,
    );
    expect(entry?.title).toBe("Knockdown Center");
  });

  it("still contains the seven venues that predate it", () => {
    // Named explicitly rather than counted, so dropping one to make a
    // count line up is not an option.
    for (const id of [
      "124944", // Forest Hills Stadium
      "125705", // Terminal 5
      "101385", // Webster Hall
      "128735", // Racket
      "125933", // Music Hall of Williamsburg
      "126144", // Brooklyn Steel
      "129142", // Under the K Bridge Park
    ]) {
      expect(BOWERY_NYC_ALLOWLIST_IDS.has(id)).toBe(true);
    }
    expect(BOWERY_NYC_ALLOWLIST).toHaveLength(8);
  });

  it("does not match on venue TITLE", () => {
    // venueId is the primary key for venue identity in the feed; title is
    // documentation. A feed that renamed a venue must not silently drop
    // out, and one that reused a title must not silently slip in.
    expect(BOWERY_NYC_ALLOWLIST_IDS.has("Knockdown Center")).toBe(false);
  });

  it("has no duplicate venueIds", () => {
    const ids = BOWERY_NYC_ALLOWLIST.map((v) => v.venueId);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("keeps a per-venue feed id only where the regional feed is not canonical", () => {
    // Forest Hills is multi-promoter and needs the supplement; adding one
    // elsewhere costs an HTTP round trip per cron run for nothing.
    const withPerVenue = BOWERY_NYC_ALLOWLIST.filter((v) => v.perVenueFeedId);
    expect(withPerVenue.map((v) => v.title)).toEqual(["Forest Hills Stadium"]);
  });
});
