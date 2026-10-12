/**
 * Navigation tickets and the anchor-at-top scroll.
 *
 * Every jump that ends in a scroll takes a ticket, and each landing scroll
 * checks the ticket is still the current one before it moves anything.
 *
 * All of these scrolls are on timers — the chapter landing waits 100 ms for
 * the section to lay out, the anchor settle below runs for up to 1.5 s — so
 * without a ticket a section's own "open where you left off" scroll and a
 * TOC jump made a moment later both fire, and whichever lands last wins. On a
 * slow fixed-layout book that was the stale one about half the time, which is
 * what made the contents look as if they went to the wrong page and disagreed
 * with themselves.
 */

let navSeq = 0;

/** Take a fresh ticket; every older one is now stale. */
export const takeNav = (): number => ++navSeq;
/** The ticket a jump made right now would be checked against. */
export const currentNav = (): number => navSeq;
export const navIsCurrent = (ticket: number): boolean => ticket === navSeq;

/** How long the settle loop keeps re-asserting the scroll. */
export const ANCHOR_SETTLE_MS = 1500;

/**
 * Put an anchor at the top of the reading pane and keep it there while the
 * section settles.
 *
 * A fixed-layout section is still resolving when its anchor is first found:
 * page backgrounds decode, fit-width rescales, and every page below the one
 * being measured moves. A single scroll computed at that moment is aimed at
 * where the page *was* — on a photo book every TOC click landed on the
 * section's first page and only crept to the wanted page a second or two
 * later. So the scroll is re-asserted each frame until the anchor's offset
 * holds still, and it is instant: a long smooth glide over thousands of
 * pixels is what made the jump look lost in the first place.
 *
 * The reader taking over mid-settle wins — a wheel, touch, pointer or key
 * stops the loop so nothing tugs the page back from under their hand.
 */
export function scrollAnchorIntoView(target: Element | null, area: Element | null, ticket: number = navSeq): void {
    if (!target || !area) return;
    const started = performance.now();
    let cancelled = false;
    let lastTop: number | null = null;
    let held = 0;
    const stop = () => {
        cancelled = true;
    };
    const events = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;
    events.forEach((ev) => window.addEventListener(ev, stop, { passive: true }));
    const done = () => events.forEach((ev) => window.removeEventListener(ev, stop));

    const settle = () => {
        if (cancelled || !target.isConnected || !navIsCurrent(ticket)) return done();
        const top = target.getBoundingClientRect().top;
        const want = area.getBoundingClientRect().top;
        if (Math.abs(top - want) > 2) {
            target.scrollIntoView({ block: 'start' });
            held = 0;
        } else if (lastTop !== null && Math.abs(top - lastTop) < 0.5) {
            held++;
        }
        lastTop = top;
        if (held >= 3 || performance.now() - started > ANCHOR_SETTLE_MS) return done();
        requestAnimationFrame(settle);
    };
    settle();
}
