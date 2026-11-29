/**
 * Photoreading — the pure half of reader-photoread.js and the photoreading
 * mode bar in reader.js (4992–5214).
 *
 * The five PhotoReading steps (Prepare · Preview · PhotoRead · Activate ·
 * Postview) are data; one *session* is one pass through them for a book,
 * holding the purpose statement, per-step notes, and the highlights and
 * anchored notes collected along the way. The mode bar skims by scrolling
 * one viewer page at a time; its page maths and the whole-book scrubber
 * (weighted by each section's sentence count) live here so they can be
 * tested without a DOM.
 */

import type { Chapter, PhotoreadSession } from './types';

// ---------------------------------------------------------------- steps

export interface StepField {
    key: string;
    label: string;
    placeholder?: string;
}

export interface StepDef {
    key: string;
    num: number;
    title: string;
    time: string;
    goal: string;
    list: string[];
    tip: string;
    fields: StepField[];
}

export const PHOTOREAD_STEPS: readonly StepDef[] = [
    {
        key: 'prepare',
        num: 1,
        title: 'Prepare',
        time: '2–3 min',
        goal: 'Decide what you want from this book and settle into a relaxed, alert state.',
        list: [
            'Write a clear purpose: what do you want to be able to do or know afterwards?',
            'Note what you already know — it gives new ideas something to attach to.',
            'Decide how much time you will give the book today.',
            'Relax: sit upright, breathe slowly, soften your gaze (the "tangerine" trick: imagine a weight resting just above the back of your head).',
        ],
        tip: 'A purpose you can say in one sentence is the single biggest lever in the whole method.',
        fields: [
            { key: 'purpose', label: 'What do you want to learn from this book?', placeholder: 'I want to be able to…' },
            { key: 'known', label: 'What do you already know about it?', placeholder: 'I already know…' },
        ],
    },
    {
        key: 'preview',
        num: 2,
        title: 'Preview',
        time: '5–8 min',
        goal: 'Survey the terrain so your mind knows what it is about to take in.',
        list: [
            'Skim the table of contents, headings, introduction and summary.',
            'Sample a page or two from the middle to feel the style and density.',
            'Collect trigger words — the terms that keep recurring (the Key Terms panel helps).',
            'Highlight sentences that catch your eye: select them and press H, or use the Highlight button below.',
            'Decide: is this book still worth your purpose? Adjust the purpose if the preview changed it.',
        ],
        tip: 'Preview is a survey, not a read. If you find yourself reading paragraphs, move on.',
        fields: [{ key: 'triggers', label: 'Trigger words & key terms you spotted', placeholder: 'e.g. coroutine, event loop, awaitable…' }],
    },
    {
        key: 'photoread',
        num: 3,
        title: 'PhotoRead',
        time: '3–5 min',
        goal: 'Expose every page to your other-than-conscious mind at a steady rhythm.',
        list: [
            'Restate your purpose silently. Affirm: "As I PhotoRead, all I want is available to me."',
            'Use PhotoFocus: soften your eyes so you see the whole page, and the four corners at once, rather than any one word.',
            'Set the pace to one page every 1–2 seconds and press Play. Let the pages flow; do not try to read.',
            'Keep the rhythm with a quiet chant ("re-lax… re-lax…") and breathe evenly.',
            'Close with an affirmation and a moment of stillness before moving on.',
        ],
        tip: 'Nothing should feel like effort here. If you notice yourself reading, soften your gaze again.',
        fields: [],
    },
    {
        key: 'activate',
        num: 4,
        title: 'Activate',
        time: '10–20 min',
        goal: 'Draw what you exposed yourself to into conscious awareness.',
        list: [
            'Let the material incubate first — twenty minutes to a day if you can.',
            'Mind-probe: write the questions you most want the book to answer.',
            'Super-read: run your eyes down the centre of each page; dip in wherever something pulls you.',
            'Rapid-read the passages that answer your questions; skip the rest.',
            'Sketch a mind map of what you have so far.',
        ],
        tip: 'Trust the pull. The passages that draw your attention are usually the ones that matter for your purpose.',
        fields: [{ key: 'questions', label: 'Questions you want the book to answer', placeholder: 'What… Why… How…' }],
    },
    {
        key: 'postview',
        num: 5,
        title: 'Postview',
        time: '5–10 min',
        goal: 'Review, capture and decide what comes next.',
        list: [
            'Revisit your purpose and your trigger words. What do you now know that you did not?',
            'Highlight the passages worth keeping (select, press H) and write notes on them (select, press N).',
            'Rate how far the book took you toward your purpose.',
            'Decide the next step: another activation pass, a full read of a few chapters, or done.',
        ],
        tip: 'Everything collected here is also saved to your global Bookmarks and Notes, so it stays with the book.',
        fields: [{ key: 'takeaways', label: 'What you now know / what comes next', placeholder: 'Key takeaways, and the next step…' }],
    },
];

export const stepDef = (key: string | null | undefined): StepDef | null => PHOTOREAD_STEPS.find((s) => s.key === key) ?? null;
export const stepIndex = (key: string | null | undefined): number => PHOTOREAD_STEPS.findIndex((s) => s.key === key);

/** The one-line nudge under the checklist that depends on the step. */
export function stepHint(key: string): 'pace' | 'capture' | null {
    if (key === 'photoread') return 'pace';
    if (key === 'preview' || key === 'postview') return 'capture';
    return null;
}

// -------------------------------------------------------------- sessions

/** A highlight or an anchored note collected in a session. */
export interface PhotoreadEntry {
    id: string;
    step: string;
    chapterIndex: number;
    sentenceIndex: number;
    sentenceEndIndex: number;
    chapterTitle: string;
    text: string;
    note?: string;
    /** Id of the mirrored global bookmark / note, when one was made. */
    globalId?: string;
    createdAt: string;
}

export interface Session extends PhotoreadSession {
    fields: Record<string, string>;
    stepNotes: Record<string, string>;
    highlights: PhotoreadEntry[];
    notes: PhotoreadEntry[];
}

export const sessionStorageKey = (bookId: string) => `photoread-session-${bookId}`;
export const INTERVAL_KEY = 'photoreadInterval';
export const INTERVALS = [1, 2, 3, 4, 5, 8, 10, 15, 20, 30] as const;
export const DEFAULT_INTERVAL = 5;
export const SAVE_DEBOUNCE_MS = 800;

/** Fill in whatever the server record is missing so the UI never guards. */
export function normalizeSession(raw: PhotoreadSession): Session {
    const r = raw as Partial<Session>;
    return {
        ...raw,
        step: typeof raw.step === 'string' && stepDef(raw.step) ? raw.step : PHOTOREAD_STEPS[0].key,
        fields: r.fields && typeof r.fields === 'object' ? { ...r.fields } : {},
        stepNotes: r.stepNotes && typeof r.stepNotes === 'object' ? { ...r.stepNotes } : {},
        highlights: Array.isArray(r.highlights) ? [...r.highlights] : [],
        notes: Array.isArray(r.notes) ? [...r.notes] : [],
    };
}

/** Which session to open: the one this browser last used for the book, else the first. */
export function pickCurrent(sessions: Session[], wantedId: string | null): Session | null {
    return sessions.find((s) => s.id === wantedId) ?? sessions[0] ?? null;
}

export const nextSessionTitle = (sessions: { length: number }) => `Session ${sessions.length + 1}`;

export const sessionCount = (s: Session | null) => (s ? s.highlights.length + s.notes.length : 0);

export function deleteConfirmText(s: Session): string {
    const n = sessionCount(s);
    return `Delete "${s.title}"${n ? ` and its ${n} collected item${n === 1 ? '' : 's'}` : ''}? Your global bookmarks and notes are kept.`;
}

export function isDuplicateHighlight(s: Session, chapterIndex: number, first: number, last: number): boolean {
    return s.highlights.some((h) => h.chapterIndex === chapterIndex && h.sentenceIndex === first && h.sentenceEndIndex === last);
}

export interface EntrySource {
    sentences: { index: number; text: string }[];
    rawText: string;
}

/** The record a highlight (`kind: 'h'`) or note (`kind: 'n'`) keeps in the session. */
export function makeEntry(
    kind: 'h' | 'n',
    s: Session,
    cap: EntrySource,
    chapterIndex: number,
    chapterTitle: string,
    now = new Date(),
): PhotoreadEntry {
    const first = cap.sentences[0];
    const last = cap.sentences[cap.sentences.length - 1];
    const joined = cap.sentences.map((x) => x.text).join(' ');
    return {
        id: kind + now.getTime().toString(36),
        step: s.step,
        chapterIndex,
        sentenceIndex: first.index,
        sentenceEndIndex: last.index,
        chapterTitle,
        text: (cap.rawText || joined).slice(0, 1000),
        createdAt: now.toISOString(),
    };
}

/** What the mirrored global bookmark quotes: the touched sentences, clipped. */
export function bookmarkText(cap: EntrySource): string {
    const joined = cap.sentences.map((x) => x.text).join(' ');
    return joined.substring(0, 200) + (joined.length > 200 ? '...' : '');
}

/** The quote shown over the note composer. */
export const composerQuote = (cap: EntrySource) => (cap.rawText || cap.sentences.map((x) => x.text).join(' ')).slice(0, 300);

export type CollectedItem = PhotoreadEntry & { kind: 'highlight' | 'note' };

export interface CollectedGroup {
    def: StepDef;
    items: CollectedItem[];
    /** Field values other than purpose / known (those head the list). */
    extra: { key: string; label: string; value: string }[];
    stepNote: string;
    counts: string;
}

/** The Collected tab: per step, in step order, only the steps with something in them. */
export function collectedGroups(s: Session): CollectedGroup[] {
    const items: CollectedItem[] = [
        ...s.highlights.map((h) => ({ ...h, kind: 'highlight' as const })),
        ...s.notes.map((n) => ({ ...n, kind: 'note' as const })),
    ];
    const groups: CollectedGroup[] = [];
    for (const def of PHOTOREAD_STEPS) {
        const mine = items.filter((i) => i.step === def.key).sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
        const stepNote = (s.stepNotes[def.key] || '').trim();
        const extra = def.fields
            .map((f) => ({ key: f.key, label: f.label, value: (s.fields[f.key] || '').trim() }))
            .filter((f) => f.value && f.key !== 'purpose' && f.key !== 'known');
        if (!mine.length && !stepNote && !extra.length) continue;
        const nh = mine.filter((i) => i.kind === 'highlight').length;
        const nn = mine.length - nh;
        const counts = [nh ? `${nh} highlight${nh === 1 ? '' : 's'}` : '', nn ? `${nn} note${nn === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · ');
        groups.push({ def, items: mine, extra, stepNote, counts });
    }
    return groups;
}

export function formatDate(iso: string | undefined): string {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + ' ' + d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

// ------------------------------------------------------------- mode maths

/** px of the previous page kept visible at the fold. */
export const PR_OVERLAP = 40;
/** Book scrubber steps; fine enough to land inside a section. */
export const PR_BOOK_RES = 1000;

export interface ScrollMetrics {
    scrollTop: number;
    scrollHeight: number;
    clientHeight: number;
}

/** A "page" is a viewport-height step, so PDFs and reflowed EPUBs page the same. */
export const pageHeight = (clientHeight: number) => Math.max(120, clientHeight - PR_OVERLAP);

export const scrollable = (m: ScrollMetrics) => Math.max(0, m.scrollHeight - m.clientHeight);

export function pageCount(m: ScrollMetrics): number {
    return Math.max(1, Math.ceil(scrollable(m) / pageHeight(m.clientHeight)) + 1);
}

export function pageAt(m: ScrollMetrics): number {
    return Math.min(pageCount(m) - 1, Math.round(m.scrollTop / pageHeight(m.clientHeight)));
}

/** The scrollTop that shows a given page. */
export const pageTop = (page: number, clientHeight: number) => page * pageHeight(clientHeight);

/** A section's last partial page rounds back, so "forward from the bottom" means it is done. */
export const atBottom = (m: ScrollMetrics) => m.scrollTop >= scrollable(m) - 2;

/**
 * Where asking for `page` leads: 'next' / 'prev' section, 'end' of the book,
 * or a scroll within this one.
 */
export function pageStep(page: number, m: ScrollMetrics, chapterIndex: number, chapterCount: number): { kind: 'scroll'; top: number } | { kind: 'next' } | { kind: 'prev' } | { kind: 'end' } | { kind: 'none' } {
    if (page >= pageCount(m) || (atBottom(m) && page > pageAt(m))) {
        return chapterIndex < chapterCount - 1 ? { kind: 'next' } : { kind: 'end' };
    }
    if (page < 0) return chapterIndex > 0 ? { kind: 'prev' } : { kind: 'none' };
    return { kind: 'scroll', top: pageTop(page, m.clientHeight) };
}

/** Sections weighted by sentence count, so the thumb reflects how much *book* is behind you. */
export const weights = (chapters: Pick<Chapter, 'sentenceCount'>[]) => chapters.map((c) => Math.max(1, c.sentenceCount || 1));

export function bookFraction(chapters: Pick<Chapter, 'sentenceCount'>[], chapterIndex: number, m: ScrollMetrics): number {
    if (chapters.length < 2) return 0;
    const w = weights(chapters);
    const total = w.reduce((a, b) => a + b, 0);
    let before = 0;
    for (let i = 0; i < chapterIndex; i++) before += w[i];
    const sc = scrollable(m);
    const within = sc ? Math.min(1, m.scrollTop / sc) : 0;
    return (before + within * (w[chapterIndex] ?? 1)) / total;
}

/** Map a book-scrubber value back to { section index, fraction within it }. */
export function bookTarget(chapters: Pick<Chapter, 'sentenceCount'>[], v: number): { idx: number; frac: number } {
    const w = weights(chapters);
    const total = w.reduce((a, b) => a + b, 0);
    const target = (v / PR_BOOK_RES) * total;
    let acc = 0;
    for (let i = 0; i < w.length; i++) {
        if (target < acc + w[i] || i === w.length - 1) {
            return { idx: i, frac: Math.min(1, Math.max(0, (target - acc) / w[i])) };
        }
        acc += w[i];
    }
    return { idx: 0, frac: 0 };
}

export const pageLabel = (page: number, pages: number, chapterIndex: number, chapterCount: number) =>
    `pg ${page + 1}/${pages} · sec ${chapterIndex + 1}/${chapterCount}`;

export const bookLabel = (frac: number) => `${Math.round(frac * 100)}%`;

/** While dragging the book scrubber: which section the thumb is over. */
export const bookPreviewLabel = (chapters: Pick<Chapter, 'title'>[], idx: number) => {
    const title = chapters[idx]?.title;
    return title ? `${idx + 1}. ${title}` : `sec ${idx + 1}`;
};

/** Mirror the mode into the URL (?pr=1) so a reload or shared link comes back in photoreading. */
export function withPrFlag(url: URL, on: boolean): URL {
    const next = new URL(url.href);
    if (on) next.searchParams.set('pr', '1');
    else next.searchParams.delete('pr');
    return next;
}

export const hasPrFlag = (search: string) => new URLSearchParams(search).get('pr') === '1';

export function readInterval(saved: string | null): number {
    const n = parseFloat(saved ?? '');
    return Number.isFinite(n) && n > 0 ? n : DEFAULT_INTERVAL;
}
