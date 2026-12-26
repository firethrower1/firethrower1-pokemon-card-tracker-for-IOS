// Rebuilds three files. Run it with:  node update-sealed.mjs
//   sealed-data.js  every sealed Pokemon product (ETBs, packs, boxes, tins...) with today's price
//   japan-data.js   every Japanese card, with its English name
//   lang-data.js    names and sets for all the other languages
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

/* ---------- Japanese cards ---------- */
const JP = "https://tcgcsv.com/tcgplayer/85";
const plainNum = (n) => String(n).toUpperCase().replace(/([A-Z]*)0*(\d+)/, "$1$2");
// The other card database has better prices, so note which cards it knows: "S8B|189" -> "S8b-189"
const known = new Map();
{
  const res = await fetch("https://api.tcgdex.net/v2/ja/cards");
  if (!res.ok) throw new Error("Japanese card list: HTTP " + res.status);
  for (const c of await res.json()) known.set(c.id.slice(0, c.id.length - c.localId.length - 1).toUpperCase() + "|" + plainNum(c.localId), c.id);
}
const jpQueue = (await get(JP + "/groups")).sort((a, b) => String(b.publishedOn).localeCompare(String(a.publishedOn)));
const jpSets = jpQueue.map((g) => [g.name.replace(/^[^:]{1,12}: /, ""), g.abbreviation || ""]);
const jpCards = [];
const jobs = jpQueue.map((g, n) => [g, n]);
await Promise.all(Array.from({ length: 4 }, async () => {
  while (jobs.length) {
    const [g, n] = jobs.shift();
    const products = await get(`${JP}/${g.groupId}/products`), cost = new Map();
    for (const p of await get(`${JP}/${g.groupId}/prices`)) { const v = p.marketPrice ?? p.midPrice ?? p.lowPrice; if (v != null && !cost.has(p.productId)) cost.set(p.productId, v); }
    for (const p of products) {
      const num = p.extendedData.find((e) => e.name === "Number")?.value; if (!num) continue;
      const [local] = num.split("/"), name = p.name.replace(new RegExp("\\s+-\\s+" + num.replace(/[^\w]/g, "\\$&") + ".*$"), "").trim();
      // [set, number, name, picture id, price in US dollars (or null), id in the other database (or "")]
      jpCards.push([n, num, name, p.productId, cost.get(p.productId) ?? null, known.get(`${(g.abbreviation || "").toUpperCase()}|${plainNum(local)}`) || ""]);
    }
  }
}));
if (jpCards.length < 5000) throw new Error(`Only found ${jpCards.length} Japanese cards, so the old file was kept.`);
jpCards.sort((a, b) => a[0] - b[0] || a[3] - b[3]);
// Special versions share a number with the ordinary card, so only the first one gets the link
const linked = new Set();
for (const c of jpCards) if (c[5]) { if (linked.has(c[5])) c[5] = ""; else linked.add(c[5]); }
await writeFile(new URL("./japan-data.js", import.meta.url), "window.JAPAN = " + JSON.stringify({ updated: new Date().toISOString(), sets: jpSets, cards: jpCards }) + ";\n");
console.log(`Saved ${jpCards.length} Japanese cards.`);

/* ---------- other languages ---------- */
const dexList = async (lang, what) => { const r = await fetch(`https://api.tcgdex.net/v2/${lang}/${what}`); if (!r.ok) throw new Error(`${lang} ${what}: HTTP ${r.status}`); return r.json(); };
const setOf = (c) => c.id.slice(0, c.id.length - c.localId.length - 1);
// TCG Pocket is the phone game, not real cards
const pocket = (set) => /^(A\d|B\d|P-[A-Z]$)/.test(set);
const english = new Map((await dexList("en", "cards")).filter((c) => !/^[A-Z]/.test(c.id)).map((c) => [c.id, c.name]));

// European cards are the same cards as the English ones, so only the names and the list of sets are needed
const europe = {};
for (const [lang, sources] of Object.entries({ fr: ["fr"], de: ["de"], es: ["es", "es-mx"], it: ["it"], pt: ["pt", "pt-br"] })) {
  const seen = new Map(), count = new Map(), sets = new Set();
  for (const from of sources) for (const c of await dexList(from, "cards")) if (english.has(c.id) && !seen.has(c.id)) {
    seen.set(c.id, c.name); sets.add(setOf(c));
    const en = english.get(c.id), names = count.get(en) || count.set(en, new Map()).get(en); names.set(c.name, (names.get(c.name) || 0) + 1);
  }
  const names = {}, odd = {};
  for (const [en, options] of count) { const best = [...options].sort((a, b) => b[1] - a[1])[0][0]; if (best !== en) names[en] = best; }
  for (const [id, name] of seen) { const en = english.get(id); if (name !== (names[en] || en)) odd[id] = name; }
  europe[lang] = { sets: [...sets], names, odd };
}

// Asian cards follow the Japanese sets, or have sets of their own
const japanCard = new Map(jpCards.filter((c) => c[5]).map((c) => [c[5], c]));
const japanSet = new Map(jpSets.map(([name, code]) => [code.toUpperCase(), name]));
const asia = {};
for (const lang of ["ko", "zh-tw", "zh-cn", "th", "id"]) {
  const list = (await dexList(lang, "cards")).filter((c) => !pocket(setOf(c))), info = new Map((await dexList(lang, "sets")).map((s) => [s.id, s]));
  const learned = new Map(); // the same name on another card tells us its English name
  for (const c of list) if (japanCard.has(c.id)) learned.set(c.name, japanCard.get(c.id)[2].replace(/\s*[([].*$/, ""));
  const sets = [], at = new Map(), cards = [];
  const shared = new Set(list.filter((c) => japanCard.has(c.id)).map(setOf)); // the same code can mean a different set, so only trust it if the cards match too
  for (const c of list) {
    const id = setOf(c); if (!at.has(id)) { at.set(id, sets.length); sets.push([id, (shared.has(id) && japanSet.get(id.toUpperCase())) || info.get(id)?.name || id, info.get(id)?.cardCount?.official || 0]); }
    // [set, number, name, English name (or ""), picture: a product number, or an address (or 0)]
    cards.push([at.get(id), c.localId, c.name, japanCard.get(c.id)?.[2] || learned.get(c.name) || "", japanCard.get(c.id)?.[3] || c.image?.replace("https://assets.tcgdex.net/", "") || 0]);
  }
  asia[lang] = { sets, cards };
}
await writeFile(new URL("./lang-data.js", import.meta.url), "window.LANGS = " + JSON.stringify({ updated: new Date().toISOString(), europe, asia }) + ";\n");
console.log("Saved " + Object.entries(europe).map(([k, v]) => `${k} ${v.sets.length} sets`).concat(Object.entries(asia).map(([k, v]) => `${k} ${v.cards.length} cards`)).join(", ") + ".");
