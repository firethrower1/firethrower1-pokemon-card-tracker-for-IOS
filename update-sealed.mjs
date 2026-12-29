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
    usCards.push({ g, setName, num, id: p.productId, tier: tierOf(p), rarity: p.extendedData.find((e) => e.name === "Rarity")?.value || "", usd: priceOf.get(p.productId) ?? null, name: p.name.replace(new RegExp("\\s+-\\s+" + num.replace(/[^\w]/g, "\\$&")), "").trim() });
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
// Virtual packs: which cards of each English set are common, uncommon and so on.
// c common, u uncommon, r rare, h holo, d double rare (ex, V, VMAX), x ultra rare, i illustration rare, s special illustration rare, g gold and secret
try {
  const KINDS = { Common: "c", Uncommon: "u", Rare: "r", "Holo Rare": "h", "Rare Holo": "h", "Radiant Rare": "h", "Amazing Rare": "h", "Rare PRIME": "d", "Rare Holo LV.X": "d", LEGEND: "d", "Double rare": "d", "Holo Rare V": "d", "Holo Rare VMAX": "d", "Holo Rare VSTAR": "d", "ACE SPEC Rare": "d", "Mega Attack Rare": "x",
    "Ultra Rare": "x", "Full Art Trainer": "x", "Shiny rare": "x", "Shiny rare V": "x", "Shiny rare VMAX": "x", "Pikachu Rare": "x", "Illustration rare": "i", "Special illustration rare": "s", "Shiny Ultra Rare": "s", "Hyper rare": "g", "Mega Hyper Rare": "g", "Secret Rare": "g", "Black White Rare": "g", "Futuristic Rare": "g", "RGB Rare": "g" };
  // The price site spells some of them differently
  const US = { "Holo Rare": "h", "Shiny Holo Rare": "x", "Shiny Secret Rare": "s", "Rare Ace": "d", "Classic Collection": "s", "Radiant Rare": "h", "Prism Rare": "h", "Rare BREAK": "d", "Mega Hyper Rare": "g", "Shiny Rare": "x", "Hyper Rare": "g", "Double Rare": "d", "Illustration Rare": "i", "Special Illustration Rare": "s" };
  const usKind = (c) => US[c.rarity] || KINDS[c.rarity] || "c";
  const bySet = new Map(), kindOf = new Map(), inSet = new Map(), n = (s, k) => s[k]?.length || 0, local = (id) => id.slice(id.lastIndexOf("-") + 1);
  for (const c of await dexList("en", "cards")) { const s = setOf(c); if (!pocket(s)) (inSet.get(s) || inSet.set(s, []).get(s)).push(c); }
  for (const [name, k] of Object.entries(KINDS)) for (const c of await dexList("en", `cards?rarity=eq:${encodeURIComponent(name)}`)) {
    if (pocket(setOf(c)) || /\/en\/tcgp\//.test(c.image || "")) continue;
    kindOf.set(c.id, k); if (!c.image) continue;
    const s = bySet.get(setOf(c)) || bySet.set(setOf(c), {}).get(setOf(c)); (s[k] ||= []).push(local(c.id));
  }
  // Sets whose cards have no picture there get one from the price site. [set id, name on the price site]
  const NAMES = [["sm3.5", /^Shining Legends$/], ["sm7.5", /^Dragon Majesty$/], ["cel25", /^Celebrations$/], ["cel25cc", /^Celebrations: Classic/], ["sma", /^Hidden Fates: Shiny/], ["swsh4.5sv", /^Shining Fates: Shiny/], ["swsh9tg", /Brilliant Stars Trainer/], ["swsh10tg", /Astral Radiance Trainer/], ["swsh11tg", /Lost Origin Trainer/], ["swsh12tg", /Silver Tempest Trainer/], ["swsh12.5gg", /Galarian Gallery/], ["30th", /^30th Celebration$/], ["30th-c", /^30th Celebration Classic/], ["det1", /Detective Pikachu/], ["dv1", /^Dragon Vault$/],
    ...["2011bw", "2012bw", "2014xy", "2015xy", "2016xy", "2017sm", "2018sm", "2019sm", "2022swsh", "2023sv", "2024sv"].map((id) => [id, new RegExp(`McDonald.*${id.slice(0, 4)}`)]), ["2021swsh", /McDonald.*(25th|2021)/]];
  const plainName = (t) => t.toLowerCase().normalize("NFD").replace(/[^a-z]/g, "");
  function cardsOf(set) { // every card of a set: [kind, number, picture number if the main site has none]
    const site = NAMES.find((x) => x[0] === set), us = site ? usCards.filter((c) => site[1].test(c.setName)) : [];
    return (inSet.get(set) || []).flatMap((c) => {
      const u = us.find((x) => plainNum(x.num.split("/")[0]) === plainNum(local(c.id)) && plainName(x.name).startsWith(plainName(c.name).slice(0, 4))) || (set === "cel25cc" || set === "30th-c" ? us.find((x) => plainName(x.name).startsWith(plainName(c.name))) : null);
      return c.image || u ? [[kindOf.get(c.id) || (u ? usKind(u) : "c"), local(c.id), c.image ? 0 : u.id]] : [];
    });
  }
  // Packs with fewer than ten cards, and small sets that were hidden inside a bigger set's packs
  const SMALL = { "sm3.5": 10, "sm7.5": 10, cel25: 4, "30th": 5, det1: 4, dv1: 5, ...Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => ["pop" + i, 2])), ...Object.fromEntries(NAMES.filter((x) => /^20\d\d/.test(x[0])).map((x) => [x[0], 4])) };
  const INSIDE = { sm115: "sma", "swsh4.5": "swsh4.5sv", cel25: "cel25cc", swsh9: "swsh9tg", swsh10: "swsh10tg", swsh11: "swsh11tg", swsh12: "swsh12tg", "swsh12.5": "swsh12.5gg", "30th": "30th-c", ex10: "exu" };
  // ---- how often each kind of card turns up ----
  // Nobody publishes the real odds. The Sword & Shield, Scarlet & Violet and Mega Evolution ones were measured by people who opened thousands of packs
  // (mostly TCGplayer's counts), and are "1 in this many packs". Older sets are estimates from what a box of 36 usually had in it.
  const dexRarity = new Map(), RARE_NAMES = { DR: ["Double rare"], ACE: ["ACE SPEC Rare"], UR: ["Ultra Rare", "Full Art Trainer"], IR: ["Illustration rare"], SIR: ["Special illustration rare"], HR: ["Hyper rare", "Mega Hyper Rare", "Black White Rare"], SHINY: ["Shiny rare", "Shiny rare V", "Shiny rare VMAX"], SUR: ["Shiny Ultra Rare"], V: ["Holo Rare V"], VM: ["Holo Rare VMAX", "Holo Rare VSTAR"], RAD: ["Radiant Rare"], AMA: ["Amazing Rare"], FUT: ["Futuristic Rare"], RGB: ["RGB Rare"], MAR: ["Mega Attack Rare"] };
  for (const name of new Set(Object.values(RARE_NAMES).flat())) for (const c of await dexList("en", `cards?rarity=eq:${encodeURIComponent(name)}`)) dexRarity.set(c.id, name);
  const alt = (c) => /alternate/i.test(c.shop?.name || ""), full = (c) => /full art/i.test(c.shop?.name || "");
  const IS = Object.fromEntries(Object.entries(RARE_NAMES).map(([k, names]) => [k, (c) => names.includes(c.rarity)]));
  Object.assign(IS, { IN: (c) => c.inside, ALTV: (c) => c.k === "x" && alt(c), FA: (c) => c.k === "x" && !alt(c), ALTVMAX: (c) => c.k === "g" && alt(c), G: (c) => c.k === "g", FULL: (c) => c.k === "x" && full(c), GX: (c) => c.k === "x", BREAK: (c) => /\bBREAK\b/.test(c.name), STAR: (c) => /\bstar\b|★/i.test(c.shop?.name || "") && "xgr".includes(c.k), SHINING: (c) => /^Shining /.test(c.name) || c.k === "g", TOP: (c) => c.k === "d", H: (c) => c.k === "h", X: (c) => c.k === "x", S: (c) => c.k === "s", D: (c) => c.k === "d", PIKA: (c) => c.name === "Pikachu" && c.k === "h" });
  // a is the last card in the pack (a Rare if nothing better), b is the shiny extra one before it (a normal card if nothing better)
  const sv = (dr, ur, ir, sir, hr, ace) => ({ a: { DR: dr, UR: ur }, b: { ...(ace && { ACE: ace }), IR: ir, SIR: sir, HR: hr } });
  const ss = (v, vm, fa, altv, gold, altvmax, more) => ({ a: { V: v, VM: vm, ...(altv && { ALTV: altv }), FA: fa, ...(altvmax && { ALTVMAX: altvmax }), G: gold, H: 6.2 }, b: more || {} });
  const each = (...n) => 1 / n.reduce((t, x) => t + 1 / x, 0); // "1 in" for several things together
  const ODDS = {
    me06: sv(5, 13, 9, 83, 717), me05: sv(5, 12, 9, 80, 1081), me04: sv(5, 12, 9, 83, 956), me03: sv(5, 12, 9, 81, 1786), me02: sv(5, 12, 9, 80, 1260), me01: sv(5, 12, 9, 101, 1260), "me02.5": { a: { DR: 5, UR: 21, MAR: 30 }, b: { IR: 9, SIR: 70, HR: 540 } },
    "30th": { a: { DR: 4.76, SIR: 20.5, FUT: 120, RGB: 4063 }, b: { IR: 5.07, IN: 9.85 }, e: "PIKA" },
    "sv10.5b": sv(5, 17, 6, 80, 500), "sv10.5w": sv(5, 17, 6, 80, 500), sv10: sv(5, 15, 12, 94, 149), sv09: sv(5, 15, 12, 86, 137), "sv08.5": { a: { DR: 5.6, UR: 13 }, b: { ACE: 21, SIR: 45, HR: 180 } }, sv08: sv(6, 15, 13, 87, 188, 20), sv07: sv(6, 15, 13, 90, 137, 20), "sv06.5": sv(6, 14, 12, 67, 144, 17), sv06: sv(6, 15, 13, 86, 146, 20), sv05: sv(6, 15, 13, 86, 139, 20),
    "sv04.5": { a: { DR: 6, UR: 15 }, b: { SHINY: 4, SUR: 12, IR: 14, SIR: 58, HR: 62 } }, sv04: sv(6, 15, 13, 47, 82), "sv03.5": sv(8, 16, 12, 32, 51), sv03: sv(7, 15, 13, 32, 52), sv02: sv(7, 15, 13, 32, 57), sv01: sv(7, 15, 13, 32, 54),
    "swsh12.5": { a: { V: 8, VM: 19, FA: 48, G: 105, H: 5 }, b: { IN: 2.86, RAD: 22 } }, swsh12: ss(9, 27, each(48, 99), 167, each(79, 106), 0, { IN: 8.3, RAD: 22 }), swsh11: ss(9, 23, each(51, 70), 200, each(78, 132), 0, { IN: 8.1, RAD: 20 }), "swsh10.5": { a: { V: 6, VM: 53, FA: each(21, 333), ALTV: 1000, G: each(38, 63) }, b: { RAD: 17 } }, swsh10: ss(8, 29, each(47, 93), 135, each(78, 132), 0, { IN: 8, RAD: 21 }), swsh9: ss(9, 25, each(48, 54), 150, each(51, 92), 0, { IN: 5.5 }),
    swsh8: ss(9, 30, each(58, 64), 180, each(127, 120), 332), swsh7: ss(9, 18, 36, 91, each(118, 109), 332), swsh6: ss(9, 24, each(56, 78), 128, each(96, 108), 611), swsh5: ss(8, 23, each(55, 72), 159, each(91, 106), 697), "swsh4.5": { a: { V: 9, VM: 19, FA: each(181, 39), G: 91, H: 6.2 }, b: { IN: 4, AMA: 19 } }, swsh4: ss(8, 22, each(36, 82), 0, each(71, 97), 0, { AMA: 18 }), swsh1: ss(7, 43, each(35, 103), 0, each(103, 103), 0),
    cel25: { a: { D: 2.3, X: 20, G: 100 }, b: { IN: 2.6 } }, sm115: { a: { FULL: 40, GX: 7, G: 91, H: 5 }, b: { IN: 3.4 } },
  };
  // The only English sets where people have found god packs (nearly every card is a hit) and demigod packs (three or four are). The cards in them are what
  // people really pulled, but nobody has measured how often they turn up, so 1 in 1,000 or so is a guess from what collectors report.
  const GODS = {
    "sv03.5": () => [[1000, [0, "166,167,198|168,169,199|170,171,200"]]], "sv08.5": ({ s }) => [[2000, [9, "144,146,149,150,153,155,156,161,167"], [1, "074"]], [1000, [3, s]]],
    "sv10.5b": ({ i, s }) => [[1000, [9, i], [1, s]]], "sv10.5w": ({ i, s }) => [[1000, [9, i], [1, s]]], "me02.5": ({ s, mega }) => [[1500, [7, s], [3, mega]], [1000, [2, s], [2, mega]]],
  };
  // For any other set, by the time it came out
  const ERA = [[/^me/, sv(5, 12, 9, 80, 1000)], [/^sv/, sv(6, 15, 13, 86, 140)], [/^swsh/, ss(8, 25, each(45, 85), 0, each(85, 105), 0)], [/^(sm|det)/, { a: { FULL: 23.7, GX: 9, G: 44, H: 6.4 }, b: {} }], [/^(xy|g1|dc)/, { a: { FULL: 36, GX: 10, G: 80, H: 5 }, b: { BREAK: 12 } }], [/^(bw|dv)/, { a: { FULL: 60, GX: 18, G: 72, H: 4 }, b: {} }], [/^(hgss|col)/, { a: { TOP: 7, G: 72, H: 4 }, b: {} }], [/^(dp|pl)\d/, { a: { TOP: 14, G: 72, H: 3.6 }, b: {} }], [/^ex\d/, { a: { STAR: 72, X: 12, G: 72, H: 4 }, b: {} }], [/^(ecard|neo)/, { a: { SHINING: 72, H: 3 }, b: {} }], [/^CBB/, { a: { S: 15, D: 4 }, b: {} }], [/./, { a: { X: 30, D: 6, H: 3 }, b: {} }]];
  const nameOf = new Map([...inSet.values()].flat().map((c) => [c.id, c.name]));
  // Which list on the price site is the same set, so its names ("Full Art", "Alternate Art") and rarities can be used
  const shopSets = new Map(), byShop = new Map(); for (const c of usCards) (byShop.get(c.g.groupId) || byShop.set(c.g.groupId, new Map()).get(c.g.groupId)).set(plainNum(c.num.split("/")[0]), c);
  function shopOf(set) { if (!shopSets.has(set)) { let most = 0, best = null; const cards = inSet.get(set) || []; for (const [, m] of byShop) { const hits = cards.filter((c) => { const u = m.get(plainNum(local(c.id))); return u && tidy(u.name).startsWith(tidy(c.name).slice(0, 5)); }).length; const fit = hits - m.size / 1000; if (hits > cards.length * 0.6 && fit > most) { most = fit; best = m; } } shopSets.set(set, best); } return shopSets.get(set); }
  const packs = [], tidy = (t) => t.toLowerCase().normalize("NFD").replace(/&/g, "and").replace(/[^a-z0-9]/g, "");
  const photos = items.filter((i) => /\bpack\b/i.test(i[1]) && !/case|blister|bundle \[|sleeved|set of|box|display|art bundle|fun pack|poster|sampling|preview|mini tin|special promo|\d+ mini packs/i.test(i[1]));
  function photoOf(id, name) { // the shop photo of the sealed pack
    const n = tidy(name), year = name.match(/McDonald.*(20\d\d)/)?.[1], base = { ecard1: "expedition", ex3: "exdragon" }[id] || n;
    const fits = photos.filter(([, p]) => { const t = tidy(p); return year ? /McDonald/.test(p) && p.includes(year === "2021" ? "25th" : year) : /^usprize/.test(id) ? /Prize Pack Series/.test(p) : t.startsWith(base + "boosterpack") || t.startsWith("xy" + base + "boosterpack") || t.startsWith(base + "minibooster") || t === base + "pack"; });
    return fits.sort((a, b) => /1st edition/i.test(b[1]) - /1st edition/i.test(a[1]) || a[1].length - b[1].length || b[0] - a[0])[0]?.[0];
  }
  // A pack is [id, name, logo, { kind: "card numbers" }, { n: cards in a pack, img: { card: picture number }, pack: picture number of the sealed pack, o: the odds }]
  // The odds are lists of [percent of packs, "a kind" or "card,card,…"] for the last card (a) and the one before it (b), and e is a card every pack has, always last with the best one just before it. "=" in front of a card means it's a whole card id.
  const add = (id, name, logo, cards, size) => {
    const shop = shopOf(id), all = cards.map(([k, c, pic]) => { const inside = c[0] === "=" && !/^(us|CBB)/.test(id), full = c[0] === "=" ? c.slice(1) : `${id}-${c}`, u = inside ? null : shop?.get(plainNum(c)); // older sets call their holos and ex cards just "Rare"
      if (u && k === "r" && /^(ex|ecard|neo|gym|base|lc|sm|xy|bw|g1|dv|dp|pl|hgss)/.test(id)) k = u.rarity === "Holo Rare" ? "h" : /Ultra Rare|Rare Ace/.test(u.rarity) ? "x" : u.rarity === "Secret Rare" ? "g" : k;
      if (id === "30th" && !inside && k === "x" && nameOf.get(full) === "Pikachu") k = "h"; // the 30 Pikachu, one in every pack
      return { k, c, pic, inside, shop: u, name: nameOf.get(full) || "", rarity: inside ? "" : dexRarity.get(full) }; });
    cards = all.map((x) => [x.k, x.c, x.pic]);
    const plan = ODDS[id] || ERA.find(([re]) => re.test(id))[1], left = new Set(all), o = {};
    const pool = (test) => { const list = [...left].filter(IS[test]); for (const x of list) left.delete(x); if (!list.length) return null; const k = list[0].k, whole = list.every((x) => x.k === k) && all.filter((x) => x.k === k).length === list.length; return whole ? k : list.map((x) => x.c).join(","); };
    if (GODS[id]) { // [1 in this many packs, [how many, "cards"]…]. A choice of whole groups is split up with |
      const some = (k, test = () => true) => all.filter((x) => x.k === k && test(x)).map((x) => x.c).join(",");
      o.god = GODS[id]({ i: some("i"), s: some("s"), mega: some("x", IS.MAR) });
    }
    if (plan.e) { const list = [...left].filter(IS[plan.e]); if (list.length > 9) { o.e = list.map((x) => x.c).join(","); for (const x of list) left.delete(x); } else console.log("No guaranteed card found for " + name); }
    for (const slot of ["b", "a"]) o[slot] = Object.entries(plan[slot] || {}).map(([test, n]) => [Number((100 / n).toFixed(4)), pool(test)]).filter((x) => x[1]);
    // Holos: "2" or "1" is how many reverse holos a pack has, "h" means every Rare is a holo and "a" means every card is
    const shiny = /^(sv|me)\d/.test(id) ? "2h" : size === 10 && /^(swsh|sm|xy|bw|g1|dc1|hgss|col|dp|pl|ex|ecard|lc)/.test(id) ? "1" : /^(30th|cel25|det1|dv1)$/.test(id) ? "a" : ""; if (shiny) o.f = shiny;
    // Patterned reverse holos, as [percent of packs, "patterns"] for the first reverse holo (p) and the second (m), and the photo of each one
    const BALLS = { "sv08.5": { p: [[33.1, "P"]], m: [[4.92, "M"]] }, "sv10.5b": { p: [[30.56, "P"], [5.26, "M"]] }, "sv10.5w": { p: [[30.56, "P"], [5.26, "M"]] }, "me02.5": { p: [[79, "PLFQDK"]], m: [[69, "N"]] } }[id], foil = {};
    if (BALLS) {
      const PATTERNS = [["M", /\(Master Ball Pattern\)/], ["P", /\(Poke Ball( Pattern)?\)/], ["N", /\(Energy Symbol Pattern\)/], ["L", /\(Love Ball\)/], ["F", /\(Friend Ball\)/], ["Q", /\(Quick Ball\)/], ["D", /\(Dusk Ball\)/], ["K", /\(Team Rocket\)/]], group = shop && [...shop.values()][0].g.groupId;
      for (const u of usCards) if (u.g.groupId === group) { const code = PATTERNS.find(([, re]) => re.test(u.name))?.[0], card = code && all.find((x) => "curh".includes(x.k) && plainNum(x.c) === plainNum(u.num.split("/")[0])); if (card) (foil[code] ||= []).push(`${card.c}:${u.id}`); }
      Object.assign(o, BALLS); console.log(`${name}: ` + Object.entries(foil).map(([k, v]) => k + v.length).join(" "));
    }
    if (!ODDS[id] || /^(sm|cel)/.test(id)) o.est = 1; // an estimate, not a count
    const rows = {}, img = {}; for (const [k, c, pic] of cards) { (rows[k] ||= []).push(c); if (pic) img[c] = pic; }
    packs.push([id, name, logo || "", Object.fromEntries(Object.entries(rows).map(([k, v]) => [k, v.join(",")])), { o, ...(size !== 10 && { n: size }), ...(Object.keys(foil).length && { foil: Object.fromEntries(Object.entries(foil).map(([k, v]) => [k, v.join(",")])) }), ...(Object.keys(img).length && { img }), ...(photoOf(id, name) && { pack: photoOf(id, name) }) }]);
  };
  for (const s of (await dexList("en", "sets")).reverse()) { // newest first, and only sets that really came in packs
    const r = bySet.get(s.id), full = r && n(r, "c") >= 12 && n(r, "u") >= 8 && n(r, "r") + n(r, "h") + n(r, "d") >= 6; if (!full && !SMALL[s.id]) continue;
    const cards = SMALL[s.id] ? cardsOf(s.id) : Object.entries(r).flatMap(([k, v]) => v.map((c) => [k, c, 0])); if (cards.length < 8) { console.log("No pictures for " + s.name); continue; }
    for (const [k, c, pic] of INSIDE[s.id] ? cardsOf(INSIDE[s.id]) : []) cards.push([INSIDE[s.id] === "30th-c" || INSIDE[s.id] === "cel25cc" ? "s" : /^[curh]$/.test(k) ? "x" : k, `=${INSIDE[s.id]}-${c}`, pic]);
    add(s.id, s.name, s.logo, cards, SMALL[s.id] || 10);
  }
  // Packs that only the price site knows about
  for (const [re, size] of [[/^Trick or Trade/, 3], [/^Prize Pack/, 6], [/^McDonald.*20(2[5-9]|[3-9]\d)/, 4]]) for (const [i, [name]] of extraSets.entries()) if (re.test(name)) {
    const byId = new Map(usCards.map((c) => [c.id, c])), cards = extraCards.filter((c) => c[0] === i).map((c) => [usKind(byId.get(c[3])), "=us:" + c[3], 0]); if (cards.length >= 8) add("us" + plainName(name).slice(0, 20) + (name.match(/20\d\d/)?.[0] || ""), name, "", cards, size);
  }
  // The Chinese Gem Packs: four cards each. Every Pokemon comes in several versions, and the higher the number the rarer it is.
  const zh = asia["zh-cn"], gem = new Map();
  for (const c of zh.cards) { const set = zh.sets[c[0]]; if (/^CBB\d+C$/.test(set[0])) (gem.get(set[0]) || gem.set(set[0], { name: set[1], cards: [] }).get(set[0])).cards.push(c); }
  for (const [id, { name, cards }] of [...gem].sort((a, b) => b[0].localeCompare(a[0], "en", { numeric: true }))) {
    if (cards.length < 60) continue; // the list isn't finished yet
    const top = {}; for (const c of cards) { const g = c[1].slice(0, 2); top[g] = Math.max(top[g] || 0, Number(c[1].slice(2))); }
    add(id, `${name} (Chinese)`, "", cards.map((c) => { const m = top[c[1].slice(0, 2)], at = m < 7 ? 0.5 : (Number(c[1].slice(2)) - 1) / (m - 1); return [at < 0.4 ? "c" : at < 0.6 ? "u" : at < 0.75 ? "r" : at < 0.95 ? "d" : "s", `=zh-cn:${id}-${c[1]}`, 0]; }), 4);
  }
  if (packs.length < 80) throw new Error(`only ${packs.length} sets`);
  try { // keep the outline of every pack photo, made by hand with edges.py
    const old = JSON.parse((await readFile(new URL("./packs-data.js", import.meta.url), "utf8")).replace(/^[^{]*/, "").replace(/;\s*$/, "")), cuts = new Map(old.sets.filter((s) => s[4]?.cut).map((s) => [s[4].pack, s[4].cut]));
    for (const s of packs) if (cuts.has(s[4].pack)) s[4].cut = cuts.get(s[4].pack);
  } catch (e) { console.log("No pack outlines: " + e.message); }
  await writeFile(new URL("./packs-data.js", import.meta.url), "window.PACKS = " + JSON.stringify({ updated: new Date().toISOString(), sets: packs }) + ";\n");
  if (process.env.GITHUB_ACTIONS) (await import("node:child_process")).execFileSync("git", ["add", "packs-data.js"], { cwd: new URL(".", import.meta.url) });
  console.log(`Virtual packs: ${packs.length} sets.`);
} catch (e) { console.log("The virtual packs were not updated: " + e.message); }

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
