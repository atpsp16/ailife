import { isWinter as isWinterAt } from '@/game/core/clock';
import { gameState } from '@/game/core/state';
import { getDayPhaseInfo } from '@/game/core/time';
import { gridToScreen, isRaisedMountain, isVisibleAt } from '@/game/render/iso';
import { positionSmoother } from '@/game/render/interp';
import { buildingLit, markIndoors } from '@/game/render/occupancy';
import { chatBubbles, drawBubbles } from '@/game/render/chatBubbles';
import { glowRadius } from '@/game/world/render/objects';
import { isPixelArt, mountainSprite, PIXEL_BACKDROP, resourceSprite } from '@/game/render/assets';
import { monsterAnim } from '@/game/render/monsterAnim';
import { followTick } from '@/game/render/camera';
import { snapCameraZoom, snapScreen } from '@/game/render/pixelZoom';
import { PLACEMENT_COLORS, placement, placementGhost } from '@/game/render/placement';
import { beginWarFrame } from '@/game/render/warFx';
import { drawFireworks, drawRepairBars, drawWarMarkers, drawWarSprites, fireworkSprites, layoutWarMarkers, warWorldSprites } from '@/game/render/warOverlay';

export class SceneRenderer {
  render(ctx, width, height, overlays) {
    // กล้องตามชาวเมือง (camera.js) ก่อนวาดพื้นและคำนวณส่วนที่อยู่บนจอ
    // ชุดพิกเซล: ซูมที่ยังไม่อยู่บนขั้นปัดเข้าขั้นก่อน (pixelZoom.js)
    snapCameraZoom(this.camera, width, height);
    followTick(this);
    const now = performance.now();
    // สงคราม/พันธมิตร/ผู้ชนะของเฟรมนี้ (ป้ายชื่อเมือง ธง ภาพรบ พลุ อ่านจากตรงนี้)
    beginWarFrame(now);
    const dayPhase = getDayPhaseInfo(gameState.minutes);
    const grid = this.grid;
    const N = grid.length;
    const fog = !!overlays.fog;

    // พื้นหลังท้องฟ้าเปลี่ยนสีตามช่วงเวลา เช้า/กลางวัน/เย็น/กลางคืน | ชุดพิกเซล = ทะเลเข้มสีเรียบ ไม่มีดาว (ตรงกับ Pixi)
    const pixel = isPixelArt();
    if (pixel) ctx.fillStyle = PIXEL_BACKDROP;
    else {
      const skyGrad = ctx.createRadialGradient(width / 2, height / 2, 40, width / 2, height / 2, Math.max(width, height) * 0.75);
      skyGrad.addColorStop(0, dayPhase.skyTop);
      skyGrad.addColorStop(1, dayPhase.skyBot);
      ctx.fillStyle = skyGrad;
    }
    ctx.fillRect(0, 0, width, height);

    // ดวงดาวระยิบระยับในตอนกลางคืน
    if (dayPhase.isNight && !pixel) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.7)';
      for (let s = 0; s < 45; s++) {
        const sx = ((s * 197) % width);
        const sy = ((s * 89) % (height * 0.65));
        const twinkle = 0.4 + 0.6 * Math.abs(Math.sin(this.animTime * 2 + s));
        ctx.globalAlpha = twinkle;
        ctx.fillRect(sx, sy, 2, 2);
      }
      ctx.globalAlpha = 1;
    }

    const isWinter = isWinterAt(gameState.minutes);

    this.drawGround(ctx, width, height, overlays, isWinter);

    ctx.save();
    // ชุดพิกเซล: จุดกำเนิดโลกปัดเต็มพิกเซลจอ ตรงกับภาพพื้น
    ctx.translate(snapScreen(width / 2 + this.camera.x), snapScreen(this.camera.y));
    ctx.scale(this.camera.zoom, this.camera.zoom);

    const ht = this.hoveredTile;
    const hoverTile = ht && ht.gx >= 0 && ht.gy >= 0 && ht.gx < N && ht.gy < N ? grid[ht.gx][ht.gy] : null;
    // ช่องภูเขาที่ยกสูงจะมีตัวบังวาดทับ จึงวาดกรอบของช่องนั้นบนยอดเขาหลังวัตถุแทน
    const hoverOnMountain = hoverTile && isRaisedMountain(hoverTile, fog) && !hoverTile.hasWaterfall && !placement.active;
    if (hoverTile && !hoverOnMountain && !placement.active) {
      const hpos = gridToScreen(ht.gx, ht.gy);
      this.drawFlatDiamond(ctx, hpos.x, hpos.y, 'rgba(250, 204, 21, 0.35)', '#facc15');
    }

    // โหมดวางอาคาร (game/render/placement.js): ช่องวางได้สีเขียว / ช่องอื่นในเขตเมืองแดงจาง / ช่องที่ชี้เข้มพร้อมกรอบ
    const ghost = placementGhost();
    if (placement.active) {
      const C = PLACEMENT_COLORS;
      for (const [set, fill, edge] of [[placement.sites, C.ok, C.okEdge], [placement.zone, C.bad, C.badEdge]]) {
        for (const i of set) {
          const p = gridToScreen((i / N) | 0, i % N);
          this.drawFlatDiamond(ctx, p.x, p.y, fill, null);
          ctx.save(); ctx.translate(p.x, p.y + 16); ctx.scale(0.86, 0.86); ctx.translate(-p.x, -p.y - 16);
          this.drawFlatDiamond(ctx, p.x, p.y, null, edge);
          ctx.restore();
        }
      }
      if (ghost) {
        const p = gridToScreen(ghost.gx, ghost.gy);
        ctx.save();
        this.drawFlatDiamond(ctx, p.x, p.y, ghost.ok ? C.hoverOk : C.hoverBad, null);
        ctx.lineWidth = 2.4;
        ctx.strokeStyle = ghost.ok ? C.okStroke : C.badStroke;
        ctx.stroke();
        ctx.restore();
      }
    }

    // ส่วนของโลกที่อยู่บนจอ (พิกัดโลก): ของที่อยู่นอกจอไม่ต้องวาด (ตอนคนเยอะ/อาคารเยอะ ประหยัดคำสั่งวาดมาก)
    const zoom = this.camera.zoom;
    const vx0 = (-width / 2 - this.camera.x) / zoom, vx1 = (width / 2 - this.camera.x) / zoom;
    const vy0 = -this.camera.y / zoom, vy1 = (height - this.camera.y) / zoom;
    // รูปอาคาร/ป้ายชื่อกว้างสุด ~±90 สูงขึ้นไป ~60 ลงมา ~45 จากมุมบนของช่อง | ตัวละคร ±30, ขึ้น 45, ลง 30
    const onScreen = (x, y, mx, up, down) => x + mx >= vx0 && x - mx <= vx1 && y + down >= vy0 && y - up <= vy1;

    // ชาวเมืองที่อยู่ในบ้าน: ไม่วาด แต่บ้านที่มีคนอยู่เปิดไฟตอนกลางคืน (occupancy.js)
    const occupancy = markIndoors(this.agents, N);

    // แหล่งปลามีภาพวาดสำเร็จรูป → วาดเป็นวัตถุบนช่องน้ำ (ปกติวาดในผิวน้ำ)
    const fishArt = !!resourceSprite('fish_spot');

    positionSmoother.beginFrame(performance.now());
    const renderables = [];
    for (let gx = 0; gx < N; gx++) {
      for (let gy = 0; gy < N; gy++) {
        const tile = grid[gx][gy];
        if (fog && !tile.explored) continue;
        const isObj = tile.building || (tile.object && (tile.object.type !== 'fish_spot' || fishArt));
        // ภูเขาภาพวาด (รวมช่องน้ำตกที่มีภาพ cliff_fall) วาดในลำดับความลึกทั้งตัว
        const mArt = !isObj && isRaisedMountain(tile, fog) ? mountainSprite(grid, gx, gy) : null;
        const isOcc = !isObj && isRaisedMountain(tile, fog) && (!tile.hasWaterfall || !!mArt);
        if (!isObj && !isOcc) continue;
        // ภูเขา: หน้าผา + ยอดเขา (game/render/mountain.js) หรือภาพวาด อาจสูงเกิน 60
        const up = !isOcc ? 60 : mArt ? Math.max(60, 2 - (16 + mArt.top)) : Math.max(60, (tile.elevation || 24) + 44);
        if (!onScreen((gx - gy) * 32, (gx + gy) * 16, 90, up, 45)) continue;
        renderables.push({ depth: gx + gy, type: isObj ? 'tile' : 'occluder', tile });
      }
    }

    this.drops.forEach(drop => {
      if (!isVisibleAt(grid, drop.gx, drop.gy, fog)) return;
      if (!onScreen((drop.gx - drop.gy) * 32, (drop.gx + drop.gy) * 16, 30, 45, 30)) return;
      renderables.push({ depth: drop.gx + drop.gy + 0.05, type: 'drop', drop, gx: drop.gx, gy: drop.gy });
    });

    // ท่าทางมอนสเตอร์ภาพวาด (monsterAnim): ตัวที่เพิ่งหายไปวาดเป็นผีที่ยุบ/จาง
    monsterAnim.beginFrame(performance.now(), this.monsters, this.agents);
    for (const gh of monsterAnim.ghosts()) {
      if (!onScreen((gh.gx - gh.gy) * 32, (gh.gx + gh.gy) * 16, 30, 45, 30)) continue;
      renderables.push({ depth: gh.gx + gh.gy + 0.1, type: 'monster', mon: gh.mon, gx: gh.gx, gy: gh.gy });
    }

    // ตำแหน่งที่วาดคำนวณทุกตัว (การ interpolate ต่อเนื่อง) แต่วาดเฉพาะตัวที่อยู่บนจอ
    this.monsters.forEach(mon => {
      if (!isVisibleAt(grid, mon.gx, mon.gy, fog)) return;
      const p = positionSmoother.resolve(mon);
      if (!onScreen((p.gx - p.gy) * 32, (p.gx + p.gy) * 16, 30, 45, 30)) return;
      renderables.push({ depth: p.gx + p.gy + 0.1, type: 'monster', mon, gx: p.gx, gy: p.gy });
    });

    this.agents.forEach(agent => {
      if (agent.indoors) { positionSmoother.forget(agent); return; }
      if (!isVisibleAt(grid, agent.gx, agent.gy, fog)) return;
      const p = positionSmoother.resolve(agent);
      if (!onScreen((p.gx - p.gy) * 32, (p.gx + p.gy) * 16, 30, 45, 30)) return;
      renderables.push({ depth: p.gx + p.gy + 0.15, type: 'agent', agent, gx: p.gx, gy: p.gy, walkPhase: p.walkPhase });
    });
    positionSmoother.endFrame();
    // เงาอาคารที่จะวาง (โปร่ง) อยู่ในลำดับความลึกเดียวกับอาคารจริง
    if (ghost) renderables.push({ depth: ghost.gx + ghost.gy + 0.01, type: 'ghost', ghost });

    renderables.sort((a, b) => a.depth - b.depth);

    renderables.forEach(item => {
      if (item.type === 'tile') {
        const pos = gridToScreen(item.tile.gx, item.tile.gy);
        if (item.tile.building) {
          const lit = dayPhase.isNight && buildingLit(item.tile.building, item.tile.gx, item.tile.gy, N, occupancy);
          this.drawBuilding(ctx, pos.x, pos.y, item.tile.building, isWinter, lit);
        }
        else if (item.tile.object) this.drawResourceObject(ctx, pos.x, pos.y, item.tile.object, isWinter);
      } else if (item.type === 'ghost') {
        const pos = gridToScreen(item.ghost.gx, item.ghost.gy);
        ctx.save();
        ctx.globalAlpha = item.ghost.ok ? 0.72 : 0.45;
        this.drawBuilding(ctx, pos.x, pos.y, item.ghost.building, isWinter, false);
        ctx.restore();
      } else if (item.type === 'occluder') {
        this.drawMountainOccluder(ctx, item.tile.gx, item.tile.gy, overlays, isWinter);
      } else if (item.type === 'drop') {
        const pos = gridToScreen(item.gx, item.gy);
        this.drawCrystalDrop(ctx, pos.x, pos.y, item.drop);
      } else if (item.type === 'monster') {
        const pos = gridToScreen(item.gx, item.gy);
        this.drawPixelMonster(ctx, pos.x, pos.y, item.mon, item.gx, item.gy);
      } else {
        const pos = gridToScreen(item.gx, item.gy);
        // ท่าเดินที่ interpolate แล้ว (ออนไลน์) ส่งผ่าน object ที่สืบทอดจากตัวจริง ไม่แก้ข้อมูลโลก
        const agent = item.walkPhase === item.agent.walkPhase ? item.agent : Object.create(item.agent, { walkPhase: { value: item.walkPhase } });
        this.drawAgent4Dir(ctx, pos.x, pos.y, agent, dayPhase.isNight);
      }
    });

    if (hoverOnMountain) {
      const hpos = gridToScreen(ht.gx, ht.gy);
      this.drawFlatDiamond(ctx, hpos.x, hpos.y - (hoverTile.elevation || 24), 'rgba(250, 204, 21, 0.35)', '#facc15');
    }

    // สงคราม (§21 warOverlay.js): ภาพรบที่ชายแดน + ควัน/หลอดซ่อมของอาคารเสียหาย (ทับวัตถุ ใต้แสงกลางคืน)
    const warBars = [];
    drawWarSprites(ctx, warWorldSprites(grid, fog, now, [], warBars));
    drawRepairBars(ctx, warBars);

    ctx.restore();

    // ชั้นฟิลเตอร์แสงสีตามช่วงเวลา เช้า / กลางวัน / เย็น / กลางคืน
    if (dayPhase.tint) {
      ctx.fillStyle = dayPhase.tint;
      ctx.fillRect(0, 0, width, height);
    }

    // แสงไฟอุ่นจากอาคารในตอนกลางคืน (Night Glow)
    if (dayPhase.isNight) {
      ctx.save();
      ctx.translate(width / 2 + this.camera.x, this.camera.y);
      ctx.scale(this.camera.zoom, this.camera.zoom);
      ctx.globalCompositeOperation = 'screen';
      for (let gx = 0; gx < N; gx++) {
        for (let gy = 0; gy < N; gy++) {
          const b = grid[gx][gy].building;
          if (b && b.type !== 'farm' && buildingLit(b, gx, gy, N, occupancy)) {
            const pos = gridToScreen(gx, gy);
            const radius = glowRadius(b);
            if (!onScreen(pos.x, pos.y + 4, radius, radius, radius)) continue;
            const glow = ctx.createRadialGradient(pos.x, pos.y + 4, 2, pos.x, pos.y + 4, radius);
            glow.addColorStop(0, 'rgba(253, 224, 71, 0.55)');
            glow.addColorStop(0.5, 'rgba(251, 146, 60, 0.22)');
            glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
            ctx.fillStyle = glow;
            ctx.beginPath();
            ctx.arc(pos.x, pos.y + 4, radius, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
      ctx.restore();
    }

    // พลุผู้ชนะ (พิกัดโลก สว่างทับแสงกลางคืน)
    const fireworks = fireworkSprites(grid, fog, now);
    if (fireworks.length) {
      ctx.save();
      ctx.translate(snapScreen(width / 2 + this.camera.x), snapScreen(this.camera.y));
      ctx.scale(this.camera.zoom, this.camera.zoom);
      drawFireworks(ctx, fireworks);
      ctx.restore();
    }

    // ธงสงคราม + นับถอยหลังเหนือป้ายชื่อเมือง (พิกัดจอ) ก่อนฟองแชท (ฟองยกขึ้นพ้นธง)
    drawWarMarkers(ctx, layoutWarMarkers(this.camera, width, height, grid, fog, now));

    // ฟองคำพูดแชทเหนือศาลากลาง (พิกัดจอ ขนาดคงที่ ไม่ติดสีกลางคืน) — game/render/chatBubbles.js
    chatBubbles.attach();
    drawBubbles(ctx, chatBubbles.layout(this.camera, width, height, grid, fog));
  }

}
