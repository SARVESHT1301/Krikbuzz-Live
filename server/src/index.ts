import { buildApp } from './app.js';
import { loadConfig } from './config.js';

async function main() {
  const config = loadConfig();
  const instance = await buildApp(config);
  const address = await instance.start();

  console.log(`[Krikbuzz Live] Server listening on ${address}`);
  console.log(`[Krikbuzz Live] WebSocket endpoint ready at /ws?matchId=demo&since=0`);
  console.log(
    `[Krikbuzz Live] Pub/Sub & Rate Limit: ${
      instance.redisHub.activeMode === 'redis'
        ? `Redis (${config.redisUrl})`
        : 'in-memory fallback (single-instance)'
    }`
  );
  console.log(
    `[Krikbuzz Live] Gemini AI: ${instance.ai.hasLiveModel ? `enabled (${config.geminiModel})` : 'offline grounded fallback mode'}`
  );

  const shutdown = async (signal: string) => {
    console.log(`[Krikbuzz Live] Received ${signal}, shutting down gracefully...`);
    await instance.close();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('[Krikbuzz Live] Fatal startup error:', err);
  process.exit(1);
});
