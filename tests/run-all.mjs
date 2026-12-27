import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const PG_BIN = 'C:\\Program Files\\PostgreSQL\\18\\bin';
const PG_PORT = 55432;
const SERVER1_PORT = 33000;
const SERVER2_PORT = 33001;

function waitForPort(port, host = '127.0.0.1', timeoutMs = 15000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const sock = net.createConnection({ port, host });
      sock.once('connect', () => {
        sock.destroy();
        resolve();
      });
      sock.once('error', () => {
        sock.destroy();
        if (Date.now() - start > timeoutMs) {
          reject(new Error(`Timed out waiting for ${host}:${port}`));
        } else {
          setTimeout(attempt, 200);
        }
      });
    };
    attempt();
  });
}

async function waitForHealth(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${url}/api/health`);
      if (res.ok) return;
    } catch {
      // keep polling
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for health check at ${url}`);
}

function startInlineRespServer() {
  const kv = new Map();
  const channels = new Map();

  const parse = (buf) => {
    const cmds = [];
    let off = 0;
    while (off < buf.length) {
      if (buf[off] !== 0x2a) {
        const nl = buf.indexOf('\r\n', off);
        if (nl === -1) break;
        const line = buf.slice(off, nl).toString('utf8').trim();
        if (line) cmds.push(line.split(/\s+/));
        off = nl + 2;
        continue;
      }
      const startOff = off;
      const headEnd = buf.indexOf('\r\n', off);
      if (headEnd === -1) break;
      const count = Number(buf.slice(off + 1, headEnd).toString('utf8'));
      off = headEnd + 2;
      const args = [];
      let incomplete = false;
      for (let i = 0; i < count; i += 1) {
        if (off >= buf.length || buf[off] !== 0x24) {
          incomplete = true;
          break;
        }
        const lenEnd = buf.indexOf('\r\n', off);
        if (lenEnd === -1) {
          incomplete = true;
          break;
        }
        const len = Number(buf.slice(off + 1, lenEnd).toString('utf8'));
        const ds = lenEnd + 2;
        const de = ds + len;
        if (de + 2 > buf.length) {
          incomplete = true;
          break;
        }
        args.push(buf.slice(ds, de).toString('utf8'));
        off = de + 2;
      }
      if (incomplete) {
        off = startOff;
        break;
      }
      cmds.push(args);
    }
    return { cmds, rem: buf.slice(off) };
  };

  const bulk = (s) => (s === null ? '$-1\r\n' : `$${Buffer.byteLength(s, 'utf8')}\r\n${s}\r\n`);
  const getEntry = (k) => {
    const e = kv.get(k);
    if (!e) return null;
    if (e.expiresAt !== null && Date.now() >= e.expiresAt) {
      kv.delete(k);
      return null;
    }
    return e;
  };

  const server = net.createServer((socket) => {
    let buf = Buffer.alloc(0);
    const subs = new Set();
    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      const { cmds, rem } = parse(buf);
      buf = rem;
      for (const args of cmds) {
        if (!args.length) continue;
        const cmd = args[0].toUpperCase();
        if (cmd === 'PING') socket.write(args[1] ? bulk(args[1]) : '+PONG\r\n');
        else if (cmd === 'ECHO') socket.write(bulk(args[1] ?? ''));
        else if (cmd === 'INFO') socket.write(bulk('redis_version:7.0.0\r\nrole:master\r\n'));
        else if (cmd === 'QUIT') {
          socket.write('+OK\r\n');
          socket.end();
        } else if (cmd === 'SUBSCRIBE') {
          for (let i = 1; i < args.length; i += 1) {
            const ch = args[i];
            if (!channels.has(ch)) channels.set(ch, new Set());
            channels.get(ch).add(socket);
            subs.add(ch);
            socket.write(`*3\r\n${bulk('subscribe')}${bulk(ch)}:${subs.size}\r\n`);
          }
        } else if (cmd === 'UNSUBSCRIBE') {
          const list = args.length > 1 ? args.slice(1) : Array.from(subs);
          for (const ch of list) {
            channels.get(ch)?.delete(socket);
            subs.delete(ch);
            socket.write(`*3\r\n${bulk('unsubscribe')}${bulk(ch)}:${subs.size}\r\n`);
          }
        } else if (cmd === 'PUBLISH') {
          const ch = args[1] ?? '';
          const msg = args[2] ?? '';
          const set = channels.get(ch);
          let n = 0;
          if (set) {
            const frame = `*3\r\n${bulk('message')}${bulk(ch)}${bulk(msg)}`;
            for (const s of set) {
              if (!s.destroyed) {
                s.write(frame);
                n += 1;
              }
            }
          }
          socket.write(`:${n}\r\n`);
        } else if (cmd === 'INCR') {
          const k = args[1];
          const e = getEntry(k);
          const v = e ? Number(e.value) + 1 : 1;
          kv.set(k, { value: String(v), expiresAt: e ? e.expiresAt : null });
          socket.write(`:${v}\r\n`);
        } else if (cmd === 'PEXPIRE') {
          const e = getEntry(args[1]);
          if (!e) socket.write(':0\r\n');
          else {
            e.expiresAt = Date.now() + Number(args[2]);
            socket.write(':1\r\n');
          }
        } else if (cmd === 'PTTL') {
          const e = getEntry(args[1]);
          if (!e) socket.write(':-2\r\n');
          else if (e.expiresAt === null) socket.write(':-1\r\n');
          else socket.write(`:${Math.max(0, e.expiresAt - Date.now())}\r\n`);
        } else if (cmd === 'GET') {
          const e = getEntry(args[1]);
          socket.write(bulk(e ? e.value : null));
        } else if (cmd === 'SET') {
          kv.set(args[1], { value: args[2] ?? '', expiresAt: null });
          socket.write('+OK\r\n');
        } else if (cmd === 'DEL') {
          let d = 0;
          for (let i = 1; i < args.length; i += 1) if (kv.delete(args[i])) d += 1;
          socket.write(`:${d}\r\n`);
        } else {
          socket.write('+OK\r\n');
        }
      }
    });
    const cleanup = () => {
      for (const ch of subs) channels.get(ch)?.delete(socket);
      subs.clear();
    };
    socket.on('close', cleanup);
    socket.on('error', cleanup);
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        url: `redis://127.0.0.1:${addr.port}`,
        close: () => new Promise((r) => server.close(() => r())),
      });
    });
  });
}

async function main() {
  const pgDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'krikbuzz-pg-'));
  let pgProc = null;
  let resp = null;
  let s1 = null;
  let s2 = null;
  let exitCode = 1;

  try {
    console.log(`[Verify] Initializing ephemeral PostgreSQL 18 cluster at ${pgDataDir}`);
    const init = spawnSync(
      path.join(PG_BIN, 'initdb.exe'),
      ['-D', pgDataDir, '-U', 'krikbuzz', '-A', 'trust', '--encoding=UTF8', '--no-locale'],
      { stdio: 'pipe', encoding: 'utf8' }
    );
    if (init.status !== 0) {
      throw new Error(`initdb failed: ${init.stderr || init.stdout}`);
    }

    console.log(`[Verify] Starting PostgreSQL 18 on 127.0.0.1:${PG_PORT}`);
    pgProc = spawn(
      path.join(PG_BIN, 'postgres.exe'),
      ['-D', pgDataDir, '-p', String(PG_PORT), '-h', '127.0.0.1', '-c', 'unix_socket_directories='],
      { stdio: ['ignore', 'pipe', 'pipe'] }
    );
    pgProc.stderr.on('data', (d) => {
      const msg = d.toString();
      if (/FATAL|ERROR/.test(msg)) console.error('[pg]', msg.trim());
    });
    await waitForPort(PG_PORT);
    // Wait until PostgreSQL finishes startup recovery before running createdb
    for (let i = 0; i < 30; i += 1) {
      const ready = spawnSync(
        path.join(PG_BIN, 'pg_isready.exe'),
        ['-h', '127.0.0.1', '-p', String(PG_PORT), '-U', 'krikbuzz'],
        { stdio: 'ignore' }
      );
      if (ready.status === 0) break;
      await new Promise((r) => setTimeout(r, 200));
    }

    const createdb = spawnSync(
      path.join(PG_BIN, 'createdb.exe'),
      ['-h', '127.0.0.1', '-p', String(PG_PORT), '-U', 'krikbuzz', 'krikbuzz'],
      { stdio: 'pipe', encoding: 'utf8' }
    );
    if (createdb.status !== 0) {
      throw new Error(`createdb failed: ${createdb.stderr || createdb.stdout}`);
    }

    resp = await startInlineRespServer();
    console.log(`[Verify] Started embedded TCP RESP2 Redis server at ${resp.url}`);

    const dbUrl = `postgresql://krikbuzz@127.0.0.1:${PG_PORT}/krikbuzz`;
    const commonEnv = {
      ...process.env,
      DATABASE_URL: dbUrl,
      REDIS_URL: resp.url,
      JWT_SECRET: 'test-jwt-secret-krikbuzz-2026',
      ADMIN_EMAIL: 'admin@krikbuzz.live',
      ADMIN_PASSWORD: 'Admin@1234',
      ADMIN_NAME: 'Match Admin',
      DEMO_SIMULATOR_ENABLED: 'true',
      DEMO_BALL_INTERVAL_MS: '2500',
    };

    console.log(`[Verify] Launching Server Instance 1 on ${SERVER1_PORT}`);
    s1 = spawn(process.execPath, [path.join(ROOT, 'server', 'dist', 'index.js')], {
      cwd: path.join(ROOT, 'server'),
      env: { ...commonEnv, PORT: String(SERVER1_PORT), HOST: '127.0.0.1' },
      stdio: 'inherit',
    });

    console.log(`[Verify] Launching Server Instance 2 on ${SERVER2_PORT} (for G1 multi-instance test)`);
    s2 = spawn(process.execPath, [path.join(ROOT, 'server', 'dist', 'index.js')], {
      cwd: path.join(ROOT, 'server'),
      env: {
        ...commonEnv,
        PORT: String(SERVER2_PORT),
        HOST: '127.0.0.1',
        DEMO_SIMULATOR_ENABLED: 'false',
      },
      stdio: 'inherit',
    });

    const url1 = `http://127.0.0.1:${SERVER1_PORT}`;
    const url2 = `http://127.0.0.1:${SERVER2_PORT}`;
    await Promise.all([waitForHealth(url1), waitForHealth(url2)]);
    console.log('[Verify] Both server instances healthy! Running Vitest contract suite...');

    const vitestProc = spawn(
      process.execPath,
      [path.join(ROOT, 'tests', 'node_modules', 'vitest', 'vitest.mjs'), 'run', '--reporter=verbose'],
      {
        cwd: path.join(ROOT, 'tests'),
        env: {
          ...process.env,
          TEST_BASE_URL: url1,
          TEST_BASE_URL_2: url2,
          ADMIN_EMAIL: 'admin@krikbuzz.live',
          ADMIN_PASSWORD: 'Admin@1234',
        },
        stdio: 'inherit',
      }
    );
    exitCode = await new Promise((resolve) => {
      vitestProc.on('exit', (code) => resolve(code ?? 1));
      vitestProc.on('error', () => resolve(1));
    });
  } finally {
    console.log('[Verify] Cleaning up test processes...');
    if (s1 && !s1.killed) s1.kill('SIGTERM');
    if (s2 && !s2.killed) s2.kill('SIGTERM');
    if (resp) await resp.close();
    if (pgProc && !pgProc.killed) {
      spawnSync(path.join(PG_BIN, 'pg_ctl.exe'), ['stop', '-D', pgDataDir, '-m', 'fast'], {
        stdio: 'ignore',
      });
      await new Promise((r) => setTimeout(r, 800));
      if (!pgProc.killed) pgProc.kill('SIGKILL');
    }
    try {
      fs.rmSync(pgDataDir, { recursive: true, force: true });
    } catch {
      // ignore temp cleanup lock on Windows
    }
  }

  process.exit(exitCode);
}

main().catch((err) => {
  console.error('[Verify FATAL]', err);
  process.exit(1);
});
