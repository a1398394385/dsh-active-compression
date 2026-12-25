import { WorldGenerator } from '../packages/world/src/gen/generator.ts';
const gen = new WorldGenerator(20261225);
const t0 = performance.now();
let s = 0;
for (let py = 0; py < 720; py++) { const wz = -1024 + Math.floor((py / 720) * 2048); for (let px = 0; px < 1280; px++) { const wx = -1024 + Math.floor((px / 1280) * 2048); s += gen.biomeAt(wx, wz); } if (py % 200 === 0) console.log("py", py, +(performance.now()-t0).toFixed(0), s); }
console.log('done', +(performance.now()-t0).toFixed(1));
