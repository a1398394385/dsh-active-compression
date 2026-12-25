export async function comparePngBuffers(browser, bufferA, bufferB, threshold = 8) {
  const page = await browser.newPage();
  try {
    const result = await page.evaluate(
      async ({ a, b, threshold: th }) => {
        const load = (data) =>
          new Promise((resolve, reject) => {
            const img = new Image();
            img.onload = () => resolve(img);
            img.onerror = () => reject(new Error("PNG 解码失败"));
            img.src = `data:image/png;base64,${data}`;
          });
        const [imgA, imgB] = await Promise.all([load(a), load(b)]);
        if (imgA.width !== imgB.width || imgA.height !== imgB.height) {
          return { mismatchSize: true, diffPct: 100, exactDiffPct: 100, maxDelta: 255 };
        }
        const canvas = document.createElement("canvas");
        canvas.width = imgA.width;
        canvas.height = imgA.height;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (!ctx) throw new Error("2D canvas 不可用");
        ctx.drawImage(imgA, 0, 0);
        const dataA = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(imgB, 0, 0);
        const dataB = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        let differing = 0;
        let exactDiffering = 0;
        let maxDelta = 0;
        const total = canvas.width * canvas.height;
        for (let i = 0; i < dataA.length; i += 4) {
          const dr = Math.abs(dataA[i] - dataB[i]);
          const dg = Math.abs(dataA[i + 1] - dataB[i + 1]);
          const db = Math.abs(dataA[i + 2] - dataB[i + 2]);
          const da = Math.abs(dataA[i + 3] - dataB[i + 3]);
          const delta = Math.max(dr, dg, db, da);
          if (delta > maxDelta) maxDelta = delta;
          if (delta > 0) exactDiffering++;
          if (delta > th) differing++;
        }
        return {
          width: canvas.width,
          height: canvas.height,
          diffPct: (differing / total) * 100,
          exactDiffPct: (exactDiffering / total) * 100,
          maxDelta,
        };
      },
      {
        a: bufferA.toString("base64"),
        b: bufferB.toString("base64"),
        threshold,
      },
    );
    return result;
  } finally {
    await page.close();
  }
}

export async function samplePngRegion(browser, buffer, region) {
  const page = await browser.newPage();
  try {
    return await page.evaluate(
      async ({ data, region: r }) => {
        const img = await new Promise((resolve, reject) => {
          const image = new Image();
          image.onload = () => resolve(image);
          image.onerror = () => reject(new Error("PNG 解码失败"));
          image.src = `data:image/png;base64,${data}`;
        });
        const canvas = document.createElement("canvas");
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        ctx.drawImage(img, 0, 0);
        const pixels = ctx.getImageData(r.x, r.y, r.width, r.height).data;
        let sr = 0;
        let sg = 0;
        let sb = 0;
        const count = r.width * r.height;
        for (let i = 0; i < pixels.length; i += 4) {
          sr += pixels[i];
          sg += pixels[i + 1];
          sb += pixels[i + 2];
        }
        return {
          width: img.width,
          height: img.height,
          r: sr / count,
          g: sg / count,
          b: sb / count,
        };
      },
      { data: buffer.toString("base64"), region },
    );
  } finally {
    await page.close();
  }
}

export async function composeComparisonPng(browser, bufferA, bufferB) {
  const page = await browser.newPage();
  try {
    const dataUrl = await page.evaluate(
      async ({ a, b }) => {
        const load = (data) =>
          new Promise((resolve, reject) => {
            const img = new Image();
            img.onload = () => resolve(img);
            img.onerror = () => reject(new Error("PNG 解码失败"));
            img.src = `data:image/png;base64,${data}`;
          });
        const [imgA, imgB] = await Promise.all([load(a), load(b)]);
        const canvas = document.createElement("canvas");
        canvas.width = imgA.width + imgB.width;
        canvas.height = Math.max(imgA.height, imgB.height);
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("2D canvas 不可用");
        ctx.drawImage(imgA, 0, 0);
        ctx.drawImage(imgB, imgA.width, 0);
        return canvas.toDataURL("image/png");
      },
      { a: bufferA.toString("base64"), b: bufferB.toString("base64") },
    );
    return Buffer.from(dataUrl.replace(/^data:image\/png;base64,/, ""), "base64");
  } finally {
    await page.close();
  }
}
