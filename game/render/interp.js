// ============================================================================
// ตำแหน่งที่ใช้วาดชาวเมือง/มอนสเตอร์ ให้เดินลื่นแม้ข้อมูลตำแหน่งมาเป็นช่วงๆ
// (เช่น server ส่งสถานะโลกมา 5–10 ครั้ง/วินาที)
// - จำตำแหน่งตาม id ของตัวละคร (object อาจเป็นตัวใหม่ทุกครั้งที่ได้ข้อมูลจาก server)
// - ตัวที่ตำแหน่งเปลี่ยน: เลื่อนจากตำแหน่งที่วาดอยู่ไปหาตำแหน่งใหม่ ภายในเวลาเท่า "จังหวะการอัปเดตของโลก"
//   = ค่าเฉลี่ยช่วงห่างระหว่างเฟรมที่มีตัวใดตัวหนึ่งขยับ (ทุกตัวขยับตามก้าวของ sim พร้อมกัน)
//   * จังหวะสั้นแค่ไหนก็เลื่อน (sim ในเครื่องก้าวทีละนาทีเกม ตัวกระโดดทีละ ~0.4 ช่อง ถ้าวาดตรงตำแหน่งจริงเลย
//     ที่ 2x จะเห็นตัวกระโดดทีละก้าว — เดิมปิดการเลื่อนเมื่อจังหวะ ≤ 40 ms) หน่วงไม่เกิน ~1 จังหวะ (≤ 1–2 เฟรมที่ 2x/4x)
//   * เปลี่ยนเป็นช่วงๆ (sim ในเครื่อง 1x ~67 ms, server ~1 วินาที, server ส่งเฉพาะที่เปลี่ยน) → เดินต่อเนื่อง หน่วงไม่เกิน ~1 จังหวะ
//   * รับจังหวะได้ถึง 4 วินาที (เช่น timeScale ช้า) ช่วงห่างเกินนั้น = หยุดเวลา ไม่นับ และจังหวะเดิมยังจำไว้ใช้ตอนเล่นต่อ
//   * ตอนเริ่มที่ยังไม่รู้จังหวะ ใช้ช่วงห่างของตัวนั้นเองแทน
// - ท่าเดิน (walkPhase) เลื่อนไปพร้อมตำแหน่งด้วยสัดส่วนเดียวกัน เท้า/การเด้งจึงขยับต่อเนื่องเท่ากับที่ตัวเลื่อน
// - ขยับเกิน 3 ช่องในครั้งเดียว (วาร์ป/สร้างโลกใหม่) → กระโดดไปเลย
// ตัววาดใช้ได้ทีละตัว (Pixi หรือ Canvas2D) จึงใช้ instance เดียวร่วมกัน
// ============================================================================

const SNAP_DISTANCE = 3;
// จังหวะสั้นกว่านี้ = อัปเดตหลายครั้งต่อเฟรม (วาดตรงตำแหน่งจริง)
const SMOOTH_ABOVE_MS = 4;
const MAX_CADENCE_MS = 4000;
// ยืดเวลาเดินแต่ละช่วงเกินช่วงห่างที่วัดได้เล็กน้อย: tick มาไม่ตรงจังหวะเป๊ะ (ตำแหน่งถูกปัดตามรอบ tick 200 ms)
// ถ้าเดินถึงเป้าก่อนข้อมูลถัดไปมาจะหยุดชะงัก | ข้อมูลใหม่มาก่อนถึงเป้าก็แค่เล็งใหม่จากตำแหน่งที่วาดอยู่ (ต่อเนื่อง)
const STRETCH = 1.25;
const TAU = Math.PI * 2;
const FORGET_AFTER_FRAMES = 120;

class PositionSmoother {
  constructor() {
    this.entries = new Map();
    this.interval = 0;      // ช่วงห่างเฉลี่ยระหว่างเฟรมที่มีตัวขยับ (ms)
    this.lastChangeAt = 0;
    this.changed = false;
    this.frame = 0;
    this.now = 0;
  }

  beginFrame(now) {
    // เวลาเฟรมก่อน: การเลื่อนรอบใหม่นับเริ่มจากเฟรมก่อน → เฟรมที่ได้เป้าใหม่ก็ขยับไปแล้ว 1 เฟรม
    // (ถ้าเริ่มที่ now ตัวที่ได้เป้าใหม่ทุกเฟรมจะไม่ขยับเลยแล้วค่อยกระโดดตามทีหลัง)
    this.prevNow = this.now || now;
    this.now = now;
    this.frame++;
    this.changed = false;
  }

  /** ตำแหน่งที่ควรวาดเฟรมนี้ (คืน object ของ entry ห้ามเก็บไว้ข้ามเฟรม) */
  resolve(e) {
    const key = e.id ?? e;
    const now = this.now;
    let s = this.entries.get(key);
    const phase = typeof e.walkPhase === 'number' ? e.walkPhase : 0;
    if (!s) {
      s = { fx: e.gx, fy: e.gy, tx: e.gx, ty: e.gy, t0: now, dur: 0, gx: e.gx, gy: e.gy, seen: 0, changedAt: 0,
        rawPhase: phase, pf: phase, pt: phase, walkPhase: phase };
      this.entries.set(key, s);
    }
    s.seen = this.frame;
    if (e.gx !== s.tx || e.gy !== s.ty || phase !== s.rawPhase) {
      this.changed = true;
      const jump = Math.abs(e.gx - s.gx) + Math.abs(e.gy - s.gy);
      const gap = s.changedAt ? now - s.changedAt : Infinity;
      s.changedAt = now;
      // ท่าเดินเดินหน้าอย่างเดียว (วนรอบ 2π) ต่อจากเฟสที่วาดอยู่
      const dPhase = ((phase - s.rawPhase) % TAU + TAU) % TAU;
      s.rawPhase = phase;
      if (!(jump <= SNAP_DISTANCE)) {
        s.fx = s.tx = e.gx; s.fy = s.ty = e.gy; s.dur = 0;
        s.pf = s.pt = s.walkPhase = phase;
      } else {
        s.fx = s.gx; s.fy = s.gy; s.tx = e.gx; s.ty = e.gy; s.t0 = this.prevNow || now;
        s.pf = s.walkPhase; s.pt = s.walkPhase + dPhase;
        const est = this.interval > 0 ? this.interval : (gap <= MAX_CADENCE_MS ? gap : 0);
        s.dur = est > SMOOTH_ABOVE_MS ? Math.min(est, MAX_CADENCE_MS) * STRETCH : 0;
      }
    }
    const k = s.dur > 0 ? Math.min(1, (now - s.t0) / s.dur) : 1;
    s.gx = s.fx + (s.tx - s.fx) * k;
    s.gy = s.fy + (s.ty - s.fy) * k;
    s.walkPhase = s.pf + (s.pt - s.pf) * k;
    return s;
  }

  /** ลืมตัวนี้ (เช่น เข้าบ้าน) ตอนปรากฏอีกครั้งจะวาดตรงตำแหน่งจริงทันที ไม่เลื่อนจากที่เดิม */
  forget(e) {
    this.entries.delete(e.id ?? e);
  }

  /** ตำแหน่งที่วาดล่าสุด (ใช้กับ hitTest ระหว่างเฟรม) ถ้ายังไม่เคยวาดคืนตำแหน่งจริง */
  positionOf(e) {
    return this.entries.get(e.id ?? e) || e;
  }

  endFrame() {
    if (this.changed) {
      // ช่วงที่ห่างเกิน MAX_CADENCE_MS (เช่นหยุดเกมแล้วเล่นต่อ) ไม่นับเป็นจังหวะการอัปเดต
      const dt = this.now - this.lastChangeAt;
      if (this.lastChangeAt && dt > 0 && dt <= MAX_CADENCE_MS) this.interval = this.interval ? this.interval * 0.7 + dt * 0.3 : dt;
      this.lastChangeAt = this.now;
    }
    if (this.frame % 60 === 0) {
      const limit = this.frame - FORGET_AFTER_FRAMES;
      for (const [k, s] of this.entries) if (s.seen < limit) this.entries.delete(k);
    }
  }

  reset() {
    this.entries.clear();
    this.lastChangeAt = 0;
    this.interval = 0;
  }
}

export const positionSmoother = new PositionSmoother();
