// Injected only for an explicitly requested local benchmark run.
(async () => {
  const mark = (stage, ms = 0) => window.__TAURI_INTERNALS__.invoke("benchmark_mark", { stage, ms });
  const waitFor = selector => new Promise((resolve, reject) => {
    const find = () => document.querySelector(selector);
    if (find()) return resolve(find());
    const observer = new MutationObserver(() => {
      const node = find();
      if (node) { clearTimeout(timer); observer.disconnect(); resolve(node); }
    });
    const timer = setTimeout(() => { observer.disconnect(); reject(new Error(selector)); }, 25000);
    observer.observe(document.body, { childList: true, subtree: true });
  });
  // Hidden macOS sessions can suspend frame callbacks while DOM layout and IPC still work.
  const painted = () => Promise.race([
    new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))),
    new Promise(resolve => setTimeout(() => resolve(false), 1000)),
  ]);
  try {
    const row = await waitFor(".logRow");
    row.getBoundingClientRect();
    await mark("history_ready");
    if (await painted()) await mark("history");
    row.click();
    const file = await waitFor(".fileRow");
    const start = performance.now();
    file.click();
    (await waitFor(".drawerContent .patch")).getBoundingClientRect();
    await mark("diff_ready", Math.round(performance.now() - start));
    if (await painted()) await mark("diff", Math.round(performance.now() - start));
    document.querySelector('[aria-label="关闭提交详情"]').click();
    await mark("done");
  } catch { await mark("unavailable"); }})();
