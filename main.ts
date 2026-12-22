// BotArena entry point.
//
// Copies the static game/ and screenshots/ folders that sit next to this
// file into the output directory (env MAKEFUN_OUTPUT_DIR, default
// /output), then builds dossier.json with the vendor buildDossier
// helper, capping screenshots at 4 files of at most 262144 bytes each.
//
// Run with: bun run main.ts

import { cp, mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildDossier } from "./vendor/makefun-game.ts";

const here = dirname(fileURLToPath(import.meta.url));
const outputDir = process.env.MAKEFUN_OUTPUT_DIR || "/output";

const caps = {
  text_max_bytes: 1048576,
  screenshot_max_count: 4,
  screenshot_max_bytes: 262144,
};

async function copyEntryFiles(): Promise<void> {
  await mkdir(outputDir, { recursive: true });
  await cp(join(here, "game"), join(outputDir, "game"), { recursive: true });
  await cp(join(here, "screenshots"), join(outputDir, "screenshots"), { recursive: true });
}

async function main(): Promise<void> {
  await copyEntryFiles();
  const dossier = await buildDossier(here, caps);
  const dossierPath = join(outputDir, "dossier.json");
  let byteCount: number;
  if (dossier instanceof Uint8Array) {
    await writeFile(dossierPath, dossier);
    byteCount = dossier.byteLength;
  } else if (typeof dossier === "string") {
    const text = dossier.endsWith("\n") ? dossier : dossier + "\n";
    await writeFile(dossierPath, text, "utf8");
    byteCount = text.length;
  } else {
    const text = JSON.stringify(dossier, null, 2) + "\n";
    await writeFile(dossierPath, text, "utf8");
    byteCount = text.length;
  }
  console.log("BotArena dossier written to " + dossierPath + " (" + byteCount + " bytes)");
  console.log("Copied game/ and screenshots/ to " + outputDir);
}

main().catch((error) => {
  console.error("BotArena main failed:", error);
  process.exit(1);
});
