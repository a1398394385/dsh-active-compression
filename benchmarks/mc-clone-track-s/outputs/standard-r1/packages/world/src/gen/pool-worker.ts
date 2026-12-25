import { parentPort, workerData } from "node:worker_threads";
import { WorldGenerator, type WorldGeneratorOptions } from "./generator";

interface PoolWorkerInit {
  seed: number;
  options?: WorldGeneratorOptions;
}

interface PoolJobMessage {
  id: number;
  cx: number;
  cz: number;
}

const init = workerData as PoolWorkerInit;
const generator = new WorldGenerator(init.seed, init.options ?? {});
const port = parentPort!;

port.on("message", (job: PoolJobMessage) => {
  try {
    const hash = generator.chunkHash(job.cx, job.cz);
    port.postMessage({ id: job.id, hash });
  } catch (error) {
    port.postMessage({
      id: job.id,
      error: error instanceof Error ? (error.stack ?? error.message) : String(error),
    });
  }
});
