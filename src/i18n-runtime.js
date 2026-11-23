'use strict';

const fs = require('fs');
const path = require('path');
const { app, BrowserWindow, Menu, dialog, ipcMain } = require('electron');

let shellDict = { exact: {}, regex: [] };
try {
  shellDict = require('./shell-zh-cn.json');
} catch (err) {
  console.error('[agy-i18n] Failed to load shell-zh-cn.json:', err);
}

const regexRules = (shellDict.regex || []).map((item) => ({
  re: new RegExp(item.pattern),
  replace: item.replace,
}));

let configLoaded = false;
let state = {
  locale: 'zh-CN',
  showFloatingToggle: true,
};

let menuRefreshFn = null;
let trayRefreshFn = null;
let ipcRegistered = false;
const subscribedWebContents = new Set();
const pendingCollections = new Map();
const pendingDeepScans = new Map();

function getConfigPath() {
  return path.join(app.getPath('userData'), 'i18n-config.json');
}

function loadConfig() {
  if (configLoaded) {
    return;
  }
  configLoaded = true;
  try {
    const filePath = getConfigPath();
    if (fs.existsSync(filePath)) {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (parsed && (parsed.locale === 'zh-CN' || parsed.locale === 'en')) {
        state.locale = parsed.locale;
      }
      if (parsed && typeof parsed.showFloatingToggle === 'boolean') {
        state.showFloatingToggle = parsed.showFloatingToggle;
      }
    } else {
      saveConfig();
    }
  } catch (err) {
    console.warn('[agy-i18n] Failed to read i18n-config.json:', err);
  }
}

function saveConfig() {
  try {
    const filePath = getConfigPath();
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(state, null, 2), 'utf8');
  } catch (err) {
    console.warn('[agy-i18n] Failed to write i18n-config.json:', err);
  }
}

function getLocale() {
  loadConfig();
  return state.locale;
}

function isChinese() {
  return getLocale() === 'zh-CN';
}

function getShowFloatingToggle() {
  loadConfig();
  return state.showFloatingToggle;
}

function getStatePayload() {
  loadConfig();
  return {
    locale: state.locale,
    showFloatingToggle: state.showFloatingToggle,
  };
}

function broadcastState() {
  const payload = getStatePayload();
  for (const wc of Array.from(subscribedWebContents)) {
    try {
      if (wc && !wc.isDestroyed()) {
        wc.send('agy-i18n:state-changed', payload);
      } else {
        subscribedWebContents.delete(wc);
      }
    } catch {
      subscribedWebContents.delete(wc);
    }
  }
}

function refreshShellSurfaces() {
  try {
    if (typeof menuRefreshFn === 'function') {
      menuRefreshFn();
    }
  } catch (err) {
    console.error('[agy-i18n] Failed to refresh menu:', err);
  }
  try {
    if (typeof trayRefreshFn === 'function') {
      trayRefreshFn();
    }
  } catch (err) {
    console.error('[agy-i18n] Failed to refresh tray:', err);
  }
}

function setLocale(nextLocale) {
  loadConfig();
  const normalized = nextLocale === 'en' ? 'en' : 'zh-CN';
  if (state.locale === normalized) {
    return getStatePayload();
  }
  state.locale = normalized;
  saveConfig();
  refreshShellSurfaces();
  broadcastState();
  return getStatePayload();
}

function toggleLocale() {
  return setLocale(isChinese() ? 'en' : 'zh-CN');
}

function setShowFloatingToggle(visible) {
  loadConfig();
  const next = Boolean(visible);
  if (state.showFloatingToggle === next) {
    return getStatePayload();
  }
  state.showFloatingToggle = next;
  saveConfig();
  refreshShellSurfaces();
  broadcastState();
  return getStatePayload();
}

function toggleFloatingToggle() {
  return setShowFloatingToggle(!getShowFloatingToggle());
}

function tShell(text) {
  if (typeof text !== 'string' || !text) {
    return text;
  }
  if (!isChinese()) {
    return text;
  }
  const exact = shellDict.exact && shellDict.exact[text];
  if (typeof exact === 'string') {
    return exact;
  }
  const trimmed = text.trim();
  if (trimmed && shellDict.exact && typeof shellDict.exact[trimmed] === 'string') {
    return text.replace(trimmed, shellDict.exact[trimmed]);
  }
  for (const rule of regexRules) {
    if (rule.re.test(trimmed)) {
      const translated = trimmed.replace(rule.re, rule.replace);
      return text === trimmed ? translated : text.replace(trimmed, translated);
    }
  }
  return text;
}

function translateContextLabel(label) {
  return tShell(label);
}

function registerMenuRefresh(fn) {
  menuRefreshFn = fn;
}

function registerTrayRefresh(fn) {
  trayRefreshFn = fn;
}

function trackWebContents(wc) {
  if (!wc || wc.isDestroyed() || subscribedWebContents.has(wc)) {
    return;
  }
  subscribedWebContents.add(wc);
  wc.once('destroyed', () => {
    subscribedWebContents.delete(wc);
  });
}

async function collectUntranslatedFromRenderers() {
  const live = Array.from(subscribedWebContents).filter((wc) => wc && !wc.isDestroyed());
  if (live.length === 0) {
    return [];
  }
  const requestId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const collected = new Set();

  return new Promise((resolve) => {
    let remaining = live.length;
    const finish = () => {
      pendingCollections.delete(requestId);
      resolve(Array.from(collected).sort((a, b) => a.localeCompare(b)));
    };
    const timer = setTimeout(finish, 450);

    pendingCollections.set(requestId, (items) => {
      if (Array.isArray(items)) {
        for (const item of items) {
          if (typeof item === 'string' && item.trim()) {
            collected.add(item.trim());
          }
        }
      }
      remaining -= 1;
      if (remaining <= 0) {
        clearTimeout(timer);
        finish();
      }
    });

    for (const wc of live) {
      try {
        wc.send('agy-i18n:collect-untranslated', requestId);
      } catch {
        remaining -= 1;
      }
    }
    if (remaining <= 0) {
      clearTimeout(timer);
      finish();
    }
  });
}

async function exportUntranslatedStrings(parentWin) {
  const items = await collectUntranslatedFromRenderers();
  const win = parentWin && !parentWin.isDestroyed?.() ? parentWin : BrowserWindow.getFocusedWindow();

  if (items.length === 0) {
    await dialog.showMessageBox(
      win || undefined,
      {
        type: 'info',
        title: isChinese() ? '未翻译词条采集' : 'Untranslated Strings Collector',
        message: isChinese()
          ? '当前已打开界面中未发现需要补充的英文 UI 词条。'
          : 'No untranslated UI strings were captured in open windows.',
        detail: isChinese()
          ? '你可以先切换几个界面或打开设置弹窗，再点击“导出未翻译词条”。'
          : 'Try opening Settings or other panels first, then export again.',
        buttons: [isChinese() ? '确定' : 'OK'],
      }
    );
    return null;
  }

  const templateObj = {};
  for (const text of items) {
    templateObj[text] = '';
  }

  const defaultDir = app.getPath('desktop') || app.getPath('documents');
  const saveResult = await dialog.showSaveDialog(win || undefined, {
    title: isChinese() ? '导出未翻译词条 JSON' : 'Export Untranslated UI Strings',
    defaultPath: path.join(defaultDir, 'antigravity-untranslated-ui.json'),
    filters: [{ name: 'JSON', extensions: ['json'] }],
  });

  if (saveResult.canceled || !saveResult.filePath) {
    return null;
  }

  fs.writeFileSync(saveResult.filePath, JSON.stringify(templateObj, null, 2), 'utf8');
  await dialog.showMessageBox(win || undefined, {
    type: 'info',
    title: isChinese() ? '导出成功' : 'Export Complete',
    message: isChinese()
      ? `已导出 ${items.length} 条待翻译词条。`
      : `Exported ${items.length} candidate UI strings.`,
    detail: saveResult.filePath,
    buttons: [isChinese() ? '确定' : 'OK'],
  });
  return saveResult.filePath;
}

async function deepScanFromRenderers() {
  const live = Array.from(subscribedWebContents).filter((wc) => wc && !wc.isDestroyed());
  if (live.length === 0) {
    return { items: [], scriptCount: 0 };
  }
  const requestId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const collected = new Set();
  let totalScripts = 0;

  return new Promise((resolve) => {
    let remaining = live.length;
    const finish = () => {
      pendingDeepScans.delete(requestId);
      resolve({
        items: Array.from(collected).sort((a, b) => a.localeCompare(b)),
        scriptCount: totalScripts,
      });
    };
    const timer = setTimeout(finish, 8000);

    pendingDeepScans.set(requestId, (payload) => {
      const items = payload && Array.isArray(payload.items) ? payload.items : [];
      for (const item of items) {
        if (typeof item === 'string' && item.trim()) {
          collected.add(item.trim());
        }
      }
      if (payload && typeof payload.scriptCount === 'number') {
        totalScripts = Math.max(totalScripts, payload.scriptCount);
      }
      remaining -= 1;
      if (remaining <= 0) {
        clearTimeout(timer);
        finish();
      }
    });

    for (const wc of live) {
      try {
        wc.send('agy-i18n:deep-scan-scripts', requestId);
      } catch {
        remaining -= 1;
      }
    }
    if (remaining <= 0) {
      clearTimeout(timer);
      finish();
    }
  });
}

async function exportDeepScanStrings(parentWin) {
  const { items, scriptCount } = await deepScanFromRenderers();
  const win = parentWin && !parentWin.isDestroyed?.() ? parentWin : BrowserWindow.getFocusedWindow();

  if (items.length === 0) {
    await dialog.showMessageBox(
      win || undefined,
      {
        type: 'info',
        title: isChinese() ? '深度脚本扫描' : 'Deep Script Scan',
        message: isChinese()
          ? `已扫描 ${scriptCount} 个前端脚本，未发现可补充的未翻译 UI 词条。`
          : `Scanned ${scriptCount} scripts; no additional untranslated UI strings found.`,
        buttons: [isChinese() ? '确定' : 'OK'],
      }
    );
    return null;
  }

  const templateObj = {};
  for (const text of items) {
    templateObj[text] = '';
  }

  const defaultDir = app.getPath('desktop') || app.getPath('documents');
  const saveResult = await dialog.showSaveDialog(win || undefined, {
    title: isChinese() ? '导出深度扫描词条 JSON' : 'Export Deep-Scanned UI Strings',
    defaultPath: path.join(defaultDir, 'antigravity-deep-scan-untranslated.json'),
    filters: [{ name: 'JSON', extensions: ['json'] }],
  });

  if (saveResult.canceled || !saveResult.filePath) {
    return null;
  }

  fs.writeFileSync(saveResult.filePath, JSON.stringify(templateObj, null, 2), 'utf8');
  await dialog.showMessageBox(win || undefined, {
    type: 'info',
    title: isChinese() ? '深度扫描导出成功' : 'Deep Scan Export Complete',
    message: isChinese()
      ? `已扫描 ${scriptCount} 个前端脚本，共导出 ${items.length} 条待翻译词条。`
      : `Scanned ${scriptCount} scripts and exported ${items.length} candidate UI strings.`,
    detail: saveResult.filePath,
    buttons: [isChinese() ? '确定' : 'OK'],
  });
  return saveResult.filePath;
}

function showPillContextMenu(sender) {
  const win = BrowserWindow.fromWebContents(sender) || BrowserWindow.getFocusedWindow();
  const zh = isChinese();
  const menu = Menu.buildFromTemplate([
    {
      label: zh ? '切换为 English（英文）' : '切换为简体中文',
      click: () => toggleLocale(),
    },
    { type: 'separator' },
    {
      label: zh ? '导出未翻译词条...' : 'Export Untranslated UI Strings...',
      click: () => {
        void exportUntranslatedStrings(win);
      },
    },
    {
      label: zh ? '深度扫描前端脚本提取全部未译词条...' : 'Deep Scan Loaded Scripts for All UI Strings...',
      click: () => {
        void exportDeepScanStrings(win);
      },
    },
    {
      label: zh ? '隐藏顶部语言切换按钮（快捷键 Alt+Shift+L 切换）' : 'Hide Floating Language Toggle (Alt+Shift+L)',
      click: () => setShowFloatingToggle(false),
    },
  ]);
  menu.popup({ window: win || undefined });
}

function registerIpcHandlers() {
  if (ipcRegistered) {
    return;
  }
  ipcRegistered = true;
  loadConfig();
  console.log(`[agy-i18n] Runtime IPC registered (locale=${state.locale}, floatingToggle=${state.showFloatingToggle})`);

  ipcMain.handle('agy-i18n:get-state', (event) => {
    trackWebContents(event?.sender);
    return getStatePayload();
  });

  ipcMain.handle('agy-i18n:set-locale', (_event, locale) => {
    return setLocale(locale);
  });

  ipcMain.handle('agy-i18n:toggle-locale', () => {
    return toggleLocale();
  });

  ipcMain.handle('agy-i18n:set-show-floating-toggle', (_event, visible) => {
    return setShowFloatingToggle(visible);
  });

  ipcMain.handle('agy-i18n:show-pill-menu', (event) => {
    showPillContextMenu(event?.sender);
  });

  ipcMain.on('agy-i18n:untranslated-reply', (_event, payload) => {
    if (!payload || typeof payload.requestId !== 'string') {
      return;
    }
    const cb = pendingCollections.get(payload.requestId);
    if (cb) {
      cb(payload.items);
    }
  });

  ipcMain.on('agy-i18n:deep-scan-reply', (_event, payload) => {
    if (!payload || typeof payload.requestId !== 'string') {
      return;
    }
    const cb = pendingDeepScans.get(payload.requestId);
    if (cb) {
      cb(payload);
    }
  });
}

module.exports = {
  getLocale,
  isChinese,
  setLocale,
  toggleLocale,
  getShowFloatingToggle,
  setShowFloatingToggle,
  toggleFloatingToggle,
  getStatePayload,
  tShell,
  translateContextLabel,
  registerMenuRefresh,
  registerTrayRefresh,
  registerIpcHandlers,
  exportUntranslatedStrings,
  exportDeepScanStrings,
};
