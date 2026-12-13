import { promises as fs } from "fs";
import { existsSync } from "node:fs";
import path from "path";
import { systemOfFile } from "./systems";

export function bufferToStringIfExists(
  file: Uint8Array | null
): undefined | string {
  if (!file) return undefined;
  return file ? Buffer.from(file).toString("base64") : undefined;
}

export async function validateFolder(romFolderLocation: string) {
  return existsSync(romFolderLocation);
}

export async function getFilesRecursively(dir: string): Promise<string[]> {
  let dirents = await fs.readdir(dir, { withFileTypes: true });
  let files = await Promise.all(
    dirents.map((dirent) => {
      let res = path.resolve(dir, dirent.name);
      return dirent.isDirectory() ? getFilesRecursively(res) : res;
    })
  );
  return files.flat();
}

export function prettifyROMTitles(filePath: string): string {
  let fileName = path.basename(filePath, path.extname(filePath));
  if (!fileName) {
    throw new Error("Invalid file path");
  }
  // Remove any parentheses and their content, and capitalize
  let title = fileName.replace(/\(.*?\)|\[.*?\]/g, "").trim();
  title = title.replace(
    /\w\S*/g,
    (txt) => txt.charAt(0).toUpperCase() + txt.substr(1).toLowerCase()
  );
  title = title.replace(" - ", " ");

  return title;
}

export type Rom = {
  title: string;
  fileName: string;
  file: Uint8Array<ArrayBuffer>;
  system: { title: string; extension: string };
};

/** Null for a file that isn't a cartridge of a system we play. Discs arrive at /api/discs. */
export async function readRom(file: File): Promise<Rom | null> {
  let extension = path.extname(file.name).toLowerCase();
  let system = systemOfFile(file.name);
  if (!system || system.isOnDisc) return null;
  return {
    title: prettifyROMTitles(file.name),
    fileName: path.basename(file.name),
    file: new Uint8Array(await file.arrayBuffer()),
    system: { title: system.title, extension },
  };
}
