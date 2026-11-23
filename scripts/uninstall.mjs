import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { resolveDefaultAntigravityResourcesDir } from './build.mjs';

function parseArgs(argv) {
  const opts = {
    resourcesDir: '',
    relaunch: argv.includes('--relaunch'),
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
  return false;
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

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const resourcesDir = opts.resourcesDir || resolveDefaultAntigravityResourcesDir();
  const targetAsar = path.join(resourcesDir, 'app.asar');
  const backupAsar = path.join(resourcesDir, 'app.asar.bak');

  if (!fs.existsSync(backupAsar)) {
    throw new Error(`未找到原始备份文件：${backupAsar}`);
  }

  if (!waitUntilExited(3000)) {
    console.error('[uninstall] 检测到 Antigravity.exe 仍在运行！请先完全退出 Antigravity 后再还原。');
    process.exit(1);
  }

  console.log(`[uninstall] Restoring original app.asar from ${backupAsar}`);
  fs.copyFileSync(backupAsar, targetAsar);
  console.log('[uninstall] 已成功还原为原始英文版 Antigravity！');

  if (opts.relaunch && process.platform === 'win32') {
    const exePath = path.join(path.dirname(resourcesDir), 'Antigravity.exe');
    if (fs.existsSync(exePath)) {
      const child = spawn(exePath, [], { detached: true, stdio: 'ignore' });
      child.unref();
    }
  }
}

main();
