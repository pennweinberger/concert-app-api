"use client";

import { useState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { getToken, authHeaders } from "../lib/auth";
import { formatShowDate } from "../lib/dateFormat";

const API_BASE =
  process.env.NEXT_PUBLIC_API_BASE || "http://localhost:3001";

// Unified show search: hits our DB AND Ticketmaster in parallel, merges
// + dedupes + ranks client-side, presents as one mixed list. The user
// should not be aware which row came from which source — that detail
// only matters at click time (DB rows navigate; Ticketmaster rows
// promote via /shows/confirm and then navigate).

type DbItem = {
  source: "db";
  id: string;
  artistName: string;
  venueName: string;
  city: string;
  localDate: string;
  reviewCount: number;
  attendanceCount: number;
};

type TmItem = {
  source: "ticketmaster";
  externalId: string;
  artistName: string;
  // Stable Ticketmaster ids carried forward to /shows/confirm so it
  // can resolve to a canonical Artist/Venue regardless of which
  // spelling variant TM returned for this event.
  artistTicketmasterId: string | null;
  venueName: string;
  venueTicketmasterId: string | null;
  city: string;
  localDate: string;
};

type MergedItem = DbItem | TmItem;

// Artists come from our own table only (/artists). There is no
// Ticketmaster equivalent: a TM artist we have never ingested has no
// Afterset page to navigate to, so offering the row would dead-end.
type ArtistItem = {
  id: string;
  name: string;
};

const DAY_MS = 86_400_000;
const MIN_QUERY_CHARS = 2;
const DEBOUNCE_MS = 250;
const MAX_DISPLAY = 12;
// Artists sit ABOVE shows, so this cap is what keeps show rows above the
// fold — particularly on a phone, where the dropdown shares the viewport
// with the keyboard.
const MAX_ARTISTS = 3;

function dateOnly(s: string): string {
  return (s ?? "").slice(0, 10);
}

function normalize(s: string | undefined | null): string {
  return (s ?? "").toLowerCase().replace(/\s+/g, " ").trim();
}

function dedupeKey(item: MergedItem): string {
  return [
    normalize(item.artistName),
    normalize(item.venueName),
    dateOnly(item.localDate),
  ].join("|");
}

// Recency tier (user-spec ranking):
//   1: past 30 days
//   2: next 7 days
//   3: other past (>30 days ago)
//   4: future beyond 7 days
function rankTier(localDate: Date, now: Date): number {
  const days = (localDate.getTime() - now.getTime()) / DAY_MS;
  if (days <= 0 && days >= -30) return 1;
  if (days > 0 && days <= 7) return 2;
  if (days < -30) return 3;
  return 4;
}

// Within-tier secondary key. For tiers 1+3 (past), more recent wins,
// so we return -ms (smaller value sorts first → bigger ms = closer to
// now). For tiers 2+4 (future), soonest wins, so we return +ms.
function rankWithin(tier: number, localDate: Date): number {
  const ms = localDate.getTime();
  return tier === 1 || tier === 3 ? -ms : ms;
}

function rankAndSort(items: MergedItem[]): MergedItem[] {
  const now = new Date();
  return items
    .map((item) => {
      const ld = new Date(item.localDate);
      const tier = rankTier(ld, now);
      return { item, tier, within: rankWithin(tier, ld) };
    })
    .sort((a, b) => {
      if (a.tier !== b.tier) return a.tier - b.tier;
      return a.within - b.within;
    })
    .map((x) => x.item);
}

export default function ShowSearch({
  variant = "page",
}: {
  /** "header" = compact field in the masthead; "page" = full-size field
   *  rendered in page content (the feed on mobile). */
  variant?: "header" | "page";
}) {
  const compact = variant === "header";
  const router = useRouter();
  const [q, setQ] = useState("");
  const [results, setResults] = useState<MergedItem[]>([]);
  const [artists, setArtists] = useState<ArtistItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const [promotingKey, setPromotingKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  // Monotonic id for the in-flight search. Debouncing alone does NOT
  // prevent a stale overwrite: once a request is away it cannot be
  // recalled, so a slow response for "lcd" can land after a fast one for
  // "lcd soundsystem" and replace correct results with outdated ones.
  // Every handler below checks it still owns the latest id before
  // touching state.
  const requestIdRef = useRef(0);

  // Debounced parallel fetch + merge + dedupe + rank.
  useEffect(() => {
    const trimmed = q.trim();
    if (debounceRef.current) clearTimeout(debounceRef.current);
    // Claim a new id on EVERY keystroke, including the early return
    // below — otherwise clearing the box back under the minimum length
    // would leave an in-flight response free to repopulate it.
    const requestId = ++requestIdRef.current;
    if (trimmed.length < MIN_QUERY_CHARS) {
      setResults([]);
      setArtists([]);
      setLoading(false);
      setError(null);
      return;
    }
    setLoading(true);
    debounceRef.current = setTimeout(async () => {
      try {
        // Artists are an ADDITION to this box, so they must never be able
        // to take show search down with them. The other two share one
        // try/catch, where a connection-level failure of either aborts
        // the lot — adding a third fetch to that pact would have given
        // show search a new way to break for a feature it does not need.
        // This one absorbs its own failures and degrades to "no artist
        // section", which is also what makes the backend independently
        // rollback-safe: a removed /artists route just 404s to here.
        const artistsPromise: Promise<{ items?: unknown[] }> = fetch(
          `${API_BASE}/artists?q=${encodeURIComponent(trimmed)}&limit=${MAX_ARTISTS}`,
        )
          .then((r) => (r.ok ? r.json() : { items: [] }))
          .catch(() => ({ items: [] }));

        const [dbRes, tmRes, artistData] = await Promise.all([
          fetch(
            `${API_BASE}/shows?q=${encodeURIComponent(trimmed)}&limit=20`,
          ),
          fetch(
            `${API_BASE}/shows/search?q=${encodeURIComponent(trimmed)}`,
          ),
          artistsPromise,
        ]);
        // A newer keystroke has already superseded this request.
        if (requestId !== requestIdRef.current) return;
        const dbData = dbRes.ok ? await dbRes.json() : { items: [] };
        const tmData = tmRes.ok ? await tmRes.json() : { items: [] };

        const dbItems: DbItem[] = (dbData.items ?? []).map((i: any) => ({
          source: "db",
          id: i.id,
          artistName: i.artist?.name ?? "",
          venueName: i.venue?.name ?? "",
          city: i.venue?.city ?? "",
          localDate: i.localDate ?? "",
          reviewCount: i.reviewCount ?? 0,
          attendanceCount: i.attendanceCount ?? 0,
        }));
        const tmItems: TmItem[] = (tmData.items ?? [])
          .filter(
            (i: any) =>
              typeof i.artist === "string" &&
              typeof i.venue === "string" &&
              typeof i.localDate === "string",
          )
          .map((i: any) => ({
            source: "ticketmaster" as const,
            externalId: i.providerEventId,
            artistName: i.artist,
            artistTicketmasterId: i.artistTicketmasterId ?? null,
            venueName: i.venue,
            venueTicketmasterId: i.venueTicketmasterId ?? null,
            city: i.city ?? "",
            localDate: i.localDate,
          }));

        const artistItems: ArtistItem[] = (artistData.items ?? [])
          .filter(
            (a: any) => typeof a?.id === "string" && typeof a?.name === "string",
          )
          .slice(0, MAX_ARTISTS)
          .map((a: any) => ({ id: a.id, name: a.name }));

        const dbKeys = new Set(dbItems.map(dedupeKey));
        const filteredTm = tmItems.filter((t) => !dbKeys.has(dedupeKey(t)));
        const merged = rankAndSort([...dbItems, ...filteredTm]).slice(
          0,
          MAX_DISPLAY,
        );
        // Re-checked after the awaits above: json() is itself async, so
        // a newer request can land between the fetch and this point.
        if (requestId !== requestIdRef.current) return;
        setResults(merged);
        setArtists(artistItems);
        setError(null);
      } catch {
        if (requestId !== requestIdRef.current) return;
        setError("Could not search.");
        setResults([]);
        setArtists([]);
      } finally {
        if (requestId === requestIdRef.current) setLoading(false);
      }
    }, DEBOUNCE_MS);
  }, [q]);

  // Close on outside click.
  useEffect(() => {
    function onDocClick(e: MouseEvent) {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

  // Close on Escape.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  function onArtistClick(a: ArtistItem) {
    // Straight navigation. Unlike a Ticketmaster show row there is
    // nothing to promote first — every artist returned by /artists is
    // already canonical and already has an in-market show, which is why
    // the endpoint excludes artists that do not.
    router.push(`/artist/${a.id}`);
    setOpen(false);
  }

  async function onItemClick(item: MergedItem) {
    if (item.source === "db") {
      router.push(`/show/${item.id}`);
      setOpen(false);
      return;
    }
    // Ticketmaster row — gate on auth, then promote via /shows/confirm.
    const token = getToken();
    if (!token) {
      router.push(`/signin?next=${encodeURIComponent("/")}`);
      return;
    }
    setPromotingKey(item.externalId);
    setError(null);
    try {
      const res = await fetch(`${API_BASE}/shows/confirm`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...authHeaders(),
        },
        body: JSON.stringify({
          artist: item.artistName,
          venue: item.venueName,
          city: item.city,
          localDate: dateOnly(item.localDate),
          artistTicketmasterId: item.artistTicketmasterId,
          venueTicketmasterId: item.venueTicketmasterId,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.showId) {
        setError("Could not open this show.");
        return;
      }
      router.push(`/show/${data.showId}`);
      setOpen(false);
    } catch {
      setError("Network error.");
    } finally {
      setPromotingKey(null);
    }
  }

  const showDropdown = open && q.trim().length >= MIN_QUERY_CHARS;

  return (
    <div ref={containerRef} style={{ position: "relative", width: "100%" }}>
      <span
        aria-hidden="true"
        style={{
          position: "absolute",
          left: compact ? 13 : 16,
          top: "50%",
          transform: "translateY(-50%)",
          color: "var(--muted)",
          pointerEvents: "none",
          display: "inline-flex",
        }}
      >
        <svg
          width={compact ? 16 : 18}
          height={compact ? 16 : 18}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <circle cx="11" cy="11" r="7" />
          <path d="M20 20l-3.5-3.5" />
        </svg>
      </span>
      <input
        type="search"
        aria-label="Search artists and shows"
        className="input"
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        placeholder="Search artists and shows"
        autoComplete="off"
        spellCheck={false}
        style={
          compact
            ? { height: 40, paddingLeft: 38, fontSize: 14.5, borderRadius: 12 }
            : { height: 48, paddingLeft: 44 }
        }
      />

      {showDropdown && (
        <div
          className="menu"
          style={{
            top: "calc(100% + 8px)",
            left: 0,
            right: 0,
            maxHeight: "480px",
            overflowY: "auto",
            padding: 6,
          }}
        >
          {loading && results.length === 0 && artists.length === 0 && (
            <div
              style={{ padding: "14px 12px", color: "var(--muted)", fontSize: "14px" }}
            >
              Searching…
            </div>
          )}

          {!loading && results.length === 0 && artists.length === 0 && (
            <div style={{ padding: "14px 12px", fontSize: "14.5px" }}>
              Nothing matching &ldquo;{q.trim()}&rdquo; yet.
              <div
                style={{
                  marginTop: 6,
                  color: "var(--muted)",
                  fontSize: "13.5px",
                }}
              >
                If you attended this show,{" "}
                <a href="/review/new" className="link">
                  write a review
                </a>{" "}
                to add it.
              </div>
            </div>
          )}

          {/* Artists first, capped at MAX_ARTISTS. They are navigational —
              you already know who you want — whereas show rows are the
              action. Section labels only appear when artists are present,
              so with no artist match the list looks exactly as it did
              before this feature. Labels are plain divs, so they are not
              focusable and Tab still moves artist → show in visual order. */}
          {artists.length > 0 && (
            <>
              <div
                role="presentation"
                style={{
                  padding: "8px 12px 4px",
                  color: "var(--muted)",
                  fontSize: "11.5px",
                  fontWeight: 600,
                  letterSpacing: "0.06em",
                  textTransform: "uppercase",
                }}
              >
                Artists
              </div>
              {artists.map((a) => (
                <button
                  key={`artist_${a.id}`}
                  onClick={() => onArtistClick(a)}
                  className="menu-item"
                  // An artist row is a single line, so .menu-item's 10px
                  // padding leaves it at 43px — one pixel under the 44px
                  // minimum touch target. Show rows are two lines and
                  // clear it comfortably; these need the floor stated.
                  style={{
                    cursor: "pointer",
                    minHeight: 44,
                    display: "flex",
                    alignItems: "center",
                  }}
                >
                  <div
                    style={{
                      fontWeight: 600,
                      fontSize: "15px",
                      letterSpacing: "-0.01em",
                    }}
                  >
                    {a.name}
                  </div>
                </button>
              ))}
              {results.length > 0 && (
                <div
                  role="presentation"
                  style={{
                    padding: "10px 12px 4px",
                    color: "var(--muted)",
                    fontSize: "11.5px",
                    fontWeight: 600,
                    letterSpacing: "0.06em",
                    textTransform: "uppercase",
                  }}
                >
                  Shows
                </div>
              )}
            </>
          )}

          {results.map((item) => {
            const isPromoting =
              item.source === "ticketmaster" &&
              promotingKey === item.externalId;
            const dateLabel = formatShowDate(item.localDate, {
              alwaysYear: true,
            });
            const key =
              item.source === "db"
                ? `db_${item.id}`
                : `tm_${item.externalId}`;
            return (
              <button
                key={key}
                onClick={() => onItemClick(item)}
                disabled={isPromoting}
                className="menu-item"
                style={{ cursor: isPromoting ? "wait" : "pointer" }}
              >
                <div
                  style={{
                    fontWeight: 600,
                    fontSize: "15px",
                    letterSpacing: "-0.01em",
                    marginBottom: 2,
                  }}
                >
                  {item.artistName}
                </div>
                <div style={{ color: "var(--muted)", fontSize: "13.5px", fontWeight: 400 }}>
                  {item.venueName}
                  {item.city ? ` · ${item.city}` : ""}
                  {" · "}
                  {dateLabel}
                </div>
                {item.source === "db" &&
                  (item.reviewCount > 0 || item.attendanceCount > 0) && (
                    <div
                      style={{
                        color: "var(--muted)",
                        fontSize: "12.5px",
                        fontWeight: 400,
                        marginTop: 4,
                      }}
                    >
                      {item.reviewCount > 0 &&
                        `${item.reviewCount} ${item.reviewCount === 1 ? "review" : "reviews"}`}
                      {item.reviewCount > 0 && item.attendanceCount > 0 && " · "}
                      {item.attendanceCount > 0 && `${item.attendanceCount} attended`}
                    </div>
                  )}
                {isPromoting && (
                  <div
                    style={{
                      color: "var(--muted)",
                      fontSize: "12.5px",
                      fontWeight: 400,
                      marginTop: 4,
                    }}
                  >
                    Opening…
                  </div>
                )}
              </button>
            );
          })}

          {error && (
            <div
              className="notice notice-error"
              style={{ margin: 6, fontSize: "13.5px" }}
            >
              {error}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
