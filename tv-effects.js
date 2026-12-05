// =========================================================================
// MOTOR DE EFEITOS VISUAIS EM TELA CHEIA & GERADOR LOCAL DE QR CODE (MODO TV)
// =========================================================================

let canvasEl = null;
let ctx = null;
let rafId = null;
let lastFrameTime = 0;
let width = 0;
let height = 0;
let dpr = 1;

let ambientParticles = [];
let activeParticles = [];
let activeRings = [];
let activeRays = [];

let spotlightState = { alpha: 0, targetAlpha: 0, pulsePhase: 0 };
let freezeState = { alpha: 0, targetAlpha: 0, timer: 0 };
let flashState = { alpha: 0, color: "255, 232, 150" };
let ambientSpeedTarget = 1.0;
let ambientSpeedCurrent = 1.0;

const CONFETTI_COLORS = ["#f5d77f", "#e5b94c", "#fff3c4", "#dc2626", "#10b981", "#ffffff"];
const EMBER_COLORS = ["#fb923c", "#f97316", "#ef4444", "#facc15", "#fff3c4"];
const TREASURE_COLORS = ["#67e8f9", "#22d3ee", "#f5d77f", "#ffffff", "#a5f3fc"];

function resizeCanvas() {
  if (!canvasEl) return;
  const rect = canvasEl.getBoundingClientRect();
  dpr = Math.min(window.devicePixelRatio || 1, 2);
  width = Math.max(1, Math.floor(rect.width || window.innerWidth));
  height = Math.max(1, Math.floor(rect.height || window.innerHeight));
  canvasEl.width = Math.floor(width * dpr);
  canvasEl.height = Math.floor(height * dpr);
  if (ctx) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
}

function seedAmbientParticles() {
  const count = Math.min(85, Math.max(40, Math.floor((window.innerWidth * window.innerHeight) / 24000)));
  ambientParticles = Array.from({ length: count }, () => ({
    x: Math.random() * (width || window.innerWidth),
    y: Math.random() * (height || window.innerHeight),
    r: 1.1 + Math.random() * 2.4,
    vy: 12 + Math.random() * 22,
    vx: (Math.random() - 0.5) * 10,
    swayPhase: Math.random() * Math.PI * 2,
    swaySpeed: 0.7 + Math.random() * 1.1,
    alpha: 0.22 + Math.random() * 0.45,
    isGold: Math.random() < 0.45
  }));
}

export function initTvEffectsCanvas(targetCanvas) {
  canvasEl = targetCanvas;
  if (!canvasEl) return;
  ctx = canvasEl.getContext("2d");
  resizeCanvas();
  seedAmbientParticles();

  window.addEventListener("resize", resizeCanvas, { passive: true });
  document.addEventListener("fullscreenchange", resizeCanvas);

  if (rafId) cancelAnimationFrame(rafId);
  lastFrameTime = performance.now();
  rafId = requestAnimationFrame(renderLoop);
}

export function destroyTvEffectsCanvas() {
  if (rafId) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }
  window.removeEventListener("resize", resizeCanvas);
  document.removeEventListener("fullscreenchange", resizeCanvas);
  canvasEl = null;
  ctx = null;
}

// -------------------------------------------------------------------------
// SPAWNERS DE PARTÍCULAS E FORMAS
// -------------------------------------------------------------------------
export function launchTvConfetti(count = 150) {
  const w = width || window.innerWidth;
  const h = height || window.innerHeight;
  for (let i = 0; i < count; i++) {
    activeParticles.push({
      kind: "confetti",
      x: Math.random() * w,
      y: -20 - Math.random() * h * 0.35,
      w: 7 + Math.random() * 7,
      h: 10 + Math.random() * 9,
      vx: (Math.random() - 0.5) * 220,
      vy: 140 + Math.random() * 260,
      gravity: 190 + Math.random() * 90,
      rot: Math.random() * Math.PI * 2,
      vrot: (Math.random() - 0.5) * 8,
      wobble: Math.random() * Math.PI * 2,
      color: CONFETTI_COLORS[Math.floor(Math.random() * CONFETTI_COLORS.length)],
      life: 0,
      maxLife: 3.4 + Math.random() * 1.1
    });
  }
}

function spawnShockwaveRings() {
  const cx = (width || window.innerWidth) * 0.5;
  const cy = (height || window.innerHeight) * 0.46;
  const maxR = Math.max(width, height) * 0.55;

  [0, 0.15].forEach((delay, idx) => {
    activeRings.push({
      x: cx,
      y: cy,
      radius: 24,
      maxRadius: maxR,
      delay,
      life: 0,
      maxLife: 0.95,
      lineWidth: idx === 0 ? 7 : 5,
      color: idx === 0 ? "245, 215, 127" : "255, 243, 196"
    });
  });

  // Faíscas do martelo
  for (let i = 0; i < 42; i++) {
    const angle = Math.random() * Math.PI * 2;
    const speed = 160 + Math.random() * 340;
    activeParticles.push({
      kind: "spark",
      x: cx,
      y: cy,
      r: 2 + Math.random() * 2.5,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      gravity: 240,
      color: Math.random() < 0.5 ? "#fff3c4" : "#e5b94c",
      life: 0,
      maxLife: 0.65 + Math.random() * 0.35
    });
  }
}

function spawnFireEmbers(count = 75) {
  const w = width || window.innerWidth;
  const h = height || window.innerHeight;
  for (let i = 0; i < count; i++) {
    activeParticles.push({
      kind: "ember",
      x: Math.random() * w,
      y: h + 10 + Math.random() * 80,
      r: 2.2 + Math.random() * 4.5,
      vx: (Math.random() - 0.5) * 90,
      vy: -(180 + Math.random() * 290),
      swayPhase: Math.random() * Math.PI * 2,
      color: EMBER_COLORS[Math.floor(Math.random() * EMBER_COLORS.length)],
      life: 0,
      maxLife: 2.0 + Math.random() * 1.1
    });
  }
}

function spawnTreasureStars(count = 55) {
  const w = width || window.innerWidth;
  const h = height || window.innerHeight;
  const cx = w * 0.5;
  const cy = h * 0.46;

  // Raios diagonais brilhantes
  for (let i = 0; i < 6; i++) {
    activeRays.push({
      x: w * (0.15 + i * 0.14),
      angle: Math.PI * 0.38 + (Math.random() - 0.5) * 0.12,
      width: 35 + Math.random() * 45,
      life: 0,
      maxLife: 2.2 + Math.random() * 0.6
    });
  }

  for (let i = 0; i < count; i++) {
    const spread = Math.random() < 0.6;
    const angle = Math.random() * Math.PI * 2;
    const speed = 70 + Math.random() * 210;
    activeParticles.push({
      kind: "star",
      x: spread ? Math.random() * w : cx + (Math.random() - 0.5) * 160,
      y: spread ? Math.random() * h : cy + (Math.random() - 0.5) * 120,
      size: 5 + Math.random() * 8,
      vx: spread ? (Math.random() - 0.5) * 40 : Math.cos(angle) * speed,
      vy: spread ? -20 - Math.random() * 40 : Math.sin(angle) * speed,
      twinkle: Math.random() * Math.PI * 2,
      color: TREASURE_COLORS[Math.floor(Math.random() * TREASURE_COLORS.length)],
      life: 0,
      maxLife: 2.2 + Math.random() * 1.0
    });
  }
}

function spawnTrapSmoke(count = 26) {
  const cx = (width || window.innerWidth) * 0.5;
  const cy = (height || window.innerHeight) * 0.46;
  for (let i = 0; i < count; i++) {
    const angle = -Math.PI * 0.5 + (Math.random() - 0.5) * 2.2;
    const speed = 45 + Math.random() * 120;
    activeParticles.push({
      kind: "smoke",
      x: cx + (Math.random() - 0.5) * 70,
      y: cy + (Math.random() - 0.5) * 40,
      r: 16 + Math.random() * 22,
      growRate: 26 + Math.random() * 18,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 20,
      life: 0,
      maxLife: 2.2 + Math.random() * 0.9
    });
  }
}

export function triggerTvVisualEffect(type) {
  switch (type) {
    case "drumroll":
      spotlightState.targetAlpha = 0.72;
      spotlightState.pulsePhase = 0;
      ambientSpeedTarget = 1.45;
      setTimeout(() => {
        spotlightState.targetAlpha = 0;
        ambientSpeedTarget = 1.0;
      }, 2700);
      break;

    case "gavel":
      flashState = { alpha: 0.32, color: "245, 215, 127" };
      spawnShockwaveRings();
      break;

    case "sold":
      flashState = { alpha: 0.48, color: "255, 236, 160" };
      spotlightState.targetAlpha = 0.55;
      ambientSpeedTarget = 1.7;
      launchTvConfetti(165);
      setTimeout(() => launchTvConfetti(75), 450);
      setTimeout(() => {
        spotlightState.targetAlpha = 0;
        ambientSpeedTarget = 1.0;
      }, 4200);
      break;

    case "coin":
      flashState = { alpha: 0.28, color: "251, 146, 60" };
      ambientSpeedTarget = 1.85;
      spawnFireEmbers(80);
      setTimeout(() => {
        ambientSpeedTarget = 1.0;
      }, 2800);
      break;

    case "treasure":
      flashState = { alpha: 0.34, color: "103, 232, 249" };
      spawnTreasureStars(60);
      break;

    case "trap":
      freezeState.targetAlpha = 0.46;
      ambientSpeedTarget = 0.2;
      spawnTrapSmoke(28);
      setTimeout(() => {
        freezeState.targetAlpha = 0;
        ambientSpeedTarget = 1.0;
      }, 3000);
      break;
  }
}

// -------------------------------------------------------------------------
// LOOP DE RENDERIZAÇÃO (60 FPS)
// -------------------------------------------------------------------------
function drawFourPointStar(cx, cy, outerR, color, alpha) {
  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
  ctx.fillStyle = color;
  ctx.beginPath();
  const innerR = outerR * 0.26;
  for (let i = 0; i < 8; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const a = (i * Math.PI) / 4;
    const px = cx + Math.cos(a) * r;
    const py = cy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function renderLoop(now) {
  const dt = Math.min(0.05, Math.max(0.001, (now - lastFrameTime) / 1000));
  lastFrameTime = now;

  if (!ctx) return;
  ctx.clearRect(0, 0, width, height);

  // Interpola estados globais
  ambientSpeedCurrent += (ambientSpeedTarget - ambientSpeedCurrent) * Math.min(1, dt * 4);
  spotlightState.alpha += (spotlightState.targetAlpha - spotlightState.alpha) * Math.min(1, dt * 5);
  spotlightState.pulsePhase += dt * 11;
  freezeState.alpha += (freezeState.targetAlpha - freezeState.alpha) * Math.min(1, dt * 4);
  if (flashState.alpha > 0.001) {
    flashState.alpha = Math.max(0, flashState.alpha - dt * 1.35);
  }

  // 1. Holofote de suspense (Tambores / Vendido)
  if (spotlightState.alpha > 0.01) {
    const pulse = 0.85 + Math.sin(spotlightState.pulsePhase) * 0.15;
    const cx = width * 0.5;
    const cy = height * 0.45;
    const radius = Math.max(width, height) * 0.52 * pulse;

    const grad = ctx.createRadialGradient(cx, cy, 10, cx, cy, radius);
    grad.addColorStop(0, `rgba(245, 215, 127, ${0.34 * spotlightState.alpha})`);
    grad.addColorStop(0.55, `rgba(229, 185, 76, ${0.12 * spotlightState.alpha})`);
    grad.addColorStop(1, "rgba(0, 0, 0, 0)");

    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);
  }

  // 2. Vinheta congelada (Cilada)
  if (freezeState.alpha > 0.01) {
    const cx = width * 0.5;
    const cy = height * 0.5;
    const grad = ctx.createRadialGradient(cx, cy, width * 0.18, cx, cy, Math.max(width, height) * 0.72);
    grad.addColorStop(0, `rgba(56, 189, 248, ${0.06 * freezeState.alpha})`);
    grad.addColorStop(1, `rgba(14, 116, 144, ${0.58 * freezeState.alpha})`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);
  }

  // 3. Raios de brilho (Tesouro)
  for (let i = activeRays.length - 1; i >= 0; i--) {
    const ray = activeRays[i];
    ray.life += dt;
    if (ray.life >= ray.maxLife) {
      activeRays.splice(i, 1);
      continue;
    }
    const progress = ray.life / ray.maxLife;
    const alpha = Math.sin(progress * Math.PI) * 0.18;
    ctx.save();
    ctx.translate(ray.x, -40);
    ctx.rotate(ray.angle);
    const rGrad = ctx.createLinearGradient(0, 0, 0, height * 1.4);
    rGrad.addColorStop(0, `rgba(255, 243, 196, ${alpha})`);
    rGrad.addColorStop(0.5, `rgba(103, 232, 249, ${alpha * 0.8})`);
    rGrad.addColorStop(1, "rgba(255, 255, 255, 0)");
    ctx.fillStyle = rGrad;
    ctx.fillRect(-ray.width * 0.5, 0, ray.width, height * 1.4);
    ctx.restore();
  }

  // 4. Partículas ambientais contínuas (Neve e Poeira Dourada)
  for (let i = 0; i < ambientParticles.length; i++) {
    const p = ambientParticles[i];
    p.swayPhase += p.swaySpeed * dt;
    p.y += p.vy * ambientSpeedCurrent * dt;
    p.x += (p.vx + Math.sin(p.swayPhase) * 14) * ambientSpeedCurrent * dt;

    if (p.y > height + 10) {
      p.y = -10;
      p.x = Math.random() * width;
    }
    if (p.x < -10) p.x = width + 10;
    if (p.x > width + 10) p.x = -10;

    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
    ctx.fillStyle = p.isGold
      ? `rgba(245, 215, 127, ${p.alpha})`
      : `rgba(255, 250, 240, ${p.alpha * 0.85})`;
    ctx.fill();
  }

  // 5. Ondas de choque (Martelo)
  for (let i = activeRings.length - 1; i >= 0; i--) {
    const ring = activeRings[i];
    if (ring.delay > 0) {
      ring.delay -= dt;
      continue;
    }
    ring.life += dt;
    if (ring.life >= ring.maxLife) {
      activeRings.splice(i, 1);
      continue;
    }
    const t = ring.life / ring.maxLife;
    const easeOut = 1 - Math.pow(1 - t, 3);
    const currentR = ring.radius + (ring.maxRadius - ring.radius) * easeOut;
    const alpha = (1 - t) * 0.85;

    ctx.save();
    ctx.beginPath();
    ctx.arc(ring.x, ring.y, currentR, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(${ring.color}, ${alpha})`;
    ctx.lineWidth = Math.max(1, ring.lineWidth * (1 - t * 0.7));
    ctx.stroke();
    ctx.restore();
  }

  // 6. Partículas ativas dos efeitos
  for (let i = activeParticles.length - 1; i >= 0; i--) {
    const p = activeParticles[i];
    p.life += dt;
    if (p.life >= p.maxLife) {
      activeParticles.splice(i, 1);
      continue;
    }
    const lifeRatio = p.life / p.maxLife;
    const fadeOut = lifeRatio > 0.75 ? 1 - (lifeRatio - 0.75) / 0.25 : 1;

    if (p.kind === "confetti") {
      p.wobble += dt * 7;
      p.vy += p.gravity * dt;
      p.x += (p.vx + Math.sin(p.wobble) * 45) * dt;
      p.y += p.vy * dt;
      p.rot += p.vrot * dt;

      ctx.save();
      ctx.globalAlpha = fadeOut;
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.scale(Math.cos(p.wobble * 0.7), 1);
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.w * 0.5, -p.h * 0.5, p.w, p.h);
      ctx.restore();
    } else if (p.kind === "spark") {
      p.vy += p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;

      ctx.save();
      ctx.globalAlpha = fadeOut;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    } else if (p.kind === "ember") {
      p.swayPhase += dt * 6;
      p.x += (p.vx + Math.sin(p.swayPhase) * 55) * dt;
      p.y += p.vy * dt;

      ctx.save();
      ctx.globalAlpha = fadeOut * 0.9;
      ctx.fillStyle = p.color;
      ctx.shadowBlur = 12;
      ctx.shadowColor = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r * (1 - lifeRatio * 0.35), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    } else if (p.kind === "star") {
      p.twinkle += dt * 9;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      const scale = 0.65 + Math.sin(p.twinkle) * 0.35;
      drawFourPointStar(p.x, p.y, p.size * scale, p.color, fadeOut);
    } else if (p.kind === "smoke") {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.r += p.growRate * dt;

      ctx.save();
      ctx.globalAlpha = fadeOut * 0.38;
      const sGrad = ctx.createRadialGradient(p.x, p.y, p.r * 0.15, p.x, p.y, p.r);
      sGrad.addColorStop(0, "rgba(226, 232, 240, 0.85)");
      sGrad.addColorStop(1, "rgba(148, 163, 184, 0)");
      ctx.fillStyle = sGrad;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  // 7. Flash rápido de impacto nas bordas/tela
  if (flashState.alpha > 0.005) {
    ctx.fillStyle = `rgba(${flashState.color}, ${flashState.alpha})`;
    ctx.fillRect(0, 0, width, height);
  }

  rafId = requestAnimationFrame(renderLoop);
}

// =========================================================================
// GERADOR LOCAL DE QR CODE (BYTE MODE, VERSÕES 1 A 10, NÍVEL DE CORREÇÃO M)
// =========================================================================
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(ecCount) {
  let poly = [1];
  for (let i = 0; i < ecCount; i++) {
    const next = new Array(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], GF_EXP[i]);
    }
    poly = next;
  }
  return poly;
}

function rsComputeEc(dataBytes, ecCount) {
  const gen = rsGeneratorPoly(ecCount);
  const res = new Uint8Array(dataBytes.length + ecCount);
  res.set(dataBytes);
  for (let i = 0; i < dataBytes.length; i++) {
    const coef = res[i];
    if (coef !== 0) {
      for (let j = 1; j < gen.length; j++) {
        res[i + j] ^= gfMul(gen[j], coef);
      }
    }
  }
  return res.slice(dataBytes.length);
}

// Tabela ISO/IEC 18004 — Nível M (Versões 1 a 10):
// [ecPerBlock, g1Blocks, g1DataWords, g2Blocks, g2DataWords, alignmentCoords]
const QR_VERSIONS_M = [
  null,
  [10, 1, 16, 0, 0, []],
  [16, 1, 28, 0, 0, [6, 18]],
  [26, 1, 44, 0, 0, [6, 22]],
  [18, 2, 32, 0, 0, [6, 26]],
  [24, 2, 43, 0, 0, [6, 30]],
  [16, 4, 27, 0, 0, [6, 34]],
  [18, 4, 31, 0, 0, [6, 22, 38]],
  [22, 2, 38, 2, 39, [6, 24, 42]],
  [22, 3, 36, 2, 37, [6, 26, 46]],
  [26, 4, 43, 1, 44, [6, 28, 50]]
];

function buildQrMatrix(text) {
  const bytes = new TextEncoder().encode(text);
  let version = 1;
  for (; version <= 10; version++) {
    const [, g1B, g1D, g2B, g2D] = QR_VERSIONS_M[version];
    const totalData = g1B * g1D + g2B * g2D;
    const countBits = version <= 9 ? 8 : 16;
    const maxBytes = Math.floor((totalData * 8 - 4 - countBits) / 8);
    if (bytes.length <= maxBytes) break;
  }
  if (version > 10) {
    throw new Error("Texto muito longo para o gerador local de QR Code.");
  }

  const [ecPerBlock, g1B, g1D, g2B, g2D, alignCoords] = QR_VERSIONS_M[version];
  const totalDataWords = g1B * g1D + g2B * g2D;
  const countBits = version <= 9 ? 8 : 16;

  // Empacotamento de bits (Modo Byte = 0100)
  const bitStream = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bitStream.push((val >>> i) & 1);
  };
  pushBits(0b0100, 4);
  pushBits(bytes.length, countBits);
  for (const b of bytes) pushBits(b, 8);

  const capacityBits = totalDataWords * 8;
  pushBits(0, Math.min(4, capacityBits - bitStream.length));
  while (bitStream.length % 8 !== 0) bitStream.push(0);

  const dataWords = new Uint8Array(totalDataWords);
  for (let i = 0; i < bitStream.length / 8; i++) {
    let byteVal = 0;
    for (let b = 0; b < 8; b++) byteVal = (byteVal << 1) | bitStream[i * 8 + b];
    dataWords[i] = byteVal;
  }
  const padBytes = [0xec, 0x11];
  for (let i = bitStream.length / 8, p = 0; i < totalDataWords; i++, p++) {
    dataWords[i] = padBytes[p % 2];
  }

  // Divisão em blocos + cálculo Reed-Solomon + intercalação
  const dataBlocks = [];
  const ecBlocks = [];
  let offset = 0;
  for (let b = 0; b < g1B; b++) {
    const slice = dataWords.slice(offset, offset + g1D);
    offset += g1D;
    dataBlocks.push(slice);
    ecBlocks.push(rsComputeEc(slice, ecPerBlock));
  }
  for (let b = 0; b < g2B; b++) {
    const slice = dataWords.slice(offset, offset + g2D);
    offset += g2D;
    dataBlocks.push(slice);
    ecBlocks.push(rsComputeEc(slice, ecPerBlock));
  }

  const finalCodewords = [];
  const maxDataLen = Math.max(g1D, g2D);
  for (let i = 0; i < maxDataLen; i++) {
    for (const blk of dataBlocks) {
      if (i < blk.length) finalCodewords.push(blk[i]);
    }
  }
  for (let i = 0; i < ecPerBlock; i++) {
    for (const blk of ecBlocks) {
      if (i < blk.length) finalCodewords.push(blk[i]);
    }
  }

  const size = version * 4 + 17;
  const modules = Array.from({ length: size }, () => new Uint8Array(size));
  const isFunction = Array.from({ length: size }, () => new Uint8Array(size));

  const setFunc = (r, c, dark) => {
    if (r >= 0 && r < size && c >= 0 && c < size) {
      modules[r][c] = dark ? 1 : 0;
      isFunction[r][c] = 1;
    }
  };

  // Finder patterns + separadores
  const drawFinder = (r0, c0) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const dark =
          dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6 &&
          (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
        setFunc(r0 + dr, c0 + dc, dark);
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Alignment patterns
  for (const r of alignCoords) {
    for (const c of alignCoords) {
      if (isFunction[r][c]) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dark = Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0);
          setFunc(r + dr, c + dc, dark);
        }
      }
    }
  }

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    setFunc(6, i, i % 2 === 0);
    setFunc(i, 6, i % 2 === 0);
  }

  // Reserva áreas de formato e versão
  for (let i = 0; i < 9; i++) {
    setFunc(8, i, false);
    setFunc(i, 8, false);
  }
  for (let i = 0; i < 8; i++) {
    setFunc(8, size - 1 - i, false);
    setFunc(size - 1 - i, 8, false);
  }
  setFunc(size - 8, 8, true);

  if (version >= 7) {
    let rem = version;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const verBits = (version << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const bit = ((verBits >>> i) & 1) === 1;
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      setFunc(a, b, bit);
      setFunc(b, a, bit);
    }
  }

  // Preenche dados em zigue-zague
  const allBits = [];
  for (const cw of finalCodewords) {
    for (let b = 7; b >= 0; b--) allBits.push((cw >>> b) & 1);
  }

  let bitIdx = 0;
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step++) {
      const r = upward ? size - 1 - step : step;
      for (let dx = 0; dx < 2; dx++) {
        const c = right - dx;
        if (!isFunction[r][c]) {
          modules[r][c] = bitIdx < allBits.length ? allBits[bitIdx++] : 0;
        }
      }
    }
    upward = !upward;
  }

  // Aplica máscara 0 ((r + c) % 2 === 0) e escreve bits de formato (Nível M = 00)
  const maskId = 0;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (!isFunction[r][c] && (r + c) % 2 === 0) {
        modules[r][c] ^= 1;
      }
    }
  }

  const fmtData = (0b00 << 3) | maskId;
  let fmtRem = fmtData;
  for (let i = 0; i < 10; i++) fmtRem = (fmtRem << 1) ^ ((fmtRem >>> 9) * 0x537);
  const fmtBits = ((fmtData << 10) | fmtRem) ^ 0x5412;

  for (let i = 0; i <= 5; i++) modules[8][i] = (fmtBits >>> (14 - i)) & 1;
  modules[8][7] = (fmtBits >>> 8) & 1;
  modules[8][8] = (fmtBits >>> 7) & 1;
  modules[7][8] = (fmtBits >>> 6) & 1;
  for (let i = 0; i <= 5; i++) modules[5 - i][8] = (fmtBits >>> i) & 1;

  for (let i = 0; i <= 6; i++) modules[size - 1 - i][8] = (fmtBits >>> (14 - i)) & 1;
  for (let i = 0; i <= 7; i++) modules[8][size - 8 + i] = (fmtBits >>> (7 - i)) & 1;

  return modules;
}

export function renderQrCodeToCanvas(targetCanvas, text, options = {}) {
  if (!targetCanvas || !text) return;
  const {
    sizePx = 156,
    quietZone = 3,
    darkColor = "#240406",
    lightColor = "#fffdf7"
  } = options;

  const matrix = buildQrMatrix(text);
  const count = matrix.length;
  const totalModules = count + quietZone * 2;
  const scale = Math.max(2, Math.floor((sizePx * 2) / totalModules));
  const canvasDim = totalModules * scale;

  targetCanvas.width = canvasDim;
  targetCanvas.height = canvasDim;
  targetCanvas.style.width = `${sizePx}px`;
  targetCanvas.style.height = `${sizePx}px`;

  const qCtx = targetCanvas.getContext("2d");
  qCtx.fillStyle = lightColor;
  qCtx.fillRect(0, 0, canvasDim, canvasDim);

  qCtx.fillStyle = darkColor;
  for (let r = 0; r < count; r++) {
    for (let c = 0; c < count; c++) {
      if (matrix[r][c]) {
        qCtx.fillRect((c + quietZone) * scale, (r + quietZone) * scale, scale, scale);
      }
    }
  }
}