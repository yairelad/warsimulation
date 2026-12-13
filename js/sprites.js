// Map icons. Each SVG is loaded once; for every (icon, colour, size) a small tinted bitmap with
// a dark halo is drawn once and cached. Each frame the renderer only stamps these bitmaps,
// which keeps drawing as cheap as plain dots. See assets/icons/CREDITS.md.

export const ICON_NAMES = ['missile', 'launcher', 'drone', 'ship', 'plane', 'radar'];

// Direction the artwork points, in screen radians (y down); null = always drawn upright.
export const ICON_HEADING = { missile: Math.PI / 4, drone: -Math.PI / 2, plane: -Math.PI / 2, launcher: null, ship: null, radar: null };

/** Load the SVGs as white images. Resolves to null if anything fails (the map then falls back to dots). */
export async function loadIcons(base = 'assets/icons/') {
  try {
    const out = {};
    await Promise.all(ICON_NAMES.map(async (n) => {
      const svg = (await fetch(base + n + '.svg').then((r) => { if (!r.ok) throw new Error(n); return r.text(); }))
        .replace(/currentColor/g, '#ffffff');
      const img = new Image();
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
      await img.decode();
      out[n] = img;
    }));
    return out;
  } catch (e) {
    console.warn('Map icons not loaded; using dots.', e);
    return null;
  }
}

/** sprite(name, color, sizeCss, dpr) → { c: canvas, w: size in CSS px incl. halo } */
export function spriteCache(images) {
  const cache = new Map();
  const tmp = document.createElement('canvas');
  return function sprite(name, color, size, dpr) {
    const key = `${name}|${color}|${size}|${dpr}`;
    let s = cache.get(key);
    if (s) return s;
    const pad = 3;
    const w = size + pad * 2;
    const px = Math.ceil(w * dpr);
    // 1) tint: white artwork → colour
    tmp.width = px; tmp.height = px;
    const t = tmp.getContext('2d');
    t.clearRect(0, 0, px, px);
    t.drawImage(images[name], pad * dpr, pad * dpr, size * dpr, size * dpr);
    t.globalCompositeOperation = 'source-in';
    t.fillStyle = color; t.fillRect(0, 0, px, px);
    t.globalCompositeOperation = 'source-over';
    // 2) final sprite with a dark halo so icons read on land and sea
    const c = document.createElement('canvas');
    c.width = px; c.height = px;
    const x = c.getContext('2d');
    x.shadowColor = 'rgba(0,0,0,0.85)'; x.shadowBlur = 2.5 * dpr;
    x.drawImage(tmp, 0, 0);
    x.shadowBlur = 0; x.drawImage(tmp, 0, 0);
    s = { c, w };
    cache.set(key, s);
    return s;
  };
}
