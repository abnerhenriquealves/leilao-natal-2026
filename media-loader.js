// =========================================================================
// CARREGADOR UNIFICADO DE MÍDIA (FOTOS & MÚSICAS)
// 1º tenta auto-descoberta em tempo real (/api/media quando rodando em Node)
// 2º fallback automático para ./media-manifest.json (GitHub Pages / estático)
// 3º fallback seguro para lista padrão em fotos/ e musicas/
// =========================================================================

const FALLBACK_PHOTOS = [
  "fotos/capa1.jpeg",
  "fotos/capa2.jpeg",
  "fotos/capa3.jpeg",
  "fotos/capa4.jpeg",
  "fotos/capa5.jpeg",
  "fotos/capa6.jpeg",
  "fotos/capa7.jpeg",
  "fotos/capa8.jpeg",
  "fotos/capa9.jpeg"
];

const FALLBACK_MUSIC = [
  { file: "musicas/jingle1.mp3", title: "Trilha Natalina 1" },
  { file: "musicas/jingle2.mp3", title: "Trilha Natalina 2" },
  { file: "musicas/jingle3.mp3", title: "Trilha Natalina 3" }
];

let cachedManifestPromise = null;

function formatFallbackTitle(filePath, idx) {
  const filename = String(filePath || "").split("/").pop() || "";
  const base = filename.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim();
  const jingleMatch = base.match(/^jingle\s*(\d+)$/i);
  if (jingleMatch) return `Trilha Natalina ${jingleMatch[1]}`;
  if (base) return base.charAt(0).toUpperCase() + base.slice(1);
  return `Trilha ${idx + 1}`;
}

export function normalizePhotoEntry(entry, idx = 0) {
  if (typeof entry === "string") {
    const src = entry.trim();
    if (!src) return null;
    return { src, position: "68% 25%", alt: `Natal em Família ${idx + 1}` };
  }
  if (entry && typeof entry === "object") {
    const src = String(entry.file || entry.src || "").trim();
    if (!src) return null;
    return {
      src,
      position: String(entry.position || "68% 25%").trim(),
      alt: String(entry.alt || `Natal em Família ${idx + 1}`).trim()
    };
  }
  return null;
}

export function normalizeMusicEntry(entry, idx = 0) {
  if (typeof entry === "string") {
    const src = entry.trim();
    if (!src) return null;
    return { src, title: formatFallbackTitle(src, idx) };
  }
  if (entry && typeof entry === "object") {
    const src = String(entry.file || entry.src || "").trim();
    if (!src) return null;
    return {
      src,
      title: String(entry.title || formatFallbackTitle(src, idx)).trim()
    };
  }
  return null;
}

function normalizeManifestData(raw) {
  const rawPhotos = Array.isArray(raw?.photos) ? raw.photos : [];
  const rawMusic = Array.isArray(raw?.music) ? raw.music : [];

  const photos = rawPhotos.map(normalizePhotoEntry).filter(Boolean);
  const music = rawMusic.map(normalizeMusicEntry).filter(Boolean);

  return {
    photos: photos.length > 0 ? photos : FALLBACK_PHOTOS.map(normalizePhotoEntry),
    music: music.length > 0 ? music : FALLBACK_MUSIC.map(normalizeMusicEntry)
  };
}

async function fetchJsonStrict(url) {
  const res = await fetch(url, {
    cache: "no-store",
    headers: { Accept: "application/json" }
  });
  if (!res.ok) return null;
  const contentType = res.headers.get("content-type") || "";
  if (!contentType.includes("json")) return null;
  const data = await res.json();
  if (!data || typeof data !== "object") return null;
  if (!Array.isArray(data.photos) && !Array.isArray(data.music)) return null;
  return data;
}

export function getFallbackMedia() {
  return normalizeManifestData({ photos: FALLBACK_PHOTOS, music: FALLBACK_MUSIC });
}

export function loadMediaManifest({ forceRefresh = false } = {}) {
  if (cachedManifestPromise && !forceRefresh) {
    return cachedManifestPromise;
  }

  cachedManifestPromise = (async () => {
    const bust = Date.now();

    // 1. Auto-descoberta ao vivo quando servido pelo Express (Node)
    try {
      const apiData = await fetchJsonStrict(`./api/media?t=${bust}`);
      if (apiData) {
        return normalizeManifestData(apiData);
      }
    } catch {}

    // 2. Manifesto estático (compatível com GitHub Pages / qualquer hospedagem)
    try {
      const manifestData = await fetchJsonStrict(`./media-manifest.json?t=${bust}`);
      if (manifestData) {
        return normalizeManifestData(manifestData);
      }
    } catch {}

    // 3. Fallback interno
    return getFallbackMedia();
  })();

  return cachedManifestPromise;
}
