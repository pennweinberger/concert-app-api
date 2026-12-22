"use client";

import Link from "next/link";
import { formatShowDate } from "../lib/dateFormat";

// One show in an artist page's Upcoming / Past list.
//
// Structurally AttendedItem's sibling, deliberately NOT a reuse of it:
// that component leads with the artist headline and carries an
// "Attended" state plus an owner-only action, none of which is true
// here. Generalising it would have meant touching the profile page for
// no gain, so this mirrors its rhythm instead of sharing its code.
//
// The information hierarchy is inverted on purpose. On an artist page
// the artist is already the <h1>, so the venue and date are what the
// reader actually needs; leading with the name again would be noise.
//
// The whole row links to the show and nothing else. There is no
// "write a review" action here, which is a deliberate structural
// choice: review eligibility is decided by POST /reviews, and putting
// a date-dependent CTA on a date-bucketed list is exactly how a
// presentation rule leaks into an eligibility rule. The show page
// already owns that flow.

export type ArtistShowItemData = {
  id: string;
  localDate: string;
  venue?: { name: string; city: string };
};

export default function ArtistShowItem({
  show,
}: {
  show: ArtistShowItemData;
}) {
  return (
    <article>
      <h3
        style={{
          margin: 0,
          fontSize: "clamp(18px, 2vw, 21px)",
          fontWeight: 650,
          letterSpacing: "-0.02em",
          lineHeight: 1.2,
        }}
      >
        <Link href={`/show/${show.id}`} className="link-quiet">
          {show.venue?.name ?? "Show"}
        </Link>
      </h3>
      <div
        className="meta"
        style={{ marginTop: "4px", fontSize: "14.5px" }}
      >
        {show.venue?.city ? `${show.venue.city} · ` : ""}
        {formatShowDate(show.localDate, { alwaysYear: true })}
      </div>
    </article>
  );
}
