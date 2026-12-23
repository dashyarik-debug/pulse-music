/** Abort a browser request on navigation or timeout, including Safari without AbortSignal.any. */
export function clientTimeout(ms: number, parent?: AbortSignal) {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  const timer = setTimeout(cancel, ms);
  if (parent?.aborted) cancel();
  else parent?.addEventListener('abort', cancel, { once: true });
  controller.signal.addEventListener(
    'abort',
    () => {
      clearTimeout(timer);
      parent?.removeEventListener('abort', cancel);
    },
    { once: true }
  );
  return controller.signal;
}
