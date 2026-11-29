/**
 * Do not read — the right-rail panel from reader.html #noReadSidebar: the
 * skip switch, the add-rule form, the rules (numbered, with their hit count
 * in the loaded chapter) and the hand marks in book order. Ids and classes
 * match reader.html so the copied stylesheet applies unchanged.
 */

import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { NoReadController } from '../../hooks/useNoRead';
import { modeWord, sortMarks } from '../../lib/noread';
import type { NoReadRuleMode } from '../../lib/types';
import { LearnRailButton } from './LearnRail';
import PanelClose from './PanelClose';
import { PANEL_ICON } from './panelIcons';

interface Props {
    open: boolean;
    noRead: NoReadController;
    getChapterTitle: (idx: number) => string;
    onNavigate: (chapterIndex: number, sentenceIndex: number) => void;
    onClose: () => void;
}

export default function NoReadSidebar({ open, noRead, getChapterTitle, onNavigate, onClose }: Props) {
    const { marks, rules, count, skipping, setSkipping, seed, hitsFor, verdictTick } = noRead;

    const [text, setText] = useState('');
    const [mode, setMode] = useState<NoReadRuleMode>('starts');
    const [caseSensitive, setCaseSensitive] = useState(false);
    const [allBooks, setAllBooks] = useState(false);
    const textRef = useRef<HTMLInputElement>(null);

    // "Never read lines like this…" lands here: the form takes the seed and
    // the text is selected so a different opening is one keystroke away.
    useEffect(() => {
        if (!seed) return;
        setText(seed.text);
        setMode(seed.mode);
        // The panel may be mid-open; focus after it has rendered.
        const t = setTimeout(() => {
            textRef.current?.focus();
            textRef.current?.select();
        }, 0);
        return () => clearTimeout(t);
    }, [seed]);

    const addFromForm = () => {
        const clean = text.trim();
        if (!clean) {
            textRef.current?.focus();
            return;
        }
        if (noRead.addRule({ text: clean, mode, caseSensitive, scope: allBooks ? 'all' : 'book' })) setText('');
        textRef.current?.focus();
    };

    const onTextKey = (e: KeyboardEvent<HTMLInputElement>) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            addFromForm();
        }
        // The reader's letter chords would otherwise eat what is typed here;
        // they skip inputs, so only the bubbling needs stopping.
        e.stopPropagation();
    };

    // Hit counts depend on the loaded chapter, which changes outside React.
    void verdictTick;
    const sortedMarks = sortMarks(marks);

    return (
        <aside id="noReadSidebar" className={`noread-sidebar${open ? '' : ' hidden'}`} aria-label="Do not read">
            <div className="sidebar-header">
                <PanelClose />
                <span>{PANEL_ICON.noRead} Do not read</span>
                <span id="noReadCount" className="sidebar-count">
                    {count ? `(${count})` : ''}
                </span>
                <button id="noReadCloseBtn" className="toc-close-btn" type="button" title="Close" aria-label="Close do-not-read panel" onClick={onClose}>
                    <svg className="ico" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="m6 6 12 12" />
                        <path d="m18 6-12 12" />
                    </svg>
                </button>
            </div>

            <label className="noread-skip-row" title="Off reads the silenced lines again, without unpicking the list">
                <input type="checkbox" id="noReadSkipping" checked={skipping} onChange={(e) => setSkipping(e.target.checked)} />
                <span>Skip these while reading</span>
            </label>

            <div className="noread-add">
                <input
                    ref={textRef}
                    type="text"
                    id="noReadRuleText"
                    className="search-input noread-text"
                    placeholder={mode === 'section' ? 'Section heading, e.g. What’s New in This Chapter' : mode === 'contains' ? 'Text the line contains…' : mode === 'exact' ? 'The whole line…' : 'Text the line starts with…'}
                    autoComplete="off"
                    aria-label="Text to match"
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    onKeyDown={onTextKey}
                    onKeyUp={(e) => e.stopPropagation()}
                />
                <div className="noread-add-row">
                    <select id="noReadRuleMode" className="noread-mode-select" aria-label="How to match" value={mode} onChange={(e) => setMode(e.target.value as NoReadRuleMode)}>
                        <option value="starts">Begins with</option>
                        <option value="contains">Contains</option>
                        <option value="exact">Is exactly</option>
                        <option value="section">Section titled</option>
                    </select>
                    <label className="noread-flag" title="Match upper and lower case exactly">
                        <input type="checkbox" id="noReadRuleCase" checked={caseSensitive} onChange={(e) => setCaseSensitive(e.target.checked)} /> Aa
                    </label>
                    <label className="noread-flag" title="Apply this rule in every book, not just this one">
                        <input type="checkbox" id="noReadRuleAll" checked={allBooks} onChange={(e) => setAllBooks(e.target.checked)} /> All books
                    </label>
                    <button id="noReadRuleAdd" className="code-scan-btn" type="button" onClick={addFromForm}>
                        Add rule
                    </button>
                </div>
            </div>

            <div className="sidebar-subheader">Rules</div>
            <div id="noReadRules" className="noread-rules">
                {rules.map((rule, i) => {
                    const hits = hitsFor(rule);
                    const bits: string[] = [];
                    if (hits !== null) bits.push(hits === 1 ? '1 line here' : `${hits} lines here`);
                    if (rule.caseSensitive) bits.push('case-sensitive');
                    const all = rule.scope === 'all';
                    return (
                        <div key={rule.id} className={`noread-row${rule.enabled === false ? ' noread-row-off' : ''}`}>
                            <span className="noread-num">{i + 1}</span>
                            <input type="checkbox" className="noread-on" checked={rule.enabled !== false} title="Apply this rule" onChange={(e) => noRead.toggleRule(rule.id, e.target.checked)} />
                            <div className="noread-body">
                                <div className="noread-rule-text">
                                    <span className="noread-mode">{modeWord(rule.mode)}</span>
                                    {rule.text}
                                </div>
                                <div className="noread-meta">{bits.join(' · ')}</div>
                            </div>
                            <button
                                type="button"
                                className={`noread-scope${all ? ' noread-scope-all' : ''}`}
                                title={all ? 'Applies to every book — click to limit it to this one' : 'Applies to this book only — click to apply it everywhere'}
                                onClick={() => noRead.setRuleScope(rule.id, all ? 'book' : 'all')}
                            >
                                {all ? 'All books' : 'This book'}
                            </button>
                            <button type="button" className="noread-del" title="Delete this rule" onClick={() => noRead.removeRule(rule.id)}>
                                Delete
                            </button>
                        </div>
                    );
                })}
            </div>

            <div className="sidebar-subheader">Sentences</div>
            <div id="noReadMarks" className="noread-marks">
                {sortedMarks.map((mark, i) => (
                    <div key={mark.id} className="noread-row noread-mark">
                        <span className="noread-num">{i + 1}</span>
                        <button type="button" className="noread-body noread-goto" title="Go to this sentence" onClick={() => onNavigate(mark.chapterIndex, mark.sentenceIndex)}>
                            <div className="noread-mark-text">{mark.text || '(no text)'}</div>
                            <div className="noread-meta">{mark.chapterTitle || getChapterTitle(mark.chapterIndex)}</div>
                        </button>
                        <button type="button" className="noread-del" title="Read this sentence aloud again" onClick={() => noRead.removeMark(mark.id)}>
                            Read it
                        </button>
                    </div>
                ))}
            </div>

            <p id="noNoRead" className={`toc-empty${count > 0 ? ' hidden' : ''}`}>
                Nothing silenced yet. Add a rule above to skip every line that begins with the same preamble, or every section with a given heading (“Section
                titled”), or right-click a sentence (or press <kbd>x</kbd>
                <kbd>x</kbd>) to silence just that one.
            </p>
        </aside>
    );
}

/**
 * The rail button from reader.html #railNoReadBtn, for the right-edge
 * LearnRail (pass it through LearnFlyout's `railExtras`).
 */
export function NoReadRailButton({ active, onClick }: { active: boolean; onClick: () => void }) {
    return (
        <LearnRailButton
            id="railNoReadBtn"
            active={active}
            title="Do not read — the lines playback skips, and the rules that silence a book's repeated preamble"
            ariaLabel="Do not read list"
            label="No-read"
            onClick={onClick}
        >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="9" />
                <line x1="6.5" y1="17.5" x2="17.5" y2="6.5" />
            </svg>
        </LearnRailButton>
    );
}
