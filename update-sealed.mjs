// Rebuilds sealed-data.js: every sealed Pokemon product (ETBs, packs, boxes, tins...)
// with today's price. Run it with:  node update-sealed.mjs
// GitHub runs it for you once a day (see .github/workflows/update-prices.yml).
import { writeFile } from "node:fs/promises";

const BASE = "https://tcgcsv.com/tcgplayer/3";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(url) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { headers: { "User-Agent": "CardDex/1.0" } });
      if (!res.ok) throw new Error("HTTP " + res.status);
      return (await res.json()).results;
    } catch (err) {
      if (attempt === 4) throw new Error(url + " - " + err.message);
      await sleep(1000 * attempt);
    }
  }
}

function typeOf(name) {
  const n = name.toLowerCase();
  if (/\bcase\b/.test(n)) return "Case";
  if (/elite trainer box|\betb\b/.test(n)) return "ETB";
  if (/booster bundle/.test(n)) return "Bundle";
  if (/booster box|booster display|enhanced booster|half booster/.test(n)) return "Booster box";
  if (/\btins?\b/.test(n)) return "Tin";
  if (/blister|checklane/.test(n)) return "Blister";
  if (/\bpack\b/.test(n)) return "Pack";
  if (/deck|battle academy/.test(n)) return "Deck";
  if (/collection|\bbox\b|chest|calendar|bundle|stadium|toolkit/.test(n)) return "Collection";
  return "Other";
}

async function sealedInGroup(g) {
  const products = await get(`${BASE}/${g.groupId}/products`);
  const prices = await get(`${BASE}/${g.groupId}/prices`);
  const priceOf = new Map();
  for (const p of prices) {
    const value = p.marketPrice ?? p.midPrice ?? p.lowPrice;
    if (value != null && !priceOf.has(p.productId)) priceOf.set(p.productId, value);
  }
  const setName = g.name.replace(/^[A-Z0-9&]+: /, "");
  const isCard = (p) => p.extendedData.some((e) => ["Number", "Rarity", "HP", "Card Type"].includes(e.name));
  return products
    .filter((p) => !isCard(p) && !/^code card/i.test(p.name))
    // [id, name, set, type, price in US dollars (or null), group id]
    .map((p) => [p.productId, p.name, setName, typeOf(p.name), priceOf.get(p.productId) ?? null, g.groupId]);
}

const queue = await get(BASE + "/groups");
const items = [];
await Promise.all(Array.from({ length: 4 }, async () => {
  while (queue.length) items.push(...(await sealedInGroup(queue.shift())));
}));

if (items.length < 500) throw new Error(`Only found ${items.length} products, so the old file was kept.`);
items.sort((a, b) => b[0] - a[0]);
await writeFile(
  new URL("./sealed-data.js", import.meta.url),
  "window.SEALED = " + JSON.stringify({ updated: new Date().toISOString(), items }) + ";\n",
);
console.log(`Saved ${items.length} sealed products.`);
