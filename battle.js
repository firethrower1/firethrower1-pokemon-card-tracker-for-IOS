// The battle rules, with no screen in here. Twenty cards, at most two of the same name, first to 3 points.
// Each turn you draw a card and get 1 energy to attach. Basics go on the bench (3 spaces), evolutions go on top of them,
// and an attack ends your turn. A knock-out is worth 1 point, 2 for an ex, V or GX and 3 for a Mega ex, VMAX or Tag Team.
const Battle = (() => {
  const DECK = 20, SAME = 2, BENCH = 3, GOAL = 3, MOST = 10, LIMIT = 30, WEAK = 20;
  const plain = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const STATUS = { asleep: "Asleep", paralyzed: "Paralyzed", confused: "Confused", poisoned: "Poisoned", burned: "Burned" };

  // ---- Trainer cards the game knows how to play ----
  const TRAINERS = [
    { id: "draw", name: /^(professor|cheren|hop$|tierno|hau$|shauna|bianca|nemona|friends in|poke kid|youngster)/, supporter: true, text: "Draw 2 cards." },
    { id: "gust", name: /^(boss s orders|lysandre$|guzma$|sabrina$|counter catcher|gust of wind|pokemon catcher|cross switcher)/, supporter: true, text: "Switch in one of your opponent's benched Pokémon." },
    { id: "ball", name: /(^| )(poke|great|ultra|nest|quick|level|premier|luxury|dusk|timer|heavy|dive|repeat|friend|love|moon|fast|lure|buddy buddy)( |)(ball|poffin)( |$)/, text: "Put a random Basic Pokémon from your deck into your hand." },
    { id: "heal", name: /^(super |hyper |max |full )?(potion|restore)$/, text: "Heal one of your Pokémon." },
    { id: "switch", name: /^(switch|escape rope|bird keeper|switch cart)$/, text: "Switch your Active Pokémon with one on your bench." },
  ];
  const trainer = (name) => { const n = plain(name), t = TRAINERS.find((x) => x.name.test(n)); return t && { ...t, amount: /^max|^full/.test(n) ? 999 : /^hyper/.test(n) ? 60 : /^super/.test(n) ? 40 : 20 }; };

  // ---- what an attack's words do ----
  const N = (s) => ({ a: 1, an: 1, one: 1, two: 2, three: 3, four: 4 }[s] ?? Number(s)), WORDS = "(paralyzed|asleep|confused|poisoned|burned)";
  function effects(text) {
    const t = String(text || "").toLowerCase().replace(/\([^)]*\)/g, " ").replace(/pok[eé]mon/g, "pokemon").replace(/[’]/g, "'").replace(/\s+/g, " "), e = {}; let m;
    if (!t) return e;
    if (/flip a coin\. if tails, this attack does nothing/.test(t)) e.miss = true;
    if ((m = t.match(/flip (a|\d+|two|three|four) coins?\.? .*?(\d+) (more )?damage (?:plus \d+ more damage )?(?:for each heads|times the number of heads)/))) Object.assign(e, { coins: N(m[1]), each: +m[2], plus: !!m[3] });
    else if ((m = t.match(/flip a coin until you get tails\. .*?(\d+) (more )?damage (?:for each heads|times)/))) Object.assign(e, { coins: 99, each: +m[1], plus: !!m[2] });
    else if ((m = t.match(/flip a coin\. if heads, this attack does (?:\d+ damage plus )?(\d+) more damage/))) Object.assign(e, { coins: 1, each: +m[1], plus: true });
    if ((m = t.match(new RegExp(`(flip a coin\\. if heads, )?(?:your opponent's active pokemon|the defending pokemon) is now ${WORDS}(?: and ${WORDS})?`)))) Object.assign(e, { status: [m[2], m[3]].filter(Boolean), statusCoin: !!m[1] });
    if ((m = t.match(new RegExp(`this pokemon is now ${WORDS}`)))) e.selfStatus = m[1];
    if ((m = t.match(/heal (\d+) damage from this pokemon/))) e.heal = +m[1];
    if ((m = t.match(/(?:does|do) (\d+) damage to (?:itself|himself|herself)/))) e.recoil = +m[1];
    if ((m = t.match(/discard (all|an|a|\d+|two|three)(?: \{?\w*\}?)? energy(?: cards?)?(?: attached to| from) (?!your opponent|the defending)/))) e.burn = m[1] === "all" ? 99 : N(m[1]);
    if ((m = t.match(/(flip a coin\. if heads, )?discard (?:an|a|1) (?:\{?\w*\}? )?energy(?: card)? (?:from|attached to) (?:your opponent's active|the defending)/))) e.strip = m[1] ? "coin" : "yes";
    if ((m = t.match(/draw (a|\d+|two|three) cards?/)) && !/until/.test(t)) e.draw = N(m[1]);
    if ((m = t.match(/(\d+) (more )?damage for each (?:\{?\w*\}? )?energy attached to (this pokemon|your opponent's active pokemon|both active pokemon)/))) Object.assign(e, { perEnergy: +m[1], from: m[3][0] === "t" ? "me" : m[3][0] === "y" ? "foe" : "both", plus: !!m[2] });
    if ((m = t.match(/(\d+) (more )?damage for each damage counter on this pokemon/))) Object.assign(e, { perHurt: +m[1], plus: !!m[2] });
    if ((m = t.match(/(\d+) (more )?damage for each (?:of your )?benched pokemon/))) Object.assign(e, { perBench: +m[1], both: /both yours/.test(String(text).toLowerCase()), plus: !!m[2] });
    if ((m = t.match(/(\d+) (more )?damage for each \{?c(?:olorless)?\}? in your opponent's active pokemon's retreat cost/))) Object.assign(e, { perRetreat: +m[1], plus: !!m[2] });
    if ((m = t.match(/if this pokemon has any damage counters on it, this attack does (\d+) more damage/))) e.ifHurt = +m[1];
    if ((m = t.match(/if your opponent's active pokemon is an evolution pokemon, this attack does (\d+) more damage/))) e.ifEvolved = +m[1];
    if ((m = t.match(/if your opponent's active pokemon is (?:a )?pokemon (?:ex|v), this attack does (\d+) more damage/))) e.ifEx = +m[1];
    if ((m = t.match(/(?:also )?does (\d+) damage to (each|\d) of your opponent's (benched )?pokemon/))) Object.assign(e, { spread: +m[1], all: m[2] === "each" });
    else if ((m = t.match(/(?:put|place) (\d+) damage counters? on (?:1 of )?your opponent's (?:benched )?pokemon/))) Object.assign(e, { spread: 10 * m[1], all: false });
    if (/during your next turn, this pokemon can't (?:attack|use)/.test(t)) e.tired = true;
    if ((m = t.match(/this pokemon takes (\d+) less damage/))) e.shield = +m[1];
    if (/prevent all damage (?:from and effects of attacks )?done to this pokemon/.test(t) && !/from (?:burned|evolution)|by attacks from/.test(t)) e.guard = /flip a coin\. if heads/.test(t) || e.miss ? "coin" : "yes";
    if (/the defending pokemon can't retreat/.test(t)) e.trap = true;
    if (/switch this pokemon with (?:1|one) of your benched/.test(t)) e.leave = true;
    return e;
  }

  // ---- reading a card ----
  const NEXT = { basic: 0, stage1: 1, stage2: 2, vmax: 1, vstar: 1, mega: 1, break: 2, levelup: 1 };
  function info(card, d) {
    const name = card.name, n = plain(name), t = trainer(name);
    if (d?.category && !/^pok[eé]mon$|^ポケモン$/i.test(d.category) || (!d && t)) return t ? { kind: "trainer", trainer: t } : null;
    const stage = String(d?.stage || "Basic").toLowerCase().replace(/[^a-z0-9]/g, "");
    let from = d?.evolveFrom || ""; if (!from && /vmax|vstar/.test(stage)) from = name.replace(/\s+(VMAX|VSTAR)$/i, " V");
    const step = from && !/fossil|amber|^old |plate/i.test(from) ? NEXT[stage] ?? 0 : 0; // fossils aren't in the game, so what comes from them counts as a Basic
    const three = /\b(vmax|tag team|v union)\b/.test(n + " " + plain(d?.suffix)) || /^(mega|m) .* ex$/.test(n), two = /\b(ex|gx|v|vstar)$/.test(n) || /\b(ex|gx|v)\b/i.test(d?.suffix || "");
    const attacks = (d?.attacks || []).map((a) => { const text = typeof a.effect === "string" ? a.effect : "", raw = String(a.damage ?? ""), fx = effects(text), base = parseInt(raw, 10) || 0; return { name: a.name || "Attack", cost: (a.cost || []).slice(0, 5).map((c) => c || "Colorless"), base, sign: /[×x]$/.test(raw) ? "×" : /\+$/.test(raw) ? "+" : "", text, fx }; }).filter((a) => a.base || Object.keys(a.fx).length);
    return { kind: "mon", hp: Math.max(30, Math.min(400, Number(d?.hp) || 70)), type: d?.types?.[0] || "Colorless", step, from: step ? plain(from) : "", points: three ? 3 : two ? 2 : 1, weak: (d?.weaknesses || []).map((w) => w.type), retreat: Math.min(4, Number(d?.retreat) || (d && "retreat" in d ? 0 : 1)), attacks: attacks.length ? attacks : [{ name: "Tackle", cost: ["Colorless"], base: 30, sign: "", text: "", fx: {} }] };
  }

  // ---- decks ----
  const best = (i, type) => Math.max(0, ...i.attacks.filter((a) => a.cost.every((c) => c === "Colorless" || c === type)).map((a) => (a.base || 20) * (a.fx.miss ? 0.55 : 1) * (a.sign === "×" ? 1.2 : 1) / (0.6 + 0.4 * Math.max(1, a.cost.length))));
  /** The best 20-card deck out of some cards: one energy type, whole evolution lines, then Trainers. known: [{ c: {id,name,n}, i: info }] */
  function build(known, fill = []) {
    const mons = known.filter((k) => k.i.kind === "mon"), left = new Map(), byName = new Map();
    for (const k of mons) { const n = plain(k.c.name); (byName.get(n) || byName.set(n, []).get(n)).push(k); }
    const types = [...new Set(mons.flatMap((k) => k.i.attacks.flatMap((a) => a.cost)))].filter((t) => t !== "Colorless"); if (!types.length) types.push("Colorless");
    const line = (k, depth = 0) => { if (!k.i.step) return [k]; if (depth > 3) return null; const under = (byName.get(k.i.from) || []).map((u) => line(u, depth + 1)).find(Boolean); return under && [...under, k]; };
    let top = null;
    for (const type of types) {
      const lines = mons.map((k) => ({ k, l: line(k) })).filter((x) => x.l).map((x) => { const value = x.k.i.hp * 0.5 + best(x.k.i, type) * 2.2 - (x.k.i.points - 1) * 30 - x.k.i.step * 22; return { ...x, value: best(x.k.i, type) ? value : value * 0.25 }; }).sort((a, b) => b.value - a.value);
      const deck = {}, names = {}; let size = 0, score = 0;
      const put = (k, n) => { const nm = plain(k.c.name); for (; n > 0 && size < 14 && (deck[k.c.id] || 0) < k.c.n && (names[nm] || 0) < SAME; n--) { deck[k.c.id] = (deck[k.c.id] || 0) + 1; names[nm] = (names[nm] || 0) + 1; size++; } };
      for (const { l, value } of lines) { const need = l.filter((k) => !(names[plain(k.c.name)] >= SAME)).length * 2; if (size >= 14 || (need > 14 - size && need > 2)) continue; const was = size; for (const k of l) put(k, SAME); score += value * (size - was) / l.length; }
      if (!top || score > top.score) top = { deck, names, size, score, type };
    }
    const deck = top?.deck || {}, names = top?.names || {}; let size = top?.size || 0;
    for (const k of [...known.filter((x) => x.i.kind === "trainer"), ...fill]) for (let n = Math.min(SAME, k.c.n); n > 0 && size < DECK && (names[plain(k.c.name)] || 0) < SAME && (deck[k.c.id] || 0) < k.c.n; n--) { deck[k.c.id] = (deck[k.c.id] || 0) + 1; names[plain(k.c.name)] = (names[plain(k.c.name)] || 0) + 1; size++; }
    return deck;
  }

  // ---- the game ----
  const other = (s) => (s === "me" ? "foe" : "me");
  class Game {
    constructor(me, foe, first, luck = Math.random) {
      this.luck = luck; this.turn = first; this.count = 0; this.phase = "setup"; this.winner = ""; this.say = ""; this.events = []; this.serial = 0;
      this.me = this.side(me); this.foe = this.side(foe);
    }
    side({ name, deck }) {
      const cards = this.shuffle(deck.map((c) => ({ ...c, key: ++this.serial }))), hand = cards.splice(0, 5);
      if (!hand.some((c) => this.basic(c))) { const k = cards.findIndex((c) => this.basic(c)); if (k >= 0) { cards.push(hand.pop()); hand.push(...cards.splice(k, 1)); } } // you always start with a Basic
      const want = {}; for (const c of deck) if (c.i.kind === "mon") for (const a of c.i.attacks) for (const t of a.cost) if (t !== "Colorless") want[t] = (want[t] || 0) + 1;
      const total = Object.values(want).reduce((a, b) => a + b, 0), types = Object.keys(want).filter((t) => want[t] >= total * 0.2).sort((a, b) => want[b] - want[a]).slice(0, 3);
      const s = { name, deck: this.shuffle(cards), hand, active: null, bench: [], gone: 0, points: 0, zone: "", next: "", types: types.length ? types : ["Colorless"], supporter: false, retreated: false, turns: 0 };
      s.next = this.pick(s.types); return s;
    }
    shuffle(list) { const a = [...list]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(this.luck() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
    pick(list) { return list[Math.floor(this.luck() * list.length)]; }
    basic(c) { return c.i.kind === "mon" && !c.i.step; }
    heads() { const h = this.luck() < 0.5; this.events.push({ kind: "coin", heads: h }); return h; }
    who(s) { return s === "me" ? "Your" : `${this.foe.name}'s`; }
    mons(s) { return [this[s].active, ...this[s].bench].filter(Boolean); }
    make(c) { return { ...c, hp: c.i.hp, max: c.i.hp, energy: [], since: this.count, under: [], status: "", poison: false, burn: false, tired: 0, shield: 0, guard: 0, trap: 0 }; }

    // choosing who starts
    place(s, key) { const p = this[s], k = p.hand.findIndex((c) => c.key === key), c = p.hand[k]; if (this.phase !== "setup" || !c || !this.basic(c) || (p.active && p.bench.length >= BENCH)) return false; p.hand.splice(k, 1); const m = this.make(c); if (p.active) p.bench.push(m); else p.active = m; return true; }
    unplace(s, key) { const p = this[s]; if (this.phase !== "setup") return; const m = this.mons(s).find((x) => x.key === key); if (!m) return; if (p.active === m) p.active = p.bench.shift() || null; else p.bench.splice(p.bench.indexOf(m), 1); const { hp, max, energy, since, under, status, poison, burn, tired, shield, guard, trap, ...c } = m; p.hand.push(c); }
    begin() { if (this.phase !== "setup" || !this.me.active) return; for (const c of [...this.foe.hand].filter((c) => this.basic(c)).sort((a, b) => b.i.hp - a.i.hp)) this.place("foe", c.key); this.phase = "play"; this.say = this.turn === "me" ? "Heads! You go first." : `Tails! ${this.foe.name} goes first.`; this.start(); }
    start() {
      const p = this[this.turn]; this.count++; p.turns++; p.supporter = false; p.retreated = false;
      if (p.deck.length && p.hand.length < MOST) p.hand.push(p.deck.shift());
      p.zone = this.count === 1 ? "" : p.next; if (this.count > 1) p.next = this.pick(p.types); // whoever goes first gets no energy on their first turn
    }

    // what you can do
    evolves(s, c, m) { return this.phase === "play" && c.i.kind === "mon" && c.i.step > 0 && this[s].turns > 1 && m.since < this.count && plain(m.name) === c.i.from; }
    targets(s, c) { return this.mons(s).filter((m) => this.evolves(s, c, m)); }
    canPlay(s, c) {
      const p = this[s], q = this[other(s)]; if (this.phase !== "play" || this.turn !== s) return false;
      if (c.i.kind === "mon") return c.i.step ? this.targets(s, c).length > 0 : p.bench.length < BENCH;
      const t = c.i.trainer; if (t.supporter && p.supporter) return false;
      return t.id === "draw" ? p.deck.length > 0 : t.id === "gust" ? q.bench.length > 0 : t.id === "ball" ? p.deck.some((x) => this.basic(x)) : t.id === "heal" ? this.mons(s).some((m) => m.hp < m.max) : p.bench.length > 0;
    }
    cost(m) { return m.i.retreat; }
    canRetreat(s) { const p = this[s], m = p.active; return this.phase === "play" && this.turn === s && !!m && p.bench.length > 0 && !p.retreated && !/asleep|paralyzed/.test(m.status) && !(m.trap >= this.count) && m.energy.length >= this.cost(m); }
    pays(m, a) { const have = [...m.energy]; for (const c of a.cost) if (c !== "Colorless") { const k = have.indexOf(c); if (k < 0) return false; have.splice(k, 1); } return have.length >= a.cost.filter((c) => c === "Colorless").length; }
    canAttack(s, a) { const m = this[s].active; return this.phase === "play" && this.turn === s && !!m && !/asleep|paralyzed/.test(m.status) && m.tired < this.count && this.pays(m, a); }
    /** What an attack is likely to do, for its button and for the computer */
    guess(s, a, against) {
      const m = this[s].active, t = against || this[other(s)].active, e = a.fx; if (!m || !t) return 0; let n = this.amount(s, a, m, t) + (e.coins ? (e.coins > 9 ? 1 : e.coins / 2) * e.each : 0);
      if (n && t.i.weak.includes(m.i.type)) n += WEAK; return Math.round((e.miss ? n / 2 : n));
    }
    amount(s, a, m, t) { // before coins and weakness
      const e = a.fx; let n = a.sign === "×" && (e.coins || e.perEnergy || e.perHurt || e.perBench || e.perRetreat) ? 0 : a.base; if (e.coins && !e.plus) n = 0;
      if (e.perEnergy) n += e.perEnergy * ((e.from !== "foe" ? m.energy.length : 0) + (e.from !== "me" ? t.energy.length : 0));
      if (e.perHurt) n += e.perHurt * Math.floor((m.max - m.hp) / 10);
      if (e.perBench) n += e.perBench * (this[s].bench.length + (e.both ? this[other(s)].bench.length : 0));
      if (e.perRetreat) n += e.perRetreat * t.i.retreat;
      if (e.ifHurt && m.hp < m.max) n += e.ifHurt; if (e.ifEvolved && t.i.step) n += e.ifEvolved; if (e.ifEx && t.i.points > 1) n += e.ifEx;
      return n;
    }

    // doing it
    play(s, key, target) { // target: the key of the Pokemon it's used on, when it needs one
      const p = this[s], q = this[other(s)], k = p.hand.findIndex((c) => c.key === key), c = p.hand[k]; if (!c || !this.canPlay(s, c)) return false;
      const on = this.mons(s).find((m) => m.key === target);
      if (c.i.kind === "mon" && !c.i.step) { p.bench.push(this.make(c)); this.say = `${this.who(s)} ${c.name} joined the bench.`; }
      else if (c.i.kind === "mon") {
        const m = on && this.evolves(s, c, on) ? on : this.targets(s, c)[0], hurt = m.max - m.hp, old = m.name;
        Object.assign(m, { under: [...m.under, m.id], id: c.id, name: c.name, img: c.img, i: c.i, max: c.i.hp, hp: Math.max(10, c.i.hp - hurt), since: this.count, status: "", poison: false, burn: false, tired: 0, trap: 0 }); this.events.push({ kind: "evolve", key: m.key }); this.say = `${this.who(s)} ${old} evolved into ${c.name}!`;
      } else {
        const t = c.i.trainer; let did = c.name;
        if (t.id === "heal") { const m = on || this.mons(s).sort((a, b) => (b.max - b.hp) - (a.max - a.hp))[0]; if (m.hp >= m.max) return false; const n = Math.min(t.amount, m.max - m.hp); m.hp += n; this.events.push({ kind: "heal", key: m.key, n }); did += ` healed ${m.name} by ${n}`; }
        if (t.id === "switch" || t.id === "gust") { const side = t.id === "switch" ? s : other(s), z = this[side], n = z.bench.findIndex((m) => m.key === target); if (n < 0) return false; this.swap(side, n); did += t.id === "switch" ? ` brought in ${z.active.name}` : ` pulled in ${z.active.name}`; }
        if (t.id === "ball") { const n = p.deck.findIndex((x) => this.basic(x)); p.hand.push(...p.deck.splice(n, 1)); p.deck = this.shuffle(p.deck); did += " found a Basic Pokémon"; }
        if (t.id === "draw") { for (let n = 0; n < 2 && p.deck.length && p.hand.length <= MOST; n++) p.hand.push(p.deck.shift()); did += " drew 2 cards"; }
        if (t.supporter) p.supporter = true; p.gone++; this.say = `${this.who(s)} ${did}.`;
      }
      p.hand.splice(p.hand.findIndex((x) => x.key === key), 1); return true;
    }
    swap(s, n) { const p = this[s], old = p.active; p.active = p.bench[n]; if (old) { old.status = ""; old.poison = old.burn = false; old.trap = old.tired = old.shield = old.guard = 0; p.bench[n] = old; } else p.bench.splice(n, 1); }
    attach(s, key) { const p = this[s], m = this.mons(s).find((x) => x.key === key); if (this.phase !== "play" || this.turn !== s || !p.zone || !m) return false; m.energy.push(p.zone); this.say = `${this.who(s)} ${m.name} got 1 ${p.zone} energy.`; p.zone = ""; return true; }
    retreat(s, key) {
      const p = this[s], n = p.bench.findIndex((m) => m.key === key); if (n < 0 || !this.canRetreat(s)) return false;
      const m = p.active; this.drop(m, this.cost(m)); this.swap(s, n); p.retreated = true; this.say = `${this.who(s)} ${m.name} retreated for ${p.active.name}.`; return true;
    }
    drop(m, n) { for (; n > 0 && m.energy.length; n--) { const spare = m.energy.findIndex((e) => !m.i.attacks.some((a) => a.cost.includes(e))); m.energy.splice(spare < 0 ? m.energy.length - 1 : spare, 1); } }
    hurt(s, m, n) { if (n <= 0) return; m.hp = Math.max(0, m.hp - n); this.events.push({ kind: "hit", key: m.key, n }); }
    status(m, x) { if (x === "poisoned") m.poison = true; else if (x === "burned") m.burn = true; else m.status = x; }
    attack(s, k) {
      const p = this[s], o = other(s), q = this[o], m = p.active, a = m?.i.attacks[k]; if (!a || !this.canAttack(s, a)) return false;
      const t = q.active, e = a.fx; this.say = `${this.who(s)} ${m.name} used ${a.name}`;
      if (m.status === "confused" && !this.heads()) { this.say += ", but it was confused and missed."; this.finish(s); return true; }
      if (e.miss && !this.heads()) { this.say += ", but the coin was tails."; this.finish(s); return true; }
      let n = this.amount(s, a, m, t); if (e.coins) { let h = 0; if (e.coins > 9) while (h < 12 && this.heads()) h++; else for (let i = 0; i < e.coins; i++) h += this.heads(); n += h * e.each; }
      const strong = n > 0 && t.i.weak.includes(m.i.type); if (strong) n += WEAK;
      const safe = t.guard >= this.count; if (safe) n = 0; else if (n && t.shield && t.shieldTo >= this.count) n = Math.max(0, n - t.shield);
      this.say += n ? ` for ${n}${strong ? ". It's super effective!" : "."}` : safe ? `, but ${t.name} was protected.` : "."; this.hurt(o, t, n);
      if (!safe && e.status && (!e.statusCoin || this.heads())) for (const x of e.status) { this.status(t, x); this.say += ` ${t.name} is ${STATUS[x]}.`; }
      if (e.selfStatus) this.status(m, e.selfStatus);
      if (e.heal) { const h = Math.min(e.heal, m.max - m.hp); if (h > 0) { m.hp += h; this.events.push({ kind: "heal", key: m.key, n: h }); } }
      if (e.recoil) this.hurt(s, m, e.recoil);
      if (e.burn) this.drop(m, e.burn);
      if (!safe && e.strip && t.energy.length && (e.strip === "yes" || this.heads())) t.energy.pop();
      if (e.spread) { const list = q.bench.length ? q.bench : a.base ? [] : [t]; for (const x of e.all ? [...list] : list.length ? [this.pick(list)] : []) this.hurt(o, x, e.spread); }
      if (e.draw) for (let i = 0; i < e.draw && p.deck.length && p.hand.length < MOST; i++) p.hand.push(p.deck.shift());
      if (e.tired) m.tired = this.count + 2; if (e.shield) { m.shield = e.shield; m.shieldTo = this.count + 1; } if (e.guard && (e.guard === "yes" || this.heads())) m.guard = this.count + 1; if (e.trap) t.trap = this.count + 1;
      if (e.leave && p.bench.length && m.hp > 0) this.swap(s, Math.floor(this.luck() * p.bench.length));
      this.finish(s); return true;
    }
    pass(s) { if (this.phase !== "play" || this.turn !== s) return false; this.say = s === "me" ? "You ended your turn." : `${this.foe.name} ended their turn.`; this.finish(s); return true; }
    finish(s) { // knock-outs, then what poison, burns and sleep do, then the other person's turn
      this.phase = "end"; this.after = () => { if (this.checked) return this.next(); this.checked = true; for (const x of ["me", "foe"]) { const m = this[x].active; if (!m) continue; if (m.poison) { this.hurt(x, m, 10); } if (m.burn) { this.hurt(x, m, 20); if (this.heads()) m.burn = false; } if (m.status === "asleep" && this.heads()) m.status = ""; if (m.status === "paralyzed" && x === s) m.status = ""; } this.clear(s); };
      this.checked = false; this.clear(s);
    }
    clear(s) { // takes knocked out Pokemon off the board
      for (const x of [other(s), s]) { const p = this[x], q = this[other(x)]; for (const m of this.mons(x)) if (m.hp <= 0) { q.points += m.i.points; p.gone += 1 + m.under.length; this.say += ` ${m.name} is knocked out!`; if (p.active === m) p.active = null; else p.bench.splice(p.bench.indexOf(m), 1); } }
      const lost = ["me", "foe"].filter((x) => this[other(x)].points >= GOAL || !this.mons(x).length);
      if (lost.length) { this.phase = "over"; this.winner = lost.length > 1 ? (this.me.points === this.foe.points ? "draw" : this.me.points > this.foe.points ? "me" : "foe") : other(lost[0]); return; }
      this.need(s);
    }
    need(s) { // somebody may have to choose a new Active Pokemon
      if (!this.foe.active) { const list = this.foe.bench, n = list.indexOf([...list].sort((a, b) => this.worth(b) - this.worth(a))[0]); this.swap("foe", n); }
      if (!this.me.active) { if (this.me.bench.length === 1) this.swap("me", 0); else { this.phase = "choose"; return; } }
      this.after();
    }
    choose(key) { const n = this.me.bench.findIndex((m) => m.key === key); if (this.phase !== "choose" || n < 0) return false; this.swap("me", n); this.phase = "end"; this.after(); return true; }
    next() { if (this.count >= LIMIT) { this.phase = "over"; this.winner = "draw"; return; } this.turn = other(this.turn); this.phase = "play"; this.start(); }
    giveUp() { if (this.phase !== "over") { this.phase = "over"; this.winner = "foe"; } }

    // ---- the computer's turn, one move at a time ----
    worth(m) { return m.hp + m.energy.length * 40 + Math.max(0, ...m.i.attacks.filter((a) => this.pays(m, a)).map((a) => a.base + 20)); }
    step(s = "foe") {
      const p = this[s], q = this[other(s)], m = p.active; if (this.phase !== "play" || this.turn !== s) return false;
      const ko = (a, t) => this.guess(s, a, t) >= t.hp, now = m.i.attacks.filter((a) => this.canAttack(s, a));
      for (const c of p.hand) if (c.i.kind === "mon" && this.canPlay(s, c) && (c.i.step || p.bench.length < 2 || c.i.hp >= 80 || p.hand.length > 5)) return this.play(s, c.key);
      for (const c of p.hand) if (c.i.kind === "trainer" && this.canPlay(s, c)) {
        const t = c.i.trainer;
        if (t.id === "draw" || t.id === "ball") return this.play(s, c.key);
        if (t.id === "heal") { const x = [m, ...p.bench].find((x) => x.max - x.hp >= Math.min(20, t.amount)); if (x) return this.play(s, c.key, x.key); }
        if (t.id === "gust" && !now.some((a) => ko(a, q.active))) { const x = q.bench.find((x) => now.some((a) => ko(a, x))); if (x) return this.play(s, c.key, x.key); }
        if (t.id === "switch" && !now.length && !p.zone) { const x = p.bench.find((x) => x.i.attacks.some((a) => a.base && this.pays(x, a))); if (x) return this.play(s, c.key, x.key); }
      }
      if (p.zone) {
        const short = (x) => { const big = [...x.i.attacks].sort((a, b) => b.base - a.base)[0]; if (this.pays(x, big)) return 0; const typed = big.cost.filter((c) => c === p.zone).length > x.energy.filter((e) => e === p.zone).length, room = big.cost.includes("Colorless"); return typed || room ? 1 : 0; };
        const on = short(m) && m.hp > 30 ? m : [...p.bench].filter(short).sort((a, b) => this.worth(b) - this.worth(a))[0] || m; return this.attach(s, on.key);
      }
      if (this.canRetreat(s) && !now.length) { const x = [...p.bench].filter((x) => x.i.attacks.some((a) => a.base && this.pays(x, a))).sort((a, b) => this.worth(b) - this.worth(a))[0]; if (x) return this.retreat(s, x.key); }
      if (now.length) return this.attack(s, m.i.attacks.indexOf([...now].sort((a, b) => (ko(b, q.active) - ko(a, q.active)) || this.guess(s, b) - this.guess(s, a))[0]));
      return this.pass(s);
    }
  }
  return { DECK, SAME, BENCH, GOAL, STATUS, plain, trainer, effects, info, build, Game, other };
})();
if (typeof module !== "undefined") module.exports = Battle;
