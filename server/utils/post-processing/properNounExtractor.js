/**
 * Proper Noun Extractor
 * Identifies proper nouns (names, places, organizations, etc.) in text
 */

// Common words that look like proper nouns but aren't
const COMMON_WORDS = new Set([
    'I', 'The', 'A', 'An', 'And', 'But', 'Or', 'If', 'Then', 'When', 'Where',
    'What', 'Who', 'How', 'Why', 'This', 'That', 'These', 'Those', 'It',
    'He', 'She', 'They', 'We', 'You', 'My', 'Your', 'His', 'Her', 'Its',
    'Our', 'Their', 'Some', 'Any', 'No', 'Not', 'Yes', 'So', 'As', 'At',
    'By', 'For', 'From', 'In', 'Into', 'Of', 'On', 'To', 'With', 'About',
    'After', 'Before', 'Between', 'During', 'Through', 'Until', 'While',
    'Although', 'Because', 'Since', 'Unless', 'Whereas', 'Whether',
    'Chapter', 'Part', 'Section', 'Book', 'Volume', 'Page',
    'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday',
    'January', 'February', 'March', 'April', 'May', 'June', 'July',
    'August', 'September', 'October', 'November', 'December',
    'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten',
    'First', 'Second', 'Third', 'Fourth', 'Fifth', 'Last', 'Next', 'Previous',
    'Here', 'There', 'Now', 'Then', 'Today', 'Tomorrow', 'Yesterday',
    'Again', 'Also', 'Always', 'Never', 'Often', 'Sometimes', 'Usually',
    'Very', 'Really', 'Just', 'Only', 'Even', 'Still', 'Already', 'Yet',
    'Maybe', 'Perhaps', 'Probably', 'Certainly', 'Definitely', 'Surely',
    'Please', 'Thank', 'Thanks', 'Sorry', 'Excuse', 'Hello', 'Goodbye',
    'OK', 'Okay', 'Well', 'Right', 'Wrong', 'Good', 'Bad', 'Better', 'Best',
    'Many', 'Much', 'More', 'Most', 'Few', 'Less', 'Least', 'Several',
    'All', 'Both', 'Each', 'Every', 'Either', 'Neither', 'None', 'Other',
    'Same', 'Different', 'Such', 'Own', 'Whole', 'Half', 'Another',
    'Nothing', 'Something', 'Everything', 'Anything', 'Someone', 'Everyone',
    'Nobody', 'Somebody', 'Everybody', 'Anybody', 'Whoever', 'Whatever',
    // Contractions
    "I'm", "I'd", "I've", "I'll", "It's", "That's", "What's", "Who's", "There's",
    "Here's", "Where's", "How's", "Let's", "He's", "She's", "You're", "We're",
    "They're", "Isn't", "Aren't", "Wasn't", "Weren't", "Won't", "Don't", "Doesn't",
    "Didn't", "Can't", "Couldn't", "Shouldn't", "Wouldn't", "Haven't", "Hasn't",
    "Hadn't", "You'll", "He'll", "She'll", "We'll", "They'll", "You'd", "He'd",
    "She'd", "We'd", "They'd", "You've", "We've", "They've",
    // Common interjections/exclamations
    'Yeah', 'Yep', 'Nope', 'Nah', 'Huh', 'Hmm', 'Oh', 'Ah', 'Uh', 'Um', 'Ooh',
    'Wow', 'Hey', 'Hi', 'Bye', 'Ow', 'Ouch', 'Damn', 'Shit', 'Hell', 'God',
    // More common words that start sentences
    'Do', 'Did', 'Does', 'Done', 'Go', 'Got', 'Get', 'Gets', 'Give', 'Gave',
    'Take', 'Took', 'Make', 'Made', 'Come', 'Came', 'See', 'Saw', 'Look',
    'Know', 'Knew', 'Think', 'Thought', 'Want', 'Need', 'Like', 'Love',
    'Try', 'Tried', 'Use', 'Used', 'Find', 'Found', 'Tell', 'Told', 'Ask',
    'Asked', 'Keep', 'Kept', 'Let', 'Put', 'Seem', 'Leave', 'Left', 'Call',
    'Called', 'Feel', 'Felt', 'Become', 'Became', 'Begin', 'Began', 'Show',
    'Showed', 'Hear', 'Heard', 'Play', 'Played', 'Run', 'Ran', 'Move', 'Moved',
    'Live', 'Lived', 'Believe', 'Hold', 'Held', 'Bring', 'Brought', 'Happen',
    'Write', 'Wrote', 'Provide', 'Sit', 'Stand', 'Lose', 'Lost', 'Pay', 'Paid',
    'Meet', 'Met', 'Include', 'Continue', 'Set', 'Learn', 'Change', 'Lead',
    'Understand', 'Watch', 'Follow', 'Stop', 'Create', 'Speak', 'Spoke', 'Read',
    'Spend', 'Spent', 'Grow', 'Grew', 'Open', 'Walk', 'Win', 'Won', 'Offer',
    'Remember', 'Appear', 'Buy', 'Bought', 'Wait', 'Serve', 'Die', 'Died',
    'Send', 'Sent', 'Expect', 'Build', 'Built', 'Stay', 'Fall', 'Fell', 'Cut',
    'Reach', 'Kill', 'Remain', 'Suggest', 'Raise', 'Pass', 'Sell', 'Sold',
    'Require', 'Report', 'Decide', 'Pull', 'Pulled', 'Speak', 'Accept', 'Push',
    // Prepositions / adverbs / conjunctions that frequently start sentences
    'Under', 'Over', 'Above', 'Below', 'Behind', 'Beside', 'Besides', 'Beneath',
    'Beyond', 'Across', 'Around', 'Along', 'Among', 'Against', 'Toward',
    'Towards', 'Inside', 'Outside', 'Within', 'Without', 'Despite', 'Except',
    'Instead', 'Once', 'Twice', 'However', 'Therefore', 'Thus', 'Hence',
    'Otherwise', 'Meanwhile', 'Moreover', 'Furthermore', 'Nevertheless',
    'Nonetheless', 'Indeed', 'Anyway', 'Somewhere', 'Anywhere', 'Everywhere',
    'Nowhere', 'Suddenly', 'Eventually', 'Finally', 'Immediately', 'Later',
    'Earlier', 'Soon', 'Almost', 'Enough', 'Rather', 'Quite', 'Whose', 'Whom',
    'Whatever', 'Whenever', 'Wherever', 'Whichever', 'Sometimes', 'Someday',
    'Somehow', 'Anyhow', 'Else', 'Nor', 'Down', 'Up', 'Out', 'Off', 'Away',
    'Back', 'Forward', 'Ahead', 'Home', 'Listen', 'Wait', 'Stay', 'Turn',
    'Everything', 'Whilst', 'Apparently', 'Obviously', 'Clearly', 'Actually'
]);

// Title prefixes that indicate a proper noun follows
const TITLE_PREFIXES = ['Mr', 'Mrs', 'Ms', 'Miss', 'Dr', 'Prof', 'Professor',
    'Sir', 'Lord', 'Lady', 'King', 'Queen', 'Prince', 'Princess', 'Duke',
    'Duchess', 'Count', 'Countess', 'Baron', 'General', 'Colonel', 'Captain',
    'Lieutenant', 'Sergeant', 'Officer', 'Detective', 'Agent', 'Senator',
    'Governor', 'President', 'Mayor', 'Judge', 'Father', 'Mother', 'Brother',
    'Sister', 'Saint', 'St', 'Rev', 'Reverend', 'Bishop', 'Cardinal', 'Pope'];

// Categories for proper nouns
const CATEGORIES = {
    PERSON: 'person',
    PLACE: 'place',
    ORGANIZATION: 'organization',
    PRODUCT: 'product',
    EVENT: 'event',
    WORK: 'work',  // Books, movies, etc.
    OTHER: 'other'
};

// Place indicators
const PLACE_INDICATORS = ['City', 'Town', 'Village', 'Country', 'State', 'Province',
    'County', 'District', 'Region', 'Island', 'Mountain', 'River', 'Lake', 'Ocean',
    'Sea', 'Bay', 'Gulf', 'Street', 'Avenue', 'Road', 'Boulevard', 'Highway',
    'Bridge', 'Park', 'Square', 'Plaza', 'Tower', 'Building', 'Hotel', 'Hospital',
    'Airport', 'Station', 'University', 'College', 'School', 'Church', 'Temple',
    'Museum', 'Library', 'Theater', 'Stadium', 'Arena', 'Center', 'Centre'];

// Organization indicators
const ORG_INDICATORS = ['Inc', 'Corp', 'Corporation', 'Company', 'Co', 'Ltd',
    'LLC', 'Group', 'Association', 'Organization', 'Foundation', 'Institute',
    'Department', 'Agency', 'Bureau', 'Commission', 'Committee', 'Council',
    'Board', 'Authority', 'Service', 'Services', 'Industries', 'International'];

/**
 * Extract proper nouns from text
 * @param {string} text - The text to analyze
 * @param {Object} options - Options
 * @returns {Array} Array of proper noun objects
 */
function extractProperNouns(text, options = {}) {
    const { minOccurrences = 1, includePositions = true } = options;

    // Track nouns with their occurrences
    const nounMap = new Map();

    // Split into sentences for context
    const sentences = text.split(/[.!?]+/).filter(s => s.trim());

    for (let sentIdx = 0; sentIdx < sentences.length; sentIdx++) {
        const sentence = sentences[sentIdx].trim();
        if (!sentence) continue;

        // Find capitalized words/phrases
        const words = sentence.split(/\s+/);

        for (let i = 0; i < words.length; i++) {
            const word = words[i];
            const cleanWord = word.replace(/^[^\w]+|[^\w]+$/g, '');

            if (!cleanWord || cleanWord.length < 2) continue;

            // Check if it's a proper noun candidate
            if (isProperNounCandidate(cleanWord, i, words, sentence)) {
                // Try to capture multi-word proper nouns
                let fullName = cleanWord;
                let j = i + 1;

                // Look ahead for connected proper nouns
                while (j < words.length) {
                    const nextWord = words[j].replace(/^[^\w]+|[^\w]+$/g, '');
                    if (nextWord && /^[A-Z]/.test(nextWord) && !COMMON_WORDS.has(nextWord)) {
                        fullName += ' ' + nextWord;
                        j++;
                    } else {
                        break;
                    }
                }

                // Normalize the name
                const normalizedName = normalizeName(fullName);
                if (!normalizedName) continue;

                // Add to map
                if (!nounMap.has(normalizedName)) {
                    nounMap.set(normalizedName, {
                        name: normalizedName,
                        displayName: fullName,
                        category: categorizeNoun(fullName, sentence),
                        occurrences: [],
                        count: 0
                    });
                }

                const entry = nounMap.get(normalizedName);
                entry.count++;

                if (includePositions) {
                    entry.occurrences.push({
                        sentenceIndex: sentIdx,
                        context: getContext(sentence, fullName)
                    });
                }

                // Skip the words we've captured
                i = j - 1;
            }
        }
    }

    // Filter by minimum occurrences and convert to array
    const results = Array.from(nounMap.values())
        .filter(n => n.count >= minOccurrences)
        .sort((a, b) => b.count - a.count);

    return results;
}

/**
 * Normalize apostrophes to standard form
 * Handles: ' (U+2019), ' (U+2018), ʼ (U+02BC), ` (U+0060)
 */
function normalizeApostrophes(text) {
    return text.replace(/[\u2018\u2019\u02BC`']/g, "'");
}

/**
 * Check if a word is a proper noun candidate
 */
function isProperNounCandidate(word, position, words, sentence) {
    // Normalize apostrophes for comparison
    const normalizedWord = normalizeApostrophes(word);

    // Must start with capital letter
    if (!/^[A-Z]/.test(normalizedWord)) return false;

    // Skip common words (including contractions)
    if (COMMON_WORDS.has(normalizedWord)) return false;

    // Skip contractions pattern (letter + apostrophe + letters)
    if (/^[A-Z][a-z]?'[a-z]+$/i.test(normalizedWord)) return false;

    // Skip if all caps (likely an acronym or emphasis)
    if (normalizedWord === normalizedWord.toUpperCase() && normalizedWord.length > 3) return false;

    // At start of sentence - need additional checks
    if (position === 0) {
        // Check if it's a title prefix followed by a name
        if (TITLE_PREFIXES.some(t => word.toLowerCase() === t.toLowerCase())) {
            return true;
        }
        // Check if it appears capitalized elsewhere in the text
        // For now, accept it but with lower confidence
        return true;
    }

    // After a title prefix - definitely a name
    if (position > 0) {
        const prevWord = words[position - 1].replace(/[^\w]/g, '');
        if (TITLE_PREFIXES.some(t => prevWord.toLowerCase() === t.toLowerCase())) {
            return true;
        }
    }

    // Mid-sentence capitalized word - likely a proper noun
    return true;
}

/**
 * Normalize a name for comparison
 */
function normalizeName(name) {
    // Normalize apostrophes first
    let normalized = normalizeApostrophes(name);

    // Remove titles
    for (const title of TITLE_PREFIXES) {
        const regex = new RegExp(`^${title}\\.?\\s+`, 'i');
        normalized = normalized.replace(regex, '');
    }

    // Remove possessive endings ('s, ')
    normalized = normalized.replace(/'s$/i, '').replace(/'$/i, '');

    normalized = normalized.trim();
    if (!normalized || normalized.length < 2) return null;
    if (COMMON_WORDS.has(normalized)) return null;

    return normalized;
}

/**
 * Categorize a proper noun
 */
function categorizeNoun(name, context) {
    const nameLower = name.toLowerCase();
    const contextLower = context.toLowerCase();

    // Check for place indicators
    for (const indicator of PLACE_INDICATORS) {
        if (name.includes(indicator) || contextLower.includes(`in ${nameLower}`) ||
            contextLower.includes(`to ${nameLower}`) || contextLower.includes(`from ${nameLower}`)) {
            return CATEGORIES.PLACE;
        }
    }

    // Check for organization indicators
    for (const indicator of ORG_INDICATORS) {
        if (name.includes(indicator)) {
            return CATEGORIES.ORGANIZATION;
        }
    }

    // Check for person indicators in context
    const personVerbs = ['said', 'asked', 'replied', 'thought', 'looked', 'turned',
        'walked', 'ran', 'sat', 'stood', 'smiled', 'laughed', 'cried', 'died'];
    for (const verb of personVerbs) {
        if (contextLower.includes(`${nameLower} ${verb}`)) {
            return CATEGORIES.PERSON;
        }
    }

    // Title prefix suggests person
    for (const title of TITLE_PREFIXES) {
        if (name.toLowerCase().startsWith(title.toLowerCase())) {
            return CATEGORIES.PERSON;
        }
    }

    // Default to other
    return CATEGORIES.OTHER;
}

/**
 * Get context around a name
 */
function getContext(sentence, name) {
    const index = sentence.indexOf(name);
    if (index === -1) return sentence.substring(0, 100);

    const start = Math.max(0, index - 30);
    const end = Math.min(sentence.length, index + name.length + 30);

    let context = sentence.substring(start, end);
    if (start > 0) context = '...' + context;
    if (end < sentence.length) context = context + '...';

    return context;
}

/**
 * Extract proper nouns from sentences array
 * @param {Array} sentences - Array of sentence objects with text property
 * @param {Object} options - Options
 * @returns {Object} Object with nouns array and per-sentence mapping
 */
function extractFromSentences(sentences, options = {}) {
    const { minOccurrences = 1 } = options;

    const nounMap = new Map();
    const sentenceNouns = []; // Nouns per sentence

    for (let sentIdx = 0; sentIdx < sentences.length; sentIdx++) {
        const sentence = sentences[sentIdx];
        const text = sentence.text || sentence.textForSpeech || '';
        if (!text.trim()) {
            sentenceNouns.push([]);
            continue;
        }

        const nounsInSentence = [];
        const words = text.split(/\s+/);

        for (let i = 0; i < words.length; i++) {
            const word = words[i];
            const cleanWord = word.replace(/^[^\w]+|[^\w]+$/g, '');

            if (!cleanWord || cleanWord.length < 2) continue;

            if (isProperNounCandidate(cleanWord, i, words, text)) {
                // Capture multi-word names
                let fullName = cleanWord;
                let j = i + 1;

                while (j < words.length) {
                    const nextWord = words[j].replace(/^[^\w]+|[^\w]+$/g, '');
                    if (nextWord && /^[A-Z]/.test(nextWord) && !COMMON_WORDS.has(nextWord)) {
                        fullName += ' ' + nextWord;
                        j++;
                    } else {
                        break;
                    }
                }

                const normalizedName = normalizeName(fullName);
                if (!normalizedName) continue;

                // Add to global map
                if (!nounMap.has(normalizedName)) {
                    nounMap.set(normalizedName, {
                        name: normalizedName,
                        displayName: fullName,
                        category: categorizeNoun(fullName, text),
                        sentences: [],
                        count: 0
                    });
                }

                const entry = nounMap.get(normalizedName);
                entry.count++;
                if (!entry.sentences.includes(sentIdx)) {
                    entry.sentences.push(sentIdx);
                }

                // Add to sentence list
                if (!nounsInSentence.includes(normalizedName)) {
                    nounsInSentence.push(normalizedName);
                }

                i = j - 1;
            }
        }

        sentenceNouns.push(nounsInSentence);
    }

    // Filter and sort
    const nouns = Array.from(nounMap.values())
        .filter(n => n.count >= minOccurrences)
        .sort((a, b) => b.count - a.count);

    return {
        nouns,
        sentenceNouns,
        totalNouns: nouns.length
    };
}

module.exports = {
    extractProperNouns,
    extractFromSentences,
    CATEGORIES
};
