import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readAsar } from '../src/asar-codec.mjs';
import { buildLocalizedAsar, resolveDefaultAntigravityResourcesDir } from './build.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

function parseArgs(argv) {
  const opts = {
    resourcesDir: '',
    relaunch: argv.includes('--relaunch'),
    skipBuild: argv.includes('--no-build'),
  };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--resources' && argv[i + 1]) {
      opts.resourcesDir = argv[++i];
    }
  }
  return opts;
}

function isAntigravityRunning() {
  if (process.platform === 'win32') {
    const out = execFileSync('tasklist', ['/FI', 'IMAGENAME eq Antigravity.exe', '/NH'], { encoding: 'utf8' });
    return out.toLowerCase().includes('antigravity.exe');
  }
  if (process.platform === 'darwin') {
    try {
      execFileSync('pgrep', ['-x', 'Antigravity']);
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

function isAlreadyPatched(asarPath) {
  try {
    const { files } = readAsar(asarPath);
    return files.has('dist/i18n/runtime.js');
  } catch {
    return false;
  }
}

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function waitUntilExited(maxWaitMs = 3000) {
  const deadline = Date.now() + maxWaitMs;
  while (isAntigravityRunning()) {
    if (Date.now() >= deadline) {
      return false;
    }
    sleepSync(500);
  }
  return true;
}

function findExePath(resourcesDir) {
  const appRoot = path.dirname(resourcesDir);
  if (process.platform === 'win32') {
    const exe = path.join(appRoot, 'Antigravity.exe');
    return fs.existsSync(exe) ? exe : '';
  }
  return '';
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const resourcesDir = opts.resourcesDir || resolveDefaultAntigravityResourcesDir();
  if (!resourcesDir || !fs.existsSync(path.join(resourcesDir, 'app.asar'))) {
    throw new Error(`未找到 Antigravity 安装目录：${resourcesDir}`);
  }

  if (!waitUntilExited(3000)) {
    console.error('[install] 检测到 Antigravity.exe 仍在运行！');
    console.error('[install] 请先完全退出 Antigravity（关闭窗口并右键右下角系统托盘图标 -> Quit 退出），然后再重新运行。');
    process.exit(1);
  }

  const targetAsar = path.join(resourcesDir, 'app.asar');
  const backupAsar = path.join(resourcesDir, 'app.asar.bak');
  const builtAsar = path.join(ROOT_DIR, 'dist_out', 'app.asar');

  const targetPatched = isAlreadyPatched(targetAsar);
  let refreshedBackup = false;

  // If targetAsar is unpatched (fresh install or after official auto-update), refresh app.asar.bak
  if (!targetPatched) {
    console.log(`[install] 检测到原版 app.asar，正在备份到 -> ${backupAsar}`);
    fs.copyFileSync(targetAsar, backupAsar);
    refreshedBackup = true;
  } else if (!fs.existsSync(backupAsar)) {
    throw new Error(
      `当前 app.asar 已打过补丁，但未找到原始备份 ${backupAsar}。请先重装原版 Antigravity 或手动恢复原版 app.asar。`
    );
  } else {
    console.log(`[install] 保留现有原始备份：${backupAsar}`);
  }

  if (refreshedBackup || !opts.skipBuild || !fs.existsSync(builtAsar)) {
    buildLocalizedAsar({ inputPath: backupAsar, outputPath: builtAsar });
  }

  console.log(`[install] 正在写入汉化包 -> ${targetAsar}`);
  fs.copyFileSync(builtAsar, targetAsar);
  console.log('[install] 汉化包安装完成！');

  if (opts.relaunch) {
    const exePath = findExePath(resourcesDir);
    if (exePath) {
      console.log(`[install] 正在启动 ${exePath}...`);
      const child = spawn(exePath, [], { detached: true, stdio: 'ignore' });
      child.unref();
    }
  }
}

main();
