import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';

const BASE_URL = process.env.TEST_BASE_URL ?? 'http://127.0.0.1:3000';
const BASE_URL_2 = process.env.TEST_BASE_URL_2 ?? '';
const WS_URL = BASE_URL.replace(/^http/, 'ws');
const WS_URL_2 = BASE_URL_2 ? BASE_URL_2.replace(/^http/, 'ws') : '';

const ADMIN_EMAIL = process.env.ADMIN_EMAIL ?? 'admin@krikbuzz.live';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD ?? 'Admin@1234';

async function apiJson(
  path: string,
  options: RequestInit = {},
  baseUrl = BASE_URL
): Promise<{ status: number; data: any }> {
  const headers: Record<string, string> = {
    ...(options.headers as Record<string, string>),
  };
  if (options.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(`${baseUrl}${path}`, { ...options, headers });
  let data: any = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  return { status: res.status, data };
}

function waitForOpen(ws: WebSocket): Promise<void> {
  if (ws.readyState === WebSocket.OPEN) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const onOpen = () => {
      cleanup();
      resolve();
    };
    const onErr = (err: Error) => {
      cleanup();
      reject(err);
    };
    const cleanup = () => {
      ws.off('open', onOpen);
      ws.off('error', onErr);
    };
    ws.on('open', onOpen);
    ws.on('error', onErr);
  });
}

function waitForEvent(
  ws: WebSocket,
  predicate: (msg: any) => boolean,
  timeoutMs = 5000
): Promise<any> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.off('message', handler);
      reject(new Error(`Timed out waiting for WS event after ${timeoutMs}ms`));
    }, timeoutMs);
    const handler = (raw: WebSocket.RawData) => {
      try {
        const msg = JSON.parse(raw.toString());
        if (predicate(msg)) {
          clearTimeout(timer);
          ws.off('message', handler);
          resolve(msg);
        }
      } catch {
        // ignore non-JSON
      }
    };
    ws.on('message', handler);
  });
}

describe('Krikbuzz Live — Full Contract, Concurrency, Replay & AI Test Suite', () => {
  let adminToken = '';
  let fan1Token = '';
  let fan1Id = 0;
  let fan2Token = '';
  let fan3Token = '';
  const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const matchId = `contract-${suffix}`;
  const summaryMatchId = `summary-${suffix}`;

  beforeAll(async () => {
    // 1. Admin login using seeded env credentials
    const adminLogin = await apiJson('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
    });
    expect(adminLogin.status).toBe(200);
    expect(adminLogin.data.user.role).toBe('admin');
    adminToken = adminLogin.data.token;

    // 2. Create 3 fan accounts
    const f1 = await apiJson('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({
        email: `fan1-${suffix}@test.local`,
        password: 'Password@123',
        name: 'Fan One',
      }),
    });
    expect(f1.status).toBe(201);
    fan1Token = f1.data.token;
    fan1Id = f1.data.user.id;

    const f2 = await apiJson('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({
        email: `fan2-${suffix}@test.local`,
        password: 'Password@123',
        name: 'Fan Two',
      }),
    });
    expect(f2.status).toBe(201);
    fan2Token = f2.data.token;

    const f3 = await apiJson('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({
        email: `fan3-${suffix}@test.local`,
        password: 'Password@123',
        name: 'Fan Three',
      }),
    });
    expect(f3.status).toBe(201);
    fan3Token = f3.data.token;

    // 3. Create isolated test match
    const createRes = await apiJson('/api/matches', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        id: matchId,
        title: 'Contract Test XI vs Spec XI',
        teamA: 'India XI',
        teamB: 'Australia XI',
        maxOvers: 20,
      }),
    });
    expect(createRes.status).toBe(201);
  });

  afterAll(async () => {
    // nothing persistent left open
  });

  it('GET /api/health returns 200 { status: "ok" }', async () => {
    const res = await apiJson('/api/health');
    expect(res.status).toBe(200);
    expect(res.data).toEqual({ status: 'ok' });
  });

  it('Auth validation: duplicate signup 409, invalid input 400, bad login 401, RBAC 401/403', async () => {
    const dup = await apiJson('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({
        email: `fan1-${suffix}@test.local`,
        password: 'Password@123',
        name: 'Fan One Dup',
      }),
    });
    expect(dup.status).toBe(409);
    expect(dup.data.error).toBe('Email already registered');

    const bad = await apiJson('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({ email: 'not-an-email', password: '123', name: 'A' }),
    });
    expect(bad.status).toBe(400);

    const missingLogin = await apiJson('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: '', password: '' }),
    });
    expect(missingLogin.status).toBe(400);

    const badLogin = await apiJson('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: `fan1-${suffix}@test.local`, password: 'WrongPassword!' }),
    });
    expect(badLogin.status).toBe(401);
    expect(badLogin.data.error).toBe('Invalid email or password');

    // GET /api/auth/me session hydration check
    const meNoAuth = await apiJson('/api/auth/me');
    expect(meNoAuth.status).toBe(401);

    const meBadToken = await apiJson('/api/auth/me', {
      headers: { Authorization: 'Bearer invalid.jwt.token' },
    });
    expect(meBadToken.status).toBe(401);

    const meOk = await apiJson('/api/auth/me', {
      headers: { Authorization: `Bearer ${fan1Token}` },
    });
    expect(meOk.status).toBe(200);
    expect(meOk.data.user.email).toBe(`fan1-${suffix}@test.local`);
    expect(meOk.data.user.role).toBe('fan');

    // Public signup cannot escalate to admin
    const escalate = await apiJson('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({
        email: `sneaky-${suffix}@test.local`,
        password: 'Password@123',
        name: 'Sneaky User',
        role: 'admin',
      }),
    });
    expect(escalate.status).toBe(201);
    expect(escalate.data.user.role).toBe('fan');

    // Unauthenticated simulate -> 401
    const unauth = await apiJson(`/api/matches/${matchId}/simulate`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
    expect(unauth.status).toBe(401);

    // Fan simulate -> 403
    const forbidden = await apiJson(`/api/matches/${matchId}/simulate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${fan1Token}` },
      body: JSON.stringify({}),
    });
    expect(forbidden.status).toBe(403);
  });

  it('GET /api/matches includes always-live "demo" match with scoreboard summary fields', async () => {
    const res = await apiJson('/api/matches');
    expect(res.status).toBe(200);
    expect(Array.isArray(res.data.matches)).toBe(true);
    const demo = res.data.matches.find((m: any) => m.id === 'demo');
    expect(demo).toBeDefined();
    for (const field of [
      'runs',
      'wickets',
      'overs',
      'runRate',
      'legalBalls',
      'currentInnings',
      'currentOver',
      'status',
    ]) {
      expect(demo).toHaveProperty(field);
    }
  });

  it('Predictions: invalid bucket 400, pre-over allowed 201, duplicate 409, exact 10/3/0 scoring + over locking', async () => {
    // Invalid bucket
    const badBucket = await apiJson(`/api/matches/${matchId}/predictions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${fan1Token}` },
      body: JSON.stringify({ innings: 1, over: 0, bucket: '12-20' }),
    });
    expect(badBucket.status).toBe(400);

    // Place predictions BEFORE first ball of over 0:
    // Fan 1 picks "6-10" (will be exact: 8 runs -> 10 pts)
    // Fan 2 picks "0-5"  (adjacent -> 3 pts)
    // Fan 3 picks "11+"  (adjacent -> 3 pts)
    // Let's make Over 0 total = 4 runs so buckets spread across 10 / 3 / 0!
    // Actual = 4 runs -> "0-5" (bucket 0):
    //   Fan 2 ("0-5")  -> diff 0 -> 10 pts
    //   Fan 1 ("6-10") -> diff 1 -> 3 pts
    //   Fan 3 ("11+")  -> diff 2 -> 0 pts
    const p1 = await apiJson(`/api/matches/${matchId}/predictions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${fan1Token}` },
      body: JSON.stringify({ innings: 1, over: 0, bucket: '6-10' }),
    });
    expect(p1.status).toBe(201);

    // Duplicate prediction for same fan/over -> 409
    const p1Dup = await apiJson(`/api/matches/${matchId}/predictions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${fan1Token}` },
      body: JSON.stringify({ innings: 1, over: 0, bucket: '0-5' }),
    });
    expect(p1Dup.status).toBe(409);

    const p2 = await apiJson(`/api/matches/${matchId}/predictions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${fan2Token}` },
      body: JSON.stringify({ innings: 1, over: 0, bucket: '0-5' }),
    });
    expect(p2.status).toBe(201);

    const p3 = await apiJson(`/api/matches/${matchId}/predictions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${fan3Token}` },
      body: JSON.stringify({ innings: 1, over: 0, bucket: '11+' }),
    });
    expect(p3.status).toBe(201);

    // Record 1st legal ball (0 runs)
    const b1 = await apiJson(`/api/matches/${matchId}/simulate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ runsBatter: 0 }),
    });
    expect(b1.status).toBe(201);
    expect(b1.data.ball.seq).toBe(1);
    expect(b1.data.ball.isLegal).toBe(true);
    expect(b1.data.ball.overs).toBe('0.1');

    // Over 0 is now LOCKED -> prediction for over 0 must return 409!
    const locked = await apiJson(`/api/matches/${matchId}/predictions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${fan1Token}` },
      body: JSON.stringify({ innings: 1, over: 0, bucket: '0-5' }),
    });
    expect(locked.status).toBe(409);
    expect(locked.data.error).toMatch(/already started/i);

    // Record a WIDE (1 extra) — must NOT increment legal balls or overs!
    const wide = await apiJson(`/api/matches/${matchId}/simulate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ extraType: 'wide', runsExtras: 1 }),
    });
    expect(wide.status).toBe(201);
    expect(wide.data.ball.isLegal).toBe(false);
    expect(wide.data.ball.overs).toBe('0.1');
    expect(wide.data.ball.totalRuns).toBe(1);

    // Record a NO-BALL (1 extra + 0 bat) — must NOT increment legal balls or overs!
    const nb = await apiJson(`/api/matches/${matchId}/simulate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ extraType: 'noball', runsExtras: 1, runsBatter: 0 }),
    });
    expect(nb.status).toBe(201);
    expect(nb.data.ball.isLegal).toBe(false);
    expect(nb.data.ball.overs).toBe('0.1');
    expect(nb.data.ball.totalRuns).toBe(2);

    // Complete over 0 with 5 more legal balls (total 2 extras + 2 bat = 4 runs -> bucket "0-5")
    for (const runsBatter of [1, 0, 1, 0, 0]) {
      const r = await apiJson(`/api/matches/${matchId}/simulate`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ runsBatter }),
      });
      expect(r.status).toBe(201);
    }

    // Verify exact leaderboard scoring: Fan Two (10), Fan One (3), Fan Three (0)
    const lb = await apiJson(`/api/matches/${matchId}/leaderboard`);
    expect(lb.status).toBe(200);
    expect(lb.data.leaderboard.length).toBe(3);
    expect(lb.data.leaderboard[0].name).toBe('Fan Two');
    expect(lb.data.leaderboard[0].points).toBe(10);
    expect(lb.data.leaderboard[0].exactHits).toBe(1);

    expect(lb.data.leaderboard[1].name).toBe('Fan One');
    expect(lb.data.leaderboard[1].points).toBe(3);
    expect(lb.data.leaderboard[1].exactHits).toBe(0);

    expect(lb.data.leaderboard[2].name).toBe('Fan Three');
    expect(lb.data.leaderboard[2].points).toBe(0);
    expect(lb.data.leaderboard[2].exactHits).toBe(0);

    // Verify exact overs string after 6 legal balls (ignoring wide & noball)
    const ballsRes = await apiJson(`/api/matches/${matchId}/balls?since=0`);
    expect(ballsRes.status).toBe(200);
    expect(ballsRes.data.balls.length).toBe(8);
    expect(ballsRes.data.balls[ballsRes.data.balls.length - 1].overs).toBe('1.0');
  });

  it('Strict monotonic seq under 10 concurrent /simulate requests', async () => {
    const before = await apiJson(`/api/matches/${matchId}/balls?since=0`);
    const prevCount = before.data.balls.length;

    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        apiJson(`/api/matches/${matchId}/simulate`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${adminToken}` },
          body: JSON.stringify({ runsBatter: 1 }),
        })
      )
    );
    expect(results.every((r) => r.status === 201)).toBe(true);

    const seqs = results.map((r) => r.data.ball.seq).sort((a, b) => a - b);
    const expected = Array.from({ length: 10 }, (_, i) => prevCount + i + 1);
    expect(seqs).toEqual(expected);

    // Verify ?since= filter returns strictly seq > N sorted ASC
    const sinceRes = await apiJson(`/api/matches/${matchId}/balls?since=${prevCount}`);
    expect(sinceRes.data.balls.map((b: any) => b.seq)).toEqual(expected);
  });

  it('50 simultaneous WebSocket clients all receive a newly simulated ball within < 1000ms', async () => {
    const before = await apiJson(`/api/matches/${matchId}/balls?since=0`);
    const currentLastSeq = before.data.balls[before.data.balls.length - 1].seq;

    const clients = Array.from(
      { length: 50 },
      () => new WebSocket(`${WS_URL}/ws?matchId=${matchId}&since=${currentLastSeq}`)
    );

    await Promise.all(clients.map((ws) => waitForOpen(ws)));

    const startMs = Date.now();
    const waitAll = Promise.all(
      clients.map((ws) =>
        waitForEvent(
          ws,
          (msg) => msg.type === 'ball' && msg.seq === currentLastSeq + 1,
          1000
        )
      )
    );

    // Also verify non-blocking AI commentary arrives afterwards
    const waitCommentary = waitForEvent(
      clients[0],
      (msg) => msg.type === 'commentary' && msg.seq === currentLastSeq + 1,
      12_000
    );

    const sim = await apiJson(`/api/matches/${matchId}/simulate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ runsBatter: 6 }),
    });
    expect(sim.status).toBe(201);

    const received = await waitAll;
    const elapsedMs = Date.now() - startMs;

    expect(received.length).toBe(50);
    expect(elapsedMs).toBeLessThan(1000);
    for (const msg of received) {
      expect(msg.type).toBe('ball');
      expect(msg.seq).toBe(currentLastSeq + 1);
      expect(msg.runsBatter).toBe(6);
    }

    const comm = await waitCommentary;
    expect(typeof comm.commentary).toBe('string');
    expect(comm.commentary.length).toBeGreaterThan(10);
    // Commentary must ground in actual delivery participants
    expect(comm.commentary).toContain(received[0].batter.split(' ').pop());
    expect(comm.commentary).toContain(received[0].bowler.split(' ').pop());

    clients.forEach((ws) => ws.close());
  }, 15_000);

  it('Zero-gap, zero-duplicate reconnect replay (?since=N with concurrent N+6 ball)', async () => {
    const before = await apiJson(`/api/matches/${matchId}/balls?since=0`);
    const N = before.data.balls[before.data.balls.length - 1].seq;

    // Emit 5 balls (N+1 .. N+5) while client is disconnected
    for (let i = 0; i < 5; i += 1) {
      const r = await apiJson(`/api/matches/${matchId}/simulate`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ runsBatter: i === 4 ? 4 : 1 }),
      });
      expect(r.status).toBe(201);
    }

    // Reconnect with ?since=N AND simultaneously emit ball N+6!
    const receivedSeqs: number[] = [];
    const ws = new WebSocket(`${WS_URL}/ws?matchId=${matchId}&since=${N}`);

    const done = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Only got seqs: ${receivedSeqs}`)), 5000);
      ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString());
        if (msg.type === 'ball') {
          receivedSeqs.push(msg.seq);
          if (receivedSeqs.length === 6) {
            clearTimeout(timer);
            resolve();
          }
        }
      });
    });

    // Fire N+6 concurrently right as socket connects
    await Promise.all([
      waitForOpen(ws),
      apiJson(`/api/matches/${matchId}/simulate`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ runsBatter: 2 }),
      }),
    ]);

    await done;
    // Allow tiny settle window to catch any accidental duplicate
    await new Promise((r) => setTimeout(r, 150));
    ws.close();

    expect(receivedSeqs).toEqual([N + 1, N + 2, N + 3, N + 4, N + 5, N + 6]);
  });

  if (WS_URL_2) {
    it('Multi-instance scaling (G1): Ball simulated on Instance 1 fans out via Redis to Instance 2 WS', async () => {
      const before = await apiJson(`/api/matches/${matchId}/balls?since=0`);
      const lastSeq = before.data.balls[before.data.balls.length - 1].seq;

      const ws2 = new WebSocket(`${WS_URL_2}/ws?matchId=${matchId}&since=${lastSeq}`);
      await waitForOpen(ws2);

      const start = Date.now();
      const gotPromise = waitForEvent(
        ws2,
        (msg) => msg.type === 'ball' && msg.seq === lastSeq + 1,
        1000
      );

      const sim = await apiJson(`/api/matches/${matchId}/simulate`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ runsBatter: 4 }),
      });
      expect(sim.status).toBe(201);

      const got = await gotPromise;
      expect(Date.now() - start).toBeLessThan(1000);
      expect(got.seq).toBe(lastSeq + 1);
      expect(got.runsBatter).toBe(4);
      ws2.close();
    });
  }

  it('Chat: AI moderation blocks abusive text (422) and rate limit blocks 6th message in 10s (429)', async () => {
    // Use a fresh user so rate limit window starts clean
    const chatUser = await apiJson('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({
        email: `chatter-${suffix}@test.local`,
        password: 'Password@123',
        name: 'Chatter Box',
      }),
    });
    expect(chatUser.status).toBe(201);
    const chatToken = chatUser.data.token;

    // 1. Send toxic message -> 422
    const blocked = await apiJson(`/api/matches/${matchId}/chat`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${chatToken}` },
      body: JSON.stringify({ text: 'You are a total idiot and dumbass' }),
    });
    expect(blocked.status).toBe(422);
    expect(blocked.data.error).toMatch(/moderation/i);

    // 1b. Subtle harassment test (only flagged by live Gemini AI when GEMINI_API_KEY is active)
    if (process.env.TEST_EXPECT_LIVE_GEMINI === 'true') {
      const subtleBlocked = await apiJson(`/api/matches/${matchId}/chat`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${chatToken}` },
        body: JSON.stringify({
          text: 'Nobody wants you in this chat, go disappear forever you pathetic clown',
        }),
      });
      expect(subtleBlocked.status).toBe(422);
      expect(subtleBlocked.data.error).toMatch(/moderation/i);
    }

    // 2. Send clean valid messages up to the 5 req / 10s window limit
    const cleanCount = process.env.TEST_EXPECT_LIVE_GEMINI === 'true' ? 3 : 4;
    for (let i = 1; i <= cleanCount; i += 1) {
      const ok = await apiJson(`/api/matches/${matchId}/chat`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${chatToken}` },
        body: JSON.stringify({ text: `Great shot number ${i}!` }),
      });
      expect(ok.status).toBe(201);
    }

    // 3. 6th message within 10s -> 429
    const limited = await apiJson(`/api/matches/${matchId}/chat`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${chatToken}` },
      body: JSON.stringify({ text: 'One message too fast!' }),
    });
    expect(limited.status).toBe(429);
    expect(limited.data.error).toMatch(/rate limit/i);

    // Verify blocked message was NOT persisted
    const hist = await apiJson(`/api/matches/${matchId}/chat`);
    expect(hist.status).toBe(200);
    expect(hist.data.messages.some((m: any) => /idiot|dumbass/i.test(m.text))).toBe(false);
    expect(hist.data.messages.some((m: any) => m.text === 'Great shot number 1!')).toBe(true);
  });

  it('Grounded "Ask the Match" returns exact stats from DB and refuses unanswerable questions', async () => {
    const statsRes = await apiJson(`/api/matches/${matchId}/stats`);
    expect(statsRes.status).toBe(200);
    const expectedTop = statsRes.data.stats.battingScorecard[0];
    expect(expectedTop).toBeDefined();

    const topAsk = await apiJson(`/api/matches/${matchId}/ask`, {
      method: 'POST',
      body: JSON.stringify({ question: 'Who is the top scorer?' }),
    });
    expect(topAsk.status).toBe(200);
    expect(topAsk.data.answer).toContain(expectedTop.batter);
    expect(topAsk.data.answer).toContain(String(expectedTop.runs));

    const weatherAsk = await apiJson(`/api/matches/${matchId}/ask`, {
      method: 'POST',
      body: JSON.stringify({ question: 'What is the stadium weather?' }),
    });
    expect(weatherAsk.status).toBe(200);
    expect(weatherAsk.data.answer).toMatch(
      /does not contain|not contain|not in|not available|no information|cannot answer|don't have/i
    );

    const careerAsk = await apiJson(`/api/matches/${matchId}/ask`, {
      method: 'POST',
      body: JSON.stringify({ question: 'How many centuries has Virat Kohli scored in his career?' }),
    });
    expect(careerAsk.status).toBe(200);
    expect(careerAsk.data.answer).toMatch(
      /does not contain|not contain|not in|not available|no information|cannot answer|don't have|only.*current/i
    );

    const nextOverAsk = await apiJson(`/api/matches/${matchId}/ask`, {
      method: 'POST',
      body: JSON.stringify({ question: 'Who will bowl the next over?' }),
    });
    expect(nextOverAsk.status).toBe(200);
    expect(nextOverAsk.data.answer).toMatch(
      /does not contain|not contain|not in|not available|no information|cannot answer|don't have|only.*current/i
    );

    const last5Ask = await apiJson(`/api/matches/${matchId}/ask`, {
      method: 'POST',
      body: JSON.stringify({ question: 'Summarize last 5 overs' }),
    });
    expect(last5Ask.status).toBe(200);
    expect(last5Ask.data.answer.length).toBeGreaterThan(15);

    const turnAsk = await apiJson(`/api/matches/${matchId}/ask`, {
      method: 'POST',
      body: JSON.stringify({ question: 'Key turning points' }),
    });
    expect(turnAsk.status).toBe(200);
    expect(turnAsk.data.answer.length).toBeGreaterThan(20);

    const crrAsk = await apiJson(`/api/matches/${matchId}/ask`, {
      method: 'POST',
      body: JSON.stringify({ question: 'Current run rate analysis' }),
    });
    expect(crrAsk.status).toBe(200);
    expect(crrAsk.data.answer.length).toBeGreaterThan(15);
  }, 25_000);

  it('G2 Innings Summary triggers automatically when innings completes with 3 highlights', async () => {
    const create1Ov = await apiJson('/api/matches', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        id: summaryMatchId,
        title: '1-Over Summary Test',
        teamA: 'India XI',
        teamB: 'Australia XI',
        maxOvers: 1,
      }),
    });
    expect(create1Ov.status).toBe(201);

    const ws = new WebSocket(`${WS_URL}/ws?matchId=${summaryMatchId}&since=0`);
    await waitForOpen(ws);

    const summaryPromise = waitForEvent(
      ws,
      (msg) => msg.type === 'innings_summary' && msg.innings === 1,
      12_000
    );

    for (const runsBatter of [4, 1, 6, 0, 2, 1]) {
      const r = await apiJson(`/api/matches/${summaryMatchId}/simulate`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ runsBatter }),
      });
      expect(r.status).toBe(201);
    }

    const summary = await summaryPromise;
    expect(Array.isArray(summary.highlights)).toBe(true);
    expect(summary.highlights.length).toBe(3);
    expect(summary.highlights.join(' ')).toMatch(/\b14\b/);
    ws.close();
  });
});
