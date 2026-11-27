import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { gameState, setGameState, cloneDefaultState } from '@/game/core/state';
import { executeCommand, registerCommands } from '@/game/commands';
import { clearListeners } from '@/game/core/events';
import { applyAiMode, kingdomCommands, PERSONALITY_REGIMES } from '@/game/commands/kingdom';
import { dispatchCommand, setOnlineMode, setTransport, isOnline, isConnected, isViewingOwnKingdom, myKingdomId } from '@/game/client/dispatch';

registerCommands(kingdomCommands);

describe('configureKingdom', () => {
  beforeEach(() => {
    setGameState(cloneDefaultState());
    clearListeners();
  });

  it('เปลี่ยนชื่อ บุคลิก และระบอบตามบุคลิก', () => {
    const r = executeCommand('K2', 'configureKingdom', { name: '  เมือง   ใหม่ ', personality: 'empire' });
    expect(r.ok).toBe(true);
    const k = gameState.kingdoms.K2;
    expect(k.name).toBe('เมือง ใหม่');
    expect(k.personality).toBe('empire');
    expect(k.regime).toBe(PERSONALITY_REGIMES.empire);
    expect(gameState.eventLogs[0].text).toContain('เมือง ใหม่');
  });

  it('ตัดอักขระควบคุม/สลับทิศทาง และปฏิเสธชื่อว่างหรือยาวเกิน', () => {
    executeCommand('K1', 'configureKingdom', { name: 'ab\u202ecd\u0007' });
    expect(gameState.kingdoms.K1.name).toBe('abcd');
    expect(executeCommand('K1', 'configureKingdom', { name: ' \u200e ' }).ok).toBe(false);
    expect(executeCommand('K1', 'configureKingdom', { name: 'ก'.repeat(41) }).ok).toBe(false);
    expect(executeCommand('K1', 'configureKingdom', { name: 'ก'.repeat(40) }).ok).toBe(true);
  });

  it('ตรวจชนิดค่า: บุคลิกที่ไม่รู้จัก, aiEnabled ไม่ใช่ boolean, manualPolicy = true', () => {
    expect(executeCommand('K1', 'configureKingdom', { personality: 'anarchy' }).ok).toBe(false);
    expect(executeCommand('K1', 'configureKingdom', { aiEnabled: 'yes' }).ok).toBe(false);
    expect(executeCommand('K1', 'configureKingdom', { manualPolicy: true }).ok).toBe(false);
    expect(executeCommand('K1', 'configureKingdom', {}).ok).toBe(false);
  });

  it('ปิด AI และคืนสิทธิ์นโยบายให้ AI', () => {
    const k = gameState.kingdoms.K1;
    k.ai.manualPolicy = true;
    expect(executeCommand('K1', 'configureKingdom', { aiEnabled: false, manualPolicy: false }).ok).toBe(true);
    expect(k.ai.enabled).toBe(false);
    expect(k.ai.manualPolicy).toBe(false);
    // ค่าเดิม → ไม่มีอะไรเปลี่ยน
    expect(executeCommand('K1', 'configureKingdom', { aiEnabled: false }).ok).toBe(false);
  });

  it('dryRun ไม่แก้ state', () => {
    expect(executeCommand('K1', 'configureKingdom', { name: 'ทดลอง' }, { dryRun: true }).ok).toBe(true);
    expect(gameState.kingdoms.K1.name).not.toBe('ทดลอง');
  });

  it('1 ผู้เล่น = 1 เมือง: คำสั่งลงเมืองของผู้เล่นเสมอ แม้กำลังดูเมืองอื่น หรือส่ง kingdomId มา (§19)', async () => {
    gameState.playerKingdom = 'K1';
    gameState.activeKingdom = 'K3';
    expect(myKingdomId()).toBe('K1');
    expect(isViewingOwnKingdom()).toBe(false);
    await dispatchCommand('configureKingdom', { name: 'เมืองสาม' }, { kingdomId: 'K3' });
    expect(gameState.kingdoms.K1.name).toBe('เมืองสาม');
    expect(gameState.kingdoms.K3.name).not.toBe('เมืองสาม');
    gameState.activeKingdom = 'K1';
    expect(isViewingOwnKingdom()).toBe(true);
  });

  it('โหมด AI ของเมือง: aiMode, ค่าเดิม aiEnabled, และคืนสิทธิ์ให้ AI', async () => {
    const k = gameState.kingdoms.K1;
    expect(k.ai.mode).toBe('auto');
    let res = await dispatchCommand('configureKingdom', { aiMode: 'advisor' });
    expect(res.ok).toBe(true);
    expect([k.ai.mode, k.ai.enabled, k.ai.playerMode]).toEqual(['advisor', false, 'advisor']);
    res = await dispatchCommand('configureKingdom', { aiEnabled: false });
    expect([k.ai.mode, k.ai.playerMode]).toEqual(['off', 'off']);
    res = await dispatchCommand('configureKingdom', { aiMode: 'god' });
    expect(res.ok).toBe(false);
    k.ai.manual.tax = true;
    res = await dispatchCommand('configureKingdom', { resetManual: true });
    expect(res.ok).toBe(true);
    expect(k.ai.manual).toEqual({ tax: false, ration: false, labor: false, hunt: false });
    res = await dispatchCommand('configureKingdom', { resetManual: true });
    expect(res.ok).toBe(false); // ไม่มีอะไรให้คืน
  });

  it('applyAiMode ตั้ง mode และ enabled ให้ตรงกัน', () => {
    const k = gameState.kingdoms.K2;
    expect(applyAiMode(k, 'advisor')).toBe(true);
    expect([k.ai.mode, k.ai.enabled]).toEqual(['advisor', false]);
    expect(applyAiMode(k, 'auto')).toBe(true);
    expect(k.ai.enabled).toBe(true);
    expect(applyAiMode(k, 'nope')).toBe(false);
  });
});

describe('dispatch ในโหมดออนไลน์ที่ยังต่อไม่ติด', () => {
  beforeEach(() => {
    setGameState(cloneDefaultState());
    clearListeners();
  });
  afterEach(() => {
    setTransport(null);
    setOnlineMode(false);
  });

  it('ไม่รันคำสั่งในเครื่อง และไม่มีอาณาจักรของผู้เล่นจนกว่าจะต่อติด', async () => {
    setOnlineMode(true);
    expect(isOnline()).toBe(true);
    expect(isConnected()).toBe(false);
    expect(myKingdomId()).toBe(null);
    const r = await dispatchCommand('configureKingdom', { name: 'แอบเปลี่ยน' });
    expect(r.ok).toBe(false);
    expect(gameState.kingdoms.K1.name).not.toBe('แอบเปลี่ยน');
  });

  it('ต่อติดแล้วส่งผ่าน transport และใช้เมืองของบัญชี', async () => {
    setOnlineMode(true);
    const sent = [];
    setTransport({ kingdomId: 'K2', send: (type, params) => { sent.push([type, params]); return Promise.resolve({ ok: true }); } });
    expect(myKingdomId()).toBe('K2');
    await dispatchCommand('configureKingdom', { name: 'x' }, { kingdomId: 'K3' });
    expect(sent).toEqual([['configureKingdom', { name: 'x' }]]);
  });
});
