/** Follow an expanding scroll view unless the reader deliberately moves up.
 * ScrollHeight changes are not user intent: receiving new streamed text must
 * never pause following merely because the bottom temporarily moved away. */
export class ScrollFollow {
  private following = true;
  private lastTop = 0;

  get active() { return this.following; }

  reset() { this.following = true; this.lastTop = 0; }
  pause() { this.following = false; }
  resume() { this.following = true; }

  /** Record scroll produced by following so it cannot masquerade as user input. */
  pinned(scrollHeight: number, clientHeight: number) {
    this.lastTop = Math.max(0, scrollHeight - clientHeight);
  }

  /** Scroll events can also originate from browser anchoring or content growth. */
  scrolled(top: number, remaining: number) {
    if (remaining < 24) this.following = true;
    else if (top < this.lastTop - 1) this.following = false;
    this.lastTop = top;
    return this.following;
  }
}
