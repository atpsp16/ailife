// คัดลอกเมธอดจากคลาสย่อย (mixin) เข้าไปในคลาสหลัก ใช้แยกคลาสใหญ่เป็นหลายไฟล์โดยที่ `this` ยังเหมือนเดิม
export function applyMixins(target, ...sources) {
  for (const source of sources) {
    for (const name of Object.getOwnPropertyNames(source.prototype)) {
      if (name === 'constructor') continue;
      Object.defineProperty(target.prototype, name, Object.getOwnPropertyDescriptor(source.prototype, name));
    }
  }
}
