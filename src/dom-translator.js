'use strict';

(function initAntigravityDomTranslator() {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return;
  }
  if (window.top && window.self && window.top !== window.self) {
    return;
  }

  let ipcRenderer;
  let exactDict = {};
  let regexRules = [];
  try {
    ipcRenderer = require('electron').ipcRenderer;
    exactDict =
      typeof __AGY_UI_EXACT__ !== 'undefined'
        ? __AGY_UI_EXACT__
        : require('./ui-exact.json') || {};
    const rawRegex =
      typeof __AGY_UI_REGEX__ !== 'undefined'
        ? __AGY_UI_REGEX__
        : require('./ui-regex.json') || [];
    regexRules = rawRegex.map((item) => ({
      re: new RegExp(item.pattern),
      replace: item.replace,
      translateGroups: Array.isArray(item.translateGroups) ? item.translateGroups : null,
    }));
  } catch (err) {
    console.error('[agy-i18n] Preload init failed:', err);
    return;
  }

  // Case-insensitive & ellipsis-normalized index for known exact UI phrases
  const lowerExactDict = Object.create(null);
  for (const [k, v] of Object.entries(exactDict)) {
    const lk = k.toLowerCase();
    if (!(lk in lowerExactDict)) {
      lowerExactDict[lk] = v;
    }
    const normalizedEllipsis = lk.replace(/\u2026/g, '...');
    if (!(normalizedEllipsis in lowerExactDict)) {
      lowerExactDict[normalizedEllipsis] = v;
    }
  }

  const IGNORE_TAGS = new Set([
    'SCRIPT',
    'STYLE',
    'NOSCRIPT',
    'TEXTAREA',
    'CODE',
    'PRE',
    'KBD',
    'SAMP',
    'SVG',
    'MATH',
    'CANVAS',
    'OPTION',
  ]);

  const IGNORE_ANCESTOR_SELECTOR = [
    'pre',
    'code',
    'kbd',
    'samp',
    'textarea',
    '[contenteditable="true"]',
    '[contenteditable=""]',
    '[data-agy-i18n-ignore]',
    '.monaco-editor',
    '.cm-editor',
    '.xterm',
    '.katex',
  ].join(',');

  // Containers likely holding user chat prose or markdown output rather than app chrome
  const PROSE_CONTAINER_SELECTOR = '.prose, .markdown-body, [data-message-author], article';
  const UI_CONTROL_SELECTOR = 'button, [role="button"], [role="menuitem"], [role="tab"], [role="option"], label, th, nav, aside, header, [role="dialog"]';

  const TRANSLATABLE_ATTRS = ['placeholder', 'title', 'aria-label', 'alt'];

  // Track original English values reversibly without mutating React DOM tree structure
  const origTextMap = new WeakMap();
  const lastTranslatedTextMap = new WeakMap();
  const origAttrMap = new WeakMap();
  const lastTranslatedAttrMap = new WeakMap();

  const untranslatedCandidates = new Set();
  const MAX_UNTRANSLATED_CACHE = 5000;

  let currentLocale = 'zh-CN';
  let showFloatingToggle = true;
  let pillElement = null;
  let observer = null;
  let scanScheduled = false;
  let isApplyingDom = false;

  function isHubOrigin() {
    try {
      const proto = window.location.protocol;
      const host = window.location.hostname;
      if (!host) {
        return true;
      }
      return (proto === 'https:' || proto === 'http:') && (host === '127.0.0.1' || host === 'localhost');
    } catch {
      return false;
    }
  }

  function hasLatinLetters(str) {
    return /[A-Za-z]/.test(str);
  }

  function looksLikeCodeOrPath(trimmed) {
    if (!trimmed || trimmed.length > 420) {
      return true;
    }
    if (/^(https?:\/\/|file:\/\/|C:\\|D:\\|\/[A-Za-z0-9_.-]+|~\/|--?[A-Za-z0-9_-]+)/i.test(trimmed)) {
      return true;
    }
    if (/^\.[a-z0-9_.-]+$/i.test(trimmed)) {
      return true;
    }
    if (/^\d+(?:\.\d+)?(?:px|rem|em|vh|vw|%|ms|s|m|h|d)$/i.test(trimmed)) {
      return true;
    }
    if (/^(?:Ctrl|Alt|Shift|Meta|Cmd)(?:\+[A-Za-z0-9[\]\\`\-=.;',/↑↓←→⇥]+)+$/i.test(trimmed)) {
      return true;
    }
    if (/^[a-z0-9_.-]+\/[a-z0-9_./-]+$/i.test(trimmed) && !/\s/.test(trimmed)) {
      return true;
    }
    if (/^[a-z0-9_.-]+\.[a-z0-9]{1,8}$/i.test(trimmed) && !/\s/.test(trimmed)) {
      return true;
    }
    if (/^[{[\(<].*[}\]>)]$/.test(trimmed)) {
      return true;
    }
    return false;
  }

  function matchDict(trimmed, depth = 0) {
    if (Object.prototype.hasOwnProperty.call(exactDict, trimmed)) {
      return exactDict[trimmed];
    }
    const lower = trimmed.toLowerCase();
    if (Object.prototype.hasOwnProperty.call(lowerExactDict, lower)) {
      return lowerExactDict[lower];
    }
    const normEllipsis = lower.replace(/\u2026/g, '...');
    if (Object.prototype.hasOwnProperty.call(lowerExactDict, normEllipsis)) {
      return lowerExactDict[normEllipsis];
    }
    if (trimmed.endsWith(':')) {
      const withoutColon = trimmed.slice(0, -1).trim();
      const base = matchDict(withoutColon, depth + 1);
      if (base) {
        return `${base}：`;
      }
    }
    for (const rule of regexRules) {
      const m = rule.re.exec(trimmed);
      if (m) {
        if (rule.translateGroups && depth < 2) {
          let out = rule.replace;
          for (let gi = 1; gi < m.length; gi += 1) {
            let groupVal = m[gi] ?? '';
            if (rule.translateGroups.includes(gi) && groupVal) {
              groupVal = matchDict(groupVal.trim(), depth + 1) || groupVal;
            }
            out = out.split(`$${gi}`).join(groupVal);
          }
          return out;
        }
        return trimmed.replace(rule.re, rule.replace);
      }
    }
    return null;
  }

  function lookupTranslation(raw) {
    if (typeof raw !== 'string') {
      return null;
    }
    const trimmed = raw.trim();
    if (!trimmed || !hasLatinLetters(trimmed)) {
      return null;
    }

    const translated = matchDict(trimmed);
    if (!translated || translated === trimmed) {
      return null;
    }

    const idx = raw.indexOf(trimmed);
    const leading = raw.slice(0, idx);
    const trailing = raw.slice(idx + trimmed.length);
    return `${leading}${translated}${trailing}`;
  }

  function shouldIgnoreElement(el) {
    if (!el || el.nodeType !== 1) {
      return true;
    }
    if (IGNORE_TAGS.has(el.tagName)) {
      return true;
    }
    if (el.id === 'agy-i18n-floating-pill') {
      return true;
    }
    if (typeof el.closest === 'function' && el.closest(IGNORE_ANCESTOR_SELECTOR)) {
      return true;
    }
    return false;
  }

  function isInsideProseNotControl(el) {
    if (!el || typeof el.closest !== 'function') {
      return false;
    }
    const prose = el.closest(PROSE_CONTAINER_SELECTOR);
    if (!prose) {
      return false;
    }
    return !el.closest(UI_CONTROL_SELECTOR);
  }

  function maybeCollectCandidate(el, raw) {
    if (untranslatedCandidates.size >= MAX_UNTRANSLATED_CACHE) {
      return;
    }
    if (!el || !raw) {
      return;
    }
    const trimmed = raw.trim();
    if (!trimmed || trimmed.length < 2 || trimmed.length > 360) {
      return;
    }
    if (!hasLatinLetters(trimmed) || /[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/.test(trimmed)) {
      return;
    }
    if (/\S+@\S+\.\S+/.test(trimmed) || trimmed.includes('`')) {
      return;
    }
    if (/^(?:const|let|var|for|if|else|import|export|function|return)\b/.test(trimmed)) {
      return;
    }
    if (looksLikeCodeOrPath(trimmed)) {
      return;
    }
    if (!isInsideProseNotControl(el)) {
      untranslatedCandidates.add(trimmed);
    }
  }

  function processTextNode(node) {
    if (!node || node.nodeType !== 3) {
      return;
    }
    const parent = node.parentElement;
    if (!parent || shouldIgnoreElement(parent)) {
      return;
    }

    const current = node.nodeValue;
    if (!current || !current.trim()) {
      return;
    }

    if (currentLocale === 'en') {
      if (origTextMap.has(node) && lastTranslatedTextMap.get(node) === current) {
        const orig = origTextMap.get(node);
        if (orig !== current) {
          node.nodeValue = orig;
        }
        lastTranslatedTextMap.delete(node);
      }
      return;
    }

    if (origTextMap.has(node) && lastTranslatedTextMap.get(node) !== current) {
      origTextMap.set(node, current);
    } else if (!origTextMap.has(node)) {
      origTextMap.set(node, current);
    }

    const sourceText = origTextMap.get(node);
    if (isInsideProseNotControl(parent)) {
      return;
    }

    const translated = lookupTranslation(sourceText);
    if (translated) {
      if (current !== translated) {
        node.nodeValue = translated;
      }
      lastTranslatedTextMap.set(node, translated);
    } else {
      maybeCollectCandidate(parent, sourceText);
    }
  }

  function processElementAttributes(el) {
    if (!el || el.nodeType !== 1 || el.id === 'agy-i18n-floating-pill') {
      return;
    }
    if (IGNORE_TAGS.has(el.tagName) && el.tagName !== 'TEXTAREA') {
      return;
    }

    let attrCache = origAttrMap.get(el);
    let translatedCache = lastTranslatedAttrMap.get(el);

    for (const attr of TRANSLATABLE_ATTRS) {
      if (!el.hasAttribute(attr)) {
        continue;
      }
      const current = el.getAttribute(attr);
      if (!current || !current.trim()) {
        continue;
      }

      if (currentLocale === 'en') {
        if (attrCache && attr in attrCache && translatedCache && translatedCache[attr] === current) {
          el.setAttribute(attr, attrCache[attr]);
          delete translatedCache[attr];
        }
        continue;
      }

      if (!attrCache) {
        attrCache = Object.create(null);
        origAttrMap.set(el, attrCache);
      }
      if (!translatedCache) {
        translatedCache = Object.create(null);
        lastTranslatedAttrMap.set(el, translatedCache);
      }

      if (!(attr in attrCache) || translatedCache[attr] !== current) {
        attrCache[attr] = current;
      }

      const translated = lookupTranslation(attrCache[attr]);
      if (translated) {
        if (current !== translated) {
          el.setAttribute(attr, translated);
        }
        translatedCache[attr] = translated;
      } else {
        maybeCollectCandidate(el, attrCache[attr]);
      }
    }

    if (el.tagName === 'INPUT') {
      const type = (el.getAttribute('type') || '').toLowerCase();
      if (type === 'button' || type === 'submit' || type === 'reset') {
        const current = el.value;
        if (current && current.trim()) {
          if (currentLocale === 'en') {
            if (attrCache && '__value' in attrCache && translatedCache && translatedCache.__value === current) {
              el.value = attrCache.__value;
              delete translatedCache.__value;
            }
          } else {
            if (!attrCache) {
              attrCache = Object.create(null);
              origAttrMap.set(el, attrCache);
            }
            if (!translatedCache) {
              translatedCache = Object.create(null);
              lastTranslatedAttrMap.set(el, translatedCache);
            }
            if (!('__value' in attrCache) || translatedCache.__value !== current) {
              attrCache.__value = current;
            }
            const translated = lookupTranslation(attrCache.__value);
            if (translated) {
              if (current !== translated) {
                el.value = translated;
              }
              translatedCache.__value = translated;
            }
          }
        }
      }
    }
  }

  function scanSubtree(root) {
    if (!root) {
      return;
    }
    try {
      isApplyingDom = true;
      const walkSubtree = (target) => {
        if (!target) {
          return;
        }
        if (target.nodeType === 3) {
          processTextNode(target);
          return;
        }
        if (target.nodeType === 1) {
          processElementAttributes(target);
          if (shouldIgnoreElement(target)) {
            return;
          }
          if (target.shadowRoot) {
            walkSubtree(target.shadowRoot);
          }
        }

        const walker = document.createTreeWalker(
          target,
          NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
          null
        );
        let node;
        while ((node = walker.nextNode())) {
          if (node.nodeType === 1) {
            processElementAttributes(node);
            if (node.shadowRoot && !shouldIgnoreElement(node)) {
              walkSubtree(node.shadowRoot);
            }
          } else if (node.nodeType === 3) {
            processTextNode(node);
          }
        }
      };

      walkSubtree(root);
    } catch {
      // Never allow translation errors to break the renderer
    } finally {
      isApplyingDom = false;
    }
  }

  function scheduleFullScan() {
    if (scanScheduled) {
      return;
    }
    scanScheduled = true;
    const run = () => {
      scanScheduled = false;
      if (document.body) {
        scanSubtree(document.body);
      }
      updateFloatingPill();
    };
    if (typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(run);
    } else {
      setTimeout(run, 16);
    }
  }

  function detectDarkTheme() {
    try {
      const bg = window.getComputedStyle(document.documentElement).backgroundColor ||
        window.getComputedStyle(document.body).backgroundColor || '';
      const m = bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
      if (m) {
        const lum = 0.299 * Number(m[1]) + 0.587 * Number(m[2]) + 0.114 * Number(m[3]);
        return lum < 128;
      }
    } catch {
      // fallback
    }
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  }

  function applyPillTheme(el) {
    const dark = detectDarkTheme();
    el.style.background = dark ? 'rgba(32, 32, 35, 0.85)' : 'rgba(244, 244, 246, 0.9)';
    el.style.color = dark ? '#e5e7eb' : '#1f2937';
    el.style.borderColor = dark ? 'rgba(255, 255, 255, 0.18)' : 'rgba(0, 0, 0, 0.16)';
    el.style.boxShadow = dark ? '0 1px 4px rgba(0,0,0,0.35)' : '0 1px 4px rgba(0,0,0,0.08)';
  }

  function updateFloatingPill() {
    if (!document.body) {
      return;
    }
    if (!showFloatingToggle) {
      if (pillElement && pillElement.parentNode) {
        pillElement.parentNode.removeChild(pillElement);
      }
      pillElement = null;
      return;
    }

    if (!pillElement || !pillElement.isConnected) {
      pillElement = document.createElement('button');
      pillElement.id = 'agy-i18n-floating-pill';
      pillElement.type = 'button';
      pillElement.setAttribute('data-agy-i18n-ignore', '1');

      const s = pillElement.style;
      s.position = 'fixed';
      s.zIndex = '2147483647';
      s.height = '21px';
      s.padding = '0 8px';
      s.borderRadius = '9999px';
      s.border = '1px solid rgba(128,128,128,0.3)';
      s.fontFamily = 'system-ui, -apple-system, "Segoe UI", sans-serif';
      s.fontSize = '11px';
      s.fontWeight = '600';
      s.lineHeight = '19px';
      s.cursor = 'pointer';
      s.opacity = '0.78';
      s.transition = 'opacity 120ms ease, transform 120ms ease';
      s.userSelect = 'none';
      s.webkitAppRegion = 'no-drag';
      s.display = 'inline-flex';
      s.alignItems = 'center';
      s.gap = '4px';

      let savedPos = null;
      try {
        savedPos = JSON.parse(window.localStorage.getItem('agy-i18n-pill-pos') || 'null');
      } catch {
        savedPos = null;
      }
      if (savedPos && typeof savedPos.top === 'number' && typeof savedPos.right === 'number') {
        s.top = `${Math.max(2, Math.min(window.innerHeight - 28, savedPos.top))}px`;
        s.right = `${Math.max(8, Math.min(window.innerWidth - 60, savedPos.right))}px`;
      } else {
        const isMac = window.navigator?.platform && window.navigator.platform.toUpperCase().includes('MAC');
        s.top = isMac ? '6px' : '4px';
        s.right = isMac ? '16px' : '150px';
      }

      pillElement.addEventListener('mouseenter', () => {
        if (pillElement) pillElement.style.opacity = '1';
      });
      pillElement.addEventListener('mouseleave', () => {
        if (pillElement) pillElement.style.opacity = '0.78';
      });

      let dragMoved = false;
      pillElement.addEventListener('mousedown', (ev) => {
        if (ev.button !== 0 || !pillElement) return;
        dragMoved = false;
        const startX = ev.clientX;
        const startY = ev.clientY;
        const rect = pillElement.getBoundingClientRect();
        const startTop = rect.top;
        const startRight = window.innerWidth - rect.right;

        const onMove = (moveEv) => {
          const dx = moveEv.clientX - startX;
          const dy = moveEv.clientY - startY;
          if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
            dragMoved = true;
          }
          if (!dragMoved || !pillElement) return;
          const nextTop = Math.max(2, Math.min(window.innerHeight - 26, startTop + dy));
          const nextRight = Math.max(8, Math.min(window.innerWidth - rect.width - 8, startRight - dx));
          pillElement.style.top = `${nextTop}px`;
          pillElement.style.right = `${nextRight}px`;
        };
        const onUp = () => {
          window.removeEventListener('mousemove', onMove);
          window.removeEventListener('mouseup', onUp);
          if (dragMoved && pillElement) {
            try {
              const r = pillElement.getBoundingClientRect();
              window.localStorage.setItem(
                'agy-i18n-pill-pos',
                JSON.stringify({ top: Math.round(r.top), right: Math.round(window.innerWidth - r.right) })
              );
            } catch {
              // ignore storage errors
            }
          }
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
      });

      pillElement.addEventListener('click', (ev) => {
        if (dragMoved) {
          ev.preventDefault();
          return;
        }
        void ipcRenderer.invoke('agy-i18n:toggle-locale');
      });

      pillElement.addEventListener('contextmenu', (ev) => {
        ev.preventDefault();
        void ipcRenderer.invoke('agy-i18n:show-pill-menu');
      });

      document.body.appendChild(pillElement);
    }

    applyPillTheme(pillElement);
    const zh = currentLocale === 'zh-CN';
    pillElement.textContent = zh ? '中 / EN' : 'EN / 中';
    pillElement.title = zh
      ? '当前：简体中文（左键切换英文 | 右键更多选项 | 快捷键 Alt+Shift+L | 可拖拽移动）'
      : 'Current: English (Click for Chinese | Right-click for options | Alt+Shift+L | Draggable)';
  }

  function startObserver() {
    if (!document.body || observer) {
      return;
    }
    const pendingRoots = new Set();
    let batchQueued = false;

    const flush = () => {
      batchQueued = false;
      const roots = Array.from(pendingRoots);
      pendingRoots.clear();
      for (const r of roots) {
        if (r && r.isConnected) {
          scanSubtree(r);
        }
      }
      if (showFloatingToggle && (!pillElement || !pillElement.isConnected)) {
        updateFloatingPill();
      }
    };

    observer = new MutationObserver((mutations) => {
      if (isApplyingDom) {
        return;
      }
      for (const m of mutations) {
        if (m.type === 'childList') {
          for (const added of m.addedNodes) {
            if (added && added.id !== 'agy-i18n-floating-pill') {
              pendingRoots.add(added);
            }
          }
        } else if (m.type === 'characterData') {
          if (m.target) {
            pendingRoots.add(m.target);
          }
        } else if (m.type === 'attributes') {
          if (m.target && m.target.id !== 'agy-i18n-floating-pill') {
            pendingRoots.add(m.target);
          }
        }
      }
      if (pendingRoots.size > 0 && !batchQueued) {
        batchQueued = true;
        if (typeof window.requestAnimationFrame === 'function') {
          window.requestAnimationFrame(flush);
        } else {
          setTimeout(flush, 16);
        }
      }
    });

    observer.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: TRANSLATABLE_ATTRS,
    });
  }

  function ensureStarted() {
    if (!document.body) {
      setTimeout(ensureStarted, 30);
      return;
    }
    startObserver();
    scheduleFullScan();
  }

  function unescapeJsString(raw) {
    return raw
      .replace(/\\u([0-9a-fA-F]{4})/g, (_m, hex) => String.fromCharCode(parseInt(hex, 16)))
      .replace(/\\n/g, ' ')
      .replace(/\\t/g, ' ')
      .replace(/\\'/g, "'")
      .replace(/\\"/g, '"')
      .replace(/\\\\/g, '\\');
  }

  function isLikelyUiLiteral(text) {
    if (!text) {
      return false;
    }
    const trimmed = text.trim();
    if (trimmed.length < 2 || trimmed.length > 320) {
      return false;
    }
    if (!hasLatinLetters(trimmed) || /[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/.test(trimmed)) {
      return false;
    }
    if (/\S+@\S+\.\S+/.test(trimmed) || trimmed.includes('`') || trimmed.includes('${')) {
      return false;
    }
    if (/<[a-zA-Z!/][^>]*>/.test(trimmed) || looksLikeCodeOrPath(trimmed)) {
      return false;
    }
    // Skip CSS class lists, camelCase/snake_case identifiers, and JS expressions
    if (/^[a-z0-9_-]+(?:\s+[a-z0-9_-]+)*$/i.test(trimmed) && (trimmed.includes('_') || (!/\s/.test(trimmed) && /[a-z][A-Z]/.test(trimmed)))) {
      return false;
    }
    if (/^(?:const|let|var|for|if|else|import|export|function|return)\b/.test(trimmed)) {
      return false;
    }
    if (/^(?:flex|grid|bg-|text-|border-|px-|py-|mx-|my-|w-|h-|gap-|items-|justify-)/.test(trimmed)) {
      return false;
    }
    // Skip thinking-effort labels and model names per user preference
    if (/^(?:High|Low|Medium|Extra High)$/i.test(trimmed)) {
      return false;
    }
    if (/^(?:Gemini|Claude|GPT-)\s*[A-Za-z0-9.()-]*/.test(trimmed) && trimmed.length < 40) {
      return false;
    }
    // Must start with uppercase letter or "% " and be either a multi-word phrase or clean capitalized word
    if (!/^(?:[A-Z]|%\s+[A-Za-z])/.test(trimmed)) {
      return false;
    }
    if (!/\s/.test(trimmed) && !/^[A-Z][a-z]{2,24}$/.test(trimmed)) {
      return false;
    }
    if (matchDict(trimmed)) {
      return false;
    }
    return true;
  }

  async function deepScanLoadedScripts() {
    const origin = window.location.origin;
    const queue = [];
    const seenUrls = new Set();

    const addUrl = (rawUrl) => {
      if (!rawUrl || typeof rawUrl !== 'string') {
        return;
      }
      try {
        const resolved = new URL(rawUrl, window.location.href);
        if (resolved.origin !== origin) {
          return;
        }
        if (!/\.(?:m?js)(?:$|\?)/i.test(resolved.pathname)) {
          return;
        }
        const href = resolved.href;
        if (!seenUrls.has(href)) {
          seenUrls.add(href);
          queue.push(href);
        }
      } catch {
        // ignore invalid URLs
      }
    };

    try {
      for (const el of document.querySelectorAll('script[src]')) {
        addUrl(el.getAttribute('src'));
      }
    } catch {
      // ignore
    }

    try {
      if (typeof window.performance?.getEntriesByType === 'function') {
        for (const entry of window.performance.getEntriesByType('resource')) {
          addUrl(entry && entry.name);
        }
      }
    } catch {
      // ignore
    }

    const UI_PROP_RE =
      /(?:children|label|title|description|placeholder|ariaLabel|"aria-label"|'aria-label'|tooltip|heading|subtitle|message|detail|buttonText|confirmText|cancelText|emptyText|helperText)\s*:\s*(?:"((?:[^"\\\r\n]|\\.){2,320})"|'((?:[^'\\\r\n]|\\.){2,320})')/g;
    const CHUNK_REF_RE = /["'](\.?\/?assets\/[A-Za-z0-9._/-]+\.m?js)["']/g;

    const MAX_SCRIPTS = 60;
    const MAX_TOTAL_BYTES = 50 * 1024 * 1024;
    let totalBytes = 0;
    let scriptCount = 0;
    const found = new Set(untranslatedCandidates);

    while (queue.length > 0 && scriptCount < MAX_SCRIPTS && totalBytes < MAX_TOTAL_BYTES) {
      const url = queue.shift();
      let code = '';
      try {
        const resp = await window.fetch(url, { credentials: 'same-origin' });
        if (!resp || !resp.ok) {
          continue;
        }
        code = await resp.text();
      } catch {
        continue;
      }
      if (!code) {
        continue;
      }
      scriptCount += 1;
      totalBytes += code.length;

      CHUNK_REF_RE.lastIndex = 0;
      let chunkMatch;
      while ((chunkMatch = CHUNK_REF_RE.exec(code)) !== null) {
        if (seenUrls.size < MAX_SCRIPTS * 2) {
          addUrl(chunkMatch[1]);
        }
      }

      UI_PROP_RE.lastIndex = 0;
      let match;
      while ((match = UI_PROP_RE.exec(code)) !== null) {
        const rawLit = match[1] !== undefined ? match[1] : match[2];
        if (!rawLit) {
          continue;
        }
        const decoded = unescapeJsString(rawLit).replace(/\s+/g, ' ').trim();
        if (isLikelyUiLiteral(decoded)) {
          found.add(decoded);
        }
      }
    }

    // Remove anything already matched in case untranslatedCandidates had stale items
    const finalItems = [];
    for (const item of found) {
      if (!matchDict(item) && !/^(?:High|Low|Medium|Extra High)$/i.test(item)) {
        finalItems.push(item);
      }
    }
    return {
      items: finalItems.sort((a, b) => a.localeCompare(b)),
      scriptCount,
    };
  }

  function boot() {
    ipcRenderer.on('agy-i18n:state-changed', (_event, payload) => {
      if (!payload) return;
      currentLocale = payload.locale === 'en' ? 'en' : 'zh-CN';
      showFloatingToggle = Boolean(payload.showFloatingToggle);
      scheduleFullScan();
    });

    ipcRenderer.on('agy-i18n:collect-untranslated', (_event, requestId) => {
      if (document.body) {
        scanSubtree(document.body);
      }
      ipcRenderer.send('agy-i18n:untranslated-reply', {
        requestId,
        items: Array.from(untranslatedCandidates),
      });
    });

    ipcRenderer.on('agy-i18n:deep-scan-scripts', (_event, requestId) => {
      if (document.body) {
        scanSubtree(document.body);
      }
      void deepScanLoadedScripts()
        .then((res) => {
          ipcRenderer.send('agy-i18n:deep-scan-reply', {
            requestId,
            items: res.items,
            scriptCount: res.scriptCount,
          });
        })
        .catch(() => {
          ipcRenderer.send('agy-i18n:deep-scan-reply', {
            requestId,
            items: Array.from(untranslatedCandidates),
            scriptCount: 0,
          });
        });
    });

    const initNow = () => {
      if (!isHubOrigin()) {
        return;
      }
      void ipcRenderer
        .invoke('agy-i18n:get-state')
        .then((payload) => {
          if (payload) {
            currentLocale = payload.locale === 'en' ? 'en' : 'zh-CN';
            showFloatingToggle = Boolean(payload.showFloatingToggle);
          }
          ensureStarted();
        })
        .catch(() => {
          ensureStarted();
        });
    };

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', initNow, { once: true });
    } else {
      initNow();
    }
  }

  boot();
})();
