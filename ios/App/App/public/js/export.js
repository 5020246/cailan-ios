// 导出：CSV 明细、JSON 备份；在 App 内优先写入手机存储并调用系统分享，浏览器内直接下载
import { toast } from './util.js';

function csvCell(v) {
  const s = String(v ?? '');
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** 生成带 BOM 的 CSV（Excel 直接打开中文不乱码） */
export function buildCSV(rows) {
  const header = ['日期', '出售人', '品类', '菜品', '单价(元)', '数量', '单位', '金额(元)', '备注'];
  const lines = [header.map(csvCell).join(',')];
  for (const r of rows) {
    lines.push([
      r.date, r.seller || '', r.category, r.name,
      Number(r.price).toFixed(2), r.qty, r.unit,
      Number(r.amount).toFixed(2), r.note || ''
    ].map(csvCell).join(','));
  }
  return '\uFEFF' + lines.join('\r\n');
}

function getPlugin(name) {
  const cap = window.Capacitor;
  if (!cap) return null;
  if (cap.Plugins && cap.Plugins[name]) return cap.Plugins[name];
  try {
    return cap[name] || null;
  } catch (e) {
    return null;
  }
}

export function isNative() {
  return !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
}

async function copyText(text) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (e) { /* ignore */ }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
  ta.remove();
  return ok;
}

/**
 * 保存文本文件
 * @returns {Promise<{ok:boolean, how:string, path?:string}>}
 */
export async function saveTextFile(filename, text, mime = 'text/csv;charset=utf-8') {
  // 1) 原生：写入 Documents 目录并尝试分享
  if (isNative()) {
    const FS = getPlugin('Filesystem');
    if (FS && FS.writeFile) {
      try {
        const res = await FS.writeFile({ path: filename, data: text, directory: 'DOCUMENTS', encoding: 'utf8' });
        const uri = res && res.uri;
        const Share = getPlugin('Share');
        if (Share && Share.share && uri) {
          try {
            await Share.share({ title: filename, files: [uri], dialogTitle: '导出明细' });
            return { ok: true, how: 'native-share', path: uri };
          } catch (e) { /* 用户取消分享，继续 */ }
        }
        return { ok: true, how: 'native-file', path: uri };
      } catch (e) {
        console.warn('Filesystem 写入失败', e);
      }
    }
  }

  // 2) Web：Blob 下载
  try {
    const blob = new Blob([text], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    return { ok: true, how: 'download' };
  } catch (e) {
    console.warn('下载失败', e);
  }

  // 3) 兜底：复制到剪贴板
  const ok = await copyText(text);
  if (ok) return { ok: true, how: 'clipboard' };
  return { ok: false, how: 'none' };
}

/** 弹出文本预览（兜底方案，方便手动复制） */
export function showTextModal(title, text) {
  const wrap = document.createElement('div');
  wrap.className = 'modal-mask';
  const ta = document.createElement('textarea');
  ta.className = 'export-area';
  ta.readOnly = true;
  ta.value = text;
  wrap.innerHTML = `
    <div class="modal-card">
      <div class="modal-title">${title}</div>
      <div class="modal-body"></div>
      <div class="modal-actions">
        <button class="btn ghost" data-act="close">关闭</button>
        <button class="btn" data-act="copy">复制全部</button>
      </div>
    </div>`;
  wrap.querySelector('.modal-body').appendChild(ta);
  document.body.appendChild(wrap);
  wrap.addEventListener('click', async (e) => {
    const act = e.target.dataset?.act;
    if (act === 'close' || e.target === wrap) wrap.remove();
    if (act === 'copy') {
      const ok = await copyText(text);
      toast(ok ? '已复制到剪贴板' : '复制失败，请长按文本框手动复制', ok ? 'ok' : 'err');
    }
  });
}

export async function exportCSV(filename, rows) {
  const csv = buildCSV(rows);
  const res = await saveTextFile(filename, csv);
  if (res.ok) {
    if (res.how === 'native-file') toast(`已保存到手机文档目录：${filename}`);
    else if (res.how === 'clipboard') toast('已复制到剪贴板，可粘贴到表格软件');
    else toast(`已导出：${filename}`);
  } else {
    showTextModal('导出内容（请长按复制）', csv);
  }
  return res;
}
