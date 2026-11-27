// ผู้ดูแล: ผู้ช่วย3 — การวางและสร้างอาคาร (ลานรอบศาลากลาง ตรวจทางออก) + command build / upgradeBuilding
// บ้าน (house) มีระดับ 1–4 อัปเกรดในที่เดิมแบบทันที (docs/ENGINE.md §18) — เหมือน build ที่สร้างเสร็จทันที
// อาคารสร้างเสร็จทันที | สร้างได้เฉพาะในเขตตัวเอง | ราคาจาก buildingCost() และหักผ่าน spend(..., 'build') ของเศรษฐกิจ
// การหาที่วางอยู่ใน game/sim/world/placement.js (กันไม่ให้ศาลากลางถูกล้อม: QA 1)
// §19: build { buildingType, gx?, gy? } — ไม่ส่งพิกัด = หาที่อัตโนมัติแบบเดิม (AI) | ส่งพิกัด = ตรวจกติกาเดิมครบที่ช่องนั้น
// ข้อมูลให้ UI (pure ไม่แก้ state): listBuildSites / freeBeds / staffing ท้ายไฟล์
import { BUILDING_BLUEPRINTS, TECH_TREE, buildingName } from '@/game/config/buildings';
import { BALANCE } from '@/game/config/balance';
import { simulation } from '@/game/sim/Simulation';
import { nextId } from '@/game/core/ids';
import * as economy from '@/game/sim/systems/economy';
import { refreshKingdomStats } from '@/game/sim/systems/population';
import { HOUSING_TYPES, bedsOf, bedsOfBuilding, buildingLevel, forEachTile, getTile, kingdomBuildings, maxLevel, tileIsWalkable, townHallOf } from '@/game/sim/world/grid';
import { checkBuildSite, evictFromTile, findBuildSite, listBuildSites as listSites, pickDoor, placeBuilding } from '@/game/sim/world/placement';
import { assignHomes, buildingById } from '@/game/sim/world/housing';

/** ซ่อมข้อมูลอาคารที่ขาด (เซฟเก่า/แปลงจาก v4): gx/gy, id, ประตูที่เดินถึงได้ */
function normalizeBuildings(ctx) {
  const world = ctx.world;
  if (!world?.grid?.length) return;
  forEachTile(world, (t, gx, gy) => {
    const b = t.building;
    if (!b) return;
    b.gx = gx;
    b.gy = gy;
    if (!b.id) b.id = nextId('bld');
    const d = b.door;
    const doorOk = d && (d.gx !== gx || d.gy !== gy) && Math.abs(d.gx - gx) + Math.abs(d.gy - gy) === 1 && tileIsWalkable(getTile(world, d.gx, d.gy));
    if (!doorOk) {
      const hall = townHallOf(world, b.kingdom) ?? b;
      b.door = pickDoor(world, gx, gy, hall);
    }
  });
  world.buildingsVersion = (world.buildingsVersion || 0) + 1;
}

export const constructionSystem = {
  id: 'construction',
  onReset(ctx) {
    normalizeBuildings(ctx);
  },
};

function build(ctx, params) {
  const { kingdomId: kId, kingdom: k, world } = ctx;
  const type = String(params?.buildingType ?? '');
  const bp = BUILDING_BLUEPRINTS[type];
  if (!bp || type === 'townhall') return { ok: false, reason: 'ไม่รู้จักอาคารชนิดนี้' };
  const name = buildingName(type); // ชื่อในประโยค (ไม่มีอีโมจิ) ตาม docs/ENGINE.md §16
  // ชนิดเดิม (hut/stone_house/mansion) เหลือไว้ให้อ่านเซฟเก่าเท่านั้น สร้างใหม่ไม่ได้ (§18)
  if (bp.legacy) return { ok: false, reason: `${name}สร้างใหม่ไม่ได้แล้ว — สร้างบ้านแล้วอัปเกรดในที่เดิมแทน` };
  const cost = typeof economy.buildingCost === 'function' ? economy.buildingCost(ctx, kId, type) : bp.cost;
  const picked = params?.gx != null || params?.gy != null;
  let site;
  if (picked) {
    // ผู้เล่นเลือกช่องเอง: ตรวจช่องก่อนราคา (โหมดวางแสดงเหตุผลของช่องที่ชี้ได้ตรงเรื่อง)
    const gx = Number(params.gx), gy = Number(params.gy);
    if (!Number.isInteger(gx) || !Number.isInteger(gy)) return { ok: false, reason: 'ตำแหน่งที่เลือกไม่ถูกต้อง' };
    site = checkBuildSite(world, kId, type, gx, gy, ctx.balance.world);
    if (!site.ok) return { ok: false, reason: site.reason };
    if (!economy.canAfford(k, cost)) return { ok: false, reason: economy.notEnoughReason(k, cost, `ทรัพยากรไม่พอสร้าง${name}`) };
  } else {
    if (!economy.canAfford(k, cost)) return { ok: false, reason: economy.notEnoughReason(k, cost, `ทรัพยากรไม่พอสร้าง${name}`) };
    site = findBuildSite(world, kId, type, ctx.balance.world);
    // สัญญาณ "ที่ดินไม่พอ" ของ AI/หน้าต่าง มาจากการหาที่อัตโนมัติเท่านั้น (ผู้เล่นเลือกช่องผิดไม่ได้แปลว่าที่ไม่พอ)
    if (!ctx.dryRun) {
      k.society = k.society || {};
      k.society.needsLand = !site.ok;
    }
    if (!site.ok) return { ok: false, reason: site.reason };
  }
  if (ctx.dryRun) return { ok: true, data: { gx: site.gx, gy: site.gy, door: { ...site.door } } };

  if (!economy.spend(ctx, kId, cost, 'build')) return { ok: false, reason: economy.notEnoughReason(k, cost, `ทรัพยากรไม่พอสร้าง${name}`) };
  const building = placeBuilding(world, kId, type, site, { id: nextId('bld'), claimRadius: ctx.balance.world.build.claimRadius, level: maxLevel(type) > 1 ? 1 : null });
  evictFromTile(world, site.gx, site.gy, site.door);
  if (typeof economy.invalidateBuildingCache === 'function') economy.invalidateBuildingCache();
  if (HOUSING_TYPES.has(type)) assignHomes(world, kId);
  refreshKingdomStats(ctx, kId);
  return {
    ok: true,
    message: `🏗️ [${k.name}] สร้าง${name}สำเร็จ${bp.beds ? ` (+${bp.beds} เตียง)` : ''}`,
    sfx: 'build',
    data: { gx: site.gx, gy: site.gy, buildingId: building.id },
  };
}

const techNameOf = (id) => TECH_TREE.find((t) => t.id === id)?.name ?? id;

/** ค่าอัปเกรดไปถึงระดับ level (economy.buildingCost รับระดับ: ส่วนลดเทคบ้านใช้กับระดับ ≥ 2) */
function levelCost(ctx, kId, type, level) {
  if (typeof economy.buildingCost === 'function') return economy.buildingCost(ctx, kId, type, level);
  return BUILDING_BLUEPRINTS[type]?.levels?.[level - 1]?.cost ?? null;
}

/**
 * อัปเกรดอาคารในที่เดิม 1 ระดับ (ตอนนี้มีแค่บ้าน): อาคารของเราเอง ยังไม่ถึงระดับสูงสุด มีเทคที่ต้องใช้ และจ่ายค่าระดับถัดไปไหว
 * เสร็จทันที เตียงเพิ่มทันที | dryRun ไม่แก้ state | data = { buildingId, fromLevel, level, cost, beds, bedsGain }
 */
function upgradeBuilding(ctx, params) {
  const { kingdomId: kId, kingdom: k, world } = ctx;
  const id = String(params?.buildingId ?? '');
  const b = id ? buildingById(world, id) : null;
  if (!b) return { ok: false, reason: 'ไม่พบอาคารนี้' };
  if (b.kingdom !== kId) return { ok: false, reason: 'อัปเกรดได้เฉพาะอาคารของอาณาจักรตัวเอง' };
  const name = buildingName(b.type);
  const max = maxLevel(b.type);
  if (max <= 1) return { ok: false, reason: `${name}อัปเกรดไม่ได้` };
  const fromLevel = buildingLevel(b);
  if (fromLevel >= max) return { ok: false, reason: `${name}หลังนี้ระดับสูงสุดแล้ว (ระดับ ${max})` };
  const level = fromLevel + 1;
  const next = BUILDING_BLUEPRINTS[b.type].levels[level - 1];
  const techs = Array.isArray(k.techs) ? k.techs : [];
  if (next.tech && !techs.includes(next.tech)) return { ok: false, reason: `ต้องวิจัย "${techNameOf(next.tech)}" ก่อนจึงอัปเกรดเป็นระดับ ${level}` };
  const cost = levelCost(ctx, kId, b.type, level);
  if (!cost) return { ok: false, reason: 'ไม่รู้ราคาอัปเกรดระดับนี้' };
  if (!economy.canAfford(k, cost)) return { ok: false, reason: economy.notEnoughReason(k, cost, `ทรัพยากรไม่พออัปเกรด${name}เป็นระดับ ${level}`) };
  const beds = Number(next.beds) || 0;
  const data = { buildingId: b.id, fromLevel, level, cost, beds, bedsGain: beds - bedsOfBuilding(b) };
  if (ctx.dryRun) return { ok: true, data };

  if (!economy.spend(ctx, kId, cost, 'build')) return { ok: false, reason: economy.notEnoughReason(k, cost, `ทรัพยากรไม่พออัปเกรด${name}เป็นระดับ ${level}`) };
  b.level = level;
  // ระบบอื่น/ตัววาดใช้เป็น key ของ cache อาคาร (ระดับเปลี่ยน = ภาพ/เตียง/ความสบายเปลี่ยน)
  world.buildingsVersion = (world.buildingsVersion || 0) + 1;
  if (typeof economy.invalidateBuildingCache === 'function') economy.invalidateBuildingCache();
  if (HOUSING_TYPES.has(b.type)) assignHomes(world, kId);
  refreshKingdomStats(ctx, kId);
  const label = next.name ? `${next.name}, ` : '';
  return {
    ok: true,
    message: `🏠 [${k.name}] อัปเกรด${name}เป็นระดับ ${level} (${label}+${data.bedsGain} เตียง)`,
    sfx: 'build',
    data,
  };
}

export const constructionCommands = { build, upgradeBuilding };

// ---------------------------------------------------------------------------
// ข้อมูลให้ UI (docs/ENGINE.md §19) — pure: อ่านอย่างเดียว ใช้ได้ทั้งโหมดคนเดียวและออนไลน์ (โลกฝั่ง client)
// อาร์กิวเมนต์แรกรับ gameState หรือ ctx ({ state, world }) ก็ได้ | world ไม่ส่ง = simulation.world
// ---------------------------------------------------------------------------
function resolve(stateOrCtx, world) {
  const isCtx = stateOrCtx && typeof stateOrCtx === 'object' && 'state' in stateOrCtx && 'world' in stateOrCtx;
  const state = isCtx ? stateOrCtx.state : stateOrCtx;
  return { state, world: world ?? (isCtx ? stateOrCtx.world : null) ?? simulation.world };
}

/** ทุกช่องที่วางอาคารชนิดนี้ได้ตอนนี้ → [{ gx, gy }] (ตรงกับ canExecute('build', { buildingType, gx, gy }) ทีละช่อง ไม่นับราคา) */
export function listBuildSites(stateOrCtx, kId, type, world) {
  const r = resolve(stateOrCtx, world);
  const bp = BUILDING_BLUEPRINTS[type];
  if (!r.world?.grid?.length || !r.state?.kingdoms?.[kId] || !bp || type === 'townhall' || bp.legacy) return [];
  return listSites(r.world, kId, type, BALANCE.world);
}

/** เตียงว่างของเมือง (≥ 0) */
export function freeBeds(stateOrCtx, kId, world) {
  const r = resolve(stateOrCtx, world);
  if (!r.world?.grid?.length) return 0;
  const pop = (r.world.agents ?? []).filter((a) => a.kingdom === kId).length;
  return Math.max(0, bedsOf(r.world, kId) - pop);
}

/** ตำแหน่งคนประจำอาคาร: slots = ที่ต้องการทั้งหมด (อาคารที่เปิดอยู่) | staffed = มีคนประจำแล้ว (จากการจัดคนรายชั่วโมงของระบบชาวเมือง) */
export function staffing(stateOrCtx, kId, world) {
  const r = resolve(stateOrCtx, world);
  if (!r.world?.grid?.length) return { slots: 0, staffed: 0 };
  let slots = 0;
  for (const b of kingdomBuildings(r.world, kId)) {
    const staff = Number(BUILDING_BLUEPRINTS[b.type]?.staff) || 0;
    const active = typeof economy.isBuildingActive === 'function' ? economy.isBuildingActive(b) : true;
    if (staff > 0 && active) slots += staff;
  }
  const k = r.state?.kingdoms?.[kId];
  const fromSociety = Number(k?.society?.staffed);
  const counted = (r.world.agents ?? []).filter((a) => a.kingdom === kId && a.workplaceId).length;
  const staffed = Number.isFinite(fromSociety) ? fromSociety : counted;
  return { slots, staffed: Math.max(0, Math.min(slots, staffed)) };
}
