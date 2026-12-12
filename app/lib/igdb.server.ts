import {
  GAME_TYPE_BUNDLE,
  GAME_TYPE_EXPANDED_GAME,
  GAME_TYPE_MAIN_GAME,
  GAME_TYPE_MOD,
  GAME_TYPE_PORT,
  GAME_TYPE_REMAKE,
  MAX_UPLOAD_SIZE,
} from "@/lib/const";
import { z } from "zod";

let Picture = z.object({
  id: z.number(),
  url: z.string(),
});

let Cover = z.object({
  id: z.number(),
  alpha_channel: z.boolean(),
  animated: z.boolean(),
  game: z.number(),
  height: z.number(),
  image_id: z.string(),
  url: z.string(),
  width: z.number(),
  checksum: z.string(),
});

let Genres = z.object({
  id: z.number(),
  name: z.string(),
});

let Platforms = z.object({
  id: z.number(),
  name: z.string(),
});

let Game = z.object({
  id: z.number(),
  alternative_names: z
    .array(z.object({ id: z.number(), name: z.string() }))
    .optional(),
  artworks: z.array(Picture).optional(),
  cover: Cover.optional(),
  first_release_date: z.number().optional(),
  genres: z.array(Genres).optional(),
  name: z.string(),
  platforms: z.array(Platforms).optional(),
  screenshots: z.array(Picture).optional(),
  summary: z.string().optional(),
  total_rating: z.number().optional(),
});

type Game = z.infer<typeof Game>;

let GameMetaData = Game.pick({
  id: true,
  genres: true,
  summary: true,
  total_rating: true,
}).extend({
  title: z.string(),
  releaseDate: z.number().optional(),
  coverArt: z
    .instanceof(Uint8Array)
    .refine((buffer) => {
      return buffer.byteLength <= MAX_UPLOAD_SIZE;
    }, "Cover Art size must be less than 5MB")
    .optional(),
  backgroundImage: z
    .instanceof(Uint8Array)
    .refine((buffer) => {
      return buffer.byteLength <= MAX_UPLOAD_SIZE;
    }, "Background Image size must be less than 5MB")
    .optional(),
});

let NoGameMetadata = GameMetaData.partial();

export type GameMetaData = z.infer<typeof GameMetaData>;
export type NoGameMetadata = z.infer<typeof NoGameMetadata>;

export async function getIGDBAccessToken() {
  let tokenUrl = "https://id.twitch.tv/oauth2/token";
  let params = new URLSearchParams({
    client_id: process.env.TWITCH_CLIENT_ID,
    client_secret: process.env.TWITCH_SECRET,
    grant_type: "client_credentials",
  });

  try {
    let response = await fetch(`${tokenUrl}?${params.toString()}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
      },
    });

    if (!response.ok) {
      throw new Error(`Failed to get access token: ${response.statusText}`);
    }

    let data = await response.json();
    return data.access_token;
  } catch (error) {
    console.error("Error fetching Twitch access token:", error);
    throw error;
  }
}

// IGDB abbreviates the original Game Boy differently to everything else we
// support, so that one is matched by platform id.
const IGDB_PLATFORM_FILTERS: Record<string, string> = { GB: "platforms = 33" };

// What counts as the game itself, rather than a hack, an episode or a DLC.
// IGDB used to call this `category`. It emptied that field without removing
// it, so asking by it finds nothing and reports no error.
const OFFICIAL_GAME_TYPES = [
  GAME_TYPE_MAIN_GAME,
  GAME_TYPE_BUNDLE,
  GAME_TYPE_REMAKE,
  GAME_TYPE_EXPANDED_GAME,
  GAME_TYPE_PORT,
];

/** "Pokémon: Red" and "Pokemon Red" are the same name. */
function plain(name: string) {
  return name
    .normalize("NFD")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

/**
 * Looks for the game under its own name, then under its other names, then among
 * the fan-made ones. The later two only count when the name really fits: a hack
 * is often called after the game it changes, and IGDB will offer either for the
 * other.
 */
async function findGame(
  title: string,
  platform: string,
  headers: HeadersInit
): Promise<Game | null> {
  let onPlatform =
    IGDB_PLATFORM_FILTERS[platform] ?? `platforms.abbreviation = "${platform}"`;

  async function ask(
    { search, where = [] }: { search?: string; where?: string[] },
    gameTypes: number[]
  ) {
    let conditions = [
      ...where,
      onPlatform,
      `game_type = (${gameTypes.join(",")})`,
    ];
    let response = await fetch("https://api.igdb.com/v4/games", {
      method: "POST",
      headers,
      body: `fields id, name, alternative_names.name, summary, total_rating, platforms.name, cover.*, first_release_date, genres.name, artworks.url, screenshots.url;
${search ? `search "${search}";` : ""}
where ${conditions.join(" & ")};
limit 10;`,
    });
    if (!response.ok) {
      throw new Error(`IGDB couldn't answer (${response.status})`);
    }
    let answers: unknown[] = await response.json();
    return answers.flatMap((answer) => Game.safeParse(answer).data ?? []);
  }

  let search = title.replaceAll('"', "");
  let name = plain(title);

  // IGDB puts a sequel or a 2-in-1 cartridge ahead of the game itself often
  // enough ("Golden Sun" finds The Lost Age first), so the same name wins.
  let official = await ask({ search }, OFFICIAL_GAME_TYPES);
  if (official.length > 0) {
    return official.find((game) => plain(game.name) === name) ?? official[0];
  }

  // Its search doesn't look at other names, so this asks for each word. Keeps
  // the name we know it by: nobody looks for "Fuuin no Tsurugi".
  let words = title.match(/[\p{L}\p{N}]+/gu) ?? [];
  if (words.length > 0) {
    let where = words.map((word) => `alternative_names.name ~ *"${word}"*`);
    for (let game of await ask({ where }, OFFICIAL_GAME_TYPES)) {
      let known = game.alternative_names?.find(
        (other) => plain(other.name) === name
      );
      if (known) return { ...game, name: known.name };
    }
  }

  let mods = await ask({ search }, [GAME_TYPE_MOD]);
  return mods.find((mod) => name.includes(plain(mod.name))) ?? null;
}

async function fetchPicture(
  picture: { url: string } | undefined,
  size: string
) {
  if (!picture) return undefined;
  let response = await fetch("http:" + picture.url.replace("t_thumb", size));
  if (!response.ok) return undefined;
  return new Uint8Array(await response.arrayBuffer());
}

export async function fetchGameMetadata(
  clientId: string,
  accessToken: string,
  title: string,
  platform: string
): Promise<GameMetaData | NoGameMetadata> {
  let game = await findGame(title, platform, {
    Accept: "application/json",
    "Client-ID": clientId,
    Authorization: `Bearer ${accessToken}`,
  });
  if (!game) return { title };

  return {
    id: game.id,
    title: game.name,
    summary: game.summary,
    total_rating: game.total_rating,
    releaseDate: game.first_release_date,
    genres: game.genres,
    coverArt: await fetchPicture(game.cover, "t_cover_big"),
    // Most small games have no artwork, but nearly all have been photographed
    backgroundImage: await fetchPicture(
      game.artworks?.[0] ?? game.screenshots?.[0],
      "t_1080p"
    ),
  };
}
