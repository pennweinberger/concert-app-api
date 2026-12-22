import { describe, it, expect } from "vitest";
import { ticketmasterSearchKey } from "./ticketmaster.js";

// The search handlers used to interpolate process.env.TICKETMASTER_API_KEY
// straight into the query string, so with no key configured they still made
// a real outbound call to Ticketmaster carrying `apikey=undefined`. This
// helper is what lets them decide BEFORE building a URL.

describe("ticketmasterSearchKey", () => {
  it("returns the key when one is configured", () => {
    expect(ticketmasterSearchKey({ TICKETMASTER_API_KEY: "abc123" })).toBe(
      "abc123",
    );
  });

  it("returns null when the variable is absent", () => {
    expect(ticketmasterSearchKey({})).toBeNull();
  });

  it("returns null for an empty string", () => {
    // This is the exact shape the local test harness uses: the variable is
    // PRESENT but blank, so a truthiness check on `in process.env` would
    // have missed it.
    expect(ticketmasterSearchKey({ TICKETMASTER_API_KEY: "" })).toBeNull();
  });

  it("returns null for whitespace only", () => {
    expect(ticketmasterSearchKey({ TICKETMASTER_API_KEY: "   " })).toBeNull();
  });

  it("does NOT consult TICKETMASTER_INGEST_ENABLED", () => {
    // That flag gates the ingestion cron. Conflating the two would kill
    // user-facing search every time ingestion is paused — which it is on
    // Preview, and has been in production during incidents.
    expect(
      ticketmasterSearchKey({
        TICKETMASTER_API_KEY: "abc123",
        TICKETMASTER_INGEST_ENABLED: "false",
      }),
    ).toBe("abc123");
    expect(
      ticketmasterSearchKey({ TICKETMASTER_INGEST_ENABLED: "true" }),
    ).toBeNull();
  });
});
