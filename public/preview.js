// Lumina Drive — Lazy-loaded Rich File Preview Module
// Supports: Markdown, Code/JSON Highlight, CSV/TSV Table, Office (Local & MS Viewer), ZIP Range Explorer

const CDN = {
  marked: 'https://cdn.jsdelivr.net/npm/marked@12.0.2/marked.min.js',
  purify: 'https://cdn.jsdelivr.net/npm/dompurify@3.1.6/dist/purify.min.js',
  hljs: 'https://cdn.jsdelivr.net/gh/highlightjs/cdn-release@11.9.0/build/highlight.min.js',
  mammoth: 'https://cdn.jsdelivr.net/npm/mammoth@1.8.0/mammoth.browser.min.js',
  xlsx: 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js',
  zipjs: 'https://cdn.jsdelivr.net/npm/@zip.js/zip.js@2.7.52/dist/zip.min.js',
};

const OFFICE_EXTS = new Set(['doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx']);
const ZIP_EXTS = new Set(['zip']);
const ARCHIVE_EXTS = new Set(['zip', 'rar', '7z', 'tar', 'gz', 'tgz', 'bz2', 'xz']);
const MAX_TABLE_ROWS = 500;
const MAX_ZIP_FALLBACK_BYTES = 100 * 1024 * 1024;
const MAX_ZIP_INNER_PREVIEW = 5 * 1024 * 1024;

const scriptCache = new Map();
function loadScript(src) {
  if (scriptCache.has(src)) return scriptCache.get(src);
  const p = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.async = true;
    s.crossOrigin = 'anonymous';
    s.onload = () => resolve();
    s.onerror = () => {
      scriptCache.delete(src);
      reject(new Error(`加载组件失败：${src}`));
    };
    document.head.appendChild(s);
  });
  scriptCache.set(src, p);
  return p;
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

function fmtBytes(bytes) {
  if (!bytes) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(u.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : i === 1 ? 1 : 2)} ${u[i]}`;
}

function copyToClipboard(text, toast) {
  const done = () => toast && toast('已复制内容', 'success');
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(done).catch(() => fallback());
  } else {
    fallback();
  }
  function fallback() {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    done();
  }
}

export function canRichPreview(file) {
  const ext = String(file.ext || '').toLowerCase();
  return OFFICE_EXTS.has(ext) || ARCHIVE_EXTS.has(ext) || Boolean(file.canTextPreview);
}

function loadingHtml(msg = '加载预览组件中…') {
  return `<div class="pv-center"><div class="pv-spinner"></div><p>${esc(msg)}</p></div>`;
}

function errorHtml(title, desc, downloadUrl) {
  return `
    <div class="pv-center">
      <h3>${esc(title)}</h3>
      <p>${esc(desc)}</p>
      ${downloadUrl ? `<a class="pv-btn primary" href="${esc(downloadUrl)}" target="_blank" rel="noopener">直接下载</a>` : ''}
    </div>`;
}

function highlightCode(text, ext) {
  if (!window.hljs) return esc(text);
  const langMap = {
    js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'javascript',
    ts: 'typescript', tsx: 'typescript', py: 'python', sh: 'bash', zsh: 'bash',
    yml: 'yaml', h: 'c', hpp: 'cpp', htm: 'html', svg: 'xml', md: 'markdown',
    conf: 'ini', dockerfile: 'dockerfile', gitignore: 'ini',
  };
  const lang = langMap[ext] || ext;
  try {
    if (lang && window.hljs.getLanguage(lang)) {
      return window.hljs.highlight(text, { language: lang }).value;
    }
    return window.hljs.highlightAuto(text).value;
  } catch {
    return esc(text);
  }
}

function renderRowsTable(rows, filter = '') {
  if (!rows || !rows.length) {
    return '<div class="pv-center"><p>表格为空</p></div>';
  }
  const kw = filter.trim().toLowerCase();
  const header = rows[0] || [];
  let dataRows = rows.slice(1);
  if (kw) {
    dataRows = dataRows.filter((r) => r.some((c) => String(c ?? '').toLowerCase().includes(kw)));
  }
  const colCount = Math.max(header.length, ...dataRows.slice(0, 50).map((r) => r.length), 1);
  const shown = dataRows.slice(0, MAX_TABLE_ROWS);
  const thead = `<tr><th class="pv-rn">#</th>${Array.from({ length: colCount }, (_, i) => `<th>${esc(header[i] ?? `Col ${i + 1}`)}</th>`).join('')}</tr>`;
  const tbody = shown.map((r, ri) => (
    `<tr><td class="pv-rn">${ri + 1}</td>${Array.from({ length: colCount }, (_, ci) => {
      const val = r[ci] ?? '';
      return `<td title="${esc(val)}">${esc(val)}</td>`;
    }).join('')}</tr>`
  )).join('');
  return `<div class="pv-table-wrap"><table class="pv-table"><thead>${thead}</thead><tbody>${tbody}</tbody></table></div>`;
}

// ---------------------------------------------------------------------------
// 1. Rich Text / Markdown / JSON / Code / CSV / TSV
// ---------------------------------------------------------------------------
async function renderTextPreview(stage, file, ctx) {
  const ext = String(file.ext || '').toLowerCase();
  const isMd = ext === 'md';
  const isJson = ext === 'json';
  const isTabular = ext === 'csv' || ext === 'tsv';

  stage.innerHTML = `<div class="pv-shell"><div class="pv-body">${loadingHtml('正在读取文件内容…')}</div></div>`;

  let content = '';
  try {
    const data = await ctx.api(`/api/files/text?storageId=${encodeURIComponent(ctx.storageId)}&key=${encodeURIComponent(file.key)}`);
    content = String(data.content ?? '');
  } catch (err) {
    stage.innerHTML = `<div class="pv-shell"><div class="pv-body">${errorHtml('无法读取文本', err.message, ctx.downloadUrl)}</div></div>`;
    return;
  }

  let savedContent = content;
  let mode = isMd ? 'render' : isTabular ? 'table' : isJson ? 'pretty' : 'code';
  let prettyJson = content;
  let jsonValid = false;
  let isDirty = false;
  let isSaving = false;

  function recomputeJson() {
    if (!isJson) return;
    try {
      prettyJson = JSON.stringify(JSON.parse(content), null, 2);
      jsonValid = true;
    } catch {
      prettyJson = content;
      jsonValid = false;
    }
  }
  recomputeJson();
  if (isJson && !jsonValid) mode = 'code';

  let parsedRows = null;
  let filterText = '';

  const tabsHtml = isMd
    ? `<div class="pv-tabs"><button class="pv-tab" data-mode="render">渲染视图</button><button class="pv-tab" data-mode="code">源码</button><button class="pv-tab" data-mode="edit">编辑</button></div>`
    : isTabular
      ? `<div class="pv-tabs"><button class="pv-tab" data-mode="table">表格视图</button><button class="pv-tab" data-mode="code">源码</button><button class="pv-tab" data-mode="edit">编辑</button></div>`
      : isJson && jsonValid
        ? `<div class="pv-tabs"><button class="pv-tab" data-mode="pretty">格式化</button><button class="pv-tab" data-mode="code">原文</button><button class="pv-tab" data-mode="edit">编辑</button></div>`
        : `<div class="pv-tabs"><button class="pv-tab" data-mode="code">查看</button><button class="pv-tab" data-mode="edit">编辑</button></div>`;

  stage.innerHTML = `
    <div class="pv-shell">
      <div class="pv-toolbar">
        ${tabsHtml}
        <div class="pv-tools-right">
          ${isTabular ? `<input class="pv-search" id="pv-tbl-filter" type="search" placeholder="筛选表格内容…" />` : ''}
          <span class="pv-badge hidden warn" id="pv-dirty-badge">未保存</span>
          <span class="pv-badge" id="pv-stat">${fmtBytes(file.size)}</span>
          <button type="button" class="pv-btn hidden" id="pv-save-btn" disabled>保存 (Ctrl+S)</button>
          <button type="button" class="pv-btn" id="pv-copy-btn">复制内容</button>
        </div>
      </div>
      <div class="pv-body" id="pv-body"></div>
    </div>`;

  const body = stage.querySelector('#pv-body');
  const stat = stage.querySelector('#pv-stat');
  const copyBtn = stage.querySelector('#pv-copy-btn');
  const saveBtn = stage.querySelector('#pv-save-btn');
  const dirtyBadge = stage.querySelector('#pv-dirty-badge');
  const filterInput = stage.querySelector('#pv-tbl-filter');

  function syncDirtyUi() {
    isDirty = content !== savedContent;
    dirtyBadge.classList.toggle('hidden', !isDirty);
    saveBtn.classList.toggle('hidden', mode !== 'edit' && !isDirty);
    saveBtn.classList.toggle('dirty', isDirty);
    saveBtn.disabled = !isDirty || isSaving;
    saveBtn.textContent = isSaving ? '保存中…' : '保存 (Ctrl+S)';
  }

  async function saveToCloud() {
    if (!isDirty || isSaving) return;
    isSaving = true;
    syncDirtyUi();
    try {
      const idx = file.key.lastIndexOf('/');
      const prefix = idx === -1 ? '' : file.key.slice(0, idx + 1);
      const mimeMap = {
        md: 'text/markdown; charset=utf-8',
        json: 'application/json; charset=utf-8',
        csv: 'text/csv; charset=utf-8',
        tsv: 'text/tab-separated-values; charset=utf-8',
        html: 'text/html; charset=utf-8',
        css: 'text/css; charset=utf-8',
        xml: 'application/xml; charset=utf-8',
        svg: 'image/svg+xml',
      };
      const contentType = mimeMap[ext] || 'text/plain; charset=utf-8';
      const presign = await ctx.api('/api/files/presign-upload', {
        method: 'POST',
        body: JSON.stringify({
          storageId: ctx.storageId,
          prefix,
          filename: file.name,
          contentType,
          size: new Blob([content]).size,
        }),
      });
      const putResp = await fetch(presign.url, {
        method: 'PUT',
        headers: { 'Content-Type': contentType },
        body: content,
      });
      if (!putResp.ok) throw new Error(`直传保存失败 (${putResp.status})`);
      savedContent = content;
      parsedRows = null;
      recomputeJson();
      ctx.toast && ctx.toast('已保存到云端存储', 'success');
      if (typeof ctx.onSaved === 'function') ctx.onSaved();
    } catch (err) {
      ctx.toast && ctx.toast(`保存失败：${err.message}`, 'error');
    } finally {
      isSaving = false;
      syncDirtyUi();
    }
  }

  saveBtn.addEventListener('click', saveToCloud);

  copyBtn.addEventListener('click', () => {
    const txt = mode === 'pretty' ? prettyJson : content;
    copyToClipboard(txt, ctx.toast);
  });

  async function paint() {
    stage.querySelectorAll('.pv-tab').forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
    if (filterInput) filterInput.style.display = mode === 'table' ? '' : 'none';
    syncDirtyUi();

    if (mode === 'edit') {
      body.innerHTML = `<textarea class="pv-editor" id="pv-editor" spellcheck="false"></textarea>`;
      const ta = body.querySelector('#pv-editor');
      ta.value = content;
      stat.textContent = `${content.split('\n').length} 行 · 编辑模式`;
      ta.focus();
      ta.addEventListener('input', () => {
        content = ta.value;
        parsedRows = null;
        recomputeJson();
        stat.textContent = `${content.split('\n').length} 行 · 编辑模式`;
        syncDirtyUi();
      });
      ta.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
          e.preventDefault();
          e.stopPropagation();
          saveToCloud();
        } else if (e.key === 'Tab') {
          e.preventDefault();
          const start = ta.selectionStart;
          const end = ta.selectionEnd;
          ta.value = ta.value.slice(0, start) + '  ' + ta.value.slice(end);
          ta.selectionStart = ta.selectionEnd = start + 2;
          content = ta.value;
          parsedRows = null;
          recomputeJson();
          syncDirtyUi();
        } else if (e.key === 'Escape') {
          // Avoid closing preview accidentally while editing unsaved text
          if (isDirty) {
            e.stopPropagation();
            ctx.toast && ctx.toast('内容尚未保存，可点击「保存」或再按关闭按钮', 'info');
          }
        }
      });
      return;
    }

    if (mode === 'render') {
      body.innerHTML = loadingHtml('正在渲染 Markdown…');
      try {
        await Promise.all([loadScript(CDN.marked), loadScript(CDN.purify), loadScript(CDN.hljs).catch(() => {})]);
        const rawHtml = window.marked.parse(content, { gfm: true, breaks: true });
        const safeHtml = window.DOMPurify.sanitize(rawHtml);
        body.innerHTML = `<article class="pv-prose">${safeHtml}</article>`;
        if (window.hljs) {
          body.querySelectorAll('pre code').forEach((el) => {
            try { window.hljs.highlightElement(el); } catch {}
          });
        }
        stat.textContent = `${content.split('\n').length} 行 · Markdown`;
      } catch (err) {
        body.innerHTML = `<pre class="pv-code-wrap">${esc(content)}</pre>`;
      }
      return;
    }

    if (mode === 'table') {
      if (!parsedRows) {
        body.innerHTML = loadingHtml('正在解析表格…');
        try {
          await loadScript(CDN.xlsx);
          const wb = window.XLSX.read(content, { type: 'string', FS: ext === 'tsv' ? '\t' : ',' });
          const ws = wb.Sheets[wb.SheetNames[0]];
          parsedRows = window.XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });
        } catch {
          parsedRows = content.split(/\r?\n/).map((line) => line.split(ext === 'tsv' ? '\t' : ','));
        }
      }
      const total = Math.max(0, parsedRows.length - 1);
      stat.textContent = total > MAX_TABLE_ROWS ? `显示前 ${MAX_TABLE_ROWS} / ${total} 行` : `${total} 行`;
      body.innerHTML = renderRowsTable(parsedRows, filterText);
      return;
    }

    // code / pretty
    const textToShow = mode === 'pretty' ? prettyJson : content;
    stat.textContent = `${textToShow.split('\n').length} 行 · ${fmtBytes(file.size)}`;
    if (textToShow.length <= 250 * 1024) {
      loadScript(CDN.hljs).then(() => {
        if (!stage.contains(body)) return;
        const langExt = mode === 'pretty' ? 'json' : ext;
        body.innerHTML = `<pre class="pv-code-wrap">${highlightCode(textToShow, langExt)}</pre>`;
      }).catch(() => {
        body.innerHTML = `<pre class="pv-code-wrap">${esc(textToShow)}</pre>`;
      });
    }
    body.innerHTML = `<pre class="pv-code-wrap">${esc(textToShow)}</pre>`;
  }

  stage.querySelectorAll('.pv-tab').forEach((b) => {
    b.addEventListener('click', () => {
      mode = b.dataset.mode;
      paint();
    });
  });
  if (filterInput) {
    filterInput.addEventListener('input', () => {
      filterText = filterInput.value;
      paint();
    });
  }
  await paint();
}

// ---------------------------------------------------------------------------
// 2. Office Online Reader (Local Privacy Mode + Microsoft Office Online Viewer)
// ---------------------------------------------------------------------------
let activeOoEditor = null;
export function destroyActiveEditors() {
  if (activeOoEditor) {
    try { activeOoEditor.destroyEditor(); } catch {}
    activeOoEditor = null;
  }
}

async function renderOfficePreview(stage, file, ctx) {
  destroyActiveEditors();
  const ext = String(file.ext || '').toLowerCase();
  const supportsLocal = ext === 'docx' || ext === 'xlsx' || ext === 'xls';
  let ooEnabled = false;
  try {
    const oo = await ctx.api('/api/onlyoffice/config');
    ooEnabled = Boolean(oo && oo.enabled);
  } catch {}
  let mode = ooEnabled ? 'onlyoffice' : supportsLocal ? 'local' : 'ms';
  let activeSheet = 0;
  let workbook = null;
  let filterText = '';
  let cachedDocxHtml = null;

  stage.innerHTML = `<div class="pv-shell"><div class="pv-body">${loadingHtml('正在获取文件直链…')}</div></div>`;

  let signedUrl = '';
  try {
    const res = await ctx.api(`/api/files/presign-get?storageId=${encodeURIComponent(ctx.storageId)}&key=${encodeURIComponent(file.key)}`);
    signedUrl = res.url;
  } catch (err) {
    stage.innerHTML = `<div class="pv-shell"><div class="pv-body">${errorHtml('无法获取预览直链', err.message, ctx.downloadUrl)}</div></div>`;
    return;
  }

  const isSheet = ext === 'xlsx' || ext === 'xls';

  stage.innerHTML = `
    <div class="pv-shell">
      <div class="pv-toolbar">
        <div class="pv-tabs">
          ${ooEnabled ? `<button class="pv-tab" data-mode="onlyoffice">在线编辑</button>` : ''}
          ${supportsLocal ? `<button class="pv-tab" data-mode="local">隐私本地</button>` : ''}
          <button class="pv-tab" data-mode="ms">微软高清</button>
        </div>
        <div class="pv-tools-right">
          ${isSheet ? `<input class="pv-search" id="pv-sheet-filter" type="search" placeholder="筛选当前工作表…" />` : ''}
          <span class="pv-badge" id="pv-office-stat">${esc(ext.toUpperCase())} · ${fmtBytes(file.size)}</span>
        </div>
      </div>
      <div class="pv-note hidden" id="pv-ms-note">提示：微软高清预览会将此文件的临时预签名链接发送至 Microsoft Office Online 服务器进行排版渲染；如含隐私内容，请改用「隐私本地」或直接下载。</div>
      <div class="pv-body" id="pv-body"></div>
      <div class="pv-sheet-tabs hidden" id="pv-sheet-tabs"></div>
    </div>`;

  const body = stage.querySelector('#pv-body');
  const note = stage.querySelector('#pv-ms-note');
  const sheetTabs = stage.querySelector('#pv-sheet-tabs');
  const filterInput = stage.querySelector('#pv-sheet-filter');
  const stat = stage.querySelector('#pv-office-stat');

  function paintSheet() {
    if (!workbook) return;
    const name = workbook.SheetNames[activeSheet] || workbook.SheetNames[0];
    const ws = workbook.Sheets[name];
    const rows = window.XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });
    const total = Math.max(0, rows.length - 1);
    stat.textContent = `${name} · ${total > MAX_TABLE_ROWS ? `前 ${MAX_TABLE_ROWS}/${total} 行` : `${total} 行`}`;
    body.innerHTML = renderRowsTable(rows, filterText);
    sheetTabs.innerHTML = workbook.SheetNames.map((n, i) => (
      `<button class="pv-tab ${i === activeSheet ? 'active' : ''}" data-sheet="${i}">${esc(n)}</button>`
    )).join('');
    sheetTabs.querySelectorAll('[data-sheet]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeSheet = Number(btn.dataset.sheet);
        filterText = '';
        if (filterInput) filterInput.value = '';
        paintSheet();
      });
    });
    sheetTabs.classList.remove('hidden');
  }

  async function paint() {
    destroyActiveEditors();
    stage.querySelectorAll('.pv-tabs .pv-tab').forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
    note.classList.toggle('hidden', mode !== 'ms');
    sheetTabs.classList.add('hidden');
    if (filterInput) filterInput.style.display = isSheet && mode === 'local' ? '' : 'none';

    if (mode === 'onlyoffice') {
      body.innerHTML = loadingHtml('正在连接 ONLYOFFICE 编辑器…');
      try {
        const res = await ctx.api('/api/onlyoffice/editor-config', {
          method: 'POST',
          body: JSON.stringify({ storageId: ctx.storageId, key: file.key }),
        });
        await loadScript(res.apiJsUrl);
        if (!window.DocsAPI || !window.DocsAPI.DocEditor) {
          throw new Error('ONLYOFFICE DocsAPI 未加载成功');
        }
        const mountId = `oo-editor-${Date.now()}`;
        body.innerHTML = `<div id="${mountId}" style="width:100%;height:100%;"></div>`;
        activeOoEditor = new window.DocsAPI.DocEditor(mountId, res.config);
        stat.textContent = `ONLYOFFICE · 保存后自动写回 S3`;
      } catch (err) {
        body.innerHTML = `
          <div class="pv-center">
            <h3>无法启动 ONLYOFFICE 编辑器</h3>
            <p>${esc(err.message)}。请检查设置中的 ONLYOFFICE 地址、HTTPS 与 JWT Secret。</p>
            <div style="display:flex;gap:10px;flex-wrap:wrap;justify-content:center;">
              ${supportsLocal ? `<button type="button" class="pv-btn primary" id="pv-oo-local">改用隐私本地预览</button>` : ''}
              <a class="pv-btn" href="${esc(ctx.downloadUrl)}" target="_blank" rel="noopener">直接下载</a>
            </div>
          </div>`;
        const lb = body.querySelector('#pv-oo-local');
        if (lb) lb.addEventListener('click', () => { mode = 'local'; paint(); });
      }
      return;
    }

    if (mode === 'ms') {
      if (!supportsLocal) {
        // Explicit consent before sending URL to Microsoft for doc/ppt/pptx
        body.innerHTML = `
          <div class="pv-center">
            <h3>${esc(ext.toUpperCase())} 文档在线阅读</h3>
            <p>该格式暂不支持纯浏览器本地解析。点击下方按钮将通过 Microsoft Office Online Viewer 高清渲染（微软服务器会临时读取此文件的预签名直链）。</p>
            <div style="display:flex;gap:10px;flex-wrap:wrap;justify-content:center;">
              <button type="button" class="pv-btn primary" id="pv-open-ms-btn">使用微软高清预览</button>
              <a class="pv-btn" href="${esc(ctx.downloadUrl)}" target="_blank" rel="noopener">直接下载</a>
            </div>
          </div>`;
        body.querySelector('#pv-open-ms-btn').addEventListener('click', () => {
          const viewer = `https://view.officeapps.live.com/op/embed.aspx?src=${encodeURIComponent(signedUrl)}`;
          body.innerHTML = `<iframe class="pv-iframe" src="${esc(viewer)}" allowfullscreen></iframe>`;
        });
        return;
      }
      const viewer = `https://view.officeapps.live.com/op/embed.aspx?src=${encodeURIComponent(signedUrl)}`;
      body.innerHTML = `<iframe class="pv-iframe" src="${esc(viewer)}" allowfullscreen></iframe>`;
      stat.textContent = `Microsoft Viewer · ${fmtBytes(file.size)}`;
      return;
    }

    // Local Privacy Mode
    if (ext === 'docx') {
      if (cachedDocxHtml !== null) {
        body.innerHTML = `<article class="pv-prose">${cachedDocxHtml}</article>`;
        return;
      }
      body.innerHTML = loadingHtml('正在本地解析 Word 文档（数据不经过第三方）…');
      try {
        await Promise.all([loadScript(CDN.mammoth), loadScript(CDN.purify)]);
        const resp = await fetch(signedUrl);
        if (!resp.ok) throw new Error(`读取文件失败 (${resp.status})`);
        const buf = await resp.arrayBuffer();
        const result = await window.mammoth.convertToHtml({ arrayBuffer: buf });
        cachedDocxHtml = window.DOMPurify.sanitize(result.value || '<p>文档为空</p>');
        body.innerHTML = `<article class="pv-prose">${cachedDocxHtml}</article>`;
        stat.textContent = `本地渲染 · ${fmtBytes(file.size)}`;
      } catch (err) {
        body.innerHTML = `
          <div class="pv-center">
            <h3>本地解析失败</h3>
            <p>${esc(err.message)}。你可以切换到「微软高清」模式或直接下载查看。</p>
            <button type="button" class="pv-btn primary" id="pv-switch-ms">切换微软高清预览</button>
          </div>`;
        body.querySelector('#pv-switch-ms').addEventListener('click', () => {
          mode = 'ms';
          paint();
        });
      }
      return;
    }

    if (isSheet) {
      if (workbook) {
        paintSheet();
        return;
      }
      body.innerHTML = loadingHtml('正在本地解析电子表格（数据不经过第三方）…');
      try {
        await loadScript(CDN.xlsx);
        const resp = await fetch(signedUrl);
        if (!resp.ok) throw new Error(`读取文件失败 (${resp.status})`);
        const buf = await resp.arrayBuffer();
        workbook = window.XLSX.read(buf, { type: 'array' });
        paintSheet();
      } catch (err) {
        body.innerHTML = `
          <div class="pv-center">
            <h3>本地解析失败</h3>
            <p>${esc(err.message)}。你可以切换到「微软高清」模式或直接下载查看。</p>
            <button type="button" class="pv-btn primary" id="pv-switch-ms">切换微软高清预览</button>
          </div>`;
        body.querySelector('#pv-switch-ms').addEventListener('click', () => {
          mode = 'ms';
          paint();
        });
      }
    }
  }

  stage.querySelectorAll('.pv-tabs .pv-tab').forEach((b) => {
    b.addEventListener('click', () => {
      mode = b.dataset.mode;
      paint();
    });
  });
  if (filterInput) {
    filterInput.addEventListener('input', () => {
      filterText = filterInput.value;
      paintSheet();
    });
  }
  await paint();
}

// ---------------------------------------------------------------------------
// 3. ZIP Range Explorer (reads Central Directory only, extracts single files)
// ---------------------------------------------------------------------------
const FOLDER_SVG = `<svg viewBox="0 0 24 24" fill="currentColor" opacity="0.78"><path d="M3 6a2 2 0 0 1 2-2h4.2l2 2H19a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6Z"/></svg>`;
const FILE_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6"/></svg>`;

function getZipInnerKind(name) {
  const ext = (name.split('.').pop() || '').toLowerCase();
  if (['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'avif', 'svg'].includes(ext)) return 'image';
  if (['txt', 'md', 'json', 'xml', 'yaml', 'yml', 'csv', 'tsv', 'js', 'ts', 'py', 'go', 'rs', 'java', 'c', 'cpp', 'h', 'css', 'html', 'sh', 'sql', 'ini', 'conf', 'log', 'toml'].includes(ext)) return 'text';
  if (ext === 'pdf') return 'pdf';
  return '';
}

async function renderZipPreview(stage, file, ctx) {
  stage.innerHTML = `<div class="pv-shell"><div class="pv-body">${loadingHtml('正在加载 ZIP 浏览器…')}</div></div>`;

  let signedUrl = '';
  try {
    const [res] = await Promise.all([
      ctx.api(`/api/files/presign-get?storageId=${encodeURIComponent(ctx.storageId)}&key=${encodeURIComponent(file.key)}`),
      loadScript(CDN.zipjs),
    ]);
    signedUrl = res.url;
  } catch (err) {
    stage.innerHTML = `<div class="pv-shell"><div class="pv-body">${errorHtml('无法打开压缩包', err.message, ctx.downloadUrl)}</div></div>`;
    return;
  }

  let reader = null;
  let entries = [];
  let filterText = '';
  let usedMode = 'range';

  async function openWithRange() {
    usedMode = 'range';
    reader = new window.zip.ZipReader(new window.zip.HttpRangeReader(signedUrl, { useXHR: false }));
    entries = await reader.getEntries();
  }

  async function openWithBlob() {
    usedMode = 'blob';
    const resp = await fetch(signedUrl);
    if (!resp.ok) throw new Error(`下载压缩包失败 (${resp.status})`);
    const blob = await resp.blob();
    reader = new window.zip.ZipReader(new window.zip.BlobReader(blob));
    entries = await reader.getEntries();
  }

  stage.innerHTML = `
    <div class="pv-shell">
      <div class="pv-toolbar">
        <div class="pv-tools-right">
          <button type="button" class="pv-btn hidden" id="pv-zip-back">← 返回列表</button>
          <span class="pv-badge" id="pv-zip-stat">正在按需读取目录…</span>
        </div>
        <div class="pv-tools-right">
          <input class="pv-search" id="pv-zip-filter" type="search" placeholder="搜索压缩包内文件…" />
          ${typeof ctx.onExtract === 'function' ? `<button type="button" class="pv-btn primary" id="pv-cloud-extract">云端解压</button>` : ''}
        </div>
      </div>
      <div class="pv-body" id="pv-body">${loadingHtml('正在通过 Range 请求读取 ZIP 目录（不下载整包）…')}</div>
    </div>`;

  const body = stage.querySelector('#pv-body');
  const stat = stage.querySelector('#pv-zip-stat');
  const filterInput = stage.querySelector('#pv-zip-filter');
  const backBtn = stage.querySelector('#pv-zip-back');
  const extractBtn = stage.querySelector('#pv-cloud-extract');
  if (extractBtn && typeof ctx.onExtract === 'function') {
    extractBtn.addEventListener('click', () => ctx.onExtract(file));
  }

  function paintList() {
    backBtn.classList.add('hidden');
    filterInput.style.display = '';
    const kw = filterText.trim().toLowerCase();
    const fileEntries = entries.filter((e) => !e.directory);
    const totalUncomp = fileEntries.reduce((s, e) => s + (e.uncompressedSize || 0), 0);
    const modeTag = usedMode === 'range' ? 'Range 按需' : '本地整包';
    stat.textContent = `${fileEntries.length} 个文件 · 解压后 ${fmtBytes(totalUncomp)} · ${modeTag}`;

    const list = kw ? entries.filter((e) => e.filename.toLowerCase().includes(kw)) : entries;
    const shown = list.slice(0, 600);

    const head = `<div class="pv-zip-row head"><div>文件路径</div><div class="pv-zip-num">原始大小</div><div class="pv-zip-num pv-zip-ratio">压缩比</div><div style="text-align:right;">操作</div></div>`;
    const rowsHtml = shown.map((e, idx) => {
      const realIdx = entries.indexOf(e);
      if (e.directory) {
        return `<div class="pv-zip-row"><div class="pv-zip-name pv-zip-dir">${FOLDER_SVG}<span title="${esc(e.filename)}">${esc(e.filename)}</span></div><div class="pv-zip-num">—</div><div class="pv-zip-num pv-zip-ratio">—</div><div class="pv-zip-acts"></div></div>`;
      }
      const ratio = e.uncompressedSize > 0 ? `${Math.round((1 - (e.compressedSize / e.uncompressedSize)) * 100)}%` : '0%';
      const kind = getZipInnerKind(e.filename);
      const canPrev = Boolean(kind) && (e.uncompressedSize || 0) <= MAX_ZIP_INNER_PREVIEW;
      return `
        <div class="pv-zip-row">
          <div class="pv-zip-name">${FILE_SVG}<span title="${esc(e.filename)}">${esc(e.filename)}</span></div>
          <div class="pv-zip-num">${fmtBytes(e.uncompressedSize)}</div>
          <div class="pv-zip-num pv-zip-ratio">${e.encrypted ? '加密' : ratio}</div>
          <div class="pv-zip-acts">
            ${canPrev && !e.encrypted ? `<button type="button" class="pv-btn" data-zip-prev="${realIdx}">预览</button>` : ''}
            ${!e.encrypted ? `<button type="button" class="pv-btn" data-zip-dl="${realIdx}">下载</button>` : '<span class="pv-badge">需密码</span>'}
          </div>
        </div>`;
    }).join('');

    const moreNote = list.length > 600 ? `<div style="padding:12px 16px;font-size:12px;color:var(--text-muted);text-align:center;">已显示前 600 / ${list.length} 项，请使用搜索框缩小范围</div>` : '';
    body.innerHTML = `<div class="pv-zip-list">${head}${rowsHtml || '<div class="pv-center"><p>没有匹配的条目</p></div>'}${moreNote}</div>`;

    body.querySelectorAll('[data-zip-dl]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const entry = entries[Number(btn.dataset.zipDl)];
        if (!entry) return;
        btn.disabled = true;
        btn.textContent = '提取中…';
        try {
          const blob = await entry.getData(new window.zip.BlobWriter());
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = entry.filename.split('/').pop() || 'file';
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 4000);
        } catch (err) {
          ctx.toast && ctx.toast(`提取失败：${err.message}`, 'error');
        } finally {
          btn.disabled = false;
          btn.textContent = '下载';
        }
      });
    });

    body.querySelectorAll('[data-zip-prev]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const entry = entries[Number(btn.dataset.zipPrev)];
        if (!entry) return;
        const kind = getZipInnerKind(entry.filename);
        const ext = (entry.filename.split('.').pop() || '').toLowerCase();
        backBtn.classList.remove('hidden');
        filterInput.style.display = 'none';
        stat.textContent = `${entry.filename} · ${fmtBytes(entry.uncompressedSize)}`;
        body.innerHTML = loadingHtml('正在按需提取此文件…');
        try {
          if (kind === 'text') {
            const text = await entry.getData(new window.zip.TextWriter());
            if (ext === 'md') {
              await Promise.all([loadScript(CDN.marked), loadScript(CDN.purify)]);
              body.innerHTML = `<article class="pv-prose">${window.DOMPurify.sanitize(window.marked.parse(text, { gfm: true, breaks: true }))}</article>`;
            } else {
              body.innerHTML = `<pre class="pv-code-wrap">${esc(text)}</pre>`;
              loadScript(CDN.hljs).then(() => {
                if (stage.contains(body)) body.innerHTML = `<pre class="pv-code-wrap">${highlightCode(text, ext)}</pre>`;
              }).catch(() => {});
            }
          } else {
            const mime = kind === 'pdf' ? 'application/pdf' : `image/${ext === 'jpg' ? 'jpeg' : ext === 'svg' ? 'svg+xml' : ext}`;
            const blob = await entry.getData(new window.zip.BlobWriter(mime));
            const objUrl = URL.createObjectURL(blob);
            if (kind === 'pdf') {
              body.innerHTML = `<iframe class="pv-iframe" src="${objUrl}"></iframe>`;
            } else {
              body.innerHTML = `<div style="display:flex;height:100%;align-items:center;justify-content:center;"><img class="pv-zip-inner-img" src="${objUrl}" alt="${esc(entry.filename)}" /></div>`;
            }
          }
        } catch (err) {
          body.innerHTML = errorHtml('无法提取预览', err.message);
        }
      });
    });
  }

  backBtn.addEventListener('click', paintList);
  filterInput.addEventListener('input', () => {
    filterText = filterInput.value;
    paintList();
  });

  try {
    await openWithRange();
    paintList();
  } catch (err) {
    const canFallback = file.size <= MAX_ZIP_FALLBACK_BYTES;
    stat.textContent = 'Range 读取受限';
    body.innerHTML = `
      <div class="pv-center">
        <h3>无法按需读取压缩包目录</h3>
        <p>${esc(err.message || '当前存储桶未开放 Content-Range / Accept-Ranges 跨域响应头')}。${canFallback ? '你可以点击下方按钮整包加载到浏览器内存查看目录。' : '文件超过 100MB，建议直接下载解压。'}</p>
        <div style="display:flex;gap:10px;flex-wrap:wrap;justify-content:center;">
          ${canFallback ? `<button type="button" class="pv-btn primary" id="pv-zip-fallback">整包加载目录 (${fmtBytes(file.size)})</button>` : ''}
          <a class="pv-btn" href="${esc(ctx.downloadUrl)}" target="_blank" rel="noopener">直接下载</a>
        </div>
      </div>`;
    const fb = body.querySelector('#pv-zip-fallback');
    if (fb) {
      fb.addEventListener('click', async () => {
        body.innerHTML = loadingHtml(`正在下载压缩包 (${fmtBytes(file.size)})…`);
        try {
          await openWithBlob();
          paintList();
        } catch (e2) {
          body.innerHTML = errorHtml('加载失败', e2.message, ctx.downloadUrl);
        }
      });
    }
  }
}

export async function renderRichPreview(stage, file, ctx) {
  const ext = String(file.ext || '').toLowerCase();
  if (OFFICE_EXTS.has(ext)) {
    return renderOfficePreview(stage, file, ctx);
  }
  if (ZIP_EXTS.has(ext)) {
    return renderZipPreview(stage, file, ctx);
  }
  if (ARCHIVE_EXTS.has(ext)) {
    stage.innerHTML = `
      <div class="pv-shell">
        <div class="pv-toolbar">
          <span class="pv-badge">${esc(ext.toUpperCase())} 压缩包 · ${fmtBytes(file.size)}</span>
          <div class="pv-tools-right">
            ${typeof ctx.onExtract === 'function' ? `<button type="button" class="pv-btn primary" id="pv-arc-extract">云端解压到网盘</button>` : ''}
          </div>
        </div>
        <div class="pv-body">
          <div class="pv-center">
            <h3>${esc(file.name)}</h3>
            <p>浏览器暂不支持直接在线浏览 .${esc(ext)} 内部目录。你可以将其交由在线 VPS 节点完成云端解压并自动上传回网盘，或直接下载。</p>
            <div style="display:flex;gap:10px;flex-wrap:wrap;justify-content:center;">
              ${typeof ctx.onExtract === 'function' ? `<button type="button" class="pv-btn primary" id="pv-arc-extract-2">交给 VPS 云端解压</button>` : ''}
              <a class="pv-btn" href="${esc(ctx.downloadUrl)}" target="_blank" rel="noopener">直接下载</a>
            </div>
          </div>
        </div>
      </div>`;
    ['#pv-arc-extract', '#pv-arc-extract-2'].forEach((sel) => {
      const btn = stage.querySelector(sel);
      if (btn) btn.addEventListener('click', () => ctx.onExtract(file));
    });
    return;
  }
  return renderTextPreview(stage, file, ctx);
}
