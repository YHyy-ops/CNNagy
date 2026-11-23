'use strict';

/**
 * Version-independent Electron main-process bootstrapper for Antigravity zh-CN.
 *
 * Instead of fragile source-level patches against Antigravity's main/menu/tray/
 * updater/ipcHandlers/keybindings files, this entry point hooks stable public
 * Electron APIs before loading Antigravity's original main script.
 */

const path = require('path');
const Module = require('module');
const realElectron = require('electron');
const runtime = require('./runtime');

const RealMenu = realElectron.Menu;
const RealTray = realElectron.Tray;
const RealDialog = realElectron.dialog;
const RealApp = realElectron.app;

let rawAppMenu = null;
let activeTray = null;
let rawTrayMenu = null;
let hooksInstalled = false;

function cloneMenuItemsToTemplate(menuInstance, { localize }) {
  if (!menuInstance || !Array.isArray(menuInstance.items)) {
    return [];
  }
  const result = [];
  for (const item of menuInstance.items) {
    if (!item) {
      continue;
    }
    if (item.type === 'separator') {
      result.push({ type: 'separator' });
      continue;
    }

    const origLabel = typeof item.label === 'string' ? item.label : '';
    const displayLabel = localize && origLabel ? runtime.tShell(origLabel) : origLabel;
    const entry = {
      label: displayLabel,
      type: item.type || 'normal',
      enabled: item.enabled !== false,
      visible: item.visible !== false,
    };

    if (item.id) {
      entry.id = item.id;
    }
    if (item.accelerator) {
      entry.accelerator = item.accelerator;
    }
    if (item.acceleratorWorksWhenHidden !== undefined) {
      entry.acceleratorWorksWhenHidden = item.acceleratorWorksWhenHidden;
    }
    if (entry.type === 'checkbox' || entry.type === 'radio') {
      entry.checked = Boolean(item.checked);
    }

    if (item.submenu && Array.isArray(item.submenu.items)) {
      entry.type = 'submenu';
      entry.submenu = cloneMenuItemsToTemplate(item.submenu, { localize });
    } else if (item.role) {
      entry.role = item.role;
    } else if (typeof item.click === 'function') {
      entry.click = (displayItem, focusedWindow, event) => {
        if (item.type === 'checkbox' || item.type === 'radio') {
          try {
            item.checked = Boolean(displayItem?.checked);
          } catch {
            // ignore readonly checked state
          }
        }
        // Forward the ORIGINAL MenuItem so upstream handlers checking `menuItem.label`
        // (such as updater_1.updateActions[menuItem.label]) keep working unchanged.
        item.click(item, focusedWindow, event);
      };
    }

    result.push(entry);
  }
  return result;
}

function buildLanguageSubmenuTemplate() {
  const zh = runtime.isChinese();
  return {
    id: 'agy-i18n-menu',
    label: zh ? '语言 (Language)' : 'Language (语言)',
    submenu: [
      {
        id: 'agy-i18n-zh',
        label: '简体中文',
        type: 'radio',
        checked: zh,
        click: () => runtime.setLocale('zh-CN'),
      },
      {
        id: 'agy-i18n-en',
        label: 'English',
        type: 'radio',
        checked: !zh,
        click: () => runtime.setLocale('en'),
      },
      { type: 'separator' },
      {
        id: 'agy-i18n-toggle-pill',
        label: zh ? '显示顶部语言切换按钮' : 'Show Floating Language Toggle',
        type: 'checkbox',
        checked: runtime.getShowFloatingToggle(),
        click: () => runtime.toggleFloatingToggle(),
      },
      {
        id: 'agy-i18n-export',
        label: zh ? '导出未翻译词条...' : 'Export Untranslated UI Strings...',
        click: () => {
          void runtime.exportUntranslatedStrings();
        },
      },
      {
        id: 'agy-i18n-deep-scan',
        label: zh ? '深度扫描前端脚本提取全部未译词条...' : 'Deep Scan Loaded Scripts for All UI Strings...',
        click: () => {
          void runtime.exportDeepScanStrings();
        },
      },
    ],
  };
}

function buildI18nTrayItemsTemplate() {
  const zh = runtime.isChinese();
  return [
    { type: 'separator' },
    {
      label: zh ? '界面语言：简体中文（点击切换英文）' : 'Language: English (Switch to 中文)',
      click: () => runtime.toggleLocale(),
    },
    {
      label: zh ? '显示顶部语言切换按钮' : 'Show Floating Language Toggle',
      type: 'checkbox',
      checked: runtime.getShowFloatingToggle(),
      click: () => runtime.toggleFloatingToggle(),
    },
    {
      label: zh ? '导出未翻译词条...' : 'Export Untranslated UI Strings...',
      click: () => {
        void runtime.exportUntranslatedStrings();
      },
    },
    {
      label: zh ? '深度扫描前端脚本提取全部未译词条...' : 'Deep Scan Loaded Scripts for All UI Strings...',
      click: () => {
        void runtime.exportDeepScanStrings();
      },
    },
  ];
}

function applyLocalizedAppMenu() {
  if (!rawAppMenu) {
    return;
  }
  try {
    const zh = runtime.isChinese();
    const baseTemplate = cloneMenuItemsToTemplate(rawAppMenu, { localize: zh });
    const filtered = baseTemplate.filter((item) => item.id !== 'agy-i18n-menu');
    filtered.push(buildLanguageSubmenuTemplate());
    const displayMenu = RealMenu.buildFromTemplate(filtered);
    RealMenu.setApplicationMenu(displayMenu);
  } catch (err) {
    console.error('[agy-i18n] Failed to apply localized application menu:', err);
    RealMenu.setApplicationMenu(rawAppMenu);
  }
}

function applyLocalizedTrayMenu(trayInstance, sourceMenu, origSetContextMenu) {
  if (!trayInstance || !sourceMenu) {
    return;
  }
  try {
    const zh = runtime.isChinese();
    const rawItems = Array.isArray(sourceMenu.items) ? sourceMenu.items : [];
    const quitIndex = rawItems.findIndex((it) => it && it.label === 'Quit');
    const localizedBase = cloneMenuItemsToTemplate(sourceMenu, { localize: zh });
    const i18nItems = buildI18nTrayItemsTemplate();
    const finalTemplate =
      quitIndex >= 0
        ? [
            ...localizedBase.slice(0, quitIndex),
            ...i18nItems,
            { type: 'separator' },
            ...localizedBase.slice(quitIndex),
          ]
        : [...localizedBase, ...i18nItems];
    const displayMenu = RealMenu.buildFromTemplate(finalTemplate);
    displayMenu.__agyDisplayMenu = true;
    origSetContextMenu.call(trayInstance, displayMenu);
  } catch (err) {
    console.error('[agy-i18n] Failed to apply localized tray menu:', err);
    origSetContextMenu.call(trayInstance, sourceMenu);
  }
}

function attachPopupLocalization(menu) {
  if (!menu || menu.__agyPopupHooked || typeof menu.popup !== 'function') {
    return menu;
  }
  menu.__agyPopupHooked = true;
  const origPopup = menu.popup.bind(menu);
  const origClosePopup = typeof menu.closePopup === 'function' ? menu.closePopup.bind(menu) : null;
  let activeDisplayPopup = null;

  menu.popup = function patchedPopup(options) {
    if (!runtime.isChinese()) {
      return origPopup(options);
    }
    try {
      const tpl = cloneMenuItemsToTemplate(menu, { localize: true });
      const displayMenu = RealMenu.buildFromTemplate(tpl);
      activeDisplayPopup = displayMenu;
      const wrappedOpts = options && typeof options === 'object' ? { ...options } : options;
      if (wrappedOpts && typeof wrappedOpts.callback === 'function') {
        const origCb = wrappedOpts.callback;
        wrappedOpts.callback = (...args) => {
          if (activeDisplayPopup === displayMenu) {
            activeDisplayPopup = null;
          }
          return origCb(...args);
        };
      }
      return displayMenu.popup(wrappedOpts);
    } catch (err) {
      console.error('[agy-i18n] Failed to localize context menu popup:', err);
      return origPopup(options);
    }
  };

  if (origClosePopup) {
    menu.closePopup = function patchedClosePopup(win) {
      if (activeDisplayPopup) {
        const target = activeDisplayPopup;
        activeDisplayPopup = null;
        try {
          target.closePopup?.(win);
        } catch {
          // ignore
        }
      }
      return origClosePopup(win);
    };
  }
  return menu;
}

function translateDialogOptions(opts) {
  if (!opts || typeof opts !== 'object' || !runtime.isChinese()) {
    return opts;
  }
  const cloned = { ...opts };
  if (typeof cloned.title === 'string') {
    cloned.title = runtime.tShell(cloned.title);
  }
  if (typeof cloned.message === 'string') {
    cloned.message = runtime.tShell(cloned.message);
  }
  if (typeof cloned.detail === 'string') {
    cloned.detail = runtime.tShell(cloned.detail);
  }
  if (typeof cloned.buttonLabel === 'string') {
    cloned.buttonLabel = runtime.tShell(cloned.buttonLabel);
  }
  if (Array.isArray(cloned.buttons)) {
    cloned.buttons = cloned.buttons.map((b) => (typeof b === 'string' ? runtime.tShell(b) : b));
  }
  return cloned;
}

function createProxiedDialog() {
  return new Proxy(RealDialog, {
    get(target, prop) {
      if (prop === 'showErrorBox') {
        return (title, content) =>
          target.showErrorBox(
            typeof title === 'string' ? runtime.tShell(title) : title,
            typeof content === 'string' ? runtime.tShell(content) : content
          );
      }
      if (prop === 'showMessageBox' || prop === 'showMessageBoxSync') {
        return (arg1, arg2) => {
          if (arg2 !== undefined) {
            return target[prop](arg1, translateDialogOptions(arg2));
          }
          return target[prop](translateDialogOptions(arg1));
        };
      }
      if (
        prop === 'showOpenDialog' ||
        prop === 'showOpenDialogSync' ||
        prop === 'showSaveDialog' ||
        prop === 'showSaveDialogSync'
      ) {
        return (arg1, arg2) => {
          if (arg2 !== undefined) {
            return target[prop](arg1, translateDialogOptions(arg2));
          }
          return target[prop](translateDialogOptions(arg1));
        };
      }
      const val = Reflect.get(target, prop, target);
      return typeof val === 'function' ? val.bind(target) : val;
    },
  });
}

function createProxiedMenu() {
  return new Proxy(RealMenu, {
    get(target, prop) {
      if (prop === 'setApplicationMenu') {
        return (menu) => {
          rawAppMenu = menu || null;
          if (!menu) {
            return target.setApplicationMenu(null);
          }
          applyLocalizedAppMenu();
        };
      }
      if (prop === 'getApplicationMenu') {
        return () => rawAppMenu || target.getApplicationMenu();
      }
      if (prop === 'buildFromTemplate') {
        return (template) => attachPopupLocalization(target.buildFromTemplate(template));
      }
      const val = Reflect.get(target, prop, target);
      return typeof val === 'function' ? val.bind(target) : val;
    },
  });
}

function createProxiedTray(origSetContextMenuRef) {
  return new Proxy(RealTray, {
    construct(target, args) {
      const instance = new target(...args);
      const origSet = origSetContextMenuRef.fn || instance.setContextMenu.bind(instance);
      origSetContextMenuRef.fn = origSet;

      const wrappedSetContextMenu = function (menu) {
        if (menu && menu.__agyDisplayMenu) {
          return origSet.call(this, menu);
        }
        activeTray = this;
        rawTrayMenu = menu;
        applyLocalizedTrayMenu(this, menu, origSet);
      };

      try {
        Object.defineProperty(instance, 'setContextMenu', {
          value: wrappedSetContextMenu,
          writable: true,
          configurable: true,
        });
      } catch {
        return new Proxy(instance, {
          get(t, p) {
            if (p === 'setContextMenu') {
              return wrappedSetContextMenu.bind(t);
            }
            const v = Reflect.get(t, p, t);
            return typeof v === 'function' ? v.bind(t) : v;
          },
        });
      }
      return instance;
    },
  });
}

function installElectronHooks() {
  if (hooksInstalled) {
    return;
  }
  hooksInstalled = true;

  const origSetContextMenuRef = {
    fn:
      RealTray && RealTray.prototype && typeof RealTray.prototype.setContextMenu === 'function'
        ? RealTray.prototype.setContextMenu
        : null,
  };

  const proxiedMenu = createProxiedMenu();
  const proxiedDialog = createProxiedDialog();
  const proxiedTray = createProxiedTray(origSetContextMenuRef);

  const proxiedElectron = new Proxy(realElectron, {
    get(target, prop) {
      if (prop === 'Menu') return proxiedMenu;
      if (prop === 'dialog') return proxiedDialog;
      if (prop === 'Tray') return proxiedTray;
      return Reflect.get(target, prop, target);
    },
  });

  const i18nDir = path.resolve(__dirname);
  const origLoad = Module._load;
  Module._load = function agyI18nModuleLoad(request, parent, isMain) {
    if (request === 'electron') {
      const parentFile =
        parent && typeof parent.filename === 'string' ? path.resolve(parent.filename) : '';
      if (!parentFile || !parentFile.startsWith(i18nDir)) {
        return proxiedElectron;
      }
    }
    return origLoad.call(this, request, parent, isMain);
  };

  runtime.registerMenuRefresh(() => {
    if (rawAppMenu) {
      applyLocalizedAppMenu();
    }
  });

  runtime.registerTrayRefresh(() => {
    if (activeTray && rawTrayMenu && origSetContextMenuRef.fn) {
      applyLocalizedTrayMenu(activeTray, rawTrayMenu, origSetContextMenuRef.fn);
    }
  });

  // Register global Alt+Shift+L language toggle across non-webview windows
  RealApp.on('web-contents-created', (_event, contents) => {
    try {
      if (typeof contents.getType === 'function' && contents.getType() === 'webview') {
        return;
      }
      contents.on('before-input-event', (event, input) => {
        if (input.type === 'keyDown' && input.alt && input.shift && input.key.toLowerCase() === 'l') {
          runtime.toggleLocale();
          event.preventDefault();
        }
      });
    } catch {
      // ignore non-standard webContents
    }
  });

  void RealApp.whenReady().then(() => {
    runtime.registerIpcHandlers();
  });
}

function bootOriginalApp() {
  let origMain = 'dist/main.js';
  try {
    const meta = require('./meta.json');
    if (meta && typeof meta.origMain === 'string' && meta.origMain.trim()) {
      origMain = meta.origMain.trim();
    }
  } catch {
    // fallback to default
  }

  installElectronHooks();

  const targetMainPath = path.resolve(__dirname, '..', '..', origMain);
  require(targetMainPath);
}

bootOriginalApp();
