import { vi } from "vitest";

type Entry = {
  name: string;
  /** IGDB's abbreviation, or 33 for the original Game Boy. */
  platform: string;
  gameType?: number;
  genres?: string[];
  rating?: number;
};

/**
 * Stands in for Twitch's sign-in, IGDB and its pictures, by taking over fetch.
 * Answers as the real ones did on 2026-12-12, including what IGDB does when
 * asked about `category`: it finds nothing, and says nothing is wrong.
 */
export function fakeIgdb(entries: Entry[]) {
  let igdb = {
    /** Refuse to sign the server in, as Twitch does with a wrong secret. */
    refusesSignIn: false,
    /** Names whose search fails. */
    breaksOn: new Set<string>(),
    /** Every name searched for, in order. */
    searches: [] as string[],
  };

  vi.stubGlobal("fetch", async (url: string | URL, init?: RequestInit) => {
    let { hostname } = new URL(url);
    if (hostname === "id.twitch.tv") {
      return igdb.refusesSignIn
        ? Response.json({ message: "invalid client secret" }, { status: 403 })
        : Response.json({ access_token: "a token" });
    }
    if (hostname === "images.igdb.com") {
      return new Response(Uint8Array.from([0xff, 0xd8, 0xff]));
    }

    let query = String(init?.body);
    let name = /search "([^"]*)"/.exec(query)?.[1] ?? "";
    igdb.searches.push(name);
    if (igdb.breaksOn.has(name)) return new Response(null, { status: 500 });
    if (/\bcategory\s*=/.test(query)) return Response.json([]);

    let types = /game_type = \(([\d,]+)\)/.exec(query)?.[1].split(",") ?? [];
    let found = entries.filter(
      ({ platform, gameType = 0, ...entry }) =>
        entry.name.toLowerCase().includes(name.toLowerCase()) &&
        types.includes(String(gameType)) &&
        (query.includes(`platforms.abbreviation = "${platform}"`) ||
          query.includes(`platforms = ${platform} `))
    );
    let limit = Number(/limit (\d+)/.exec(query)?.[1] ?? 10);
    return Response.json(found.slice(0, limit).map(describeEntry));
  });

  return igdb;
}

function describeEntry({ name, genres = [], rating }: Entry, id: number) {
  return {
    id: id + 1000,
    name,
    summary: `All about ${name}`,
    first_release_date: 1000080000,
    genres: genres.map((name, id) => ({ id, name })),
    total_rating: rating,
    cover: {
      id: 1,
      alpha_channel: false,
      animated: false,
      game: id + 1000,
      height: 801,
      image_id: "co3w49",
      url: "//images.igdb.com/igdb/image/upload/t_thumb/co3w49.jpg",
      width: 600,
      checksum: "a checksum",
    },
  };
}
