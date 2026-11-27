'use client';

import { useEffect } from 'react';

type StopGame = () => void;

// โหลด engine แบบ dynamic หลัง hydrate เสร็จ (engine แตะ window/document จึงรันฝั่ง client เท่านั้น)
// startGame() อาจคืน stop ตรงๆ หรือ Promise ของ stop ก็ได้
export default function GameBootstrap() {
  useEffect(() => {
    let disposed = false;
    let stop: StopGame | undefined;

    import('@/game')
      .then(async ({ startGame }) => {
        // StrictMode/HMR อาจ unmount ก่อน import เสร็จ: อย่าเริ่มเกมเลย
        if (disposed) return;
        const result: unknown = await startGame();
        const stopFn = typeof result === 'function' ? (result as StopGame) : undefined;
        // unmount ระหว่างรอ startGame(): หยุดทันทีที่ได้ stop มา
        if (disposed) stopFn?.();
        else stop = stopFn;
      })
      .catch((error: unknown) => {
        console.error('[ailife] เริ่มเกมไม่สำเร็จ', error);
      });

    return () => {
      disposed = true;
      stop?.();
      stop = undefined;
    };
  }, []);

  return null;
}
