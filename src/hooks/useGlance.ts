/**
 * useGlance — "Beside": the listings and figures the text is talking about,
 * held in a column beside it (port of reader-glance.js).
 *
 * The column holds the last few code listings and figures the reading has
 * passed, oldest at the top, newest at the foot. Each card is a *clone* of
 * what is already in the chapter (a <pre> with its syntax colouring and the
 * formatter's indentation, a figure with its caption), never a re-render, so
 * nothing here can move a bookmark, a note or the play position.
 *
 * The cards are imperative DOM inside `#glanceBody` (clones of live nodes);
 * the pane's head is React, fed by `head` state from here. The hook follows
 * `reader.current` while playing and the scroll position otherwise.
 */

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { CODE_TAGGED_EVENT } from '../lib/codeDetect';
import { store } from '../lib/storage';

export const GLANCE_EVENT = 'glance-settings-change';

export const DEFAULT_WINDOW = 5;
export const DEFAULT_KEEP = 5;
export const MAX_KEEP = 8;
const MIN_LINES = 2;
const MIN_IMAGE_PX = 80;

export interface GlanceSettings {
    enabled: boolean;
    floating: boolean;
    hold: boolean;
    wrap: boolean;
    window: number;
    keep: number;
}

const clampNum = (value: unknown, fallback: number, min: number, max: number) => {
    const n = parseInt(String(value), 10);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

export function readGlanceSettings(): GlanceSettings {
    return {
        enabled: store.get('glance') === '1',
        floating: store.get('glance-float') === '1',
        // On by default: a listing stays until the kept run pushes it off.
        hold: store.get('glance-hold') !== '0',
        wrap: store.get('glance-wrap') === '1',
        window: clampNum(store.get('glance-window'), DEFAULT_WINDOW, 1, 40),
        keep: clampNum(store.get('glance-keep'), DEFAULT_KEEP, 1, MAX_KEEP),
    };
}

/** Persist one setting and tell every listener (the hook, the settings box). */
export function setGlanceSetting<K extends keyof GlanceSettings>(key: K, value: GlanceSettings[K]) {
    const map: Record<keyof GlanceSettings, string> = {
        enabled: 'glance',
        floating: 'glance-float',
        hold: 'glance-hold',
        wrap: 'glance-wrap',
        window: 'glance-window',
        keep: 'glance-keep',
    };
    if (typeof value === 'boolean') store.set(map[key], value ? '1' : '0');
    else store.set(map[key], String(key === 'window' ? clampNum(value, DEFAULT_WINDOW, 1, 40) : clampNum(value, DEFAULT_KEEP, 1, MAX_KEEP)));
    window.dispatchEvent(new CustomEvent(GLANCE_EVENT, { detail: { key, value } }));
}

interface GlanceItem {
    kind: 'code' | 'image';
    node: HTMLElement;
    /** The sentence the item follows. */
    anchor: number;
    /** The last sentence the item owns (a listing's last line, a caption). */
    end: number;
    lines?: string[];
    box?: HTMLElement | null;
}

interface CardEl extends HTMLElement {
    _glanceItem?: GlanceItem;
}

export interface GlanceHead {
    count: number;
    pinned: boolean;
    /** The head's distance text: 'here', '3 sentences back', '2 held', 'pinned'. */
    dist: string;
}

export interface UseGlanceOptions {
    contentAreaRef: RefObject<HTMLElement | null>;
    viewerRef: RefObject<HTMLElement | null>;
    isPlaying: boolean;
    /** The chapter's current sentence index (data-sentence, not the player's). */
    currentSentence: number | null;
    /** Chapter identity: the column resets when it changes. */
    chapterKey: number | string;
    /** Scroll the chapter to an element (pdfView.reveal + scrollIntoView). */
    onReveal: (el: HTMLElement) => void;
}

const SVG = 'width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"';
const ICON_PIN = `<svg ${SVG}><path d="M9 3h6l-1 5 3.5 3.5V14H6.5v-2.5L10 8z"/><path d="M12 14v7"/></svg>`;
const ICON_JUMP = `<svg ${SVG}><path d="M14 4h6v6"/><path d="M20 4 10.5 13.5"/><path d="M18 14.5V19a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 4 19V8a1.5 1.5 0 0 1 1.5-1.5H10"/></svg>`;
const PIN_ON = 'Unpin — go back to following the reading';
const PIN_OFF = 'Pin this one — hold it alone, past everything the reading goes on to';

export function useGlance(opts: UseGlanceOptions) {
    const { contentAreaRef, viewerRef, isPlaying, currentSentence, chapterKey, onReveal } = opts;
    const [settings, setSettings] = useState<GlanceSettings>(readGlanceSettings);
    const [head, setHead] = useState<GlanceHead>({ count: 0, pinned: false, dist: '' });

    const settingsRef = useRef(settings);
    settingsRef.current = settings;
    const playingRef = useRef(isPlaying);
    playingRef.current = isPlaying;
    const onRevealRef = useRef(onReveal);
    onRevealRef.current = onReveal;

    const items = useRef<GlanceItem[]>([]);
    const stack = useRef<GlanceItem[]>([]);
    const pinned = useRef<GlanceItem | null>(null);
    const current = useRef(-1);

    const bodyEl = () => document.getElementById('glanceBody');
    const paneEl = () => document.getElementById('glancePane');

    // Settings, from this hook or from the settings box.
    useEffect(() => {
        const onChange = () => setSettings(readGlanceSettings());
        window.addEventListener(GLANCE_EVENT, onChange);
        return () => window.removeEventListener(GLANCE_EVENT, onChange);
    }, []);

    const newest = () => (stack.current.length ? stack.current[stack.current.length - 1] : null);

    // ------------------------------------------------------------ the drawing

    const paintHeadAndDistances = useCallback(() => {
        const body = bodyEl();
        const n = stack.current.length;
        if (body) {
            body.classList.toggle('glance-stacked', n > 1);
            for (const el of Array.from(body.children) as CardEl[]) {
                const item = el._glanceItem;
                const dist = el.querySelector('.glance-card-dist');
                if (!item || !dist) continue;
                const back = current.current - item.end;
                dist.textContent = pinned.current === item ? 'pinned' : back <= 0 ? 'here' : `${back} back`;
                el.classList.toggle('glance-card-live', item === newest());
                const pin = el.querySelector<HTMLElement>('.glance-card-pin');
                if (pin) {
                    const on = pinned.current === item;
                    pin.classList.toggle('active', on);
                    pin.setAttribute('aria-pressed', String(on));
                    pin.title = on ? PIN_ON : PIN_OFF;
                }
            }
            // When the sentence being read is one of a held listing's own
            // lines, mark it in the column too.
            body.querySelectorAll('.glance-line-current').forEach((el) => el.classList.remove('glance-line-current'));
            if (n) {
                body.querySelectorAll(`[data-sentence="${CSS.escape(String(current.current))}"]`).forEach((el) => el.classList.add('glance-line-current'));
            }
        }
        const item = newest();
        let dist = '';
        if (item) {
            if (pinned.current) dist = 'pinned';
            else if (n > 1) dist = `${n} held`;
            else {
                const back = current.current - item.end;
                dist = back <= 0 ? 'here' : back === 1 ? '1 sentence back' : `${back} sentences back`;
            }
        }
        setHead({ count: n, pinned: !!pinned.current, dist });
    }, []);

    const scrollToFoot = useCallback(() => {
        // A frame late, so the card being scrolled to is laid out.
        requestAnimationFrame(() => {
            const body = bodyEl();
            const el = body?.lastElementChild as HTMLElement | null;
            if (!body || !el) return;
            const top = el.offsetHeight + 24 >= body.clientHeight ? Math.max(0, el.offsetTop - 6) : body.scrollHeight;
            body.scrollTo({ top, behavior: 'smooth' });
        });
    }, []);

    const togglePinRef = useRef<(item?: GlanceItem) => void>(() => {});

    const codeCard = (item: GlanceItem): HTMLElement => {
        let pre: HTMLElement;
        if (item.node.tagName === 'PRE') {
            // Comes across whole: the colouring and the formatter's indent are
            // in the markup. The badge and the way back belong to the text.
            pre = item.node.cloneNode(true) as HTMLElement;
            pre.querySelectorAll('.code-auto-tools, .code-auto-restore, button').forEach((el) => el.remove());
            pre.classList.add('glance-code');
        } else {
            pre = document.createElement('pre');
            pre.className = 'glance-code';
            pre.textContent = (item.lines || []).join('\n');
        }
        // Ids would be duplicates of the chapter's, and the read/marked
        // classes are live state this copy cannot keep up with.
        pre.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id'));
        pre.querySelectorAll('.current, .highlight').forEach((el) => el.classList.remove('current', 'highlight'));
        return pre;
    };

    const imageCard = (item: GlanceItem): HTMLElement => {
        const wrap = document.createElement('figure');
        wrap.className = 'glance-figure';
        const img = item.node.cloneNode(false) as HTMLImageElement;
        img.removeAttribute('style');
        img.removeAttribute('id');
        img.loading = 'lazy';
        // A figure that arrives with no height yet is laid out after the
        // scroll meant to show it — follow it down once the picture is there.
        img.addEventListener(
            'load',
            () => {
                if ((bodyEl()?.lastElementChild as CardEl | null)?._glanceItem === item) scrollToFoot();
            },
            { once: true },
        );
        wrap.appendChild(img);
        const caption = item.box?.querySelector('figcaption, h6, .caption');
        const text = (caption?.textContent || '').trim();
        if (text) {
            const cap = document.createElement('figcaption');
            cap.textContent = text;
            wrap.appendChild(cap);
        }
        return wrap;
    };

    const card = (item: GlanceItem): CardEl => {
        const el = document.createElement('article') as CardEl;
        el.className = 'glance-card';
        el._glanceItem = item;

        const h = document.createElement('header');
        h.className = 'glance-card-head';
        const kind = document.createElement('span');
        kind.className = 'glance-card-kind';
        kind.textContent = item.kind === 'image' ? 'Figure' : 'Listing';
        const dist = document.createElement('span');
        dist.className = 'glance-card-dist';
        const pin = document.createElement('button');
        pin.type = 'button';
        pin.className = 'glance-card-btn glance-card-pin';
        pin.title = PIN_OFF;
        pin.setAttribute('aria-label', 'Pin this one');
        pin.innerHTML = ICON_PIN;
        pin.onclick = () => togglePinRef.current(item);
        const jump = document.createElement('button');
        jump.type = 'button';
        jump.className = 'glance-card-btn';
        jump.title = 'Take the page to this one';
        jump.setAttribute('aria-label', 'Go to it in the text');
        jump.innerHTML = ICON_JUMP;
        jump.onclick = () => onRevealRef.current(item.node);
        h.append(kind, dist, pin, jump);

        el.appendChild(h);
        el.appendChild(item.kind === 'image' ? imageCard(item) : codeCard(item));
        return el;
    };

    /**
     * Reconcile the column against the run it should be holding. A card for an
     * item already on screen is left exactly where it is.
     */
    const render = useCallback(
        (wanted: GlanceItem[], force = false) => {
            const body = bodyEl();
            if (!body) {
                stack.current = wanted.slice();
                paintHeadAndDistances();
                return;
            }
            if (force) body.innerHTML = '';
            const keepNodes = new Set(wanted.map((it) => it.node));
            for (const el of Array.from(body.children) as CardEl[]) {
                if (!keepNodes.has(el._glanceItem?.node as HTMLElement)) el.remove();
            }
            const have = new Map((Array.from(body.children) as CardEl[]).map((el) => [el._glanceItem!.node, el]));
            let arrived: HTMLElement | null = null;
            wanted.forEach((item, i) => {
                let el = have.get(item.node);
                if (el) el._glanceItem = item; // the same block, re-scanned
                else {
                    el = card(item);
                    arrived = el;
                }
                const at = body.children[i] ?? null;
                if (at !== el) body.insertBefore(el, at);
            });
            stack.current = wanted.slice();
            paintHeadAndDistances();
            // Only a card that landed at the foot pulls the column down to it.
            if (arrived && arrived === body.lastElementChild) scrollToFoot();
        },
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [paintHeadAndDistances, scrollToFoot],
    );

    /** The run of items the column should be holding now. */
    const wanted = useCallback((): GlanceItem[] => {
        if (pinned.current) return [pinned.current];
        const s = settingsRef.current;
        const passed: GlanceItem[] = [];
        for (const it of items.current) {
            if (it.anchor > current.current) break;
            passed.push(it);
        }
        const run = passed.slice(-s.keep);
        return s.hold ? run : run.filter((it) => current.current - it.end <= s.window);
    }, []);

    const decide = useCallback(
        (force = false) => {
            if (!settingsRef.current.enabled) return;
            render(wanted(), force);
        },
        [render, wanted],
    );

    // ------------------------------------------------ what is in the chapter

    const usableImage = (img: HTMLImageElement) => {
        // A rasterised PDF page is the page itself, not an illustration in it —
        // but the import cuts a PDF's figures out as .pdf-figure images.
        if (img.closest('.page-image, .pf') && !img.closest('.pdf-figure')) return false;
        if (img.closest('.glance-pane')) return false;
        const w = img.getBoundingClientRect().width || img.naturalWidth || 0;
        const h = img.getBoundingClientRect().height || img.naturalHeight || 0;
        // Zero means it has not loaded yet — let it through and judge it later.
        if (w && w < MIN_IMAGE_PX) return false;
        if (h && h < MIN_IMAGE_PX) return false;
        return true;
    };

    /** Index every listing and figure in the rendered chapter. */
    const scan = useCallback(() => {
        const viewer = viewerRef.current;
        items.current = [];
        if (!viewer) return;

        let last = -1;
        let run: { block: Element | null; item: GlanceItem } | null = null;
        let pre: { node: HTMLElement; item: GlanceItem } | null = null;
        let figure: GlanceItem | null = null;

        for (const node of viewer.querySelectorAll<HTMLElement>('pre, img, .sentence')) {
            if (pre && !pre.node.contains(node)) pre = null;
            if (figure && figure.box && !figure.box.contains(node)) figure = null;

            if (node.tagName === 'PRE') {
                run = null;
                if (pre) continue; // a <pre> inside a <pre>
                if (!(node.textContent || '').trim()) continue;
                const item: GlanceItem = { kind: 'code', node, anchor: last, end: last };
                items.current.push(item);
                pre = { node, item };
                continue;
            }
            if (node.tagName === 'IMG') {
                run = null;
                if (pre) continue;
                if (!usableImage(node as HTMLImageElement)) continue;
                const box = node.closest<HTMLElement>('figure, .figure');
                const item: GlanceItem = { kind: 'image', node, anchor: last, end: last, box };
                items.current.push(item);
                // Only an image inside a figure can have a caption after it.
                figure = box ? item : null;
                continue;
            }

            const idx = parseInt(node.dataset.sentence ?? '', 10);
            if (!Number.isFinite(idx)) continue;
            last = idx;
            if (pre) {
                // Lines of a listing that *are* in the reading stream.
                if (pre.item.anchor < 0) pre.item.anchor = idx;
                pre.item.end = idx;
                continue;
            }
            if (figure) {
                figure.end = idx; // the caption
                continue;
            }
            if (node.classList.contains('code-sentence')) {
                const block = node.closest('td, pre, blockquote, li, figure') || node.parentElement;
                // Leading whitespace with a newline is the markup's own pretty
                // printing; spaces or tabs without one are indentation.
                const text = (node.textContent || '').replace(/^\s*[\r\n]\s*/, '').replace(/\s+$/, '');
                if (!text.trim()) continue;
                if (run && run.block === block) {
                    run.item.end = idx;
                    run.item.lines!.push(text);
                } else {
                    const item: GlanceItem = { kind: 'code', node, anchor: idx, end: idx, lines: [text] };
                    items.current.push(item);
                    run = { block, item };
                }
                continue;
            }
            run = null;
        }

        // A listing of one line is a stray fragment; <pre> blocks are kept
        // whatever their length.
        items.current = items.current.filter((it) => !it.lines || it.lines.length >= MIN_LINES);
        for (const it of items.current) if (it.end < it.anchor) it.end = it.anchor;

        // The pinned item's element survives a re-scan (same DOM node).
        if (pinned.current) {
            const p = pinned.current;
            pinned.current = items.current.find((it) => it.node === p.node) || null;
        }
        // Rebuilt from scratch: on the second pass the formatter has just
        // rebuilt the <pre> blocks, and a card cloned on the first pass is
        // holding the loose paragraph the listing used to be.
        decide(true);
    }, [decide, viewerRef]);

    // The chapter's code verdicts land here. A frame late so the formatter,
    // which listens to the same event, has rebuilt its blocks first.
    useEffect(() => {
        let raf = 0;
        const onTagged = () => {
            cancelAnimationFrame(raf);
            raf = requestAnimationFrame(() => scan());
        };
        document.addEventListener(CODE_TAGGED_EVENT, onTagged);
        return () => {
            document.removeEventListener(CODE_TAGGED_EVENT, onTagged);
            cancelAnimationFrame(raf);
        };
    }, [scan]);

    /** A chapter is about to be replaced: forget what the last one held. */
    const reset = useCallback(() => {
        items.current = [];
        pinned.current = null;
        current.current = -1;
        render([], true);
    }, [render]);

    const lastChapter = useRef(chapterKey);
    useEffect(() => {
        if (lastChapter.current === chapterKey) return;
        lastChapter.current = chapterKey;
        reset();
    }, [chapterKey, reset]);

    // ----------------------------------------------------- following the read

    const setSentence = useCallback(
        (index: number | null | undefined) => {
            if (index == null || !Number.isFinite(index)) return;
            current.current = index;
            decide();
        },
        [decide],
    );

    useEffect(() => {
        setSentence(currentSentence);
    }, [currentSentence, setSentence]);

    // Reading without playback: follow the page instead of the voice.
    useEffect(() => {
        const area = contentAreaRef.current;
        if (!area) return;
        let ticking = false;
        const onScroll = () => {
            if (!settingsRef.current.enabled || playingRef.current || ticking) return;
            ticking = true;
            requestAnimationFrame(() => {
                ticking = false;
                const viewer = viewerRef.current;
                if (!viewer) return;
                const rect = area.getBoundingClientRect();
                const line = rect.top + rect.height * 0.3;
                let best: HTMLElement | null = null;
                for (const el of viewer.querySelectorAll<HTMLElement>('.sentence')) {
                    const r = el.getBoundingClientRect();
                    if (r.bottom < rect.top || r.top > rect.bottom) continue;
                    if (r.top > line) break;
                    best = el;
                }
                const idx = best ? parseInt(best.dataset.sentence ?? '', 10) : NaN;
                if (Number.isFinite(idx) && idx !== current.current) {
                    current.current = idx;
                    decide();
                }
            });
        };
        area.addEventListener('scroll', onScroll, { passive: true });
        return () => area.removeEventListener('scroll', onScroll);
    }, [contentAreaRef, decide, viewerRef]);

    // ------------------------------------------------------------ the switches

    const update = useCallback(<K extends keyof GlanceSettings>(key: K, value: GlanceSettings[K]) => {
        setSettings((s) => ({ ...s, [key]: value }));
        settingsRef.current = { ...settingsRef.current, [key]: value };
        setGlanceSetting(key, value);
    }, []);

    const setEnabled = useCallback(
        (on: boolean) => {
            if (on === settingsRef.current.enabled) return;
            update('enabled', on);
            if (!on) {
                pinned.current = null;
                render([], true);
            } else {
                scan();
                decide();
            }
        },
        [decide, render, scan, update],
    );

    // Mode classes on the pane and its wrapper (.content-wrap).
    useEffect(() => {
        const pane = paneEl();
        const wrap = pane?.parentElement;
        wrap?.classList.toggle('glance-floating', settings.floating);
        if (!settings.enabled) render([], true);
        else decide();
        return () => wrap?.classList.remove('glance-floating');
    }, [settings.enabled, settings.floating, settings.hold, settings.keep, settings.window, decide, render]);

    const togglePin = useCallback(
        (item?: GlanceItem) => {
            const want = item || newest();
            pinned.current = pinned.current && (!item || pinned.current === item) ? null : want;
            decide();
        },
        [decide],
    );
    togglePinRef.current = togglePin;

    const revealShown = useCallback(() => {
        const item = newest();
        if (item?.node) onRevealRef.current(item.node);
    }, []);

    return useMemo(
        () => ({
            ...settings,
            head,
            setEnabled,
            toggle: () => setEnabled(!settingsRef.current.enabled),
            setHold: (on: boolean) => update('hold', on),
            setFloating: (on: boolean) => update('floating', on),
            setWrap: (on: boolean) => update('wrap', on),
            setWindow: (v: number) => update('window', clampNum(v, DEFAULT_WINDOW, 1, 40)),
            setKeep: (v: number) => update('keep', clampNum(v, DEFAULT_KEEP, 1, MAX_KEEP)),
            togglePin: () => togglePin(),
            revealShown,
            setSentence,
            reset,
            scan,
        }),
        [settings, head, setEnabled, update, togglePin, revealShown, setSentence, reset, scan],
    );
}

export type GlanceController = ReturnType<typeof useGlance>;
