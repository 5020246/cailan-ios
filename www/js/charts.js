// 轻量图表：纯 CSS 柱状图 + SVG 环形图，无第三方依赖
import { money, escapeHtml } from './util.js';

/**
 * 柱状图
 * @param {Array<{key:string,label:string,amount:number,count:number}>} data
 * @param {{height?:number, onBarClick?:Function}} opts
 */
export function barChart(data, opts = {}) {
  const height = opts.height || 168;
  const max = Math.max(...data.map((d) => d.amount), 0);
  const fit = opts.fit ?? data.length <= 12;
  const bars = data
    .map((d, i) => {
      const h = max > 0 ? Math.max(4, Math.round((d.amount / max) * (height - 46))) : 4;
      const active = d.amount > 0 ? 'has' : 'zero';
      return `
        <div class="bar-col" data-idx="${i}" title="${escapeHtml(d.label)} ${money(d.amount)}">
          <div class="bar-val">${d.amount > 0 ? money(d.amount).replace('¥', '') : ''}</div>
          <div class="bar-track"><div class="bar ${active}" style="height:${h}px"></div></div>
          <div class="bar-label">${escapeHtml(d.label)}</div>
        </div>`;
    })
    .join('');
  return `<div class="bar-chart ${fit ? 'fit' : ''}" style="--chart-h:${height}px">${bars}</div>`;
}

/** 环形图 */
export function donutChart(data, colors) {
  const total = data.reduce((s, d) => s + d.amount, 0);
  const r = 54;
  const c = 2 * Math.PI * r;
  let offset = 0;
  const circles = data
    .map((d, i) => {
      const len = total ? (d.amount / total) * c : 0;
      const seg = `<circle class="donut-seg" cx="70" cy="70" r="${r}" fill="none" stroke="${colors[i % colors.length]}" stroke-width="18"
        stroke-dasharray="${len.toFixed(2)} ${(c - len).toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}" transform="rotate(-90 70 70)"/>`;
      offset += len;
      return seg;
    })
    .join('');
  return `
    <svg class="donut" viewBox="0 0 140 140" width="140" height="140" role="img" aria-label="品类占比">
      <circle cx="70" cy="70" r="${r}" fill="none" stroke="var(--line)" stroke-width="18"/>
      ${circles}
      <text x="70" y="66" text-anchor="middle" class="donut-title">合计</text>
      <text x="70" y="84" text-anchor="middle" class="donut-value">${money(total)}</text>
    </svg>`;
}

/** 横向占比条 */
export function ratioBars(data, colors) {
  return data
    .map((d, i) => `
      <div class="ratio-row">
        <div class="ratio-head">
          <span class="dot" style="background:${colors[i % colors.length]}"></span>
          <span class="ratio-name">${escapeHtml(d.name)}</span>
          <span class="ratio-val">${money(d.amount)} · ${d.pct}%</span>
        </div>
        <div class="ratio-track"><div class="ratio-fill" style="width:${Math.max(2, d.pct)}%;background:${colors[i % colors.length]}"></div></div>
      </div>`)
    .join('');
}

export const SERIES_COLORS = ['#2f9e44', '#f08c00', '#1971c2', '#e03131', '#7048e8', '#0c8599'];
