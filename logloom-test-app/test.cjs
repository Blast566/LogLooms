const { LogLoom } = require('../logloom-node/dist/index.js');

const logger = new LogLoom({
  apiKey: 'demo_api_key_123',
  endpointUrl: 'http://localhost:3000/api/v1/logs',
  batchSize: 10,
  flushIntervalMs: 3000,
  environment: 'development',
});

async function main() {
  console.log('Sending 12 sample logs through the LogLoom SDK...');

  for (let i = 1; i <= 12; i += 1) {
    logger.info(`SDK integration test log #${i}`, {
      iteration: i,
      source: 'logloom-test-app',
    });
  }

  await logger.flush();
  console.log('Flush attempt finished. Check the dashboard at http://localhost:3001.');
}

main().catch((error) => {
  console.error('LogLoom SDK integration sample failed:', error);
  process.exitCode = 1;
});
