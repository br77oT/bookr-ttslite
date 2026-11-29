import { useMemo } from 'react';
import type { Note, SentenceHeading } from '../lib/types';
import type { NoReadController } from './useNoRead';

/** 'marked' = silenced by hand, 'rule' = silenced by a "never read lines like this" rule. */
export type NoReadState = 'marked' | 'rule' | null;

export interface NoReadMark {
    chapterIndex: number;
    sentenceIndex: number;
    sentenceEndIndex: number;
    text: string;
}

/**
 * What the sentence context menu and the notes panels reach out to beyond the
 * notes module itself: the Do-not-read list, the web-search panel and the
 * picture panel. The menu lives in the notes family; these panels do not.
 */
export interface NotesIntegrations {
    /** Silence this sentence (its state was null). */
    onNoRead: (mark: NoReadMark) => void;
    /** Silence the sentence playback has reached (the `xx` chord with nothing selected). */
    onNoReadCurrent: (sentenceIndex: number) => void;
    /** Read it aloud again (its state was 'marked'). */
    onNoReadUndo: (chapterIndex: number, sentenceIndex: number) => void;
    /** Open the panel where a rule can be edited (its state was 'rule'). */
    onNoReadShow: () => void;
    /** Start a rule from this line's opening words — or, given its heading, a section rule for the whole heading. */
    onNoReadRule: (text: string, heading?: SentenceHeading | null) => void;
    /** "Search the web": open the web-search panel on this text. */
    onWebSearch: (text: string) => void;
    /** "Find a picture": the note has just been written; search and save into it. */
    onFindPicture: (note: Note, subject: string) => void;
    noReadState: (chapterIndex: number, sentenceIndex: number) => NoReadState;
}

interface Panels {
    /** The Do-not-read list (useNoRead); its panel is opened through `showNoRead`. */
    noRead: NoReadController;
    showNoRead: () => void;
    /** The web-search panel (useWebSearch): `searchFor` opens it and runs the query. */
    webSearch: { searchFor: (query: string) => void };
    /** The picture panel (usePicture): `openFor` opens it on the note and searches. */
    picture: { openFor: (note: Note, subject: string) => void };
}

/**
 * The single place the notes family is wired to the panels it reaches out to:
 * ReaderPage, the context menu and the Notes panel pick these up unchanged.
 */
export function useNotesIntegrations({ noRead, showNoRead, webSearch, picture }: Panels): NotesIntegrations {
    return useMemo<NotesIntegrations>(
        () => ({
            onNoRead: (mark) => void noRead.addMark(mark),
            onNoReadCurrent: (sentenceIndex) => void noRead.markCurrent(sentenceIndex),
            onNoReadUndo: (chapterIndex, sentenceIndex) => void noRead.unmarkSentence(chapterIndex, sentenceIndex),
            onNoReadShow: showNoRead,
            onNoReadRule: (text, heading) => (heading ? noRead.addRuleFromText(heading.text, { mode: 'section' }) : noRead.addRuleFromText(text)),
            onWebSearch: (text) => webSearch.searchFor(text),
            onFindPicture: (note, subject) => picture.openFor(note, subject),
            noReadState: noRead.stateOf,
        }),
        [noRead, showNoRead, webSearch, picture],
    );
}
