/** Coalesce notifications until the next paint. Owners must cancel on cleanup. */
export function frameTask(run: () => void) {
  let frame: number | null = null;
  const cancel = () => {
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
  };
  return {
    schedule() {
      if (frame !== null) return;
      frame = requestAnimationFrame(() => { frame = null; run(); });
    },
    flush() {
      if (frame === null) return;
      cancel();
      run();
    },
    cancel,
  };
}
