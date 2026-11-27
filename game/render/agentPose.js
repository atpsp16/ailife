// ============================================================================
// ท่าทางชาวเมืองต่อเฟรม (ใช้ร่วมกัน Canvas2D characters.js และ Pixi actors.js ให้ขยับเหมือนกัน)
// - เดิน: สลับท่า walkA/walkB ตามจังหวะก้าว (sin(walkPhase·1.4)) ตัวยกขึ้นเบาๆ ≤ 0.9 หน่วยโลก ยอดอยู่กลางแต่ละก้าว
//   (จุดต่ำสุดตรงจังหวะสลับเท้า) — ไม่ลอยกระดึ๊บแบบเดิม (เดิม 3.2 และความถี่ไม่ตรงกับก้าว)
// - ทำงาน: ไม่ยกตัว โยกเอียงซ้ายขวาเล็กน้อย + ย่อตัวลง ~3% ช้าๆ ~1.6 ครั้ง/วินาที เฟสต่างกันต่อคน (จาก id)
// - ยืนเฉย: นิ่ง
// ไม่แตะข้อมูลเกม (walkPhase จาก sim / positionSmoother, animTime จากลูปวาด)
// ============================================================================

const TAU = Math.PI * 2;
const WALK_BOB = 0.9;
const WORK_HZ = 1.6;
const WORK_LEAN = 0.035; // เรเดียน (~2°)
const WORK_DIP = 0.03;

// ของที่ถือ: เดิมลอยเหนือหัว ~15 หน่วย (เว้นที่ให้ป้าย ⚔️/★/ป่วย) — ไม่มีป้ายให้ลดลงมาชิดหัว ไม่ดูเป็นกล่องลอยแยกจากตัว
export const CARRY_DROP_NO_TAG = 12.5;
export const hasAgentTag = (agent) => agent.rank > 1 || !!agent.inGuild || !!agent.isSick;

const phaseCache = new Map();
function phaseOf(id) {
  let p = phaseCache.get(id);
  if (p === undefined) {
    let h = 2166136261;
    const s = String(id ?? '');
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
    p = ((h >>> 0) % 10000) / 10000 * TAU;
    if (phaseCache.size > 5000) phaseCache.clear();
    phaseCache.set(id, p);
  }
  return p;
}

/**
 * → { moving, working, pose: 'idle'|'walkA'|'walkB', bob, rot, sy, armWave, footStep }
 * bob = ยกตัวขึ้น (หน่วยโลก) | rot/sy = เอียง/ย่อรอบจุดเท้า | armWave/footStep = ชิ้นส่วนรูปเวกเตอร์
 */
export function agentPose(agent, walkPhase = agent.walkPhase, animTime = 0) {
  const moving = agent.state === 'MOVING' || agent.state === 'RETURNING';
  const working = agent.state === 'WORKING';
  if (moving) {
    const step = Math.sin((walkPhase || 0) * 1.4);
    return { moving, working, pose: step >= 0 ? 'walkA' : 'walkB', bob: Math.abs(step) * WALK_BOB, rot: 0, sy: 1, armWave: 0, footStep: step * 2 };
  }
  if (working) {
    const a = animTime * TAU * WORK_HZ + phaseOf(agent.id);
    return {
      moving, working, pose: 'idle', bob: 0,
      rot: Math.sin(a) * WORK_LEAN,
      sy: 1 - WORK_DIP * (0.5 - 0.5 * Math.cos(2 * a)),
      armWave: Math.sin(2 * a) * 2,
      footStep: 0,
    };
  }
  return { moving, working, pose: 'idle', bob: 0, rot: 0, sy: 1, armWave: 0, footStep: 0 };
}
