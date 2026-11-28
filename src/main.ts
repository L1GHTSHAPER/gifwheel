import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { getCurrentWindow } from '@tauri-apps/api/window';

type PresetKey = 'balance' | 'chat' | 'hq' | 'screen';

interface PresetDef {
  key: PresetKey;
  label: string;
  spec: string;
  width: number;
  fps: number;
  quality: number;
  centerDeg: number; // центр сектора в градусах (-90 верх, 0 право, 90 низ, 180 лево)
  iconSvg: string;
}

interface ConvertResult {
  outputPath: string;
  fileName: string;
  folder: string;
  sizeBytes: number;
  origBytes: number;
  width: number;
  height: number;
}

const PRESETS: PresetDef[] = [
  {
    key: 'balance',
    label: 'Баланс',
    spec: '≤600px · 15 fps',
    width: 600,
    fps: 15,
    quality: 75,
    centerDeg: -90,
    iconSvg: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>',
  },
  {
    key: 'chat',
    label: 'Для чата',
    spec: '≤480px · 12 fps',
    width: 480,
    fps: 12,
    quality: 65,
    centerDeg: 0,
    iconSvg: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>',
  },
  {
    key: 'hq',
    label: 'Чёткий HQ',
    spec: '≤720px · 20 fps',
    width: 720,
    fps: 20,
    quality: 80,
    centerDeg: 90,
    iconSvg: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>',
  },
  {
    key: 'screen',
    label: 'Скринкаст',
    spec: '≤800px · 10 fps',
    width: 800,
    fps: 10,
    quality: 75,
    centerDeg: 180,
    iconSvg: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/></svg>',
  },
];

const CX = 230;
const CY = 230;
const R_OUT = 194;
const R_IN = 76;
const R_MID = (R_OUT + R_IN) / 2;
const CORNER_R = 16;
const GAP_DEG = 6;
const SHIFT_PX = 8;

const wheelView = document.getElementById('wheelView')!;
const wheelSvg = document.getElementById('wheelSvg') as unknown as SVGSVGElement;
const wedgeLabels = document.getElementById('wedgeLabels')!;
const hub = document.getElementById('hub')!;
const hubTitle = document.getElementById('hubTitle')!;
const hubSub = document.getElementById('hubSub')!;

const toastCard = document.getElementById('toastCard')!;
const toastTitle = document.getElementById('toastTitle')!;
const toastMeta = document.getElementById('toastMeta')!;
const toastPath = document.getElementById('toastPath')!;
const toastTimerBar = document.getElementById('toastTimerBar')!;
const btnReveal = document.getElementById('btnReveal')!;
const btnClose = document.getElementById('btnClose')!;

let activeKey: PresetKey = 'balance';
let isConverting = false;
let lastOutputPath = '';
let toastTimer: number | null = null;
let toastRemainingMs = 5500;
let toastStartTs = 0;

const wedgeNodes = new Map<PresetKey, { g: SVGGElement; label: HTMLDivElement; dx: number; dy: number }>();

function polar(r: number, rad: number): [number, number] {
  return [CX + r * Math.cos(rad), CY + r * Math.sin(rad)];
}

/** Строит скруглённый кольцевой сектор SVG (Material 3 Expressive) */
function buildRoundedWedgePath(startDeg: number, endDeg: number): string {
  const a1 = (startDeg * Math.PI) / 180;
  const a2 = (endDeg * Math.PI) / 180;
  const dOut = CORNER_R / R_OUT;
  const dIn = CORNER_R / R_IN;

  const p1 = polar(R_OUT, a1 + dOut);
  const p2 = polar(R_OUT, a2 - dOut);
  const c2 = polar(R_OUT, a2);
  const p3 = polar(R_OUT - CORNER_R, a2);
  const p4 = polar(R_IN + CORNER_R, a2);
  const c4 = polar(R_IN, a2);
  const p5 = polar(R_IN, a2 - dIn);
  const p6 = polar(R_IN, a1 + dIn);
  const c6 = polar(R_IN, a1);
  const p7 = polar(R_IN + CORNER_R, a1);
  const p8 = polar(R_OUT - CORNER_R, a1);
  const c8 = polar(R_OUT, a1);

  return [
    `M ${p1[0].toFixed(2)} ${p1[1].toFixed(2)}`,
    `A ${R_OUT} ${R_OUT} 0 0 1 ${p2[0].toFixed(2)} ${p2[1].toFixed(2)}`,
    `Q ${c2[0].toFixed(2)} ${c2[1].toFixed(2)} ${p3[0].toFixed(2)} ${p3[1].toFixed(2)}`,
    `L ${p4[0].toFixed(2)} ${p4[1].toFixed(2)}`,
    `Q ${c4[0].toFixed(2)} ${c4[1].toFixed(2)} ${p5[0].toFixed(2)} ${p5[1].toFixed(2)}`,
    `A ${R_IN} ${R_IN} 0 0 0 ${p6[0].toFixed(2)} ${p6[1].toFixed(2)}`,
    `Q ${c6[0].toFixed(2)} ${c6[1].toFixed(2)} ${p7[0].toFixed(2)} ${p7[1].toFixed(2)}`,
    `L ${p8[0].toFixed(2)} ${p8[1].toFixed(2)}`,
    `Q ${c8[0].toFixed(2)} ${c8[1].toFixed(2)} ${p1[0].toFixed(2)} ${p1[1].toFixed(2)}`,
    'Z',
  ].join(' ');
}

function initWheel() {
  const ns = 'http://www.w3.org/2000/svg';
  const span = 90 - GAP_DEG;

  PRESETS.forEach((p) => {
    const rad = (p.centerDeg * Math.PI) / 180;
    const dx = Math.cos(rad) * SHIFT_PX;
    const dy = Math.sin(rad) * SHIFT_PX;

    const g = document.createElementNS(ns, 'g');
    g.setAttribute('class', 'wedge-group');
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('class', 'wedge-path');
    path.setAttribute('d', buildRoundedWedgePath(p.centerDeg - span / 2, p.centerDeg + span / 2));
    g.appendChild(path);
    g.addEventListener('mouseenter', () => {
      if (!isConverting) setActivePreset(p.key);
    });
    wheelSvg.appendChild(g);

    const [lx, ly] = polar(R_MID, rad);
    const label = document.createElement('div');
    label.className = 'wedge-label';
    label.style.left = `${lx}px`;
    label.style.top = `${ly}px`;
    label.innerHTML = `
      <div class="wedge-icon">${p.iconSvg}</div>
      <div class="wedge-name">${p.label}</div>
      <div class="wedge-spec">${p.spec}</div>
    `;
    wedgeLabels.appendChild(label);

    wedgeNodes.set(p.key, { g, label, dx, dy });
  });

  setActivePreset('balance');
}

function setActivePreset(key: PresetKey) {
  activeKey = key;
  const def = PRESETS.find((p) => p.key === key)!;

  wedgeNodes.forEach(({ g, label, dx, dy }, k) => {
    const isAct = k === key;
    g.classList.toggle('active', isAct);
    label.classList.toggle('active', isAct);
    g.style.transform = isAct ? `translate(${dx}px, ${dy}px)` : 'translate(0px, 0px)';
    label.style.transform = isAct
      ? `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`
      : 'translate(-50%, -50%)';
  });

  if (!isConverting) {
    hubTitle.textContent = def.label;
    hubSub.textContent = def.spec;
  }
}

function pickPresetByPoint(physX: number, physY: number) {
  const dpr = window.devicePixelRatio || 1;
  const dx = physX / dpr - CX;
  const dy = physY / dpr - CY;
  if (Math.hypot(dx, dy) < 46) return;

  const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
  if (angle >= -135 && angle < -45) setActivePreset('balance');
  else if (angle >= -45 && angle < 45) setActivePreset('chat');
  else if (angle >= 45 && angle < 135) setActivePreset('hq');
  else setActivePreset('screen');
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} КБ`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} МБ`;
}

function clearToastTimer() {
  if (toastTimer !== null) {
    window.clearTimeout(toastTimer);
    toastTimer = null;
  }
}

function startToastCountdown(ms: number) {
  clearToastTimer();
  toastRemainingMs = ms;
  toastStartTs = performance.now();
  toastTimerBar.style.transition = 'none';
  toastTimerBar.style.transform = `scaleX(${ms / 5500})`;
  void toastTimerBar.offsetWidth;
  toastTimerBar.style.transition = `transform ${ms}ms linear`;
  toastTimerBar.style.transform = 'scaleX(0)';
  toastTimer = window.setTimeout(hideAll, ms);
}

async function hideAll() {
  clearToastTimer();
  toastCard.classList.add('hidden');
  wheelView.classList.remove('hidden');
  await getCurrentWindow().hide();
}

function showResultToast(res: ConvertResult) {
  lastOutputPath = res.outputPath;
  toastCard.classList.remove('is-error');
  btnReveal.style.display = '';
  toastTitle.textContent = 'GIF сохранён';
  toastMeta.textContent = `${res.fileName} · ${formatBytes(res.sizeBytes)} · ${res.width}×${res.height}`;
  toastPath.textContent = res.outputPath;
  wheelView.classList.add('hidden');
  toastCard.classList.remove('hidden');
  startToastCountdown(5500);
}

function showErrorToast(msg: string) {
  lastOutputPath = '';
  toastCard.classList.add('is-error');
  btnReveal.style.display = 'none';
  toastTitle.textContent = 'Ошибка конвертации';
  toastMeta.textContent = 'Не удалось собрать GIF';
  toastPath.textContent = msg;
  wheelView.classList.add('hidden');
  toastCard.classList.remove('hidden');
  startToastCountdown(5500);
}

toastCard.addEventListener('mouseenter', () => {
  if (toastTimer === null) return;
  const elapsed = performance.now() - toastStartTs;
  toastRemainingMs = Math.max(800, toastRemainingMs - elapsed);
  clearToastTimer();
  const ratio = toastRemainingMs / 5500;
  toastTimerBar.style.transition = 'none';
  toastTimerBar.style.transform = `scaleX(${ratio})`;
});

toastCard.addEventListener('mouseleave', () => {
  if (!toastCard.classList.contains('hidden')) {
    startToastCountdown(toastRemainingMs);
  }
});

btnReveal.addEventListener('click', async () => {
  if (lastOutputPath) {
    await invoke('reveal_in_explorer', { path: lastOutputPath });
  }
  await hideAll();
});

btnClose.addEventListener('click', hideAll);

// Клик по пустому прозрачному фону скрывает колесо
document.getElementById('stage')!.addEventListener('click', (e) => {
  if (!isConverting && e.target === e.currentTarget) hideAll();
});

window.addEventListener('keydown', async (e) => {
  if (e.key === 'Escape' && !isConverting) await hideAll();
});

listen('wheel-opened', () => {
  if (isConverting) return;
  clearToastTimer();
  toastCard.classList.add('hidden');
  wheelView.classList.remove('hidden', 'opening');
  void wheelView.offsetWidth;
  wheelView.classList.add('opening');
  setActivePreset(activeKey);
});

listen<number>('gif-progress', (event) => {
  if (isConverting) hubSub.textContent = `Кадр ${event.payload}...`;
});

getCurrentWebview().onDragDropEvent(async (event) => {
  if (isConverting) return;
  const payload = event.payload;

  if (payload.type === 'over') {
    pickPresetByPoint(payload.position.x, payload.position.y);
    return;
  }

  if (payload.type === 'drop') {
    const filePath = payload.paths[0];
    if (!filePath) return;

    const preset = PRESETS.find((p) => p.key === activeKey)!;
    isConverting = true;
    hub.classList.add('busy');
    hubTitle.textContent = 'Сборка GIF';
    hubSub.textContent = preset.label;

    try {
      const res = await invoke<ConvertResult>('convert_to_gif', {
        inputPath: filePath,
        preset: { width: preset.width, fps: preset.fps, quality: preset.quality },
      });
      isConverting = false;
      hub.classList.remove('busy');
      showResultToast(res);
    } catch (err) {
      isConverting = false;
      hub.classList.remove('busy');
      showErrorToast(String(err));
    }
  }
});

initWheel();