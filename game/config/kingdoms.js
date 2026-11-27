// สี ชื่อตั้งต้น ระบอบ และบุคลิกของสมอง AI ของแต่ละอาณาจักร (บุคลิกดูรายละเอียดใน game/ai/personalities.js)
export const KINGDOM_PALETTES = {
  K1: { emoji: '🟦', color: '#3b82f6', dark: '#1d4ed8', light: '#93c5fd', border: '#60a5fa', biome: 'mint',   defaultName: 'Aurora', regime: 'ราชาธิปไตย',  personality: 'monarchy' },
  K2: { emoji: '🟧', color: '#f97316', dark: '#c2410c', light: '#fdba74', border: '#fb923c', biome: 'amber',  defaultName: 'Solis',  regime: 'สาธารณรัฐ',   personality: 'republic' },
  K3: { emoji: '🟪', color: '#a855f7', dark: '#7e22ce', light: '#d8b4fe', border: '#c084fc', biome: 'jungle', defaultName: 'Sylva',  regime: 'สหพันธรัฐ',   personality: 'federation' },
  K4: { emoji: '🟩', color: '#10b981', dark: '#047857', light: '#6ee7b7', border: '#34d399', biome: 'mint',   defaultName: 'Nova',   regime: 'นครรัฐการค้า', personality: 'merchant' },
  K5: { emoji: '🟥', color: '#ef4444', dark: '#b91c1c', light: '#fca5a5', border: '#f87171', biome: 'amber',  defaultName: 'Ares',   regime: 'จักรวรรดิ',    personality: 'empire' }
};

export const KINGDOM_IDS = Object.keys(KINGDOM_PALETTES);
