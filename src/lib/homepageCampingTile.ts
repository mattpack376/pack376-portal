/**
 * The homepage "Camping Trips" tile (HomepageCampingTile in the schema): its
 * default wording and the one-trip-per-line text handling shared by the save
 * action and the public page. No server-only imports, so unit tests can load it.
 */

export type HomepageCampingTileValues = {
  badge: string;
  title: string;
  body: string;
  visible: boolean;
};

/** What the migration seeds — and what the homepage shows if the row is missing. */
export const DEFAULT_HOMEPAGE_CAMPING_TILE: Readonly<HomepageCampingTileValues> = Object.freeze({
  badge: "Camping Trips",
  title: "2026–2027 Campouts",
  body: "Camp Conron — Oct 9–12\nCamp Pouch — Mar 19–21\nCamp Alpine — May 7–9\nMemorial Day Camping — May 28–31",
  visible: true,
});

export const CAMPING_TILE_BADGE_MAX = 40;
export const CAMPING_TILE_TITLE_MAX = 80;
export const CAMPING_TILE_BODY_MAX = 1000;

/** Trip lines from raw textarea text: CRLF/CR → LF, each line trimmed, blank lines dropped. */
export function campingTileLines(raw: string | null | undefined): string[] {
  return String(raw ?? "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
}

/** The stored form of the trips box: clean lines joined with "\n" ("" when there are none). */
export function normalizeCampingTileBody(raw: string | null | undefined): string {
  return campingTileLines(raw).join("\n");
}
