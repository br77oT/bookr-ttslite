/**
 * useNoRead — the stateful half of reader-noread.js: the Do-not-read list
 * (hand marks + rules), its persistence, and the verdict painted onto the
 * loaded chapter.
 *
 * The verdict rides on the sentence-data objects the player holds (`noRead` /
 * `noReadWhy`), which is what `TTSPlayer.isSkipped` reads, so an edit here
 * takes effect on the next sentence without a reload; the elements get
 * `.no-read` so the page shows which lines are silent. Both are recomputed in
 * place on every edit, and again on every chapter load — useReader calls
 * `applyToSentences` through `noReadApplyRef` right before the player is
 * handed the chapter.
 *
 * Storage mirrors useNotes: localStorage first for an instant paint, then
 * /api/me/noread/:bookId as the authority so the list follows the account.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { API } from '../lib/api';
import {
    GLOBAL_STORAGE_KEY,
    SKIPPING_KEY,
    applyVerdict,
    bookStorageKey,
    buildMark,
    buildRule,
    emptyNoRead,
    fromLocal,
    reconcile,
    ruleHits,
    seedFromText,
    stateOf,
    toLocal,
    withoutSentence,
    type MarkInput,
    type NoReadRecord,
    type NoReadState,
    type RuleInput,
} from '../lib/noread';
import type { SentenceElement } from '../lib/decorations';
import { store } from '../lib/storage';
import type { NoReadRule, NoReadRuleMode, Sentence } from '../lib/types';
import type { ReaderController } from './useReader';

const NO_READ_TITLE = 'Not read aloud';

/**
 * Note on each sentence-data object which heading (h1–h6) it sits in, if any,
 * so a 'section' rule can find its heading and know where the section ends.
 * Done per chapter load on the same objects the player holds.
 */
function tagHeadings(els: SentenceElement[]): void {
    const ids = new Map<Element, number>();
    for (const el of els) {
        const data = el._sentenceData;
        if (!data || data.heading) continue;
        const h = el.closest('h1, h2, h3, h4, h5, h6');
        if (!h) continue;
        let id = ids.get(h);
        if (id === undefined) {
            id = ids.size;
            ids.set(h, id);
        }
        data.heading = { id, level: parseInt(h.tagName.slice(1), 10) || 6, text: (h.textContent ?? '').trim() };
    }
}

interface Args {
    bookId: string;
    reader: ReaderController;
    getChapterTitle: (idx: number) => string;
    toast: (message: string) => void;
    /** Open the panel (ReaderPage owns which right-hand panel is showing). */
    show: () => void;
}

/** What "Never read lines like this…" leaves in the form. */
export interface RuleSeed {
    text: string;
    mode: NoReadRuleMode;
    /** Bumped on every seed so the same text can be offered twice. */
    tick: number;
}

export function useNoRead({ bookId, reader, getChapterTitle, toast, show }: Args) {
    const [rec, setRec] = useState<NoReadRecord>(emptyNoRead);
    // Mirror for synchronous reads inside callbacks (the chapter loader and
    // the context menu both ask between renders).
    const recRef = useRef<NoReadRecord>(rec);
    const dirty = useRef(false);
    const serverTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

    // Whether the marked lines are actually skipped during playback. A view of
    // the same list either way — turning it off is how you hear what you have
    // silenced without unpicking the list.
    const [skipping, setSkippingState] = useState(() => store.get(SKIPPING_KEY) !== '0');

    // The current chapter's sentences, kept so an edit can re-decide them
    // without waiting for the next chapter load.
    const sentenceData = useRef<Sentence[]>([]);
    const elements = useRef<SentenceElement[]>([]);
    // Re-renders the panel after a verdict pass (the per-rule hit counts).
    const [verdictTick, setVerdictTick] = useState(0);

    const [seed, setSeed] = useState<RuleSeed | null>(null);

    const argsRef = useRef({ reader, getChapterTitle, toast, show });
    argsRef.current = { reader, getChapterTitle, toast, show };
    const chapterNow = () => argsRef.current.reader.currentChapterIndex;

    // ------------------------------------------------------------ the verdict

    /**
     * The chapter's sentences, falling back to the DOM when this panel was
     * edited before the loader handed them over (a rule added while the
     * chapter is still arriving). The elements carry the same data objects
     * the player holds, so the fallback still reaches playback.
     */
    const ensureSentences = () => {
        if (sentenceData.current.length) return;
        const viewer = argsRef.current.reader.contentViewerRef.current;
        const els = viewer ? Array.from(viewer.querySelectorAll<SentenceElement>('[data-sentence]')) : [];
        if (!els.length) return;
        elements.current = els;
        // A fresh array, never the one the loader passed: that one is the
        // player's own list and must not grow a second copy of the chapter.
        const seen = new Set<Sentence>();
        const data: Sentence[] = [];
        for (const el of els) {
            const sd = el._sentenceData;
            if (sd && !seen.has(sd)) {
                seen.add(sd);
                data.push(sd);
            }
        }
        sentenceData.current = data.length
            ? data
            : els.map((el) => ({ index: parseInt(el.dataset.sentence ?? '', 10), text: (el.textContent ?? '').trim() }));
        tagHeadings(els);
    };

    /** Re-decide the loaded chapter and repaint it. */
    const refresh = useCallback((record: NoReadRecord = recRef.current) => {
        ensureSentences();
        applyVerdict(record, chapterNow(), sentenceData.current);
        for (const el of elements.current) {
            const data = el._sentenceData;
            const off = !!data?.noRead;
            el.classList.toggle('no-read', off);
            if (off) el.title = `${NO_READ_TITLE} — ${data?.noReadWhy}`;
            else if (el.title?.startsWith(NO_READ_TITLE)) el.removeAttribute('title');
        }
        setVerdictTick((t) => t + 1);
    }, []);

    /**
     * Decide every sentence in the chapter that has just been laid out, and
     * hold on to the arrays so a later edit can re-decide them in place.
     * useReader calls this before the player is handed the list.
     */
    const applyToSentences = useCallback(
        (sentences: Sentence[], els: SentenceElement[]) => {
            sentenceData.current = sentences || [];
            elements.current = els || [];
            tagHeadings(elements.current);
            refresh();
        },
        [refresh],
    );

    useEffect(() => {
        reader.noReadApplyRef.current = applyToSentences;
        return () => {
            if (reader.noReadApplyRef.current === applyToSentences) reader.noReadApplyRef.current = null;
        };
    }, [reader.noReadApplyRef, applyToSentences]);

    // ----------------------------------------------------------- persistence

    const writeLocal = useCallback(
        (record: NoReadRecord) => {
            const { book, global } = toLocal(record);
            store.setJSON(bookStorageKey(bookId), book);
            store.setJSON(GLOBAL_STORAGE_KEY, global);
        },
        [bookId],
    );

    // Load local, then reconcile with the account copy.
    useEffect(() => {
        if (!bookId) return;
        dirty.current = false;
        sentenceData.current = [];
        elements.current = [];
        const local = fromLocal(store.getJSON<unknown>(bookStorageKey(bookId), null), store.getJSON<unknown>(GLOBAL_STORAGE_KEY, null));
        recRef.current = local;
        setRec(local);

        let cancelled = false;
        void (async () => {
            const server = await API.getNoRead(bookId).catch(() => null);
            if (cancelled || dirty.current) return; // a local edit beat the response
            const { record, pushLocal } = reconcile(local, server);
            if (pushLocal) {
                void API.saveNoRead(bookId, local).catch(() => {});
                return;
            }
            if (!server) return;
            recRef.current = record;
            setRec(record);
            writeLocal(record);
            refresh(record);
        })();

        return () => {
            cancelled = true;
        };
    }, [bookId, writeLocal, refresh]);

    /** The one write path: ref mirror, state, localStorage, verdict, then the server (debounced). */
    const commit = useCallback(
        (next: NoReadRecord, { repaint = true } = {}) => {
            recRef.current = next;
            setRec(next);
            dirty.current = true;
            writeLocal(next);
            if (repaint) refresh(next);
            clearTimeout(serverTimer.current);
            serverTimer.current = setTimeout(() => {
                // Offline or logged out: localStorage has it, and the next
                // successful save pushes the whole set up again.
                void API.saveNoRead(bookId, next).catch(() => {});
            }, 1200);
        },
        [bookId, writeLocal, refresh],
    );

    // ------------------------------------------------------------- skipping

    const setSkipping = useCallback(
        (on: boolean) => {
            setSkippingState(!!on);
            store.set(SKIPPING_KEY, on ? '1' : '0');
        },
        [],
    );

    // The panel owns the toggle; the player has to agree with it.
    const player = reader.player;
    useEffect(() => {
        document.body.classList.toggle('noread-off', !skipping);
        player?.setSkipNoRead(skipping);
    }, [skipping, player]);
    useEffect(() => () => document.body.classList.remove('noread-off'), []);

    // --------------------------------------------------------------- editing

    /** Silence one sentence (or a run of them, when several were selected). */
    const addMark = useCallback(
        (input: MarkInput) => {
            const { getChapterTitle: title, toast: say } = argsRef.current;
            const chapterIndex = Number.isInteger(input?.chapterIndex) ? input.chapterIndex : chapterNow();
            const mark = buildMark(recRef.current.marks, { ...input, chapterIndex }, title(chapterIndex));
            if (!mark) {
                if (input && Number.isInteger(input.sentenceIndex)) say('Already marked “do not read”');
                return false;
            }
            commit({ ...recRef.current, marks: [...recRef.current.marks, mark] });
            say('Won’t be read aloud');
            return true;
        },
        [commit],
    );

    /** Mark the sentence the player has reached — what the `xx` chord uses. */
    const markCurrent = useCallback(
        (sentenceIndex: number) => {
            const data = sentenceData.current.find((s) => s && s.index === sentenceIndex);
            return addMark({ chapterIndex: chapterNow(), sentenceIndex, text: data?.text ?? '' });
        },
        [addMark],
    );

    const removeMark = useCallback(
        (id: string) => commit({ ...recRef.current, marks: recRef.current.marks.filter((m) => m.id !== id) }),
        [commit],
    );

    /** Un-silence whatever covers this sentence — the context menu's other half. */
    const unmarkSentence = useCallback(
        (chapterIndex: number, sentenceIndex: number) => {
            const marks = withoutSentence(recRef.current.marks, chapterIndex, sentenceIndex);
            if (marks.length === recRef.current.marks.length) return false;
            commit({ ...recRef.current, marks });
            return true;
        },
        [commit],
    );

    const addRule = useCallback(
        (input: RuleInput) => {
            const rule = buildRule(recRef.current.rules, input);
            if (!rule) return false;
            if (rule === 'duplicate') {
                argsRef.current.toast('That rule is already here');
                return false;
            }
            commit({ ...recRef.current, rules: [...recRef.current.rules, rule] });
            return true;
        },
        [commit],
    );

    const removeRule = useCallback(
        (id: string) => commit({ ...recRef.current, rules: recRef.current.rules.filter((r) => r.id !== id) }),
        [commit],
    );

    const toggleRule = useCallback(
        (id: string, on: boolean) => {
            if (!recRef.current.rules.some((r) => r.id === id)) return;
            commit({ ...recRef.current, rules: recRef.current.rules.map((r) => (r.id === id ? { ...r, enabled: !!on } : r)) });
        },
        [commit],
    );

    const setRuleScope = useCallback(
        (id: string, scope: 'book' | 'all') => {
            if (!recRef.current.rules.some((r) => r.id === id)) return;
            // Scope changes where a rule is filed, not what it matches.
            commit({ ...recRef.current, rules: recRef.current.rules.map((r) => (r.id === id ? { ...r, scope: scope === 'all' ? 'all' : 'book' } : r)) }, { repaint: false });
        },
        [commit],
    );

    /**
     * "Never read lines like this…": pre-fill the form with the line's opening
     * words and open the panel. On a heading the form offers a section rule
     * for the whole heading instead (opts.mode = 'section').
     */
    const addRuleFromText = useCallback((text: string, opts: { mode?: NoReadRuleMode; words?: number } = {}) => {
        const mode = opts.mode ?? 'starts';
        const value = seedFromText(text, { mode, words: opts.words });
        if (!value) return;
        setSeed((prev) => ({ text: value, mode, tick: (prev?.tick ?? 0) + 1 }));
        argsRef.current.show();
    }, []);

    // ---------------------------------------------------------------- reads

    /**
     * Why this sentence is silent: 'marked' by hand, caught by a 'rule', or
     * null. The context menu needs the difference — deleting a mark does not
     * undo a rule.
     */
    const stateOfSentence = useCallback((chapterIndex: number, sentenceIndex: number): NoReadState => {
        return stateOf(recRef.current, chapterIndex, sentenceIndex, chapterNow(), sentenceData.current);
    }, []);

    /** How many sentences in the loaded chapter this rule silences. */
    const hitsFor = useCallback((rule: NoReadRule) => ruleHits(rule, sentenceData.current), []);

    return useMemo(
        () => ({
            marks: rec.marks,
            rules: rec.rules,
            count: rec.marks.length + rec.rules.length,
            skipping,
            setSkipping,
            seed,
            /** Bumps whenever the loaded chapter was re-decided, so hit counts re-render. */
            verdictTick,
            hitsFor,
            stateOf: stateOfSentence,
            applyToSentences,
            refresh,
            addMark,
            markCurrent,
            removeMark,
            unmarkSentence,
            addRule,
            removeRule,
            toggleRule,
            setRuleScope,
            addRuleFromText,
        }),
        [
            rec,
            skipping,
            setSkipping,
            seed,
            verdictTick,
            hitsFor,
            stateOfSentence,
            applyToSentences,
            refresh,
            addMark,
            markCurrent,
            removeMark,
            unmarkSentence,
            addRule,
            removeRule,
            toggleRule,
            setRuleScope,
            addRuleFromText,
        ],
    );
}

export type NoReadController = ReturnType<typeof useNoRead>;
