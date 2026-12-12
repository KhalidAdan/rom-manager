import type { Device } from "@/lib/device";
import { createCloudApi } from "@/lib/saves/cloud-api";
import {
  saveKeyOf,
  type LocalSave,
  type LocalSaveStore,
} from "@/lib/saves/local-store";
import { SaveSync } from "@/lib/saves/save-sync";
import * as loansRoute from "@/routes/api.loans";
import * as savesRoute from "@/routes/api.games.$id.saves";
import * as sessionRoute from "@/routes/api.games.$id.session";
import * as revisionRoute from "@/routes/api.saves.$revisionId";
import { aRequestFrom, routeArgs } from "./factories";

type Handler = (args: never) => Promise<Response>;
type Route = { loader?: Handler; action?: Handler };

let routes: [RegExp, Route][] = [
  [/^\/api\/games\/(?<id>\d+)\/saves$/, savesRoute],
  [/^\/api\/games\/(?<id>\d+)\/session$/, sessionRoute],
  [/^\/api\/saves\/(?<revisionId>\d+)$/, revisionRoute],
  [/^\/api\/loans$/, loansRoute],
];

/** The browser's storage for one device, minus the browser. */
export function inMemorySaveStore(): LocalSaveStore {
  let saves = new Map<string, LocalSave>();
  return {
    get: async (key) => saves.get(saveKeyOf(key)) ?? null,
    update: async (key, change) => {
      let current = saves.get(saveKeyOf(key)) ?? null;
      let changed = change(current);
      if (changed) saves.set(saveKeyOf(key), changed);
      return changed ?? current;
    },
    dirty: async (userId) =>
      [...saves.values()].filter(
        (save) => save.userId === userId && save.dirty
      ),
  };
}

/**
 * A browser signed in as `userId`, talking to the real routes and database
 * with no network in between. Flip `network.online` to unplug it, or
 * `network.losesReplies` to have the server act but the answer never arrive.
 */
export function aDevice(userId: number, name: string) {
  let device: Device = { id: name, name };
  let network = {
    online: true,
    losesReplies: false,
    /** Happens after the server has acted, before this device hears back. */
    beforeReply: null as (() => Promise<unknown>) | null,
  };
  let store = inMemorySaveStore();

  let cloud = createCloudApi(device, async (url, init) => {
    if (!network.online) throw new TypeError("Failed to fetch");
    let request = await aRequestFrom(userId, url, {
      method: init.method,
      body: init.body,
    });
    let { pathname } = new URL(request.url);
    for (let [pattern, route] of routes) {
      let match = pattern.exec(pathname);
      let handler = request.method === "GET" ? route.loader : route.action;
      if (!match || !handler) continue;
      let response = await handler(
        routeArgs(request, { ...match.groups } as Record<string, string>)
      );
      await network.beforeReply?.();
      if (network.losesReplies) throw new TypeError("Failed to fetch");
      return response;
    }
    throw new Error(`No route for ${request.method} ${pathname}`);
  });

  return {
    network,
    store,
    cloud,
    /** Open the game, as the player page does on every launch. */
    launch: (gameId: number, core = "mgba") =>
      new SaveSync({ userId, gameId, core, store, cloud }),
  };
}
