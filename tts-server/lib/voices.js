/**
 * Voice management functions
 */

const fs = require('fs');
const path = require('path');

let voicesDir = null;
let configDefaultVoice = null;

// Known voice genders - based on Piper voice dataset information
const VOICE_GENDERS = {
    // Female voices
    'lessac': 'female',
    'amy': 'female',
    'alba': 'female',
    'cori': 'female',
    'jenny': 'female',
    'jenny_dioco': 'female',
    'semaine': 'female',
    'southern_english_female': 'female',
    'libritts': 'female',
    'libritts_r': 'female',
    'ljspeech': 'female',
    'kathleen': 'female',
    'kristin': 'female',

    // Male voices
    'alan': 'male',
    'joe': 'male',
    'ryan': 'male',
    'kusal': 'male',
    'aru': 'male',
    'northern_english_male': 'male',
    'danny': 'male',
    'elliot': 'male',
    'bryce': 'male',
    'norman': 'male',
    'tom': 'male'
};

/**
 * Infer gender from voice name
 * @param {string} voiceName - Voice name/id
 * @returns {string} 'male', 'female', or 'unknown'
 */
function inferGender(voiceName) {
    const nameLower = voiceName.toLowerCase();

    // Check for explicit gender in name
    if (nameLower.includes('female') || nameLower.includes('_f_')) {
        return 'female';
    }
    if (nameLower.includes('male') || nameLower.includes('_m_')) {
        return 'male';
    }

    // Check known voice names
    for (const [key, gender] of Object.entries(VOICE_GENDERS)) {
        if (nameLower.includes(key)) {
            return gender;
        }
    }

    return 'unknown';
}

/**
 * Parse language info from voice name
 * @param {string} voiceName - Voice name like "en_US-joe-medium"
 * @returns {Object} Language info
 */
function parseVoiceInfo(voiceName) {
    const parts = voiceName.split('-');
    const langPart = parts[0] || '';
    const [lang, region] = langPart.split('_');
    const speakerName = parts[1] || voiceName;
    const quality = parts[2] || 'medium';

    return {
        language: lang || 'en',
        region: region || '',
        speaker: speakerName,
        quality: quality
    };
}

/**
 * Initialize voices module with config
 * @param {string} dir - Path to voices directory
 */
function init(dir, defaultVoice) {
    voicesDir = dir;
    configDefaultVoice = defaultVoice || null;
}

/**
 * Get list of available Piper voices
 * @returns {Array<{id: string, name: string, path: string, gender: string, language: string, quality: string}>}
 */
function getAvailableVoices() {
    const voices = [];
    if (voicesDir && fs.existsSync(voicesDir)) {
        const files = fs.readdirSync(voicesDir);
        for (const file of files) {
            if (file.endsWith('.onnx')) {
                const name = file.replace('.onnx', '');
                const info = parseVoiceInfo(name);
                const gender = inferGender(name);

                voices.push({
                    id: name,
                    name: name,
                    path: path.join(voicesDir, file),
                    gender: gender,
                    language: info.language,
                    region: info.region,
                    speaker: info.speaker,
                    quality: info.quality
                });
            }
        }
    }

    // Sort by gender then name for easier selection
    voices.sort((a, b) => {
        if (a.gender !== b.gender) {
            // female first, then male, then unknown
            const order = { female: 0, male: 1, unknown: 2 };
            return (order[a.gender] || 2) - (order[b.gender] || 2);
        }
        return a.name.localeCompare(b.name);
    });

    return voices;
}

/**
 * Get a specific voice by ID
 * @param {string} voiceId - Voice ID
 * @returns {Object|null} Voice object or null if not found
 */
function getVoice(voiceId) {
    const voices = getAvailableVoices();
    return voices.find(v => v.id === voiceId) || null;
}

/**
 * Get default voice (first available)
 * @returns {Object|null} Voice object or null if none available
 */
function getDefaultVoice() {
    const voices = getAvailableVoices();
    if (configDefaultVoice) {
        const match = voices.find(v => v.id === configDefaultVoice);
        if (match) return match;
    }
    return voices[0] || null;
}

module.exports = {
    init,
    getAvailableVoices,
    getVoice,
    getDefaultVoice
};
