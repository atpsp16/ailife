// รัน vitest โดยทำให้ตัวอักษรไดรฟ์เป็นตัวใหญ่ก่อน
// บน Windows ถ้า cwd เป็น "c:\..." (เช่นจาก Git Bash/VS Code) vitest จะโหลดตัวเองซ้ำ 2 ชุดแล้วล้มด้วย
// "Cannot read properties of undefined (reading 'config')" / "failed to find the runner"
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';

const normalize = (p) => p.replace(/^([a-z]):/, (_, d) => `${d.toUpperCase()}:`);
const cwd = normalize(process.cwd());
const require = createRequire(path.join(cwd, 'package.json'));
const vitestBin = normalize(path.join(path.dirname(require.resolve('vitest/package.json')), 'vitest.mjs'));

const result = spawnSync(process.execPath, [vitestBin, ...process.argv.slice(2)], { cwd, stdio: 'inherit' });
process.exit(result.status ?? 1);
