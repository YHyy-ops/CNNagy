import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const BLOCK_SIZE = 4 * 1024 * 1024;

function computeIntegrity(buf) {
  const hash = crypto.createHash('sha256').update(buf).digest('hex');
  const blocks = [];
  if (buf.length === 0) {
    blocks.push(hash);
  } else {
    for (let i = 0; i < buf.length; i += BLOCK_SIZE) {
      const slice = buf.subarray(i, Math.min(i + BLOCK_SIZE, buf.length));
      blocks.push(crypto.createHash('sha256').update(slice).digest('hex'));
    }
  }
  return {
    algorithm: 'SHA256',
    hash,
    blockSize: BLOCK_SIZE,
    blocks,
  };
}

/**
 * Reads an ASAR archive into memory (header tree + packed file buffers).
 * Unpacked entries keep their original metadata without needing disk access.
 */
export function readAsar(asarPath) {
  const fd = fs.openSync(asarPath, 'r');
  try {
    const headerPrefix = Buffer.alloc(16);
    fs.readSync(fd, headerPrefix, 0, 16, 0);
    const u0 = headerPrefix.readUInt32LE(0);
    const u1 = headerPrefix.readUInt32LE(4);
    const u2 = headerPrefix.readUInt32LE(8);
    const strLen = headerPrefix.readUInt32LE(12);
    if (u0 !== 4 || u1 < u2 || strLen > u2) {
      throw new Error(`Invalid ASAR header in ${asarPath}`);
    }

    const jsonBuf = Buffer.alloc(strLen);
    fs.readSync(fd, jsonBuf, 0, strLen, 16);
    const header = JSON.parse(jsonBuf.toString('utf8'));
    const dataBase = 8 + u1;

    const files = new Map();
    const unpackedMeta = new Map();

    function walk(node, prefix) {
      const children = node.files || {};
      for (const [name, entry] of Object.entries(children)) {
        const rel = prefix ? `${prefix}/${name}` : name;
        if (entry.files) {
          walk(entry, rel);
        } else if (entry.unpacked) {
          unpackedMeta.set(rel, { ...entry });
        } else {
          const offset = Number(entry.offset);
          const size = Number(entry.size);
          const buf = Buffer.alloc(size);
          if (size > 0) {
            fs.readSync(fd, buf, 0, size, dataBase + offset);
          }
          files.set(rel, {
            buffer: buf,
            executable: Boolean(entry.executable),
          });
        }
      }
    }

    walk(header, '');
    return { files, unpackedMeta };
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Serializes packed buffers and unpacked metadata back into a valid ASAR file
 * with Chromium Pickle 4-byte alignment and SHA-256 block integrity metadata.
 */
export function writeAsar(asarPath, { files, unpackedMeta }) {
  const root = { files: {} };
  const orderedBuffers = [];
  let currentOffset = 0;

  function ensureDirNode(parts) {
    let curr = root;
    for (const part of parts) {
      if (!curr.files[part]) {
        curr.files[part] = { files: {} };
      }
      curr = curr.files[part];
    }
    return curr;
  }

  const allPaths = Array.from(new Set([...files.keys(), ...unpackedMeta.keys()])).sort();

  for (const relPath of allPaths) {
    const norm = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
    const parts = norm.split('/');
    const fileName = parts.pop();
    const parent = ensureDirNode(parts);

    if (files.has(relPath)) {
      const { buffer, executable } = files.get(relPath);
      const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
      const entry = {
        size: buf.length,
        offset: String(currentOffset),
        integrity: computeIntegrity(buf),
      };
      if (executable) {
        entry.executable = true;
      }
      parent.files[fileName] = entry;
      orderedBuffers.push(buf);
      currentOffset += buf.length;
    } else {
      parent.files[fileName] = { ...unpackedMeta.get(relPath) };
    }
  }

  const jsonBuf = Buffer.from(JSON.stringify(root), 'utf8');
  const strLen = jsonBuf.length;
  const padLen = (4 - (strLen % 4)) % 4;
  const u2 = 4 + strLen + padLen;
  const u1 = 4 + u2;

  const headerBuf = Buffer.alloc(16 + strLen + padLen, 0);
  headerBuf.writeUInt32LE(4, 0);
  headerBuf.writeUInt32LE(u1, 4);
  headerBuf.writeUInt32LE(u2, 8);
  headerBuf.writeUInt32LE(strLen, 12);
  jsonBuf.copy(headerBuf, 16);

  fs.mkdirSync(path.dirname(asarPath), { recursive: true });
  const outFd = fs.openSync(asarPath, 'w');
  try {
    fs.writeSync(outFd, headerBuf, 0, headerBuf.length);
    for (const buf of orderedBuffers) {
      if (buf.length > 0) {
        fs.writeSync(outFd, buf, 0, buf.length);
      }
    }
  } finally {
    fs.closeSync(outFd);
  }
}

/**
 * Extracts all packed entries from an ASAR file into a directory (for inspection/debugging).
 */
export function extractAsar(asarPath, outDir) {
  const { files } = readAsar(asarPath);
  for (const [relPath, { buffer }] of files.entries()) {
    const dest = path.join(outDir, relPath);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, buffer);
  }
}
