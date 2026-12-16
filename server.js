import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildMediaManifest } from "./scripts/sync-media.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = "0.0.0.0";

const BLOCKED_PATHS = /^\/(server\.js|package(-lock)?\.json|metadata\.json|scripts(\/|$)|node_modules(\/|$))/i;

app.use((req, res, next) => {
  if (BLOCKED_PATHS.test(req.path)) {
    return res.status(404).end();
  }
  next();
});

// Auto-descoberta ao vivo dos arquivos colocados em fotos/ e musicas/
app.get("/api/media", (_req, res) => {
  try {
    const manifest = buildMediaManifest();
    res.setHeader("Cache-Control", "no-store");
    res.json(manifest);
  } catch (err) {
    console.error("Erro ao listar mídia:", err);
    res.status(500).json({ error: "Falha ao listar pastas de mídia" });
  }
});

app.use(
  express.static(__dirname, {
    dotfiles: "ignore",
    index: "index.html",
    setHeaders: (res, filePath) => {
      if (filePath.endsWith("version.json") || filePath.endsWith("media-manifest.json")) {
        res.setHeader("Cache-Control", "no-store");
      }
    }
  })
);

app.listen(PORT, HOST, () => {
  console.log(`Leilão de Natal 2026 rodando em http://${HOST}:${PORT}`);
});
