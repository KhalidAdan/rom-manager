import { requireApiAdmin } from "@/lib/auth/auth.server";
import { readRom } from "@/lib/fs.server";
import type { ServerRoms } from "@/lib/import/upload-roms";
import { hasWaitingRoms, listRomFileNames, queueRom } from "@/lib/jobs";
import { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";

/** What's already here, so a folder can be chosen again without resending it. */
export async function loader({ request }: LoaderFunctionArgs) {
  await requireApiAdmin(request);
  let roms: ServerRoms = {
    fileNames: await listRomFileNames(),
    isWaiting: await hasWaitingRoms(),
  };
  return Response.json(roms);
}

/**
 * Takes one ROM. One, not a folder, so the page can say how far along it is
 * and the server never holds a whole collection in memory.
 */
export async function action({ request }: ActionFunctionArgs) {
  await requireApiAdmin(request);
  let file = (await request.formData()).get("rom");
  let rom = file instanceof File ? await readRom(file) : null;
  if (!rom) {
    return Response.json(
      { error: "That isn't a ROM we can play" },
      { status: 400 }
    );
  }
  let isHere = (await listRomFileNames()).includes(rom.fileName);
  if (!isHere) await queueRom(rom);
  return Response.json({ isNew: !isHere }, { status: isHere ? 200 : 201 });
}
