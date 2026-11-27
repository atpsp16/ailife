// ============================================================================
// หน้าตาพื้นสำรองต่อเขต (docs/ENGINE.md §20) ระหว่างรอภาพพิกเซล — ใช้ร่วม Pixi GroundLayer / Canvas2D ground.js / มินิแมพ / assets.js
// - tex = พื้นผิวเดิมใน public/assets/ground (null = สีเรียบ) | a/b = สีเรียบสลับลายหมากรุก | deco = จุดตกแต่ง | map = สีมินิแมพ
// - เขตที่ไม่รู้จัก: ชื่อเดิม (mint/amber/jungle ผ่าน LEGACY_BIOME) → ไม่รู้จักเลย = โอเอซิส (ไม่พัง)
// ============================================================================
import { LEGACY_BIOME } from '@/game/config/mapObjects';

export const BIOME_LOOK = Object.freeze({
  oasis: { tex: 'grass_mint', a: '#86efac', b: '#6ee7b7', deco: '#fef08a', map: '#86efac' },
  jungle: { tex: 'grass_jungle', a: '#34d399', b: '#10b981', deco: '#047857', map: '#10b981' },
  savanna: { tex: 'grass_amber', a: '#e5c76b', b: '#d9b95a', deco: '#a16207', map: '#d6b85a' },
  desert: { tex: 'grass_amber', a: '#f6dc9a', b: '#efd089', deco: '#fff7e0', map: '#f2d48c' },
  canyon: { tex: null, a: '#d9925f', b: '#cc8452', deco: '#9a4f28', map: '#c97a48' },
  saltflat: { tex: null, a: '#f3efe6', b: '#e9e4d8', deco: '#ffffff', map: '#ebe6da' },
  highland: { tex: null, a: '#aab98c', b: '#9cab7e', deco: '#e2e8f0', map: '#9dad80' },
});

/** หน้าตาของเขต (ไม่เคยคืน undefined) */
export function biomeLook(biome) {
  return BIOME_LOOK[biome] || BIOME_LOOK[LEGACY_BIOME[biome]] || BIOME_LOOK.oasis;
}
