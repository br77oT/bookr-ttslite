import { describe, expect, it } from 'vitest';
import {
    TRASH_MAX,
    addRememberEntry,
    coversSentence,
    emptyRecord,
    noteImageFile,
    normalizeRecord,
    pushToTrash,
    purgeFromTrash,
    reconcileRecords,
    restoreFromTrash,
    sentenceLink,
    REACTIONS,
    toggleReaction,
} from './notesRecord';
import type { Bookmark, Note, NotesRecord } from './types';

const bm = (id: string, over: Partial<Bookmark> = {}): Bookmark => ({
    id,
    chapterIndex: 0,
    sentenceIndex: 1,
    text: 'a line',
    createdAt: '2026-01-01T00:00:00.000Z',
    ...over,
});

describe('trash', () => {
    it('moves an entry in and caps the list at TRASH_MAX, dropping the oldest', () => {
        let rec: NotesRecord = emptyRecord();
        for (let i = 0; i < TRASH_MAX; i++) rec = pushToTrash(rec, 'bookmark', bm(`b${i}`)).record;
        expect(rec.trash).toHaveLength(TRASH_MAX);

        const { record, dropped } = pushToTrash(rec, 'bookmark', bm('newest'));
        expect(record.trash).toHaveLength(TRASH_MAX);
        expect(dropped.map((d) => d.id)).toEqual(['b0']);
        expect(record.trash[record.trash.length - 1].id).toBe('newest');
    });

    it('restores an entry to the list its kind names, without duplicating it', () => {
        const note: Note = { ...bm('n1'), note: 'hello' };
        let rec = pushToTrash(emptyRecord(), 'note', note).record;
        rec = restoreFromTrash(rec, 'n1').record;
        expect(rec.notes.map((n) => n.id)).toEqual(['n1']);
        expect(rec.trash).toHaveLength(0);

        // A second restore (two windows, say) must not make two copies
        const again = restoreFromTrash(pushToTrash(rec, 'note', note).record, 'n1').record;
        expect(again.notes).toHaveLength(1);
    });

    it('purges one row and leaves the rest', () => {
        let rec = pushToTrash(emptyRecord(), 'bookmark', bm('a')).record;
        rec = pushToTrash(rec, 'bookmark', bm('b')).record;
        const { record, row } = purgeFromTrash(rec, 'a');
        expect(row?.id).toBe('a');
        expect(record.trash.map((t) => t.id)).toEqual(['b']);
        expect(purgeFromTrash(record, 'missing').row).toBeNull();
    });

    it('names the image file only for picture notes', () => {
        expect(noteImageFile({ ...bm('p'), note: 'x', media: 'picture', image: '/api/me/note-images/abc.jpg' })).toBe('abc.jpg');
        expect(noteImageFile({ ...bm('p'), note: 'x', image: '/api/me/note-images/abc.jpg' })).toBe('');
        expect(noteImageFile(null)).toBe('');
    });
});

describe('remember', () => {
    const entry = { chapterIndex: 2, sentenceIndex: 5, text: '  the idea  ', context: 'the idea, in full', createdAt: '' };

    it('adds, trims nothing from the stored text but dedupes on trimmed text within a chapter', () => {
        const first = addRememberEntry(emptyRecord(), entry, 'Ch 3', 1000);
        expect(first.status).toBe('added');
        expect(first.item?.id).toBe('r1000');
        expect(first.item?.chapterTitle).toBe('Ch 3');
        expect(first.item?.context).toBe('the idea, in full');

        const dupe = addRememberEntry(first.record, { ...entry, text: 'the idea', sentenceIndex: 9 }, 'Ch 3');
        expect(dupe.status).toBe('duplicate');
        expect(dupe.record.remember).toHaveLength(1);

        // Same words in another chapter are a different thing
        const other = addRememberEntry(first.record, { ...entry, chapterIndex: 3 }, 'Ch 4');
        expect(other.status).toBe('added');
    });

    it('allows several entries on one sentence', () => {
        const a = addRememberEntry(emptyRecord(), entry, 'Ch', 1);
        const b = addRememberEntry(a.record, { ...entry, text: 'another idea' }, 'Ch', 2);
        expect(b.record.remember).toHaveLength(2);
    });

    it('refuses an empty selection', () => {
        expect(addRememberEntry(emptyRecord(), { ...entry, text: '   ' }, 'Ch').status).toBe('empty');
    });
});

describe('record merge', () => {
    it('fills missing keys on an older record instead of wiping', () => {
        const rec = normalizeRecord({ bookmarks: [bm('x')] });
        expect(rec.remember).toEqual([]);
        expect(rec.trash).toEqual([]);
        expect(rec.bookmarks).toHaveLength(1);
    });

    it('lets the server copy win once it exists', () => {
        const local = normalizeRecord({ bookmarks: [bm('local')] });
        const { record, pushLocal } = reconcileRecords(local, { notes: [{ ...bm('srv'), note: 'n' }] });
        expect(pushLocal).toBe(false);
        expect(record.bookmarks).toEqual([]);
        expect(record.notes.map((n) => n.id)).toEqual(['srv']);
    });

    it('pushes this browser\'s copy up when the server has no record yet', () => {
        const local = normalizeRecord({ remember: [{ id: 'r1', chapterIndex: 0, sentenceIndex: 0, text: 't', createdAt: '' }] });
        expect(reconcileRecords(local, null)).toEqual({ record: local, pushLocal: true });
        expect(reconcileRecords(emptyRecord(), null).pushLocal).toBe(false);
    });
});

describe('sentenceLink', () => {
    it('builds ?id&ch&ds on the given origin and path, dropping any other query', () => {
        expect(sentenceLink('my book', 3, 42, 'https://example.test', '/reader/my-book')).toBe(
            'https://example.test/reader/my-book?id=my+book&ch=3&ds=42',
        );
    });
});

describe('coversSentence', () => {
    it('treats a missing end as a single sentence', () => {
        expect(coversSentence({ sentenceIndex: 4 }, 4)).toBe(true);
        expect(coversSentence({ sentenceIndex: 4 }, 5)).toBe(false);
        expect(coversSentence({ sentenceIndex: 4, sentenceEndIndex: 6 }, 5)).toBe(true);
    });
});

describe('reactions', () => {
    it('adds a reaction the note lacks, at the end', () => {
        expect(toggleReaction(undefined, '👍')).toEqual(['👍']);
        expect(toggleReaction(['👍'], '❓')).toEqual(['👍', '❓']);
    });
    it('takes off a reaction the note has and keeps the others in order', () => {
        expect(toggleReaction(['👍', '❓', '💡'], '❓')).toEqual(['👍', '💡']);
    });
    it('does not change the list it was given', () => {
        const before = ['👍'];
        toggleReaction(before, '👍');
        expect(before).toEqual(['👍']);
    });
    it('offers a fixed set with no repeats', () => {
        expect(new Set(REACTIONS).size).toBe(REACTIONS.length);
    });
});
