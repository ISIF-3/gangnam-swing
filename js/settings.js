// Settings: tuning sliders saved in the browser

// ====================================================================
// Settings
// ====================================================================
export const DEFAULTS = { ropeSpeed: 200, ropeRange: 120, ropePull: 0.15, reelSpeed: 14, yankPower: 20, releaseBoost: 1.0, gravity: 22, airControl: 1.0, sensitivity: 1.0, fov: 70, volume: 70 };
export const S = { ...DEFAULTS };
try { const saved = JSON.parse(localStorage.getItem('gangnam_swing_settings') || 'null'); if (saved) for (const k in DEFAULTS) if (typeof saved[k] === 'number') S[k] = saved[k]; } catch (e) {}
export function saveSettings() { try { localStorage.setItem('gangnam_swing_settings', JSON.stringify(S)); } catch (e) {} }

export const SLIDERS = [
  ['ropeSpeed', '줄 발사 속도', 40, 400, 10, ' m/s'],
  ['ropeRange', '줄 최대 사거리', 30, 250, 5, ' m'],
  ['ropePull', '줄 연결 시 당김', 0, 0.4, 0.05, ''],
  ['reelSpeed', '줄 감기 속도 (Shift)', 4, 30, 1, ' m/s'],
  ['yankPower', '잡아채기 힘 (Space)', 5, 40, 1, ' m/s'],
  ['releaseBoost', '놓을 때 가속', 0, 2, 0.1, '×'],
  ['gravity', '중력', 5, 40, 1, ' m/s²'],
  ['airControl', '공중 제어력', 0, 3, 0.1, '×'],
  ['sensitivity', '마우스 감도', 0.2, 3, 0.1, '×'],
  ['fov', '시야각', 50, 100, 1, '°'],
  ['volume', '소리 크기', 0, 100, 5, '%'],
];
export const sliderBox = document.getElementById('sliders');
export const sliderInputs = {};
for (const [key, label, min, max, step, unit] of SLIDERS) {
  const div = document.createElement('div'); div.className = 'slider';
  div.innerHTML = `<label>${label}<span></span></label><input type="range" min="${min}" max="${max}" step="${step}">`;
  const input = div.querySelector('input'), span = div.querySelector('span');
  const show = () => { span.textContent = (+S[key]).toFixed(step < 1 ? 2 : 0) + unit; };
  input.value = S[key]; show();
  input.addEventListener('input', () => { S[key] = +input.value; show(); saveSettings(); });
  sliderInputs[key] = { input, show };
  sliderBox.appendChild(div);
}
