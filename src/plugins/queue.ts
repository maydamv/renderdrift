import fp from 'fastify-plugin';
import { Queue } from 'bullmq';

export default fp(async function queuePlugin(fastify) {
  const connection = parseRedisUrl(process.env.REDIS_URL || 'redis://localhost:6379');

  const runsQueue = new Queue('runs', { connection });

  fastify.decorate('runsQueue', runsQueue);

  fastify.addHook('onClose', async () => {
    await runsQueue.close();
  });
});

function parseRedisUrl(url) {
  const u = new URL(url);
  return {
    host: u.hostname,
    port: parseInt(u.port || '6379', 10),
    password: u.password || undefined,
  };
}
