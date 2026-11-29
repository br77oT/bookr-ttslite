/**
 * Dialogue Processor
 *
 * Identifies speakers in dialogue by analyzing quotes and speech tags.
 * Uses contextual clues like "said", "asked", character names, etc.
 */

// Common speech verbs
const SPEECH_VERBS = [
    'said', 'says', 'say', 'saying',
    'asked', 'asks', 'ask', 'asking',
    'replied', 'replies', 'reply', 'replying',
    'answered', 'answers', 'answer', 'answering',
    'whispered', 'whispers', 'whisper', 'whispering',
    'shouted', 'shouts', 'shout', 'shouting',
    'yelled', 'yells', 'yell', 'yelling',
    'screamed', 'screams', 'scream', 'screaming',
    'muttered', 'mutters', 'mutter', 'muttering',
    'murmured', 'murmurs', 'murmur', 'murmuring',
    'called', 'calls', 'call', 'calling',
    'cried', 'cries', 'cry', 'crying',
    'exclaimed', 'exclaims', 'exclaim', 'exclaiming',
    'declared', 'declares', 'declare', 'declaring',
    'continued', 'continues', 'continue', 'continuing',
    'added', 'adds', 'add', 'adding',
    'responded', 'responds', 'respond', 'responding',
    'remarked', 'remarks', 'remark', 'remarking',
    'noted', 'notes', 'note', 'noting',
    'observed', 'observes', 'observe', 'observing',
    'stated', 'states', 'state', 'stating',
    'mentioned', 'mentions', 'mention', 'mentioning',
    'explained', 'explains', 'explain', 'explaining',
    'insisted', 'insists', 'insist', 'insisting',
    'demanded', 'demands', 'demand', 'demanding',
    'suggested', 'suggests', 'suggest', 'suggesting',
    'admitted', 'admits', 'admit', 'admitting',
    'agreed', 'agrees', 'agree', 'agreeing',
    'disagreed', 'disagrees', 'disagree', 'disagreeing',
    'wondered', 'wonders', 'wonder', 'wondering',
    'thought', 'thinks', 'think', 'thinking',
    'began', 'begins', 'begin', 'beginning',
    'finished', 'finishes', 'finish', 'finishing',
    'interrupted', 'interrupts', 'interrupt', 'interrupting',
    'snapped', 'snaps', 'snap', 'snapping',
    'growled', 'growls', 'growl', 'growling',
    'sighed', 'sighs', 'sigh', 'sighing',
    'laughed', 'laughs', 'laugh', 'laughing',
    'chuckled', 'chuckles', 'chuckle', 'chuckling',
    'groaned', 'groans', 'groan', 'groaning',
    'moaned', 'moans', 'moan', 'moaning',
    'breathed', 'breathes', 'breathe', 'breathing',
    'repeated', 'repeats', 'repeat', 'repeating',
    'quoted', 'quotes', 'quote', 'quoting',
    'warned', 'warns', 'hissed', 'hisses', 'retorted', 'retorts',
    'protested', 'protests', 'pleaded', 'pleads', 'grumbled', 'grumbles',
    'barked', 'barks'
];

// Build regex for speech verbs
const speechVerbsPattern = SPEECH_VERBS.join('|');

// Verbs excluded from the INVERTED "verb + Name" direction: transitively they
// take an object/addressee or name something ("a street called Minna",
// "told Mary", "asked John"), so the following noun is NOT the speaker. They
// remain valid in the forward "Name + verb" direction.
const INVERTED_UNSAFE_VERBS = new Set([
    'called', 'calls', 'call', 'calling',
    'told', 'tells', 'tell', 'telling',
    'asked', 'asks', 'ask', 'asking'
]);
const invertedVerbsPattern = SPEECH_VERBS.filter(v => !INVERTED_UNSAFE_VERBS.has(v)).join('|');

// Title aliases that might refer to characters
const TITLE_PATTERNS = [
    { pattern: /\bthe detective\b/i, titleType: 'detective' },
    { pattern: /\bthe officer\b/i, titleType: 'officer' },
    { pattern: /\bthe man\b/i, titleType: 'male' },
    { pattern: /\bthe woman\b/i, titleType: 'female' },
    { pattern: /\bthe boy\b/i, titleType: 'male' },
    { pattern: /\bthe girl\b/i, titleType: 'female' },
    { pattern: /\bthe doctor\b/i, titleType: 'doctor' },
    { pattern: /\bthe professor\b/i, titleType: 'professor' },
    { pattern: /\bthe captain\b/i, titleType: 'captain' },
    { pattern: /\bthe soldier\b/i, titleType: 'soldier' }
];

// Patterns for identifying speakers
const PATTERNS = {
    // "Hello," said John. / "Hello," John said.
    quoteFirst: new RegExp(
        `[""\u201C\u201D]([^""\u201C\u201D]+)[""\u201C\u201D]\\s*,?\\s*(?:(\\w+(?:\\s+\\w+)?)\\s+)?(${speechVerbsPattern})(?:\\s+(\\w+(?:\\s+\\w+)?))?`,
        'gi'
    ),
    // John said, "Hello." / John said "Hello"
    speakerFirst: new RegExp(
        `(\\w+(?:\\s+\\w+)?)\\s+(${speechVerbsPattern})\\s*,?\\s*[""\u201C\u201D]([^""\u201C\u201D]+)[""\u201C\u201D]`,
        'gi'
    ),
    // Simple quote detection
    anyQuote: /[""\u201C\u201D]([^""\u201C\u201D]+)[""\u201C\u201D]/g
};

/**
 * Infer gender of a character from pronouns used near their name
 */
function inferGender(text, name) {
    // Look for patterns like "Name ... he/she" or "he/she ... Name"
    const nameLower = name.toLowerCase();

    // Check for female pronouns near the name
    const femalePattern = new RegExp(`\\b${name}\\b[^.]*?\\b(she|her|hers)\\b|\\b(she|her)\\b[^.]*?\\b${name}\\b`, 'gi');
    const malePattern = new RegExp(`\\b${name}\\b[^.]*?\\b(he|him|his)\\b|\\b(he|him)\\b[^.]*?\\b${name}\\b`, 'gi');

    const femaleMatches = (text.match(femalePattern) || []).length;
    const maleMatches = (text.match(malePattern) || []).length;

    // Stronger signal: the first third-person pronoun AFTER a mention of the
    // name, in narration only (dialogue is cut out and acts as a hard stop),
    // before any other capitalized name and within the next sentence.
    // "Mara called. She pushed..." -> female.
    const prose = text.replace(/[“"][^”"]*[”"]/g, ' | ');
    const nameRe = new RegExp(`\\b${name}\\b`, 'g');
    let fAdj = 0, mAdj = 0, nAdj = 0, nm;
    while ((nm = nameRe.exec(prose)) !== null) {
        const tokens = prose.slice(nm.index + name.length, nm.index + name.length + 200)
            .match(/[A-Za-z’']+|[.!?|]/g) || [];
        let ends = 0, sentenceStart = false;
        for (const t of tokens) {
            if (t === '|') break;
            if (/^[.!?]$/.test(t)) { if (++ends > 1) break; sentenceStart = true; continue; }
            const low = t.toLowerCase();
            if (low === 'he' || low === 'him' || low === 'his') { mAdj++; break; }
            if (low === 'she' || low === 'her' || low === 'hers') { fAdj++; break; }
            if (low === 'its') { nAdj++; break; }
            if (/^[A-Z]/.test(t) && !sentenceStart && t !== 'I') break;   // another name intervenes
            sentenceStart = false;
        }
    }
    if (nAdj > fAdj && nAdj > mAdj) return 'unknown';   // "said Lantern. Its voice..." — a thing
    if (fAdj > mAdj) return 'female';
    if (mAdj > fAdj) return 'male';

    if (femaleMatches > maleMatches) return 'female';
    if (maleMatches > femaleMatches) return 'male';
    return 'unknown';
}

// Descriptor words that suggest an age band when they appear near a name.
// "young man/woman" is deliberately in `young`, not `child`.
const AGE_CUES = {
    child: /\b(?:little|small)\s+(?:boy|girl)\b|\b(?:is|was)\s+(?:just\s+|only\s+)?a\s+(?:child|kid)\b|\btoddler\b|\bschoolboy\b|\bschoolgirl\b|\b(?:six|seven|eight|nine|ten|eleven|twelve)[- ]year[- ]old\b/i,
    young: /\byoung\s+(?:man|woman|lady|girl|boy)\b|\bteenager?\b|\bteenaged?\b|\byouth\b|\b(?:thir|four|fif|six|seven|eigh|nine)teen[- ]year[- ]old\b|\btwenty[- ]?(?:one|two|three|four|five|six|seven|eight|nine)?[- ]year[- ]old\b/i,
    senior: /\bold\s+(?:man|woman|lady)\b|\belderly\b|\bancient\b|\bwizened\b|\bwrinkled\b|\bgr[ae]y[- ]haired\b|\bwhite[- ]haired\b|\bgrandfather\b|\bgrandmother\b|\bgrandpa\b|\bgrandma\b|\b(?:six|seven|eigh|nine)ty[- ]year[- ]old\b/i
};

/**
 * Infer a rough age band for a character from descriptors used near their
 * name: 'child' | 'young' | 'adult' | 'senior' | 'unknown'. Counts cue hits
 * inside every sentence-sized window that mentions the name; 'adult' is only
 * returned when the character is mentioned but no cue wins.
 */
function inferAgeBand(text, name) {
    const nameRe = new RegExp(`\\b${name}\\b`, 'g');
    const counts = { child: 0, young: 0, senior: 0 };
    let mentions = 0;
    let m;
    while ((m = nameRe.exec(text)) !== null) {
        mentions++;
        // Only trust descriptors close to the name — a whole sentence is too
        // loose ("Helward watched the children play" is not about his age)
        const windowText = text.slice(Math.max(0, m.index - 45), m.index + name.length + 45);
        for (const band of Object.keys(counts)) {
            if (AGE_CUES[band].test(windowText)) counts[band]++;
        }
        if (mentions > 400) break; // plenty of evidence; cap the scan
    }
    if (!mentions) return 'unknown';
    const best = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
    if (best[1] >= 2) return best[0];      // need 2+ hits to trust a band
    if (best[1] === 1 && mentions <= 10) return best[0]; // minor character, thin evidence
    return 'adult';
}

// Common words that aren't character names (false positives)
const NON_NAME_WORDS = new Set([
    'The', 'This', 'That', 'These', 'Those', 'What', 'Where', 'When', 'Why', 'How', 'Who',
    'Yes', 'No', 'Yeah', 'Yep', 'Nope', 'Well', 'Now', 'Then', 'Here', 'There',
    'Oh', 'Ah', 'Uh', 'Um', 'Hmm', 'Okay', 'OK', 'Fine', 'Good', 'Great', 'Right',
    'Come', 'Go', 'Get', 'Let', 'Put', 'Take', 'Make', 'Look', 'See', 'Listen', 'Wait',
    'Stop', 'Quick', 'Quiet', 'Please', 'Sorry', 'Thanks', 'Thank', 'God', 'Christ', 'Jesus',
    'Maybe', 'Perhaps', 'Probably', 'Actually', 'Really', 'Certainly', 'Definitely',
    'But', 'And', 'Or', 'If', 'So', 'Just', 'Only', 'Even', 'Still', 'Yet', 'Already',
    'Never', 'Always', 'Sometimes', 'Often', 'Again', 'Once', 'Twice',
    'First', 'Second', 'Third', 'Last', 'Next', 'Another', 'Other',
    'All', 'Some', 'Any', 'Every', 'Each', 'Both', 'Neither', 'Either',
    'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten',
    'Nothing', 'Something', 'Everything', 'Anything', 'Someone', 'Everyone', 'Anyone',
    'Initially', 'Finally', 'Eventually', 'Suddenly', 'Apparently', 'Obviously',
    // Generic person-nouns — capitalized inside titles/epithets ("Patchwork Man",
    // "the Old Woman") but never names in their own right.
    'Man', 'Woman', 'Men', 'Women', 'Boy', 'Girl', 'Sir', 'Lady', 'Guy', 'Kid', 'People', 'Thing'
]);

// Honorifics that precede a name ("Mr. Bancroft") — not names themselves
const HONORIFICS = new Set([
    'mr', 'mrs', 'ms', 'miss', 'mister', 'dr', 'sir', 'madam', 'madame', 'lord', 'lady',
    'master', 'uncle', 'aunt', 'captain', 'colonel', 'major', 'sergeant', 'lieutenant',
    'professor', 'reverend', 'father', 'mother', 'sister', 'brother', 'saint', 'general'
]);

// Capitalized words that are pronouns, not names (e.g. sentence-initial "She")
const CAP_PRONOUNS = new Set(['He', 'She', 'They', 'We', 'You', 'It', 'Him', 'Her', 'His', 'Them', 'Their', 'Its']);

/**
 * Normalize a raw speaker string into a clean character name, or null if it
 * isn't a real name. Strips leading honorifics ("Mr. Bancroft" -> "Bancroft")
 * and rejects pronouns, common words, and bare titles.
 */
function cleanSpeakerName(raw) {
    if (!raw) return null;
    let words = String(raw).replace(/[.,]/g, ' ').trim().split(/\s+/).filter(Boolean);
    while (words.length && HONORIFICS.has(words[0].toLowerCase())) words.shift();
    if (!words.length) return null;
    const first = words[0];
    if (!/^[A-Z][a-z''\-]+$/.test(first)) return null;
    if (NON_NAME_WORDS.has(first) || CAP_PRONOUNS.has(first)) return null;
    let name = first;
    if (words[1] && /^[A-Z][a-z''\-]+$/.test(words[1]) && !NON_NAME_WORDS.has(words[1]) && !CAP_PRONOUNS.has(words[1])) {
        name += ' ' + words[1];
    }
    return name;
}

/**
 * Extract character names and titles from text
 * Looks for capitalized words that appear with speech verbs
 */
function extractCharacters(text) {
    const characters = new Map();

    // Find names near speech verbs
    const namePattern = new RegExp(
        `(\\b[A-Z][a-z]+(?:\\s+[A-Z][a-z]+)?)\\s+(?:${speechVerbsPattern})`,
        'g'
    );

    let match;
    while ((match = namePattern.exec(text)) !== null) {
        const name = cleanSpeakerName(match[1]);
        if (name) {
            characters.set(name, (characters.get(name) || 0) + 1);
        }
    }

    // Also check for "said Name" pattern (inverted attribution). Uses the
    // reduced verb set so "a street called Minna" / "told Mary" don't register
    // the object/place as a speaker.
    const nameAfterPattern = new RegExp(
        `(?:${invertedVerbsPattern})\\s+(\\b[A-Z][a-z]+(?:\\s+[A-Z][a-z]+)?)`,
        'g'
    );

    while ((match = nameAfterPattern.exec(text)) !== null) {
        const name = cleanSpeakerName(match[1]);
        if (name) {
            characters.set(name, (characters.get(name) || 0) + 1);
        }
    }

    // Also find names being addressed in quotes (vocative patterns)
    // e.g., "Don't do this, Kovacs" or "Kovacs, listen"
    const vocativePattern = /[""\u201C][^""\u201D]*[,!]\s*([A-Z][a-z]+)[.!?""\u201D]|[""\u201C]([A-Z][a-z]+),\s*[^""\u201D]*[""\u201D]/g;
    while ((match = vocativePattern.exec(text)) !== null) {
        const name = match[1] || match[2];
        if (name && name.length > 1 && !NON_NAME_WORDS.has(name)) {
            characters.set(name, (characters.get(name) || 0) + 1);
        }
    }

    // Find "the <noun> said" patterns for non-person speakers (AI, animals, etc.)
    // e.g., "the hotel said", "the computer replied"
    const theNounPattern = new RegExp(`the\\s+(\\w+)\\s+(?:${speechVerbsPattern})`, 'gi');
    while ((match = theNounPattern.exec(text)) !== null) {
        const noun = match[1];
        // Capitalize it for consistency
        const name = 'The ' + noun.charAt(0).toUpperCase() + noun.slice(1).toLowerCase();
        if (!NON_NAME_WORDS.has(noun) && noun.length > 2) {
            characters.set(name, (characters.get(name) || 0) + 1);
        }
    }

    // Discover recurring PERSON names that are only ever described/acted, never
    // tagged with a speech verb (e.g. "Ortega looked up", "Ortega's face"). These
    // characters still speak — attributed via proximity/vocative later — but the
    // patterns above miss them. Gated to avoid objects/places:
    //   - appears >= 2 times
    //   - shows a person signal: possessive ("Ortega's") or a person-action verb
    //   - is NEVER written as "the <name>" (that marks an object/title, e.g.
    //     "the Nemex", "the Hendrix", "the Patchwork Man")
    const PERSON_ACTION_VERBS = 'looked|turned|nodded|shook|smiled|frowned|shrugged|glanced|stared|sighed|laughed|struggled|moved|stood|sat|knelt|reached|grinned|gestured|climbed|stepped|walked|ran|leaned|winced|blinked|swallowed|whirled|spun|paused';
    const candidateFreq = new Map();
    const capTokenRe = /\b([A-Z][a-z]{2,})\b/g;
    let capMatch;
    while ((capMatch = capTokenRe.exec(text)) !== null) {
        const w = capMatch[1];
        if (NON_NAME_WORDS.has(w) || CAP_PRONOUNS.has(w) || HONORIFICS.has(w.toLowerCase())) continue;
        candidateFreq.set(w, (candidateFreq.get(w) || 0) + 1);
    }
    for (const [name, count] of candidateFreq) {
        if (count < 2 || characters.has(name)) continue;
        if (new RegExp(`\\bthe\\s+${name}\\b`, 'i').test(text)) continue;  // object/title, not a person
        const isPerson =
            new RegExp(`\\b${name}['’]s\\b`).test(text) ||
            new RegExp(`\\b${name}\\s+(?:${PERSON_ACTION_VERBS})\\b`, 'i').test(text);
        if (isPerson) {
            characters.set(name, count);
        }
    }

    return characters;
}

// Pronouns that indicate a speaker
const MALE_PRONOUNS = ['he', 'him', 'his'];
const FEMALE_PRONOUNS = ['she', 'her', 'hers'];

/**
 * Find the speaker for a quote based on surrounding context
 * @param {string} text - The sentence text
 * @param {number} quoteStart - Start position of the quote
 * @param {number} quoteEnd - End position of the quote
 * @param {Map} knownCharacters - Map of character names to count
 * @param {Object} context - Context with lastMale, lastFemale, characterGenders, titleMappings, narrator
 */
function findSpeaker(text, quoteStart, quoteEnd, knownCharacters, context = {}) {
    const { lastMale, lastFemale, characterGenders = {}, titleMappings = {}, narrator = null } = context;

    // Look at text after the quote first (most common pattern)
    const afterQuote = text.substring(quoteEnd, Math.min(quoteEnd + 100, text.length));
    const beforeQuote = text.substring(Math.max(0, quoteStart - 100), quoteStart);

    // Extract quote content for analysis
    const quoteContent = text.substring(quoteStart, quoteEnd);
    const quoteText = quoteContent.replace(/^[""\u201C\u201D]|[""\u201C\u201D]$/g, '').trim();

    // Check for title patterns like "the detective replied"
    for (const { pattern, titleType } of TITLE_PATTERNS) {
        if (pattern.test(afterQuote)) {
            // See if we have a mapping for this title
            if (titleMappings[titleType]) {
                return { speaker: titleMappings[titleType], confidence: 'medium', position: 'after', title: titleType };
            }
        }
    }

    // Check for "the <noun> said" patterns (AI, objects, animals speaking)
    const theNounMatch = afterQuote.match(
        new RegExp(`^\\s*,?\\s*(?:${speechVerbsPattern})\\s+the\\s+(\\w+)|^\\s*,?\\s*the\\s+(\\w+)\\s+(?:${speechVerbsPattern})`, 'i')
    );
    if (theNounMatch) {
        const noun = theNounMatch[1] || theNounMatch[2];
        if (noun && noun.length > 2) {
            const speaker = 'The ' + noun.charAt(0).toUpperCase() + noun.slice(1).toLowerCase();
            return { speaker, confidence: 'high', position: 'after' };
        }
    }

    // Pattern: "quote," said Name / "quote," Name said
    const afterMatch = afterQuote.match(
        new RegExp(`^\\s*,?\\s*(?:(\\w+(?:\\s+\\w+)?)\\s+)?(${speechVerbsPattern})(?:\\s+(\\w+(?:\\s+\\w+)?))?`, 'i')
    );

    if (afterMatch) {
        let speaker = afterMatch[1] || afterMatch[3];
        if (speaker) {
            // Only take the first word if second word is lowercase (not a name)
            const words = speaker.split(/\s+/);
            if (words.length > 1 && /^[a-z]/.test(words[1])) {
                speaker = words[0];
            }
            // Resolve pronouns FIRST (so capitalized "She"/"He" don't become names)
            const lowerSpeaker = speaker.toLowerCase();
            if (MALE_PRONOUNS.includes(lowerSpeaker)) {
                if (lastMale) return { speaker: lastMale, confidence: 'medium', position: 'after', pronoun: lowerSpeaker };
                return { speaker: null, confidence: 'none', position: 'after', pronoun: lowerSpeaker };
            }
            if (FEMALE_PRONOUNS.includes(lowerSpeaker)) {
                if (lastFemale) return { speaker: lastFemale, confidence: 'medium', position: 'after', pronoun: lowerSpeaker };
                return { speaker: null, confidence: 'none', position: 'after', pronoun: lowerSpeaker };
            }
            // Otherwise, accept only if it's a real name (strips honorifics, rejects titles)
            const cleaned = cleanSpeakerName(speaker);
            if (cleaned) {
                return { speaker: cleaned, confidence: 'high', position: 'after' };
            }
        }
    }

    // Pattern: Name said, "quote"
    const beforeMatch = beforeQuote.match(
        new RegExp(`(\\b[A-Z][a-z]+(?:\\s+[A-Z][a-z]+)?)\\s+(?:${speechVerbsPattern})\\s*,?\\s*$`, 'i')
    );

    if (beforeMatch) {
        const cleaned = cleanSpeakerName(beforeMatch[1]);
        if (cleaned) return { speaker: cleaned, confidence: 'high', position: 'before' };
    }

    // Look for a known character name nearby
    for (const [name] of knownCharacters) {
        if (afterQuote.substring(0, 50).includes(name)) {
            return { speaker: name, confidence: 'medium', position: 'after' };
        }
        if (beforeQuote.substring(beforeQuote.length - 50).includes(name)) {
            return { speaker: name, confidence: 'medium', position: 'before' };
        }
    }

    // Check if the quote starts with "I" (first person) - suggests narrator is speaking
    if (/^I\s|^I'|^I,/.test(quoteText)) {
        if (narrator) {
            return { speaker: narrator, confidence: 'medium', position: 'first-person' };
        }
        // Return special marker for first-person speaker
        return { speaker: 'I', confidence: 'low', position: 'first-person' };
    }

    // Check if a known character is being addressed in the quote (vocative)
    // e.g., "Don't be ridiculous, Kovacs" or "Kovacs, listen to me"
    for (const [name] of knownCharacters) {
        // Check for "Name," at start or ", Name" patterns (vocative)
        const vocativePattern = new RegExp(`^${name},|,\\s*${name}[.!?]?$|,\\s*${name},`, 'i');
        if (vocativePattern.test(quoteText)) {
            // Someone is addressing this character, so it's NOT this character speaking
            return { speaker: null, confidence: 'none', position: null, addressee: name };
        }
    }

    return { speaker: null, confidence: 'none', position: null };
}

/**
 * Process sentences to tag dialogue with speakers
 * @param {Array} sentences - Array of sentence objects with text property
 * @param {string} fullText - The full text for context
 * @returns {Object} - { sentences: tagged sentences, characters: Map of characters }
 */
function processSentences(sentences, fullText = null) {
    // Build full text from sentences if not provided
    if (!fullText) {
        fullText = sentences.map(s => s.text).join(' ');
    }

    // Extract known characters from the full text
    const characters = extractCharacters(fullText);

    // Track the last known speaker for dialogue continuation
    let lastSpeaker = null;
    let lastSpeakerIndex = -1;

    const taggedSentences = sentences.map((sentence, index) => {
        const text = sentence.text || '';
        const result = { ...sentence };

        // Check if this sentence contains a quote
        const quoteMatch = text.match(/[""\u201C\u201D]([^""\u201C\u201D]+)[""\u201C\u201D]/);

        if (quoteMatch) {
            const quoteStart = text.indexOf(quoteMatch[0]);
            const quoteEnd = quoteStart + quoteMatch[0].length;
            const quoteContent = quoteMatch[1];

            // Find speaker from this sentence's context
            const speakerInfo = findSpeaker(text, quoteStart, quoteEnd, characters);

            if (speakerInfo.speaker) {
                result.dialogue = {
                    isDialogue: true,
                    quote: quoteContent,
                    speaker: speakerInfo.speaker,
                    confidence: speakerInfo.confidence,
                    tagPosition: speakerInfo.position
                };
                lastSpeaker = speakerInfo.speaker;
                lastSpeakerIndex = index;
            } else if (lastSpeaker && (index - lastSpeakerIndex) <= 2) {
                // Continuation of dialogue - same speaker
                result.dialogue = {
                    isDialogue: true,
                    quote: quoteContent,
                    speaker: lastSpeaker,
                    confidence: 'inferred',
                    tagPosition: 'continuation'
                };
            } else {
                // Quote with unknown speaker
                result.dialogue = {
                    isDialogue: true,
                    quote: quoteContent,
                    speaker: 'Unknown',
                    confidence: 'none',
                    tagPosition: null
                };
            }
        } else {
            result.dialogue = {
                isDialogue: false
            };
        }

        return result;
    });

    return {
        sentences: taggedSentences,
        characters: Object.fromEntries(characters)
    };
}

/**
 * Process HTML content to add speaker tags to dialogue
 * @param {string} html - HTML content
 * @returns {Object} - { html: processed HTML, dialogueData: analysis results }
 */
function processHTML(html, options = {}) {
    const cheerio = require('cheerio');
    const $ = cheerio.load(html);

    // Extract all text for character detection
    const fullText = $('body').text();
    const characters = extractCharacters(fullText);
    const characterNames = Array.from(characters.keys());

    // Infer genders for each character
    const characterGenders = {};
    for (const name of characterNames) {
        characterGenders[name] = inferGender(fullText, name);
    }

    // Build title mappings (e.g., "Detective Smith" -> detective = Smith).
    // Keys must match TITLE_PATTERNS' titleType values ("the doctor said"
    // resolves through titleMappings['doctor']).
    const titleMappings = {};
    const titlePatterns = [
        { re: /\bDetective\s+([A-Z][a-z]+)/g, key: 'detective' },
        { re: /\bOfficer\s+([A-Z][a-z]+)/g, key: 'officer' },
        { re: /\bDoctor\s+([A-Z][a-z]+)/g, key: 'doctor' },
        { re: /\bDr\.\s+([A-Z][a-z]+)/g, key: 'doctor' },
        { re: /\bProfessor\s+([A-Z][a-z]+)/g, key: 'professor' },
        { re: /\bCaptain\s+([A-Z][a-z]+)/g, key: 'captain' },
    ];
    for (const { re, key } of titlePatterns) {
        let match;
        while ((match = re.exec(fullText)) !== null) {
            titleMappings[key] = match[1];
        }
    }

    // Detect first-person narrative and try to identify the narrator
    // Look for patterns like "I said" or first-person actions
    const firstPersonSpeech = (fullText.match(/\bI\s+(said|asked|replied|answered|whispered|shouted|told|called|muttered)/gi) || []).length;
    const firstPersonAction = (fullText.match(/\bI\s+(thought|began|looked|turned|felt|knew|watched|saw|heard|stood|walked|ran|took|made|got)/gi) || []).length;
    const isFirstPerson = firstPersonSpeech >= 2 || (firstPersonSpeech >= 1 && firstPersonAction >= 3);

    // Try to find narrator's name from vocative patterns (others addressing them)
    // e.g., "Don't be ridiculous, Kovacs" suggests Kovacs is the narrator being addressed
    let narrator = null;
    if (isFirstPerson) {
        const addressCounts = {};
        for (const name of characterNames) {
            // Count how often this name appears in vocative position (being addressed)
            // Pattern: ", Name" or "Name," inside or near quotes
            const simpleVocative = new RegExp(`,\\s*${name}[.!?"]|${name},\\s*[a-z]`, 'gi');
            const count = (fullText.match(simpleVocative) || []).length;
            if (count > 0) {
                addressCounts[name] = count;
            }
        }
        // The most frequently addressed character is likely the narrator
        const sorted = Object.entries(addressCounts).sort((a, b) => b[1] - a[1]);
        if (sorted.length > 0 && sorted[0][1] >= 2) {
            narrator = sorted[0][0];
        }
    }

    const dialogueData = {
        characters: Object.fromEntries(characters),
        characterGenders,
        titleMappings,
        narrator,
        isFirstPerson,
        quotes: [],
        stats: {
            totalQuotes: 0,
            identifiedSpeakers: 0,
            unknownSpeakers: 0
        }
    };

    // Check if file has pre-processed sentence spans
    let hasSentenceSpans = $('[data-sentence]').length > 0;

    // If no sentence spans, process raw HTML paragraphs
    if (!hasSentenceSpans) {
        let sentenceIdx = 0;
        $('p').each((i, el) => {
            const $p = $(el);
            const text = $p.text().trim();
            if (!text) return;

            // Simple sentence splitting
            const sentenceTexts = text.split(/(?<=[.!?][""\u201D]?)\s+(?=[A-Z"""\u201C])/);

            // Replace paragraph content with sentence spans
            const newContent = sentenceTexts.map(s => {
                const span = `<span class="sentence" data-sentence="${sentenceIdx}">${s}</span>`;
                sentenceIdx++;
                return span;
            }).join(' ');

            $p.html(newContent);
        });
    }

    // First pass: collect all sentences and their quotes, and find character mentions
    const sentences = [];
    let currentParagraph = 0;
    let lastParentEl = null;

    $('[data-sentence]').each((i, el) => {
        const $el = $(el);
        const text = $el.text();
        const sentenceIndex = parseInt($el.attr('data-sentence'));

        // Track paragraph changes by comparing actual parent elements
        const parentEl = $el.parent().get(0);

        // Detect if this is a new paragraph compared to previous sentence
        if (lastParentEl !== null && parentEl !== lastParentEl) {
            currentParagraph++;
        }
        lastParentEl = parentEl;

        const paragraphId = currentParagraph;

        // Find any character names mentioned in this sentence
        const mentionedCharacters = characterNames.filter(name => text.includes(name));

        // Check for complete quotes
        const quoteMatch = text.match(/[""\u201C\u201D]([^""\u201C\u201D]+)[""\u201C\u201D]/);

        // Check for split quotes (opening quote without closing, or text without opening)
        const hasOpenQuote = /[""\u201C]/.test(text);
        const hasCloseQuote = /[""\u201D]/.test(text);
        const startsWithQuote = /^\s*[""\u201C]/.test(text);
        const endsWithQuote = /[""\u201D]\s*$/.test(text);

        // Detect orphan quotes (part of multi-sentence dialogue)
        let isOrphanQuote = false;
        if (!quoteMatch) {
            // Has opening but no closing - starts multi-sentence quote
            if (hasOpenQuote && !hasCloseQuote) {
                isOrphanQuote = 'start';
            }
            // Has closing but no opening - continues/ends multi-sentence quote
            else if (hasCloseQuote && !hasOpenQuote) {
                isOrphanQuote = 'end';
            }
            // Sentence entirely within a quote (no quote marks at all but might be mid-quote)
            // This is detected by context in the second pass
        }

        sentences.push({
            index: sentenceIndex,
            text,
            element: $el,
            quoteMatch,
            isOrphanQuote,
            mentionedCharacters,
            paragraphId,
            paragraphNum: currentParagraph
        });
    });

    // Track speakers for continuation detection
    let lastSpeaker = null;
    let lastSpeakerIndex = -1;
    let lastMale = null;
    let lastFemale = null;
    let lastOther = null;  // Last non-narrator character mentioned in narration (the on-stage interlocutor)
    let inMultiSentenceQuote = false;  // Track if we're inside a multi-sentence quote
    let multiSentenceQuoteSpeaker = null;  // Speaker for the current multi-sentence quote

    // Second pass: identify speakers with context
    sentences.forEach((sentence, idx) => {
        // Update last mentioned characters by gender from narrative sentences
        if (!sentence.quoteMatch && !sentence.isOrphanQuote && sentence.mentionedCharacters.length > 0) {
            for (const name of sentence.mentionedCharacters) {
                const gender = characterGenders[name];
                if (gender === 'male') lastMale = name;
                else if (gender === 'female') lastFemale = name;
                if (narrator && name !== narrator) lastOther = name;
            }
        }

        // Handle orphan quotes (part of multi-sentence dialogue)
        if (sentence.isOrphanQuote) {
            const text = sentence.text;

            if (sentence.isOrphanQuote === 'start') {
                // This sentence starts a multi-sentence quote
                inMultiSentenceQuote = true;

                // Extract the quote content (everything after the opening quote)
                const quoteContent = text.replace(/^[^""\u201C]*[""\u201C]/, '').trim();

                // Build context for findSpeaker
                const context = {
                    lastMale,
                    lastFemale,
                    characterGenders,
                    titleMappings,
                    narrator
                };

                // Try to find speaker from text before the quote or from context
                let speakerInfo = { speaker: null, confidence: 'none' };

                // Look for speaker before the quote (Name said, "...)
                const beforeQuote = text.match(/^([^""\u201C]+)/);
                if (beforeQuote) {
                    const beforeText = beforeQuote[1];
                    const speakerMatch = beforeText.match(
                        new RegExp(`(\\b[A-Z][a-z]+)\\s+(?:${speechVerbsPattern})`, 'i')
                    );
                    if (speakerMatch) {
                        speakerInfo = { speaker: speakerMatch[1], confidence: 'high', position: 'before' };
                    }
                }

                // If no speaker found, check previous narrative sentence
                if (!speakerInfo.speaker && idx > 0) {
                    const prevSentence = sentences[idx - 1];
                    if (!prevSentence.quoteMatch && !prevSentence.isOrphanQuote && prevSentence.mentionedCharacters.length > 0) {
                        const prevChar = prevSentence.mentionedCharacters[0];
                        const actionPattern = new RegExp(`\\b${prevChar}\\b\\s+(\\w+ed|\\w+s|stood|sat|turned|looked|smiled|frowned|nodded|shook|laughed|sighed)`, 'i');
                        if (actionPattern.test(prevSentence.text)) {
                            speakerInfo = { speaker: prevChar, confidence: 'medium', position: 'narrative-action' };
                        }
                    }
                }

                // Try continuation from previous speaker - but NOT if this is a new paragraph
                // In dialogue, a new paragraph starting with a quote = new speaker responding
                const isNewParagraph = idx > 0 && sentence.paragraphNum !== sentences[idx - 1].paragraphNum;
                const prevWasQuote = idx > 0 && (sentences[idx - 1].quoteMatch || sentences[idx - 1].isOrphanQuote);

                // A quote that addresses someone by name (", Kristin") is a
                // conversational turn, not a continuation of the prior speaker.
                const addressesSomeone = characterNames.some(name =>
                    new RegExp(`,\\s*${name}\\b|\\b${name}\\s*,`, 'i').test(quoteContent));

                // Only use continuation if same paragraph, or previous wasn't a quote
                if (!speakerInfo.speaker && !addressesSomeone && lastSpeaker && (sentence.index - lastSpeakerIndex) <= 2) {
                    if (!isNewParagraph || !prevWasQuote) {
                        speakerInfo = { speaker: lastSpeaker, confidence: 'inferred', position: 'continuation' };
                    }
                }

                // Look ahead to find explicit speaker attribution in subsequent sentences
                // This helps when the speech tag comes after a multi-sentence quote
                if (!speakerInfo.speaker) {
                    for (let lookahead = idx + 1; lookahead < sentences.length && lookahead <= idx + 5; lookahead++) {
                        const futureS = sentences[lookahead];
                        // Stop at paragraph boundary (different dialogue block)
                        if (futureS.paragraphNum !== sentence.paragraphNum) {
                            // Check if next paragraph starts with a speech tag referring back to this quote
                            const futureText = futureS.text;
                            const speechMatch = futureText.match(
                                new RegExp(`^\\s*(?:(\\b[A-Z][a-z]+(?:\\s+[A-Z][a-z]+)?)\\s+)?(${speechVerbsPattern})\\s+the\\s+(\\w+)|^\\s*(${speechVerbsPattern})\\s+(\\b[A-Z][a-z]+)`, 'i')
                            );
                            if (speechMatch) {
                                // "said the hotel" pattern
                                if (speechMatch[3]) {
                                    const noun = speechMatch[3];
                                    speakerInfo = {
                                        speaker: 'The ' + noun.charAt(0).toUpperCase() + noun.slice(1).toLowerCase(),
                                        confidence: 'medium',
                                        position: 'lookahead'
                                    };
                                    break;
                                }
                                // "Name said" pattern
                                if (speechMatch[1] || speechMatch[5]) {
                                    const name = speechMatch[1] || speechMatch[5];
                                    if (/^[A-Z]/.test(name)) {
                                        speakerInfo = { speaker: name, confidence: 'medium', position: 'lookahead' };
                                        break;
                                    }
                                }
                            }
                            break;  // Stop looking after crossing paragraph boundary
                        }
                        // Within same paragraph, look for speech tag (for quote-end scenarios)
                        if (futureS.isOrphanQuote === 'end') {
                            // Check after the closing quote
                            const afterQuote = futureS.text.match(/[""\u201D]\s*(.+)$/);
                            if (afterQuote) {
                                const afterText = afterQuote[1];
                                const speechMatch = afterText.match(
                                    new RegExp(`(?:(\\b[A-Z][a-z]+)\\s+)?(${speechVerbsPattern})\\s+the\\s+(\\w+)|(?:(\\b[A-Z][a-z]+)\\s+)?(${speechVerbsPattern})(?:\\s+(\\b[A-Z][a-z]+))?`, 'i')
                                );
                                if (speechMatch) {
                                    // "said the hotel" pattern
                                    if (speechMatch[3]) {
                                        const noun = speechMatch[3];
                                        speakerInfo = {
                                            speaker: 'The ' + noun.charAt(0).toUpperCase() + noun.slice(1).toLowerCase(),
                                            confidence: 'medium',
                                            position: 'lookahead-end'
                                        };
                                        break;
                                    }
                                    // "Name said" or "said Name" pattern
                                    const name = speechMatch[1] || speechMatch[4] || speechMatch[6];
                                    if (name && /^[A-Z]/.test(name)) {
                                        speakerInfo = { speaker: name, confidence: 'medium', position: 'lookahead-end' };
                                        break;
                                    }
                                }
                            }
                        }
                    }
                }

                // If the quote names the narrator, they're being addressed (spoken
                // TO), so the narrator is NOT the speaker — attribute to the on-stage
                // interlocutor instead. Must run before the narrator default below.
                if (!speakerInfo.speaker && narrator && lastOther && lastOther !== narrator &&
                    new RegExp(`\\b${narrator}\\b`, 'i').test(quoteContent)) {
                    speakerInfo = { speaker: lastOther, confidence: 'low', position: 'addressed-narrator' };
                }

                // In first-person, default to narrator - but NOT if this is a dialogue response
                // (new paragraph following another quote = likely someone responding to narrator)
                if (!speakerInfo.speaker && isFirstPerson && narrator) {
                    // Only default to narrator if this isn't a dialogue response pattern
                    if (!(isNewParagraph && prevWasQuote)) {
                        speakerInfo = { speaker: narrator, confidence: 'low', position: 'first-person-default' };
                    }
                }

                multiSentenceQuoteSpeaker = speakerInfo.speaker || 'Unknown';

                // Mark this sentence
                dialogueData.stats.totalQuotes++;
                if (multiSentenceQuoteSpeaker && multiSentenceQuoteSpeaker !== 'Unknown') {
                    dialogueData.stats.identifiedSpeakers++;
                    lastSpeaker = multiSentenceQuoteSpeaker;
                    lastSpeakerIndex = sentence.index;
                } else {
                    dialogueData.stats.unknownSpeakers++;
                }

                sentence.element.attr('data-dialogue', 'true');
                sentence.element.attr('data-speaker', multiSentenceQuoteSpeaker);
                sentence.element.attr('data-speaker-confidence', speakerInfo.confidence);
                sentence.element.attr('data-quote-part', 'start');

                dialogueData.quotes.push({
                    sentenceIndex: sentence.index,
                    quote: quoteContent,
                    speaker: multiSentenceQuoteSpeaker,
                    confidence: speakerInfo.confidence
                });

            } else if (sentence.isOrphanQuote === 'end') {
                // This sentence ends a multi-sentence quote
                inMultiSentenceQuote = false;

                // Extract the quote content (everything before the closing quote)
                const quoteContent = text.replace(/[""\u201D][^""\u201D]*$/, '').trim();

                // Use the speaker from the start of this quote, or infer from continuation
                let speaker = multiSentenceQuoteSpeaker;
                let confidence = 'inferred';

                if (!speaker && lastSpeaker) {
                    speaker = lastSpeaker;
                }

                if (!speaker && isFirstPerson && narrator) {
                    speaker = narrator;
                    confidence = 'low';
                }

                speaker = speaker || 'Unknown';

                dialogueData.stats.totalQuotes++;
                if (speaker && speaker !== 'Unknown') {
                    dialogueData.stats.identifiedSpeakers++;
                } else {
                    dialogueData.stats.unknownSpeakers++;
                }

                sentence.element.attr('data-dialogue', 'true');
                sentence.element.attr('data-speaker', speaker);
                sentence.element.attr('data-speaker-confidence', confidence);
                sentence.element.attr('data-quote-part', 'end');

                dialogueData.quotes.push({
                    sentenceIndex: sentence.index,
                    quote: quoteContent,
                    speaker: speaker,
                    confidence: confidence
                });

                // Check for speaker attribution after the closing quote
                const afterQuote = text.match(/[""\u201D]\s*(.+)$/);
                if (afterQuote) {
                    const afterText = afterQuote[1];
                    const speakerMatch = afterText.match(
                        new RegExp(`(?:(\\b[A-Z][a-z]+)\\s+)?(${speechVerbsPattern})(?:\\s+(\\b[A-Z][a-z]+))?`, 'i')
                    );
                    if (speakerMatch) {
                        const foundSpeaker = speakerMatch[1] || speakerMatch[3];
                        if (foundSpeaker && /^[A-Z]/.test(foundSpeaker)) {
                            // Update the speaker for this quote
                            sentence.element.attr('data-speaker', foundSpeaker);
                            sentence.element.attr('data-speaker-confidence', 'high');
                            lastSpeaker = foundSpeaker;
                            lastSpeakerIndex = sentence.index;

                            // Update gender tracking
                            const gender = characterGenders[foundSpeaker];
                            if (gender === 'male') lastMale = foundSpeaker;
                            else if (gender === 'female') lastFemale = foundSpeaker;
                        }
                    }
                }

                multiSentenceQuoteSpeaker = null;
            }

            return;  // Skip normal quote processing
        }

        // Handle sentences in the middle of a multi-sentence quote (no quote marks at all)
        if (inMultiSentenceQuote && !sentence.quoteMatch) {
            const speaker = multiSentenceQuoteSpeaker || lastSpeaker || 'Unknown';

            dialogueData.stats.totalQuotes++;
            if (speaker && speaker !== 'Unknown') {
                dialogueData.stats.identifiedSpeakers++;
            } else {
                dialogueData.stats.unknownSpeakers++;
            }

            sentence.element.attr('data-dialogue', 'true');
            sentence.element.attr('data-speaker', speaker);
            sentence.element.attr('data-speaker-confidence', 'inferred');
            sentence.element.attr('data-quote-part', 'middle');

            dialogueData.quotes.push({
                sentenceIndex: sentence.index,
                quote: sentence.text,
                speaker: speaker,
                confidence: 'inferred'
            });

            return;
        }

        if (!sentence.quoteMatch) return;

        const text = sentence.text;
        const quoteContent = sentence.quoteMatch[1];
        const quoteStart = text.indexOf(sentence.quoteMatch[0]);
        const quoteEnd = quoteStart + sentence.quoteMatch[0].length;

        // Check if this sentence mentions a character (outside the quote)
        const textOutsideQuote = text.substring(0, quoteStart) + text.substring(quoteEnd);
        const mentionedInTag = characterNames.filter(name => textOutsideQuote.includes(name));
        for (const name of mentionedInTag) {
            const gender = characterGenders[name];
            if (gender === 'male') lastMale = name;
            else if (gender === 'female') lastFemale = name;
        }

        // Build context for findSpeaker
        const context = {
            lastMale,
            lastFemale,
            characterGenders,
            titleMappings,
            narrator
        };

        // Try to find speaker in this sentence
        let speakerInfo = findSpeaker(text, quoteStart, quoteEnd, characters, context);

        // A quote that addresses someone by name is a conversational turn, so it
        // must not inherit the previous speaker via continuation below.
        const addressesSomeone = !!speakerInfo.addressee;

        // Handle "I" speaker detection early
        if (speakerInfo.speaker === 'I') {
            if (narrator) {
                speakerInfo.speaker = narrator;
                speakerInfo.confidence = 'medium';
            } else {
                // Not a first-person narrative, "I" isn't meaningful - continue looking
                speakerInfo.speaker = null;
                speakerInfo.confidence = 'none';
            }
        }

        // Check if the previous sentence (non-dialogue) suggests a different speaker
        // e.g., "John stood his ground." followed by a quote means John is speaking
        let suggestedSpeaker = null;
        if (idx > 0) {
            const prevSentence = sentences[idx - 1];
            if (!prevSentence.quoteMatch && prevSentence.mentionedCharacters.length > 0) {
                // Previous sentence is narrative with a character - they might be about to speak
                const prevChar = prevSentence.mentionedCharacters[0];
                // Check if it's a "character does action" pattern (suggests they're about to speak)
                const actionPattern = new RegExp(`\\b${prevChar}\\b\\s+(\\w+ed|\\w+s|stood|sat|turned|looked|smiled|frowned|nodded|shook|laughed|sighed)`, 'i');
                if (actionPattern.test(prevSentence.text)) {
                    suggestedSpeaker = prevChar;
                }
            }
        }

        // If we have a suggested speaker from narrative, use it
        if (!speakerInfo.speaker && suggestedSpeaker) {
            speakerInfo = { speaker: suggestedSpeaker, confidence: 'medium', position: 'narrative-action' };
        }

        // If not found, try continuation logic (same speaker continues)
        // But respect paragraph boundaries - a new paragraph with a quote = likely speaker change
        const isNewParagraph = idx > 0 && sentence.paragraphNum !== sentences[idx - 1].paragraphNum;
        const prevWasQuote = idx > 0 && (sentences[idx - 1].quoteMatch || sentences[idx - 1].isOrphanQuote);

        if (!speakerInfo.speaker && !addressesSomeone && lastSpeaker && (sentence.index - lastSpeakerIndex) <= 2) {
            // Only use continuation if same paragraph, or previous wasn't a quote (dialogue context)
            if (!isNewParagraph || !prevWasQuote) {
                speakerInfo = { speaker: lastSpeaker, confidence: 'inferred', position: 'continuation' };
            }
        }

        // If still not found, check adjacent sentences for speech attribution
        if (!speakerInfo.speaker) {
            // Look at the next sentence only for explicit speech patterns (Name said / he said)
            if (idx + 1 < sentences.length && !sentences[idx + 1].quoteMatch) {
                const nextText = sentences[idx + 1].text;
                // Only look for speech verb patterns, not just character mentions
                const speechVerbMatch = nextText.match(
                    new RegExp(`(?:(\\b[A-Z][a-z]+)\\s+)?(${speechVerbsPattern})(?:\\s+(\\b[A-Z][a-z]+))?`, 'i')
                );
                if (speechVerbMatch) {
                    const nextSpeakerInfo = findSpeaker(nextText, 0, 0, characters, context);
                    if (nextSpeakerInfo.speaker && nextSpeakerInfo.confidence === 'high') {
                        speakerInfo = { ...nextSpeakerInfo, confidence: 'medium' };
                    }
                }
            }
        }

        // In first-person narrative, if no speaker found and no one else identified,
        // default to narrator (untagged dialogue in first-person is usually the narrator)
        // But NOT if this is a new paragraph following a quote (dialogue response pattern)
        // If the quote names the narrator, they're being addressed — attribute to
        // the on-stage interlocutor rather than defaulting to the narrator below.
        if (!speakerInfo.speaker && narrator && lastOther && lastOther !== narrator &&
            new RegExp(`\\b${narrator}\\b`, 'i').test(quoteContent)) {
            speakerInfo = { speaker: lastOther, confidence: 'low', position: 'addressed-narrator' };
        }

        if (!speakerInfo.speaker && isFirstPerson && narrator) {
            // Check if this is a dialogue response (new paragraph after quote = different speaker)
            const isDialogueResponse = isNewParagraph && prevWasQuote;

            // Check if this looks like narrator speaking (no speech tag with another character)
            const hasOtherSpeaker = characterNames.some(name =>
                name !== narrator && text.includes(name)
            );
            if (!hasOtherSpeaker && !isDialogueResponse) {
                speakerInfo = { speaker: narrator, confidence: 'low', position: 'first-person-default' };
            }
        }

        // Update tracking
        if (speakerInfo.speaker && speakerInfo.speaker !== 'Unknown') {
            lastSpeaker = speakerInfo.speaker;
            lastSpeakerIndex = sentence.index;
            // Update gender-specific tracking
            const gender = characterGenders[speakerInfo.speaker];
            if (gender === 'male') lastMale = speakerInfo.speaker;
            else if (gender === 'female') lastFemale = speakerInfo.speaker;
        }

        dialogueData.stats.totalQuotes++;

        if (speakerInfo.speaker && speakerInfo.speaker !== 'Unknown') {
            dialogueData.stats.identifiedSpeakers++;
            sentence.element.attr('data-speaker', speakerInfo.speaker);
            sentence.element.attr('data-speaker-confidence', speakerInfo.confidence);
        } else {
            dialogueData.stats.unknownSpeakers++;
            sentence.element.attr('data-speaker', 'Unknown');
            sentence.element.attr('data-speaker-confidence', 'none');
        }

        sentence.element.attr('data-dialogue', 'true');

        dialogueData.quotes.push({
            sentenceIndex: sentence.index,
            quote: quoteContent,
            speaker: speakerInfo.speaker || 'Unknown',
            confidence: speakerInfo.confidence
        });
    });

    // Post-processing pass: Turn-taking detection
    // If Unknown quotes are sandwiched between quotes from the same speaker,
    // try to identify the dialogue partner
    const unknownQuotes = dialogueData.quotes.filter(q => q.speaker === 'Unknown');
    const updatedIndices = new Set();  // Track which sentence indices have been updated

    if (unknownQuotes.length > 0) {
        // Find dialogue partner by looking at context around Unknown quotes
        for (const unknownQ of unknownQuotes) {
            const idx = dialogueData.quotes.findIndex(q => q.sentenceIndex === unknownQ.sentenceIndex);
            if (idx < 0) continue;

            // Look for known speakers before and after this Unknown
            let beforeSpeaker = null;
            let afterSpeaker = null;

            // Check previous quotes (up to 3 back)
            for (let i = idx - 1; i >= 0 && i >= idx - 3; i--) {
                if (dialogueData.quotes[i].speaker !== 'Unknown') {
                    beforeSpeaker = dialogueData.quotes[i].speaker;
                    break;
                }
            }

            // Check following quotes (up to 5 ahead, looking for a different speaker)
            for (let i = idx + 1; i < dialogueData.quotes.length && i <= idx + 5; i++) {
                const futureQ = dialogueData.quotes[i];
                // Skip unknown and skip the narrator (we're looking for the dialogue partner)
                if (futureQ.speaker !== 'Unknown' && futureQ.speaker !== narrator && futureQ.confidence !== 'inferred') {
                    afterSpeaker = futureQ.speaker;
                    break;
                }
            }

            // Determine the likely speaker based on dialogue context
            let inferredSpeaker = null;

            // Case 1: Narrator -> Unknown -> ... -> OtherSpeaker = Unknown is OtherSpeaker
            if (afterSpeaker && afterSpeaker !== narrator && afterSpeaker !== 'Unknown') {
                if (beforeSpeaker === narrator) {
                    inferredSpeaker = afterSpeaker;
                }
            }

            // Case 2: OtherSpeaker -> Unknown = Unknown is likely Narrator responding
            if (!inferredSpeaker && beforeSpeaker && beforeSpeaker !== narrator && beforeSpeaker !== 'Unknown') {
                inferredSpeaker = narrator;
            }

            // Case 3: Narrator -> Unknown (with no afterSpeaker found) - still might be a response
            // Look for any other speaker in the broader context
            if (!inferredSpeaker && beforeSpeaker === narrator && !afterSpeaker) {
                // Search in wider window for any non-narrator speaker
                for (let i = Math.max(0, idx - 10); i < Math.min(dialogueData.quotes.length, idx + 10); i++) {
                    const contextQ = dialogueData.quotes[i];
                    if (contextQ.speaker && contextQ.speaker !== 'Unknown' && contextQ.speaker !== narrator && contextQ.confidence !== 'inferred') {
                        inferredSpeaker = contextQ.speaker;
                        break;
                    }
                }
            }

            if (inferredSpeaker && !updatedIndices.has(unknownQ.sentenceIndex)) {
                updatedIndices.add(unknownQ.sentenceIndex);
                unknownQ.speaker = inferredSpeaker;
                unknownQ.confidence = 'inferred';

                // Update the DOM element and propagate to multi-sentence quote parts
                const sentenceEl = sentences.find(s => s.index === unknownQ.sentenceIndex);
                if (sentenceEl) {
                    sentenceEl.element.attr('data-speaker', inferredSpeaker);
                    sentenceEl.element.attr('data-speaker-confidence', 'inferred');

                    // Propagate to adjacent sentences in the same multi-sentence quote
                    const quotePart = sentenceEl.element.attr('data-quote-part');
                    if (quotePart === 'start' || quotePart === 'middle') {
                        // Update following sentences in the same paragraph
                        for (let j = idx + 1; j < dialogueData.quotes.length; j++) {
                            const nextQ = dialogueData.quotes[j];
                            const nextEl = sentences.find(s => s.index === nextQ.sentenceIndex);
                            if (!nextEl) break;
                            if (nextEl.paragraphNum !== sentenceEl.paragraphNum) break;
                            const nextPart = nextEl.element.attr('data-quote-part');
                            if ((nextPart === 'middle' || nextPart === 'end') && !updatedIndices.has(nextQ.sentenceIndex)) {
                                updatedIndices.add(nextQ.sentenceIndex);
                                const wasUnknown = nextQ.speaker === 'Unknown';
                                nextQ.speaker = inferredSpeaker;
                                nextQ.confidence = 'inferred';
                                nextEl.element.attr('data-speaker', inferredSpeaker);
                                nextEl.element.attr('data-speaker-confidence', 'inferred');
                                if (wasUnknown) {
                                    dialogueData.stats.unknownSpeakers--;
                                    dialogueData.stats.identifiedSpeakers++;
                                }
                            }
                            if (nextPart === 'end') break;
                        }
                    }
                }

                dialogueData.stats.unknownSpeakers--;
                dialogueData.stats.identifiedSpeakers++;
            }
        }

        // Second pass: propagate identified dialogue partners to remaining Unknown quotes
        // in the same dialogue block
        for (const unknownQ of dialogueData.quotes.filter(q => q.speaker === 'Unknown')) {
            const idx = dialogueData.quotes.findIndex(q => q.sentenceIndex === unknownQ.sentenceIndex);
            if (idx < 0) continue;

            // Find all speakers in a window around this quote
            const windowSpeakers = new Set();
            for (let i = Math.max(0, idx - 5); i < Math.min(dialogueData.quotes.length, idx + 5); i++) {
                const speaker = dialogueData.quotes[i].speaker;
                if (speaker && speaker !== 'Unknown') {
                    windowSpeakers.add(speaker);
                }
            }

            // If we have exactly 2 speakers in the window, use turn-taking
            if (windowSpeakers.size === 2) {
                const speakers = Array.from(windowSpeakers);
                // Find the previous non-Unknown speaker
                let prevSpeaker = null;
                for (let i = idx - 1; i >= 0; i--) {
                    if (dialogueData.quotes[i].speaker !== 'Unknown') {
                        prevSpeaker = dialogueData.quotes[i].speaker;
                        break;
                    }
                }

                // Alternate: if previous was speaker A, this Unknown is speaker B
                if (prevSpeaker) {
                    const otherSpeaker = speakers.find(s => s !== prevSpeaker);
                    if (otherSpeaker && !updatedIndices.has(unknownQ.sentenceIndex)) {
                        updatedIndices.add(unknownQ.sentenceIndex);
                        unknownQ.speaker = otherSpeaker;
                        unknownQ.confidence = 'inferred';

                        const sentenceEl = sentences.find(s => s.index === unknownQ.sentenceIndex);
                        if (sentenceEl) {
                            sentenceEl.element.attr('data-speaker', otherSpeaker);
                            sentenceEl.element.attr('data-speaker-confidence', 'inferred');

                            // Propagate to adjacent sentences in the same multi-sentence quote
                            const quotePart = sentenceEl.element.attr('data-quote-part');
                            if (quotePart === 'start' || quotePart === 'middle') {
                                for (let j = idx + 1; j < dialogueData.quotes.length; j++) {
                                    const nextQ = dialogueData.quotes[j];
                                    const nextEl = sentences.find(s => s.index === nextQ.sentenceIndex);
                                    if (!nextEl) break;
                                    if (nextEl.paragraphNum !== sentenceEl.paragraphNum) break;
                                    const nextPart = nextEl.element.attr('data-quote-part');
                                    if ((nextPart === 'middle' || nextPart === 'end') && !updatedIndices.has(nextQ.sentenceIndex)) {
                                        updatedIndices.add(nextQ.sentenceIndex);
                                        if (nextQ.speaker === 'Unknown') {
                                            nextQ.speaker = otherSpeaker;
                                            nextQ.confidence = 'inferred';
                                            nextEl.element.attr('data-speaker', otherSpeaker);
                                            nextEl.element.attr('data-speaker-confidence', 'inferred');
                                            dialogueData.stats.unknownSpeakers--;
                                            dialogueData.stats.identifiedSpeakers++;
                                        }
                                    }
                                    if (nextPart === 'end') break;
                                }
                            }
                        }

                        dialogueData.stats.unknownSpeakers--;
                        dialogueData.stats.identifiedSpeakers++;
                    }
                }
            }
        }
    }

    resolveByParagraph(sentences, dialogueData, { characterNames, characterGenders, titleMappings, narrator, fullText, genderHints: options.genderHints });
    dialogueData.quotes.sort((a, b) => a.sentenceIndex - b.sentenceIndex);

    // Final normalization: clean up leaked honorifics/titles that some inline
    // extractions produce. cleanSpeakerName recovers "Mr.Bancroft" -> "Bancroft"
    // when the name is attached; a bare "Mr" (name lost, usually vocative noise)
    // is honestly marked Unknown rather than guessed. "The X" speakers are kept.
    const sentByIdx = new Map(sentences.map(s => [s.index, s]));
    for (const q of dialogueData.quotes) {
        if (!q.speaker || q.speaker === 'Unknown' || /^The\s/.test(q.speaker)) continue;
        const finalName = cleanSpeakerName(q.speaker) || 'Unknown';
        if (finalName !== q.speaker) {
            if (finalName === 'Unknown') {
                dialogueData.stats.identifiedSpeakers--;
                dialogueData.stats.unknownSpeakers++;
            }
            q.speaker = finalName;
            const st = sentByIdx.get(q.sentenceIndex);
            if (st) st.element.attr('data-speaker', finalName);
        }
    }

    return {
        html: $.html(),
        dialogueData
    };
}

// Verbs that actually tag dialogue in narration ("she said", "said Tobias").
// Narrower than SPEECH_VERBS: no -ing or bare forms, and none of
// thought/began/noted/observed/stated/finished, which are mostly plain
// narration ("The sentence began...", "Another thought struck me").
const TAG_VERBS = [
    'said', 'says', 'asked', 'asks', 'replied', 'replies', 'answered', 'answers',
    'whispered', 'whispers', 'shouted', 'shouts', 'yelled', 'yells', 'screamed', 'screams',
    'muttered', 'mutters', 'murmured', 'murmurs', 'called', 'calls', 'cried', 'cries',
    'exclaimed', 'exclaims', 'declared', 'declares', 'continued', 'continues', 'added', 'adds',
    'responded', 'responds', 'remarked', 'remarks', 'explained', 'explains', 'insisted', 'insists',
    'demanded', 'demands', 'suggested', 'suggests', 'admitted', 'admits', 'agreed', 'agrees',
    'interrupted', 'interrupts', 'snapped', 'snaps', 'growled', 'growls', 'sighed', 'sighs',
    'laughed', 'laughs', 'groaned', 'groans', 'breathed', 'breathes', 'repeated', 'repeats',
    'warned', 'warns', 'hissed', 'hisses', 'retorted', 'retorts', 'protested', 'protests',
    'pleaded', 'pleads', 'grumbled', 'grumbles', 'barked', 'barks', 'announced', 'announces',
    'told', 'tells'
].join('|');

/**
 * Paragraph-level speaker resolution — runs after the per-sentence passes and
 * overrides them where a paragraph gives clearer evidence.
 *
 * Prose convention: one paragraph = one speaker. So the speaker of every quote
 * in a paragraph is, in order of preference:
 *   1. an explicit attribution in the paragraph's narration ("Agnes said",
 *      "said Captain Reyes", "she asked", "the captain said gravely");
 *   2. an action beat whose subject is a character ("Tobias laughed.",
 *      "He leaned down.", "Pip's voice came floating up the stairs");
 *   3. nobody, if the narration has a speech verb with an unnamed subject
 *      ("a small voice called down") — honestly Unknown;
 *   4. turn-taking: in an untagged exchange, the person the last speaker was
 *      talking to (the most recent different speaker).
 * Pronouns resolve to the most recent male/female character in reading order,
 * counting both narration mentions and resolved speakers. A paragraph with two
 * different explicit speakers is left to the per-sentence result.
 */
function resolveByParagraph(sentences, dialogueData, ctx) {
    const { characterNames, characterGenders, titleMappings, narrator, fullText = '', genderHints = null } = ctx;
    // Names seen anywhere in the book (genderHints keys) count as known here
    const known = new Set([...characterNames, ...Object.keys(genderHints || {})]);
    // The chapter-level extractor only knows names seen next to a speech verb.
    // A capitalized word that never appears lowercased in the chapter is
    // accepted as a name too ("Agnes, halfway up the stairs..."), but "Below"
    // or "Later" are not, because they show up lowercased somewhere.
    const lowerWords = new Set(fullText.match(/\b[a-z][a-z'’\-]*\b/g) || []);
    const nameLike = (w, loose) => known.has(w) || (cleanSpeakerName(w) === w && w.length > 2 &&
        !lowerWords.has(w.toLowerCase()) && !HONORIFICS.has(w.toLowerCase()) &&
        !new RegExp(`\\bthe\\s+${w}\\b`, 'i').test(fullText) &&   // "the Marigold" is a thing
        // seen capitalized mid-sentence at least once ("Inwardly", "Beside"
        // and "Hey" only ever start sentences)
        (loose || new RegExp(`[a-z,;]\\s+${w}\\b`).test(fullText)));
    const quoteByIdx = new Map(dialogueData.quotes.map(q => [q.sentenceIndex, q]));

    // "Mara Quill" -> "Mara", "Old Agnes Fenwick" -> "Agnes", "Captain Reyes" -> "Reyes"
    // loose: the word sits right before/after a speech verb, which is
    // evidence enough that it names someone; beats need the strict test.
    const NOT_NAMES = new Set(['My', 'Our', 'Your', 'Me', 'Us', 'Mine', 'Ours', 'Yours', 'A', 'An']);
    const usable = w => !NOT_NAMES.has(w) && !CAP_PRONOUNS.has(w) && !NON_NAME_WORDS.has(w) &&
        !/^I['’]/.test(w);   // I'm, I'd, I'll, I've

    // "Leila Begin" and "Begin" are one person: alias each part of a full
    // name to whichever part the text uses more on its own. Skipped when a
    // surname has several first names (Laurens / Miriam Bancroft).
    const alias = {};
    {
        const pairs = new Map();   // part -> Set(other part)
        const re = /\b([A-Z][a-z'’\-]+)\s+([A-Z][a-z'’\-]+)\b/g;
        let pm;
        while ((pm = re.exec(fullText)) !== null) {
            const [, a, b] = pm;
            if (!usable(a) || !usable(b) || HONORIFICS.has(a.toLowerCase())) continue;
            if (!known.has(a) && !known.has(b)) continue;
            if (!pairs.has(b)) pairs.set(b, new Set());
            pairs.get(b).add(a);
        }
        const freq = w => (fullText.match(new RegExp(`\\b${w}\\b`, 'g')) || []).length;
        for (const [last, firsts] of pairs) {
            if (firsts.size !== 1) continue;
            const first = [...firsts][0];
            if (freq(first) >= freq(last)) alias[last] = first; else alias[first] = last;
        }
    }
    const aliased = w => alias[w] || w;

    // loose: the word sits right before/after a speech verb, which is
    // evidence enough that it names someone; beats need the strict test.
    const canon = (raw, loose) => {
        if (!raw) return null;
        const words = String(raw).replace(/['’]s\b/g, '').replace(/[.,]/g, ' ').trim().split(/\s+/).filter(usable);
        for (const w of words) if (known.has(w)) return aliased(w);
        for (const w of words) if (nameLike(w, loose)) { known.add(w); return aliased(w); }
        return null;
    };
    // Book-level genders (genderHints, from the whole book's text) beat a
    // single chapter's guess, which often has too little narration to go on.
    const genders = { ...characterGenders };
    const genderOf = name => {
        if (genderHints && genderHints[name] && genderHints[name] !== 'unknown' && !(name in genders && genders[name] !== characterGenders[name])) {
            genders[name] = genderHints[name];
        }
        if (!(name in genders)) genders[name] = fullText ? inferGender(fullText, name) : 'unknown';
        return genders[name];
    };

    let lastMale = null, lastFemale = null, lastNeuter = null;
    // he/she never refers to a first-person narrator
    const isNarrator = name => name === 'I' || (narrator && name === narrator);
    const noteGender = name => {
        if (isNarrator(name)) return;
        const g = genderOf(name);
        if (g === 'male') lastMale = name;
        else if (g === 'female') lastFemale = name;
    };
    let paraSubject = null;   // first character the current paragraph's narration is about
    const resolvePronoun = p => {
        p = p.toLowerCase();
        // "Captain Reyes came last ... he said": a he/she in the same paragraph
        // refers to its subject when we have no conflicting gender for them,
        // and teaches us that gender.
        const g = p === 'he' ? 'male' : p === 'she' ? 'female' : null;
        if (g && paraSubject) {
            const sg = genderOf(paraSubject);
            if (sg === g) return paraSubject;
            if (sg === 'unknown') { genders[paraSubject] = g; return paraSubject; }
        }
        if (p === 'he') return lastMale;
        if (p === 'she') return lastFemale;
        if (p === 'it') return lastNeuter;
        if (p === 'i') return narrator || 'I';   // first person: the narrator (tagSentencesFromHtml maps 'I' -> Narrator)
        return null;
    };

    const VERB = `(?:${TAG_VERBS})`;
    const NAME = `(?:[A-Z][a-z'’\\-]+)(?:\\s+[A-Z][a-z'’\\-]+){0,2}`;
    const PRON = `(?:[Hh]e|[Ss]he|[Ii]t|I)`;
    const ADV = `(?:\\s+[a-z]+ly)?`;
    // Subject-first: "Agnes said", "she asked quietly", "the captain said", "a small voice called"
    const reSubjFirst = new RegExp(`^(?:(${PRON})|[Tt]he\\s+([a-z]+)|[Aa]n?\\s+(?:[a-z]+\\s+){0,2}?[a-z]+|(${NAME}))${ADV}\\s+${VERB}\\b`);
    // Inverted: "said Tobias", "said the captain", "it continued"
    const reVerbFirst = new RegExp(`^${VERB}${ADV}\\s+(?:the\\s+([a-z]+)|(${NAME}))`);
    // Action beat: "Tobias laughed.", "He leaned down.", "Agnes, halfway up..."
    const reBeat = new RegExp(`^(?:(${PRON})|(${NAME}))(?=[\\s,])`);

    const fromThe = noun => {
        const n = noun.toLowerCase();
        if (titleMappings[n]) return canon(titleMappings[n]);
        return 'The ' + n.charAt(0).toUpperCase() + n.slice(1);
    };

    /** Classify one narration clause → {kind:'speech'|'beat'|'unnamed', speaker} or null. */
    const classify = clause => {
        let m = clause.match(reVerbFirst);
        if (m) {
            const sp = m[1] ? fromThe(m[1]) : canon(m[2], true);
            if (sp) return { kind: 'speech', speaker: sp };
        }
        m = clause.match(reSubjFirst);
        if (m) {
            if (m[1]) {
                const sp = resolvePronoun(m[1]);
                return sp ? { kind: 'speech', speaker: sp } : { kind: 'unnamed' };
            }
            if (m[2]) return { kind: 'speech', speaker: fromThe(m[2]) };
            if (m[3]) {
                // A capitalized non-name ("Another thought struck me") is no evidence
                const sp = canon(m[3], true);
                if (sp) return { kind: 'speech', speaker: sp };
            } else {
                return { kind: 'unnamed' };   // "A voice called"
            }
        }
        // "From somewhere up the stairs a small voice called down"
        if (new RegExp(`\\b(?:a|an)\\s+(?:[a-z]+\\s+){0,2}?[a-z]+\\s+${VERB}\\b`).test(clause)) return { kind: 'unnamed' };
        m = clause.match(/\b([A-Z][a-z]+)['’]s\s+voice\b/);
        if (m && known.has(m[1])) return { kind: 'beat', speaker: m[1] };
        m = clause.match(reBeat);
        if (m) {
            if (m[1] && m[1].toLowerCase() !== 'it') {
                const sp = resolvePronoun(m[1]);
                if (sp) return { kind: 'beat', speaker: sp };
            } else if (m[2]) {
                const sp = canon(m[2]);
                if (sp) return { kind: 'beat', speaker: sp };
            }
        }
        return null;
    };

    /** Split paragraph text into narration (outside quotes) and quote content. */
    const splitQuotes = text => {
        const narration = [];
        const quotes = [];
        let inQ = false, buf = '';
        for (const ch of text) {
            const open = ch === '“' || (ch === '"' && !inQ);
            const close = ch === '”' || (ch === '"' && inQ);
            if (!inQ && open) { narration.push(buf); buf = ''; inQ = true; continue; }
            if (inQ && close) { quotes.push(buf); buf = ''; inQ = false; continue; }
            buf += ch;
        }
        (inQ ? quotes : narration).push(buf);
        return { narration, quotes };
    };

    // Group sentences into paragraphs, in reading order
    const paragraphs = [];
    for (const s of sentences) {
        const last = paragraphs[paragraphs.length - 1];
        if (last && last.num === s.paragraphNum) last.sentences.push(s);
        else paragraphs.push({ num: s.paragraphNum, sentences: [s] });
    }

    const history = [];   // [{speaker, para, vocativeOnly}]
    // Paragraph index where each speaker was last named or beat-tagged.
    // Turn-taking only reuses someone anchored recently, so one early
    // "said Carnage" can't carry an alternation through a whole chapter.
    const anchoredAt = {};
    const ANCHOR_WINDOW = 10;
    paragraphs.forEach((para, pIdx) => {
        const text = para.sentences.map(s => s.text).join(' ');
        const { narration, quotes } = splitQuotes(text);
        // Which sentences carry quoted speech? Track open/close across the
        // paragraph: with straight quotes, the per-sentence pass can't tell
        // '"Don't touch the rail.' + 'It's loose again."' are dialogue.
        const quoteSents = [];
        let inQ = false;
        for (const s of para.sentences) {
            let spoken = false;
            for (const ch of s.text) {
                const isOpen = ch === '“' || (ch === '"' && !inQ);
                const isClose = ch === '”' || (ch === '"' && inQ);
                if (!inQ && isOpen) { inQ = true; continue; }
                if (inQ && isClose) { inQ = false; continue; }
                if (inQ && /\S/.test(ch)) spoken = true;
            }
            if (!spoken) continue;
            quoteSents.push(s);
            if (!quoteByIdx.has(s.index)) {
                const q = { sentenceIndex: s.index, quote: s.text.replace(/[“”"]/g, '').trim(), speaker: 'Unknown', confidence: 'none' };
                dialogueData.quotes.push(q);
                quoteByIdx.set(s.index, q);
                dialogueData.stats.totalQuotes++;
                dialogueData.stats.unknownSpeakers++;
                s.element.attr('data-dialogue', 'true');
                s.element.attr('data-speaker', 'Unknown');
                s.element.attr('data-speaker-confidence', 'none');
            }
        }

        const explicit = [];
        let beat = null, unnamed = false;
        paraSubject = null;
        for (const frag of narration) {
            for (let clause of frag.split(/(?<=[.!?;])\s+|\s+—\s+/)) {
                clause = clause.replace(/^[\s,;:—–\-()]+/, '').trim();
                if (!clause) continue;
                const c = classify(clause);
                if (c && c.kind === 'speech') explicit.push(c.speaker);
                else if (c && c.kind === 'beat' && !beat) beat = c.speaker;
                else if (c && c.kind === 'unnamed') unnamed = true;
                if (c && c.speaker && !paraSubject && c.speaker !== 'Unknown' && !isNarrator(c.speaker) && !/^The\s/.test(c.speaker)) paraSubject = c.speaker;
                // Narration mentions move the pronoun referents along
                for (const name of known) {
                    if (new RegExp(`\\b${name}\\b`).test(clause)) noteGender(name);
                }
                if (c && c.speaker) noteGender(c.speaker);
            }
        }

        if (!quoteSents.length) return;

        const quoteText = quotes.join(' ');
        const addressed = characterNames.filter(n =>
            new RegExp(`^\\s*(?:\\w+\\s+)?${n}\\s*[,!?]|,\\s*${n}\\s*[,.!?]`).test(quoteText));
        const vocativeOnly = characterNames.some(n => new RegExp(`^\\s*${n}\\s*[,!.?]*\\s*$`).test(quoteText));

        let speaker = null, confidence = null;
        const distinct = [...new Set(explicit)];
        if (distinct.length > 1) {
            // Two speakers in one paragraph — keep the per-sentence attribution
            const last = quoteSents[quoteSents.length - 1];
            for (const sp of distinct) anchoredAt[sp] = pIdx;
            history.push({ speaker: quoteByIdx.get(last.index).speaker, para: pIdx, vocativeOnly: false });
            return;
        }
        if (distinct.length === 1) { speaker = distinct[0]; confidence = 'high'; }
        else if (beat) { speaker = beat; confidence = 'medium'; }
        else if (unnamed) { speaker = 'Unknown'; confidence = 'none'; }
        else {
            // Turn-taking: the last speaker's interlocutor, if the exchange is live
            const prev = history[history.length - 1];
            if (prev && pIdx - prev.para <= 2 && prev.speaker && prev.speaker !== 'Unknown') {
                for (let i = history.length - 2; i >= 0; i--) {
                    const h = history[i];
                    if (pIdx - h.para > 12) break;
                    if (h.vocativeOnly || !h.speaker || h.speaker === 'Unknown') continue;
                    if (h.speaker === prev.speaker || addressed.includes(h.speaker)) continue;
                    if (!(h.speaker in anchoredAt) || pIdx - anchoredAt[h.speaker] > ANCHOR_WINDOW) break;
                    speaker = h.speaker; confidence = 'inferred';
                    break;
                }
            }
        }

        // Someone named in the quote is being spoken to, not speaking. Chapter
        // narrator detection picks the most-addressed name, so "All right,
        // Curtis," I said can resolve "I" to Curtis — fall back to plain "I".
        if (speaker && narrator && speaker === narrator && addressed.includes(narrator)) speaker = 'I';

        if (!speaker) {
            // Keep the per-sentence result; lines only this pass found as
            // dialogue take the paragraph's other attribution, if any.
            const knownQ = quoteSents.map(s => quoteByIdx.get(s.index)).find(q => q.speaker !== 'Unknown');
            if (knownQ) {
                for (const s of quoteSents) {
                    const q = quoteByIdx.get(s.index);
                    if (q.speaker !== 'Unknown') continue;
                    q.speaker = knownQ.speaker; q.confidence = 'inferred';
                    s.element.attr('data-speaker', knownQ.speaker);
                    s.element.attr('data-speaker-confidence', 'inferred');
                    dialogueData.stats.unknownSpeakers--;
                    dialogueData.stats.identifiedSpeakers++;
                }
            }
            const last = quoteSents[quoteSents.length - 1];
            const lastQ = quoteByIdx.get(last.index);
            if (lastQ.confidence === 'high' || lastQ.confidence === 'medium') anchoredAt[lastQ.speaker] = pIdx;
            history.push({ speaker: lastQ.speaker, para: pIdx, vocativeOnly });
            return;
        }

        for (const s of quoteSents) {
            const q = quoteByIdx.get(s.index);
            if (q.speaker === 'Unknown' && speaker !== 'Unknown') {
                dialogueData.stats.unknownSpeakers--;
                dialogueData.stats.identifiedSpeakers++;
            } else if (q.speaker !== 'Unknown' && speaker === 'Unknown') {
                dialogueData.stats.unknownSpeakers++;
                dialogueData.stats.identifiedSpeakers--;
            }
            q.speaker = speaker;
            q.confidence = confidence;
            s.element.attr('data-speaker', speaker);
            s.element.attr('data-speaker-confidence', confidence);
        }
        history.push({ speaker, para: pIdx, vocativeOnly });
        if (confidence === 'high' || confidence === 'medium') anchoredAt[speaker] = pIdx;
        if (speaker !== 'Unknown') {
            noteGender(speaker);
            if (!isNarrator(speaker) && genderOf(speaker) === 'unknown' && !/^The\s/.test(speaker)) lastNeuter = speaker;
        }
    });
}

/**
 * Tag each sentence with a resolved speaker name for display/generation.
 * Narration => 'Narrator'; dialogue => attributed speaker (or 'Unknown').
 * If the text is first-person and a narratorName is given, "I" maps to it.
 * @returns {Array<{index, speaker, isDialogue, confidence}>}
 */
function tagSentencesWithSpeakers(sentences, fullText = null, options = {}) {
    const text = fullText || sentences.map(s => s.text || s.textForSpeech || '').join(' ');
    const result = processSentences(sentences, text);

    const firstPersonIndicators = (text.match(/\bI\s+(said|asked|replied|thought|knew|felt|saw|heard|looked|turned)/gi) || []).length;
    const isFirstPerson = firstPersonIndicators >= 2;
    const narrator = options.narratorName || null;

    return result.sentences.map(s => {
        let speaker = 'Narrator';
        let isDialogue = false;
        let confidence = 'none';
        if (s.dialogue && s.dialogue.isDialogue && s.dialogue.speaker) {
            speaker = s.dialogue.speaker;
            isDialogue = true;
            confidence = s.dialogue.confidence || '';
            if (speaker === 'I' && isFirstPerson && narrator) speaker = narrator;
        }
        return { index: s.index, speaker, isDialogue, confidence };
    });
}

/**
 * Attribute a speaker to each sentence using the richer, paragraph-aware
 * HTML pipeline (gender resolution, narrator detection, turn-taking, etc.).
 * @param {string} html - chapter HTML containing .sentence[data-sentence] spans
 * @param {Array<{index:number}>} sentenceList - the chapter's sentences (for ordering + narration fill)
 * @returns {Array<{index, speaker, isDialogue, confidence}>}
 */
function tagSentencesFromHtml(html, sentenceList, options = {}) {
    const { dialogueData } = processHTML(html, options);
    const quoteMap = new Map();
    for (const q of dialogueData.quotes) quoteMap.set(q.sentenceIndex, q);

    return sentenceList.map(s => {
        const q = quoteMap.get(s.index);
        if (q && q.speaker) {
            // First-person "I" is the narrator speaking
            const speaker = q.speaker === 'I' ? 'Narrator' : q.speaker;
            return { index: s.index, speaker, isDialogue: true, confidence: q.confidence || '' };
        }
        // Non-dialogue text is narration
        return { index: s.index, speaker: 'Narrator', isDialogue: false, confidence: '' };
    });
}

/**
 * Gender per character name over a whole book's text — passed to
 * tagSentencesFromHtml as `genderHints` so one chapter's tagging can resolve
 * "she said" even when that chapter alone doesn't show who is a she.
 */
function bookGenderHints(bookText) {
    const hints = {};
    for (const name of extractCharacters(bookText).keys()) {
        if (name.startsWith('The ')) continue;
        for (const part of name.split(' ')) {
            if (!(part in hints)) hints[part] = inferGender(bookText, part);
        }
    }
    return hints;
}

// Cached per chapters directory until any sentences_N.json changes.
const hintsCache = new Map();   // chaptersDir -> { key, hints }

/** bookGenderHints over every sentences_N.json in a book's chapters dir (cached). */
function genderHintsForChaptersDir(chaptersDir) {
    const fs = require('fs');
    const path = require('path');
    let files;
    try { files = fs.readdirSync(chaptersDir).filter(f => /^sentences_\d+\.json$/.test(f)); } catch { return null; }
    files.sort((a, b) => parseInt(a.match(/\d+/)[0]) - parseInt(b.match(/\d+/)[0]));
    const key = files.map(f => {
        try { return f + ':' + fs.statSync(path.join(chaptersDir, f)).mtimeMs; } catch { return f; }
    }).join('|');
    const cached = hintsCache.get(chaptersDir);
    if (cached && cached.key === key) return cached.hints;
    const parts = [];
    for (const f of files) {
        try { parts.push(JSON.parse(fs.readFileSync(path.join(chaptersDir, f), 'utf-8')).map(s => s.text || '').join(' ')); } catch {}
    }
    const hints = bookGenderHints(parts.join(' '));
    hintsCache.set(chaptersDir, { key, hints });
    return hints;
}

module.exports = {
    bookGenderHints,
    genderHintsForChaptersDir,
    processSentences,
    processHTML,
    extractCharacters,
    findSpeaker,
    tagSentencesWithSpeakers,
    tagSentencesFromHtml,
    inferGender,
    inferAgeBand,
    SPEECH_VERBS
};
