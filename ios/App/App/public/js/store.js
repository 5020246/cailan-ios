// 本地存储层：账号（注册/登录/找回密码）与业务数据（登记记录、预设、统计）
import { PRESET_DISH_LIST, PRESET_DISH_MAP, matchUnit, matchCategory, CATEGORY_MAP } from './presets.js';
import { hashPassword, verifyPassword, uid, round2, todayStr, monthOf } from './util.js';

const K_USERS = 'cailan_users_v1';
const K_SESSION = 'cailan_session_v1';
const K_DATA = (u) => `cailan_data_v1_${u}`;

function readJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (e) {
    return fallback;
  }
}

function writeJSON(key, val) {
  localStorage.setItem(key, JSON.stringify(val));
}

// ============ 账号 ============
export function getUsers() {
  return readJSON(K_USERS, {});
}

function saveUsers(users) {
  writeJSON(K_USERS, users);
}

export function normalizeName(name) {
  return String(name || '').trim();
}

export function findUser(username) {
  const users = getUsers();
  const key = Object.keys(users).find((k) => k.toLowerCase() === normalizeName(username).toLowerCase());
  return key ? { key, user: users[key] } : null;
}

export function registerUser({ username, password, question, answer }) {
  const name = normalizeName(username);
  if (name.length < 2 || name.length > 20) return { ok: false, msg: '用户名需 2~20 个字符' };
  if (!/^[\w\u4e00-\u9fa5.@\-]+$/.test(name)) return { ok: false, msg: '用户名仅支持中文、字母、数字、下划线、点、@、短横线' };
  if (!password || password.length < 6) return { ok: false, msg: '密码至少 6 位' };
  if (!question) return { ok: false, msg: '请设置密保问题，用于找回密码' };
  if (!answer || normalizeName(answer).length < 1) return { ok: false, msg: '请填写密保答案' };
  if (findUser(name)) return { ok: false, msg: '该用户名已被注册' };

  const users = getUsers();
  const pw = hashPassword(password);
  const ans = hashPassword(normalizeName(answer).toLowerCase());
  users[name] = {
    username: name,
    salt: pw.salt,
    hash: pw.hash,
    question,
    answerSalt: ans.salt,
    answerHash: ans.hash,
    createdAt: Date.now(),
    lastLoginAt: Date.now()
  };
  saveUsers(users);
  writeJSON(K_SESSION, { username: name, at: Date.now() });
  // 初始化数据
  writeJSON(K_DATA(name), emptyData());
  return { ok: true, username: name };
}

export function loginUser(username, password) {
  const found = findUser(username);
  if (!found) return { ok: false, msg: '账号不存在，请先注册' };
  const { key, user } = found;
  if (!verifyPassword(password || '', user.salt, user.hash)) return { ok: false, msg: '密码不正确' };
  const users = getUsers();
  users[key].lastLoginAt = Date.now();
  saveUsers(users);
  writeJSON(K_SESSION, { username: key, at: Date.now() });
  return { ok: true, username: key };
}

export function logoutUser() {
  localStorage.removeItem(K_SESSION);
}

export function currentUser() {
  const s = readJSON(K_SESSION, null);
  if (!s || !s.username) return null;
  const users = getUsers();
  return users[s.username] ? users[s.username] : null;
}

export function getSecurityQuestion(username) {
  const found = findUser(username);
  if (!found) return { ok: false, msg: '账号不存在' };
  return { ok: true, question: found.user.question };
}

export function resetPassword(username, answer, newPassword) {
  const found = findUser(username);
  if (!found) return { ok: false, msg: '账号不存在' };
  const { key, user } = found;
  const a = normalizeName(answer).toLowerCase();
  if (!a) return { ok: false, msg: '请输入密保答案' };
  if (!verifyPassword(a, user.answerSalt, user.answerHash)) return { ok: false, msg: '密保答案不正确' };
  if (!newPassword || newPassword.length < 6) return { ok: false, msg: '新密码至少 6 位' };
  const users = getUsers();
  const pw = hashPassword(newPassword);
  users[key].salt = pw.salt;
  users[key].hash = pw.hash;
  saveUsers(users);
  return { ok: true };
}

export function changePassword(oldPwd, newPwd) {
  const u = currentUser();
  if (!u) return { ok: false, msg: '未登录' };
  if (!verifyPassword(oldPwd || '', u.salt, u.hash)) return { ok: false, msg: '原密码不正确' };
  if (!newPwd || newPwd.length < 6) return { ok: false, msg: '新密码至少 6 位' };
  const users = getUsers();
  const pw = hashPassword(newPwd);
  users[u.username].salt = pw.salt;
  users[u.username].hash = pw.hash;
  saveUsers(users);
  return { ok: true };
}

export function deleteAccount() {
  const u = currentUser();
  if (!u) return;
  const users = getUsers();
  delete users[u.username];
  saveUsers(users);
  localStorage.removeItem(K_DATA(u.username));
  localStorage.removeItem(K_SESSION);
}

// ============ 业务数据 ============
export function emptyData() {
  return { version: 1, records: [], sellers: [], dishes: [], deletedDishes: [], settings: { lastSeller: '' } };
}

export function loadData() {
  const u = currentUser();
  if (!u) return emptyData();
  const d = readJSON(K_DATA(u.username), null);
  if (!d) {
    const init = emptyData();
    writeJSON(K_DATA(u.username), init);
    return init;
  }
  d.records ||= [];
  d.sellers ||= [];
  d.dishes ||= [];
  d.deletedDishes ||= [];
  d.settings ||= { lastSeller: '' };
  return d;
}

export function saveData(data) {
  const u = currentUser();
  if (!u) return;
  writeJSON(K_DATA(u.username), data);
}

// ---- 记录 ----
export function addRecord({ date, seller, note, items }) {
  const data = loadData();
  const rec = normalizeRecord({ date, seller, note, items });
  data.records.push(rec);
  touchSeller(data, rec.seller);
  touchDishes(data, rec.items);
  data.settings.lastSeller = rec.seller;
  saveData(data);
  return rec;
}

export function updateRecord(id, { date, seller, note, items }) {
  const data = loadData();
  const idx = data.records.findIndex((r) => r.id === id);
  if (idx < 0) return null;
  const rec = normalizeRecord({ date, seller, note, items }, id, data.records[idx].createdAt);
  data.records[idx] = rec;
  touchSeller(data, rec.seller);
  touchDishes(data, rec.items);
  saveData(data);
  return rec;
}

export function deleteRecord(id) {
  const data = loadData();
  data.records = data.records.filter((r) => r.id !== id);
  saveData(data);
}

export function getRecord(id) {
  return loadData().records.find((r) => r.id === id) || null;
}

function normalizeRecord({ date, seller, note, items }, id = null, createdAt = null) {
  const cleanItems = (items || [])
    .filter((it) => normalizeName(it.name))
    .map((it) => {
      const price = round2(Number(it.price) || 0);
      const qty = round2(Number(it.qty) || 0);
      const amount = it.amountManual ? round2(Number(it.amount) || 0) : round2(price * qty);
      return {
        id: it.id || uid('it'),
        name: normalizeName(it.name),
        category: it.category || matchCategory(it.name),
        unit: it.unit || matchUnit(it.name, it.category),
        price,
        qty,
        amount
      };
    });
  return {
    id: id || uid('rec'),
    date: date || todayStr(),
    seller: normalizeName(seller),
    note: normalizeName(note),
    items: cleanItems,
    createdAt: createdAt || Date.now(),
    updatedAt: Date.now()
  };
}

function touchSeller(data, seller) {
  const s = normalizeName(seller);
  if (!s) return;
  if (!data.sellers.some((x) => x.name === s)) data.sellers.push({ name: s });
}

function touchDishes(data, items) {
  for (const it of items) {
    const name = normalizeName(it.name);
    if (!name) continue;
    const exist = data.dishes.find((d) => d.name === name);
    if (exist) {
      exist.unit = it.unit || exist.unit;
      exist.category = it.category || exist.category;
    } else if (!PRESET_DISH_MAP[name]) {
      data.dishes.push({ name, category: it.category || matchCategory(name), unit: it.unit || matchUnit(name) });
    }
  }
}

// ---- 出售人预设 ----
export function listSellers() {
  return loadData().sellers.map((s) => s.name);
}

export function addSeller(name) {
  const data = loadData();
  const n = normalizeName(name);
  if (!n) return { ok: false, msg: '请输入名称' };
  if (data.sellers.some((s) => s.name === n)) return { ok: false, msg: '已存在' };
  data.sellers.push({ name: n });
  saveData(data);
  return { ok: true };
}

export function removeSeller(name) {
  const data = loadData();
  data.sellers = data.sellers.filter((s) => s.name !== name);
  saveData(data);
}

export function setLastSeller(name) {
  const data = loadData();
  data.settings.lastSeller = name;
  saveData(data);
}

export function getLastSeller() {
  return loadData().settings.lastSeller || '';
}

// ---- 自定义菜品库 ----
export function listCustomDishes() {
  return loadData().dishes;
}

export function addCustomDish({ name, category, unit }) {
  const data = loadData();
  const n = normalizeName(name);
  if (!n) return { ok: false, msg: '请输入菜品名称' };
  if (data.dishes.some((d) => d.name === n)) return { ok: false, msg: '该菜品已在自定义库中' };
  const cat = category || matchCategory(n);
  data.dishes.push({ name: n, category: cat, unit: unit || matchUnit(n, cat) });
  saveData(data);
  return { ok: true };
}

export function updateCustomDish(name, { category, unit }) {
  const data = loadData();
  const d = data.dishes.find((x) => x.name === name);
  if (!d) return { ok: false, msg: '未找到' };
  if (category) d.category = category;
  if (unit) d.unit = unit;
  saveData(data);
  return { ok: true };
}

export function removeCustomDish(name) {
  const data = loadData();
  data.dishes = data.dishes.filter((d) => d.name !== name);
  saveData(data);
}

/** 删除任意菜品（预设/自定义/历史都支持）：自定义移出库，其余记入隐藏清单 */
export function deleteDish(name) {
  const data = loadData();
  const n = normalizeName(name);
  if (!n) return { ok: false, msg: '菜品名为空' };
  data.dishes = data.dishes.filter((d) => d.name !== n);
  if (!data.deletedDishes.includes(n)) data.deletedDishes.push(n);
  saveData(data);
  return { ok: true };
}

/** 恢复已删除的菜品 */
export function restoreDish(name) {
  const data = loadData();
  const n = normalizeName(name);
  data.deletedDishes = data.deletedDishes.filter((x) => x !== n);
  saveData(data);
  return { ok: true };
}

export function listDeletedDishes() {
  return loadData().deletedDishes || [];
}

// ---- 购买频率统计（常买排序依据） ----
let _freqCache = null;
let _freqCacheKey = '';

export function freqMap() {
  const data = loadData();
  const key = `${currentUser()?.username}|${data.records.length}|${data.records.reduce((s, r) => s + r.updatedAt, 0)}`;
  if (_freqCache && _freqCacheKey === key) return _freqCache;
  const map = {};
  for (const r of data.records) {
    for (const it of r.items) {
      const m = (map[it.name] ||= { name: it.name, count: 0, qty: 0, amount: 0, unit: it.unit, category: it.category, lastPrice: 0, lastDate: '' });
      m.count += 1;
      m.qty = round2(m.qty + it.qty);
      m.amount = round2(m.amount + it.amount);
      m.unit = it.unit || m.unit;
      m.category = it.category || m.category;
      if (!m.lastDate || r.date >= m.lastDate) {
        m.lastDate = r.date;
        m.lastPrice = it.price;
      }
    }
  }
  _freqCache = map;
  _freqCacheKey = key;
  return map;
}

export function invalidateCache() {
  _freqCache = null;
  _freqCacheKey = '';
}

/** 解析某菜品的默认单位与品类：历史习惯 > 自定义库 > 预设 > 规则 */
export function resolveDish(name) {
  const n = normalizeName(name);
  const f = freqMap()[n];
  const c = loadData().dishes.find((d) => d.name === n);
  if (f) return { name: n, category: f.category, unit: f.unit, count: f.count, lastPrice: f.lastPrice, source: 'history' };
  if (c) return { name: n, category: c.category, unit: c.unit, count: 0, lastPrice: 0, source: 'custom' };
  const p = PRESET_DISH_MAP[n];
  if (p) return { name: n, category: p.category, unit: p.unit, count: 0, lastPrice: 0, source: 'preset' };
  const cat = matchCategory(n);
  return { name: n, category: cat, unit: matchUnit(n, cat), count: 0, lastPrice: 0, source: 'rule' };
}

/**
 * 菜品候选列表（按购买频率自动靠前）
 * @param {string} category 品类 id，传 'all' 或 'frequent' 表示常买
 * @param {string} keyword 搜索词
 */
export function dishCandidates(category = 'all', keyword = '') {
  const freq = freqMap();
  const data = loadData();
  const map = new Map();
  for (const d of PRESET_DISH_LIST) map.set(d.name, { name: d.name, category: d.category, unit: d.unit, count: 0, lastPrice: 0, source: 'preset' });
  for (const d of data.dishes) map.set(d.name, { name: d.name, category: d.category, unit: d.unit, count: 0, lastPrice: 0, source: 'custom' });
  for (const name of Object.keys(freq)) {
    const f = freq[name];
    const base = map.get(name) || { name, category: f.category, unit: f.unit, source: 'history' };
    map.set(name, { ...base, category: base.category || f.category, unit: f.unit || base.unit, count: f.count, lastPrice: f.lastPrice, lastDate: f.lastDate });
  }
  let list = Array.from(map.values()).filter((d) => !data.deletedDishes.includes(d.name));
  const kw = normalizeName(keyword);
  if (category === 'frequent') {
    list = list.filter((d) => d.count > 0);
  } else if (category && category !== 'all') {
    list = list.filter((d) => d.category === category);
  }
  if (kw) list = list.filter((d) => d.name.includes(kw));
  list.sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count;
    if (a.source !== b.source) return a.source === 'custom' ? -1 : 1;
    return a.name.localeCompare(b.name, 'zh-CN');
  });
  return list;
}

// ---- 查询与统计 ----
export function queryRecords({ month = '', dateFrom = '', dateTo = '', category = '', seller = '', keyword = '' } = {}) {
  const data = loadData();
  const kw = normalizeName(keyword).toLowerCase();
  const records = [];
  let total = 0;
  let itemCount = 0;
  for (const r of data.records) {
    if (month && monthOf(r.date) !== month) continue;
    if (dateFrom && r.date < dateFrom) continue;
    if (dateTo && r.date > dateTo) continue;
    if (seller && r.seller !== seller) continue;
    const items = r.items.filter((it) => {
      if (category && it.category !== category) return false;
      if (kw && !(`${it.name} ${r.seller || ''}`.toLowerCase().includes(kw))) return false;
      return true;
    });
    if ((category || kw) && items.length === 0) continue;
    const sum = round2(items.reduce((s, it) => s + it.amount, 0));
    total = round2(total + sum);
    itemCount += items.length;
    records.push({ ...r, items, sum });
  }
  records.sort((a, b) => (a.date === b.date ? b.createdAt - a.createdAt : b.date.localeCompare(a.date)));
  return { records, total, itemCount, count: records.length };
}

export function statsByDay(dateFrom, dateTo, keyword = '') {
  const { records } = queryRecords({ dateFrom, dateTo, keyword });
  const map = {};
  for (const r of records) {
    const d = (map[r.date] ||= { key: r.date, amount: 0, count: 0, items: 0 });
    d.amount = round2(d.amount + r.sum);
    d.count += 1;
    d.items += r.items.length;
  }
  return Object.values(map).sort((a, b) => a.key.localeCompare(b.key));
}

export function statsByMonth(months, keyword = '') {
  const data = loadData();
  const kw = normalizeName(keyword).toLowerCase();
  const map = {};
  for (const m of months) map[m] = { key: m, amount: 0, count: 0, items: 0 };
  for (const r of data.records) {
    const m = monthOf(r.date);
    if (!map[m]) continue;
    const items = kw
      ? r.items.filter((it) => `${it.name} ${r.seller || ''}`.toLowerCase().includes(kw))
      : r.items;
    if (!items.length) continue;
    const sum = round2(items.reduce((s, it) => s + it.amount, 0));
    map[m].amount = round2(map[m].amount + sum);
    map[m].count += 1;
    map[m].items += items.length;
  }
  return months.map((m) => map[m]);
}

export function statsByCategory({ dateFrom = '', dateTo = '', month = '', keyword = '' } = {}) {
  const { records } = queryRecords({ dateFrom, dateTo, month, keyword });
  const map = {};
  let total = 0;
  for (const r of records) {
    for (const it of r.items) {
      const c = (map[it.category] ||= { key: it.category, name: CATEGORY_MAP[it.category]?.name || '其他', amount: 0, count: 0 });
      c.amount = round2(c.amount + it.amount);
      c.count += 1;
      total = round2(total + it.amount);
    }
  }
  return Object.values(map)
    .map((c) => ({ ...c, pct: total ? Math.round((c.amount / total) * 1000) / 10 : 0 }))
    .sort((a, b) => b.amount - a.amount);
}

export function statsTopDishes({ dateFrom = '', dateTo = '', month = '', keyword = '', limit = 10 } = {}) {
  const { records } = queryRecords({ dateFrom, dateTo, month, keyword });
  const map = {};
  for (const r of records) {
    for (const it of r.items) {
      const d = (map[it.name] ||= { name: it.name, category: it.category, unit: it.unit, amount: 0, count: 0, qty: 0 });
      d.amount = round2(d.amount + it.amount);
      d.count += 1;
      d.qty = round2(d.qty + it.qty);
    }
  }
  return Object.values(map).sort((a, b) => b.amount - a.amount).slice(0, limit);
}

export function statsBySeller({ dateFrom = '', dateTo = '', month = '', keyword = '' } = {}) {
  const { records } = queryRecords({ dateFrom, dateTo, month, keyword });
  const map = {};
  for (const r of records) {
    const s = (map[r.seller || '（未填出售人）'] ||= { name: r.seller || '（未填出售人）', amount: 0, count: 0 });
    s.amount = round2(s.amount + r.sum);
    s.count += 1;
  }
  return Object.values(map).sort((a, b) => b.amount - a.amount);
}

export function allRecordsFlat(filters = {}) {
  const { records } = queryRecords(filters);
  const rows = [];
  for (const r of records) {
    for (const it of r.items) {
      rows.push({
        date: r.date,
        seller: r.seller,
        category: CATEGORY_MAP[it.category]?.name || '其他',
        name: it.name,
        price: it.price,
        qty: it.qty,
        unit: it.unit,
        amount: it.amount,
        note: r.note || ''
      });
    }
  }
  return rows;
}

// ---- 备份 ----
export function exportBackup() {
  return JSON.stringify({ app: 'cailan', version: 1, exportedAt: new Date().toISOString(), user: currentUser()?.username, data: loadData() }, null, 2);
}

export function importBackup(jsonText) {
  let obj;
  try {
    obj = JSON.parse(jsonText);
  } catch (e) {
    return { ok: false, msg: '文件格式不正确' };
  }
  const data = obj?.data || obj;
  if (!data || !Array.isArray(data.records)) return { ok: false, msg: '不是有效的备份文件' };
  const cur = loadData();
  const merged = {
    version: 1,
    records: data.records,
    sellers: data.sellers || cur.sellers,
    dishes: data.dishes || cur.dishes,
    deletedDishes: data.deletedDishes || [],
    settings: data.settings || cur.settings
  };
  saveData(merged);
  invalidateCache();
  return { ok: true, count: merged.records.length };
}

export function clearAllData() {
  saveData(emptyData());
  invalidateCache();
}
