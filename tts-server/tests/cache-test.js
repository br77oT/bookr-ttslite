/**
 * TTS Cache Test
 *
 * Creates 10 TTS files using available voices, then retrieves them all via cache.
 * Run with: node tests/cache-test.js
 */

const http = require('http');

const BASE_URL = 'http://localhost:4006';

const testSentences = [
    "The quick brown fox jumps over the lazy dog.",
    "Hello, this is a test of the text to speech system.",
    "Technology is advancing at an incredible pace.",
    "The weather today is absolutely beautiful.",
    "Programming requires patience and practice.",
    "Music has the power to change our mood instantly.",
    "Reading books expands our knowledge and imagination.",
    "Exercise is essential for maintaining good health.",
    "Cooking at home can be both fun and economical.",
    "Travel opens our minds to new cultures and experiences."
];

let voices = [];

// Helper to make HTTP requests
function request(method, path, body = null) {
    return new Promise((resolve, reject) => {
        const url = new URL(path, BASE_URL);
        const options = {
            hostname: url.hostname,
            port: url.port,
            path: url.pathname + url.search,
            method,
            headers: {}
        };

        if (body) {
            options.headers['Content-Type'] = 'application/json';
        }

        const req = http.request(options, (res) => {
            const chunks = [];
            res.on('data', chunk => chunks.push(chunk));
            res.on('end', () => {
                const data = Buffer.concat(chunks);
                resolve({
                    status: res.statusCode,
                    headers: res.headers,
                    data,
                    json: () => JSON.parse(data.toString())
                });
            });
        });

        req.on('error', reject);

        if (body) {
            req.write(JSON.stringify(body));
        }
        req.end();
    });
}

async function getVoices() {
    const res = await request('GET', '/api/voices');
    return res.json();
}

async function generateTTS(text, voice, useCache = true) {
    const res = await request('POST', '/api/tts', {
        text,
        voice,
        speed: 1.0,
        volume: 1.0,
        useCache
    });
    return {
        status: res.status,
        cacheHit: res.headers['x-cache'] === 'HIT',
        size: res.data.length
    };
}

async function getCacheStats() {
    const res = await request('GET', '/api/cache/stats');
    return res.json();
}

async function clearCache() {
    const res = await request('DELETE', '/api/cache');
    return res.json();
}

async function runTest() {
    console.log('='.repeat(60));
    console.log('TTS Cache Test');
    console.log('='.repeat(60));

    // Get available voices
    console.log('\n1. Getting available voices...');
    voices = await getVoices();
    console.log(`   Found ${voices.length} voices: ${voices.map(v => v.id).join(', ')}`);

    if (voices.length === 0) {
        console.error('   ERROR: No voices available!');
        process.exit(1);
    }

    // Clear cache first
    console.log('\n2. Clearing cache...');
    const clearResult = await clearCache();
    console.log(`   Cleared ${clearResult.deleted} cached files`);

    // Generate 10 TTS files using rotating voices
    console.log('\n3. Generating 10 TTS files (should all be cache MISS)...');
    const generateResults = [];

    for (let i = 0; i < testSentences.length; i++) {
        const voice = voices[i % voices.length];
        const text = testSentences[i];
        const startTime = Date.now();

        const result = await generateTTS(text, voice.id);
        const elapsed = Date.now() - startTime;

        generateResults.push({
            index: i,
            voice: voice.id,
            text: text.substring(0, 40) + '...',
            cacheHit: result.cacheHit,
            size: result.size,
            time: elapsed
        });

        const status = result.cacheHit ? 'HIT ' : 'MISS';
        console.log(`   [${i + 1}/10] ${status} | ${elapsed.toString().padStart(4)}ms | ${voice.id} | "${text.substring(0, 30)}..."`);
    }

    // Check cache stats
    console.log('\n4. Checking cache stats...');
    const stats = await getCacheStats();
    console.log(`   Cache: ${stats.count} files, ${stats.totalSizeMB} MB`);

    // Verify all were cache misses
    const missCount = generateResults.filter(r => !r.cacheHit).length;
    console.log(`   Generated: ${missCount}/10 cache misses (expected: 10)`);

    // Now retrieve all 10 again (should be cache hits)
    console.log('\n5. Retrieving all 10 files again (should all be cache HIT)...');
    const retrieveResults = [];

    for (let i = 0; i < testSentences.length; i++) {
        const voice = voices[i % voices.length];
        const text = testSentences[i];
        const startTime = Date.now();

        const result = await generateTTS(text, voice.id);
        const elapsed = Date.now() - startTime;

        retrieveResults.push({
            index: i,
            cacheHit: result.cacheHit,
            time: elapsed
        });

        const status = result.cacheHit ? 'HIT ' : 'MISS';
        console.log(`   [${i + 1}/10] ${status} | ${elapsed.toString().padStart(4)}ms | ${voice.id} | "${text.substring(0, 30)}..."`);
    }

    // Summary
    console.log('\n' + '='.repeat(60));
    console.log('SUMMARY');
    console.log('='.repeat(60));

    const hitCount = retrieveResults.filter(r => r.cacheHit).length;
    const avgGenerateTime = Math.round(generateResults.reduce((a, b) => a + b.time, 0) / generateResults.length);
    const avgRetrieveTime = Math.round(retrieveResults.reduce((a, b) => a + b.time, 0) / retrieveResults.length);

    console.log(`\n   First pass (generate):  ${missCount}/10 cache misses, avg ${avgGenerateTime}ms`);
    console.log(`   Second pass (retrieve): ${hitCount}/10 cache hits, avg ${avgRetrieveTime}ms`);
    console.log(`   Speed improvement: ${(avgGenerateTime / avgRetrieveTime).toFixed(1)}x faster with cache`);

    // Final verdict
    console.log('\n' + '-'.repeat(60));
    if (missCount === 10 && hitCount === 10) {
        console.log('   TEST PASSED: Cache is working correctly!');
    } else {
        console.log('   TEST FAILED: Cache behavior unexpected');
        console.log(`   Expected: 10 misses then 10 hits`);
        console.log(`   Got: ${missCount} misses then ${hitCount} hits`);
        process.exit(1);
    }
    console.log('-'.repeat(60) + '\n');
}

// Run the test
runTest().catch(err => {
    console.error('Test error:', err.message);
    process.exit(1);
});
