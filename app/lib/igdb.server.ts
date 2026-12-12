import {
  GAME_TYPE_BUNDLE,
  GAME_TYPE_EXPANDED_GAME,
  GAME_TYPE_MAIN_GAME,
  GAME_TYPE_PORT,
  GAME_TYPE_REMAKE,
  MAX_UPLOAD_SIZE,
} from "@/lib/const";
import { z } from "zod";

let Artwork = z.object({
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
  artworks: z.array(Artwork).optional(),
  cover: Cover.optional(),
  first_release_date: z.number().optional(),
  genres: z.array(Genres).optional(),
  name: z.string(),
  platforms: z.array(Platforms).optional(),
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
const IGDB_GAME_TYPES = [
  GAME_TYPE_MAIN_GAME,
  GAME_TYPE_BUNDLE,
  GAME_TYPE_REMAKE,
  GAME_TYPE_EXPANDED_GAME,
  GAME_TYPE_PORT,
].join(",");

/**
 * IGDB puts a sequel or a 2-in-1 cartridge ahead of the game itself often
 * enough ("Golden Sun" finds The Lost Age first), so the same name wins.
 */
function closestTo(title: string, games: { name: string }[]) {
  return games.find(({ name }) => plain(name) === plain(title)) ?? games[0];
}

/** "Pokémon: Red" and "Pokemon Red" are the same name. */
function plain(name: string) {
  return name
    .normalize("NFD")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

export async function fetchGameMetadata(
  clientId: string,
  accessToken: string,
  searchQuery: string,
  platform: string
): Promise<GameMetaData | NoGameMetadata> {
  let response = await fetch("https://api.igdb.com/v4/games", {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Client-ID": clientId,
      Authorization: `Bearer ${accessToken}`,
    },
    body: `fields id, name, summary, total_rating, platforms.name, cover.*, first_release_date, genres.name, artworks.url;
search "${searchQuery.replaceAll('"', "")}";
where ${IGDB_PLATFORM_FILTERS[platform] ?? `platforms.abbreviation = "${platform}"`} & game_type = (${IGDB_GAME_TYPES});
limit 10;`,
  });
  if (!response.ok) {
    throw new Error(`IGDB couldn't answer (${response.status})`);
  }

  let result = Game.safeParse(
    closestTo(searchQuery, await response.json())
  );
  if (result.success === false) {
    return {
      id: undefined,
      title: searchQuery ?? undefined,
      summary: undefined,
      releaseDate: undefined,
      genres: undefined,
      coverArt: undefined,
      backgroundImage: undefined,
    };
  }

  let game: Game = result.data;
  let coverImage: Blob | undefined;
  let backgroundImage: Blob | undefined;

  if (game.cover) {
    let coverResponse = await fetch(
      "http:" + game.cover.url.replace("t_thumb", "t_cover_big")
    );
    if (coverResponse.ok) {
      coverImage = await coverResponse.blob();
    }
  }

  if (game.artworks && game.artworks.length > 0) {
    let artworkResponse = await fetch(
      "http:" + game.artworks[0].url.replace("t_thumb", "t_1080p")
    );
    if (artworkResponse.ok) {
      backgroundImage = await artworkResponse.blob();
    }
  }
  return {
    id: game.id ?? undefined,
    title: game.name ?? undefined,
    summary: game.summary ?? undefined,
    total_rating: game.total_rating ?? undefined,
    releaseDate: game.first_release_date ?? undefined,
    genres: game.genres ?? undefined,
    coverArt: coverImage
      ? new Uint8Array(await coverImage.arrayBuffer())
      : undefined,
    backgroundImage: backgroundImage
      ? new Uint8Array(await backgroundImage.arrayBuffer())
      : undefined,
  };
}
