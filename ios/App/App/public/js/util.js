// 通用工具：金额、日期、哈希、DOM 辅助

export const pad2 = (n) => String(n).padStart(2, '0');

export function todayStr(d = new Date()) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function shiftDay(dateStr, days) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d + days);
  return todayStr(dt);
}

export function monthOf(dateStr) {
  return (dateStr || '').slice(0, 7);
}

/** 以周一为一周起点，返回该周的起始日期 */
export function weekStart(dateStr) {
  const [y, m, d] = (dateStr || todayStr()).split('-').map(Number);
  const dow = (new Date(y, m - 1, d).getDay() + 6) % 7; // 周一 = 0
  return shiftDay(dateStr || todayStr(), -dow);
}

/** 某月的最后一天 */
export function monthEnd(month) {
  const [y, m] = (month || currentMonth()).split('-').map(Number);
  return todayStr(new Date(y, m, 0));
}

/** 月份加减，返回 YYYY-MM */
export function shiftMonth(month, delta) {
  const [y, m] = (month || currentMonth()).split('-').map(Number);
  const dt = new Date(y, m - 1 + delta, 1);
  return `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}`;
}

export function currentMonth() {
  return todayStr().slice(0, 7);
}

export function lastMonths(n) {
  const out = [];
  const now = new Date();
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    out.push(`${d.getFullYear()}-${pad2(d.getMonth() + 1)}`);
  }
  return out;
}

export function lastDays(n) {
  const out = [];
  for (let i = n - 1; i >= 0; i--) out.push(shiftDay(todayStr(), -i));
  return out;
}

/** 生成闭区间日期列表（上限 120 天，防止无限循环） */
export function dateRange(from, to, max = 120) {
  const out = [];
  let d = from;
  while (d && d <= to && out.length < max) {
    out.push(d);
    d = shiftDay(d, 1);
  }
  return out;
}

export function monthLabel(m) {
  const [y, mm] = m.split('-');
  return `${y}年${Number(mm)}月`;
}

export function dayLabel(d) {
  const [, m, dd] = (d || '').split('-');
  const wk = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  const [y, mo, da] = (d || '').split('-').map(Number);
  const w = wk[new Date(y, (mo || 1) - 1, da || 1).getDay()];
  return `${Number(m)}月${Number(dd)}日 ${w}`;
}

/** 金额四舍五入到分 */
export function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

export function money(n) {
  const v = round2(n || 0);
  return '¥' + v.toFixed(2);
}

/** 去掉多余的 0，用于输入框回填 */
export function numStr(n) {
  if (n === null || n === undefined || n === '') return '';
  const v = round2(n);
  return String(v);
}

export function uid(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function toNumber(v, fallback = 0) {
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : fallback;
}

export function debounce(fn, wait = 200) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), wait);
  };
}

// ============ SHA-256（纯 JS 实现，避免依赖 crypto.subtle，file:// 下也能用） ============
const K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
];

function rotr(x, n) {
  return (x >>> n) | (x << (32 - n));
}

export function sha256(ascii) {
  const bytes = new TextEncoder().encode(ascii);
  const l = bytes.length * 8;
  const withPad = new Uint8Array(((bytes.length + 9 + 63) >> 6) << 6);
  withPad.set(bytes);
  withPad[bytes.length] = 0x80;
  const dv = new DataView(withPad.buffer);
  dv.setUint32(withPad.length - 4, l >>> 0, false);
  dv.setUint32(withPad.length - 8, Math.floor(l / 4294967296), false);

  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
  const w = new Uint32Array(64);

  for (let i = 0; i < withPad.length; i += 64) {
    for (let t = 0; t < 16; t++) w[t] = dv.getUint32(i + t * 4, false);
    for (let t = 16; t < 64; t++) {
      const s0 = rotr(w[t - 15], 7) ^ rotr(w[t - 15], 18) ^ (w[t - 15] >>> 3);
      const s1 = rotr(w[t - 2], 17) ^ rotr(w[t - 2], 19) ^ (w[t - 2] >>> 10);
      w[t] = (w[t - 16] + s0 + w[t - 7] + s1) >>> 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let t = 0; t < 64; t++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + K[t] + w[t]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e;
      e = (d + t1) >>> 0;
      d = c; c = b; b = a;
      a = (t1 + t2) >>> 0;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }
  return [h0, h1, h2, h3, h4, h5, h6, h7].map((v) => v.toString(16).padStart(8, '0')).join('');
}

/** 加盐多轮哈希，返回 {salt, hash} */
export function hashPassword(password, salt = null, rounds = 3000) {
  const s = salt || Math.random().toString(36).slice(2) + Date.now().toString(36);
  let h = sha256(`${s}|${password}`);
  for (let i = 0; i < rounds; i++) h = sha256(`${h}|${s}|${i}`);
  return { salt: s, hash: h };
}

export function verifyPassword(password, salt, hash) {
  return hashPassword(password, salt).hash === hash;
}

export function toast(msg, type = 'ok') {
  // 同一时间只保留一条提示，避免叠在一起挡住内容
  document.querySelectorAll('.toast').forEach((t) => t.remove());
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  el.textContent = msg;
  document.body.appendChild(el);
  requestAnimationFrame(() => el.classList.add('show'));
  setTimeout(() => {
    el.classList.remove('show');
    setTimeout(() => el.remove(), 260);
  }, 1900);
}

export function confirmDialog(message, okText = '确定删除') {
  return new Promise((resolve) => {
    const wrap = document.createElement('div');
    wrap.className = 'modal-mask';
    wrap.innerHTML = `
      <div class="modal-card small">
        <div class="modal-title">请确认</div>
        <div class="modal-body">${escapeHtml(message)}</div>
        <div class="modal-actions">
          <button class="btn ghost" data-act="cancel">取消</button>
          <button class="btn danger" data-act="ok">${escapeHtml(okText)}</button>
        </div>
      </div>`;
    document.body.appendChild(wrap);
    wrap.addEventListener('click', (e) => {
      const act = e.target.dataset?.act;
      if (act === 'ok') { wrap.remove(); resolve(true); }
      else if (act === 'cancel' || e.target === wrap) { wrap.remove(); resolve(false); }
    });
  });
}
