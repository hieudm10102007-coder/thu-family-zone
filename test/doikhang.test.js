"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const game = require("../games/doikhang");

const { makeCard, makeUnit } = game.__test;
const PLAYERS = [{ id: "a", name: "A" }, { id: "b", name: "B" }];

function seeded(seed) {
  let x = seed >>> 0;
  return () => {
    x = (x + 0x6d2b79f5) >>> 0;
    let t = x;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Ván mới, người "a" đi trước, bàn trống, tay trống, giáp 0 để dễ tính sát thương. */
function fresh(seed = 1) {
  const state = game.createInitialState(PLAYERS, { random: seeded(seed) });
  state.firstPlayerId = "a";
  state.turnPlayerId = "a";
  state.turns = { a: 1, b: 0 };
  state.turnNo = 10;
  state.points = 8;
  for (const id of ["a", "b"]) {
    Object.assign(state.sides[id], { armor: 0, hp: 20, hand: [], lanes: [null, null, null, null], graveyard: [], traps: [] });
  }
  return state;
}

function put(state, side, lane, id, patch = {}) {
  const unit = makeUnit(id, 1); // ra sân từ lượt cũ => có thể đánh
  Object.assign(unit, patch);
  state.sides[side].lanes[lane] = unit;
  return unit;
}

function give(state, side, id) {
  const card = makeCard(id);
  state.sides[side].hand.push(card);
  return card;
}

const act = (state, who, payload) => game.handleAction(state, who, payload);
const flip = (state) => act(state, state.turnPlayerId, { type: "end_turn" });

/* ---------------------------------------------------------------- dữ liệu */

test("bộ bài có đúng 50 lá, id không trùng, mỗi lá có ảnh webp", () => {
  const cards = game.CARD_DATA.cards;
  assert.equal(cards.length, 50);
  assert.equal(new Set(cards.map((c) => c.id)).size, 50);
  for (const c of cards) {
    assert.ok(fs.existsSync(path.join(__dirname, "../public/cards", `${c.id}.webp`)), `thiếu ảnh ${c.id}`);
  }
});

test("mọi quân đúng ngân sách chỉ số 2×chi phí+1 (đã tính từ khóa và hiệu ứng)", () => {
  // Giá trị hiệu ứng khớp với bảng khi cân bằng (xem README)
  const effectValue = {
    long_04: 3, long_08: 2, long_09: 2, long_10: 2, linh_02: 2, linh_05: 3, linh_07: 5, linh_08: 4,
    linh_10: 2, tho_05: 2, tho_08: 4, hoa_01: 1, hoa_03: 4, hoa_08: 3, hoa_09: 3,
    bong_05: 3, bong_06: 3, bong_07: 1, bong_08: 4
  };
  const kw = (ks) => ks.reduce((t, k) => t + (k.startsWith("giap:") ? 2 * Number(k.split(":")[1]) : { lao: 2, chi_mang: 3, xuyen: 1 }[k]), 0);
  for (const c of game.CARD_DATA.cards.filter((x) => x.type === "quan")) {
    assert.equal(c.atk + c.hp + kw(c.keywords) + (effectValue[c.id] || 0), 2 * c.cost + 1, `${c.id} lệch ngân sách`);
  }
});

/* ---------------------------------------------------------------- khởi tạo */

test("khởi tạo: 6 lá mỗi người, chồng chung 38 lá, 20 máu, giáp 2-6", () => {
  for (let seed = 1; seed <= 30; seed++) {
    const s = game.createInitialState(PLAYERS, { random: seeded(seed) });
    assert.equal(s.sides.a.hand.length, 6);
    assert.equal(s.sides.b.hand.length, 6);
    assert.equal(s.drawPile.length, 38);
    assert.equal(s.sides.a.hp, 20);
    assert.ok(s.sides.a.armor >= 2 && s.sides.a.armor <= 6);
    assert.ok(s.sides.b.armor >= 2 && s.sides.b.armor <= 6);
    const all = [...s.drawPile, ...s.sides.a.hand, ...s.sides.b.hand].map((c) => c.id);
    assert.equal(new Set(all).size, 50);
  }
});

/* ------------------------------------------------------- điểm triệu hồi/rút */

test("điểm: người đi trước 1, 2, 3...; người đi sau 2 (có thưởng), 2, 3...; tối đa 8", () => {
  const s = game.createInitialState(PLAYERS, { random: seeded(7) });
  const first = s.firstPlayerId;
  const second = first === "a" ? "b" : "a";
  const seen = { [first]: [s.points], [second]: [] };
  for (let i = 0; i < 24; i++) {
    for (const id of ["a", "b"]) s.sides[id].hand = []; // tránh bỏ bài
    flip(s);
    seen[s.turnPlayerId].push(s.points);
  }
  assert.deepEqual(seen[first].slice(0, 4), [1, 2, 3, 4]);
  assert.deepEqual(seen[second].slice(0, 4), [2, 2, 3, 4]);
  assert.equal(Math.max(...seen[first], ...seen[second]), 8);
});

test("rút bài: người đi trước KHÔNG rút ở lượt 1 nhưng có rút ở lượt 2; người đi sau rút ngay lượt 1", () => {
  const s = game.createInitialState(PLAYERS, { random: seeded(3) });
  const first = s.firstPlayerId;
  const second = first === "a" ? "b" : "a";
  assert.equal(s.sides[first].hand.length, 6);
  flip(s);
  assert.equal(s.sides[second].hand.length, 7);
  flip(s);
  assert.equal(s.sides[first].hand.length, 7);
});

test("không phải lượt của mình thì bị từ chối", () => {
  const s = fresh();
  assert.equal(act(s, "b", { type: "end_turn" }).error, "notYourTurn");
});

/* ------------------------------------------------------------- triệu hồi */

test("triệu hồi: trừ điểm, đặt đúng làn, quân mới không đánh được, quân Lao thì được", () => {
  const s = fresh();
  const normal = give(s, "a", "long_01"); // cost 1
  const lao = give(s, "a", "tho_01"); // Thỏ Rừng cost 2, Lao
  assert.equal(act(s, "a", { type: "summon", uid: normal.uid, lane: 0 }).error, undefined);
  assert.equal(s.points, 7);
  assert.equal(act(s, "a", { type: "summon", uid: lao.uid, lane: 1 }).error, undefined);
  assert.equal(act(s, "a", { type: "attack", fromLane: 0, target: { kind: "hero" } }).error, "cannotAttack");
  const r = act(s, "a", { type: "attack", fromLane: 1, target: { kind: "hero" } });
  assert.equal(r.error, undefined);
  assert.equal(s.sides.b.hp, 18);
});

test("triệu hồi: thiếu điểm / làn đã có quân / làn sai đều bị từ chối", () => {
  const s = fresh();
  s.points = 1;
  const big = give(s, "a", "long_07");
  assert.equal(act(s, "a", { type: "summon", uid: big.uid, lane: 0 }).error, "notEnoughPoints");
  s.points = 8;
  put(s, "a", 0, "long_01");
  assert.equal(act(s, "a", { type: "summon", uid: big.uid, lane: 0 }).error, "invalidLane");
  assert.equal(act(s, "a", { type: "summon", uid: big.uid, lane: 9 }).error, "invalidLane");
});

/* --------------------------------------------------------------- chiến đấu */

test("đánh tướng chỉ khi làn đối diện trống; giáp tướng trừ trước máu", () => {
  const s = fresh();
  put(s, "a", 0, "tho_10"); // 5/4
  put(s, "b", 0, "long_01");
  assert.equal(act(s, "a", { type: "attack", fromLane: 0, target: { kind: "hero" } }).error, "invalidTarget");
  s.sides.b.lanes[0] = null;
  s.sides.b.armor = 3;
  act(s, "a", { type: "attack", fromLane: 0, target: { kind: "hero" } });
  assert.equal(s.sides.b.armor, 0);
  assert.equal(s.sides.b.hp, 18);
});

test("đánh quân ở làn kề được, làn xa thì không", () => {
  const s = fresh();
  put(s, "a", 0, "tho_10");
  put(s, "b", 1, "long_02");
  put(s, "b", 2, "long_02");
  assert.equal(act(s, "a", { type: "attack", fromLane: 0, target: { kind: "unit", lane: 2 } }).error, "invalidTarget");
  assert.equal(act(s, "a", { type: "attack", fromLane: 0, target: { kind: "unit", lane: 1 } }).error, undefined);
});

test("quân đánh quân: hai bên cùng nhận sát thương rồi cùng chết", () => {
  const s = fresh();
  put(s, "a", 0, "hoa_10", { atk: 2, hp: 2 });
  put(s, "b", 0, "hoa_04", { atk: 2, hp: 2, keywords: [] });
  act(s, "a", { type: "attack", fromLane: 0, target: { kind: "unit", lane: 0 } });
  assert.equal(s.sides.a.lanes[0], null);
  assert.equal(s.sides.b.lanes[0], null);
  assert.equal(s.sides.a.graveyard.length, 1);
  assert.equal(s.sides.b.graveyard.length, 1);
});

test("Giáp giảm từng lần sát thương (kể cả phép), tối thiểu 0", () => {
  const s = fresh();
  const target = put(s, "b", 0, "tho_03"); // Giáp 1, 1/2
  const spell = give(s, "a", "hoa_06"); // 2 sát thương
  act(s, "a", { type: "cast", uid: spell.uid, target: { kind: "unit", side: "enemy", lane: 0 } });
  assert.equal(target.hp, 1); // 2 - 1 = 1 sát thương
  const att = put(s, "a", 1, "hoa_10", { atk: 1, hp: 5 });
  act(s, "a", { type: "attack", fromLane: 1, target: { kind: "unit", lane: 0 } });
  assert.equal(target.hp, 1); // 1 - 1 = 0 sát thương
  assert.equal(att.hp, 4);
});

test("Chí Mạng: gây sát thương > 0 là giết, kể cả khi quân kia còn nhiều máu", () => {
  const s = fresh();
  put(s, "a", 0, "tho_07", { hp: 9, maxHp: 9 }); // Sói Xám, Chí Mạng
  put(s, "b", 0, "long_07"); // 7/7
  act(s, "a", { type: "attack", fromLane: 0, target: { kind: "unit", lane: 0 } });
  assert.equal(s.sides.b.lanes[0], null);
});

test("Chí Mạng không giết nếu sát thương bị Giáp triệt về 0", () => {
  const s = fresh();
  put(s, "a", 0, "tho_07", { atk: 1, hp: 9 });
  const guard = put(s, "b", 0, "tho_03"); // Giáp 1
  act(s, "a", { type: "attack", fromLane: 0, target: { kind: "unit", lane: 0 } });
  assert.equal(s.sides.b.lanes[0], guard);
});

test("Xuyên: sát thương dư khi hạ quân đập vào hero địch", () => {
  const s = fresh();
  put(s, "a", 0, "hoa_05"); // 6/4 Xuyên
  put(s, "b", 0, "hoa_10", { hp: 2 });
  act(s, "a", { type: "attack", fromLane: 0, target: { kind: "unit", lane: 0 } });
  assert.equal(s.sides.b.hp, 16); // 6 - 2 = 4 dư
});

test("đồng đội: có quân cùng tộc trên sân thì +1 ATK", () => {
  const s = fresh();
  put(s, "a", 0, "long_01");
  assert.equal(game.currentAttack(s, "a", 0), 2);
  put(s, "a", 1, "long_02");
  assert.equal(game.currentAttack(s, "a", 0), 3);
  put(s, "a", 2, "hoa_10");
  assert.equal(game.currentAttack(s, "a", 2), 1);
});

/* ---------------------------------------------------------------- hiệu ứng */

test("Cổ Long: ra sân gây 2 sát thương cho hero đối thủ", () => {
  const s = fresh();
  const c = give(s, "a", "long_04");
  act(s, "a", { type: "summon", uid: c.uid, lane: 0 });
  assert.equal(s.sides.b.hp, 18);
});

test("hiệu ứng chọn mục tiêu: thiếu mục tiêu khi có mục tiêu hợp lệ => lỗi; không có mục tiêu => bỏ qua", () => {
  const s = fresh();
  put(s, "b", 0, "long_02");
  const hoaPhap = give(s, "a", "hoa_09");
  assert.equal(act(s, "a", { type: "summon", uid: hoaPhap.uid, lane: 0 }).error, "invalidTarget");
  const ok = act(s, "a", { type: "summon", uid: hoaPhap.uid, lane: 0, target: { kind: "hero", side: "enemy" } });
  assert.equal(ok.error, undefined);
  assert.equal(s.sides.b.hp, 18);

  const t = fresh();
  const lone = give(t, "a", "tho_05"); // buff quân đồng minh, nhưng chưa có ai
  assert.equal(act(t, "a", { type: "summon", uid: lone.uid, lane: 0 }).error, undefined);
});

test("mục tiêu sai phe bị từ chối (Ảo Ảnh phải chọn quân ĐỐI THỦ)", () => {
  const s = fresh();
  put(s, "a", 1, "long_02");
  put(s, "b", 0, "long_03");
  const c = give(s, "a", "bong_06");
  assert.equal(act(s, "a", { type: "summon", uid: c.uid, lane: 0, target: { kind: "unit", side: "ally", lane: 1 } }).error, "invalidTarget");
});

test("Ong Mật: quân được chọn +1 ATK vĩnh viễn", () => {
  const s = fresh();
  const ally = put(s, "a", 0, "hoa_10");
  const c = give(s, "a", "tho_05");
  act(s, "a", { type: "summon", uid: c.uid, lane: 1, target: { kind: "unit", side: "ally", lane: 0 } });
  assert.equal(ally.atk, 2);
});

test("Cây Cổ Thụ: mọi quân của bạn +0/+2, quân địch không đổi", () => {
  const s = fresh();
  const u1 = put(s, "a", 0, "long_01");
  const u2 = put(s, "a", 1, "long_02");
  const foe = put(s, "b", 0, "long_02");
  const c = give(s, "a", "tho_06");
  act(s, "a", { type: "cast", uid: c.uid });
  assert.deepEqual([u1.hp, u2.hp, foe.hp], [3, 5, 3]);
  assert.equal(u1.maxHp, 3);
});

test("Linh Miêu rút 1 lá và hồi 2 máu (không vượt 20)", () => {
  const s = fresh();
  s.sides.a.hp = 15;
  const handBefore = s.sides.a.hand.length;
  const c = give(s, "a", "linh_01");
  act(s, "a", { type: "cast", uid: c.uid });
  assert.equal(s.sides.a.hp, 17);
  assert.equal(s.sides.a.hand.length, handBefore + 1); // +1 lá rút (lá phép đã dùng)
  s.sides.a.hp = 19;
  const c2 = give(s, "a", "linh_01");
  act(s, "a", { type: "cast", uid: c2.uid });
  assert.equal(s.sides.a.hp, 20);
});

test("Đại Tiên: hồi 4 máu và +2 giáp", () => {
  const s = fresh();
  s.sides.a.hp = 10;
  const c = give(s, "a", "linh_06");
  act(s, "a", { type: "cast", uid: c.uid });
  assert.equal(s.sides.a.hp, 14);
  assert.equal(s.sides.a.armor, 2);
});

test("Tiên Gió: ra sân +1 điểm triệu hồi trong lượt này", () => {
  const s = fresh();
  s.points = 3;
  const c = give(s, "a", "linh_02");
  act(s, "a", { type: "summon", uid: c.uid, lane: 0 });
  assert.equal(s.points, 3 - 2 + 1);
});

test("Kẻ Trộm lấy 1 lá từ tay đối thủ (và không làm lộ thông tin cho phía đối thủ)", () => {
  const s = fresh();
  give(s, "b", "long_07");
  const c = give(s, "a", "bong_02");
  act(s, "a", { type: "cast", uid: c.uid });
  assert.equal(s.sides.b.hand.length, 0);
  assert.equal(s.sides.a.hand.some((x) => x.id === "long_07"), true);
});

test("Tinh Linh chết thì chủ rút 1 lá; Đom Đóm Lửa chết thì hero địch mất 1 máu", () => {
  const s = fresh();
  put(s, "a", 0, "linh_05"); // 1/1 khi chết rút 1
  put(s, "b", 0, "hoa_01"); // 1/1 khi chết gây 1 cho hero đối thủ (= hero của "a")
  const handBefore = s.sides.a.hand.length;
  act(s, "a", { type: "attack", fromLane: 0, target: { kind: "unit", lane: 0 } });
  assert.equal(s.sides.a.hand.length, handBefore + 1);
  assert.equal(s.sides.a.hp, 19);
});

test("Phượng Hoàng chết thì về tay (không vào mộ)", () => {
  const s = fresh();
  put(s, "a", 0, "hoa_03", { hp: 1 });
  put(s, "b", 0, "tho_10");
  act(s, "a", { type: "attack", fromLane: 0, target: { kind: "unit", lane: 0 } });
  assert.equal(s.sides.a.lanes[0], null);
  assert.equal(s.sides.a.hand.some((c) => c.id === "hoa_03"), true);
  assert.equal(s.sides.a.graveyard.some((c) => c.id === "hoa_03"), false);
});

test("Tiên Hồi Sinh: lấy 1 quân từ mộ về tay (bản mới, đủ máu)", () => {
  const s = fresh();
  s.sides.a.graveyard.push({ ...makeCard("tho_10"), hp: -3 }, makeCard("linh_01"));
  const c = give(s, "a", "linh_08");
  act(s, "a", { type: "summon", uid: c.uid, lane: 0 });
  const back = s.sides.a.hand.find((x) => x.id === "tho_10");
  assert.ok(back);
  assert.equal(back.hp, 4);
  assert.equal(s.sides.a.graveyard.length, 1); // chỉ còn lá phép
});

test("hiệu ứng cuối lượt: Trứng Rồng +1 ATK, Long Tiên hồi 1, Linh Thần +1 giáp", () => {
  const s = fresh();
  s.sides.a.hp = 10;
  const egg = put(s, "a", 0, "long_08");
  put(s, "a", 1, "long_09");
  put(s, "a", 2, "linh_10");
  flip(s);
  assert.equal(egg.atk, 1);
  assert.equal(s.sides.a.hp, 11);
  assert.equal(s.sides.a.armor, 1);
});

test("Pháp Ấn / Hắc Long: biến hình đúng chi phí, đúng quân bị chọn, quân mới không đánh ngay", () => {
  for (let seed = 1; seed <= 25; seed++) {
    const s = fresh(seed);
    put(s, "a", 0, "long_01");
    const mine = s.sides.a.lanes[0];
    const foe = put(s, "b", 2, "long_07"); // cost 7
    const hacLong = give(s, "a", "bong_08");
    act(s, "a", { type: "summon", uid: hacLong.uid, lane: 1, target: { kind: "unit", side: "enemy", lane: 2 } });
    assert.equal(s.sides.a.lanes[0], mine, "quân của mình không bị đổi");
    const after = s.sides.b.lanes[2];
    assert.notEqual(after, foe);
    assert.equal(after.cost, 2);
    assert.equal(after.type, "quan");
    assert.equal(after.hp, after.maxHp);
    assert.equal(s.sides.b.graveyard.some((c) => c.id === "long_07"), true);

    const pa = give(s, "a", "bong_10");
    act(s, "a", { type: "cast", uid: pa.uid, target: { kind: "unit", side: "ally", lane: 0 } });
    assert.equal(s.sides.a.lanes[0].cost, 3);
  }
});

test("biến hình cost+1 / ±1 / cùng chi phí", () => {
  for (let seed = 1; seed <= 25; seed++) {
    const s = fresh(seed);
    put(s, "a", 0, "long_03"); // cost 3
    put(s, "b", 0, "long_03");
    put(s, "b", 1, "long_03");
    const witch = give(s, "a", "bong_05");
    act(s, "a", { type: "summon", uid: witch.uid, lane: 1, target: { kind: "unit", side: "ally", lane: 0 } });
    assert.equal(s.sides.a.lanes[0].cost, 4);
    const illusion = give(s, "a", "bong_06");
    act(s, "a", { type: "summon", uid: illusion.uid, lane: 2, target: { kind: "unit", side: "enemy", lane: 0 } });
    assert.ok([2, 4].includes(s.sides.b.lanes[0].cost));
    const shape = give(s, "a", "bong_07");
    act(s, "a", { type: "summon", uid: shape.uid, lane: 3, target: { kind: "unit", side: "enemy", lane: 1 } });
    assert.equal(s.sides.b.lanes[1].cost, 3);
    assert.notEqual(s.sides.b.lanes[1].id, "long_03");
  }
});

/* -------------------------------------------------------------------- bẫy */

function setTrapFor(s, owner, id) {
  const card = makeCard(id);
  s.sides[owner].traps.push({ card, setTurn: 1 });
  return card;
}

test("Bóng Ma (bẫy) hủy đòn tấn công, quân vẫn bị coi là đã đánh", () => {
  const s = fresh();
  put(s, "a", 0, "tho_10");
  put(s, "b", 0, "long_02");
  setTrapFor(s, "b", "bong_09");
  act(s, "a", { type: "attack", fromLane: 0, target: { kind: "unit", lane: 0 } });
  assert.equal(s.sides.b.lanes[0].hp, 3);
  assert.equal(s.sides.a.lanes[0].hp, 4);
  assert.equal(s.sides.b.traps.length, 0);
  assert.equal(s.sides.a.lanes[0].attacked, true);
});

test("Gấu Nâu gây 2 sát thương cho quân tấn công trước khi đánh (có thể giết nó)", () => {
  const s = fresh();
  put(s, "a", 0, "hoa_07"); // 4/1
  put(s, "b", 0, "long_02");
  setTrapFor(s, "b", "tho_02");
  act(s, "a", { type: "attack", fromLane: 0, target: { kind: "unit", lane: 0 } });
  assert.equal(s.sides.a.lanes[0], null);
  assert.equal(s.sides.b.lanes[0].hp, 3); // đòn bị hủy vì kẻ tấn công đã chết
});

test("Hỏa Hồ: hero bị đánh trực tiếp thì hero địch mất 2 máu", () => {
  const s = fresh();
  put(s, "a", 0, "tho_10");
  setTrapFor(s, "b", "hoa_02");
  act(s, "a", { type: "attack", fromLane: 0, target: { kind: "hero" } });
  assert.equal(s.sides.a.hp, 18);
  assert.equal(s.sides.b.hp, 15);
});

test("Pháp Sư (bẫy) hủy phép: phép vẫn mất điểm và vào mộ nhưng không có hiệu ứng", () => {
  const s = fresh();
  put(s, "b", 0, "long_02");
  setTrapFor(s, "b", "linh_03");
  const spell = give(s, "a", "hoa_06");
  act(s, "a", { type: "cast", uid: spell.uid, target: { kind: "unit", side: "enemy", lane: 0 } });
  assert.equal(s.sides.b.lanes[0].hp, 3);
  assert.equal(s.points, 6);
  assert.equal(s.sides.a.graveyard.some((c) => c.id === "hoa_06"), true);
  assert.equal(s.flags.negateSpell, false);
});

test("Bóng Đêm (bẫy): quân vừa triệu hồi mất 2 ATK; Bướm Sáng: quân chi phí >=5 bị biến thành chi phí 2", () => {
  const s = fresh();
  setTrapFor(s, "b", "bong_01");
  const c = give(s, "a", "tho_10"); // 5/4
  act(s, "a", { type: "summon", uid: c.uid, lane: 0 });
  assert.equal(s.sides.a.lanes[0].atk, 3);

  const t = fresh();
  setTrapFor(t, "b", "linh_09");
  const big = give(t, "a", "long_07");
  act(t, "a", { type: "summon", uid: big.uid, lane: 0 });
  assert.equal(t.sides.a.lanes[0].cost, 2);
  assert.equal(t.sides.b.traps.length, 0);
});

test("Chim Sẻ (bẫy): quân của chủ bẫy chết thì rút 1 lá; Chim Sẻ không kích hoạt trong lượt úp", () => {
  const s = fresh();
  put(s, "a", 0, "tho_10");
  put(s, "b", 0, "hoa_10", { hp: 1 });
  s.sides.b.traps.push({ card: makeCard("tho_09"), setTurn: s.turnNo }); // vừa úp trong lượt này
  const before = s.sides.b.hand.length;
  act(s, "a", { type: "attack", fromLane: 0, target: { kind: "unit", lane: 0 } });
  assert.equal(s.sides.b.hand.length, before); // chưa được kích hoạt
  s.sides.b.traps[0].setTurn = 1;
  put(s, "a", 1, "tho_10");
  put(s, "b", 1, "hoa_10", { hp: 1 });
  act(s, "a", { type: "attack", fromLane: 1, target: { kind: "unit", lane: 1 } });
  assert.equal(s.sides.b.hand.length, before + 1);
});

test("úp bẫy: tối đa 2, tốn điểm, bẫy mới úp không kích hoạt ngay trong lượt đó", () => {
  const s = fresh();
  const t1 = give(s, "a", "bong_09");
  const t2 = give(s, "a", "tho_02");
  const t3 = give(s, "a", "hoa_02");
  assert.equal(act(s, "a", { type: "set_trap", uid: t1.uid }).error, undefined);
  assert.equal(act(s, "a", { type: "set_trap", uid: t2.uid }).error, undefined);
  assert.equal(act(s, "a", { type: "set_trap", uid: t3.uid }).error, "trapLimit");
  assert.equal(s.points, 8 - 2 - 2);
});

/* ------------------------------------------------------------ hết bài, bỏ bài */

test("hết bài rút: xáo mộ vào chồng và cả hai hero mất 2 máu (giáp trước)", () => {
  const s = fresh();
  s.drawPile = [];
  s.sides.a.graveyard = [makeCard("long_01")];
  s.sides.b.graveyard = [makeCard("long_02")];
  s.sides.a.armor = 1;
  flip(s); // b bắt đầu lượt và rút bài
  assert.equal(s.sides.a.armor, 0);
  assert.equal(s.sides.a.hp, 19);
  assert.equal(s.sides.b.hp, 18);
  assert.equal(s.sides.b.hand.length, 1); // đã rút được 1 lá từ chồng vừa xáo
  assert.equal(s.drawPile.length, 1);
  assert.equal(s.sides.a.graveyard.length + s.sides.b.graveyard.length, 0);
});

test("hết bài mà mộ cũng trống: không rút, không mất máu", () => {
  const s = fresh();
  s.drawPile = [];
  flip(s);
  assert.equal(s.sides.a.hp, 20);
  assert.equal(s.sides.b.hand.length, 0);
});

test("tay > 8 lá khi kết thúc lượt: phải bỏ đủ rồi lượt mới chuyển", () => {
  const s = fresh();
  for (let i = 0; i < 10; i++) give(s, "a", "long_01");
  const r = flip(s);
  assert.equal(r.error, undefined);
  assert.equal(s.phase, "discard");
  assert.equal(s.discardNeeded, 2);
  assert.equal(s.turnPlayerId, "a");
  assert.equal(act(s, "a", { type: "end_turn" }).error, "mustDiscard");
  act(s, "a", { type: "discard", uid: s.sides.a.hand[0].uid });
  assert.equal(s.turnPlayerId, "a");
  act(s, "a", { type: "discard", uid: s.sides.a.hand[0].uid });
  assert.equal(s.turnPlayerId, "b");
  assert.equal(s.sides.a.hand.length, 8);
  assert.equal(s.sides.a.graveyard.length, 2);
});

/* ------------------------------------------------------------ kết thúc ván */

test("hero về 0 máu: người kia thắng, +1 điểm, không hành động được nữa", () => {
  const s = fresh();
  s.sides.b.hp = 2;
  put(s, "a", 0, "tho_10");
  const r = act(s, "a", { type: "attack", fromLane: 0, target: { kind: "hero" } });
  assert.equal(s.winnerId, "a");
  assert.deepEqual(r.roundOver.scoreDelta, { a: 1, b: 0 });
  assert.equal(act(s, "a", { type: "end_turn" }).error, "invalidMove");
});

test("cả hai hero cùng về 0 máu: hòa, không ai được điểm", () => {
  const s = fresh();
  s.sides.a.hp = 1;
  s.sides.b.hp = 1;
  put(s, "a", 0, "hoa_01", { hp: 0 });
  put(s, "b", 0, "hoa_10", { atk: 5 });
  s.sides.b.lanes[0].hp = 3;
  // hoa_01 của "a" chết -> 1 sát thương lên hero "b"; quân của b đánh hero a ở lượt sau
  act(s, "a", { type: "end_turn" });
  assert.equal(s.winnerId, null); // quân hết máu ở sân chỉ chết khi resolveDeaths được gọi
  game.__test.resolveDeaths(s);
  game.__test.damageHero(s, "a", 1);
  assert.equal(s.winnerId, "draw");
  assert.deepEqual(s.roundOver.scoreDelta, { a: 0, b: 0 });
  assert.equal(s.roundOver.winnerId, null);
});

/* ---------------------------------------------------------- thông tin ẩn */

test("trạng thái công khai không lộ tay đối thủ, bẫy úp, thứ tự chồng bài, hàm random", () => {
  const s = fresh();
  give(s, "b", "long_07");
  setTrapFor(s, "b", "bong_09");
  const pub = game.getPublicState(s, "a");
  const text = JSON.stringify(pub);
  assert.equal(pub.opponent.hand, undefined);
  assert.equal(pub.opponent.traps, undefined);
  assert.equal(pub.opponent.trapCount, 1);
  assert.equal(pub.drawPile, undefined);
  assert.equal(typeof pub.drawPileCount, "number");
  assert.equal(text.includes("long_07"), false);
  assert.equal(text.includes("bong_09"), false);
  const mine = game.getPublicState(s, "b");
  assert.equal(mine.me.traps.length, 1);
  assert.equal(mine.me.hand.length, 1);
});

test("trạng thái công khai: lá chơi được / mục tiêu / quân đánh được khớp với luật", () => {
  const s = fresh();
  s.points = 2;
  put(s, "b", 1, "long_02");
  give(s, "a", "long_07"); // 7 điểm: không chơi được
  const hoaPhap = give(s, "a", "linh_01"); // 2 điểm, không cần mục tiêu
  const lo = give(s, "a", "hoa_06"); // 2 điểm, cần mục tiêu
  put(s, "a", 0, "tho_10");
  const pub = game.getPublicState(s, "a");
  const byUid = Object.fromEntries(pub.me.hand.map((c) => [c.uid, c]));
  assert.equal(pub.me.hand[0].playable, false);
  assert.equal(byUid[hoaPhap.uid].playable, true);
  assert.equal(byUid[lo.uid].targetSpec, "chosen_unit_or_hero");
  assert.equal(byUid[lo.uid].targets.length, 4); // 2 quân + 2 hero
  assert.equal(pub.me.lanes[0].canAttack, true);
  assert.deepEqual(pub.me.lanes[0].targets, [{ kind: "unit", lane: 1 }, { kind: "hero" }]);
  assert.equal(game.getPublicState(s, "b").me.hand.every((c) => c.playable === false), true);
});

test("sự kiện hiệu ứng được ghi lại theo thứ tự (seq tăng dần)", () => {
  const s = fresh();
  put(s, "a", 0, "tho_10");
  put(s, "b", 0, "long_02");
  act(s, "a", { type: "attack", fromLane: 0, target: { kind: "unit", lane: 0 } });
  const types = s.events.map((e) => e.type);
  assert.ok(types.indexOf("attack") < types.indexOf("damage"));
  assert.ok(types.includes("death"));
  const seqs = s.events.map((e) => e.seq);
  assert.deepEqual(seqs, [...seqs].sort((x, y) => x - y));
});
