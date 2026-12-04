"use strict";

/**
 * ĐỐI KHÁNG - luật chơi (server là nguồn sự thật duy nhất).
 *
 * API giống các game khác của Thù family's zone:
 *   createInitialState(players, options) -> state
 *   handleAction(state, playerId, payload) -> { error } | { logs, roundOver }
 *   getPublicState(state, viewerId) -> object gửi cho từng người chơi
 *
 * Dữ liệu 50 lá nằm trong public/data/doi_khang_cards.json (không sửa chỉ số ở đây).
 * Mọi thứ nhìn thấy được (hiệu ứng, số sát thương...) được gửi cho client dưới dạng
 * state.events: client chỉ việc phát lại, không cần biết luật.
 */

const fs = require("node:fs");
const path = require("node:path");

const DATA = JSON.parse(
  fs.readFileSync(path.join(__dirname, "../public/data/doi_khang_cards.json"), "utf8")
);
const RULES = DATA.meta.rules;
const CARD_DEFS = DATA.cards;
const DEF_BY_ID = new Map(CARD_DEFS.map((c) => [c.id, c]));
const UNIT_DEFS = CARD_DEFS.filter((c) => c.type === "quan");

for (const key of [
  "heroHp", "heroArmorRandom", "startHand", "maxHand", "lanes",
  "summonPointsCap", "secondPlayerFirstTurnBonusPoints", "maxTraps", "fatigueDamageOnReshuffle"
]) {
  if (RULES[key] === undefined) throw new Error(`doi_khang_cards.json thiếu meta.rules.${key}`);
}

const MAX_EVENTS = 80;
let uidCounter = 0;

/* ==========================================================================
   Tiện ích chung
   ========================================================================== */

function shuffle(list, random) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function pick(list, random) {
  return list.length ? list[Math.floor(random() * list.length)] : null;
}

function otherId(state, id) {
  return state.players.find((p) => p.id !== id).id;
}

function nameOf(state, id) {
  return state.players.find((p) => p.id === id)?.name || "Người chơi";
}

function emit(state, type, data = {}) {
  state.events.push({ seq: ++state.seq, type, ...data });
  if (state.events.length > MAX_EVENTS) state.events.splice(0, state.events.length - MAX_EVENTS);
}

function log(state, key, params = {}) {
  state.pendingLogs.push({ key, params });
}

/** Tạo 1 lá "mới tinh" (chỉ số gốc) từ id. Mọi lá đi vào tay/mộ/chồng bài đều là bản mới. */
function makeCard(id) {
  const def = DEF_BY_ID.get(id);
  if (!def) throw new Error(`Không có lá ${id}`);
  const card = {
    uid: `dk_${++uidCounter}`,
    id: def.id,
    name: def.name,
    faction: def.faction,
    type: def.type,
    cost: def.cost,
    keywords: def.keywords || [],
    effects: def.effects || [],
    trigger: def.trigger || null
  };
  if (def.type === "quan") {
    card.atk = def.atk;
    card.hp = def.hp;
    card.maxHp = def.hp;
  }
  return card;
}

function makeUnit(id, turnNo) {
  const unit = makeCard(id);
  unit.attacked = false;
  unit.summonedTurnNo = turnNo;
  return unit;
}

function giapOf(unit) {
  let total = 0;
  for (const k of unit.keywords) if (k.startsWith("giap:")) total += Number(k.split(":")[1]) || 0;
  return total;
}

const hasKeyword = (unit, key) => unit.keywords.includes(key);

/** ATK hiện tại = ATK + 1 nếu có đồng đội cùng tộc trên sân (đồng đội). */
function currentAttack(state, side, lane) {
  const unit = state.sides[side].lanes[lane];
  if (!unit) return 0;
  const hasAlly = state.sides[side].lanes.some((u, i) => u && i !== lane && u.faction === unit.faction);
  return unit.atk + (hasAlly ? 1 : 0);
}

/* ==========================================================================
   Máu / giáp / thắng thua
   ========================================================================== */

function endGame(state, winnerId) {
  if (state.phase === "ended") return;
  state.phase = "ended";
  state.winnerId = winnerId || "draw";
  state.roundOver = {
    winnerId: winnerId || null,
    scoreDelta: Object.fromEntries(state.players.map((p) => [p.id, p.id === winnerId ? 1 : 0]))
  };
  emit(state, "gameOver", { winnerId: winnerId || null });
  if (winnerId) log(state, "dk_win", { player: nameOf(state, winnerId) });
  else log(state, "dk_drawGame", {});
}

function checkWinner(state) {
  if (state.phase === "ended") return;
  const dead = state.players.filter((p) => state.sides[p.id].hp <= 0);
  if (!dead.length) return;
  if (dead.length === 2) endGame(state, null);
  else endGame(state, otherId(state, dead[0].id));
}

function damageHero(state, side, amount) {
  if (amount <= 0 || state.phase === "ended") return 0;
  const hero = state.sides[side];
  const absorbed = Math.min(hero.armor, amount);
  hero.armor -= absorbed;
  const dealt = amount - absorbed;
  hero.hp -= dealt;
  emit(state, "damage", { side, lane: null, hero: true, amount: dealt, armor: absorbed });
  checkWinner(state);
  return dealt;
}

/** Gây sát thương lên quân (có tính Giáp). Chưa xử lý chết - gọi resolveDeaths sau. */
function damageUnit(state, side, lane, amount) {
  const unit = state.sides[side].lanes[lane];
  if (!unit || amount <= 0) return 0;
  const dealt = Math.max(0, amount - giapOf(unit));
  unit.hp -= dealt;
  emit(state, "damage", { side, lane, hero: false, amount: dealt, blocked: dealt < amount });
  return dealt;
}

/* ==========================================================================
   Rút bài (chung 1 chồng), hết bài thì xáo mộ
   ========================================================================== */

function reshuffleGraveyards(state) {
  const all = state.players.flatMap((p) => state.sides[p.id].graveyard);
  if (!all.length) return false;
  for (const p of state.players) state.sides[p.id].graveyard = [];
  state.drawPile = shuffle(all.map((c) => makeCard(c.id)), state.random);
  emit(state, "fatigue", { amount: RULES.fatigueDamageOnReshuffle });
  log(state, "dk_fatigue", { amount: RULES.fatigueDamageOnReshuffle });
  for (const p of state.players) damageHero(state, p.id, RULES.fatigueDamageOnReshuffle);
  return true;
}

function drawCards(state, side, count) {
  for (let i = 0; i < count; i++) {
    if (state.phase === "ended") return;
    if (!state.drawPile.length) reshuffleGraveyards(state);
    if (state.phase === "ended" || !state.drawPile.length) return;
    state.sides[side].hand.push(state.drawPile.pop());
    emit(state, "draw", { side });
  }
}

/* ==========================================================================
   Mục tiêu (target)
   ========================================================================== */

/** Lá này cần chọn mục tiêu kiểu gì? (ví dụ "chosen_enemy_unit") */
function targetSpecOf(card, when) {
  const effect = (card.effects || []).find((e) => e.when === when && e.target?.startsWith("chosen_"));
  return effect ? effect.target : null;
}

/** Danh sách mục tiêu hợp lệ, tính theo góc nhìn của `me`: side = "ally" | "enemy". */
function legalTargets(state, me, spec) {
  const list = [];
  const addUnits = (side, rel) => {
    state.sides[side].lanes.forEach((u, lane) => {
      if (u) list.push({ kind: "unit", side: rel, lane });
    });
  };
  const enemy = otherId(state, me);
  if (spec === "chosen_enemy_unit") addUnits(enemy, "enemy");
  else if (spec === "chosen_ally_unit") addUnits(me, "ally");
  else if (spec === "chosen_unit") {
    addUnits(me, "ally");
    addUnits(enemy, "enemy");
  } else if (spec === "chosen_unit_or_hero") {
    addUnits(me, "ally");
    addUnits(enemy, "enemy");
    list.push({ kind: "hero", side: "ally" }, { kind: "hero", side: "enemy" });
  }
  return list;
}

/** Đổi mục tiêu client gửi lên thành tham chiếu tuyệt đối; null nếu không hợp lệ. */
function resolveTargetPayload(state, me, spec, target) {
  const legal = legalTargets(state, me, spec);
  if (!legal.length) return { ok: true, ref: null };
  if (!target || typeof target !== "object") return { ok: false };
  const match = legal.find(
    (t) => t.kind === target.kind && t.side === target.side &&
      (t.kind === "hero" || t.lane === target.lane)
  );
  if (!match) return { ok: false };
  const side = match.side === "ally" ? me : otherId(state, me);
  if (match.kind === "hero") return { ok: true, ref: { kind: "hero", side } };
  return { ok: true, ref: { kind: "unit", side, lane: match.lane, unit: state.sides[side].lanes[match.lane] } };
}

function aliveRef(state, ref) {
  if (!ref) return false;
  if (ref.kind === "hero") return true;
  return state.sides[ref.side].lanes[ref.lane] === ref.unit && ref.unit !== null;
}

function unitRefs(state, side) {
  const refs = [];
  state.sides[side].lanes.forEach((unit, lane) => {
    if (unit) refs.push({ kind: "unit", side, lane, unit });
  });
  return refs;
}

function resolveEffectTargets(state, effect, ctx) {
  switch (effect.target) {
    case "self":
      return ctx.unit ? [{ kind: "unit", side: ctx.owner, lane: ctx.lane, unit: ctx.unit }] : [];
    case "all_ally_units":
      return unitRefs(state, ctx.owner);
    case "all_enemy_units":
      return unitRefs(state, otherId(state, ctx.owner));
    case "all_units":
      return [...unitRefs(state, ctx.owner), ...unitRefs(state, otherId(state, ctx.owner))];
    case "trigger_unit":
      return ctx.trigger && aliveRef(state, ctx.trigger) ? [ctx.trigger] : [];
    default:
      if (effect.target?.startsWith("chosen_")) return ctx.target && aliveRef(state, ctx.target) ? [ctx.target] : [];
      return [];
  }
}

/* ==========================================================================
   Hiệu ứng
   ========================================================================== */

function transformUnit(state, ref, effect) {
  const old = ref.unit;
  if (!old) return;
  let costs;
  if (effect.mode === "cost_plus_1") costs = [old.cost + 1, old.cost];
  else if (effect.mode === "cost_plus_minus_1") {
    costs = shuffle([old.cost - 1, old.cost + 1], state.random);
    costs.push(old.cost);
  } else if (effect.mode === "fixed_cost") costs = [effect.cost, old.cost];
  else costs = [old.cost];

  let chosen = null;
  for (const cost of costs) {
    chosen = pick(UNIT_DEFS.filter((d) => d.cost === cost && d.id !== old.id), state.random);
    if (chosen) break;
  }
  if (!chosen) return;

  const fresh = makeUnit(chosen.id, state.turnNo);
  state.sides[ref.side].lanes[ref.lane] = fresh;
  state.sides[ref.side].graveyard.push(makeCard(old.id));
  emit(state, "transform", { side: ref.side, lane: ref.lane, fromId: old.id, toId: fresh.id, uid: fresh.uid });
  log(state, "dk_transform", { from: old.name, to: fresh.name });
  ref.unit = fresh;
}

function runEffect(state, effect, ctx) {
  if (state.phase === "ended") return;
  const owner = ctx.owner;
  const amount = Number(effect.amount) || 0;

  switch (effect.do) {
    case "heal_hero": {
      const hero = state.sides[owner];
      const healed = Math.min(RULES.heroHp - hero.hp, amount);
      hero.hp += healed;
      emit(state, "heal", { side: owner, amount: healed });
      break;
    }
    case "gain_hero_armor":
      state.sides[owner].armor += amount;
      emit(state, "armor", { side: owner, amount });
      break;
    case "damage_hero":
      damageHero(state, otherId(state, owner), amount);
      break;
    case "damage_unit":
    case "damage_any":
      for (const ref of resolveEffectTargets(state, effect, ctx)) {
        if (ref.kind === "hero") damageHero(state, ref.side, amount);
        else damageUnit(state, ref.side, ref.lane, amount);
      }
      break;
    case "draw":
      drawCards(state, owner, amount);
      break;
    case "buff":
      for (const ref of resolveEffectTargets(state, effect, ctx)) {
        const atk = Number(effect.atk) || 0;
        const hp = Number(effect.hp) || 0;
        ref.unit.atk += atk;
        ref.unit.hp += hp;
        ref.unit.maxHp += hp;
        emit(state, "buff", { side: ref.side, lane: ref.lane, atk, hp });
      }
      break;
    case "debuff_atk":
      for (const ref of resolveEffectTargets(state, effect, ctx)) {
        const before = ref.unit.atk;
        ref.unit.atk = Math.max(0, before - amount);
        emit(state, "buff", { side: ref.side, lane: ref.lane, atk: ref.unit.atk - before, hp: 0 });
      }
      break;
    case "add_points_this_turn":
      if (owner === state.turnPlayerId) {
        state.points += amount;
        emit(state, "points", { side: owner, amount });
      }
      break;
    case "return_from_graveyard": {
      const grave = state.sides[owner].graveyard;
      const typeWanted = effect.filter?.type || "quan";
      const pool = grave.filter((c) => c.type === typeWanted && (effect.filter?.maxCost === undefined || c.cost <= effect.filter.maxCost));
      const chosen = pick(pool, state.random);
      if (chosen) {
        grave.splice(grave.indexOf(chosen), 1);
        state.sides[owner].hand.push(makeCard(chosen.id));
        emit(state, "returnToHand", { side: owner, id: chosen.id });
        log(state, "dk_returnCard", { player: nameOf(state, owner), card: chosen.name });
      }
      break;
    }
    case "steal_random_card": {
      const victim = otherId(state, owner);
      const hand = state.sides[victim].hand;
      const stolen = pick(hand, state.random);
      if (stolen) {
        hand.splice(hand.indexOf(stolen), 1);
        state.sides[owner].hand.push(stolen);
        emit(state, "steal", { from: victim, to: owner });
        log(state, "dk_steal", { player: nameOf(state, owner) });
      }
      break;
    }
    case "transform":
      for (const ref of resolveEffectTargets(state, effect, ctx)) transformUnit(state, ref, effect);
      break;
    case "negate_attack":
      state.flags.negateAttack = true;
      break;
    case "negate_spell":
      state.flags.negateSpell = true;
      break;
    default:
      break; // "return_self_to_hand" được xử lý trong resolveDeaths
  }
}

function applyEffects(state, card, when, ctx) {
  for (const effect of card.effects || []) {
    if (effect.when === when) runEffect(state, effect, ctx);
  }
}

/* ==========================================================================
   Chết & bẫy
   ========================================================================== */

/** Gom mọi quân hết máu, cho chết cùng lúc, rồi xử lý hiệu ứng "khi chết" và bẫy. Lặp đến khi ổn định. */
function resolveDeaths(state) {
  for (let guard = 0; guard < 40 && state.phase !== "ended"; guard++) {
    const dead = [];
    for (const p of state.players) {
      state.sides[p.id].lanes.forEach((unit, lane) => {
        if (unit && unit.hp <= 0) dead.push({ side: p.id, lane, unit });
      });
    }
    if (!dead.length) return;

    for (const d of dead) {
      state.sides[d.side].lanes[d.lane] = null;
      emit(state, "death", { side: d.side, lane: d.lane, id: d.unit.id });
      log(state, "dk_unitDies", { card: d.unit.name });
      const goesToHand = d.unit.effects.some((e) => e.when === "on_death" && e.do === "return_self_to_hand");
      if (goesToHand) {
        state.sides[d.side].hand.push(makeCard(d.unit.id));
        emit(state, "returnToHand", { side: d.side, id: d.unit.id });
      } else {
        state.sides[d.side].graveyard.push(makeCard(d.unit.id));
      }
    }
    for (const d of dead) {
      applyEffects(state, d.unit, "on_death", { owner: d.side, lane: d.lane, unit: d.unit });
    }
    for (const d of dead) {
      triggerTraps(state, "ally_unit_dies", d.side, {
        trigger: { kind: "unit", side: d.side, lane: d.lane, unit: d.unit }
      });
    }
  }
}

/** Kích hoạt các bẫy của `owner` có điều kiện `trigger`. Bẫy mới úp chưa kích hoạt trong cùng lượt. */
function triggerTraps(state, trigger, owner, ctx = {}) {
  const traps = state.sides[owner].traps;
  for (let i = 0; i < traps.length && state.phase !== "ended"; i++) {
    const trap = traps[i];
    if (trap.card.trigger !== trigger || trap.setTurn === state.turnNo) continue;
    traps.splice(i, 1);
    i--;
    state.sides[owner].graveyard.push(makeCard(trap.card.id));
    emit(state, "trap", { side: owner, id: trap.card.id });
    log(state, "dk_trapTriggered", { player: nameOf(state, owner), card: trap.card.name });
    applyEffects(state, trap.card, "on_trigger", { owner, trigger: ctx.trigger });
  }
}

/* ==========================================================================
   Lượt chơi
   ========================================================================== */

function startTurn(state, side) {
  state.turnPlayerId = side;
  state.turns[side] += 1;
  state.turnNo += 1;
  const bonus = state.turns[side] === 1 ? RULES.secondPlayerFirstTurnBonusPoints : 0;
  state.points = Math.min(RULES.summonPointsCap, state.turns[side]) + bonus;
  state.phase = "main";
  for (const unit of state.sides[side].lanes) if (unit) unit.attacked = false;
  emit(state, "turn", { side, points: state.points });
  log(state, "dk_turn", { player: nameOf(state, side) });
  drawCards(state, side, 1);
}

function finishTurn(state, side) {
  state.sides[side].lanes.forEach((unit, lane) => {
    if (unit) applyEffects(state, unit, "end_turn_self", { owner: side, lane, unit });
  });
  resolveDeaths(state);
  if (state.phase === "ended") return;
  state.phase = "main";
  startTurn(state, otherId(state, side));
}

/* ==========================================================================
   Tạo ván
   ========================================================================== */

function createInitialState(players, options = {}) {
  if (!Array.isArray(players) || players.length !== 2 || players[0].id === players[1].id) {
    throw new Error("Đối Kháng cần đúng 2 người chơi có ID khác nhau.");
  }
  const random = options.random || Math.random;
  const [lo, hi] = RULES.heroArmorRandom;

  const state = {
    players: players.map((p) => ({ id: p.id, name: p.name })),
    sides: {},
    drawPile: shuffle(CARD_DEFS.map((d) => makeCard(d.id)), random),
    turnPlayerId: null,
    firstPlayerId: null,
    turnNo: 1,
    turns: {},
    points: 1,
    phase: "main",
    discardNeeded: 0,
    winnerId: null,
    roundOver: null,
    flags: { negateAttack: false, negateSpell: false },
    events: [],
    seq: 0,
    pendingLogs: [],
    random
  };

  for (const p of players) {
    state.sides[p.id] = {
      hp: RULES.heroHp,
      armor: lo + Math.floor(random() * (hi - lo + 1)),
      lanes: Array(RULES.lanes).fill(null),
      hand: state.drawPile.splice(-RULES.startHand),
      graveyard: [],
      traps: []
    };
    state.turns[p.id] = 0;
  }

  const first = random() < 0.5 ? players[0].id : players[1].id;
  state.firstPlayerId = first;
  state.turnPlayerId = first;
  state.turns[first] = 1; // lượt đầu của người đi trước (không rút bài, có 1 điểm)
  state.points = Math.min(RULES.summonPointsCap, 1);
  emit(state, "start", { firstPlayerId: first });
  log(state, "dk_start", { player: nameOf(state, first) });
  return state;
}

/* ==========================================================================
   Quân có thể đánh gì?
   ========================================================================== */

function canAttack(state, side, lane) {
  const unit = state.sides[side].lanes[lane];
  if (!unit || state.phase !== "main" || state.turnPlayerId !== side) return false;
  if (unit.attacked) return false;
  if (unit.summonedTurnNo === state.turnNo && !hasKeyword(unit, "lao")) return false;
  return currentAttack(state, side, lane) > 0;
}

function attackTargets(state, side, lane) {
  const enemy = otherId(state, side);
  const lanes = state.sides[enemy].lanes;
  const targets = [];
  for (const l of [lane - 1, lane, lane + 1]) {
    if (l >= 0 && l < RULES.lanes && lanes[l]) targets.push({ kind: "unit", lane: l });
  }
  if (!lanes[lane]) targets.push({ kind: "hero" });
  return targets;
}

/* ==========================================================================
   Hành động của người chơi
   ========================================================================== */

function finishAction(state) {
  const logs = state.pendingLogs.splice(0);
  return { logs, roundOver: state.roundOver || undefined };
}

function handleAction(state, playerId, payload = {}) {
  const fail = (error) => {
    state.pendingLogs.length = 0;
    return { error };
  };
  if (!state || !state.sides[playerId]) return fail("invalidMove");
  if (state.phase === "ended") return fail("invalidMove");
  if (playerId !== state.turnPlayerId) return fail("notYourTurn");

  const me = playerId;
  const enemy = otherId(state, me);
  const mySide = state.sides[me];
  const { type } = payload;

  /* ---- bỏ bài khi quá 8 lá ---- */
  if (state.phase === "discard") {
    if (type !== "discard") return fail("mustDiscard");
    const i = mySide.hand.findIndex((c) => c.uid === payload.uid);
    if (i < 0) return fail("invalidMove");
    const [card] = mySide.hand.splice(i, 1);
    mySide.graveyard.push(makeCard(card.id));
    emit(state, "discard", { side: me, id: card.id });
    state.discardNeeded -= 1;
    if (state.discardNeeded <= 0) finishTurn(state, me);
    return finishAction(state);
  }

  /* ---- kết thúc lượt ---- */
  if (type === "end_turn") {
    if (mySide.hand.length > RULES.maxHand) {
      state.phase = "discard";
      state.discardNeeded = mySide.hand.length - RULES.maxHand;
      return finishAction(state);
    }
    finishTurn(state, me);
    return finishAction(state);
  }

  /* ---- triệu hồi / phép / úp bẫy ---- */
  if (type === "summon" || type === "cast" || type === "set_trap") {
    const index = mySide.hand.findIndex((c) => c.uid === payload.uid);
    if (index < 0) return fail("invalidMove");
    const card = mySide.hand[index];
    const expected = { summon: "quan", cast: "phep", set_trap: "bay" }[type];
    if (card.type !== expected) return fail("invalidMove");
    if (card.cost > state.points) return fail("notEnoughPoints");

    if (type === "set_trap") {
      if (mySide.traps.length >= RULES.maxTraps) return fail("trapLimit");
      mySide.hand.splice(index, 1);
      state.points -= card.cost;
      mySide.traps.push({ card, setTurn: state.turnNo });
      emit(state, "trapSet", { side: me });
      log(state, "dk_setTrap", { player: nameOf(state, me) });
      return finishAction(state);
    }

    const spec = targetSpecOf(card, type === "summon" ? "on_summon" : "on_play");
    const resolved = spec ? resolveTargetPayload(state, me, spec, payload.target) : { ok: true, ref: null };
    if (!resolved.ok) return fail("invalidTarget");

    if (type === "summon") {
      const lane = payload.lane;
      if (!Number.isInteger(lane) || lane < 0 || lane >= RULES.lanes || mySide.lanes[lane]) {
        return fail("invalidLane");
      }
      mySide.hand.splice(index, 1);
      state.points -= card.cost;
      const unit = makeUnit(card.id, state.turnNo);
      mySide.lanes[lane] = unit;
      emit(state, "summon", { side: me, lane, id: unit.id, uid: unit.uid });
      log(state, "dk_summon", { player: nameOf(state, me), card: unit.name });

      triggerTraps(state, "enemy_summons", enemy, { trigger: { kind: "unit", side: me, lane, unit } });
      if (unit.cost >= 5) {
        triggerTraps(state, "enemy_summons_cost_gte_5", enemy, { trigger: { kind: "unit", side: me, lane, unit } });
      }
      resolveDeaths(state);
      if (state.phase !== "ended" && mySide.lanes[lane] === unit) {
        applyEffects(state, unit, "on_summon", { owner: me, lane, unit, target: resolved.ref });
      }
      resolveDeaths(state);
      return finishAction(state);
    }

    /* phép */
    mySide.hand.splice(index, 1);
    state.points -= card.cost;
    mySide.graveyard.push(makeCard(card.id));
    emit(state, "spell", { side: me, id: card.id });
    log(state, "dk_cast", { player: nameOf(state, me), card: card.name });
    triggerTraps(state, "enemy_casts_spell", enemy, {});
    if (state.flags.negateSpell) {
      state.flags.negateSpell = false;
      emit(state, "negated", { side: me });
      log(state, "dk_negated", { card: card.name });
    } else {
      applyEffects(state, card, "on_play", { owner: me, target: resolved.ref });
    }
    resolveDeaths(state);
    return finishAction(state);
  }

  /* ---- tấn công ---- */
  if (type === "attack") {
    const from = payload.fromLane;
    if (!Number.isInteger(from) || from < 0 || from >= RULES.lanes) return fail("invalidMove");
    const unit = mySide.lanes[from];
    if (!unit) return fail("invalidMove");
    if (!canAttack(state, me, from)) return fail("cannotAttack");

    const t = payload.target || {};
    const options = attackTargets(state, me, from);
    const valid = options.find((o) => o.kind === t.kind && (o.kind === "hero" || o.lane === t.lane));
    if (!valid) return fail("invalidTarget");

    unit.attacked = true;
    const targetLane = valid.kind === "unit" ? valid.lane : null;
    emit(state, "attack", { side: me, lane: from, targetKind: valid.kind, targetLane, id: unit.id });
    log(state, valid.kind === "hero" ? "dk_attackHero" : "dk_attack", { player: nameOf(state, me), card: unit.name });

    triggerTraps(state, "enemy_attacks", enemy, { trigger: { kind: "unit", side: me, lane: from, unit } });
    resolveDeaths(state);
    if (state.phase === "ended") return finishAction(state);
    if (state.flags.negateAttack) {
      state.flags.negateAttack = false;
      emit(state, "negated", { side: me });
      log(state, "dk_negated", { card: unit.name });
      return finishAction(state);
    }
    if (mySide.lanes[from] !== unit) return finishAction(state);

    if (valid.kind === "hero") {
      triggerTraps(state, "hero_attacked_directly", enemy, { trigger: { kind: "unit", side: me, lane: from, unit } });
      resolveDeaths(state);
      if (state.phase === "ended") return finishAction(state);
      if (mySide.lanes[from] !== unit) return finishAction(state);
      damageHero(state, enemy, currentAttack(state, me, from));
    } else {
      const defender = state.sides[enemy].lanes[targetLane];
      if (defender) {
        const attackerAtk = currentAttack(state, me, from);
        const defenderAtk = currentAttack(state, enemy, targetLane);
        const defenderHpBefore = defender.hp;
        const dealtToDefender = damageUnit(state, enemy, targetLane, attackerAtk);
        const dealtToAttacker = damageUnit(state, me, from, defenderAtk);
        if (dealtToDefender > 0 && hasKeyword(unit, "chi_mang")) defender.hp = Math.min(defender.hp, 0);
        if (dealtToAttacker > 0 && hasKeyword(defender, "chi_mang")) unit.hp = Math.min(unit.hp, 0);
        if (hasKeyword(unit, "xuyen") && dealtToDefender > defenderHpBefore) {
          damageHero(state, enemy, dealtToDefender - defenderHpBefore);
        }
      }
    }
    resolveDeaths(state);
    return finishAction(state);
  }

  return fail("invalidMove");
}

/* ==========================================================================
   Trạng thái gửi cho từng người chơi
   ========================================================================== */

function publicUnit(state, side, lane, own) {
  const unit = state.sides[side].lanes[lane];
  if (!unit) return null;
  const view = {
    uid: unit.uid,
    id: unit.id,
    atk: unit.atk,
    hp: unit.hp,
    maxHp: unit.maxHp,
    currentAtk: currentAttack(state, side, lane),
    summonedNow: unit.summonedTurnNo === state.turnNo
  };
  if (own) {
    view.canAttack = canAttack(state, side, lane);
    view.targets = view.canAttack ? attackTargets(state, side, lane) : [];
  }
  return view;
}

function handCardView(state, me, card) {
  const myTurn = state.turnPlayerId === me && state.phase === "main";
  const side = state.sides[me];
  let playable = myTurn && card.cost <= state.points;
  if (playable && card.type === "quan") playable = side.lanes.some((u) => !u);
  if (playable && card.type === "bay") playable = side.traps.length < RULES.maxTraps;
  const spec = card.type === "bay" ? null : targetSpecOf(card, card.type === "quan" ? "on_summon" : "on_play");
  return {
    uid: card.uid,
    id: card.id,
    playable,
    targetSpec: spec,
    targets: spec ? legalTargets(state, me, spec) : []
  };
}

function getPublicState(state, viewerId) {
  const enemyId = otherId(state, viewerId);
  const view = (id, own) => {
    const s = state.sides[id];
    return {
      id,
      hp: s.hp,
      armor: s.armor,
      handCount: s.hand.length,
      trapCount: s.traps.length,
      lanes: s.lanes.map((_, lane) => publicUnit(state, id, lane, own)),
      graveyard: s.graveyard.map((c) => ({ uid: c.uid, id: c.id })),
      hand: own ? s.hand.map((c) => handCardView(state, id, c)) : undefined,
      traps: own ? s.traps.map((t) => ({ uid: t.card.uid, id: t.card.id })) : undefined
    };
  };
  return {
    me: view(viewerId, true),
    opponent: view(enemyId, false),
    turnPlayerId: state.turnPlayerId,
    firstPlayerId: state.firstPlayerId,
    turnCount: state.turns[state.turnPlayerId],
    points: state.points,
    maxPoints: RULES.summonPointsCap,
    maxHand: RULES.maxHand,
    phase: state.phase,
    discardNeeded: state.discardNeeded,
    drawPileCount: state.drawPile.length,
    winnerId: state.winnerId,
    roundOver: state.roundOver,
    seq: state.seq,
    events: state.events.slice(-40)
  };
}

module.exports = {
  createInitialState,
  handleAction,
  getPublicState,
  CARD_DATA: DATA,
  RULES,
  currentAttack,
  canAttack,
  attackTargets,
  // dùng cho test / mô phỏng
  __test: { makeCard, makeUnit, resolveDeaths, damageHero, startTurn, legalTargets, targetSpecOf }
};
