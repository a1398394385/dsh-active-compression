import { parentPort, workerData } from 'node:worker_threads';
import { WorldGenerator } from '../packages/world/src/gen/generator.ts';

const generator = new WorldGenerator(workerData?.seed ?? 20261225);
parentPort.on('message', (message) => {
  try {
    const chunk = generator.generateChunk(message.cx, message.cz);
    parentPort.postMessage({ id: message.id, hash: chunk.hash() });
  } catch (error) {
    parentPort.postMessage({ id: message.id, error: error instanceof Error ? (error.stack ?? error.message) : String(error) });
  }
});
