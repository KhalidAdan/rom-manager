import { OfflineError, RejectedError } from "../saves/cloud-api";

export async function downloadRom(gameId: number): Promise<Blob> {
  let response: Response;
  try {
    response = await fetch(`/api/games/${gameId}/rom`);
    if (response.ok) return await response.blob();
  } catch (error) {
    throw new OfflineError(String(error));
  }
  if (response.status >= 500) {
    throw new OfflineError(`Server answered ${response.status}`);
  }
  throw new RejectedError(response.status, "Couldn't fetch this game.");
}
