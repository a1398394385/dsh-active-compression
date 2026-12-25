import { parentPort } from 'node:worker_threads';
import { WorldGenerator } from './generator';
import { hashChunkColumn } from '../chunkHash';

interface WorkerRequest {
  id: number;
  seed: number;
  cx: number;
  cz: number;
}

if (!parentPort) throw new Error('workerEntry 必须在 Worker 线程运行');
const port = parentPort;
let generator: WorldGenerator | null = null;
let currentSeed = -1;

port.on('message', (msg: WorkerRequest) => {
  try {
    if (!generator || currentSeed !== msg.seed) {
      generator = new WorldGenerator(msg.seed);
      currentSeed = msg.seed;
    }
    const column = generator.generateChunk(msg.cx, msg.cz);
    const hash = hashChunkColumn(column, msg.cx, msg.cz);
    port.postMessage({ id: msg.id, hash });
  } catch (error) {
    port.postMessage({ id: msg.id, error: error instanceof Error ? error.message : String(error) });
  }
});
