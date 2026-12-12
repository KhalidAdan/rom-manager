import { requireApiUser } from "@/lib/auth/auth.server";
import { prisma } from "@/lib/prisma.server";
import { LoaderFunctionArgs } from "react-router";

function contentType(image: Uint8Array) {
  if (image[0] === 0x89 && image[1] === 0x50) return "image/png";
  // "RIFF....WEBP"
  if (image[0] === 0x52 && image[8] === 0x57) return "image/webp";
  if (image[0] === 0x47 && image[1] === 0x49) return "image/gif";
  return "image/jpeg";
}

export async function loader({ request, params }: LoaderFunctionArgs) {
  await requireApiUser(request);
  let column =
    params.kind === "background"
      ? ("backgroundImage" as const)
      : ("coverArt" as const);
  let game = await prisma.game.findUnique({
    where: { id: Number(params.id) || 0 },
    select: { coverArt: true, backgroundImage: true },
  });
  let image = game?.[column];
  if (!image) return new Response("Not found", { status: 404 });

  return new Response(image, {
    headers: {
      "Content-Type": contentType(image),
      // uploads are admin-only, but never let one be sniffed into HTML
      "X-Content-Type-Options": "nosniff",
      // art URLs are versioned, see artUrl()
      "Cache-Control": "private, max-age=31536000, immutable",
    },
  });
}
