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

// Rarities that achievements look for: "ref" is the card's id in the app
const rare = { sir: new Set(), ir: new Set(), gold: new Set(), shiny: new Set() };
const TIERS = { "special illustration rare": "sir", "special art rare": "sir", "illustration rare": "ir", "art rare": "ir", "hyper rare": "gold", "mega hyper rare": "gold", "mega ultra rare": "gold", "secret rare": "gold",
  "shiny rare": "shiny", "shiny ultra rare": "shiny", "shiny secret rare": "shiny", "shiny super rare": "shiny", "shiny rare v": "shiny", "shiny rare vmax": "shiny", "shiny holo rare": "shiny" };
const tierOf = (p) => TIERS[p.extendedData.find((e) => e.name === "Rarity")?.value?.toLowerCase()], jpTier = new Map();
const usCards = []; // every English card TCGplayer lists, used further down for sets the other database is missing
async function sealedInGroup(g) {
  const products = await get(`${BASE}/${g.groupId}/products`);
  const prices = await get(`${BASE}/${g.groupId}/prices`);
  const priceOf = new Map();
  for (const p of prices) {
    const value = p.marketPrice ?? p.midPrice ?? p.lowPrice;
    if (value != null && !priceOf.has(p.productId)) priceOf.set(p.productId, value);
  }
  const setName = g.name.replace(/^[A-Z0-9&]+: /, "");
  for (const p of products) {
    const num = p.extendedData.find((e) => e.name === "Number")?.value; if (!num || /^code card/i.test(p.name)) continue;
    usCards.push({ g, setName, num, id: p.productId, tier: tierOf(p), usd: priceOf.get(p.productId) ?? null, name: p.name.replace(new RegExp("\\s+-\\s+" + num.replace(/[^\w]/g, "\\$&")), "").trim() });
  }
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
      if (tierOf(p)) jpTier.set(p.productId, tierOf(p));
      jpCards.push([n, num, name, p.productId, cost.get(p.productId) ?? null, known.get(`${(g.abbreviation || "").toUpperCase()}|${plainNum(local)}`) || ""]);
    }
  }
}));
if (jpCards.length < 5000) throw new Error(`Only found ${jpCards.length} Japanese cards, so the old file was kept.`);
jpCards.sort((a, b) => a[0] - b[0] || a[3] - b[3]);
// Special versions, like "(Mirror Holo)", share a number with the ordinary card, so the ordinary one gets the link
const linked = new Set(), ordinaryFirst = [...jpCards].sort((a, b) => a[2].includes("(") - b[2].includes("("));
for (const c of ordinaryFirst) if (c[5]) { if (linked.has(c[5])) c[5] = ""; else linked.add(c[5]); }
await writeFile(new URL("./japan-data.js", import.meta.url), "window.JAPAN = " + JSON.stringify({ updated: new Date().toISOString(), sets: jpSets, cards: jpCards }) + ";\n");
console.log(`Saved ${jpCards.length} Japanese cards.`);

/* ---------- other languages ---------- */
const dexList = async (lang, what) => { const r = await fetch(`https://api.tcgdex.net/v2/${lang}/${what}`); if (!r.ok) throw new Error(`${lang} ${what}: HTTP ${r.status}`); return r.json(); };
const setOf = (c) => c.id.slice(0, c.id.length - c.localId.length - 1);
// TCG Pocket is the phone game, not real cards
const pocket = (set) => /^(A\d|B\d|P-[A-Z]$)/.test(set);
const english = new Map((await dexList("en", "cards")).filter((c) => !/^[A-Z]/.test(c.id)).map((c) => [c.id, c.name]));

// Trick or Trade, Battle Academy, Prize Packs and other English sets that the main database doesn't have
const extraSets = [], extraCards = [];
{
  const first = (n) => n.toLowerCase().normalize("NFD").replace(/[^a-z ]/g, "").split(" ")[0], where = new Map(), groups = new Map();
  for (const [id, name] of english) { const at = id.lastIndexOf("-"), k = plainNum(id.slice(at + 1)) + "|" + first(name); (where.get(k) || where.set(k, new Set()).get(k)).add(id.slice(0, at)); }
  for (const c of usCards) (groups.get(c.g.groupId) || groups.set(c.g.groupId, []).get(c.g.groupId)).push(c);
  for (const [, list] of [...groups].sort((a, b) => b[0] - a[0])) {
    const hits = new Map(); for (const c of list) for (const s of where.get(plainNum(c.num.split("/")[0]) + "|" + first(c.name)) || []) hits.set(s, (hits.get(s) || 0) + 1);
    if (Math.max(0, ...hits.values()) > list.length * 0.5 && !/shadowless/i.test(list[0].setName)) continue; // already there
    extraSets.push([list[0].setName, list[0].g.abbreviation || ""]);
    // [set, number, name, picture id, price in US dollars (or null)]
    for (const c of list.sort((a, b) => a.id - b.id)) { extraCards.push([extraSets.length - 1, c.num, c.name, c.id, c.usd]); if (c.tier) rare[c.tier].add("us:" + c.id); }
  }
  console.log(`Saved ${extraCards.length} more English cards: ${extraSets.map((s) => s[0]).join(", ")}.`);
}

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
const asia = {}, jpByCode = new Map([...japanCard.keys()].map((id) => id.slice(0, id.lastIndexOf("-"))).map((set) => [set.toUpperCase(), set]));
const norm = (set) => { const s = set.replace(/\s+/g, ""); return jpByCode.get(s.toUpperCase()) || jpByCode.get(s.toUpperCase().replace(/F$/, "")) || s; };
const jpId = new Map([...japanCard.keys()].map((id) => [id.slice(0, id.lastIndexOf("-")) + "|" + plainNum(id.slice(id.lastIndexOf("-") + 1)), id]));
const twinOf = (set, num) => japanCard.get(jpId.get(set + "|" + plainNum(num)));
const plainName = (n) => n.replace(/\s*[([].*$/, "").trim();
const { readFile } = await import("node:fs/promises");
const extra = JSON.parse(await readFile(new URL("./asia-extra.json", import.meta.url), "utf8")); // made by update-asia.mjs

// English names for Pokemon that have no Japanese twin, worked out from their Pokedex number
const byDex = new Map();
for (const lang of ["ko", "zh-tw"]) for (const [n, num, , dex] of extra[lang].cards) if (dex) {
  const t = twinOf(norm(extra[lang].sets[n][0]), num), name = t && plainName(t[2]); if (!name || /\b(ex|GX|V|VMAX|VSTAR|EX|BREAK|LV\.X)$|&| /.test(name) && !/^(Mr\.|Mime|Type:|Tapu|Iron|Great|Scream|Brute|Flutter|Slither|Sandy|Roaring|Walking|Gouging|Raging)/.test(name)) continue;
  const c = byDex.get(dex) || byDex.set(dex, new Map()).get(dex); c.set(name, (c.get(name) || 0) + 1);
}
const dexName = (dex) => { const c = byDex.get(dex); return c ? [...c].sort((a, b) => b[1] - a[1])[0][0] : ""; };

// Older Korean sets use other codes than the Japanese ones: [Korean code]: Japanese code, or part of the Japanese name if two sets share a code
const ALIAS = { sm1plus: "SM1+", sm2plus: "SM2+", sm3plus: "SM3+", sm4plus: "SM4+", sm5plus: "SM5+", smxy: "The Best of XY", xy1x: "XY-Bx", xy1y: "XY-By", xy5g: "XY5-Bg", xy5t: "XY5-Bt", xy8b: "XY8-Bb", xy8r: "XY8-Br", xy11b: "XY11-Bb", xy11h: "XY11-Br",
  bw1b: "Black Collection", bw1w: "White Collection", bw3h: "Hail Blizzard", bw3p: "Psycho Drive", bw5e: "Dragon Blade", bw5t: "Dragon Blast", bw6c: "Cold Flare", bw6f: "Freeze Bolt", bw8s: "Spiral Force", bw8v: "Thunder Knuckle" };
const jpByNum = jpSets.map(() => new Map());
for (const c of ordinaryFirst) { const k = plainNum(c[1].split("/")[0]), m = jpByNum[c[0]]; if (!m.has(k)) m.set(k, c); }
// Finds the Japanese version of every card in a set. The Pokemon have to match, so a set that only shares a code never gets a wrong price.
function pairUp(rows) {
  const pairs = new Map(), bySet = new Map(); for (const r of rows) (bySet.get(r[0]) || bySet.set(r[0], []).get(r[0])).push(r);
  for (const [code, list] of bySet) {
    const want = (ALIAS[code] || code).toUpperCase(), groups = jpByNum.filter((_, n) => jpSets[n][1].toUpperCase() === want || (ALIAS[code] && jpSets[n][0].toUpperCase().includes(want)));
    const options = [(r) => twinOf(code, r[3]), ...groups.map((m) => (r) => m.get(plainNum(r[3])))];
    for (const find of options) {
      let yes = 0, no = 0; const same = (r, t) => plainName(t[2]).toLowerCase().includes(dexName(r[7]).toLowerCase());
      for (const r of list) { const t = find(r); if (t && dexName(r[7])) same(r, t) ? yes++ : no++; }
      const mixed = no > yes * 0.15; if (mixed ? yes < 20 : yes < 5 && find !== options[0]) continue; // in a mixed set, only cards with the same Pokemon count
      for (const r of list) if (!pairs.has(r)) { const t = find(r); if (t && (dexName(r[7]) ? same(r, t) : !mixed)) pairs.set(r, t); }
    }
  }
  return pairs;
}

for (const lang of ["ko", "zh-tw", "zh-cn", "th", "id"]) {
  const sets = [], at = new Map(), cards = [], seen = new Set(), learned = new Map(), rows = [];
  // rows: [set code, set name, total, number, name, English name, picture address]
  if (extra[lang]) for (const [n, num, name, dex] of extra[lang].cards) { const [code, title, total] = extra[lang].sets[n]; rows.push([norm(code), title, total, num.replace(/^(\d+)\/.*$/, "$1"), name, "", 0, dex]); }
  if (lang === "zh-cn") for (const s of Object.values(extra.simplified).flat()) for (const [num, name, total] of s.cards) rows.push([s.code.replace(/\s+/g, ""), s.title, total, num, name, name, 0, 0]);
  if (lang !== "zh-cn") { // the other database's "Simplified Chinese" cards are really Traditional ones, so they are left out
    const info = new Map((await dexList(lang, "sets")).map((s) => [s.id, s]));
    for (const c of await dexList(lang, "cards")) if (!pocket(setOf(c))) rows.push([norm(setOf(c)), info.get(setOf(c))?.name || setOf(c), info.get(setOf(c))?.cardCount?.official || 0, c.localId, c.name, "", c.image?.replace("https://assets.tcgdex.net/", "") || 0, 0]);
  }
  const pairs = lang === "zh-cn" ? new Map() : pairUp(rows);
  for (const r of rows) { const t = pairs.get(r); if (t) learned.set(r[4], plainName(t[2])); }
  for (const [r, t] of pairs) { const tier = jpTier.get(t[3]); if (tier) rare[tier].add(`${lang}:${r[0]}-${t[5] ? t[5].slice(t[5].lastIndexOf("-") + 1) : r[3]}`); }
  const shared = new Set(rows.filter((r) => pairs.has(r)).map((r) => r[0])); // the same code can mean a different set, so only trust it if the cards match too
  for (const r of rows) {
    const [code, title, total, num, name, en, picture, dex] = r, twin = pairs.get(r), key = code + "|" + plainNum(num); if (seen.has(key)) continue; seen.add(key);
    const group = code + "|" + total;
    if (!at.has(group)) { at.set(group, sets.length); sets.push([code, (shared.has(code) && japanSet.get(code.toUpperCase())) || title, total]); }
    const ending = (name.match(/ ?-?(VMAX|VSTAR|V|GX|EX|ex)$/) || [])[1];
    const english = en || twin?.[2].replace(/ \((Mirror|Reverse|Master Ball|Poke Ball)[^)]*\)/, "") || learned.get(name) || (dexName(dex) && dexName(dex) + (ending ? " " + ending : ""));
    // [set, number, name, English name (or ""), picture: a product number, or an address (or 0)]
    // Cards with a Japanese twin use its exact number, so the app can find its price
    cards.push([at.get(group), twin?.[5] ? twin[5].slice(twin[5].lastIndexOf("-") + 1) : num, name, english === name ? "" : english, twin?.[3] || picture]);
  }
  asia[lang] = { sets, cards };
}
for (const c of jpCards) if (jpTier.has(c[3])) rare[jpTier.get(c[3])].add(c[5] ? "ja:" + c[5] : "jp:" + c[3]);
for (const name of ["Special illustration rare", "Illustration rare", "Hyper rare", "Mega Hyper Rare", "Secret Rare", "Shiny rare", "Shiny Ultra Rare", "Shiny rare V", "Shiny rare VMAX"])
  for (const c of await dexList("en", `cards?rarity=eq:${encodeURIComponent(name)}`)) if (!pocket(setOf(c))) rare[TIERS[name.toLowerCase()]].add(c.id);
// The camera scanner knows cards by their picture. Anything new since last time is added to scan-data.bin.
try {
  const { default: Scan } = await import("./scan.js"), { decodePng } = await import("./png.mjs"), file = new URL("./scan-data.bin", import.meta.url), old = await readFile(file);
  const book = Scan.open(old.buffer.slice(old.byteOffset, old.byteOffset + old.length)), known = new Set(book.ids), ids = [...book.ids], parts = [Buffer.from(book.raw)];
  const fresh = (await dexList("en", "cards")).filter((c) => c.image && !/\/en\/tcgp\//.test(c.image) && !known.has(c.id)).slice(0, 600);
  for (const c of fresh) try {
    const r = await fetch(c.image + "/low.png"); if (!r.ok) continue;
    const { px, w, h } = decodePng(Buffer.from(await r.arrayBuffer())); parts.push(Buffer.from(Scan.pack(Scan.describe(Scan.shrink(px, w, h))))); ids.push(c.id);
  } catch {} // try this one again tomorrow
  if (ids.length > known.size) { await writeFile(file, Scan.save({ ids, raw: Buffer.concat(parts) })); if (process.env.GITHUB_ACTIONS) (await import("node:child_process")).execFileSync("git", ["add", "scan-data.bin"], { cwd: new URL(".", import.meta.url) }); }
  console.log(`Camera scanner: ${ids.length - known.size} new cards, ${ids.length} in total.`);
} catch (e) { console.log("The camera scanner was not updated: " + e.message); }

await writeFile(new URL("./lang-data.js", import.meta.url), "window.LANGS = " + JSON.stringify({ updated: new Date().toISOString(), extra: { sets: extraSets, cards: extraCards }, rare: Object.fromEntries(Object.entries(rare).map(([k, v]) => [k, [...v].join(",")])), europe, asia }) + ";\n");
console.log("Saved " + Object.entries(europe).map(([k, v]) => `${k} ${v.sets.length} sets`).concat(Object.entries(asia).map(([k, v]) => `${k} ${v.cards.length} cards`)).join(", ") + ".");
