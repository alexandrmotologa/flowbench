import { execSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const puppeteer = require('B:/workgit/evalarena/web/node_modules/puppeteer');

async function startNextServer(port = 3105) {
  const webDir = path.resolve(process.cwd(), 'apps/web');
  const child = spawn('npx', ['next', 'start', '-p', String(port)], {
    cwd: webDir,
    shell: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('next start timeout')), 25000);
    child.stdout.on('data', (chunk) => {
      if (chunk.toString().includes('Ready')) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.stderr.on('data', (chunk) => {
      const msg = chunk.toString();
      if (msg.includes('EADDRINUSE')) {
        clearTimeout(timer);
        reject(new Error(`Port ${port} already in use`));
      }
    });
  });

  return child;
}

async function assertResponsiveIntegrity(page, label) {
  const result = await page.evaluate(() => {
    const overflow = document.documentElement.scrollWidth > window.innerWidth;
    const wrapped = [];
    const selectors = '.fb-btn, .fb-tab, .fb-badge, .fb-pill';
    for (const el of document.querySelectorAll(selectors)) {
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      if (rect.height > 46) {
        wrapped.push({
          text: (el.textContent || '').trim(),
          height: Math.round(rect.height),
        });
        continue;
      }
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode())) {
        if (!node.textContent?.trim()) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        const rects = Array.from(range.getClientRects()).filter(
          (r) => r.width > 1 && r.height > 1,
        );
        const distinctTops = new Set(rects.map((r) => Math.round(r.top / 4)));
        if (distinctTops.size > 1) {
          wrapped.push({
            text: (el.textContent || '').trim(),
            lines: distinctTops.size,
          });
          break;
        }
      }
    }
    return {
      innerWidth: window.innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
      overflow,
      wrapped,
    };
  });

  if (result.overflow || result.wrapped.length > 0) {
    throw new Error(
      `Responsive integrity failure at ${label}: ${JSON.stringify(result)}`,
    );
  }
  console.log(
    `[PASS] ${label}: width=${result.innerWidth}px scrollWidth=${result.scrollWidth}px wrapped=0`,
  );
}

async function main() {
  const imagesDir = path.resolve(process.cwd(), 'docs/images');
  const framesDir = path.resolve(process.cwd(), 'docs/images/_frames');
  fs.mkdirSync(imagesDir, { recursive: true });
  fs.mkdirSync(framesDir, { recursive: true });

  const port = 3105;
  const targetUrl = `http://127.0.0.1:${port}`;
  const serverProc = await startNextServer(port);

  const browser = await puppeteer.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--window-size=1440,900'],
  });

  try {
    const page = await browser.newPage();

    // 1. Pre-capture responsive integrity verification across all 6 target viewports
    const viewports = [
      { name: 'mobile-320', width: 320, height: 680 },
      { name: 'mobile-375', width: 375, height: 812 },
      { name: 'tablet-768', width: 768, height: 1024 },
      { name: 'laptop-1024', width: 1024, height: 768 },
      { name: 'desktop-1440', width: 1440, height: 900 },
      { name: 'desktop-1920', width: 1920, height: 1080 },
    ];

    for (const vp of viewports) {
      await page.setViewport({ width: vp.width, height: vp.height, deviceScaleFactor: 1 });
      await page.goto(targetUrl, { waitUntil: 'networkidle0', timeout: 25000 });
      await page.waitForSelector('.fb-node-card');
      await assertResponsiveIntegrity(page, vp.name);
    }

    // 2. Capture high-DPI screenshots
    await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 2 });
    await page.goto(targetUrl, { waitUntil: 'networkidle0' });
    await page.waitForSelector('.fb-node-card');
    await new Promise((r) => setTimeout(r, 300));
    await page.screenshot({ path: path.join(imagesDir, 'flowbench_overview.png') });
    console.log('Captured docs/images/flowbench_overview.png');

    // Screenshot 2: Sensitivity Matrix + Failure Trace Diff (downgrade Fraud Reasoner to expose cascade failure!)
    await page.evaluate(() => {
      const sel = document.getElementById('select-fraud_reasoner');
      if (sel) {
        sel.value = 'gemini-2.0-flash';
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      }
      const fbSel = document.getElementById('node-fallback-select');
      // First select Fraud Reasoner then clear its fallback so real failure traces show
    });
    await page.evaluate(() => {
      const buttons = Array.from(document.querySelectorAll('.fb-minimap-node'));
      const fraudBtn = buttons.find((b) => b.textContent?.includes('Fraud Reasoner'));
      fraudBtn?.click();
    });
    await new Promise((r) => setTimeout(r, 150));
    await page.evaluate(() => {
      const fbSel = document.getElementById('node-fallback-select');
      if (fbSel) {
        fbSel.value = '';
        fbSel.dispatchEvent(new Event('change', { bubbles: true }));
      }
    });
    await new Promise((r) => setTimeout(r, 350));
    await page.evaluate(() => {
      const sec = document.querySelector('[aria-label="Failure trace diff inspector"]');
      sec?.scrollIntoView({ behavior: 'instant', block: 'start' });
      window.scrollBy(0, -16);
    });
    await new Promise((r) => setTimeout(r, 250));
    await assertResponsiveIntegrity(page, 'sensitivity-traces-1440');
    await page.screenshot({
      path: path.join(imagesDir, 'flowbench_sensitivity_traces.png'),
    });
    console.log('Captured docs/images/flowbench_sensitivity_traces.png');

    // Screenshot 3: SLA Curve & Token Outliers + All Cases Trace
    await page.goto(targetUrl, { waitUntil: 'networkidle0' });
    await page.waitForSelector('.fb-node-card');
    await page.evaluate(() => {
      const tabs = Array.from(document.querySelectorAll('[role="tab"]'));
      tabs.find((t) => t.textContent?.includes('SLA & outliers'))?.click();
      tabs.find((t) => t.textContent?.includes('All ('))?.click();
    });
    await new Promise((r) => setTimeout(r, 250));
    await page.evaluate(() => {
      const sec = document.querySelector('[aria-label="Node sensitivity, latency, and SLA curve"]');
      sec?.scrollIntoView({ behavior: 'instant', block: 'start' });
      window.scrollBy(0, -16);
    });
    await new Promise((r) => setTimeout(r, 250));
    await assertResponsiveIntegrity(page, 'sla-and-outliers-1440');
    await page.screenshot({
      path: path.join(imagesDir, 'flowbench_sla_outliers.png'),
    });
    console.log('Captured docs/images/flowbench_sla_outliers.png');

    // Screenshot 4: Code Export (TypeScript/Python/LiteLLM) & Config Patch
    await page.evaluate(() => {
      const tabs = Array.from(document.querySelectorAll('[role="tab"]'));
      tabs.find((t) => t.textContent?.includes('Code export'))?.click();
    });
    await new Promise((r) => setTimeout(r, 200));
    await page.evaluate(() => {
      const sec = document.querySelector('[aria-label="Config patch export and custom workflow tools"]');
      sec?.scrollIntoView({ behavior: 'instant', block: 'end' });
    });
    await new Promise((r) => setTimeout(r, 200));
    await assertResponsiveIntegrity(page, 'code-export-1440');
    await page.screenshot({
      path: path.join(imagesDir, 'flowbench_code_export.png'),
    });
    console.log('Captured docs/images/flowbench_code_export.png');

    // Screenshot 4: Mobile 375x812
    await page.setViewport({ width: 375, height: 812, deviceScaleFactor: 2 });
    await page.goto(targetUrl, { waitUntil: 'networkidle0' });
    await page.waitForSelector('.fb-node-card');
    await new Promise((r) => setTimeout(r, 250));
    await assertResponsiveIntegrity(page, 'mobile-375-capture');
    await page.screenshot({ path: path.join(imagesDir, 'flowbench_mobile.png') });
    console.log('Captured docs/images/flowbench_mobile.png');

    // 3. Record animated demo GIF (1280x820 @ 5 fps)
    await page.setViewport({ width: 1280, height: 820, deviceScaleFactor: 1 });
    await page.goto(targetUrl, { waitUntil: 'networkidle0' });
    await page.waitForSelector('.fb-node-card');

    let frameIdx = 0;
    async function captureFrames(count, delayMs = 150) {
      for (let i = 0; i < count; i++) {
        const framePath = path.join(
          framesDir,
          `frame_${String(frameIdx++).padStart(4, '0')}.png`,
        );
        await page.screenshot({ path: framePath });
        await new Promise((r) => setTimeout(r, delayMs));
      }
    }

    // Scene 1: E-Commerce Pareto Optimum
    await captureFrames(6);

    // Scene 2: Reset to Claude 3.5 Sonnet (shows $16.04/1k baseline)
    await page.evaluate(() => {
      const btn = Array.from(document.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Reset to'),
      );
      btn?.click();
    });
    await new Promise((r) => setTimeout(r, 250));
    await captureFrames(6);

    // Scene 3: Downgrade Fraud Reasoner without fallback -> SLA breach
    await page.evaluate(() => {
      const sel = document.getElementById('select-fraud_reasoner');
      if (sel) {
        sel.value = 'gemini-2.0-flash';
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      }
    });
    await new Promise((r) => setTimeout(r, 250));
    await captureFrames(6);

    // Scene 4: Snap to Pareto optimum -> 100% pass, -90.4% savings
    await page.evaluate(() => {
      const btn = Array.from(document.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Snap to Pareto optimum'),
      );
      btn?.click();
    });
    await new Promise((r) => setTimeout(r, 250));
    await captureFrames(7);

    // Scene 5: Switch to Legal NDA Redline (5 nodes)
    await page.evaluate(() => {
      const tabs = Array.from(document.querySelectorAll('[role="tab"]'));
      tabs.find((t) => t.textContent?.includes('Legal NDA Redline'))?.click();
    });
    await new Promise((r) => setTimeout(r, 350));
    await captureFrames(7);

    // Scene 6: Switch to B2B SDR Enrichment
    await page.evaluate(() => {
      const tabs = Array.from(document.querySelectorAll('[role="tab"]'));
      tabs.find((t) => t.textContent?.includes('B2B SDR Enrichment'))?.click();
    });
    await new Promise((r) => setTimeout(r, 350));
    await captureFrames(7);

    const gifPath = path.join(imagesDir, 'flowbench_demo.gif');
    const palettePath = path.join(framesDir, 'palette.png');

    execSync(
      `ffmpeg -y -framerate 5 -i "${path.join(framesDir, 'frame_%04d.png')}" -vf "fps=5,scale=1080:-1:flags=lanczos,palettegen=stats_mode=diff" "${palettePath}"`,
      { stdio: 'pipe' },
    );
    execSync(
      `ffmpeg -y -framerate 5 -i "${path.join(framesDir, 'frame_%04d.png')}" -i "${palettePath}" -lavfi "fps=5,scale=1080:-1:flags=lanczos [x]; [x][1:v] paletteuse=dither=bayer:bayer_scale=3" "${gifPath}"`,
      { stdio: 'pipe' },
    );

    fs.rmSync(framesDir, { recursive: true, force: true });
    console.log(`Generated ${gifPath} from ${frameIdx} frames.`);
  } finally {
    await browser.close();
    if (serverProc?.pid) {
      try {
        execSync(`taskkill /PID ${serverProc.pid} /T /F`, { stdio: 'ignore' });
      } catch {
        // ignore if exited
      }
    }
  }
}

main().catch((err) => {
  console.error('Asset capture failed:', err);
  process.exit(1);
});
