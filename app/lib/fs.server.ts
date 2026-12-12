import { promises as fs } from "fs";
import { existsSync } from "node:fs";
import path from "path";
import { SUPPORTED_SYSTEMS_WITH_EXTENSIONS } from "./const";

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

function prettifyROMTitles(filePath: string): string {
  let fileName = path.basename(filePath, path.extname(filePath));
  if (!fileName) {
    throw new Error("Invalid file path");
  }
  // Remove file extension, remove any parentheses or their content, capitalize
  let title = fileName.replace(/\.[^/.]+$/, "");
  title = title.replace(/\(.*?\)|\[.*?\]/g, "").trim();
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

/** Null for a file that isn't a ROM of a system we play. */
export async function readRom(file: File): Promise<Rom | null> {
  let extension = path.extname(file.name).toLowerCase();
  let system = SUPPORTED_SYSTEMS_WITH_EXTENSIONS.find(
    (system) => system.extension === extension
  );
  if (!system) return null;
  return {
    title: prettifyROMTitles(file.name),
    fileName: path.basename(file.name),
    file: new Uint8Array(await file.arrayBuffer()),
    system,
  };
}
