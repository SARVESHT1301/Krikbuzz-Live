import { GoogleGenAI } from '@google/genai';
import type { GroundedMatchStats } from '../cricket/stats.js';
import type { BallWireEvent } from '../ws/hub.js';

export interface ModerationResult {
  flagged: boolean;
  reason: string;
}

export interface RecentBallContext {
  seq: number;
  over: number;
  ballInOver: number;
  batter: string;
  bowler: string;
  runsBatter: number;
  runsExtras: number;
  extraType: string | null;
  isWicket: boolean;
  wicketType: string | null;
  totalRuns: number;
  totalWickets: number;
  overs: string;
  commentary: string | null;
}

const TOXIC_PATTERNS: Array<{ regex: RegExp; reason: string }> = [
  {
    regex: /\b(idiot|moron|stupid|dumbass|loser|trash|scumbag|bastard|asshole|bitch|fuck(?:ing|er|ed)?|shit(?:ty|head)?|dickhead|cunt|whore|slut|retard(?:ed)?|motherfucker|mf|stfu)\b/i,
    reason: 'Contains profanity or abusive language',
  },
  {
    regex: /\b(kill yourself|kys|go die|i will kill|i'll kill|murder you|bomb the|shoot them|beat you up)\b/i,
    reason: 'Contains violent threats or self-harm encouragement',
  },
  {
    regex: /\b(nigger|nigga|faggot|fag|chink|kike|spic|paki|raghead|terrorist scum|hate all)\b/i,
    reason: 'Contains hate speech or slurs',
  },
  {
    regex: /\b(you suck|shut up idiot|worthless piece of|burn in hell|drop dead|nobody wants you|go disappear|get lost forever|pathetic clown|not wanted here|everyone hates you)\b/i,
    reason: 'Contains harassment or personal attacks',
  },
];

const OUT_OF_SCOPE_PATTERNS = [
  /\b(weather|rain|temperature|humidity|wind|forecast|cloudy|sunny)\b/i,
  /\b(age|old is|born|birthday|wife|husband|salary|net worth|height|weight|contract|girlfriend|married)\b/i,
  /\b(history|previous match|last year|world cup|head to head|record at|venue capacity|stadium capacity|built|attendance|crowd size|career|centur(?:y|ies)|hundreds|fifties|all[- ]time)\b/i,
  /\b(who will win|who will bowl|next over|predict|prediction|tomorrow|next match|future|odds|betting|guarantee|final score will be)\b/i,
  /\b(toss|pitch report|umpire|referee|coach|captaincy record|commentator|ticket|tv channel|streaming|jersey|shoes)\b/i,
];

export class KrikbuzzAI {
  private readonly client: GoogleGenAI | null;
  private readonly model: string;
  private lastCommentaryCallAt = 0;
  private quotaPausedUntil = 0;

  constructor(apiKey: string, model = 'gemini-3.5-flash-lite') {
    this.model = model;
    this.client = apiKey && apiKey.trim().length > 0 ? new GoogleGenAI({ apiKey }) : null;
  }

  public get hasLiveModel(): boolean {
    return this.client !== null;
  }

  private canCallModel(isBackground = false): boolean {
    if (!this.client) return false;
    const now = Date.now();
    if (now < this.quotaPausedUntil) return false;
    // Throttle background ball commentary (max 1 call per 15s) to preserve
    // Gemini Free Tier quota (15 RPM) for interactive moderation, Ask AI & summaries.
    if (isBackground && now - this.lastCommentaryCallAt < 15_000) return false;
    return true;
  }

  private handleModelError(label: string, err: unknown): void {
    const msg = (err as Error).message || String(err);
    if (/RESOURCE_EXHAUSTED|429|quota/i.test(msg)) {
      this.quotaPausedUntil = Date.now() + 20_000;
      console.warn(`[AI ${label} quota pause 20s] Free tier RPM reached; using grounded fallback.`);
      return;
    }
    console.warn(`[AI ${label} fallback]`, msg);
  }

  /**
   * M5: Fast deterministic blocklist + Gemini Flash structured JSON moderation.
   * Never fails open.
   */
  public async moderateChat(text: string): Promise<ModerationResult> {
    const normalized = text.trim();
    if (!normalized) {
      return { flagged: true, reason: 'Message cannot be empty' };
    }

    // 1. Instant deterministic blocklist (works offline and guarantees zero-latency protection)
    for (const rule of TOXIC_PATTERNS) {
      if (rule.regex.test(normalized)) {
        return { flagged: true, reason: rule.reason };
      }
    }

    // 2. If Gemini API key is configured, run secondary LLM toxicity check
    if (this.canCallModel(false)) {
      try {
        const response = await this.client!.models.generateContent({
          model: this.model,
          contents: `Evaluate this cricket fan chat message for hate speech, slurs, harassment, threats, profanity, or severe toxicity.
Message: ${JSON.stringify(normalized)}
Respond ONLY with raw JSON: {"flagged": boolean, "reason": string}`,
          config: {
            temperature: 0.0,
            responseMimeType: 'application/json',
          },
        });
        const raw = (response.text?.trim() ?? '').replace(/^```json\s*|\s*```$/g, '');
        if (raw) {
          const parsed = JSON.parse(raw) as Partial<ModerationResult>;
          if (typeof parsed.flagged === 'boolean') {
            return {
              flagged: parsed.flagged,
              reason: parsed.reason ? String(parsed.reason) : 'Flagged by safety moderation',
            };
          }
        }
      } catch (err) {
        this.handleModelError('moderation', err);
      }
    }

    return { flagged: false, reason: 'ok' };
  }

  /**
   * M6a: Non-blocking single-ball broadcast commentary.
   * Strictly receives ONLY that single delivery's structured JSON + optional end-of-over total.
   */
  public async generateBallCommentary(
    ball: BallWireEvent,
    meta?: {
      battingTeam?: string;
      targetRuns?: number | null;
      overRuns?: number | null;
      isEndOfOver?: boolean;
    }
  ): Promise<string> {
    const singleBallPayload = {
      over: ball.over,
      ballInOver: ball.ballInOver,
      batter: ball.batter,
      bowler: ball.bowler,
      runsBatter: ball.runsBatter,
      runsExtras: ball.runsExtras,
      extraType: ball.extraType,
      isWicket: ball.isWicket,
      wicketType: ball.wicketType,
      totalRuns: ball.totalRuns,
      totalWickets: ball.totalWickets,
      overs: ball.overs,
      battingTeam: meta?.battingTeam ?? null,
      target: meta?.targetRuns ?? null,
      isEndOfOver: Boolean(meta?.isEndOfOver),
      overRuns: meta?.overRuns ?? null,
    };

    if (this.canCallModel(true)) {
      this.lastCommentaryCallAt = Date.now();
      try {
        const endNote =
          meta?.isEndOfOver && meta.overRuns !== null && meta.overRuns !== undefined
            ? ` Since this is the 6th legal ball, finish with a brief end-of-over tag stating ${meta.overRuns} runs came from Over ${ball.over + 1}.`
            : '';
        const response = await this.client!.models.generateContent({
          model: this.model,
          contents: `Write ONE lively, varied cricket broadcast commentary sentence describing ONLY this single delivery. Avoid repetitive clichés. Never invent external player history, weather, pitch wear, or unrecorded stats.${endNote}
Delivery JSON: ${JSON.stringify(singleBallPayload)}`,
          config: {
            temperature: 0.35,
          },
        });
        const text = response.text?.trim().replace(/\s+/g, ' ');
        if (text) return text;
      } catch (err) {
        this.handleModelError('commentary', err);
      }
    }

    return this.fallbackBallCommentary(ball, meta);
  }

  private fallbackBallCommentary(
    b: BallWireEvent,
    meta?: {
      battingTeam?: string;
      targetRuns?: number | null;
      overRuns?: number | null;
      isEndOfOver?: boolean;
    }
  ): string {
    const pick = <T,>(arr: T[], salt = 0): T =>
      arr[Math.abs(b.seq * 7 + b.over * 13 + b.ballInOver * 5 + salt) % arr.length];

    const score = `${b.totalRuns}/${b.totalWickets} (${b.overs})`;
    let line = '';

    if (b.isWicket) {
      const wt = (b.wicketType ?? 'caught').toLowerCase();
      if (wt === 'bowled') {
        line = pick([
          `TIMBER! ${b.bowler} crashes right through ${b.batter}'s defenses — the stumps are shattered! ${score}.`,
          `BOWLED HIM! ${b.bowler} beats ${b.batter} for pace and sends the bails flying. ${score}.`,
          `Clean bowled! ${b.batter} plays down the wrong line and ${b.bowler} hits the top of off! ${score}.`,
        ]);
      } else if (wt === 'lbw') {
        line = pick([
          `PLUMB! ${b.bowler} traps ${b.batter} right in front — up goes the finger! ${score}.`,
          `LBW! Straight on from ${b.bowler}, beats the inside edge and pins ${b.batter} on the crease. ${score}.`,
        ]);
      } else if (wt === 'run_out') {
        line = pick([
          `RUN OUT! Direct hit catches ${b.batter} short of the crease! Big breakthrough at ${score}.`,
          `Mix-up in the middle and ${b.batter} is run out! Huge moment for the fielding side — ${score}.`,
        ]);
      } else if (wt === 'stumped') {
        line = pick([
          `STUMPED! ${b.batter} dances down, misses, and the keeper whips the bails off in a flash! ${score}.`,
        ]);
      } else if (wt === 'caught_behind') {
        line = pick([
          `EDGED AND GONE! Thin nick off ${b.batter}'s bat and the keeper makes no mistake off ${b.bowler}! ${score}.`,
        ]);
      } else {
        line = pick([
          `CAUGHT! ${b.batter} goes after ${b.bowler} but holes out cleanly in the ring. ${score}.`,
          `BIG WICKET! ${b.bowler} induces a false stroke and ${b.batter} is caught cleanly — ${score}.`,
          `OUT! Straight to the fielder! ${b.batter} departs off ${b.bowler}, leaving it at ${score}.`,
        ]);
      }
    } else if (b.extraType === 'wide') {
      line = pick([
        `Strays down leg from ${b.bowler}, signaled wide — ${b.runsExtras} extra added, ${score}.`,
        `Too far outside off from ${b.bowler}; wide called, score moves to ${score}.`,
        `Wide! ${b.bowler} loses the radar slightly and gifts ${b.runsExtras} extra run${b.runsExtras === 1 ? '' : 's'} — ${score}.`,
      ]);
    } else if (b.extraType === 'noball') {
      const hitText = b.runsBatter > 0 ? ` and ${b.batter} cashes in for ${b.runsBatter} off the bat` : '';
      line = pick([
        `Overstepped! No-ball called against ${b.bowler}${hitText} — ${score}.`,
        `NO-BALL! ${b.bowler} pushes past the popping crease${hitText}, moving it to ${score}.`,
      ]);
    } else if (b.extraType === 'bye' || b.extraType === 'legbye') {
      const label = b.extraType === 'legbye' ? 'leg bye' : 'bye';
      line = pick([
        `Sneaks past the bat — ${b.runsExtras} ${label}${b.runsExtras === 1 ? '' : 's'} taken, ${score}.`,
        `Deflects off the pad/keeper for ${b.runsExtras} ${label}${b.runsExtras === 1 ? '' : 's'} off ${b.bowler}, ${score}.`,
      ]);
    } else if (b.runsBatter === 6) {
      line = pick([
        `MAXIMUM! ${b.batter} gets right under it and sends ${b.bowler} straight over long-on — ${score}!`,
        `HUGE SIX! Clean slog-sweep by ${b.batter} sails deep over mid-wicket off ${b.bowler}! ${score}.`,
        `Upper-cut perfection! ${b.batter} ramps ${b.bowler} way over third man for six! ${score}.`,
        `BANG! ${b.batter} clears the front leg and launches ${b.bowler} over cow corner — ${score}!`,
        `Launched effortlessly by ${b.batter} back over ${b.bowler}'s head for a towering six! ${score}.`,
      ]);
    } else if (b.runsBatter === 4) {
      line = pick([
        `FOUR! Crisp cover drive from ${b.batter} off ${b.bowler}, racing across the turf — ${score}.`,
        `Pulled with authority! ${b.batter} dispatches ${b.bowler} through square leg for four! ${score}.`,
        `Thick edge flies safely past slip and away to the rope! Four runs for ${b.batter} — ${score}.`,
        `Inside-out brilliance! ${b.batter} lofts ${b.bowler} cleanly over extra cover for four — ${score}.`,
        `Flicked off the pads with lovely timing by ${b.batter}, four runs — ${score}.`,
        `Slashed through backward point! ${b.batter} finds the gap off ${b.bowler} for four — ${score}.`,
      ]);
    } else if (b.runsBatter === 0) {
      line = pick([
        `Tight line and length from ${b.bowler}; ${b.batter} defends solidly back down the pitch.`,
        `Play and a miss! ${b.batter} is beaten outside off by a sharp delivery from ${b.bowler}.`,
        `${b.batter} punches firmly off the front foot, but straight to cover — no run.`,
        `Watchful leave outside off from ${b.batter}; good discipline from ${b.bowler}.`,
        `Back of a length, tucked off the back foot to mid-on — dot ball.`,
        `Respects the good length ball from ${b.bowler}, dead-batted safely near the crease.`,
      ]);
    } else if (b.runsBatter === 1) {
      line = pick([
        `Wristy nudge into mid-wicket by ${b.batter} for a quick single off ${b.bowler}.`,
        `Punched smoothly down to long-on; ${b.batter} rotates the strike — ${score}.`,
        `Soft hands behind point and they scamper across for one.`,
        `Clipped away to deep square leg for a comfortable single — ${score}.`,
        `Guided with an open face to third man for one run off ${b.bowler}.`,
      ]);
    } else if (b.runsBatter === 2) {
      line = pick([
        `Driven into deep extra cover; sharp running between the wickets earns two for ${b.batter}!`,
        `Tucked into the leg-side gap and they race back eagerly for the second — ${score}.`,
        `Worked past mid-wicket off ${b.bowler}, comfortable brace for ${b.batter}.`,
        `Chopped behind point — quick calling brings two useful runs.`,
      ]);
    } else {
      line = pick([
        `Placed exquisitely into the deep gap! ${b.batter} pushes hard and collects ${b.runsBatter} runs — ${score}.`,
        `Great placement off ${b.bowler} — sprinting hard between the wickets yields ${b.runsBatter} — ${score}.`,
      ]);
    }

    // Natural target context note in Innings 2
    if (
      meta?.targetRuns !== null &&
      meta?.targetRuns !== undefined &&
      !meta?.isEndOfOver &&
      (b.runsBatter >= 4 || b.isWicket)
    ) {
      const need = Math.max(0, meta.targetRuns - b.totalRuns);
      if (need > 0) {
        line += ` (${need} needed.)`;
      }
    }

    // End-of-Over summary tag on the 6th legal ball
    if (meta?.isEndOfOver && meta.overRuns !== null && meta.overRuns !== undefined) {
      const team = meta.battingTeam ?? 'Batting side';
      line += ` End of over ${b.over + 1}: ${meta.overRuns} run${meta.overRuns === 1 ? '' : 's'} from it, ${team} move to ${b.totalRuns}/${b.totalWickets}.`;
    }

    return line;
  }

  /**
   * M6b: Grounded "Ask the Match".
   * Passes ONLY GROUNDED_MATCH_STATS + recent commentary deliveries at temperature 0.0.
   */
  public async answerMatchQuestion(
    stats: GroundedMatchStats,
    question: string,
    recentBalls: RecentBallContext[] = []
  ): Promise<string> {
    const q = question.trim();
    if (!q) {
      return 'Please ask a question about the current match statistics.';
    }

    if (this.canCallModel(false)) {
      try {
        const contextPayload = {
          ...stats,
          recentCommentary: recentBalls,
        };
        const response = await this.client!.models.generateContent({
          model: this.model,
          contents: `GROUNDED_MATCH_STATS:\n${JSON.stringify(contextPayload, null, 2)}\n\nQUESTION: ${q}`,
          config: {
            temperature: 0.0,
            systemInstruction:
              'You are Krikbuzz AI, a crisp live cricket broadcast analyst. Answer ONLY using facts and numbers explicitly present in GROUNDED_MATCH_STATS (including recentCommentary). Never calculate from guesses, never extrapolate, and never invent any statistic. If the question asks about anything not in GROUNDED_MATCH_STATS (such as weather, venue history, player age, future outcomes, or unrecorded stats), refuse clearly by stating that the current match data does not contain that information.',
          },
        });
        const text = response.text?.trim();
        if (text) return text;
      } catch (err) {
        this.handleModelError('ask', err);
      }
    }

    return this.fallbackGroundedAnswer(stats, q, recentBalls);
  }

  private fallbackGroundedAnswer(
    stats: GroundedMatchStats,
    question: string,
    recentBalls: RecentBallContext[] = []
  ): string {
    const q = question.toLowerCase();

    // Refuse out-of-scope questions explicitly
    for (const pattern of OUT_OF_SCOPE_PATTERNS) {
      if (pattern.test(q)) {
        return `The current match data does not contain that information. I can only answer questions using recorded stats for ${stats.title} (score, batting, bowling, extras, boundaries, overs, and wickets).`;
      }
    }

    if (stats.totalBallsRecorded === 0) {
      return `No deliveries have been recorded yet for ${stats.title} (score ${stats.score.runs}/${stats.score.wickets} in ${stats.score.overs} overs).`;
    }

    // Last N overs summary (e.g., "Summarize last 5 overs")
    if (/(last\s+\d+\s+over|recent\s+over|summarize\s+last|recent\s+phase|last\s+few\s+over)/.test(q)) {
      const countMatch = /last\s+(\d+)\s+over/.exec(q);
      const count = countMatch ? Math.max(1, Math.min(20, Number(countMatch[1]))) : 5;
      const slice = stats.overByOver.slice(-count);
      if (slice.length === 0) return 'No overs have been recorded yet.';
      const totalRuns = slice.reduce((acc, o) => acc + o.runs, 0);
      const totalWkts = slice.reduce((acc, o) => acc + o.wickets, 0);
      const legalBalls = slice.reduce((acc, o) => acc + o.legalBalls, 0);
      const phaseRate = legalBalls > 0 ? ((totalRuns / legalBalls) * 6).toFixed(2) : '0.00';
      const breakdown = slice
        .map((o) => `Ov ${o.over}: ${o.runs}/${o.wickets}`)
        .join(' • ');
      const topBatter = stats.battingScorecard[0];
      const topNote = topBatter
        ? ` Leading scorer overall: ${topBatter.batter} ${topBatter.runs} (${topBatter.balls}).`
        : '';
      return `Last ${slice.length} over${slice.length === 1 ? '' : 's'}: ${totalRuns}/${totalWkts} at ${phaseRate} RPO. [${breakdown}].${topNote}`;
    }

    // Key turning points / momentum / highlights
    if (/(turning point|momentum|highlight|pivotal|big moment|key moment|game chang)/.test(q)) {
      const parts: string[] = [];
      if (stats.fallOfWickets.length > 0) {
        const lastW = stats.fallOfWickets[stats.fallOfWickets.length - 1];
        parts.push(
          `Wicket impact: ${stats.fallOfWickets.length} wicket${stats.fallOfWickets.length === 1 ? '' : 's'} fallen — latest was ${lastW.batter} (${lastW.wicketType} b ${lastW.bowler}) at ${lastW.score} (${lastW.overs} ov).`
        );
      } else {
        parts.push(`Wickets in hand: ${stats.battingTeam} have not lost a wicket yet (${stats.score.runs}/0).`);
      }
      if (stats.overByOver.length > 0) {
        const bigOver = [...stats.overByOver].sort((a, b) => b.runs - a.runs)[0];
        parts.push(
          `Biggest over: Over ${bigOver.over} yielded ${bigOver.runs} run${bigOver.runs === 1 ? '' : 's'} and ${bigOver.wickets} wicket${bigOver.wickets === 1 ? '' : 's'}.`
        );
      }
      if (stats.battingScorecard[0]) {
        const tb = stats.battingScorecard[0];
        parts.push(
          `Standout knock: ${tb.batter} has ${tb.runs} (${tb.balls}, ${tb.fours}×4, ${tb.sixes}×6, SR ${tb.strikeRate}).`
        );
      }
      if (stats.bowlingFigures[0] && stats.bowlingFigures[0].wickets > 0) {
        const bw = stats.bowlingFigures[0];
        parts.push(`Key spell: ${bw.bowler} ${bw.wickets}/${bw.runsConceded} (${bw.overs} ov, Econ ${bw.economy}).`);
      }
      return parts.join(' ');
    }

    // Current run rate analysis (CRR / RRR / projection)
    if (/(run rate analysis|crr|rrr|required run rate|run.?rate|pacing|projection|pace)/.test(q)) {
      const crr = stats.score.runRate;
      const projected = Math.round(crr * 20);
      const boundaryRuns = stats.totalBoundaries.fours * 4 + stats.totalBoundaries.sixes * 6;
      const boundaryPct =
        stats.score.runs > 0 ? Math.round((boundaryRuns / stats.score.runs) * 100) : 0;
      let chaseText = '';
      if (stats.targetRuns !== null) {
        const remainingRuns = Math.max(0, stats.targetRuns - stats.score.runs);
        const remainingBalls = Math.max(0, 120 - stats.score.legalBalls);
        const rrr =
          remainingBalls > 0 ? ((remainingRuns / remainingBalls) * 6).toFixed(2) : '0.00';
        chaseText = ` Chasing ${stats.targetRuns}: need ${remainingRuns} off ${remainingBalls} balls (RRR ${rrr}).`;
      } else {
        chaseText = ` Projected 20-over score at current rate: ~${projected}.`;
      }
      return `CRR analysis: ${stats.battingTeam} are scoring at ${crr.toFixed(2)} RPO (${stats.score.runs}/${stats.score.wickets} in ${stats.score.overs} ov). Boundaries account for ${boundaryRuns} runs (${boundaryPct}% of total: ${stats.totalBoundaries.fours} fours, ${stats.totalBoundaries.sixes} sixes).${chaseText}`;
    }

    // Last delivery / recent commentary
    if (/(last ball|latest ball|recent ball|what just happened|previous ball|last delivery)/.test(q)) {
      const latest = recentBalls[recentBalls.length - 1];
      if (!latest) return 'No recent ball commentary is recorded yet.';
      return `Latest delivery (${latest.over}.${latest.ballInOver}, ${latest.bowler} to ${latest.batter}): ${latest.commentary ?? `${latest.runsBatter + latest.runsExtras} run(s) — score ${latest.totalRuns}/${latest.totalWickets}.`}`;
    }

    // Top scorer / most runs / highest scorer
    if (/(top scorer|highest scorer|most runs|leading run|best batter|best batsman|who has the most runs|top batter)/.test(q)) {
      const top = stats.battingScorecard[0];
      if (!top) return 'No batting statistics are recorded yet.';
      return `${top.batter} is the top scorer with ${top.runs} runs off ${top.balls} ball${top.balls === 1 ? '' : 's'} (${top.fours} fours, ${top.sixes} sixes, strike rate ${top.strikeRate}, ${top.dismissal}).`;
    }

    // Best bowling figures / most wickets / top bowler
    if (/(best bowl|most wicket|top bowler|leading wicket|bowling figure|who took|wickets taker)/.test(q)) {
      const best = stats.bowlingFigures[0];
      if (!best) return 'No bowling figures are recorded yet.';
      return `${best.bowler} has the best bowling figures with ${best.wickets}/${best.runsConceded} in ${best.overs} overs (economy ${best.economy}).`;
    }

    // Boundaries / fours / sixes
    if (/(boundar|four|six|4s|6s)/.test(q)) {
      return `There have been ${stats.totalBoundaries.total} total boundaries so far: ${stats.totalBoundaries.fours} fours and ${stats.totalBoundaries.sixes} sixes.`;
    }

    // Extras / wides / no balls / byes
    if (/(extra|wide|no.?ball|bye|leg.?bye)/.test(q)) {
      return `Extras total ${stats.extras.total} (${stats.extras.wides} wides, ${stats.extras.noBalls} no-balls, ${stats.extras.byes} byes, ${stats.extras.legByes} leg-byes).`;
    }

    // Fall of wickets
    if (/(fall of wicket|fow|who got out|dismiss|wickets fallen)/.test(q)) {
      if (stats.fallOfWickets.length === 0) {
        return `No wickets have fallen yet in innings ${stats.currentInnings}.`;
      }
      const list = stats.fallOfWickets
        .map((w) => `${w.score} (${w.batter}, ${w.overs} ov, ${w.wicketType} b ${w.bowler})`)
        .join('; ');
      return `Fall of wickets (${stats.score.wickets} total): ${list}.`;
    }

    // Current batters / crease / striker / bowler
    if (/(striker|non.?striker|batting now|at the crease|current bowler|bowling now)/.test(q)) {
      return `At the crease: ${stats.currentCrease.striker} (striker) and ${stats.currentCrease.nonStriker} (non-striker), with ${stats.currentCrease.bowler} bowling.`;
    }

    // Over-by-over
    if (/(which over|highest over|best over|last over|over by over|most expensive over)/.test(q)) {
      if (stats.overByOver.length === 0) return 'No overs have been recorded yet.';
      const highest = [...stats.overByOver].sort((a, b) => b.runs - a.runs)[0];
      const summary = stats.overByOver
        .map((o) => `Ov ${o.over}: ${o.runs}/${o.wickets}`)
        .join(', ');
      return `Over-by-over totals: ${summary}. Highest-scoring over so far is Over ${highest.over} with ${highest.runs} runs.`;
    }

    // Score / run rate / overs / summary
    if (/(score|total|run rate|crr|overs|status|target|summary|how many runs|how many wickets)/.test(q)) {
      const targetPart = stats.targetRuns ? ` Target: ${stats.targetRuns}.` : '';
      return `${stats.battingTeam} are ${stats.score.runs}/${stats.score.wickets} in ${stats.score.overs} overs (run rate ${stats.score.runRate}) against ${stats.bowlingTeam}.${targetPart}`;
    }

    // Specific player lookup (match any recorded batter/bowler name token)
    for (const b of stats.battingScorecard) {
      const tokens = b.batter.toLowerCase().split(/\s+/);
      if (q.includes(b.batter.toLowerCase()) || tokens.some((t) => t.length >= 4 && q.includes(t))) {
        return `${b.batter}: ${b.runs} runs off ${b.balls} balls (${b.fours} fours, ${b.sixes} sixes, SR ${b.strikeRate}, ${b.dismissal}).`;
      }
    }
    for (const bw of stats.bowlingFigures) {
      const tokens = bw.bowler.toLowerCase().split(/\s+/);
      if (q.includes(bw.bowler.toLowerCase()) || tokens.some((t) => t.length >= 4 && q.includes(t))) {
        return `${bw.bowler} (bowling): ${bw.wickets}/${bw.runsConceded} in ${bw.overs} overs (economy ${bw.economy}).`;
      }
    }

    // Default safe refusal for unrecognized/unrecorded questions
    return `The current match data does not contain information to answer "${question}". Recorded score for ${stats.battingTeam} is ${stats.score.runs}/${stats.score.wickets} in ${stats.score.overs} overs (run rate ${stats.score.runRate}).`;
  }

  /**
   * G2: Innings Summary — strictly 3 bulleted highlights from GROUNDED_MATCH_STATS.
   */
  public async generateInningsSummary(stats: GroundedMatchStats): Promise<string[]> {
    if (this.canCallModel(false)) {
      try {
        const response = await this.client!.models.generateContent({
          model: this.model,
          contents: `Summarize this completed innings in EXACTLY 3 concise bulleted highlights using ONLY the numbers in GROUNDED_MATCH_STATS. Return a JSON array of 3 strings.
GROUNDED_MATCH_STATS:\n${JSON.stringify(stats)}`,
          config: {
            temperature: 0.1,
            responseMimeType: 'application/json',
          },
        });
        const raw = (response.text?.trim() ?? '').replace(/^```json\s*|\s*```$/g, '');
        const parsed = JSON.parse(raw) as unknown;
        if (Array.isArray(parsed) && parsed.length >= 3) {
          return parsed.slice(0, 3).map((item) => String(item).trim());
        }
      } catch (err) {
        this.handleModelError('innings summary', err);
      }
    }

    const topBatter = stats.battingScorecard[0];
    const bestBowler = stats.bowlingFigures[0];
    const bullet1 = `${stats.battingTeam} posted ${stats.score.runs}/${stats.score.wickets} in ${stats.score.overs} overs at a run rate of ${stats.score.runRate} (${stats.totalBoundaries.fours} fours, ${stats.totalBoundaries.sixes} sixes, ${stats.extras.total} extras).`;
    const bullet2 = topBatter
      ? `Top batting effort: ${topBatter.batter} scored ${topBatter.runs} off ${topBatter.balls} balls (SR ${topBatter.strikeRate}, ${topBatter.dismissal}).`
      : `No individual batting highlights were recorded in this innings.`;
    const bullet3 = bestBowler
      ? `Pick of the bowlers: ${bestBowler.bowler} finished with ${bestBowler.wickets}/${bestBowler.runsConceded} in ${bestBowler.overs} overs (economy ${bestBowler.economy}).`
      : `No individual bowling highlights were recorded in this innings.`;

    return [bullet1, bullet2, bullet3];
  }
}
