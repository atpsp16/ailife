import { KINGDOM_PALETTES } from '@/game/config/kingdoms';
import { gameState } from '@/game/core/state';

// ============================================================================
// PART 1: DYNAMIC ISOMETRIC WORLD (2-5 KINGDOMS, DAY-NIGHT CYCLE & WINDOWS)
// ============================================================================
export let MAP_SIZE = 48;
export let KINGDOM_SPAWNS = {};

export function updateKingdomSpawnsForMapSize(size, activeKingdomIds = null) {
  MAP_SIZE = Math.max(24, Math.min(80, Number(size) || 48));
  const ids = activeKingdomIds || Object.keys(gameState?.kingdoms || { K1: 1, K2: 1, K3: 1 });
  const count = ids.length;
  const r = Math.max(4, Math.floor(MAP_SIZE * 0.13));

  const coordPresets = {
    2: [[0.26, 0.28], [0.74, 0.72]],
    3: [[0.23, 0.23], [0.74, 0.25], [0.48, 0.76]],
    4: [[0.23, 0.23], [0.76, 0.23], [0.23, 0.76], [0.76, 0.76]],
    5: [[0.22, 0.22], [0.77, 0.22], [0.22, 0.77], [0.77, 0.77], [0.50, 0.50]]
  };
  const coords = coordPresets[count] || coordPresets[3];

  KINGDOM_SPAWNS = {};
  ids.forEach((kId, idx) => {
    const pal = KINGDOM_PALETTES[kId] || KINGDOM_PALETTES.K1;
    const [fx, fy] = coords[idx % coords.length];
    KINGDOM_SPAWNS[kId] = {
      gx: Math.floor(MAP_SIZE * fx),
      gy: Math.floor(MAP_SIZE * fy),
      color: pal.color,
      dark: pal.dark,
      light: pal.light,
      border: pal.border,
      radius: r,
      biome: pal.biome
    };
  });
}

