import type { Bytes } from "@/lib/player/types";
import { cn } from "@/lib/utils";
import { useEffect, useState } from "react";

type SavePictureProps = {
  /** A picture on this device. */
  image?: Bytes | null;
  /** Or one the cloud has. */
  revisionId?: number | null;
  alt: string;
  className?: string;
};

/** The moment a save was made, or a quiet blank when nobody took a picture. */
export function SavePicture({
  image,
  revisionId,
  alt,
  className,
}: SavePictureProps) {
  let [localUrl, setLocalUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!image) return;
    let url = URL.createObjectURL(new Blob([image], { type: "image/png" }));
    setLocalUrl(url);
    return () => {
      URL.revokeObjectURL(url);
      setLocalUrl(null);
    };
  }, [image]);

  let src =
    localUrl ??
    (revisionId ? `/api/saves/${revisionId}?part=screenshot` : null);
  let frame = cn("aspect-3/2 w-full rounded-md bg-white/5", className);
  return src ? (
    <img
      src={src}
      alt={alt}
      className={cn(frame, "object-cover [image-rendering:pixelated]")}
    />
  ) : (
    <div className={frame} />
  );
}
