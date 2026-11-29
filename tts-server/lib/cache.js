/**
 * Audio file caching functions
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

let cacheDir = null;

/**
 * Initialize cache module with config
 * @param {string} dir - Path to cache directory
 */
function init(dir) {
    cacheDir = dir;
    // Ensure cache directory exists
    if (!fs.existsSync(cacheDir)) {
        fs.mkdirSync(cacheDir, { recursive: true });
    }
}

/**
 * Generate cache key from TTS parameters
 * @param {string} text - Text content
 * @param {string} voice - Voice ID
 * @param {number} speed - Speech speed
 * @param {number} volume - Volume level
 * @param {string} format - Output format (wav/mp3)
 * @param {string} effects - Effects preset name
 * @returns {string} MD5 hash cache key
 */
function getCacheKey(text, voice, speed, volume, format = 'wav', effects = 'none', smooth = false) {
    // `smooth` distinguishes model-native speed from the ffmpeg split-speed
    // render at the same requested speed, so the two never share a cache entry.
    const data = JSON.stringify({ text, voice, speed, volume, format, effects, smooth: !!smooth });
    return crypto.createHash('md5').update(data).digest('hex');
}

/**
 * Get full path for a cached file
 * @param {string} cacheKey - Cache key
 * @param {string} format - File format (wav/mp3)
 * @returns {string} Full file path
 */
function getCachePath(cacheKey, format = 'wav') {
    return path.join(cacheDir, `${cacheKey}.${format}`);
}

/**
 * Check if a cached file exists
 * @param {string} cacheKey - Cache key
 * @param {string} format - File format (wav/mp3)
 * @returns {boolean}
 */
function isCached(cacheKey, format = 'wav') {
    return fs.existsSync(getCachePath(cacheKey, format));
}

/**
 * Read a cached file
 * @param {string} cacheKey - Cache key
 * @param {string} format - File format (wav/mp3)
 * @returns {Buffer|null} File buffer or null if not found
 */
function readCache(cacheKey, format = 'wav') {
    const cachePath = getCachePath(cacheKey, format);
    if (fs.existsSync(cachePath)) {
        return fs.readFileSync(cachePath);
    }
    return null;
}

/**
 * Write data to cache
 * @param {string} cacheKey - Cache key
 * @param {Buffer} data - Audio data
 * @param {string} format - File format (wav/mp3)
 */
function writeCache(cacheKey, data, format = 'wav') {
    const cachePath = getCachePath(cacheKey, format);
    fs.writeFileSync(cachePath, data);
}

/**
 * Get cache statistics
 * @returns {{count: number, wavCount: number, mp3Count: number, totalSize: number, totalSizeMB: string}}
 */
function getStats() {
    const files = fs.readdirSync(cacheDir).filter(f => f.endsWith('.wav') || f.endsWith('.mp3'));
    let totalSize = 0;
    let wavCount = 0;
    let mp3Count = 0;

    for (const file of files) {
        const stats = fs.statSync(path.join(cacheDir, file));
        totalSize += stats.size;
        if (file.endsWith('.wav')) wavCount++;
        if (file.endsWith('.mp3')) mp3Count++;
    }

    return {
        count: files.length,
        wavCount,
        mp3Count,
        totalSize,
        totalSizeMB: (totalSize / 1024 / 1024).toFixed(2)
    };
}

/**
 * Clear all cached files
 * @returns {number} Number of files deleted
 */
function clearAll() {
    const files = fs.readdirSync(cacheDir).filter(f => f.endsWith('.wav') || f.endsWith('.mp3'));
    for (const file of files) {
        fs.unlinkSync(path.join(cacheDir, file));
    }
    return files.length;
}

/**
 * Get cache directory path
 * @returns {string}
 */
function getCacheDir() {
    return cacheDir;
}

module.exports = {
    init,
    getCacheKey,
    getCachePath,
    isCached,
    readCache,
    writeCache,
    getStats,
    clearAll,
    getCacheDir
};
