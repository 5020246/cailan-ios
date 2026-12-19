// 菜篮子 App 主逻辑：登录注册、买菜登记、明细、统计、我的
import * as S from './store.js';
import { CATEGORIES, CATEGORY_MAP, UNITS, matchUnit, matchCategory, explainUnit } from './presets.js';
import {
  todayStr, shiftDay, monthOf, currentMonth, dateRange, lastMonths, monthLabel, dayLabel,
  weekStart, monthEnd, shiftMonth,
  money, numStr, round2, escapeHtml, toNumber, toast, confirmDialog, uid, debounce
} from './util.js';
import { exportCSV, saveTextFile, showTextModal } from './export.js';
import { barChart, donutChart, ratioBars, SERIES_COLORS } from './charts.js';

const app = document.getElementById('app');
const sheetRoot = document.getElementById('sheet-root');

const state = {
  view: 'entry',
  authMode: 'login',
  recoverStep: 1,
  recoverUser: '',
  draft: null,
  // 明细页查询周期：day / week / month / custom
  filters: { period: 'day', day: todayStr(), week: todayStr(), month: currentMonth(), from: shiftDay(todayStr(), -6), to: todayStr() },
  stats: { mode: 'day', range: '7', keyword: '' },
  picker: { category: 'veg', keyword: '' }
};

const QUESTIONS = [
  '我出生的城市？',
  '我小学的名字？',
  '我母亲的姓名？',
  '我养的第一只宠物的名字？',
  '我最喜欢的一道菜？'
];

// ============ 草稿 ============
function draftKey() {
  const u = S.currentUser();
  return u ? `cailan_draft_${u.username}` : null;
}

function newDraft() {
  return { id: null, date: todayStr(), seller: S.getLastSeller(), note: '', items: [] };
}

function loadDraft() {
  const key = draftKey();
  if (!key) return newDraft();
  try {
    const raw = sessionStorage.getItem(key);
    if (raw) {
      const d = JSON.parse(raw);
      if (d && Array.isArray(d.items)) return d;
    }
  } catch (e) { /* ignore */ }
  return newDraft();
}

const persistDraft = debounce(() => {
  const key = draftKey();
  if (!key || !state.draft) return;
  if (!state.draft.items.length && !state.draft.note && !state.draft.seller) {
    sessionStorage.removeItem(key);
    return;
  }
  sessionStorage.setItem(key, JSON.stringify(state.draft));
}, 250);

function clearDraftStorage() {
  const key = draftKey();
  if (key) sessionStorage.removeItem(key);
}

function makeItem(name, opts = {}) {
  const r = S.resolveDish(name);
  const category = opts.category || r.category;
  const unit = opts.unit || r.unit;
  const price = opts.price !== undefined ? opts.price : (r.lastPrice || '');
  const qty = opts.qty !== undefined ? opts.qty : 1;
  return {
    id: uid('it'),
    name,
    category,
    unit,
    price: price === 0 ? '0' : String(price ?? ''),
    qty: String(qty),
    unitManual: !!opts.unitManual,
    unitSource: r.source
  };
}

function calcAmount(it) {
  return round2(toNumber(it.price) * toNumber(it.qty));
}

function catName(id) {
  return CATEGORY_MAP[id]?.name || '其他';
}

// ============ 底部导航图标（线性 SVG，选中加粗描边） ============
const svg = (d, extra = '') =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}${extra}</svg>`;

const ICONS = {
  // 菜篮子
  entry: svg('<path d="M4 10h16l-1.4 8.4A2 2 0 0 1 16.6 20H7.4a2 2 0 0 1-2-1.6L4 10Z"/><path d="M8.5 10V7.5a3.5 3.5 0 0 1 7 0V10"/><path d="M9 14v2M12 14v2M15 14v2"/>'),
  // 明细清单
  list: svg('<path d="M8 6h11M8 12h11M8 18h11"/><path d="M4 6h.01M4 12h.01M4 18h.01"/>'),
  // 统计柱状图
  stats: svg('<path d="M4 20h16"/><rect x="6" y="11" width="3" height="6" rx="1"/><rect x="11" y="6" width="3" height="11" rx="1"/><rect x="16" y="13" width="3" height="4" rx="1"/>'),
  // 我的
  me: svg('<circle cx="12" cy="8.5" r="3.5"/><path d="M5 20a7 7 0 0 1 14 0"/>')
};

// ============ 骨架渲染 ============
function renderApp() {
  const user = S.currentUser();
  if (!user) {
    app.innerHTML = authHTML();
    state.draft = null;
    return;
  }
  if (!state.draft) state.draft = loadDraft();
  app.innerHTML = `<main id="page"></main>${tabbarHTML()}`;
  renderPage();
}

function tabbarHTML() {
  const tabs = [
    { id: 'entry', name: '登记', ic: ICONS.entry },
    { id: 'list', name: '明细', ic: ICONS.list },
    { id: 'stats', name: '统计', ic: ICONS.stats },
    { id: 'me', name: '我的', ic: ICONS.me }
  ];
  return `<nav id="tabbar">${tabs
    .map((t) => `<button class="tab ${state.view === t.id ? 'on' : ''}" data-act="tab" data-view="${t.id}"><span class="ic">${t.ic}</span><span class="tx">${t.name}</span><i class="dot"></i></button>`)
    .join('')}</nav>`;
}

function renderPage() {
  const page = document.getElementById('page');
  if (!page) return;
  if (state.view === 'entry') pageEntry(page);
  else if (state.view === 'list') pageList(page);
  else if (state.view === 'stats') pageStats(page);
  else pageMe(page);
  const tabs = document.querySelectorAll('#tabbar .tab');
  tabs.forEach((t) => t.classList.toggle('on', t.dataset.view === state.view));
  window.scrollTo({ top: 0 });
}

// ============ 登录 / 注册 / 找回密码 ============
function authHTML() {
  const m = state.authMode;
  const logo = `
    <div class="auth-logo">
      <div class="logo">🧺</div>
      <h1>菜篮子</h1>
      <p>买菜登记 · 金额统计 · 明细导出</p>
    </div>`;

  if (m === 'login') {
    return `
    <div class="auth-wrap">${logo}
      <div class="auth-card">
        <div class="field"><div class="field-label">用户名</div><input id="a-user" autocomplete="username" placeholder="请输入用户名"></div>
        <div class="field"><div class="field-label">密码</div>
          <div class="pwd-wrap"><input id="a-pwd" type="password" autocomplete="current-password" placeholder="请输入密码"><button class="pwd-toggle" data-act="toggle-pwd" data-target="a-pwd">显示</button></div>
        </div>
        <button class="btn block primary" data-act="login">登录</button>
        <div class="auth-switch">
          <button data-act="auth-mode" data-mode="register">注册新账号</button> ·
          <button data-act="auth-mode" data-mode="recover">忘记密码</button>
        </div>
      </div>
    </div>`;
  }

  if (m === 'register') {
    return `
    <div class="auth-wrap">${logo}
      <div class="auth-card">
        <div class="field"><div class="field-label">用户名</div><input id="r-user" autocomplete="username" placeholder="2~20 位，中文/字母/数字"></div>
        <div class="field"><div class="field-label">密码（至少 6 位）</div>
          <div class="pwd-wrap"><input id="r-pwd" type="password" autocomplete="new-password" placeholder="设置登录密码"><button class="pwd-toggle" data-act="toggle-pwd" data-target="r-pwd">显示</button></div>
        </div>
        <div class="field"><div class="field-label">确认密码</div><input id="r-pwd2" type="password" autocomplete="new-password" placeholder="再次输入密码"></div>
        <div class="field"><div class="field-label">密保问题（用于找回密码）</div>
          <select id="r-q">${QUESTIONS.map((q) => `<option value="${escapeHtml(q)}">${escapeHtml(q)}</option>`).join('')}<option value="__custom">自定义问题…</option></select>
          <input id="r-q-custom" placeholder="请输入自定义问题" style="margin-top:8px;display:none">
        </div>
        <div class="field"><div class="field-label">密保答案</div><input id="r-a" placeholder="请牢记，忘记密码时用它找回"></div>
        <button class="btn block primary" data-act="register">注册并登录</button>
        <div class="auth-switch">已有账号？<button data-act="auth-mode" data-mode="login">去登录</button></div>
      </div>
    </div>`;
  }

  // recover
  const step = state.recoverStep;
  return `
  <div class="auth-wrap">${logo}
    <div class="auth-card">
      ${step === 1 ? `
        <div class="field"><div class="field-label">用户名</div><input id="f-user" value="${escapeHtml(state.recoverUser)}" placeholder="请输入注册时的用户名"></div>
        <button class="btn block primary" data-act="recover-step1">下一步</button>
      ` : `
        <div class="field"><div class="field-label">账号</div><input value="${escapeHtml(state.recoverUser)}" disabled></div>
        <div class="field"><div class="field-label">密保问题：${escapeHtml(state.recoverQuestion || '')}</div><input id="f-answer" placeholder="请输入密保答案"></div>
        <div class="field"><div class="field-label">新密码（至少 6 位）</div><input id="f-newpwd" type="password" placeholder="设置新密码"></div>
        <div class="field"><div class="field-label">确认新密码</div><input id="f-newpwd2" type="password" placeholder="再次输入新密码"></div>
        <button class="btn block primary" data-act="recover-step2">重置密码</button>
      `}
      <div class="auth-switch"><button data-act="auth-mode" data-mode="login">返回登录</button></div>
    </div>
  </div>`;
}

// ============ 登记页 ============
function pageEntry(page) {
  const d = state.draft;
  const sellers = S.listSellers();
  page.innerHTML = `
  <header class="topbar">
    <div>
      <h1>${d.id ? '编辑登记' : '买菜登记'}</h1>
      <div class="sub">${d.id ? '修改后保存即可覆盖原记录' : '记一笔，算清楚'}</div>
    </div>
    <div class="topbar-right">
      ${d.id ? '<button class="btn sm ghost" data-act="cancel-edit">取消编辑</button>' : ''}
    </div>
  </header>

  <section class="live-stats">
    <div class="ls-tile">
      <div class="ls-label">当日购买金额</div>
      <div class="ls-val brand" id="ls-amount">¥0.00</div>
      <div class="ls-sub" id="ls-amount-sub">含本单</div>
    </div>
    <div class="ls-tile">
      <div class="ls-label">当日购买单数</div>
      <div class="ls-val" id="ls-count">0</div>
      <div class="ls-sub" id="ls-count-sub">已登记</div>
    </div>
  </section>

  <section class="card">
    <div class="field">
      <div class="field-label">购买日期</div>
      <div class="inline-row">
        <input type="date" id="f-date" value="${d.date}">
        <button class="btn sm ghost" data-act="date-today">今天</button>
        <button class="btn sm ghost" data-act="date-yesterday">昨天</button>
      </div>
    </div>
    <div class="field">
      <div class="field-label">出售人 <span style="font-weight:400">（预设点选即填，可直接输入新的）</span></div>
      <div class="chips" id="seller-chips">
        ${sellers.map((s) => `<button class="chip ${s === d.seller ? 'on' : ''}" data-act="pick-seller" data-name="${escapeHtml(s)}">${escapeHtml(s)}</button>`).join('')}
        ${sellers.length ? '' : '<span class="hint" style="margin:0">还没有预设，输入名字保存后会自动成为预设</span>'}
      </div>
      <div class="inline-row" style="margin-top:8px">
        <input id="f-seller" placeholder="出售人姓名 / 摊位 / 超市" value="${escapeHtml(d.seller)}">
      </div>
    </div>
  </section>

  <section class="card">
    <div class="card-head">
      <h2>采购明细</h2>
      <button class="btn sm" data-act="open-picker">＋ 添加菜品</button>
    </div>
    <div class="items-wrap" id="items"></div>
    <div class="total-row"><span>合计金额</span><b id="grand-total">¥0.00</b></div>
    <input id="f-note" placeholder="备注（可不填，如：超市促销、家里来客）" value="${escapeHtml(d.note)}">
  </section>

  <div class="sticky-actions">
    <button class="btn primary" data-act="save-record">${d.id ? '保存修改' : '保存登记'}</button>
  </div>`;
  renderItems();
}

/** 登记页顶部实时统计：所选日期的累计金额与单数（含正在填写的这一单） */
function updateLiveStats() {
  const amtEl = document.getElementById('ls-amount');
  const cntEl = document.getElementById('ls-count');
  if (!amtEl || !cntEl || !state.draft) return;
  const d = state.draft;
  const date = d.date || todayStr();
  const { records } = S.queryRecords({ dateFrom: date, dateTo: date });
  let amount = 0;
  let count = 0;
  for (const r of records) {
    if (d.id && r.id === d.id) continue; // 编辑时排除本单旧值，避免重复计算
    amount += r.sum;
    count += 1;
  }
  const draftSum = round2(d.items.reduce((s, it) => s + calcAmount(it), 0));
  const hasDraft = d.items.length > 0;
  amount = round2(amount + draftSum);
  if (hasDraft) count += 1;

  amtEl.textContent = money(amount);
  cntEl.textContent = String(count);
  const amtSub = document.getElementById('ls-amount-sub');
  const cntSub = document.getElementById('ls-count-sub');
  if (amtSub) amtSub.textContent = hasDraft ? `已登记 ${money(round2(amount - draftSum))} + 本单 ${money(draftSum)}` : '当日已登记';
  if (cntSub) cntSub.textContent = hasDraft ? `已登记 ${count - 1} 单 + 本单` : '当日已登记';
}

function itemRow(it) {
  const amount = calcAmount(it);
  const hint = it.unitManual
    ? `单位已手动指定：${it.unit}`
    : `已自动匹配单位：${it.unit}${it.unitSource === 'history' ? '（按你的购买习惯）' : it.unitSource === 'custom' ? '（自定义菜品库）' : explainUnit(it.name) ? `（${explainUnit(it.name)}）` : ''}`;
  return `
  <div class="item" data-id="${it.id}">
    <div class="item-head">
      <span class="cat-tag ${it.category}" data-role="tag">${catName(it.category)}</span>
      <input class="it-name" data-field="name" value="${escapeHtml(it.name)}" placeholder="菜品名称，可直接改">
      <button class="icon-btn" data-act="del-item" data-id="${it.id}" aria-label="删除">✕</button>
    </div>
    <div class="item-grid">
      <label>单价(元)<input class="it-price" data-field="price" inputmode="decimal" value="${escapeHtml(it.price)}" placeholder="0.00"></label>
      <label>数量<input class="it-qty" data-field="qty" inputmode="decimal" value="${escapeHtml(it.qty)}" placeholder="0"></label>
      <label>单位<select class="it-unit" data-field="unit">${UNITS.map((u) => `<option value="${u}" ${u === it.unit ? 'selected' : ''}>${u}</option>`).join('')}</select></label>
      <label>金额(元)<input class="it-amount" data-field="amount" inputmode="decimal" value="${amount ? numStr(amount) : ''}" placeholder="自动"></label>
    </div>
    <div class="item-hint" data-role="hint">${escapeHtml(hint)}</div>
  </div>`;
}

function renderItems() {
  const box = document.getElementById('items');
  if (!box) return;
  const d = state.draft;
  if (!d.items.length) {
    box.innerHTML = `<div class="empty-items">还没有菜品，点上方「＋ 添加菜品」<br>按品类挑选，长按菜品可删除</div>`;
  } else {
    box.innerHTML = d.items.map(itemRow).join('');
  }
  updateTotal();
}

function updateTotal() {
  const el = document.getElementById('grand-total');
  if (el) {
    const sum = round2(state.draft.items.reduce((s, it) => s + calcAmount(it), 0));
    el.textContent = money(sum);
  }
  updateLiveStats();
}

function findItem(id) {
  return state.draft.items.find((i) => i.id === id);
}

// ============ 菜品选择弹层 ============
function pickerTabsHTML() {
  return CATEGORIES
    .map((t) => `<button class="chip ${state.picker.category === t.id ? 'on' : ''}" data-act="pk-tab" data-cat="${t.id}">${t.icon ? t.icon + ' ' : ''}${t.name}</button>`)
    .join('');
}

function openPicker() {
  state.picker = { category: 'veg', keyword: '' };
  sheetRoot.innerHTML = `
  <div class="sheet-mask" data-act="close-picker">
    <div class="sheet">
      <div class="sheet-head">
        <input id="pk-search" placeholder="搜索菜品名，找不到可直接输入后点＋添加" autocomplete="off">
        <button class="btn sm ghost" data-act="close-picker">完成</button>
      </div>
      <div class="sheet-tabs" id="pk-tabs">${pickerTabsHTML()}</div>
      <div class="pk-added" id="pk-added"></div>
      <div class="pk-list" id="pk-list"></div>
      <div class="pk-foot">
        <span>长按菜品可删除 · 列表内点名称直接加入本单</span>
        <button class="btn sm ghost" data-act="open-trash">🗑️ 已删除</button>
      </div>
    </div>
  </div>`;
  renderPickerList();
  renderPickerAdded();
  const s = document.getElementById('pk-search');
  if (s) s.focus();
}

/** 弹层内展示「已添加」列表：加完立刻能看到结果，不再需要关掉弹层才看得到 */
function renderPickerAdded() {
  const box = document.getElementById('pk-added');
  if (!box || !state.draft) return;
  const items = state.draft.items;
  if (!items.length) {
    box.innerHTML = '<span class="pa-empty">点下方菜品即可加入，可连选多个</span>';
    return;
  }
  const sum = round2(items.reduce((s, it) => s + calcAmount(it), 0));
  box.innerHTML = `
    <span class="pa-count">已添加 ${items.length} 项 · ${money(sum)}</span>
    <span class="pa-chips">${items.map((it) => `<span class="pa-chip">${escapeHtml(it.name)}</span>`).join('')}</span>`;
}

function renderPickerList() {
  const box = document.getElementById('pk-list');
  if (!box) return;
  const { category, keyword } = state.picker;
  const list = S.dishCandidates(category, keyword);
  const kw = keyword.trim();
  let quick = '';
  if (kw && !list.some((d) => d.name === kw)) {
    quick = `<button class="pk-quick" data-act="pk-quick">＋ 添加「${escapeHtml(kw)}」</button>`;
  }
  if (!list.length && !kw) {
    quick = `<div class="pk-empty">该品类暂无菜品<br><span>可在上方搜索框输入名称，点＋添加</span></div>`;
  }
  box.innerHTML = quick + list
    .map((d) => `
      <button class="pk-item" data-act="pk-pick" data-name="${escapeHtml(d.name)}" data-unit="${escapeHtml(d.unit)}" data-cat="${d.category}">
        <span class="nm">${escapeHtml(d.name)}</span>
      </button>`)
    .join('');
}

function closePicker() {
  sheetRoot.innerHTML = '';
  renderItems();
}

function addItemToDraft(name, { category, unit, price, qty, unitManual } = {}) {
  const it = makeItem(name, { category, unit, price, qty, unitManual });
  state.draft.items.push(it);
  persistDraft();
  return it;
}

// ============ 明细页 ============
/** 把当前周期设置换算成起止日期 */
function listRange() {
  const f = state.filters;
  if (f.period === 'day') {
    const d = f.day || todayStr();
    return { dateFrom: d, dateTo: d, label: dayLabel(d) };
  }
  if (f.period === 'week') {
    const from = weekStart(f.week || todayStr());
    const to = shiftDay(from, 6);
    return { dateFrom: from, dateTo: to, label: `${from} ~ ${to}` };
  }
  if (f.period === 'month') {
    const m = f.month || currentMonth();
    return { dateFrom: `${m}-01`, dateTo: monthEnd(m), label: monthLabel(m) };
  }
  const from = f.from || todayStr();
  const to = f.to && f.to >= from ? f.to : from;
  return { dateFrom: from, dateTo: to, label: from === to ? from : `${from} ~ ${to}` };
}

function pageList(page) {
  const f = state.filters;
  const range = listRange();
  const res = S.queryRecords({ dateFrom: range.dateFrom, dateTo: range.dateTo });

  const groups = {};
  for (const r of res.records) (groups[r.date] ||= []).push(r);
  const dates = Object.keys(groups).sort((a, b) => b.localeCompare(a));

  const periods = [['day', '按天'], ['week', '按周'], ['month', '按月'], ['custom', '自定义']];

  let pickerHTML = '';
  if (f.period === 'day') {
    pickerHTML = `
      <div class="range-row">
        <button class="btn sm ghost" data-act="list-shift" data-delta="-1">‹ 前一天</button>
        <input type="date" id="fl-day" value="${f.day}">
        <button class="btn sm ghost" data-act="list-shift" data-delta="1">后一天 ›</button>
      </div>`;
  } else if (f.period === 'week') {
    pickerHTML = `
      <div class="range-row">
        <button class="btn sm ghost" data-act="list-shift" data-delta="-7">‹ 上周</button>
        <input type="date" id="fl-week" value="${f.week}">
        <button class="btn sm ghost" data-act="list-shift" data-delta="7">下周 ›</button>
      </div>
      <div class="hint" style="text-align:center;margin-top:6px">本周 ${range.dateFrom} ~ ${range.dateTo}（选周内任意一天即可）</div>`;
  } else if (f.period === 'month') {
    pickerHTML = `
      <div class="range-row">
        <button class="btn sm ghost" data-act="list-shift" data-delta="-1">‹ 上月</button>
        <input type="month" id="fl-month" value="${f.month}">
        <button class="btn sm ghost" data-act="list-shift" data-delta="1">下月 ›</button>
      </div>`;
  } else {
    pickerHTML = `
      <div class="range-row two">
        <label>起始日期<input type="date" id="fl-from" value="${f.from}"></label>
        <label>结束日期<input type="date" id="fl-to" value="${f.to}"></label>
      </div>`;
  }

  page.innerHTML = `
  <header class="topbar">
    <div><h1>明细</h1><div class="sub">共 ${res.count} 单 · ${res.itemCount} 项</div></div>
    <div class="topbar-right"><button class="btn sm" data-act="export-filtered">导出 CSV</button></div>
  </header>

  <div class="seg four">
    ${periods.map(([v, n]) => `<button class="${f.period === v ? 'on' : ''}" data-act="list-period" data-period="${v}">${n}</button>`).join('')}
  </div>

  <section class="card range-card">
    ${pickerHTML}
    <div class="summary-strip">
      <span>${escapeHtml(range.label)} 合计</span>
      <b>${money(res.total)}</b>
    </div>
    <button class="btn block" data-act="export-filtered">导出该时段明细 CSV</button>
  </section>

  ${dates.length ? dates.map((date) => {
    const rs = groups[date];
    const daySum = round2(rs.reduce((s, r) => s + r.sum, 0));
    return `
    <div class="day-group">
      <div class="day-head"><b>${dayLabel(date)}</b><span>${rs.length} 单 · ${money(daySum)}</span></div>
      ${rs.map(recordCard).join('')}
    </div>`;
  }).join('') : `
    <div class="empty-state">
      <div class="big">🥬</div>
      <div>该时段没有登记记录</div>
      <div class="hint">换个时段看看，或去「登记」页记一笔</div>
    </div>`}`;
}

function recordCard(r) {
  return `
  <div class="rec-card" data-id="${r.id}">
    <div class="rec-head">
      <span class="seller">${escapeHtml(r.seller || '（未填出售人）')}</span>
      <span class="rec-sum">${money(r.sum)}</span>
    </div>
    <div class="rec-items">
      ${r.items.map((it) => `
        <div class="rec-item">
          <div class="ri-name"><span class="cat-tag ${it.category}">${catName(it.category)}</span><span class="nm">${escapeHtml(it.name)}</span></div>
          <span class="ri-meta">${numStr(it.price)} × ${numStr(it.qty)}${escapeHtml(it.unit)}</span>
          <span class="ri-amt">${money(it.amount)}</span>
        </div>`).join('')}
    </div>
    ${r.note ? `<div class="rec-note">备注：${escapeHtml(r.note)}</div>` : ''}
    <div class="rec-actions">
      <button class="btn sm ghost" data-act="edit-record" data-id="${r.id}">编辑</button>
      <button class="btn sm ghost" data-act="del-record" data-id="${r.id}" style="color:var(--danger)">删除</button>
    </div>
  </div>`;
}

// ============ 统计页 ============
function statsRange() {
  const st = state.stats;
  if (st.mode === 'month') {
    const months = lastMonths(12);
    return { dateFrom: `${months[0]}-01`, dateTo: todayStr(), months };
  }
  if (st.range === 'month') return { dateFrom: `${currentMonth()}-01`, dateTo: todayStr() };
  const n = Number(st.range) || 30;
  return { dateFrom: shiftDay(todayStr(), -(n - 1)), dateTo: todayStr() };
}

function pageStats(page) {
  const st = state.stats;
  const range = statsRange();
  const kw = st.keyword.trim();
  const catData = S.statsByCategory({ ...range, keyword: kw });
  const top = S.statsTopDishes({ ...range, keyword: kw, limit: 10 });
  const sellers = S.statsBySeller({ ...range, keyword: kw });

  let kpiHTML = '';
  let chartHTML = '';
  let tableHTML = '';

  if (st.mode === 'day') {
    const days = S.statsByDay(range.dateFrom, range.dateTo, kw);
    const total = round2(days.reduce((s, d) => s + d.amount, 0));
    const count = days.reduce((s, d) => s + d.count, 0);
    const span = Math.max(1, Math.round((new Date(range.dateTo) - new Date(range.dateFrom)) / 86400000) + 1);
    kpiHTML = `
      <div class="kpi"><div class="k-label">期间合计</div><div class="k-val brand">${money(total)}</div></div>
      <div class="kpi"><div class="k-label">登记笔数</div><div class="k-val">${count}</div></div>
      <div class="kpi"><div class="k-label">日均支出</div><div class="k-val">${money(total / span)}</div></div>`;
    const allDays = dateRange(range.dateFrom, range.dateTo);
    const list = allDays.map((d) => days.find((x) => x.key === d) || { key: d, amount: 0, count: 0 });
    chartHTML = barChart(list.map((d) => ({ ...d, label: d.key.slice(5).replace('-', '/') })), { height: 176, fit: list.length <= 12 });
    tableHTML = `
      <table class="stat-table">
        <thead><tr><th>日期</th><th class="num">单数</th><th class="num">金额</th></tr></thead>
        <tbody>
          ${days.slice().reverse().map((d) => `<tr><td>${d.key.slice(5).replace('-', '/')} ${dayLabel(d.key).split(' ')[1]}</td><td class="num">${d.count}</td><td class="num">${money(d.amount)}</td></tr>`).join('') || '<tr><td colspan="3" style="text-align:center;color:var(--sub)">暂无数据</td></tr>'}
        </tbody>
      </table>`;
  } else {
    const months13 = lastMonths(13);
    const rows = S.statsByMonth(months13, kw);
    const shown = rows.slice(1);
    const total = round2(shown.reduce((s, m) => s + m.amount, 0));
    const count = shown.reduce((s, m) => s + m.count, 0);
    kpiHTML = `
      <div class="kpi"><div class="k-label">近 12 个月合计</div><div class="k-val brand">${money(total)}</div></div>
      <div class="kpi"><div class="k-label">登记笔数</div><div class="k-val">${count}</div></div>
      <div class="kpi"><div class="k-label">月均支出</div><div class="k-val">${money(total / 12)}</div></div>`;
    chartHTML = barChart(shown.map((m) => ({ ...m, label: `${Number(m.key.slice(5))}月` })), { height: 176 });
    tableHTML = `
      <table class="stat-table">
        <thead><tr><th>月份</th><th class="num">单数</th><th class="num">金额</th><th class="num">环比</th></tr></thead>
        <tbody>
          ${shown.slice().reverse().map((m) => {
            const prev = rows[months13.indexOf(m.key) - 1];
            let mom = '—';
            if (prev && prev.amount > 0) {
              const p = ((m.amount - prev.amount) / prev.amount) * 100;
              mom = `<span class="${p >= 0 ? 'up' : 'down'}">${p >= 0 ? '+' : ''}${p.toFixed(1)}%</span>`;
            }
            return `<tr><td>${monthLabel(m.key)}</td><td class="num">${m.count}</td><td class="num">${money(m.amount)}</td><td class="num">${mom}</td></tr>`;
          }).join('')}
        </tbody>
      </table>`;
  }

  page.innerHTML = `
  <header class="topbar">
    <div><h1>统计</h1><div class="sub">${st.mode === 'day' ? '按天看花销' : '按月看趋势'}</div></div>
    <div class="topbar-right"><button class="btn sm ghost" data-act="export-stats">导出明细</button></div>
  </header>

  <div class="seg">
    <button class="${st.mode === 'day' ? 'on' : ''}" data-act="stats-mode" data-mode="day">按天</button>
    <button class="${st.mode === 'month' ? 'on' : ''}" data-act="stats-mode" data-mode="month">按月</button>
  </div>

  <section class="card search-card">
    <div class="search-row">
      <span class="search-ic">🔍</span>
      <input id="st-kw" placeholder="搜索菜品名称 / 出售人" value="${escapeHtml(st.keyword)}" autocomplete="off">
      ${kw ? '<button class="btn sm ghost" data-act="stats-clear-kw">清除</button>' : ''}
    </div>
    ${kw ? `<div class="hint">已按「${escapeHtml(kw)}」过滤，全部统计同步生效</div>` : ''}
  </section>

  ${st.mode === 'day' ? `
  <div class="chips" style="margin:0 12px 12px">
    ${[['7', '近 7 天'], ['30', '近 30 天'], ['month', '本月']].map(([v, n]) => `<button class="chip ${String(st.range) === v ? 'on' : ''}" data-act="stats-range" data-range="${v}">${n}</button>`).join('')}
  </div>` : ''}

  <div class="kpi-grid">${kpiHTML}</div>

  <section class="card">
    <div class="card-head"><h2>${st.mode === 'day' ? '每日金额' : '每月金额'}</h2><span class="hint" style="margin:0">${range.dateFrom} ~ ${range.dateTo}</span></div>
    ${chartHTML}
  </section>

  <section class="card">
    <div class="card-head"><h2>${st.mode === 'day' ? '每日明细' : '每月明细'}</h2></div>
    ${tableHTML}
  </section>

  <section class="card">
    <div class="card-head"><h2>品类占比</h2></div>
    ${catData.length ? `
      <div class="cat-stat">
        ${donutChart(catData, SERIES_COLORS)}
        <div class="ratio-list">${ratioBars(catData, SERIES_COLORS)}</div>
      </div>` : '<div class="hint" style="text-align:center;padding:16px 0">暂无数据</div>'}
  </section>

  <section class="card">
    <div class="card-head"><h2>菜品支出排行</h2><span class="hint" style="margin:0">按金额</span></div>
    ${top.length ? top.map((d, i) => `
      <div class="rank-row">
        <div class="rank-no ${i < 3 ? 'top' : ''}">${i + 1}</div>
        <div class="rank-main">
          <div class="nm">${escapeHtml(d.name)} <span class="cat-tag ${d.category}">${catName(d.category)}</span></div>
          <div class="meta">买 ${d.count} 次 · 共 ${numStr(d.qty)}${escapeHtml(d.unit)}</div>
        </div>
        <div class="rank-amt">${money(d.amount)}</div>
      </div>`).join('') : '<div class="hint" style="text-align:center;padding:16px 0">暂无数据</div>'}
  </section>

  <section class="card">
    <div class="card-head"><h2>出售人汇总</h2></div>
    ${sellers.length ? sellers.map((s) => `
      <div class="rank-row" style="grid-template-columns:1fr auto">
        <div class="rank-main"><div class="nm">${escapeHtml(s.name)}</div><div class="meta">${s.count} 单</div></div>
        <div class="rank-amt">${money(s.amount)}</div>
      </div>`).join('') : '<div class="hint" style="text-align:center;padding:16px 0">暂无数据</div>'}
  </section>`;

  // 图表可横向滚动时，默认停在最新日期一侧
  requestAnimationFrame(() => {
    document.querySelectorAll('.bar-chart').forEach((c) => {
      c.scrollLeft = c.scrollWidth;
    });
  });
}

// ============ 我的页 ============
function pageMe(page) {
  const u = S.currentUser();
  const data = S.loadData();
  const sellers = S.listSellers();
  const custom = S.listCustomDishes();
  const total = round2(data.records.reduce((s, r) => s + r.items.reduce((x, i) => x + i.amount, 0), 0));
  const itemTotal = data.records.reduce((s, r) => s + r.items.length, 0);

  page.innerHTML = `
  <header class="topbar"><div><h1>我的</h1><div class="sub">账号与预设管理</div></div></header>

  <section class="card">
    <div class="user-card">
      <div class="avatar">${escapeHtml(u.username.slice(0, 1).toUpperCase())}</div>
      <div>
        <div class="u-name">${escapeHtml(u.username)}</div>
        <div class="u-meta">${data.records.length} 单 · ${itemTotal} 项 · 累计 ${money(total)}</div>
        <div class="u-meta">注册于 ${new Date(u.createdAt).toLocaleDateString('zh-CN')}</div>
      </div>
    </div>
  </section>

  <div class="section-title">出售人预设</div>
  <section class="card">
    <div class="tag-list">
      ${sellers.map((s) => `<span class="tag-item">${escapeHtml(s)}<button data-act="del-seller" data-name="${escapeHtml(s)}" aria-label="删除">✕</button></span>`).join('') || '<span class="hint" style="margin:0">还没有预设，登记时填写的出售人会自动加到这里</span>'}
    </div>
    <div class="inline-row">
      <input id="m-seller" placeholder="新增出售人，如：张姐 / 楼下超市">
      <button class="btn sm" data-act="add-seller">添加</button>
    </div>
  </section>

  <div class="section-title">自定义菜品库</div>
  <section class="card">
    <div class="tag-list">
      ${custom.map((d) => `<span class="tag-item">${escapeHtml(d.name)}<span style="color:var(--sub);font-size:11px">${catName(d.category)}·${escapeHtml(d.unit)}</span><button data-act="del-dish" data-name="${escapeHtml(d.name)}" aria-label="删除">✕</button></span>`).join('') || '<span class="hint" style="margin:0">还没有自定义菜品，登记时输入的新菜品会自动加到这里</span>'}
    </div>
    <div class="pk-custom-row">
      <input id="m-dish" placeholder="菜品名称">
      <select id="m-dish-cat">${CATEGORIES.map((c) => `<option value="${c.id}">${c.name}</option>`).join('')}</select>
      <select id="m-dish-unit">${UNITS.map((x) => `<option value="${x}">${x}</option>`).join('')}</select>
      <button class="btn sm" data-act="add-dish">添加</button>
    </div>
    <div class="hint">预设菜品共 ${S.dishCandidates('all').length} 个，含蔬菜类、肉蛋类、调料类、其他、海产类、水果类 6 大品类；这里只管理你自己加的菜品</div>
  </section>

  <div class="section-title">数据管理</div>
  <section class="card">
    <div class="list-row" data-act="export-all"><div class="lr-left"><span>📄</span><div><div class="lr-title">导出全部明细</div><div class="lr-sub">CSV 表格，可用 Excel 打开</div></div></div><span class="lr-arrow">›</span></div>
    <div class="list-row" data-act="backup"><div class="lr-left"><span>💾</span><div><div class="lr-title">备份数据</div><div class="lr-sub">导出 JSON，换手机时导入恢复</div></div></div><span class="lr-arrow">›</span></div>
    <div class="list-row" data-act="restore"><div class="lr-left"><span>📥</span><div><div class="lr-title">导入备份</div><div class="lr-sub">会覆盖当前账号的数据</div></div></div><span class="lr-arrow">›</span></div>
    <div class="list-row" data-act="clear-data"><div class="lr-left"><span>🧹</span><div><div class="lr-title" style="color:var(--danger)">清空全部记录</div><div class="lr-sub">不可恢复，建议先备份</div></div></div><span class="lr-arrow">›</span></div>
    <input type="file" id="m-file" accept=".json,application/json" style="display:none">
  </section>

  <div class="section-title">账号</div>
  <section class="card">
    <div class="list-row" data-act="change-pwd"><div class="lr-left"><span>🔒</span><div><div class="lr-title">修改密码</div></div></div><span class="lr-arrow">›</span></div>
    <div class="list-row" data-act="logout"><div class="lr-left"><span>🚪</span><div><div class="lr-title">退出登录</div></div></div><span class="lr-arrow">›</span></div>
    <div class="list-row" data-act="del-account"><div class="lr-left"><span>🗑️</span><div><div class="lr-title" style="color:var(--danger)">注销账号</div><div class="lr-sub">删除账号及全部数据</div></div></div><span class="lr-arrow">›</span></div>
  </section>

  <div class="section-title">关于</div>
  <section class="card">
    <div class="about-block">
      <div class="about-name">🥬 菜篮子</div>
      <div class="about-ver">v1.0.0 · 本地离线版</div>
      <div class="about-line"><span>开发者</span><span>孔维月</span></div>
      <div class="about-line"><span>开发时间</span><span>2026年12月20日</span></div>
    </div>
    <div class="about-desc">数据保存在本机，不上传服务器；每个账号的数据互相独立。忘记密码可用注册时设置的密保问题找回。</div>
    <div class="about-terms">
      <div class="about-terms-title">使用声明</div>
      <ol>
        <li>禁止未经授权，对本软件进行任何形式的修改、复制、传播或发行；</li>
        <li>您在使用本软件时需遵守国家法律法规和相关规定，不得利用本软件从事任何非法、违法或损害他人利益行为，您应对您在本软件上的行为负责，并承担由此产生的所有法律责任。</li>
      </ol>
    </div>
  </section>`;

  // 自定义菜品名称变化时自动匹配
  const dishInput = document.getElementById('m-dish');
  if (dishInput) {
    dishInput.addEventListener('input', () => {
      const n = dishInput.value.trim();
      if (!n) return;
      document.getElementById('m-dish-cat').value = matchCategory(n);
      document.getElementById('m-dish-unit').value = matchUnit(n);
    });
  }
}

// ============ 弹窗：修改密码 ============
function openChangePwd() {
  const wrap = document.createElement('div');
  wrap.className = 'modal-mask';
  wrap.innerHTML = `
    <div class="modal-card">
      <div class="modal-title">修改密码</div>
      <div class="modal-body">
        <div class="field"><div class="field-label">原密码</div><input id="cp-old" type="password"></div>
        <div class="field"><div class="field-label">新密码（至少 6 位）</div><input id="cp-new" type="password"></div>
        <div class="field"><div class="field-label">确认新密码</div><input id="cp-new2" type="password"></div>
      </div>
      <div class="modal-actions">
        <button class="btn ghost" data-act="modal-close">取消</button>
        <button class="btn" data-act="cp-submit">确定</button>
      </div>
    </div>`;
  document.body.appendChild(wrap);
  wrap.addEventListener('click', (e) => {
    if (e.target === wrap || e.target.dataset?.act === 'modal-close') wrap.remove();
    if (e.target.dataset?.act === 'cp-submit') {
      const oldP = wrap.querySelector('#cp-old').value;
      const n1 = wrap.querySelector('#cp-new').value;
      const n2 = wrap.querySelector('#cp-new2').value;
      if (n1 !== n2) return toast('两次输入的新密码不一致', 'err');
      const r = S.changePassword(oldP, n1);
      if (!r.ok) return toast(r.msg, 'err');
      wrap.remove();
      toast('密码已修改');
    }
  });
}

// ============ 全局事件 ============
const actions = {
  tab(el) {
    state.view = el.dataset.view;
    renderPage();
  },

  // ---- 登录注册 ----
  'auth-mode'(el) {
    state.authMode = el.dataset.mode;
    state.recoverStep = 1;
    renderApp();
  },
  'toggle-pwd'(el) {
    const input = document.getElementById(el.dataset.target);
    if (!input) return;
    const isPwd = input.type === 'password';
    input.type = isPwd ? 'text' : 'password';
    el.textContent = isPwd ? '隐藏' : '显示';
  },
  login() {
    const u = document.getElementById('a-user').value;
    const p = document.getElementById('a-pwd').value;
    const r = S.loginUser(u, p);
    if (!r.ok) return toast(r.msg, 'err');
    state.view = 'entry';
    state.draft = null;
    renderApp();
    toast(`欢迎回来，${r.username}`);
  },
  register() {
    const u = document.getElementById('r-user').value;
    const p = document.getElementById('r-pwd').value;
    const p2 = document.getElementById('r-pwd2').value;
    const qSel = document.getElementById('r-q').value;
    const qCustom = document.getElementById('r-q-custom').value.trim();
    const question = qSel === '__custom' ? qCustom : qSel;
    const answer = document.getElementById('r-a').value;
    if (p !== p2) return toast('两次输入的密码不一致', 'err');
    const r = S.registerUser({ username: u, password: p, question, answer });
    if (!r.ok) return toast(r.msg, 'err');
    state.view = 'entry';
    state.draft = null;
    renderApp();
    toast('注册成功，已自动登录');
  },
  'recover-step1'() {
    const u = document.getElementById('f-user').value;
    const r = S.getSecurityQuestion(u);
    if (!r.ok) return toast(r.msg, 'err');
    state.recoverUser = u.trim();
    state.recoverQuestion = r.question;
    state.recoverStep = 2;
    renderApp();
  },
  'recover-step2'() {
    const a = document.getElementById('f-answer').value;
    const p1 = document.getElementById('f-newpwd').value;
    const p2 = document.getElementById('f-newpwd2').value;
    if (p1 !== p2) return toast('两次输入的新密码不一致', 'err');
    const r = S.resetPassword(state.recoverUser, a, p1);
    if (!r.ok) return toast(r.msg, 'err');
    state.authMode = 'login';
    state.recoverStep = 1;
    renderApp();
    toast('密码已重置，请用新密码登录');
  },

  // ---- 登记 ----
  'date-today'() {
    state.draft.date = todayStr();
    document.getElementById('f-date').value = state.draft.date;
    persistDraft();
    updateLiveStats();
  },
  'date-yesterday'() {
    state.draft.date = shiftDay(todayStr(), -1);
    document.getElementById('f-date').value = state.draft.date;
    persistDraft();
    updateLiveStats();
  },
  'pick-seller'(el) {
    const name = el.dataset.name;
    state.draft.seller = name;
    document.getElementById('f-seller').value = name;
    document.querySelectorAll('#seller-chips .chip').forEach((c) => c.classList.toggle('on', c.dataset.name === name));
    persistDraft();
  },
  'open-picker'() {
    openPicker();
  },
  'close-picker'() {
    closePicker();
  },
  'pk-tab'(el) {
    state.picker.category = el.dataset.cat;
    document.getElementById('pk-tabs').innerHTML = pickerTabsHTML();
    renderPickerList();
  },
  'pk-pick'(el) {
    const { name, unit, cat } = el.dataset;
    addItemToDraft(name, { category: cat, unit });
    renderPickerAdded();
    toast(`已添加 ${name}`);
  },
  'pk-quick'() {
    const name = state.picker.keyword.trim();
    if (!name) return;
    const r = S.resolveDish(name);
    const cat = r.category;
    const unit = r.unit;
    if (!S.loadData().dishes.some((d) => d.name === name)) S.addCustomDish({ name, category: cat, unit });
    addItemToDraft(name, { category: cat, unit });
    renderPickerAdded();
    toast(`已添加 ${name}（${catName(cat)}·${unit}）`);
    state.picker.keyword = '';
    document.getElementById('pk-search').value = '';
    renderPickerList();
  },
  'open-trash'() { openTrash(); },
  async 'restore-dish'(el) {
    S.restoreDish(el.dataset.name);
    renderPickerList();
    const dlg = el.closest('.modal-mask');
    if (dlg) dlg.remove();
    toast(`已恢复「${el.dataset.name}」`);
  },
  'del-item'(el) {
    const id = el.dataset.id;
    state.draft.items = state.draft.items.filter((i) => i.id !== id);
    renderItems();
    persistDraft();
  },
  'cancel-edit'() {
    state.draft = newDraft();
    clearDraftStorage();
    state.view = 'list';
    renderPage();
  },
  'save-record'() {
    const d = state.draft;
    if (!d.items.length) return toast('请至少添加一个菜品', 'err');
    for (const it of d.items) {
      if (!it.name.trim()) return toast('有菜品未填写名称', 'err');
      if (toNumber(it.qty) <= 0) return toast(`「${it.name}」的数量需大于 0`, 'err');
      if (toNumber(it.price) < 0) return toast(`「${it.name}」的单价不能为负`, 'err');
    }
    const payload = {
      date: d.date || todayStr(),
      seller: d.seller,
      note: d.note,
      items: d.items.map((it) => ({ ...it, amount: calcAmount(it) }))
    };
    const sum = round2(payload.items.reduce((s, it) => s + it.amount, 0));
    if (d.id) {
      S.updateRecord(d.id, payload);
      toast(`已更新，合计 ${money(sum)}`);
    } else {
      S.addRecord(payload);
      toast(`已保存，合计 ${money(sum)}`);
    }
    S.invalidateCache();
    state.draft = newDraft();
    clearDraftStorage();
    state.view = 'list';
    // 保存后跳到刚登记的那一天，方便确认
    state.filters.period = 'day';
    state.filters.day = payload.date;
    renderPage();
  },

  // ---- 明细 ----
  'edit-record'(el) {
    const rec = S.getRecord(el.dataset.id);
    if (!rec) return;
    state.draft = {
      id: rec.id,
      date: rec.date,
      seller: rec.seller,
      note: rec.note,
      items: rec.items.map((it) => ({ ...it, price: numStr(it.price), qty: numStr(it.qty), unitManual: true, unitSource: 'history' }))
    };
    state.view = 'entry';
    renderPage();
  },
  async 'del-record'(el) {
    const ok = await confirmDialog('删除这条登记记录？删除后无法恢复。');
    if (!ok) return;
    S.deleteRecord(el.dataset.id);
    S.invalidateCache();
    renderPage();
    toast('已删除');
  },
  async 'export-filtered'() {
    const range = listRange();
    const rows = S.allRecordsFlat({ dateFrom: range.dateFrom, dateTo: range.dateTo });
    if (!rows.length) return toast('该时段没有可导出的数据', 'err');
    const tag = range.dateFrom === range.dateTo ? range.dateFrom : `${range.dateFrom}_${range.dateTo}`;
    await exportCSV(`菜篮子明细_${tag}.csv`, rows);
  },
  async 'export-stats'() {
    const range = statsRange();
    const rows = S.allRecordsFlat({ ...range, keyword: state.stats.keyword.trim() });
    if (!rows.length) return toast('该时间段没有可导出的数据', 'err');
    const kw = state.stats.keyword.trim();
    await exportCSV(`菜篮子明细_${range.dateFrom}_${range.dateTo}${kw ? `_${kw}` : ''}.csv`, rows);
  },

  // ---- 明细周期 ----
  'list-period'(el) {
    state.filters.period = el.dataset.period;
    renderPage();
  },
  'list-shift'(el) {
    const f = state.filters;
    const delta = Number(el.dataset.delta) || 0;
    if (f.period === 'day') f.day = shiftDay(f.day || todayStr(), delta);
    else if (f.period === 'week') f.week = shiftDay(f.week || todayStr(), delta);
    else if (f.period === 'month') f.month = shiftMonth(f.month || currentMonth(), delta);
    renderPage();
  },

  // ---- 统计 ----
  'stats-mode'(el) {
    state.stats.mode = el.dataset.mode;
    renderPage();
  },
  'stats-range'(el) {
    state.stats.range = el.dataset.range;
    renderPage();
  },
  'stats-clear-kw'() {
    state.stats.keyword = '';
    renderPage();
  },

  // ---- 我的 ----
  'add-seller'() {
    const input = document.getElementById('m-seller');
    const r = S.addSeller(input.value);
    if (!r.ok) return toast(r.msg, 'err');
    input.value = '';
    renderPage();
    toast('已添加');
  },
  'del-seller'(el) {
    S.removeSeller(el.dataset.name);
    renderPage();
  },
  'add-dish'() {
    const name = document.getElementById('m-dish').value.trim();
    const category = document.getElementById('m-dish-cat').value;
    const unit = document.getElementById('m-dish-unit').value;
    const r = S.addCustomDish({ name, category, unit });
    if (!r.ok) return toast(r.msg, 'err');
    renderPage();
    toast('已添加');
  },
  'del-dish'(el) {
    S.removeCustomDish(el.dataset.name);
    renderPage();
  },
  async 'export-all'() {
    const rows = S.allRecordsFlat({});
    if (!rows.length) return toast('还没有记录可导出', 'err');
    await exportCSV(`菜篮子明细_全部_${todayStr()}.csv`, rows);
  },
  async backup() {
    const text = S.exportBackup();
    const res = await saveTextFile(`菜篮子备份_${todayStr()}.json`, text, 'application/json;charset=utf-8');
    if (res.ok) toast(res.how === 'clipboard' ? '已复制备份内容' : '备份已导出');
    else showTextModal('备份内容（请长按复制）', text);
  },
  restore() {
    document.getElementById('m-file').click();
  },
  async 'clear-data'() {
    const ok = await confirmDialog('将删除当前账号的全部登记记录、预设与自定义菜品，且无法恢复。建议先备份。', '确定清空');
    if (!ok) return;
    S.clearAllData();
    state.draft = newDraft();
    renderPage();
    toast('已清空');
  },
  'change-pwd'() {
    openChangePwd();
  },
  async logout() {
    const ok = await confirmDialog('退出当前账号？', '退出');
    if (!ok) return;
    S.logoutUser();
    clearDraftStorage();
    state.authMode = 'login';
    renderApp();
  },
  async 'del-account'() {
    const ok = await confirmDialog('注销账号会同时删除该账号下的全部数据，且无法恢复。', '注销账号');
    if (!ok) return;
    S.deleteAccount();
    state.authMode = 'login';
    renderApp();
    toast('账号已注销');
  }
};

/** 已删除菜品管理弹层 */
function openTrash() {
  const deleted = S.listDeletedDishes();
  const wrap = document.createElement('div');
  wrap.className = 'modal-mask';
  wrap.innerHTML = `
    <div class="modal-card">
      <div class="modal-title">已删除的菜品</div>
      <div class="modal-body">
        ${deleted.length ? `<div class="tag-list">${deleted.map((n) => `<span class="tag-item">${escapeHtml(n)}<button data-act="restore-dish" data-name="${escapeHtml(n)}" aria-label="恢复">恢复</button></span>`).join('')}</div>` : '<div class="hint" style="margin:8px 0">还没有删除过菜品。在菜品列表长按即可删除。</div>'}
      </div>
      <div class="modal-actions"><button class="btn sm" data-act="close-trash">关闭</button></div>
    </div>`;
  document.body.appendChild(wrap);
  wrap.addEventListener('click', (e) => {
    if (e.target === wrap || e.target.closest('[data-act="close-trash"]')) wrap.remove();
  });
}

document.addEventListener('click', (e) => {
  const mask = e.target.closest('.sheet-mask');
  if (mask && e.target === mask) return closePicker();
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const act = el.dataset.act;
  if (actions[act]) {
    e.preventDefault();
    actions[act](el, e);
  }
});

// 输入联动：单价×数量=金额；金额反推单价；名称变化自动匹配单位与品类
document.addEventListener('input', (e) => {
  const t = e.target;
  const d = state.draft;
  if (!d) return;

  if (t.id === 'f-date') { d.date = t.value; persistDraft(); updateLiveStats(); return; }
  if (t.id === 'f-seller') { d.seller = t.value; persistDraft(); return; }
  if (t.id === 'f-note') { d.note = t.value; persistDraft(); return; }

  if (t.id === 'pk-search') {
    state.picker.keyword = t.value;
    renderPickerList();
    return;
  }

  const itemEl = t.closest('.item');
  if (!itemEl) return;
  const it = findItem(itemEl.dataset.id);
  if (!it) return;
  const field = t.dataset.field;
  const priceEl = itemEl.querySelector('.it-price');
  const qtyEl = itemEl.querySelector('.it-qty');
  const amtEl = itemEl.querySelector('.it-amount');
  const unitEl = itemEl.querySelector('.it-unit');
  const tagEl = itemEl.querySelector('[data-role="tag"]');
  const hintEl = itemEl.querySelector('[data-role="hint"]');

  if (field === 'price' || field === 'qty') {
    it[field] = t.value;
    const amt = calcAmount(it);
    amtEl.value = amt ? numStr(amt) : '';
    updateTotal();
  } else if (field === 'amount') {
    const qty = toNumber(it.qty);
    const amt = toNumber(t.value);
    if (qty > 0) {
      it.price = numStr(round2(amt / qty));
      priceEl.value = it.price;
    }
    updateTotal();
  } else if (field === 'name') {
    it.name = t.value;
    const r = S.resolveDish(it.name);
    it.category = r.category;
    if (!it.unitManual) {
      it.unit = r.unit;
      unitEl.value = r.unit;
    }
    it.unitSource = r.source;
    tagEl.className = `cat-tag ${it.category}`;
    tagEl.textContent = catName(it.category);
    hintEl.textContent = it.unitManual
      ? `单位已手动指定：${it.unit}`
      : `已自动匹配单位：${it.unit}${r.source === 'history' ? '（按你的购买习惯）' : r.source === 'custom' ? '（自定义菜品库）' : explainUnit(it.name) ? `（${explainUnit(it.name)}）` : ''}`;
  }
  persistDraft();
});

document.addEventListener('change', (e) => {
  const t = e.target;
  if (t.id === 'r-q') {
    const custom = document.getElementById('r-q-custom');
    if (custom) custom.style.display = t.value === '__custom' ? 'block' : 'none';
    return;
  }
  if (t.id === 'fl-day') { state.filters.day = t.value || todayStr(); renderPage(); return; }
  if (t.id === 'fl-week') { state.filters.week = t.value || todayStr(); renderPage(); return; }
  if (t.id === 'fl-month') { state.filters.month = t.value || currentMonth(); renderPage(); return; }
  if (t.id === 'fl-from') { state.filters.from = t.value || todayStr(); renderPage(); return; }
  if (t.id === 'fl-to') { state.filters.to = t.value || todayStr(); renderPage(); return; }

  if (t.id === 'm-file') {
    const file = t.files && t.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      const ok = await confirmDialog('导入会覆盖当前账号的数据，确定继续？', '导入并覆盖');
      if (!ok) { t.value = ''; return; }
      const r = S.importBackup(String(reader.result || ''));
      if (!r.ok) { toast(r.msg, 'err'); return; }
      state.draft = newDraft();
      renderPage();
      toast(`导入成功，共 ${r.count} 条记录`);
    };
    reader.readAsText(file, 'utf-8');
    return;
  }

  const itemEl = t.closest('.item');
  if (itemEl && t.dataset.field === 'unit') {
    const it = findItem(itemEl.dataset.id);
    if (it) {
      it.unit = t.value;
      it.unitManual = true;
      const hintEl = itemEl.querySelector('[data-role="hint"]');
      if (hintEl) hintEl.textContent = `单位已手动指定：${it.unit}`;
      persistDraft();
    }
  }
});

const onStatsKeyword = debounce(() => {
  const el = document.getElementById('st-kw');
  if (!el) return;
  state.stats.keyword = el.value;
  const pos = el.selectionStart;
  renderPage();
  const again = document.getElementById('st-kw');
  if (again) {
    again.focus();
    try { again.setSelectionRange(pos, pos); } catch (err) { /* ignore */ }
  }
}, 300);

document.addEventListener('input', (e) => {
  if (e.target && e.target.id === 'st-kw') onStatsKeyword();
});

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  const t = e.target;
  if (!t || !t.id) return;
  const map = { 'a-user': 'login', 'a-pwd': 'login', 'r-a': 'register', 'r-pwd2': 'register', 'f-user': 'recover-step1', 'f-newpwd2': 'recover-step2', 'm-seller': 'add-seller', 'm-dish': 'add-dish', 'm-dish-unit': 'add-dish' };
  const act = map[t.id];
  if (act && actions[act]) {
    e.preventDefault();
    actions[act]();
  }
});

// ============ 菜品长按删除（含二次确认） ============
let lpTimer = null;
let lpTarget = null;
let lpFired = false;
const LP_MS = 550;

function clearLongPress() {
  if (lpTimer) { clearTimeout(lpTimer); lpTimer = null; }
  if (lpTarget) { lpTarget.classList.remove('pressing'); lpTarget = null; }
}
async function fireLongPress(el) {
  lpFired = true;
  el.classList.add('deleting');
  const name = el.dataset.name;
  const ok = await confirmDialog(`删除菜品「${name}」？\n可在「已删除」里恢复。`, '确认删除');
  el.classList.remove('deleting');
  if (ok) {
    S.deleteDish(name);
    renderPickerList();
    toast(`已删除「${name}」`);
  }
}
document.addEventListener('pointerdown', (e) => {
  const el = e.target.closest('#pk-list .pk-item');
  if (!el || e.pointerType === 'mouse' && e.button !== 0) return;
  clearLongPress();
  lpTarget = el;
  lpFired = false;
  el.classList.add('pressing');
  lpTimer = setTimeout(() => fireLongPress(el), LP_MS);
});
document.addEventListener('pointerup', clearLongPress);
document.addEventListener('pointercancel', clearLongPress);
document.addEventListener('pointermove', (e) => {
  if (!lpTarget) return;
  const el = document.elementFromPoint(e.clientX, e.clientY);
  if (el !== lpTarget && !lpTarget.contains(el)) clearLongPress();
});
// 长按触发后，吞掉紧随其后的 click，避免误把菜品加入本单
document.addEventListener('click', (e) => {
  if (!lpFired) return;
  if (e.target.closest('#pk-list .pk-item')) { e.preventDefault(); e.stopPropagation(); }
  lpFired = false;
}, true);

// 启动
renderApp();
