export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const MAX_PARTICLES = 300;
export const MAX_SHOCKWAVES = 4;

export interface Particle {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  phase: number;
  hueMix: number;
}

export interface Shockwave {
  active: boolean;
  radius: number;
  maxRadius: number;
  alpha: number;
  lineWidth: number;
}

export function createParticlePool(capacity = MAX_PARTICLES): Particle[] {
  const pool: Particle[] = new Array<Particle>(capacity);
  for (let i = 0; i < capacity; i += 1) {
    pool[i] = {
      active: false,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      life: 0,
      maxLife: 1,
      size: 2,
      phase: 0,
      hueMix: 0,
    };
  }
  return pool;
}

export function createShockwavePool(capacity = MAX_SHOCKWAVES): Shockwave[] {
  const pool: Shockwave[] = new Array<Shockwave>(capacity);
  for (let i = 0; i < capacity; i += 1) {
    pool[i] = {
      active: false,
      radius: 0,
      maxRadius: 1,
      alpha: 0,
      lineWidth: 2,
    };
  }
  return pool;
}

export function spawnEmberParticle(
  pool: Particle[],
  width: number,
  height: number,
  bass: number,
  rng: () => number
): void {
  for (let i = 0; i < pool.length; i += 1) {
    const p = pool[i];
    if (!p.active) {
      p.active = true;
      p.x = rng() * width;
      p.y = height * (0.72 + rng() * 0.34);
      p.vx = (rng() - 0.5) * width * 0.045;
      p.vy = -height * (0.12 + rng() * 0.18 + bass * 0.1);
      p.maxLife = 1.4 + rng() * 2.2;
      p.life = p.maxLife;
      const minDim = Math.min(width, height);
      p.size = minDim * (0.004 + rng() * 0.0075);
      p.phase = rng() * Math.PI * 2;
      p.hueMix = rng();
      return;
    }
  }
}

export function spawnStardustParticle(
  pool: Particle[],
  width: number,
  height: number,
  rng: () => number,
  anywhere: boolean
): void {
  for (let i = 0; i < pool.length; i += 1) {
    const p = pool[i];
    if (!p.active) {
      p.active = true;
      const cx = width * 0.5;
      const cy = height * 0.5;
      if (anywhere) {
        p.x = rng() * width;
        p.y = rng() * height;
      } else {
        const angle = rng() * Math.PI * 2;
        const dist = Math.min(width, height) * (0.1 + rng() * 0.12);
        p.x = cx + Math.cos(angle) * dist;
        p.y = cy + Math.sin(angle) * dist;
      }
      const angle = rng() * Math.PI * 2;
      const speed = Math.min(width, height) * (0.015 + rng() * 0.045);
      p.vx = Math.cos(angle) * speed;
      p.vy = Math.sin(angle) * speed;
      p.maxLife = 2.5 + rng() * 3.5;
      p.life = anywhere ? rng() * p.maxLife : p.maxLife;
      p.size = Math.min(width, height) * (0.002 + rng() * 0.0045);
      p.phase = rng() * Math.PI * 2;
      p.hueMix = rng();
      return;
    }
  }
}

export function spawnShockwave(
  pool: Shockwave[],
  startRadius: number,
  maxRadius: number,
  strength: number,
  minDim: number
): void {
  let target = pool[0];
  let oldestAlpha = Number.POSITIVE_INFINITY;
  for (let i = 0; i < pool.length; i += 1) {
    if (!pool[i].active) {
      target = pool[i];
      break;
    }
    if (pool[i].alpha < oldestAlpha) {
      oldestAlpha = pool[i].alpha;
      target = pool[i];
    }
  }
  target.active = true;
  target.radius = startRadius;
  target.maxRadius = maxRadius;
  target.alpha = Math.min(0.95, 0.55 + strength * 0.4);
  target.lineWidth = minDim * (0.008 + strength * 0.012);
}
