#!/usr/bin/env node

/**
 * Fixture-based speaker-attribution test.
 *
 * For each fixtures/<name>.expected.json, loads the matching examples/<file>,
 * runs dialogueProcessor.processHTML(), and asserts that the hand-labeled
 * speakers are detected.
 *
 * Assertion tiers:
 *   - Top-level fields (narrator, isFirstPerson, mustDetectSpeakers,
 *     maxUnknownRatio, minTotalQuotes, spotChecks) are HARD assertions.
 *     A failure here fails the suite (exit 1) — this is the regression guard.
 *   - `knownIssues` encodes the TRUE-but-currently-wrong behavior. Each is an
 *     XFAIL: expected to fail today, so it does NOT fail the suite. If a known
 *     issue unexpectedly PASSES, the runner flags it as UPASS so you can
 *     promote it out of knownIssues.
 *
 * Run: node public/tests/dialogueTagging/verify-speakers.js
 *   or: npm run test:speakers   (from pojo/)
 */

const fs = require('fs');
const path = require('path');
const dialogueProcessor = require('../../utils/post-processing/dialogueProcessor');

const FIXTURES_DIR = path.join(__dirname, 'fixtures');
const EXAMPLES_DIR = path.join(__dirname, 'examples');

const C = {
  reset: '\x1b[0m', red: '\x1b[31m', green: '\x1b[32m',
  yellow: '\x1b[33m', cyan: '\x1b[36m', dim: '\x1b[2m', bold: '\x1b[1m'
};

let hardPass = 0, hardFail = 0, xfail = 0, upass = 0;
const failures = [];
const unexpectedPasses = [];

/** Build a map of speaker -> number of quotes attributed. */
function speakerCounts(dialogueData) {
  const counts = {};
  for (const q of dialogueData.quotes || []) {
    counts[q.speaker] = (counts[q.speaker] || 0) + 1;
  }
  return counts;
}

/** Find the speaker of the first quote whose text includes `sub`. */
function speakerOfQuoteIncluding(dialogueData, sub) {
  const q = (dialogueData.quotes || []).find(q => q.quote.includes(sub));
  return q ? q.speaker : undefined;
}

/** Record a hard assertion result. */
function hard(ok, label, detail) {
  if (ok) {
    hardPass++;
    console.log(`    ${C.green}PASS${C.reset} ${label}`);
  } else {
    hardFail++;
    failures.push(`${label}${detail ? ' — ' + detail : ''}`);
    console.log(`    ${C.red}FAIL${C.reset} ${label}${detail ? C.dim + '  (' + detail + ')' + C.reset : ''}`);
  }
}

/** Record an xfail assertion: expected to currently fail. */
function known(ok, label, detail) {
  if (ok) {
    // The processor now does the right thing — time to promote this.
    upass++;
    unexpectedPasses.push(label);
    console.log(`    ${C.yellow}UPASS${C.reset} ${label} ${C.yellow}(known issue now PASSES — promote it out of knownIssues)${C.reset}`);
  } else {
    xfail++;
    console.log(`    ${C.dim}xfail ${label}${detail ? '  (' + detail + ')' : ''}${C.reset}`);
  }
}

function runFixture(fixturePath) {
  const expected = JSON.parse(fs.readFileSync(fixturePath, 'utf-8'));
  const htmlPath = path.join(EXAMPLES_DIR, expected.file);

  console.log(`\n${C.bold}${C.cyan}▶ ${expected.file}${C.reset}`);
  if (expected.description) console.log(`  ${C.dim}${expected.description}${C.reset}`);

  if (!fs.existsSync(htmlPath)) {
    hard(false, `example file exists: ${expected.file}`, 'missing input HTML');
    return;
  }

  const html = fs.readFileSync(htmlPath, 'utf-8');
  const { dialogueData } = dialogueProcessor.processHTML(html);
  const counts = speakerCounts(dialogueData);
  const detected = new Set(Object.keys(counts));
  const characters = dialogueData.characters || {};
  const total = (dialogueData.quotes || []).length;

  console.log(`  ${C.dim}detected speakers: ${JSON.stringify(counts)}${C.reset}`);

  // --- HARD assertions ---
  if ('narrator' in expected) {
    hard(dialogueData.narrator === expected.narrator,
      `narrator === ${JSON.stringify(expected.narrator)}`,
      `got ${JSON.stringify(dialogueData.narrator)}`);
  }
  if ('isFirstPerson' in expected) {
    hard(dialogueData.isFirstPerson === expected.isFirstPerson,
      `isFirstPerson === ${expected.isFirstPerson}`,
      `got ${dialogueData.isFirstPerson}`);
  }
  if ('minTotalQuotes' in expected) {
    hard(total >= expected.minTotalQuotes,
      `totalQuotes >= ${expected.minTotalQuotes}`, `got ${total}`);
  }
  for (const spk of expected.mustDetectSpeakers || []) {
    hard(detected.has(spk), `detects speaker "${spk}"`,
      `not among ${JSON.stringify([...detected])}`);
  }
  for (const name of expected.forbiddenCharacters || []) {
    hard(!(name in characters) && !detected.has(name),
      `"${name}" is NOT a character (false positive)`,
      `present in ${JSON.stringify(characters)}`);
  }
  if ('maxUnknownRatio' in expected && total > 0) {
    const unknown = counts['Unknown'] || 0;
    const ratio = unknown / total;
    hard(ratio <= expected.maxUnknownRatio + 1e-9,
      `unknown ratio <= ${expected.maxUnknownRatio}`,
      `got ${(ratio * 100).toFixed(1)}% (${unknown}/${total})`);
  }
  for (const sc of expected.spotChecks || []) {
    const got = speakerOfQuoteIncluding(dialogueData, sc.quoteIncludes);
    hard(got === sc.speaker,
      `quote "${sc.quoteIncludes}" -> ${sc.speaker}`, `got ${JSON.stringify(got)}`);
  }

  // --- XFAIL assertions (known issues) ---
  const ki = expected.knownIssues;
  if (ki) {
    console.log(`  ${C.dim}known issues (expected to fail today):${C.reset}`);
    for (const name of ki.forbiddenCharacters || []) {
      // Passes when the false-positive character is NOT present.
      known(!(name in characters) && !detected.has(name),
        `"${name}" is NOT a character (false positive)`,
        `still present in ${JSON.stringify(characters)}`);
    }
    for (const spk of ki.shouldDetectSpeakers || []) {
      known(detected.has(spk), `detects speaker "${spk}"`, 'still missing');
    }
    for (const sc of ki.spotChecks || []) {
      const got = speakerOfQuoteIncluding(dialogueData, sc.quoteIncludes);
      known(got === sc.speaker,
        `quote "${sc.quoteIncludes}" -> ${sc.speaker}`,
        `got ${JSON.stringify(got)}`);
    }
  }
}

function main() {
  if (!fs.existsSync(FIXTURES_DIR)) {
    console.error(`No fixtures dir at ${FIXTURES_DIR}`);
    process.exit(1);
  }
  const fixtures = fs.readdirSync(FIXTURES_DIR)
    .filter(f => f.endsWith('.expected.json'))
    .sort();

  console.log(`${C.bold}Speaker attribution — fixture tests${C.reset}`);
  console.log(`${C.dim}${fixtures.length} fixture(s)${C.reset}`);

  for (const f of fixtures) runFixture(path.join(FIXTURES_DIR, f));

  console.log(`\n${C.bold}─── Summary ───${C.reset}`);
  console.log(`  hard:  ${C.green}${hardPass} pass${C.reset}, ${hardFail ? C.red : C.dim}${hardFail} fail${C.reset}`);
  console.log(`  known: ${C.dim}${xfail} xfail${C.reset}${upass ? `, ${C.yellow}${upass} now passing${C.reset}` : ''}`);

  if (unexpectedPasses.length) {
    console.log(`\n${C.yellow}Known issues that now PASS (promote these to hard assertions):${C.reset}`);
    unexpectedPasses.forEach(l => console.log(`  - ${l}`));
  }
  if (failures.length) {
    console.log(`\n${C.red}Hard failures:${C.reset}`);
    failures.forEach(l => console.log(`  - ${l}`));
    process.exit(1);
  }
  console.log(`\n${C.green}All hard assertions passed.${C.reset}`);
  process.exit(0);
}

main();
