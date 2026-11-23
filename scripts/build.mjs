import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { readAsar, writeAsar } from '../src/asar-codec.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

const BOOTSTRAP_ENTRY = 'dist/i18n/bootstrap.js';
const META_PATH = 'dist/i18n/meta.json';

function parseArgs(argv) {
  const args = { input: '', output: '' };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--input' && argv[i + 1]) {
      args.input = argv[++i];
    } else if (argv[i] === '--output' && argv[i + 1]) {
      args.output = argv[++i];
    }
  }
  return args;
}

export function resolveDefaultAntigravityResourcesDir() {
  const candidates = [];
  if (process.platform === 'win32') {
    const localAppData =
      process.env.LOCALAPPDATA || path.join(process.env.USERPROFILE || '', 'AppData', 'Local');
    candidates.push(path.join(localAppData, 'Programs', 'antigravity', 'resources'));
    if (process.env.ProgramFiles) {
      candidates.push(path.join(process.env.ProgramFiles, 'Antigravity', 'resources'));
    }
  } else if (process.platform === 'darwin') {
    candidates.push('/Applications/Antigravity.app/Contents/Resources');
    candidates.push(
      path.join(process.env.HOME || '', 'Applications', 'Antigravity.app', 'Contents', 'Resources')
    );
  } else {
    candidates.push('/usr/lib/antigravity/resources');
    candidates.push('/opt/Antigravity/resources');
    candidates.push(path.join(process.env.HOME || '', '.local', 'share', 'antigravity', 'resources'));
  }

  for (const dir of candidates) {
    if (dir && fs.existsSync(path.join(dir, 'app.asar'))) {
      return dir;
    }
  }
  return candidates[0] || '';
}

function resolveInputAsar(explicitInput) {
  if (explicitInput) {
    if (!fs.existsSync(explicitInput)) {
      throw new Error(`Input app.asar not found: ${explicitInput}`);
    }
    return explicitInput;
  }
  const resDir = resolveDefaultAntigravityResourcesDir();
  const bakPath = path.join(resDir, 'app.asar.bak');
  const origPath = path.join(resDir, 'app.asar');
  if (fs.existsSync(bakPath)) {
    return bakPath;
  }
  if (fs.existsSync(origPath)) {
    return origPath;
  }
  throw new Error(
    `Could not find Antigravity app.asar automatically (checked ${resDir}). Pass --input <path-to-app.asar>.`
  );
}

function getText(files, relPath) {
  const entry = files.get(relPath);
  if (!entry) {
    throw new Error(`Missing expected file in app.asar: ${relPath}`);
  }
  return entry.buffer.toString('utf8');
}

function setText(files, relPath, content, executable = false) {
  if (relPath.endsWith('.js')) {
    new vm.Script(content, { filename: relPath });
  }
  if (relPath.endsWith('.json')) {
    JSON.parse(content);
  }
  files.set(relPath, {
    buffer: Buffer.from(content, 'utf8'),
    executable,
  });
}

function replaceExact(src, target, replacement, label) {
  if (!src.includes(target)) {
    throw new Error(`Patch anchor not found [${label}]: ${JSON.stringify(target)}`);
  }
  return src.replace(target, replacement);
}

function normalizeCrLfToLf(text) {
  return text.replace(/\r\n/g, '\n');
}

function findPreloadPath(files) {
  if (files.has('dist/preload.js')) {
    return 'dist/preload.js';
  }
  const excluded = [
    'catcherPreload',
    'wizardPreload',
    'sshPromptPreload',
    'scriptJailPreload',
    'webviewPromptPreload',
    'webviewWebAuthnPreload',
  ];
  for (const relPath of files.keys()) {
    if (relPath.startsWith('node_modules/') || !relPath.endsWith('.js')) {
      continue;
    }
    const base = path.posix.basename(relPath);
    if (excluded.some((name) => base.toLowerCase().includes(name.toLowerCase()))) {
      continue;
    }
    if (base.toLowerCase() === 'preload.js' || base.toLowerCase().includes('preload')) {
      const text = getText(files, relPath);
      if (text.includes('contextBridge') || text.includes('electronNative')) {
        return relPath;
      }
    }
  }
  throw new Error('Could not automatically locate Hub preload.js in app.asar');
}

function trySoftPatch(files, relPath, patchFn, label) {
  if (!files.has(relPath)) {
    console.log(`[build] [optional skipped] ${label}: file not present (${relPath})`);
    return false;
  }
  try {
    const orig = getText(files, relPath);
    const patched = patchFn(normalizeCrLfToLf(orig));
    setText(files, relPath, patched, Boolean(files.get(relPath)?.executable));
    return true;
  } catch (err) {
    console.log(`[build] [optional skipped] ${label}: ${err.message}`);
    return false;
  }
}

function patchProvisionSplashJs(src) {
  if (src.includes('agyI18n_1')) {
    return src;
  }
  let out = src;
  out = replaceExact(
    out,
    'const electron_1 = require("electron");',
    'const electron_1 = require("electron");\nconst agyI18n_1 = require("./i18n/runtime");',
    'provisionSplash.js import runtime'
  );
  out = replaceExact(
    out,
    '<div>Setting up WSL: ${escapeHtml(distro)}</div>',
    '<div>${agyI18n_1.isChinese() ? "正在配置 WSL：" : "Setting up WSL: "}${escapeHtml(distro)}</div>',
    'provisionSplash.js heading'
  );
  return out;
}

function patchDisconnectedPageJs(src) {
  if (src.includes('agyI18n_1')) {
    return src;
  }
  let out = src;
  out = replaceExact(
    out,
    'const crypto = __importStar(require("crypto"));',
    'const crypto = __importStar(require("crypto"));\nconst agyI18n_1 = require("../i18n/runtime");',
    'disconnectedPage.js import runtime'
  );

  if (out.includes("const restarting = page.state === 'restarting';")) {
    out = replaceExact(
      out,
      `    const title = restarting
        ? 'Restarting…'
        : connecting
            ? 'Reconnecting…'
            : 'Disconnected';
    const heading = restarting
        ? \`Restarting the Antigravity server on \${host}…\`
        : connecting
            ? \`Reconnecting to \${host}…\`
            : \`Disconnected from \${host}\`;
    const details = connecting
        ? []
        : (page.detail ?? '').split('\\n').filter((l) => l.trim());
    const body = restarting
        ? 'This window opens it again once it has started.'
        : connecting
            ? page.serverStopped
                ? \`Its server on \${host} stopped, and its agents with it.\`
                : \`Agents keep running on \${host}.\`
            : page.serverStopped
                ? \`Its agents on \${host} stopped with it.\`
                : \`Agents keep running on \${host} unless its server stopped.\`;`,
      `    const zh = agyI18n_1.isChinese();
    const title = restarting
        ? (zh ? '正在重启…' : 'Restarting…')
        : connecting
            ? (zh ? '正在重新连接…' : 'Reconnecting…')
            : (zh ? '已断开连接' : 'Disconnected');
    const heading = restarting
        ? (zh ? \`正在重启 \${host} 上的 Antigravity 服务端…\` : \`Restarting the Antigravity server on \${host}…\`)
        : connecting
            ? (zh ? \`正在重新连接到 \${host}…\` : \`Reconnecting to \${host}…\`)
            : (zh ? \`已与 \${host} 断开连接\` : \`Disconnected from \${host}\`);
    const details = connecting
        ? []
        : (page.detail ?? '').split('\\n').filter((l) => l.trim());
    const body = restarting
        ? (zh ? '服务端启动完成后，此窗口将自动重新打开。' : 'This window opens it again once it has started.')
        : connecting
            ? page.serverStopped
                ? (zh ? \`\${host} 上的服务端已停止，其运行的智能体也已随之停止。\` : \`Its server on \${host} stopped, and its agents with it.\`)
                : (zh ? \`智能体仍会在 \${host} 上继续运行。\` : \`Agents keep running on \${host}.\`)
            : page.serverStopped
                ? (zh ? \`\${host} 上的智能体已随之停止。\` : \`Its agents on \${host} stopped with it.\`)
                : (zh ? \`除非服务端已停止，否则智能体仍会在 \${host} 上继续运行。\` : \`Agents keep running on \${host} unless its server stopped.\`);`,
      'disconnectedPage.js 2.34 strings'
    );
    out = replaceExact(
      out,
      '${BUTTON_LABELS[name]}',
      '${agyI18n_1.tShell(BUTTON_LABELS[name])}',
      'disconnectedPage.js 2.34 button labels'
    );
    return out;
  }

  out = replaceExact(
    out,
    `    const title = connecting ? 'Reconnecting…' : 'Disconnected';
    const heading = connecting
        ? \`Reconnecting to \${host}…\`
        : \`Disconnected from \${host}\`;
    const details = connecting
        ? []
        : (page.detail ?? '').split('\\n').filter((l) => l.trim());
    const body = connecting
        ? \`Agents keep running on \${host}.\`
        : \`Agents keep running on \${host} unless its server stopped.\`;
    const action = (name) => \`\${ACTION_ORIGIN}/\${name}?page=\${encodeURIComponent(token)}\`;
    const spinner = connecting ? '<div class="spinner"></div>' : '';
    const reconnect = connecting
        ? ''
        : \`<a class="button primary" href="\${action('reconnect')}">Reconnect</a>\`;`,
    `    const zh = agyI18n_1.isChinese();
    const title = connecting ? (zh ? '正在重新连接…' : 'Reconnecting…') : (zh ? '已断开连接' : 'Disconnected');
    const heading = connecting
        ? (zh ? \`正在重新连接到 \${host}…\` : \`Reconnecting to \${host}…\`)
        : (zh ? \`已与 \${host} 断开连接\` : \`Disconnected from \${host}\`);
    const details = connecting
        ? []
        : (page.detail ?? '').split('\\n').filter((l) => l.trim());
    const body = connecting
        ? (zh ? \`智能体仍会在 \${host} 上继续运行。\` : \`Agents keep running on \${host}.\`)
        : (zh ? \`除非服务端已停止，否则智能体仍会在 \${host} 上继续运行。\` : \`Agents keep running on \${host} unless its server stopped.\`);
    const action = (name) => \`\${ACTION_ORIGIN}/\${name}?page=\${encodeURIComponent(token)}\`;
    const spinner = connecting ? '<div class="spinner"></div>' : '';
    const reconnect = connecting
        ? ''
        : \`<a class="button primary" href="\${action('reconnect')}">\${zh ? '重新连接' : 'Reconnect'}</a>\`;`,
    'disconnectedPage.js strings'
  );
  out = replaceExact(
    out,
    `<div class="buttons">\${reconnect}<a class="button" href="\${action('close')}">Close</a></div>`,
    `<div class="buttons">\${reconnect}<a class="button" href="\${action('close')}">\${zh ? '关闭' : 'Close'}</a></div>`,
    'disconnectedPage.js close button'
  );
  return out;
}

function patchWizardHtmlJs(src) {
  if (src.includes('agyI18n_1')) {
    return src;
  }
  let out = src;
  out = replaceExact(
    out,
    'Object.defineProperty(exports, "__esModule", { value: true });',
    'Object.defineProperty(exports, "__esModule", { value: true });\nconst agyI18n_1 = require("../i18n/runtime");',
    'wizardHtml.js import runtime'
  );
  out = replaceExact(
    out,
    `<div class="text" style="font-size: 13px; opacity: 0.6; letter-spacing: 0.03em;">Setting up…</div>`,
    `<div class="text" style="font-size: 13px; opacity: 0.6; letter-spacing: 0.03em;">\${agyI18n_1.isChinese() ? '正在初始化…' : 'Setting up…'}</div>`,
    'wizardHtml.js setup'
  );
  out = replaceExact(
    out,
    `      <h1>Welcome to the new Antigravity!</h1>
      <p>Antigravity has been redesigned to put agents first with new capabilities. If you'd still like a code editor, you can download it as a separate app named <b>Antigravity IDE</b>.</p>
      
      <label class="checkbox-label">
        <input type="checkbox" id="chk-download" checked>
        <span class="custom-checkbox"></span>
        <span>Download the Antigravity IDE</span>
      </label>

      <div class="button-group">
        <button class="btn-primary" id="btn-skip">Explore the new Antigravity</button>
      </div>`,
    `      <h1>\${agyI18n_1.isChinese() ? '欢迎使用全新 Antigravity！' : 'Welcome to the new Antigravity!'}</h1>
      <p>\${agyI18n_1.isChinese() ? 'Antigravity 已重新设计为以智能体为核心的全新开发平台。如果你仍需要传统代码编辑器，可单独下载安装 <b>Antigravity IDE</b>。' : "Antigravity has been redesigned to put agents first with new capabilities. If you'd still like a code editor, you can download it as a separate app named <b>Antigravity IDE</b>."}</p>
      
      <label class="checkbox-label">
        <input type="checkbox" id="chk-download" checked>
        <span class="custom-checkbox"></span>
        <span>\${agyI18n_1.isChinese() ? '同时下载 Antigravity IDE' : 'Download the Antigravity IDE'}</span>
      </label>

      <div class="button-group">
        <button class="btn-primary" id="btn-skip">\${agyI18n_1.isChinese() ? '开始探索全新 Antigravity' : 'Explore the new Antigravity'}</button>
      </div>`,
    'wizardHtml.js welcome'
  );
  return out;
}

function patchPreloadJs(src, { domTranslatorJs, uiExactJson, uiRegexJson }) {
  if (src.includes('/* agy-i18n-preload */')) {
    return src;
  }
  const exactObj = JSON.parse(uiExactJson);
  const regexArr = JSON.parse(uiRegexJson);
  const sanitizedTranslator = domTranslatorJs
    .replace("require('./ui-exact.json')", 'null')
    .replace("require('./ui-regex.json')", 'null');

  const bundledBlock = [
    '',
    '/* agy-i18n-preload */',
    ';(function () {',
    '  try {',
    `    const __AGY_UI_EXACT__ = ${JSON.stringify(exactObj)};`,
    `    const __AGY_UI_REGEX__ = ${JSON.stringify(regexArr)};`,
    sanitizedTranslator,
    '  } catch (err) {',
    "    console.error('[agy-i18n] Failed to init inline dom-translator:', err);",
    '  }',
    '})();',
    '',
  ].join('\n');

  return src.trimEnd() + bundledBlock;
}

export function buildLocalizedAsar({ inputPath, outputPath }) {
  const resolvedInput = resolveInputAsar(inputPath);
  const resolvedOutput = outputPath || path.join(ROOT_DIR, 'dist_out', 'app.asar');

  console.log(`[build] Source app.asar : ${resolvedInput}`);
  const archive = readAsar(resolvedInput);
  const { files } = archive;

  // 1. Read upstream package.json and resolve original entry point automatically
  const pkg = JSON.parse(getText(files, 'package.json'));
  let origMain = typeof pkg.main === 'string' && pkg.main.trim() ? pkg.main.trim() : 'dist/main.js';
  if (origMain === BOOTSTRAP_ENTRY) {
    if (files.has(META_PATH)) {
      const existingMeta = JSON.parse(getText(files, META_PATH));
      origMain =
        typeof existingMeta.origMain === 'string' && existingMeta.origMain.trim()
          ? existingMeta.origMain.trim()
          : 'dist/main.js';
    } else {
      origMain = 'dist/main.js';
    }
  }
  const appVersion = String(pkg.version || '');

  // Redirect Electron entry point to our version-independent bootstrapper
  pkg.main = BOOTSTRAP_ENTRY;
  setText(files, 'package.json', JSON.stringify(pkg, null, 2) + '\n');
  setText(
    files,
    META_PATH,
    JSON.stringify({ origMain, appVersion, patchedBy: 'antigravity-zh-cn' }, null, 2) + '\n'
  );

  // 2. Copy bootstrapper, runtime, DOM translator, and dictionaries into dist/i18n/
  const bootstrapJs = fs.readFileSync(path.join(ROOT_DIR, 'src', 'bootstrap.js'), 'utf8');
  const runtimeJs = fs.readFileSync(path.join(ROOT_DIR, 'src', 'i18n-runtime.js'), 'utf8');
  const domTranslatorJs = fs.readFileSync(path.join(ROOT_DIR, 'src', 'dom-translator.js'), 'utf8');
  const shellDictJson = fs.readFileSync(path.join(ROOT_DIR, 'dict', 'shell-zh-cn.json'), 'utf8');
  const uiExactJson = fs.readFileSync(path.join(ROOT_DIR, 'dict', 'ui-exact.json'), 'utf8');
  const uiRegexJson = fs.readFileSync(path.join(ROOT_DIR, 'dict', 'ui-regex.json'), 'utf8');

  setText(files, BOOTSTRAP_ENTRY, bootstrapJs);
  setText(files, 'dist/i18n/runtime.js', runtimeJs);
  setText(files, 'dist/i18n/dom-translator.js', domTranslatorJs);
  setText(files, 'dist/i18n/shell-zh-cn.json', shellDictJson);
  setText(files, 'dist/i18n/ui-exact.json', uiExactJson);
  setText(files, 'dist/i18n/ui-regex.json', uiRegexJson);

  // 3. Auto-discover Hub preload script and append sandbox-safe inline DOM translator
  const preloadPath = findPreloadPath(files);
  const patchedPreload = patchPreloadJs(normalizeCrLfToLf(getText(files, preloadPath)), {
    domTranslatorJs,
    uiExactJson,
    uiRegexJson,
  });
  if (/require\(['"]\.\//.test(patchedPreload)) {
    throw new Error(`Sandboxed ${preloadPath} must not contain relative require() calls`);
  }
  setText(files, preloadPath, patchedPreload, Boolean(files.get(preloadPath)?.executable));

  // 4. Optional soft patches for standalone HTML helper pages (never fail build if upstream changed them)
  trySoftPatch(files, 'dist/provisionSplash.js', patchProvisionSplashJs, 'provisionSplash.js');
  trySoftPatch(files, 'dist/remote/disconnectedPage.js', patchDisconnectedPageJs, 'disconnectedPage.js');
  trySoftPatch(files, 'dist/ideInstall/wizardHtml.js', patchWizardHtmlJs, 'wizardHtml.js');

  // 5. Write output ASAR and round-trip verify
  writeAsar(resolvedOutput, archive);
  const verify = readAsar(resolvedOutput);
  const verifyPkg = JSON.parse(verify.files.get('package.json').buffer.toString('utf8'));
  const exactCount = Object.keys(JSON.parse(uiExactJson)).length;
  const regexCount = JSON.parse(uiRegexJson).length;
  const shellCount = Object.keys(JSON.parse(shellDictJson).exact || {}).length;

  console.log(`[build] Detected app    : ${verifyPkg.productName || verifyPkg.name} v${appVersion}`);
  console.log(`[build] Entry redirect  : ${origMain} -> ${verifyPkg.main}`);
  console.log(`[build] Hub preload     : ${preloadPath}`);
  console.log(`[build] Packed files    : ${verify.files.size} (unpacked preserved: ${verify.unpackedMeta.size})`);
  console.log(`[build] Dict entries    : UI exact=${exactCount}, UI regex=${regexCount}, Shell=${shellCount}`);
  console.log(`[build] Output app.asar : ${resolvedOutput}`);
  return resolvedOutput;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  buildLocalizedAsar({ inputPath: args.input, outputPath: args.output });
}
