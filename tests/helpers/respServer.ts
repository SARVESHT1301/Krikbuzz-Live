import net from 'node:net';

/**
 * Lightweight TCP RESP2 server used strictly by local tests when no external
 * Redis daemon is running on localhost:6379. Allows the unmodified production
 * `ioredis` client to exercise real TCP Pub/Sub and INCR/PEXPIRE rate limiting.
 */
function parseRespCommands(buffer: Buffer): { commands: string[][]; remaining: Buffer } {
  const commands: string[][] = [];
  let offset = 0;

  while (offset < buffer.length) {
    if (buffer[offset] !== 0x2a /* '*' */) {
      const nl = buffer.indexOf('\r\n', offset);
      if (nl === -1) break;
      const line = buffer.slice(offset, nl).toString('utf8').trim();
      if (line) commands.push(line.split(/\s+/));
      offset = nl + 2;
      continue;
    }

    const startOffset = offset;
    const headerEnd = buffer.indexOf('\r\n', offset);
    if (headerEnd === -1) break;
    const count = Number(buffer.slice(offset + 1, headerEnd).toString('utf8'));
    offset = headerEnd + 2;

    const args: string[] = [];
    let incomplete = false;

    for (let i = 0; i < count; i += 1) {
      if (offset >= buffer.length || buffer[offset] !== 0x24 /* '$' */) {
        incomplete = true;
        break;
      }
      const lenEnd = buffer.indexOf('\r\n', offset);
      if (lenEnd === -1) {
        incomplete = true;
        break;
      }
      const len = Number(buffer.slice(offset + 1, lenEnd).toString('utf8'));
      const dataStart = lenEnd + 2;
      const dataEnd = dataStart + len;
      if (dataEnd + 2 > buffer.length) {
        incomplete = true;
        break;
      }
      args.push(buffer.slice(dataStart, dataEnd).toString('utf8'));
      offset = dataEnd + 2;
    }

    if (incomplete) {
      offset = startOffset;
      break;
    }
    commands.push(args);
  }

  return { commands, remaining: buffer.slice(offset) };
}

function bulk(str: string | null): string {
  if (str === null) return '$-1\r\n';
  return `$${Buffer.byteLength(str, 'utf8')}\r\n${str}\r\n`;
}

export interface EmbeddedRespServer {
  url: string;
  close: () => Promise<void>;
}

export async function startEmbeddedRespServer(): Promise<EmbeddedRespServer> {
  const kv = new Map<string, { value: string; expiresAt: number | null }>();
  const channels = new Map<string, Set<net.Socket>>();

  const getEntry = (key: string) => {
    const entry = kv.get(key);
    if (!entry) return null;
    if (entry.expiresAt !== null && Date.now() >= entry.expiresAt) {
      kv.delete(key);
      return null;
    }
    return entry;
  };

  const server = net.createServer((socket) => {
    let buf: Buffer = Buffer.alloc(0);
    const socketChannels = new Set<string>();

    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      const parsed = parseRespCommands(buf);
      buf = parsed.remaining;

      for (const args of parsed.commands) {
        if (args.length === 0) continue;
        const cmd = args[0].toUpperCase();

        switch (cmd) {
          case 'PING':
            socket.write(args[1] ? bulk(args[1]) : '+PONG\r\n');
            break;
          case 'ECHO':
            socket.write(bulk(args[1] ?? ''));
            break;
          case 'CLIENT':
          case 'SELECT':
          case 'AUTH':
            socket.write('+OK\r\n');
            break;
          case 'INFO':
            socket.write(bulk('redis_version:7.0.0\r\nrole:master\r\n'));
            break;
          case 'QUIT':
            socket.write('+OK\r\n');
            socket.end();
            break;
          case 'SUBSCRIBE': {
            for (let i = 1; i < args.length; i += 1) {
              const ch = args[i];
              let set = channels.get(ch);
              if (!set) {
                set = new Set();
                channels.set(ch, set);
              }
              set.add(socket);
              socketChannels.add(ch);
              socket.write(`*3\r\n${bulk('subscribe')}${bulk(ch)}:${socketChannels.size}\r\n`);
            }
            break;
          }
          case 'UNSUBSCRIBE': {
            const list = args.length > 1 ? args.slice(1) : Array.from(socketChannels);
            for (const ch of list) {
              channels.get(ch)?.delete(socket);
              socketChannels.delete(ch);
              socket.write(`*3\r\n${bulk('unsubscribe')}${bulk(ch)}:${socketChannels.size}\r\n`);
            }
            break;
          }
          case 'PUBLISH': {
            const ch = args[1] ?? '';
            const msg = args[2] ?? '';
            const subs = channels.get(ch);
            let delivered = 0;
            if (subs) {
              const frame = `*3\r\n${bulk('message')}${bulk(ch)}${bulk(msg)}`;
              for (const s of subs) {
                if (!s.destroyed) {
                  s.write(frame);
                  delivered += 1;
                }
              }
            }
            socket.write(`:${delivered}\r\n`);
            break;
          }
          case 'INCR': {
            const key = args[1];
            const existing = getEntry(key);
            const nextVal = existing ? Number(existing.value) + 1 : 1;
            kv.set(key, {
              value: String(nextVal),
              expiresAt: existing ? existing.expiresAt : null,
            });
            socket.write(`:${nextVal}\r\n`);
            break;
          }
          case 'PEXPIRE': {
            const key = args[1];
            const ms = Number(args[2]);
            const existing = getEntry(key);
            if (!existing) {
              socket.write(':0\r\n');
            } else {
              existing.expiresAt = Date.now() + ms;
              socket.write(':1\r\n');
            }
            break;
          }
          case 'EXPIRE': {
            const key = args[1];
            const secs = Number(args[2]);
            const existing = getEntry(key);
            if (!existing) {
              socket.write(':0\r\n');
            } else {
              existing.expiresAt = Date.now() + secs * 1000;
              socket.write(':1\r\n');
            }
            break;
          }
          case 'PTTL': {
            const key = args[1];
            const existing = getEntry(key);
            if (!existing) socket.write(':-2\r\n');
            else if (existing.expiresAt === null) socket.write(':-1\r\n');
            else socket.write(`:${Math.max(0, existing.expiresAt - Date.now())}\r\n`);
            break;
          }
          case 'TTL': {
            const key = args[1];
            const existing = getEntry(key);
            if (!existing) socket.write(':-2\r\n');
            else if (existing.expiresAt === null) socket.write(':-1\r\n');
            else socket.write(`:${Math.max(0, Math.ceil((existing.expiresAt - Date.now()) / 1000))}\r\n`);
            break;
          }
          case 'GET': {
            const existing = getEntry(args[1]);
            socket.write(bulk(existing ? existing.value : null));
            break;
          }
          case 'SET': {
            kv.set(args[1], { value: args[2] ?? '', expiresAt: null });
            socket.write('+OK\r\n');
            break;
          }
          case 'DEL': {
            let deleted = 0;
            for (let i = 1; i < args.length; i += 1) {
              if (kv.delete(args[i])) deleted += 1;
            }
            socket.write(`:${deleted}\r\n`);
            break;
          }
          default:
            socket.write('+OK\r\n');
            break;
        }
      }
    });

    const cleanup = () => {
      for (const ch of socketChannels) {
        channels.get(ch)?.delete(socket);
      }
      socketChannels.clear();
    };
    socket.on('close', cleanup);
    socket.on('error', cleanup);
  });

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });

  const addr = server.address() as net.AddressInfo;
  return {
    url: `redis://127.0.0.1:${addr.port}`,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  };
}
