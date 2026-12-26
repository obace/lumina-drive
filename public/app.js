// Lumina Drive Frontend (ES Module)
import { canRichPreview, renderRichPreview, destroyActiveEditors } from './preview.js?v=w23';

const EXTRACT_EXTS = new Set(['zip', 'rar', '7z', 'tar', 'gz', 'tgz', 'bz2', 'xz']);

const state = {
  authRequired: false,
  authenticated: false,
  storages: [],
  storageId: localStorage.getItem('lumina_storage_id') || '',
  prefix: '',
  category: 'all',
  query: '',
  sort: 'name',
  order: 'asc',
  viewMode: localStorage.getItem('lumina_view') || 'grid',
  theme: localStorage.getItem('lumina_theme') || (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'),
  folders: [],
  files: [],
  stats: null,
  selected: new Map(), // key -> { key, name, isFolder }
  previewIndex: -1,
  uploadItems: [],
  trayCollapsed: false,
  corsConfigured: false,
};

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

// ---------------------------------------------------------------------------
// Icons
// ---------------------------------------------------------------------------
const ICONS = {
  folder: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M4 5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-7.17l-2-2H4Z" fill-opacity="0.92"/></svg>`,
  image: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/></svg>`,
  video: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><rect x="2" y="5" width="15" height="14" rx="2.5"/><path d="m17 10 5-3v10l-5-3"/></svg>`,
  audio: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>`,
  pdf: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6M8 14h2a1 1 0 0 0 0-2H8v5m5-5v5m0-2.5h1.5"/></svg>`,
  document: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6M8 13h8M8 17h5"/></svg>`,
  archive: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><rect x="2" y="4" width="20" height="5" rx="1.5"/><path d="M4 9v9a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9M10 13h4"/></svg>`,
  other: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6"/></svg>`,
  check: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><path d="M20 6 9 17l-5-5"/></svg>`,
  more: `<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>`,
  star: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="m12 2 3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2Z"/></svg>`,
  download: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5M12 15V3"/></svg>`,
  share: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>`,
  edit: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>`,
  move: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z"/><path d="m10 13 2 2 2-2"/></svg>`,
  trash: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>`,
  eye: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg>`,
};

const TYPE_LABELS = {
  folder: '文件夹',
  image: '图片',
  video: '视频',
  audio: '音频',
  pdf: 'PDF 文档',
  document: '文档 / 代码',
  archive: '压缩包',
  other: '文件',
};

const CATEGORY_TITLES = {
  all: '全部文件',
  starred: '已星标',
  shares: '分享管理',
  imagehost: '图床外链',
  offline: '离线下载',
  settings: '存储 / 下载端',
  image: '图片相册',
  video: '视频',
  audio: '音频',
  document: '文档与代码',
  archive: '压缩包',
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function fmtBytes(bytes) {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : i === 1 ? 1 : 2)} ${units[i]}`;
}

function fmtDate(iso) {
  if (!iso) return '-';
  const d = new Date(iso);
  const now = new Date();
  const diff = (now - d) / 1000;
  if (diff < 60) return '刚刚';
  if (diff < 3600) return `${Math.floor(diff / 60)} 分钟前`;
  if (diff < 86400 && d.toDateString() === now.toDateString()) {
    return d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
  }
  if (d.getFullYear() === now.getFullYear()) {
    return `${d.getMonth() + 1}月${d.getDate()}日`;
  }
  return d.toLocaleDateString('zh-CN');
}

function toast(msg, type = 'info') {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = msg;
  $('#toast-container').appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transform = 'translateY(-8px)';
    el.style.transition = 'all 0.25s ease';
    setTimeout(() => el.remove(), 260);
  }, 2800);
}

async function api(url, opts = {}) {
  const res = await fetch(url, {
    ...opts,
    headers: {
      ...(opts.body && !(opts.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}),
      ...(opts.headers || {}),
    },
  });
  if (res.status === 401 && !url.startsWith('/api/auth/')) {
    showLogin();
    throw new Error('需要重新登录');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `请求失败 (${res.status})`);
  return data;
}

function applyTheme(theme) {
  state.theme = theme;
  document.documentElement.setAttribute('data-theme', theme);
  localStorage.setItem('lumina_theme', theme);
  $('#theme-icon-sun').classList.toggle('hidden', theme === 'dark');
  $('#theme-icon-moon').classList.toggle('hidden', theme !== 'dark');
}

function setViewMode(mode) {
  state.viewMode = mode;
  localStorage.setItem('lumina_view', mode);
  $('#view-grid-btn').classList.toggle('active', mode === 'grid');
  $('#view-list-btn').classList.toggle('active', mode === 'list');
  renderFiles();
}

// ---------------------------------------------------------------------------
// Dialog helper
// ---------------------------------------------------------------------------
function openDialog({ title, bodyHtml, footerButtons = [], onMount, wide = false }) {
  $('#dialog-title').textContent = title;
  $('#dialog-body').innerHTML = bodyHtml;
  $('#dialog-modal .dialog-card').classList.toggle('wide', Boolean(wide));
  const footer = $('#dialog-footer');
  footer.innerHTML = '';
  for (const b of footerButtons) {
    const btn = document.createElement('button');
    btn.type = b.type || 'button';
    btn.className = `btn ${b.className || 'btn-secondary'}`;
    btn.textContent = b.label;
    btn.addEventListener('click', () => b.onClick?.(closeDialog));
    footer.appendChild(btn);
  }
  $('#dialog-modal').classList.remove('hidden');
  onMount?.(closeDialog);
}

function closeDialog() {
  $('#dialog-modal').classList.add('hidden');
}

// ---------------------------------------------------------------------------
// Auth & Bootstrap
// ---------------------------------------------------------------------------
function showLogin() {
  $('#app-view').classList.add('hidden');
  $('#login-view').classList.remove('hidden');
  setTimeout(() => $('#login-password')?.focus(), 80);
}

function showApp() {
  $('#login-view').classList.add('hidden');
  $('#app-view').classList.remove('hidden');
  $('#logout-btn').classList.toggle('hidden', !state.authRequired);
}

function renderStorageSwitcher() {
  const sel = $('#storage-switcher');
  if (!sel) return;
  if (!state.storages.length) {
    sel.innerHTML = `<option value="">未添加存储源</option>`;
    return;
  }
  if (!state.storages.some((s) => s.id === state.storageId)) {
    const def = state.storages.find((s) => s.isDefault) || state.storages[0];
    state.storageId = def.id;
    localStorage.setItem('lumina_storage_id', state.storageId);
  }
  sel.innerHTML = state.storages
    .map((s) => `<option value="${esc(s.id)}">${esc(s.name)}</option>`)
    .join('');
  sel.value = state.storageId;
}

async function refreshStorages() {
  try {
    const data = await api('/api/storages');
    state.storages = data.storages || [];
    renderStorageSwitcher();
  } catch {}
}

function syncUrlHash() {
  const params = new URLSearchParams();
  if (state.category === 'all' && state.prefix) params.set('prefix', state.prefix);
  const qs = params.toString();
  const next = `#${state.category || 'all'}${qs ? `?${qs}` : ''}`;
  if (location.hash !== next) {
    history.replaceState(null, '', next);
  }
}

function readUrlHash() {
  const raw = location.hash.replace(/^#/, '');
  if (!raw) return;
  const [cat, qs] = raw.split('?');
  if (cat && CATEGORY_TITLES[cat]) {
    state.category = cat;
  }
  if (qs && state.category === 'all') {
    const p = new URLSearchParams(qs).get('prefix');
    if (p !== null) state.prefix = p;
  }
}

async function bootstrap() {
  applyTheme(state.theme);
  $('#view-grid-btn').classList.toggle('active', state.viewMode === 'grid');
  $('#view-list-btn').classList.toggle('active', state.viewMode === 'list');
  readUrlHash();

  try {
    const me = await api('/api/auth/me');
    state.authRequired = me.authRequired;
    state.authenticated = me.authenticated;
    state.storages = me.storages || [];
    if (me.siteTitle) {
      document.title = `${me.siteTitle} — 私人云盘`;
      $('#login-title').textContent = me.siteTitle;
      $('#site-title').textContent = me.siteTitle;
    }
    if (me.region) {
      $('#region-label').textContent = me.region;
    }
    renderStorageSwitcher();
    if (!me.authenticated) {
      showLogin();
      return;
    }
    showApp();
    if (!state.storages.length) {
      state.category = 'settings';
    }
    syncNavActive();
    await loadFiles();
    refreshNodeBadge();
    setInterval(() => {
      if (state.authenticated) refreshNodeBadge();
    }, 15000);
  } catch (err) {
    toast(err.message || '初始化失败', 'error');
  }
}

// ---------------------------------------------------------------------------
// Data Loading & Rendering
// ---------------------------------------------------------------------------
function showLoadingSkeleton() {
  const el = $('#loading-state');
  el.innerHTML = Array.from({ length: 8 }, () => '<div class="skeleton"></div>').join('');
  el.classList.remove('hidden');
  $('#files-grid').classList.add('hidden');
  $('#files-list').classList.add('hidden');
  $('#shares-view').classList.add('hidden');
  $('#settings-view').classList.add('hidden');
  $('#offline-view').classList.add('hidden');
  $('#empty-state').classList.add('hidden');
}

let offlinePollTimer = null;
function stopOfflinePoll() {
  if (offlinePollTimer) {
    clearInterval(offlinePollTimer);
    offlinePollTimer = null;
  }
}

async function refreshNodeBadge() {
  try {
    const data = await api('/api/offline/status');
    const online = (data.nodes || []).filter((n) => n.online).length;
    const badge = $('#count-nodes');
    if (badge) badge.textContent = String(online);
  } catch {}
}

async function loadFiles(forceRefresh = false) {
  closeContextMenu();
  stopOfflinePoll();
  state.selected.clear();
  updateBatchBar();
  syncUrlHash();

  if (state.category === 'shares') {
    await loadShares();
    return;
  }
  if (state.category === 'imagehost') {
    await loadImageHost();
    return;
  }
  if (state.category === 'offline') {
    await loadOffline();
    return;
  }
  if (state.category === 'settings') {
    await loadSettings();
    return;
  }

  $('#view-controls').classList.remove('hidden');
  renderBreadcrumbs();
  showLoadingSkeleton();

  try {
    const params = new URLSearchParams({
      storageId: state.storageId,
      prefix: state.prefix,
      category: state.category,
      q: state.query,
      sort: state.sort,
      order: state.order,
      ...(forceRefresh ? { refresh: '1' } : {}),
    });
    const data = await api(`/api/files?${params}`);
    state.folders = data.folders || [];
    state.files = data.files || [];
    state.stats = data.stats;
    state.corsConfigured = Boolean(data.corsConfigured);
    renderStats();
    renderFiles();
  } catch (err) {
    $('#loading-state').classList.add('hidden');
    toast(err.message || '加载失败', 'error');
  }
}

function renderStats() {
  if (!state.stats) return;
  const { usedBytes, quotaBytes, fileCount } = state.stats;
  const pct = quotaBytes > 0 ? Math.min(100, (usedBytes / quotaBytes) * 100) : 0;
  $('#quota-percent').textContent = `${pct < 0.1 && usedBytes > 0 ? '<0.1' : pct.toFixed(1)}%`;
  $('#quota-fill').style.width = `${usedBytes > 0 ? Math.max(2, pct) : 0}%`;
  $('#quota-text').textContent = `${fmtBytes(usedBytes)} / ${fmtBytes(quotaBytes)}`;
  $('#count-all').textContent = String(fileCount);
}

function renderBreadcrumbs() {
  const el = $('#breadcrumbs');
  if (state.query) {
    el.innerHTML = `<button class="crumb current">搜索：“${esc(state.query)}”</button>`;
    return;
  }
  if (state.category !== 'all') {
    el.innerHTML = `<button class="crumb current">${esc(CATEGORY_TITLES[state.category] || '文件')}</button>`;
    return;
  }
  const parts = state.prefix ? state.prefix.replace(/\/$/, '').split('/') : [];
  let html = `<button class="crumb ${parts.length === 0 ? 'current' : ''}" data-prefix="">全部文件</button>`;
  let acc = '';
  parts.forEach((p, idx) => {
    acc += `${p}/`;
    const isLast = idx === parts.length - 1;
    html += `<span class="crumb-sep">/</span><button class="crumb ${isLast ? 'current' : ''}" data-prefix="${esc(acc)}">${esc(p)}</button>`;
  });
  el.innerHTML = html;
  el.querySelectorAll('.crumb[data-prefix]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.prefix;
      if (target === state.prefix) return;
      state.prefix = target;
      loadFiles();
    });
  });
  $('#drop-target-label').textContent = `将上传至：${parts.length ? parts.join(' / ') : '全部文件'}`;
}

function renderFiles() {
  $('#loading-state').classList.add('hidden');
  $('#shares-view').classList.add('hidden');
  $('#settings-view').classList.add('hidden');
  $('#offline-view').classList.add('hidden');

  const total = state.folders.length + state.files.length;
  if (total === 0) {
    $('#files-grid').classList.add('hidden');
    $('#files-list').classList.add('hidden');
    $('#empty-state').classList.remove('hidden');
    $('#empty-title').textContent = state.query ? '未找到匹配的文件' : state.category === 'starred' ? '还没有星标文件' : '这里还是空的';
    $('#empty-desc').textContent = state.query
      ? '试试换个关键词，或清除搜索条件'
      : state.category === 'all'
      ? '拖拽文件到窗口任意位置，或点击“上传文件”'
      : '切换分类或上传新文件试试吧';
    $('#empty-upload-btn').classList.toggle('hidden', Boolean(state.query) || state.category === 'starred');
    return;
  }

  $('#empty-state').classList.add('hidden');
  if (state.viewMode === 'grid') {
    $('#files-list').classList.add('hidden');
    renderGrid();
    $('#files-grid').classList.remove('hidden');
  } else {
    $('#files-grid').classList.add('hidden');
    renderList();
    $('#files-list').classList.remove('hidden');
  }
}

function renderGrid() {
  const grid = $('#files-grid');
  const folderCards = state.folders.map((f) => {
    const sel = state.selected.has(f.key);
    return `
      <div class="card ${sel ? 'selected' : ''}" data-kind="folder" data-key="${esc(f.key)}" data-name="${esc(f.name)}">
        <div class="card-check" data-action="check">${ICONS.check}</div>
        <button class="card-more" data-action="more" title="更多操作">${ICONS.more}</button>
        <div class="card-thumb">
          <div class="type-badge t-folder">${ICONS.folder}</div>
        </div>
        <div class="card-info">
          <div class="card-name" title="${esc(f.name)}">${esc(f.name)}</div>
          <div class="card-meta"><span>${f.itemCount} 项</span><span>${fmtDate(f.lastModified)}</span></div>
        </div>
      </div>`;
  });

  const fileCards = state.files.map((f, idx) => {
    const sel = state.selected.has(f.key);
    const playOverlay = f.type === 'video' && f.thumbUrl
      ? `<div class="video-play-badge"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.14v14l11-7-11-7Z"/></svg></div>`
      : '';
    const thumb = f.thumbUrl
      ? `<img src="${esc(f.thumbUrl)}" alt="${esc(f.name)}" loading="lazy" />${playOverlay}${f.ext && f.type === 'video' ? `<span class="ext-chip">${esc(f.ext)}</span>` : ''}`
      : `<div class="type-badge t-${f.type}">${ICONS[f.type] || ICONS.other}</div>${f.ext ? `<span class="ext-chip">${esc(f.ext)}</span>` : ''}`;
    return `
      <div class="card ${sel ? 'selected' : ''}" data-kind="file" data-index="${idx}" data-key="${esc(f.key)}" data-name="${esc(f.name)}">
        <div class="card-check" data-action="check">${ICONS.check}</div>
        ${f.starred ? `<div class="card-star">${ICONS.star}</div>` : ''}
        <button class="card-more" data-action="more" title="更多操作">${ICONS.more}</button>
        <div class="card-thumb">${thumb}</div>
        <div class="card-info">
          <div class="card-name" title="${esc(f.name)}">${esc(f.name)}</div>
          <div class="card-meta"><span>${fmtBytes(f.size)}</span><span>${fmtDate(f.lastModified)}</span></div>
        </div>
      </div>`;
  });

  grid.innerHTML = [...folderCards, ...fileCards].join('');
  bindItemEvents(grid);
}

function renderList() {
  const list = $('#files-list');
  const rows = [];

  for (const f of state.folders) {
    const sel = state.selected.has(f.key);
    rows.push(`
      <tr class="${sel ? 'selected' : ''}" data-kind="folder" data-key="${esc(f.key)}" data-name="${esc(f.name)}">
        <td style="width:42px;"><span class="checkbox-ui" data-action="check">${ICONS.check}</span></td>
        <td>
          <div class="list-name-cell">
            <div class="type-badge sm t-folder">${ICONS.folder}</div>
            <div style="min-width:0;">
              <div class="list-name-text" title="${esc(f.name)}">${esc(f.name)}</div>
            </div>
          </div>
        </td>
        <td class="col-type" style="color:var(--text-muted);">${f.itemCount} 项</td>
        <td style="white-space:nowrap;color:var(--text-secondary);">${f.totalSize ? fmtBytes(f.totalSize) : '-'}</td>
        <td class="col-date" style="white-space:nowrap;color:var(--text-muted);">${fmtDate(f.lastModified)}</td>
        <td style="width:120px;">
          <div class="row-actions">
            <button class="icon-btn subtle tiny" data-action="more" title="更多操作">${ICONS.more}</button>
          </div>
        </td>
      </tr>`);
  }

  state.files.forEach((f, idx) => {
    const sel = state.selected.has(f.key);
    const iconHtml = f.thumbUrl
      ? `<img class="list-thumb" src="${esc(f.thumbUrl)}" alt="" loading="lazy" />`
      : `<div class="type-badge sm t-${f.type}">${ICONS[f.type] || ICONS.other}</div>`;
    rows.push(`
      <tr class="${sel ? 'selected' : ''}" data-kind="file" data-index="${idx}" data-key="${esc(f.key)}" data-name="${esc(f.name)}">
        <td style="width:42px;"><span class="checkbox-ui" data-action="check">${ICONS.check}</span></td>
        <td>
          <div class="list-name-cell">
            ${iconHtml}
            <div style="min-width:0;">
              <div class="list-name-text" title="${esc(f.name)}">${f.starred ? '★ ' : ''}${esc(f.name)}</div>
              ${(state.query || state.category !== 'all') && f.dir ? `<div class="list-sub-path">${esc(f.dir)}</div>` : ''}
            </div>
          </div>
        </td>
        <td class="col-type" style="color:var(--text-muted);white-space:nowrap;">${TYPE_LABELS[f.type] || '文件'}</td>
        <td style="white-space:nowrap;color:var(--text-secondary);">${fmtBytes(f.size)}</td>
        <td class="col-date" style="white-space:nowrap;color:var(--text-muted);">${fmtDate(f.lastModified)}</td>
        <td style="width:136px;">
          <div class="row-actions">
            <button class="icon-btn subtle tiny" data-action="download" title="下载">${ICONS.download}</button>
            <button class="icon-btn subtle tiny" data-action="share" title="分享">${ICONS.share}</button>
            <button class="icon-btn subtle tiny" data-action="more" title="更多">${ICONS.more}</button>
          </div>
        </td>
      </tr>`);
  });

  list.innerHTML = `
    <table class="list-table">
      <thead>
        <tr>
          <th style="width:42px;"></th>
          <th>名称</th>
          <th class="col-type">类型</th>
          <th>大小</th>
          <th class="col-date">修改时间</th>
          <th style="text-align:right;">操作</th>
        </tr>
      </thead>
      <tbody>${rows.join('')}</tbody>
    </table>`;
  bindItemEvents(list);
}

function bindItemEvents(container) {
  container.querySelectorAll('[data-key]').forEach((el) => {
    const key = el.dataset.key;
    const name = el.dataset.name;
    const isFolder = el.dataset.kind === 'folder';
    const index = Number(el.dataset.index);

    el.addEventListener('click', (e) => {
      const actionEl = e.target.closest('[data-action]');
      if (actionEl) {
        e.stopPropagation();
        const action = actionEl.dataset.action;
        if (action === 'check') toggleSelect(key, name, isFolder, el);
        else if (action === 'more') showContextMenu(actionEl, { key, name, isFolder, index });
        else if (action === 'download') downloadFile(key);
        else if (action === 'share') openShareDialog(key, name);
        return;
      }
      if (e.metaKey || e.ctrlKey) {
        toggleSelect(key, name, isFolder, el);
        return;
      }
      if (isFolder) {
        state.prefix = key;
        state.category = 'all';
        state.query = '';
        $('#search-input').value = '';
        $('#search-clear').classList.add('hidden');
        syncNavActive();
        loadFiles();
      } else {
        openPreview(index);
      }
    });

    el.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      showContextMenu(e, { key, name, isFolder, index });
    });
  });
}

function toggleSelect(key, name, isFolder, el) {
  if (state.selected.has(key)) {
    state.selected.delete(key);
    el.classList.remove('selected');
  } else {
    state.selected.set(key, { key, name, isFolder });
    el.classList.add('selected');
  }
  updateBatchBar();
}

function updateBatchBar() {
  const n = state.selected.size;
  $('#batch-count-num').textContent = String(n);
  $('#batch-bar').classList.toggle('hidden', n === 0);
}

// ---------------------------------------------------------------------------
// Offline Download & VPS Probe View
// ---------------------------------------------------------------------------
function fmtUptime(sec) {
  if (!sec || sec < 60) return `${sec || 0}s`;
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (d > 0) return `${d}天 ${h}小时`;
  if (h > 0) return `${h}小时 ${m}分`;
  return `${m}分钟`;
}

function fmtSpeed(bps) {
  if (!bps || bps <= 0) return '0 B/s';
  return `${fmtBytes(bps)}/s`;
}

const TASK_STATUS_MAP = {
  active: '下载中',
  waiting: '等待中',
  paused: '已暂停',
  complete: '已完成',
  error: '失败',
  removed: '已移除',
};

function renderOfflineContent(nodes) {
  const onlineCount = nodes.filter((n) => n.online).length;
  const badge = $('#count-nodes');
  if (badge) badge.textContent = String(onlineCount);

  const probeContainer = $('#offline-probes');
  const nodeSelect = $('#offline-node-select');
  const taskContainer = $('#offline-tasks');
  const logCard = $('#offline-log-card');
  const logPre = $('#offline-log-pre');
  if (!probeContainer) return;

  if (!nodes.length) {
    probeContainer.innerHTML = `
      <div class="settings-card glass" style="grid-column:1 / -1;">
        <h3 style="margin:0;">尚未检测到上线的下载节点</h3>
        <p style="margin:0;color:var(--text-secondary);font-size:13.5px;">请前往左侧 <strong>「下载端 / 设置」</strong> 生成并运行新版一键脚本，安装完成后机器会自动在这里上线显示探针状态。</p>
      </div>`;
  } else {
    probeContainer.innerHTML = nodes
      .map((n) => {
        const memPct = n.memTotal > 0 ? Math.min(100, Math.round((n.memUsed / n.memTotal) * 100)) : 0;
        const diskPct = n.diskTotal > 0 ? Math.min(100, Math.round((n.diskUsed / n.diskTotal) * 100)) : 0;
        const cpuPct = Math.min(100, Math.round((n.load1 / Math.max(1, n.cpuCores)) * 100));
        return `
          <div class="probe-card glass">
            <div class="probe-head">
              <div style="min-width:0;">
                <div class="probe-title">
                  <span class="dot ${n.online ? 'green' : ''}" style="${n.online ? '' : 'background:#94a3b8;'}"></span>
                  <span>${esc(n.name || n.hostname)}</span>
                </div>
                <div class="probe-sub">${esc(n.ip || '-')} · ${esc(n.os || 'Linux')}</div>
              </div>
              <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
                <span class="online-pill ${n.online ? 'on' : 'off'}">${n.online ? '在线' : `离线 ${n.secondsAgo}s`}</span>
                ${!n.online ? `<button class="icon-btn subtle tiny" data-del-node="${esc(n.nodeId)}" title="移除离线节点">${ICONS.trash}</button>` : ''}
              </div>
            </div>
            <div class="probe-metrics">
              <div class="metric-row">
                <div class="metric-label"><span>CPU 负载 (${n.cpuCores}核)</span><span>${n.load1.toFixed(2)}</span></div>
                <div class="metric-bar"><div class="metric-fill ${cpuPct > 85 ? 'warn' : ''}" style="width:${Math.max(2, cpuPct)}%"></div></div>
              </div>
              <div class="metric-row">
                <div class="metric-label"><span>内存</span><span>${fmtBytes(n.memUsed)} / ${fmtBytes(n.memTotal)} (${memPct}%)</span></div>
                <div class="metric-bar"><div class="metric-fill ${memPct > 85 ? 'warn' : ''}" style="width:${Math.max(2, memPct)}%"></div></div>
              </div>
              <div class="metric-row">
                <div class="metric-label"><span>硬盘</span><span>${fmtBytes(n.diskUsed)} / ${fmtBytes(n.diskTotal)} (${diskPct}%)</span></div>
                <div class="metric-bar"><div class="metric-fill ${diskPct > 85 ? 'warn' : ''}" style="width:${Math.max(2, diskPct)}%"></div></div>
              </div>
              <div class="net-stats-grid">
                <div class="net-stat">
                  <span class="net-stat-label">实时网速</span>
                  <span class="net-stat-val"><span style="color:var(--success);">↓ ${fmtSpeed(n.netRxSpeed)}</span> · <span style="color:var(--accent);">↑ ${fmtSpeed(n.netTxSpeed)}</span></span>
                </div>
                <div class="net-stat">
                  <span class="net-stat-label">累计流量</span>
                  <span class="net-stat-val">↓ ${fmtBytes(n.netRxTotal)} · ↑ ${fmtBytes(n.netTxTotal)}</span>
                </div>
              </div>
            </div>
            <div class="probe-foot">
              <span>Aria2: ${n.aria2Active ? '<strong style="color:var(--success);">运行中</strong>' : '<strong style="color:var(--danger);">未响应</strong>'}</span>
              <span>运行 ${fmtUptime(n.uptime)} · /${esc(n.targetPrefix || '根目录')}</span>
            </div>
          </div>`;
      })
      .join('');

    probeContainer.querySelectorAll('[data-del-node]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await api(`/api/offline/node/${encodeURIComponent(btn.dataset.delNode)}`, { method: 'DELETE' });
        toast('已移除离线节点', 'success');
        pollOffline();
      });
    });
  }

  // Update node select dropdown without wiping user's current choice
  if (nodeSelect) {
    const prev = nodeSelect.value;
    if (!nodes.length) {
      nodeSelect.innerHTML = `<option value="">暂无可用节点</option>`;
    } else {
      nodeSelect.innerHTML = nodes
        .map((n) => `<option value="${esc(n.nodeId)}">${n.online ? '🟢' : '⚪'} ${esc(n.name)} (${esc(n.ip || n.hostname)})</option>`)
        .join('');
      if (nodes.some((n) => n.nodeId === prev)) nodeSelect.value = prev;
    }
  }

  // Render active/waiting/paused/error tasks across all nodes (auto-hide completed/removed)
  const allTasks = [];
  for (const n of nodes) {
    for (const t of n.tasks || []) {
      if (t.status === 'complete' || t.status === 'removed') continue;
      allTasks.push({ ...t, nodeId: n.nodeId, nodeName: n.name });
    }
  }
  if (!allTasks.length) {
    taskContainer.innerHTML = `<p style="margin:0;color:var(--text-muted);font-size:13px;">当前没有下载任务。粘贴磁力链接或直链提交后，VPS 会在 4 秒内自动接单并开始下载。</p>`;
  } else {
    taskContainer.innerHTML = allTasks
      .map((t) => {
        const pct = t.totalLength > 0 ? Math.min(100, (t.completedLength / t.totalLength) * 100) : t.status === 'complete' ? 100 : 0;
        const canPause = t.status === 'active' || t.status === 'waiting';
        const canResume = t.status === 'paused';
        return `
          <div class="task-item">
            <div class="task-top">
              <div class="task-name" title="${esc(t.name)}">${esc(t.name)}</div>
              <span class="task-badge ${esc(t.status)}">${esc(TASK_STATUS_MAP[t.status] || t.status)}</span>
              <div style="display:flex;gap:4px;">
                ${canPause ? `<button class="btn btn-ghost btn-sm" data-tact="pause" data-node="${esc(t.nodeId)}" data-gid="${esc(t.gid)}">暂停</button>` : ''}
                ${canResume ? `<button class="btn btn-ghost btn-sm" data-tact="resume" data-node="${esc(t.nodeId)}" data-gid="${esc(t.gid)}">继续</button>` : ''}
                <button class="btn btn-ghost btn-sm" style="color:var(--danger);" data-tact="remove" data-node="${esc(t.nodeId)}" data-gid="${esc(t.gid)}">删除</button>
              </div>
            </div>
            <div class="upload-progress"><div style="width:${pct.toFixed(1)}%;"></div></div>
            <div class="task-meta">
              <span>${pct.toFixed(1)}%</span>
              <span>${fmtBytes(t.completedLength)} / ${t.totalLength ? fmtBytes(t.totalLength) : '解析中'}</span>
              ${t.status === 'active' ? `<span style="color:var(--accent);font-weight:600;">${fmtSpeed(t.downloadSpeed)}</span>` : ''}
              <span>节点：${esc(t.nodeName)}</span>
              ${t.errorMessage ? `<span style="color:var(--danger);">${esc(t.errorMessage)}</span>` : ''}
            </div>
          </div>`;
      })
      .join('');

    taskContainer.querySelectorAll('[data-tact]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          await api('/api/offline/task-action', {
            method: 'POST',
            body: JSON.stringify({
              nodeId: btn.dataset.node,
              gid: btn.dataset.gid,
              action: btn.dataset.tact,
            }),
          });
          toast('指令已下发，约 4 秒内生效', 'success');
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    });
  }

  // Show upload log tail from first online node that has logs
  const withLog = nodes.find((n) => n.uploadLog && n.uploadLog.trim());
  if (withLog) {
    logCard.classList.remove('hidden');
    logPre.textContent = withLog.uploadLog.trim();
  } else {
    logCard.classList.add('hidden');
  }
}

async function pollOffline() {
  if (state.category !== 'offline') return stopOfflinePoll();
  try {
    const data = await api('/api/offline/status');
    renderOfflineContent(data.nodes || []);
  } catch {}
}

async function loadOffline() {
  $('#view-controls').classList.add('hidden');
  renderBreadcrumbs();
  $('#loading-state').classList.add('hidden');
  $('#files-grid').classList.add('hidden');
  $('#files-list').classList.add('hidden');
  $('#shares-view').classList.add('hidden');
  $('#settings-view').classList.add('hidden');
  $('#empty-state').classList.add('hidden');

  const el = $('#offline-view');
  el.classList.remove('hidden');
  el.innerHTML = `
    <div id="offline-probes" class="probe-grid"></div>

    <div class="settings-card glass">
      <div class="settings-card-head">
        <div>
          <h3>添加离线下载任务</h3>
          <p>自由指定 <strong>哪个 VPS 去下</strong> + <strong>下完直传到哪个 S3 存储源</strong>（0 流量费）</p>
        </div>
      </div>
      <div class="settings-grid">
        <div class="field">
          <label>下载节点 (VPS)</label>
          <select id="offline-node-select"></select>
        </div>
        <div class="field">
          <label>目标 S3 存储源</label>
          <select id="offline-storage-select"></select>
        </div>
        <div class="field">
          <label>目标网盘目录</label>
          <input id="offline-prefix" type="text" value="离线下载" placeholder="例如：离线下载（留空为根目录）" />
        </div>
      </div>
      <textarea id="offline-uris" class="offline-textarea" rows="3" placeholder="每行粘贴一条磁力链接或下载直链，例如：&#10;magnet:?xt=urn:btih:...&#10;https://example.com/file.mp4"></textarea>
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;">
        <span style="font-size:12px;color:var(--text-muted);">无需放行 VPS 6800 端口，由探针主动拉取任务并同步所有 S3 配置</span>
        <button id="btn-offline-submit" class="btn btn-primary">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 3v12m0 0-4-4m4 4 4-4"/><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/></svg>
          <span>提交离线下载</span>
        </button>
      </div>
    </div>

    <div class="settings-card glass">
      <div class="settings-card-head">
        <div>
          <h3>下载任务队列</h3>
          <p>每 3 秒自动刷新进度 · 上传成功后 VPS 本地文件自动删除</p>
        </div>
        <button id="btn-offline-refresh" class="btn btn-secondary btn-sm">立即刷新</button>
      </div>
      <div id="offline-tasks" class="task-list"></div>
    </div>

    <div id="offline-log-card" class="settings-card glass hidden">
      <div class="settings-card-head">
        <div>
          <h3>最近自动上传日志</h3>
          <p>来自 VPS <code>/var/log/lumina-upload.log</code></p>
        </div>
      </div>
      <pre id="offline-log-pre" class="upload-log-pre"></pre>
    </div>
  `;

  const storageSel = $('#offline-storage-select');
  if (storageSel) {
    storageSel.innerHTML = state.storages.length
      ? state.storages.map((s) => `<option value="${esc(s.id)}">${esc(s.name)} (${esc(s.bucket)})</option>`).join('')
      : `<option value="">未添加存储源</option>`;
    if (state.storageId) storageSel.value = state.storageId;
  }

  $('#btn-offline-refresh').addEventListener('click', pollOffline);
  $('#btn-offline-submit').addEventListener('click', async () => {
    const uris = $('#offline-uris').value.trim();
    const nodeId = $('#offline-node-select').value;
    const storageId = $('#offline-storage-select').value || state.storageId;
    const prefix = $('#offline-prefix').value.trim();
    if (!uris) return toast('请先粘贴下载链接', 'error');
    const btn = $('#btn-offline-submit');
    btn.disabled = true;
    try {
      const res = await api('/api/offline/add', {
        method: 'POST',
        body: JSON.stringify({ nodeId, storageId, prefix, uris }),
      });
      $('#offline-uris').value = '';
      toast(`已提交 ${res.queued} 个任务 → ${res.storageName}`, 'success');
      pollOffline();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  await pollOffline();
  stopOfflinePoll();
  offlinePollTimer = setInterval(pollOffline, 3000);
}

// ---------------------------------------------------------------------------
// Settings & VPS Downloader View
// ---------------------------------------------------------------------------
async function loadSettings() {
  $('#view-controls').classList.add('hidden');
  renderBreadcrumbs();
  $('#loading-state').classList.add('hidden');
  $('#files-grid').classList.add('hidden');
  $('#files-list').classList.add('hidden');
  $('#shares-view').classList.add('hidden');
  $('#offline-view').classList.add('hidden');
  $('#empty-state').classList.add('hidden');

  const el = $('#settings-view');
  el.classList.remove('hidden');
  el.innerHTML = `<div class="settings-card glass"><p style="margin:0;color:var(--text-secondary);">正在读取配置…</p></div>`;

  try {
    const info = await api('/api/downloader/info');
    state.storages = info.storages || [];
    renderStorageSwitcher();

    const PROVIDER_LABELS = {
      railway: 'Railway',
      r2: 'Cloudflare R2',
      oracle: '甲骨文云',
      s3: '通用 S3',
    };

    const storageRows = state.storages.length
      ? state.storages
          .map(
            (s) => `
          <div class="storage-row">
            <div class="storage-row-info">
              <div class="storage-row-title">
                <span>${esc(s.name)}</span>
                <span class="pill-badge">${esc(PROVIDER_LABELS[s.provider] || s.provider)}</span>
                ${s.isDefault ? `<span class="online-pill on">默认</span>` : ''}
              </div>
              <div class="storage-row-meta">Bucket: ${esc(s.bucket)} · ${esc(s.endpoint)} · 限额 ${s.quotaGb} GB</div>
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              <button class="btn btn-secondary btn-sm" data-st-rename="${esc(s.id)}" data-st-name="${esc(s.name)}">重命名</button>
              <button class="btn btn-secondary btn-sm" data-st-test="${esc(s.id)}">测试连通</button>
              ${!s.isDefault ? `<button class="btn btn-ghost btn-sm" data-st-def="${esc(s.id)}">设为默认</button>` : ''}
              <button class="btn btn-ghost btn-sm" style="color:var(--danger);" data-st-del="${esc(s.id)}">移除</button>
            </div>
          </div>`
          )
          .join('')
      : `<p style="margin:0;color:var(--text-muted);font-size:13px;">尚未添加任何 S3 存储源，请在下方选择预设添加。</p>`;

    el.innerHTML = `
      <div class="settings-hero glass">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
          <h2>多 S3 存储源 + 多 VPS 下载中枢</h2>
          <span class="pill-badge"><span class="dot green"></span>Cloudflare Workers + D1 · 永不休眠</span>
        </div>
        <p>控制面板运行在 Cloudflare 边缘节点（<strong>$0 容器费、无休眠冷启动</strong>），支持热插拔挂载 <strong>Railway / Cloudflare R2 / 甲骨文云 / 任意 S3</strong>，并通过轻量探针调度多台 VPS 直传上传。</p>
      </div>

      <div class="settings-card glass">
        <div class="settings-card-head">
          <div>
            <h3>S3 存储源管理（已接入 ${state.storages.length} 个）</h3>
            <p>Secret Key 使用 AES-GCM 加密保存在 D1 中，仅后端签名与探针同步时解密使用</p>
          </div>
          <button id="btn-open-add-storage" class="btn btn-primary btn-sm">+ 添加存储源</button>
        </div>
        <div style="display:flex;flex-direction:column;gap:8px;">${storageRows}</div>
      </div>

      <div class="settings-card glass">
        <div class="settings-card-head">
          <div>
            <h3>VPS 下载端一键部署（自动同步全部 S3 源）</h3>
            <p>安装轻量 <strong>Aria2 + Rclone + FFmpeg + 探针 Agent</strong>，支持从后台动态选择任一 S3 存储源上传，且自动截取视频封面与 MKV 无损转 MP4</p>
          </div>
          <span class="pill-badge">0 流量费</span>
        </div>

        <div class="settings-grid">
          <div class="field">
            <label>节点备注名称（显示在探针）</label>
            <input id="dl-node-name" type="text" placeholder="例如：下载节点-01" />
          </div>
          <div class="field">
            <label>默认目标存储源</label>
            <select id="dl-default-storage">
              ${state.storages.map((s) => `<option value="${esc(s.id)}">${esc(s.name)} (${esc(s.bucket)})</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label>默认网盘目录</label>
            <input id="dl-prefix" type="text" value="${esc(info.defaultPrefix)}" placeholder="例如：离线下载" />
          </div>
          <div class="field">
            <label>Aria2 RPC 端口</label>
            <input id="dl-port" type="number" value="${info.defaultRpcPort}" min="1024" max="65535" />
          </div>
          <div class="field">
            <label>Aria2 RPC 密钥</label>
            <input id="dl-secret" type="text" value="${esc(info.suggestedRpcSecret)}" />
          </div>
        </div>

        <div>
          <button id="btn-gen-script" class="btn btn-primary">生成一键安装命令</button>
        </div>

        <div id="script-result" class="hidden" style="display:flex;flex-direction:column;gap:10px;">
          <div class="cmd-box">
            <code id="script-curl-cmd"></code>
            <button id="btn-copy-curl" class="btn btn-primary btn-sm">复制命令</button>
          </div>
          <div class="hint-note" id="script-meta-note"></div>
        </div>

        <div class="hint-note">
          <strong>VPS 装好后的快捷命令：</strong><br />
          • 添加磁力或直链：<code>lumina-add "magnet:?xt=urn:btih:..."</code><br />
          • 查看服务、已同步存储源与上传日志：<code>lumina-status</code>
        </div>
      </div>

      <div class="settings-card glass">
        <div class="settings-card-head">
          <div>
            <h3>ONLYOFFICE 在线编辑（可选 · 独立容器）</h3>
            <p>对接自建 <strong>ONLYOFFICE Document Server</strong> 实现完整版 Word / Excel / PPT 在线编辑，保存后自动回调写回 S3（建议独立 ≥ 2C4G VPS 运行，勿装在低内存下载机上）</p>
          </div>
          <span class="pill-badge" id="oo-status-badge"><span class="dot"></span>检测中</span>
        </div>

        <div class="settings-grid">
          <div class="field">
            <label>Document Server 地址（HTTPS）</label>
            <input id="oo-url" type="url" placeholder="https://docs.example.com" />
          </div>
          <div class="field">
            <label>JWT Secret（留空保留原值）</label>
            <input id="oo-jwt" type="password" autocomplete="off" placeholder="与容器 JWT_SECRET 保持一致" />
          </div>
        </div>

        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button id="btn-oo-save" class="btn btn-primary btn-sm">保存配置</button>
          <button id="btn-oo-test" class="btn btn-secondary btn-sm">测试连通性</button>
          <button id="btn-oo-compose" class="btn btn-secondary btn-sm">复制 docker-compose.yml</button>
        </div>
      </div>
    `;

    // Bind ONLYOFFICE settings card
    (async () => {
      try {
        const oo = await api('/api/onlyoffice/config');
        $('#oo-url').value = oo.url || '';
        const badge = $('#oo-status-badge');
        if (badge) {
          badge.innerHTML = oo.enabled
            ? `<span class="dot green"></span>已配置${oo.hasJwt ? ' · JWT' : ''}`
            : `<span class="dot"></span>未配置`;
        }
        if (oo.hasJwt) $('#oo-jwt').placeholder = '已设置（留空保持不变）';
      } catch {}
    })();

    $('#btn-oo-save')?.addEventListener('click', async () => {
      const urlVal = $('#oo-url').value.trim();
      const jwtVal = $('#oo-jwt').value;
      try {
        const r = await api('/api/onlyoffice/config', {
          method: 'POST',
          body: JSON.stringify({ url: urlVal, jwtSecret: jwtVal }),
        });
        $('#oo-jwt').value = '';
        $('#oo-status-badge').innerHTML = r.enabled
          ? `<span class="dot green"></span>已配置${r.hasJwt ? ' · JWT' : ''}`
          : `<span class="dot"></span>未配置`;
        if (r.hasJwt) $('#oo-jwt').placeholder = '已设置（留空保持不变）';
        toast(r.enabled ? 'ONLYOFFICE 配置已保存' : '已禁用 ONLYOFFICE', 'success');
      } catch (err) {
        toast(`保存失败：${err.message}`, 'error');
      }
    });

    $('#btn-oo-test')?.addEventListener('click', async () => {
      const urlVal = $('#oo-url').value.trim();
      try {
        const r = await api('/api/onlyoffice/test', {
          method: 'POST',
          body: JSON.stringify({ url: urlVal }),
        });
        toast(r.ok ? 'ONLYOFFICE 连通性正常 (/healthcheck = true)' : `返回异常：${r.result || r.error || r.status}`, r.ok ? 'success' : 'error');
      } catch (err) {
        toast(`连接失败：${err.message}`, 'error');
      }
    });

    $('#btn-oo-compose')?.addEventListener('click', () => {
      const compose = `services:\n  onlyoffice:\n    image: onlyoffice/documentserver:latest\n    container_name: lumina-onlyoffice\n    restart: unless-stopped\n    ports:\n      - "127.0.0.1:8080:80"\n    environment:\n      JWT_ENABLED: "true"\n      JWT_SECRET: "CHANGE_ME_TO_A_STRONG_SECRET"\n      JWT_HEADER: "Authorization"\n      JWT_IN_BODY: "true"\n    volumes:\n      - ./data:/var/www/onlyoffice/Data\n      - ./logs:/var/log/onlyoffice\n`;
      navigator.clipboard.writeText(compose).then(
        () => toast('已复制 docker-compose.yml（请将 JWT_SECRET 改为随机密钥）', 'success'),
        () => toast('复制失败，请查看仓库 docs/onlyoffice/docker-compose.yml', 'error')
      );
    });

    el.querySelectorAll('[data-st-rename]').forEach((btn) =>
      btn.addEventListener('click', () => {
        const sid = btn.dataset.stRename;
        const curName = btn.dataset.stName || '';
        openDialog({
          title: '重命名存储源',
          bodyHtml: `<div class="field"><label>备注名称</label><input id="dlg-st-rename" type="text" value="${esc(curName)}" maxlength="48" placeholder="例如：工作备份 / 博客图床" /></div>`,
          footerButtons: [
            { label: '取消', className: 'btn-ghost', onClick: (close) => close() },
            {
              label: '保存',
              className: 'btn-primary',
              onClick: async (close) => {
                const newName = $('#dlg-st-rename').value.trim();
                if (!newName) return toast('请输入有效的备注名称', 'error');
                try {
                  await api(`/api/storages/${encodeURIComponent(sid)}/rename`, {
                    method: 'POST',
                    body: JSON.stringify({ name: newName }),
                  });
                  close();
                  toast('备注名称已更新', 'success');
                  loadSettings();
                } catch (err) {
                  toast(err.message, 'error');
                }
              },
            },
          ],
          onMount: () => {
            const inp = $('#dlg-st-rename');
            setTimeout(() => { inp.focus(); inp.select(); }, 50);
            inp.addEventListener('keydown', (e) => {
              if (e.key === 'Enter') $('#dialog-footer .btn-primary').click();
            });
          },
        });
      })
    );
    el.querySelectorAll('[data-st-test]').forEach((btn) =>
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        try {
          const r = await api(`/api/storages/${encodeURIComponent(btn.dataset.stTest)}/test`, { method: 'POST' });
          toast(r.corsOk ? '连通性正常，已自动配置 CORS！' : '连通性正常（CORS 需手动确认）', 'success');
        } catch (err) {
          toast(err.message, 'error');
        } finally {
          btn.disabled = false;
        }
      })
    );
    el.querySelectorAll('[data-st-def]').forEach((btn) =>
      btn.addEventListener('click', async () => {
        await api(`/api/storages/${encodeURIComponent(btn.dataset.stDef)}/default`, { method: 'POST' });
        toast('已设为默认存储源', 'success');
        loadSettings();
      })
    );
    el.querySelectorAll('[data-st-del]').forEach((btn) =>
      btn.addEventListener('click', async () => {
        if (!confirm('确定移除该存储源配置？（不会删除 Bucket 内的实际文件）')) return;
        await api(`/api/storages/${encodeURIComponent(btn.dataset.stDel)}`, { method: 'DELETE' });
        toast('已移除存储源', 'success');
        loadSettings();
      })
    );

    $('#btn-open-add-storage').addEventListener('click', () => openAddStorageDialog());

    $('#btn-gen-script').addEventListener('click', async () => {
      const btn = $('#btn-gen-script');
      btn.disabled = true;
      try {
        const res = await api('/api/downloader/create-script-token', {
          method: 'POST',
          body: JSON.stringify({
            targetPrefix: $('#dl-prefix').value.trim(),
            rpcPort: Number($('#dl-port').value) || 6800,
            rpcSecret: $('#dl-secret').value.trim(),
            nodeName: $('#dl-node-name').value.trim(),
            defaultStorageId: $('#dl-default-storage')?.value || '',
          }),
        });
        $('#script-result').classList.remove('hidden');
        $('#script-curl-cmd').textContent = res.curlCommand;
        const expStr = new Date(res.expiresAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
        $('#script-meta-note').innerHTML = `<strong>目标目录：</strong>/${esc(res.targetPrefix || '（根目录）')} &nbsp;·&nbsp; <strong>RPC 端口：</strong>${res.rpcPort} &nbsp;·&nbsp; <strong>RPC 密钥：</strong><code>${esc(res.rpcSecret)}</code><br />安装链接有效期至 <strong>${expStr}</strong>（15 分钟内有效）。`;
        $('#btn-copy-curl').onclick = () => copyText(res.curlCommand, '一键安装命令已复制');
        toast('安装命令已生成', 'success');
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        btn.disabled = false;
      }
    });
  } catch (err) {
    el.innerHTML = `<div class="settings-card glass"><p style="color:var(--danger);">${esc(err.message)}</p></div>`;
  }
}

function openAddStorageDialog() {
  const presets = {
    railway: { name: 'Railway Bucket', provider: 'railway', endpoint: 'https://t3.storageapi.dev', region: 'auto', urlStyle: 'virtual-host', quotaGb: 10 },
    r2: { name: 'Cloudflare R2', provider: 'r2', endpoint: 'https://<AccountID>.r2.cloudflarestorage.com', region: 'auto', urlStyle: 'path', quotaGb: 10 },
    oracle: { name: '甲骨文云 S3', provider: 'oracle', endpoint: 'https://<namespace>.compat.objectstorage.<region>.oraclecloud.com', region: 'your-region', urlStyle: 'path', quotaGb: 20 },
    s3: { name: '通用 S3', provider: 's3', endpoint: 'https://', region: 'us-east-1', urlStyle: 'virtual-host', quotaGb: 50 },
  };
  let mode = 'r2-token';
  openDialog({
    title: '添加存储源',
    wide: true,
    bodyHtml: `
      <div class="modal-tabs" role="tablist">
        <button type="button" class="modal-tab active" id="mode-r2-token">⚡ Cloudflare R2（Token）</button>
        <button type="button" class="modal-tab" id="mode-manual-s3">手动 S3（AK / SK）</button>
      </div>

      <div id="wrap-r2-token" class="modal-pane">
        <div class="modal-tip">
          <span>粘贴 1 个 <strong>Cloudflare API Token</strong>（含 R2 读写 + API Tokens Write），自动识别账号、建桶并配置直传 CORS；<strong>不会保存主 Token</strong>。</span>
        </div>
        <div class="field">
          <label>Cloudflare API Token</label>
          <input id="r2-cf-token" type="password" placeholder="粘贴你的 Cloudflare API Token" autocomplete="new-password" />
        </div>
        <div class="form-row-2">
          <div class="field">
            <label>备注名称（选填）</label>
            <input id="r2-name" type="text" placeholder="例如：博客图床" />
          </div>
          <div class="field">
            <label>Bucket 名称（选填）</label>
            <input id="r2-bucket" type="text" placeholder="留空自动选或新建" />
          </div>
        </div>
        <div class="form-row-2">
          <div class="field">
            <label>新桶区域</label>
            <select id="r2-region">
              <option value="apac" selected>APAC · 亚太</option>
              <option value="wnam">WNAM · 北美西部</option>
              <option value="enam">ENAM · 北美东部</option>
              <option value="weur">WEUR · 西欧</option>
              <option value="eeur">EEUR · 东欧</option>
              <option value="oc">OC · 大洋洲</option>
            </select>
          </div>
          <div class="field">
            <label>显示容量上限 (GB)</label>
            <input id="r2-quota" type="number" value="10" min="1" />
          </div>
        </div>
      </div>

      <div id="wrap-manual-s3" class="modal-pane hidden">
        <div class="provider-strip">
          <button type="button" class="provider-btn active" data-pre="railway">Railway</button>
          <button type="button" class="provider-btn" data-pre="r2">CF R2</button>
          <button type="button" class="provider-btn" data-pre="oracle">甲骨文云</button>
          <button type="button" class="provider-btn" data-pre="s3">通用 S3</button>
        </div>
        <div class="form-row-2">
          <div class="field">
            <label>备注名称</label>
            <input id="st-name" type="text" value="Railway Bucket" data-provider="railway" placeholder="例如：常用主盘" />
          </div>
          <div class="field">
            <label>Bucket 名称</label>
            <input id="st-bucket" type="text" placeholder="bucket-name" />
          </div>
        </div>
        <div class="field">
          <label>S3 Endpoint</label>
          <input id="st-endpoint" type="text" value="https://t3.storageapi.dev" placeholder="https://..." />
        </div>
        <div class="form-row-3">
          <div class="field">
            <label>Region</label>
            <input id="st-region" type="text" value="auto" />
          </div>
          <div class="field">
            <label>URL 风格</label>
            <select id="st-style">
              <option value="virtual-host">Virtual Host</option>
              <option value="path">Path Style</option>
            </select>
          </div>
          <div class="field">
            <label>容量 (GB)</label>
            <input id="st-quota" type="number" value="10" min="1" />
          </div>
        </div>
        <div class="form-row-2">
          <div class="field">
            <label>Access Key ID</label>
            <input id="st-ak" type="text" placeholder="AK" autocomplete="off" />
          </div>
          <div class="field">
            <label>Secret Access Key</label>
            <input id="st-sk" type="password" placeholder="SK" autocomplete="new-password" />
          </div>
        </div>
      </div>
    `,
    footerButtons: [
      { label: '取消', className: 'btn-ghost', onClick: (close) => close() },
      {
        label: '一键接入 R2',
        className: 'btn-primary',
        onClick: async (close) => {
          const btn = $('#dialog-footer .btn-primary');
          const origLabel = btn.textContent;
          btn.disabled = true;
          btn.textContent = mode === 'r2-token' ? '正在接入…' : '验证中…';
          try {
            if (mode === 'r2-token') {
              const r = await api('/api/storages/r2-by-token', {
                method: 'POST',
                body: JSON.stringify({
                  cfToken: $('#r2-cf-token').value.trim(),
                  name: $('#r2-name').value.trim(),
                  bucket: $('#r2-bucket').value.trim(),
                  locationHint: $('#r2-region').value || 'apac',
                  quotaGb: Number($('#r2-quota').value) || 10,
                }),
              });
              close();
              toast(`已接入 ${r.name}（${r.bucket}）${r.corsOk ? '，CORS 已配好' : ''}`, 'success');
            } else {
              const payload = {
                name: $('#st-name').value.trim(),
                provider: $('#st-name').dataset.provider || 's3',
                endpoint: $('#st-endpoint').value.trim(),
                bucket: $('#st-bucket').value.trim(),
                region: $('#st-region').value.trim() || 'auto',
                accessKeyId: $('#st-ak').value.trim(),
                secretAccessKey: $('#st-sk').value.trim(),
                urlStyle: $('#st-style').value,
                quotaGb: Number($('#st-quota').value) || 10,
              };
              const r = await api('/api/storages', { method: 'POST', body: JSON.stringify(payload) });
              close();
              toast(r.corsOk ? '添加成功并已自动配置 CORS' : '添加成功', 'success');
            }
            loadSettings();
          } catch (err) {
            toast(err.message, 'error');
          } finally {
            btn.disabled = false;
            btn.textContent = origLabel;
          }
        },
      },
    ],
    onMount: () => {
      const btnTok = $('#mode-r2-token');
      const btnMan = $('#mode-manual-s3');
      const submitBtn = $('#dialog-footer .btn-primary');
      const setMode = (m) => {
        mode = m;
        btnTok.classList.toggle('active', m === 'r2-token');
        btnMan.classList.toggle('active', m === 'manual-s3');
        $('#wrap-r2-token').classList.toggle('hidden', m !== 'r2-token');
        $('#wrap-manual-s3').classList.toggle('hidden', m !== 'manual-s3');
        submitBtn.textContent = m === 'r2-token' ? '一键接入 R2' : '验证并保存';
      };
      btnTok.addEventListener('click', () => setMode('r2-token'));
      btnMan.addEventListener('click', () => setMode('manual-s3'));
      $('#dialog-body').querySelectorAll('[data-pre]').forEach((b) => {
        b.addEventListener('click', () => {
          $('#dialog-body').querySelectorAll('[data-pre]').forEach((x) => x.classList.remove('active'));
          b.classList.add('active');
          const p = presets[b.dataset.pre];
          $('#st-name').value = p.name;
          $('#st-name').dataset.provider = p.provider;
          $('#st-endpoint').value = p.endpoint;
          $('#st-region').value = p.region;
          $('#st-style').value = p.urlStyle;
          $('#st-quota').value = p.quotaGb;
        });
      });
    },
  });
}

// ---------------------------------------------------------------------------
// Image Host View (/i/:code permanent blog image links)
// ---------------------------------------------------------------------------
async function openImageLinkDialog(key, name) {
  try {
    const data = await api('/api/imagehost', {
      method: 'POST',
      body: JSON.stringify({ storageId: state.storageId, key }),
    });
    const fullUrl = `${location.origin}${data.url}`;
    const md = `![${name}](${fullUrl})`;
    const html = `<img src="${fullUrl}" alt="${esc(name)}" />`;
    const bb = `[img]${fullUrl}[/img]`;

    openDialog({
      title: '图床永久外链',
      bodyHtml: `
        <div style="text-align:center;">
          <img src="${esc(fullUrl)}" alt="${esc(name)}" style="max-width:100%;max-height:160px;border-radius:12px;border:1px solid var(--border);" />
        </div>
        <div class="field">
          <label>直链 URL（永久有效 · Bucket 免费流量）</label>
          <div class="share-result-box"><input type="text" readonly value="${esc(fullUrl)}" /><button type="button" class="btn btn-secondary btn-sm" data-icopy="${esc(fullUrl)}">复制</button></div>
        </div>
        <div class="field">
          <label>Markdown（博客推荐）</label>
          <div class="share-result-box"><input type="text" readonly value="${esc(md)}" /><button type="button" class="btn btn-primary btn-sm" data-icopy="${esc(md)}">复制</button></div>
        </div>
        <div class="field">
          <label>HTML</label>
          <div class="share-result-box"><input type="text" readonly value="${esc(html)}" /><button type="button" class="btn btn-secondary btn-sm" data-icopy="${esc(html)}">复制</button></div>
        </div>
        <div class="field">
          <label>BBCode</label>
          <div class="share-result-box"><input type="text" readonly value="${esc(bb)}" /><button type="button" class="btn btn-secondary btn-sm" data-icopy="${esc(bb)}">复制</button></div>
        </div>
      `,
      footerButtons: [{ label: '完成', className: 'btn-primary', onClick: (close) => close() }],
      onMount: () => {
        $('#dialog-body').querySelectorAll('[data-icopy]').forEach((b) => {
          b.addEventListener('click', () => copyText(b.dataset.icopy, '已复制到剪贴板'));
        });
      },
    });
  } catch (err) {
    toast(err.message, 'error');
  }
}

async function loadImageHost() {
  $('#view-controls').classList.add('hidden');
  renderBreadcrumbs();
  showLoadingSkeleton();
  try {
    const data = await api('/api/imagehost');
    $('#loading-state').classList.add('hidden');
    const images = data.images || [];
    const el = $('#shares-view');
    if (!images.length) {
      el.classList.add('hidden');
      $('#empty-state').classList.remove('hidden');
      $('#empty-title').textContent = '暂无图床外链';
      $('#empty-desc').textContent = '在任意图片的菜单或预览弹窗中点击“图床外链”，即可生成博客永久 Markdown 链接';
      $('#empty-upload-btn').classList.add('hidden');
      return;
    }
    $('#empty-state').classList.add('hidden');
    el.innerHTML = images
      .map((im) => {
        const fullUrl = `${location.origin}${im.url}`;
        const md = `![${im.name}](${fullUrl})`;
        return `
          <div class="share-item glass">
            <div class="share-info">
              <img src="${esc(fullUrl)}" alt="${esc(im.name)}" loading="lazy" style="width:52px;height:52px;object-fit:cover;border-radius:10px;border:1px solid var(--border);flex-shrink:0;" />
              <div style="min-width:0;">
                <div class="share-title">${esc(im.name)}</div>
                <div class="share-meta">
                  <span>${fmtBytes(im.size)}</span>
                  <span>永久有效</span>
                  <span style="word-break:break-all;">${esc(fullUrl)}</span>
                </div>
              </div>
            </div>
            <div class="share-actions">
              <button class="btn btn-primary btn-sm" data-copy-md="${esc(md)}">复制 MD</button>
              <button class="btn btn-secondary btn-sm" data-copy-url="${esc(fullUrl)}">直链</button>
              <button class="btn btn-ghost btn-sm" style="color:var(--danger);" data-del-img="${esc(im.code)}">移除</button>
            </div>
          </div>`;
      })
      .join('');
    el.classList.remove('hidden');
    el.querySelectorAll('[data-copy-md]').forEach((b) =>
      b.addEventListener('click', () => copyText(b.dataset.copyMd, 'Markdown 链接已复制'))
    );
    el.querySelectorAll('[data-copy-url]').forEach((b) =>
      b.addEventListener('click', () => copyText(b.dataset.copyUrl, '图片直链已复制'))
    );
    el.querySelectorAll('[data-del-img]').forEach((b) =>
      b.addEventListener('click', async () => {
        await api(`/api/imagehost/${encodeURIComponent(b.dataset.delImg)}`, { method: 'DELETE' });
        toast('已移除图床外链', 'success');
        loadImageHost();
      })
    );
  } catch (err) {
    $('#loading-state').classList.add('hidden');
    toast(err.message, 'error');
  }
}

// ---------------------------------------------------------------------------
// Shares View
// ---------------------------------------------------------------------------
async function loadShares() {
  $('#view-controls').classList.add('hidden');
  renderBreadcrumbs();
  showLoadingSkeleton();
  try {
    const data = await api('/api/shares');
    $('#loading-state').classList.add('hidden');
    const shares = data.shares || [];
    const el = $('#shares-view');
    if (!shares.length) {
      el.classList.add('hidden');
      $('#empty-state').classList.remove('hidden');
      $('#empty-title').textContent = '暂无分享链接';
      $('#empty-desc').textContent = '在任意文件的菜单中点击“分享”，即可生成直链分享页';
      $('#empty-upload-btn').classList.add('hidden');
      return;
    }
    $('#empty-state').classList.add('hidden');
    el.innerHTML = shares
      .map((s) => {
        const fullUrl = `${location.origin}/s/${s.code}`;
        const expText = s.expired
          ? '<span style="color:var(--danger);">已过期</span>'
          : s.expiresAt
          ? `有效期至 ${new Date(s.expiresAt).toLocaleDateString('zh-CN')}`
          : '永久有效';
        return `
          <div class="share-item glass">
            <div class="share-info">
              <div class="type-badge sm t-${s.type}">${ICONS[s.type] || ICONS.other}</div>
              <div style="min-width:0;">
                <div class="share-title">${esc(s.name)}</div>
                <div class="share-meta">
                  <span>${fmtBytes(s.size)}</span>
                  <span>${expText}</span>
                  <span>${s.hasPassword ? '🔒 已加密' : '🔓 公开'}</span>
                  <span>下载 ${s.downloads} 次</span>
                </div>
              </div>
            </div>
            <div class="share-actions">
              <button class="btn btn-secondary btn-sm" data-copy="${esc(fullUrl)}">复制链接</button>
              <a class="btn btn-ghost btn-sm" href="/s/${esc(s.code)}" target="_blank" rel="noopener">打开</a>
              <button class="btn btn-ghost btn-sm" style="color:var(--danger);" data-revoke="${esc(s.code)}">取消</button>
            </div>
          </div>`;
      })
      .join('');
    el.classList.remove('hidden');
    el.querySelectorAll('[data-copy]').forEach((b) =>
      b.addEventListener('click', () => copyText(b.dataset.copy, '分享链接已复制'))
    );
    el.querySelectorAll('[data-revoke]').forEach((b) =>
      b.addEventListener('click', async () => {
        await api(`/api/shares/${encodeURIComponent(b.dataset.revoke)}`, { method: 'DELETE' });
        toast('已取消该分享链接', 'success');
        loadShares();
      })
    );
  } catch (err) {
    $('#loading-state').classList.add('hidden');
    toast(err.message, 'error');
  }
}

async function copyText(text, successMsg = '已复制') {
  try {
    await navigator.clipboard.writeText(text);
    toast(successMsg, 'success');
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    toast(successMsg, 'success');
  }
}

// ---------------------------------------------------------------------------
// Context Menu
// ---------------------------------------------------------------------------
function closeContextMenu() {
  $('#context-menu').classList.add('hidden');
}

function showContextMenu(anchorOrEvent, item) {
  const menu = $('#context-menu');
  const file = !item.isFolder ? state.files[item.index] : null;
  const items = [];

  if (item.isFolder) {
    items.push({ label: '打开', icon: ICONS.folder, onClick: () => { state.prefix = item.key; state.category = 'all'; syncNavActive(); loadFiles(); } });
  } else {
    items.push({ label: '预览', icon: ICONS.eye, onClick: () => openPreview(item.index) });
    items.push({ label: '直链下载', icon: ICONS.download, onClick: () => downloadFile(item.key) });
    items.push({ label: file?.starred ? '取消星标' : '加星标', icon: ICONS.star, onClick: () => toggleStar(item.key) });
    if (file?.type === 'image') {
      items.push({ label: '图床外链', icon: ICONS.image, onClick: () => openImageLinkDialog(item.key, item.name) });
    }
    if (file && EXTRACT_EXTS.has(String(file.ext || '').toLowerCase())) {
      items.push({ label: '云端解压', icon: ICONS.archive, onClick: () => openExtractDialog(file) });
    }
    items.push({ label: '创建分享', icon: ICONS.share, onClick: () => openShareDialog(item.key, item.name) });
  }
  items.push({ sep: true });
  items.push({ label: '重命名', icon: ICONS.edit, onClick: () => openRenameDialog(item) });
  items.push({ label: '移动到…', icon: ICONS.move, onClick: () => openMoveDialog([item]) });
  items.push({ sep: true });
  items.push({ label: '删除', icon: ICONS.trash, danger: true, onClick: () => confirmDelete([item]) });

  menu.innerHTML = items
    .map((it, i) =>
      it.sep
        ? '<div class="menu-sep"></div>'
        : `<button class="menu-item ${it.danger ? 'danger' : ''}" data-idx="${i}">${it.icon}<span>${esc(it.label)}</span></button>`
    )
    .join('');

  menu.querySelectorAll('.menu-item').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      closeContextMenu();
      items[Number(btn.dataset.idx)].onClick();
    });
  });

  menu.classList.remove('hidden');
  let x, y;
  if (anchorOrEvent instanceof MouseEvent) {
    x = anchorOrEvent.clientX;
    y = anchorOrEvent.clientY;
  } else {
    const r = anchorOrEvent.getBoundingClientRect();
    x = r.right - 180;
    y = r.bottom + 6;
  }
  const mw = menu.offsetWidth || 180;
  const mh = menu.offsetHeight || 220;
  menu.style.left = `${Math.max(8, Math.min(window.innerWidth - mw - 8, x))}px`;
  menu.style.top = `${Math.max(8, Math.min(window.innerHeight - mh - 8, y))}px`;
}

// ---------------------------------------------------------------------------
// File Actions
// ---------------------------------------------------------------------------
function downloadFile(key) {
  const url = `/api/files/redirect?storageId=${encodeURIComponent(state.storageId)}&key=${encodeURIComponent(key)}&dl=1`;
  const a = document.createElement('a');
  a.href = url;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

async function toggleStar(key) {
  try {
    const data = await api('/api/files/star', {
      method: 'POST',
      body: JSON.stringify({ storageId: state.storageId, key }),
    });
    const f = state.files.find((x) => x.key === key);
    if (f) f.starred = data.starred;
    if (state.category === 'starred' && !data.starred) {
      state.files = state.files.filter((x) => x.key !== key);
    }
    renderFiles();
    if (state.previewIndex >= 0 && state.files[state.previewIndex]?.key === key) {
      $('#preview-star').classList.toggle('starred', data.starred);
    }
    toast(data.starred ? '已加入星标' : '已取消星标', 'success');
  } catch (err) {
    toast(err.message, 'error');
  }
}

function openNewFolderDialog() {
  openDialog({
    title: '新建文件夹',
    bodyHtml: `<div class="field"><label>文件夹名称</label><input id="dlg-folder-name" type="text" placeholder="例如：照片备份" /></div>`,
    footerButtons: [
      { label: '取消', className: 'btn-ghost', onClick: (close) => close() },
      {
        label: '创建',
        className: 'btn-primary',
        onClick: async (close) => {
          const name = $('#dlg-folder-name').value.trim();
          if (!name) return toast('请输入文件夹名称', 'error');
          try {
            await api('/api/folders', {
              method: 'POST',
              body: JSON.stringify({ storageId: state.storageId, prefix: state.prefix, name }),
            });
            close();
            toast('文件夹已创建', 'success');
            loadFiles(true);
          } catch (err) {
            toast(err.message, 'error');
          }
        },
      },
    ],
    onMount: (close) => {
      const inp = $('#dlg-folder-name');
      setTimeout(() => inp.focus(), 50);
      inp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') $('#dialog-footer .btn-primary').click();
        if (e.key === 'Escape') close();
      });
    },
  });
}

function openRenameDialog(item) {
  openDialog({
    title: item.isFolder ? '重命名文件夹' : '重命名文件',
    bodyHtml: `<div class="field"><label>新名称</label><input id="dlg-rename" type="text" value="${esc(item.name)}" /></div>`,
    footerButtons: [
      { label: '取消', className: 'btn-ghost', onClick: (close) => close() },
      {
        label: '保存',
        className: 'btn-primary',
        onClick: async (close) => {
          const newName = $('#dlg-rename').value.trim();
          if (!newName) return toast('名称不能为空', 'error');
          try {
            await api('/api/files/rename', {
              method: 'POST',
              body: JSON.stringify({ storageId: state.storageId, key: item.key, isFolder: item.isFolder, newName }),
            });
            close();
            toast('重命名成功', 'success');
            loadFiles(true);
          } catch (err) {
            toast(err.message, 'error');
          }
        },
      },
    ],
    onMount: () => {
      const inp = $('#dlg-rename');
      setTimeout(() => {
        inp.focus();
        const dot = !item.isFolder ? item.name.lastIndexOf('.') : -1;
        inp.setSelectionRange(0, dot > 0 ? dot : item.name.length);
      }, 50);
      inp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') $('#dialog-footer .btn-primary').click();
      });
    },
  });
}

async function openMoveDialog(items) {
  let targetPrefix = '';
  let folders = [];
  try {
    const data = await api(`/api/folders?storageId=${encodeURIComponent(state.storageId)}`);
    folders = data.folders || [];
  } catch (err) {
    return toast(err.message, 'error');
  }
  const opts = [{ key: '', label: '全部文件（根目录）' }, ...folders.map((f) => ({ key: f, label: f.replace(/\/$/, '').split('/').join(' / ') }))];
  openDialog({
    title: `移动 ${items.length} 项到…`,
    bodyHtml: `
      <div class="folder-picker" id="move-picker">
        ${opts
          .map(
            (o, i) =>
              `<button type="button" class="folder-opt ${i === 0 ? 'active' : ''}" data-prefix="${esc(o.key)}">${ICONS.folder.replace('viewBox', 'style="width:16px;height:16px;color:#3b82f6;flex-shrink:0;" viewBox')}<span>${esc(o.label)}</span></button>`
          )
          .join('')}
      </div>`,
    footerButtons: [
      { label: '取消', className: 'btn-ghost', onClick: (close) => close() },
      {
        label: '移动到此处',
        className: 'btn-primary',
        onClick: async (close) => {
          try {
            await api('/api/files/move', {
              method: 'POST',
              body: JSON.stringify({ storageId: state.storageId, items, targetPrefix }),
            });
            close();
            toast('移动成功', 'success');
            loadFiles(true);
          } catch (err) {
            toast(err.message, 'error');
          }
        },
      },
    ],
    onMount: () => {
      $('#move-picker').querySelectorAll('.folder-opt').forEach((btn) => {
        btn.addEventListener('click', () => {
          $('#move-picker').querySelectorAll('.folder-opt').forEach((b) => b.classList.remove('active'));
          btn.classList.add('active');
          targetPrefix = btn.dataset.prefix;
        });
      });
    },
  });
}

function confirmDelete(items) {
  const desc = items.length === 1
    ? `确定要永久删除 “<strong>${esc(items[0].name)}</strong>” 吗？${items[0].isFolder ? '该文件夹内所有文件也会被一并删除。' : ''}`
    : `确定要永久删除选中的 <strong>${items.length}</strong> 个项目吗？此操作无法撤销。`;
  openDialog({
    title: '确认删除',
    bodyHtml: `<p style="margin:0;line-height:1.6;">${desc}</p>`,
    footerButtons: [
      { label: '取消', className: 'btn-ghost', onClick: (close) => close() },
      {
        label: '确认删除',
        className: 'btn-danger',
        onClick: async (close) => {
          try {
            await api('/api/files/delete', {
              method: 'POST',
              body: JSON.stringify({ storageId: state.storageId, items }),
            });
            close();
            toast('已删除', 'success');
            loadFiles(true);
          } catch (err) {
            toast(err.message, 'error');
          }
        },
      },
    ],
  });
}

function openShareDialog(key, name) {
  openDialog({
    title: '创建分享链接',
    bodyHtml: `
      <div style="font-size:13px;color:var(--text);">文件：<strong>${esc(name)}</strong></div>
      <div class="field">
        <label>有效期</label>
        <select id="dlg-share-expire">
          <option value="1">1 天</option>
          <option value="7" selected>7 天</option>
          <option value="30">30 天</option>
          <option value="0">永久有效</option>
        </select>
      </div>
      <div class="field">
        <label>提取码（可选，留空则公开访问）</label>
        <input id="dlg-share-pw" type="text" placeholder="留空表示免提取码" />
      </div>
      <div id="dlg-share-result" class="hidden"></div>`,
    footerButtons: [
      { label: '关闭', className: 'btn-ghost', onClick: (close) => close() },
      {
        label: '生成链接',
        className: 'btn-primary',
        onClick: async () => {
          const expireDays = Number($('#dlg-share-expire').value);
          const password = $('#dlg-share-pw').value.trim();
          try {
            const data = await api('/api/shares', {
              method: 'POST',
              body: JSON.stringify({ storageId: state.storageId, key, expireDays, password }),
            });
            const url = `${location.origin}${data.url}`;
            const box = $('#dlg-share-result');
            box.classList.remove('hidden');
            box.innerHTML = `
              <div class="share-result-box">
                <input type="text" readonly value="${esc(url)}" />
                <button type="button" class="btn btn-primary btn-sm" id="copy-created-share">复制</button>
              </div>`;
            $('#copy-created-share').addEventListener('click', () => copyText(url, '分享链接已复制'));
            copyText(url, '已生成并复制分享链接');
          } catch (err) {
            toast(err.message, 'error');
          }
        },
      },
    ],
  });
}

// ---------------------------------------------------------------------------
// Lightbox Preview
// ---------------------------------------------------------------------------
async function openPreview(idx) {
  const file = state.files[idx];
  if (!file) return;
  state.previewIndex = idx;

  $('#preview-name').textContent = file.name;
  $('#preview-meta').textContent = `${fmtBytes(file.size)} · ${TYPE_LABELS[file.type] || '文件'} · ${fmtDate(file.lastModified)}`;
  $('#preview-star').classList.toggle('starred', Boolean(file.starred));
  $('#preview-imglink').classList.toggle('hidden', file.type !== 'image');
  $('#preview-download').href = `/api/files/redirect?storageId=${encodeURIComponent(state.storageId)}&key=${encodeURIComponent(file.key)}&dl=1`;
  $('#preview-prev').classList.toggle('hidden', state.files.length <= 1);
  $('#preview-next').classList.toggle('hidden', state.files.length <= 1);

  const stage = $('#preview-stage');
  stage.innerHTML = '<div style="color:rgba(255,255,255,0.75);font-size:14px;">加载预览中…</div>';
  $('#preview-modal').classList.remove('hidden');

  const directUrl = `/api/files/redirect?storageId=${encodeURIComponent(state.storageId)}&key=${encodeURIComponent(file.key)}`;

  if (file.type === 'image') {
    stage.innerHTML = `<img src="${esc(file.thumbUrl || directUrl)}" alt="${esc(file.name)}" />`;
  } else if (file.type === 'video') {
    const posterAttr = file.thumbUrl ? `poster="${esc(file.thumbUrl)}"` : '';
    stage.innerHTML = `<video src="${esc(directUrl)}" ${posterAttr} controls autoplay playsinline></video>`;
  } else if (file.type === 'audio') {
    stage.innerHTML = `
      <div class="preview-audio-card">
        <div class="type-badge t-audio" style="margin:0 auto;width:72px;height:72px;border-radius:22px;">${ICONS.audio}</div>
        <h3>${esc(file.name)}</h3>
        <p>${fmtBytes(file.size)}</p>
        <audio src="${esc(directUrl)}" controls autoplay></audio>
      </div>`;
  } else if (file.type === 'pdf') {
    stage.innerHTML = `<iframe src="${esc(directUrl)}"></iframe>`;
  } else if (canRichPreview(file) && (!file.canTextPreview || file.size <= 2 * 1024 * 1024 || ['doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'zip', 'rar', '7z', 'tar', 'gz', 'tgz', 'bz2', 'xz'].includes(String(file.ext || '').toLowerCase()))) {
    await renderRichPreview(stage, file, {
      api,
      storageId: state.storageId,
      downloadUrl: `${directUrl}&dl=1`,
      toast,
      onSaved: () => loadFiles(true),
      onExtract: (f) => openExtractDialog(f),
    });
  } else {
    stage.innerHTML = `
      <div class="preview-generic-card">
        <div class="type-badge t-${file.type}" style="margin:0 auto;width:72px;height:72px;border-radius:22px;">${ICONS[file.type] || ICONS.other}</div>
        <h3>${esc(file.name)}</h3>
        <p>${fmtBytes(file.size)} · 该格式暂不支持在线预览</p>
        <a class="btn btn-primary" href="${esc(directUrl)}&dl=1">直链下载</a>
      </div>`;
  }
}

async function openExtractDialog(file) {
  let nodes = [];
  let storages = state.storages || [];
  try {
    const res = await api('/api/offline/status');
    nodes = res.nodes || [];
    if (res.storages?.length) storages = res.storages;
  } catch (err) {
    toast(`获取节点失败：${err.message}`, 'error');
    return;
  }
  if (!nodes.length) {
    openDialog({
      title: '云端解压',
      bodyHtml: '<p style="font-size:13.5px;color:var(--text-secondary);line-height:1.6;">当前还没有已接入的 VPS 下载节点。请先在「离线下载」页面部署一个节点后，即可使用大压缩包 / RAR / 7z 云端解压回传功能。</p>',
      footerButtons: [{ label: '知道了', className: 'btn-primary', onClick: (close) => close() }],
    });
    return;
  }
  const stem = file.name.replace(/\.(tar\.(gz|bz2|xz)|zip|rar|7z|tar|gz|tgz|bz2|xz)$/i, '') || 'extracted';
  const dir = file.key.includes('/') ? file.key.slice(0, file.key.lastIndexOf('/') + 1) : '';
  const defaultPrefix = `${dir}${stem}`;

  const nodeOpts = nodes.map((n) => (
    `<option value="${esc(n.nodeId)}">${esc(n.name)}${n.online ? '（在线）' : '（离线）'}</option>`
  )).join('');
  const storageOpts = storages.map((s) => (
    `<option value="${esc(s.id)}" ${s.id === state.storageId ? 'selected' : ''}>${esc(s.name)}</option>`
  )).join('');

  openDialog({
    title: `云端解压：${file.name}`,
    bodyHtml: `
      <div class="form-stack">
        <p style="margin:0;font-size:12.5px;color:var(--text-secondary);line-height:1.5;">
          任务将交由所选 VPS 节点执行：拉取压缩包 → 解压（支持 zip / rar / 7z / tar）→ 直传回目标存储 → 自动清理 VPS 临时文件。
        </p>
        <div class="field"><label>执行节点</label><select id="ex-node">${nodeOpts}</select></div>
        <div class="field"><label>目标存储源</label><select id="ex-storage">${storageOpts}</select></div>
        <div class="field"><label>解压到目录</label><input id="ex-prefix" type="text" value="${esc(defaultPrefix)}" placeholder="例如：downloads/unpacked" /></div>
        <div class="field"><label>解压密码（可选，加密包填写）</label><input id="ex-pw" type="password" autocomplete="off" placeholder="无密码请留空" /></div>
      </div>`,
    footerButtons: [
      { label: '取消', className: 'btn-secondary', onClick: (close) => close() },
      {
        label: '下发解压任务',
        className: 'btn-primary',
        onClick: async (close) => {
          const nodeId = $('#ex-node').value;
          const destStorageId = $('#ex-storage').value;
          const destPrefix = $('#ex-prefix').value.trim();
          const password = $('#ex-pw').value;
          try {
            const r = await api('/api/offline/extract', {
              method: 'POST',
              body: JSON.stringify({
                nodeId,
                storageId: state.storageId,
                key: file.key,
                destStorageId,
                destPrefix,
                password,
              }),
            });
            close();
            toast(`已下发解压任务到 ${r.nodeName || nodeId}，完成后自动上传至 ${r.destStorageName}/${r.destPrefix}`, 'success');
          } catch (err) {
            toast(`下发失败：${err.message}`, 'error');
          }
        },
      },
    ],
  });
}

function closePreview() {
  destroyActiveEditors();
  state.previewIndex = -1;
  $('#preview-stage').innerHTML = '';
  $('#preview-modal').classList.add('hidden');
}

function stepPreview(delta) {
  if (state.previewIndex < 0 || !state.files.length) return;
  const next = (state.previewIndex + delta + state.files.length) % state.files.length;
  openPreview(next);
}

// ---------------------------------------------------------------------------
// Uploads (Direct presigned PUT -> auto relay fallback)
// ---------------------------------------------------------------------------
function renderUploadTray() {
  const tray = $('#upload-tray');
  if (!state.uploadItems.length) {
    tray.classList.add('hidden');
    return;
  }
  tray.classList.remove('hidden');
  const active = state.uploadItems.filter((i) => i.status === 'uploading' || i.status === 'pending').length;
  const done = state.uploadItems.filter((i) => i.status === 'done').length;
  $('#tray-title').textContent = active > 0 ? `正在上传 (${done}/${state.uploadItems.length})` : `已完成 ${done} 个上传`;
  $('#tray-body').classList.toggle('collapsed', state.trayCollapsed);
  $('#tray-body').innerHTML = state.uploadItems
    .map(
      (item) => `
      <div class="upload-row">
        <div class="upload-row-top">
          <span class="upload-row-name" title="${esc(item.name)}">${esc(item.name)}</span>
          <span class="upload-row-status ${item.status === 'done' ? 'done' : item.status === 'error' ? 'err' : ''}">${esc(item.label)}</span>
        </div>
        <div class="upload-progress"><div style="width:${item.pct}%;"></div></div>
      </div>`
    )
    .join('');
}

function xhrUpload(url, method, body, headers, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(method, url, true);
    if (headers) {
      for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
    }
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve(xhr);
      else reject(new Error(`HTTP ${xhr.status}`));
    };
    xhr.onerror = () => reject(new Error('NETWORK_OR_CORS'));
    xhr.send(body);
  });
}

async function handleUploadFiles(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) return;
  const targetPrefix = state.category === 'all' ? state.prefix : '';
  state.trayCollapsed = false;

  const newItems = files.map((file) => ({
    file,
    name: file.name,
    pct: 0,
    status: 'pending',
    label: '等待中',
  }));
  state.uploadItems = [...newItems, ...state.uploadItems].slice(0, 40);
  renderUploadTray();

  let uploadedCount = 0;
  for (const item of newItems) {
    item.status = 'uploading';
    item.label = '0%';
    renderUploadTray();
    try {
      const presign = await api('/api/files/presign-upload', {
        method: 'POST',
        body: JSON.stringify({
          storageId: state.storageId,
          prefix: targetPrefix,
          name: item.file.name,
          contentType: item.file.type || '',
        }),
      });
      await xhrUpload(
        presign.url,
        'PUT',
        item.file,
        { 'Content-Type': presign.contentType },
        (pct) => {
          item.pct = pct;
          item.label = `直传 ${pct}%`;
          renderUploadTray();
        }
      );
      await api('/api/files/upload-complete', { method: 'POST' });
      item.pct = 100;
      item.status = 'done';
      item.label = '直传完成';
      uploadedCount += 1;
    } catch (err) {
      item.status = 'error';
      item.label = err.message || '失败';
    }
    renderUploadTray();
  }

  if (uploadedCount > 0) {
    toast(`成功上传 ${uploadedCount} 个文件`, 'success');
    loadFiles(true);
  }
}

// ---------------------------------------------------------------------------
// Events Wiring
// ---------------------------------------------------------------------------
function syncNavActive() {
  $$('.nav-item').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.category === state.category);
  });
}

function wireEvents() {
  // Login
  $('#toggle-pw-vis').addEventListener('click', () => {
    const inp = $('#login-password');
    inp.type = inp.type === 'password' ? 'text' : 'password';
  });

  $('#login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = $('#login-error');
    errEl.classList.add('hidden');
    const pw = $('#login-password').value;
    try {
      await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ password: pw }) });
      $('#login-password').value = '';
      showApp();
      await refreshStorages();
      loadFiles(true);
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove('hidden');
    }
  });

  // Logout
  $('#logout-btn').addEventListener('click', async () => {
    await api('/api/auth/logout', { method: 'POST' });
    showLogin();
  });

  // Theme & Refresh
  $('#theme-toggle').addEventListener('click', () => applyTheme(state.theme === 'dark' ? 'light' : 'dark'));
  $('#login-theme-toggle')?.addEventListener('click', () => {
    applyTheme(state.theme === 'dark' ? 'light' : 'dark');
  });
  $('#refresh-btn').addEventListener('click', () => loadFiles(true));
  $('#storage-switcher').addEventListener('change', (e) => {
    state.storageId = e.target.value;
    localStorage.setItem('lumina_storage_id', state.storageId);
    state.prefix = '';
    if (state.category === 'settings' || state.category === 'offline' || state.category === 'shares' || state.category === 'imagehost') {
      state.category = 'all';
      syncNavActive();
    }
    loadFiles(true);
  });

  // Sidebar nav
  $('#brand-home').addEventListener('click', () => {
    state.category = 'all';
    state.prefix = '';
    state.query = '';
    $('#search-input').value = '';
    $('#search-clear').classList.add('hidden');
    syncNavActive();
    closeSidebar();
    loadFiles();
  });

  $$('.nav-item').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.category = btn.dataset.category;
      state.prefix = '';
      state.query = '';
      $('#search-input').value = '';
      $('#search-clear').classList.add('hidden');
      syncNavActive();
      closeSidebar();
      loadFiles();
    });
  });

  // Mobile sidebar
  const closeSidebar = () => {
    $('#sidebar').classList.remove('open');
    $('#sidebar-backdrop').classList.add('hidden');
  };
  $('#mobile-menu-btn').addEventListener('click', () => {
    $('#sidebar').classList.add('open');
    $('#sidebar-backdrop').classList.remove('hidden');
  });
  $('#sidebar-backdrop').addEventListener('click', closeSidebar);

  // Search
  let searchTimer;
  $('#search-input').addEventListener('input', (e) => {
    const val = e.target.value;
    $('#search-clear').classList.toggle('hidden', !val);
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.query = val.trim();
      loadFiles();
    }, 220);
  });
  $('#search-clear').addEventListener('click', () => {
    $('#search-input').value = '';
    $('#search-clear').classList.add('hidden');
    state.query = '';
    loadFiles();
  });

  // Sort & View toggle
  $('#sort-select').addEventListener('change', (e) => {
    const [s, o] = e.target.value.split(':');
    state.sort = s;
    state.order = o;
    loadFiles();
  });
  $('#view-grid-btn').addEventListener('click', () => setViewMode('grid'));
  $('#view-list-btn').addEventListener('click', () => setViewMode('list'));

  // Actions
  $('#new-folder-btn').addEventListener('click', openNewFolderDialog);
  $('#upload-btn').addEventListener('click', () => $('#file-input').click());
  $('#empty-upload-btn').addEventListener('click', () => $('#file-input').click());
  $('#file-input').addEventListener('change', (e) => {
    handleUploadFiles(e.target.files);
    e.target.value = '';
  });

  // Batch bar
  $('#batch-cancel').addEventListener('click', () => {
    state.selected.clear();
    $$('.selected').forEach((el) => el.classList.remove('selected'));
    updateBatchBar();
  });
  $('#batch-select-all').addEventListener('click', () => {
    for (const f of state.folders) state.selected.set(f.key, { key: f.key, name: f.name, isFolder: true });
    for (const f of state.files) state.selected.set(f.key, { key: f.key, name: f.name, isFolder: false });
    $$('[data-key]').forEach((el) => el.classList.add('selected'));
    updateBatchBar();
  });
  $('#batch-move').addEventListener('click', () => openMoveDialog(Array.from(state.selected.values())));
  $('#batch-delete').addEventListener('click', () => confirmDelete(Array.from(state.selected.values())));

  // Upload tray
  $('#tray-toggle').addEventListener('click', () => {
    state.trayCollapsed = !state.trayCollapsed;
    renderUploadTray();
  });
  $('#tray-close').addEventListener('click', () => {
    state.uploadItems = [];
    renderUploadTray();
  });

  // Dialog close
  $('#dialog-close').addEventListener('click', closeDialog);
  $('#dialog-modal').addEventListener('click', (e) => {
    if (e.target === $('#dialog-modal')) closeDialog();
  });

  // Preview controls
  $('#preview-close').addEventListener('click', closePreview);
  $('#preview-prev').addEventListener('click', () => stepPreview(-1));
  $('#preview-next').addEventListener('click', () => stepPreview(1));
  $('#preview-star').addEventListener('click', () => {
    const f = state.files[state.previewIndex];
    if (f) toggleStar(f.key);
  });
  $('#preview-imglink').addEventListener('click', () => {
    const f = state.files[state.previewIndex];
    if (f) openImageLinkDialog(f.key, f.name);
  });
  $('#preview-share').addEventListener('click', () => {
    const f = state.files[state.previewIndex];
    if (f) openShareDialog(f.key, f.name);
  });
  $('#preview-modal').addEventListener('click', (e) => {
    if (e.target === $('#preview-modal') || e.target === $('#preview-stage')) closePreview();
  });

  // Close context menu on outside click
  document.addEventListener('click', closeContextMenu);

  // Sync view when navigating browser history hash
  window.addEventListener('hashchange', () => {
    if (!state.authenticated) return;
    readUrlHash();
    syncNavActive();
    loadFiles();
  });

  // Full-window drag & drop
  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => {
    if (!$('#app-view') || $('#app-view').classList.contains('hidden')) return;
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    dragDepth += 1;
    $('#drop-overlay').classList.remove('hidden');
  });
  window.addEventListener('dragover', (e) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
  });
  window.addEventListener('dragleave', (e) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) $('#drop-overlay').classList.add('hidden');
  });
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    dragDepth = 0;
    $('#drop-overlay').classList.add('hidden');
    if (e.dataTransfer?.files?.length) {
      handleUploadFiles(e.dataTransfer.files);
    }
  });

  // Keyboard shortcuts
  document.addEventListener('keydown', (e) => {
    const inInput = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName);
    if (e.key === 'Escape') {
      closeContextMenu();
      if (!$('#preview-modal').classList.contains('hidden')) closePreview();
      else if (!$('#dialog-modal').classList.contains('hidden')) closeDialog();
      return;
    }
    if (!$('#preview-modal').classList.contains('hidden')) {
      if (e.key === 'ArrowLeft') stepPreview(-1);
      if (e.key === 'ArrowRight') stepPreview(1);
      return;
    }
    if (inInput) return;
    if (e.key === '/') {
      e.preventDefault();
      $('#search-input').focus();
    } else if (e.key === 'Delete' && state.selected.size > 0) {
      confirmDelete(Array.from(state.selected.values()));
    }
  });
}

wireEvents();
bootstrap();
