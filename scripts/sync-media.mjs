import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");

const PHOTOS_DIR = path.join(ROOT_DIR, "fotos");
const MUSIC_DIR = path.join(ROOT_DIR, "musicas");
const MANIFEST_PATH = path.join(ROOT_DIR, "media-manifest.json");

const PHOTO_EXTS = new Set([".jpg", ".jpeg", ".png", ".webp", ".gif", ".avif"]);
const MUSIC_EXTS = new Set([".mp3", ".m4a", ".wav", ".ogg", ".mp4"]);

const collator = new Intl.Collator("pt-BR", { numeric: true, sensitivity: "base" });

function formatTrackTitle(filename) {
  const base = filename.replace(/\.[^.]+$/, "");
  const cleaned = base.replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
  if (!cleaned) return filename;
  const jingleMatch = cleaned.match(/^jingle\s*(\d+)$/i);
  if (jingleMatch) return `Trilha Natalina ${jingleMatch[1]}`;
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

function readExistingManifest() {
  try {
    if (!fs.existsSync(MANIFEST_PATH)) return { photos: [], music: [] };
    return JSON.parse(fs.readFileSync(MANIFEST_PATH, "utf-8"));
  } catch {
    return { photos: [], music: [] };
  }
}

function scanDirectory(dirPath, allowedExts) {
  if (!fs.existsSync(dirPath)) return [];
  return fs
    .readdirSync(dirPath, { withFileTypes: true })
    .filter((entry) => entry.isFile() && !entry.name.startsWith("."))
    .map((entry) => entry.name)
    .filter((name) => allowedExts.has(path.extname(name).toLowerCase()))
    .sort((a, b) => collator.compare(a, b));
}

export function buildMediaManifest() {
  const existing = readExistingManifest();

  const existingPhotoMeta = new Map();
  for (const item of Array.isArray(existing.photos) ? existing.photos : []) {
    if (typeof item === "string") {
      existingPhotoMeta.set(item, { file: item });
    } else if (item && typeof item.file === "string") {
      existingPhotoMeta.set(item.file, item);
    }
  }

  const existingMusicMeta = new Map();
  for (const item of Array.isArray(existing.music) ? existing.music : []) {
    if (typeof item === "string") {
      existingMusicMeta.set(item, { file: item });
    } else if (item && typeof item.file === "string") {
      existingMusicMeta.set(item.file, item);
    }
  }

  const photoFiles = scanDirectory(PHOTOS_DIR, PHOTO_EXTS);
  const musicFiles = scanDirectory(MUSIC_DIR, MUSIC_EXTS);

  const photos = photoFiles.map((name) => {
    const rel = `fotos/${name}`;
    const prev = existingPhotoMeta.get(rel);
    if (prev && (prev.position || prev.alt)) {
      return {
        file: rel,
        ...(prev.position ? { position: prev.position } : {}),
        ...(prev.alt ? { alt: prev.alt } : {})
      };
    }
    return rel;
  });

  const music = musicFiles.map((name) => {
    const rel = `musicas/${name}`;
    const prev = existingMusicMeta.get(rel);
    return {
      file: rel,
      title: (prev && prev.title) || formatTrackTitle(name)
    };
  });

  return {
    updatedAt: new Date().toISOString(),
    photos,
    music
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const manifest = buildMediaManifest();
  fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2) + "\n", "utf-8");
  console.log(
    `media-manifest.json atualizado: ${manifest.photos.length} foto(s) em fotos/ e ${manifest.music.length} música(s) em musicas/.`
  );
}
