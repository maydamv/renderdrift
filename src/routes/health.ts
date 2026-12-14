export default async function healthRoutes(fastify) {
  fastify.get('/health', async (request, reply) => {
    try {
      await fastify.db.query('SELECT 1');
      return { status: 'ok', timestamp: new Date().toISOString() };
    } catch {
      reply.code(503);
      return { status: 'error', message: 'database unavailable' };
    }
  });
}
