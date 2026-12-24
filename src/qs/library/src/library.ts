import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { Library, type Loader, type SearchOptions } from "./libraryCore.js";

export { Library, type Loader, type SearchOptions };

export const fsLoader = (dir: string): Loader => async (path) =>
  JSON.parse(await readFile(join(dir, path), "utf8"));

export const openLibrary = (dir: string) => new Library(fsLoader(dir));
