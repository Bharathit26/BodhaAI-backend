const env = require('./config/env');
const { connectDB, disconnectDB } = require('./config/db');
const logger = require('./utils/logger');
const app = require('./app');

let server = null;

async function startServer() {
  const dbStatus = await connectDB();

  server = app.listen(env.PORT, () => {
    logger.info('BodhaAI backend listening', {
      port: env.PORT,
      env: env.NODE_ENV,
      dbMode: dbStatus.dbMode,
    });
  });

  return server;
}

async function shutdown(signal) {
  logger.info('Shutdown signal received', { signal });
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  await disconnectDB();
  process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

if (require.main === module) {
  startServer().catch((err) => {
    logger.error('Failed to start BodhaAI backend', { error: err.message });
    process.exit(1);
  });
}

module.exports = {
  app,
  startServer,
  shutdown,
};
