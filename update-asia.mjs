// Rebuilds asia-extra.json: Korean, Traditional Chinese and Simplified Chinese cards, including brand new sets.
// GitHub runs it once a week. Run it yourself with:  node update-asia.mjs   and then:  node update-sealed.mjs
//
// Korean and Traditional Chinese: PTCG-database by Weihang Ren (MIT licence), github.com/type-null/PTCG-database
// Simplified Chinese: set lists from Bulbapedia (CC BY-NC-SA 2.5), bulbapedia.bulbagarden.net. Credit it, and don't sell the app.
import { readFile, writeFile, mkdtemp, readdir, rm } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const FILE = new URL("./asia-extra.json", import.meta.url);
const old = existsSync(FILE) ? JSON.parse(await readFile(FILE, "utf8")) : { pages: {}, simplified: {} };
const out = { ...old };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------- Korean and Traditional Chinese ---------- */
async function readFolder(dir) {
  const sets = [], at = new Map(), cards = [], seen = new Set();
  for (const folder of (await readdir(dir)).sort()) for (const file of (await readdir(path.join(dir, folder))).sort()) {
    let c; try { c = JSON.parse(await readFile(path.join(dir, folder, file), "utf8")); } catch { continue; }
    const num = String(c.number ?? "").trim(); if (!c.name || !/\d/.test(num) || /^(none|no_set)$/.test(folder)) continue;
    if (!at.has(folder)) { at.set(folder, sets.length); sets.push([folder, String(c.set_full_name || folder).replace(/\s+/g, " ").trim().slice(0, 60), Number(c.set_total) || 0]); }
    const key = folder + "|" + num; if (seen.has(key)) continue; seen.add(key);
    cards.push([at.get(folder), num, String(c.name).trim(), Number(c.pokedex_number) || 0]); // [set, number, name, Pokedex number]
  }
  return { sets, cards };
}
try {
  const dir = await mkdtemp(path.join(tmpdir(), "cards-"));
  const res = await fetch("https://codeload.github.com/type-null/PTCG-database/tar.gz/refs/heads/main"); if (!res.ok) throw new Error("HTTP " + res.status);
  await writeFile(path.join(dir, "all.tgz"), Buffer.from(await res.arrayBuffer()));
  execFileSync("tar", ["xzf", "all.tgz", "--strip-components=1", "--wildcards", "*/data_ko/*", "*/data_tc/*"], { cwd: dir });
  for (const [lang, folder] of [["ko", "data_ko"], ["zh-tw", "data_tc"]]) {
    const list = await readFolder(path.join(dir, folder));
    if (list.cards.length < 5000 || list.cards.length < 0.9 * (old[lang]?.cards.length || 0)) throw new Error(`${lang}: only ${list.cards.length} cards`);
    out[lang] = list; console.log(`${lang}: ${list.cards.length} cards in ${list.sets.length} sets`);
  }
  await rm(dir, { recursive: true, force: true });
} catch (e) { console.log("Korean and Traditional Chinese were not updated: " + e.message); }

/* ---------- Simplified Chinese ---------- */
async function wiki(params) { // Bulbapedia asks for at least 5 seconds between pages
  for (let go = 1; ; go++) {
    await sleep(5000);
    const res = await fetch("https://bulbapedia.bulbagarden.net/w/api.php?" + new URLSearchParams({ format: "json", ...params }), { headers: { "User-Agent": "CardDexListBuilder/1.0 (free fan app, weekly check)" } });
    if (res.ok) return res.json();
    if (go === 3) throw new Error("Bulbapedia: HTTP " + res.status);
    await sleep(15000);
  }
}
function parsePage(text, page, list = "setlist") {
  const info = (k) => (text.match(new RegExp(`\\|\\s*${k}\\s*=\\s*([^\\n|]+)`)) || [])[1]?.trim() || "";
  const pageCode = info("alt").split("/")[0], found = []; let set = null;
  for (const line of text.split("\n")) {
    const head = line.match(new RegExp(`^\\{\\{${list}/header\\|(.*)`, "i"));
    if (head) {
      let title = (head[1].match(/title=([^|}]+)/) || [])[1]?.trim() || info("setname"); const picture = (head[1].match(/image=SetSymbol ?([^|}]+?)\.png/) || [])[1] || "";
      let code = /^C[SBM]/.test(picture) ? picture : pageCode || title;
      const promo = title.match(/^([A-Za-z0-9]+-P) (Unnumbered)?/), partner = title.match(/First Partner.* Vol\. (\d+)/);
      if (promo) code = promo[1] + (promo[2] ? "x" : ""); else if (partner) code = "30thFP" + partner[1];
      // These pages also list the English and Japanese versions
      if (/\(TCG\)$/.test(page) && !/ SC$/.test(picture) && !/Simplified Chinese/.test(title) && !/^C[SBM]/.test(code)) { set = null; continue; }
      if (/ SC$/.test(picture)) code = "30thC";
      set = { title, code: /^C[SBM]/.test(code) ? code.replace(/C?$/, "C") : code, cards: [] }; found.push(set); continue; // cards print the code with a C on the end
    }
    const row = line.match(new RegExp(`^\\{\\{${list}/entry\\|([^|]*)\\|[^|]*\\|(.*)`, "i")); if (!row || !set) continue;
    const num = row[1].replace(/\s+/g, ""), n = num.match(/^(\d+[a-z]?)(?:\/(.*))?$/i); if (!n) continue;
    const name = (row[2].match(/^\{\{TCG ID\|[^|]*\|([^|}]+)/i) || row[2].match(/^\{\{(?:TCG|DL)\|([^|}]+)/i) || row[2].match(/^\[\[([^|\]]+?)(?: \([^)]*\))?(?:\||\]\])/) || row[2].match(/^([^|{[<]+)/) || [])[1]?.trim();
    if (name) set.cards.push([n[1], name, /^\d+$/.test(n[2] || "") ? Number(n[2]) : 0]);
  }
  const name = page.replace(/ \([^)]*\)$/, ""), lists = found.filter((s) => s.cards.length);
  for (const s of lists) if (lists.length === 1) s.title = name; else if (/^Happy Set/.test(s.title)) s.title = name.replace(/ Happy Set$/, "") + ": " + s.title;
  return lists.length || list !== "setlist" ? lists : parsePage(text, page, "halfdecklist"); // some gift boxes are written as a deck
}
try {
  const links = await wiki({ action: "query", titles: "Template:Simplified Chinese Releases", prop: "links", pllimit: "500", redirects: 1 });
  const titles = Object.values(links.query.pages).flatMap((p) => p.links || []).filter((l) => l.ns === 0).map((l) => l.title);
  if (titles.length < 40) throw new Error("the list of sets looks wrong");
  const latest = {};
  for (let i = 0; i < titles.length; i += 50) for (const p of Object.values((await wiki({ action: "query", titles: titles.slice(i, i + 50).join("|"), prop: "revisions", rvprop: "ids" })).query.pages)) if (p.revisions) latest[p.title] = p.revisions[0].revid;
  out.pages = { ...old.pages }; out.simplified = { ...old.simplified };
  let changed = 0;
  for (const [title, rev] of Object.entries(latest)) if (old.pages[title] !== rev) { // only read pages that are new or were edited
    const saved = process.env.PAGES && path.join(process.env.PAGES, title.replaceAll("/", "_") + ".txt");
    const text = saved && existsSync(saved) ? await readFile(saved, "utf8") : (await wiki({ action: "parse", page: title, prop: "wikitext", redirects: 1 })).parse?.wikitext["*"];
    if (!text) continue;
    const sets = parsePage(text, title); changed++; out.pages[title] = rev;
    if (sets.length || !out.simplified[title]) out.simplified[title] = sets;
  }
  const owner = new Map(); // two sets can print the same code, so the later one gets a name added to keep them apart
  for (const [page, sets] of Object.entries(out.simplified)) for (const s of sets) {
    const me = page + "|" + s.title;
    if ((owner.get(s.code) ?? me) !== me) s.code += "." + page.replace(/[^A-Za-z0-9].*$/, "");
    while ((owner.get(s.code) ?? me) !== me) s.code += "b";
    owner.set(s.code, me);
  }
  console.log(`zh-cn: ${changed} pages changed, ${Object.values(out.simplified).flat().reduce((n, s) => n + s.cards.length, 0)} cards`);
} catch (e) { out.pages = old.pages; out.simplified = old.simplified; console.log("Simplified Chinese was not updated: " + e.message); }

await writeFile(FILE, JSON.stringify(out) + "\n");
