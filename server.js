import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = "0.0.0.0";

const BLOCKED_PATHS = /^\/(server\.js|package(-lock)?\.json|metadata\.json|node_modules(\/|$))/i;

app.use((req, res, next) => {
  if (BLOCKED_PATHS.test(req.path)) {
    return res.status(404).end();
  }
  next();
});

app.use(
  express.static(__dirname, {
    dotfiles: "ignore",
    index: "index.html",
    setHeaders: (res, filePath) => {
      if (filePath.endsWith("version.json")) {
        res.setHeader("Cache-Control", "no-store");
      }
    }
  })
);

app.listen(PORT, HOST, () => {
  console.log(`Leilão de Natal 2026 rodando em http://${HOST}:${PORT}`);
});
