// Read Later UI: Pocket-style list + a reader that speaks the article
// sentence-by-sentence through the TTSServer.
const TTS_BASE = `http://${location.hostname}:4006`;

const listView = document.getElementById('listView');
const readerView = document.getElementById('readerView');
const articleList = document.getElementById('articleList');
const tagBar = document.getElementById('tagBar');
const searchInput = document.getElementById('search');

let articles = [];
let activeTag = null;

// ---------- helpers ----------

function relTime(iso) {
    if (!iso) return null;
    const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
    if (days <= 0) return 'today';
    if (days === 1) return 'yesterday';
    if (days < 30) return days + 'd ago';
    return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function listenTime(words) {
    const mins = Math.round(words / 150); // ~150 wpm spoken
    return mins < 1 ? '<1 min' : mins + ' min';
}

async function api(path, opts) {
    const res = await fetch('/api' + path, opts);
    if (res.status === 401) { location.href = '/login'; throw new Error('Not signed in'); }
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || res.status);
    return res.json();
}

let accountIsLocal = false;
fetch('/api/auth/me').then(r => r.json()).then(({ user }) => {
    if (!user) return;
    accountIsLocal = !!user.local;
    const nameEl = document.getElementById('userName');
    if (nameEl) nameEl.textContent = user.username;
    if (user.local) {
        const btn = document.getElementById('logoutBtn');
        if (btn) { btn.textContent = 'Sign in'; btn.title = 'Sign in to an account'; }
    }
}).catch(() => {});

document.getElementById('logoutBtn')?.addEventListener('click', async () => {
    if (!accountIsLocal) {
        await fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    }
    location.href = '/login';
});

// ---------- list view ----------

async function loadList() {
    articles = await api('/articles');
    renderTagBar();
    renderList();
}

function renderTagBar() {
    const counts = {};
    for (const a of articles) for (const t of a.tags) counts[t] = (counts[t] || 0) + 1;
    tagBar.innerHTML = '';
    const tags = Object.keys(counts).sort();
    if (activeTag && !tags.includes(activeTag)) activeTag = null;
    for (const tag of tags) {
        const chip = document.createElement('button');
        chip.className = 'tag-chip' + (tag === activeTag ? ' active' : '');
        chip.innerHTML = `${tag}<span class="count">${counts[tag]}</span>`;
        chip.onclick = () => {
            activeTag = activeTag === tag ? null : tag;
            renderTagBar();
            renderList();
        };
        tagBar.appendChild(chip);
    }
}

function renderList() {
    const q = searchInput.value.trim().toLowerCase();
    const shown = articles.filter(a => {
        if (activeTag && !a.tags.includes(activeTag)) return false;
        if (!q) return true;
        return (a.title || '').toLowerCase().includes(q)
            || (a.siteName || '').toLowerCase().includes(q)
            || a.tags.some(t => t.includes(q));
    });

    articleList.innerHTML = '';
    if (shown.length === 0) {
        articleList.innerHTML = '<div class="list-empty">Nothing here yet — save a page with the extension (Alt+Shift+S)</div>';
        return;
    }

    for (const a of shown) {
        const card = document.createElement('article');
        card.className = 'article-card';

        const h2 = document.createElement('h2');
        h2.textContent = a.title;
        h2.onclick = () => openReader(a.id);

        const src = document.createElement('div');
        src.className = 'card-src';
        src.textContent = [a.siteName, a.byline, 'saved ' + relTime(a.savedAt)].filter(Boolean).join(' · ');

        const ex = document.createElement('p');
        ex.className = 'card-excerpt';
        ex.textContent = a.excerpt || '';

        const foot = document.createElement('div');
        foot.className = 'card-foot';

        for (const t of a.tags) {
            const chip = document.createElement('span');
            chip.className = 'card-tag';
            chip.textContent = t;
            chip.onclick = () => { activeTag = t; renderTagBar(); renderList(); };
            foot.appendChild(chip);
        }

        const time = document.createElement('span');
        time.textContent = listenTime(a.wordCount || 0);
        foot.appendChild(time);

        if (a.progress && a.progress.percent > 0) {
            const bar = document.createElement('span');
            bar.className = 'card-progress';
            bar.innerHTML = `<div style="width:${a.progress.percent}%"></div>`;
            foot.appendChild(bar);
            const pct = document.createElement('span');
            pct.textContent = a.progress.percent + '%';
            foot.appendChild(pct);
        }

        const actions = document.createElement('span');
        actions.className = 'card-actions';
        actions.innerHTML = `
            <button class="listen" title="Listen">▶ listen</button>
            <button class="tag" title="Edit tags">#tags</button>
            <a href="${a.url}" target="_blank" title="Open original">↗</a>
            <a href="/api/articles/${encodeURIComponent(a.id)}/raw" target="_blank" title="Raw snapshot">raw</a>
            <button class="danger del" title="Delete">✕</button>`;
        actions.querySelector('.listen').onclick = () => openReader(a.id, true);
        actions.querySelector('.tag').onclick = () => toggleTagEditor(card, a);
        actions.querySelector('.del').onclick = async () => {
            if (!confirm(`Delete "${a.title}"?`)) return;
            await api('/articles/' + encodeURIComponent(a.id), { method: 'DELETE' });
            loadList();
        };
        foot.appendChild(actions);

        card.appendChild(h2);
        card.appendChild(src);
        if (a.excerpt) card.appendChild(ex);
        card.appendChild(foot);
        articleList.appendChild(card);
    }
}

function toggleTagEditor(card, a) {
    const existing = card.querySelector('.tag-edit-input');
    if (existing) { existing.remove(); return; }
    const input = document.createElement('input');
    input.className = 'tag-edit-input';
    input.value = a.tags.join(', ');
    input.placeholder = 'comma, separated, tags — Enter to save, Esc to cancel';
    input.onkeydown = async (e) => {
        if (e.key === 'Escape') input.remove();
        if (e.key === 'Enter') {
            const tags = input.value.split(',').map(t => t.trim()).filter(Boolean);
            await api('/articles/' + encodeURIComponent(a.id), {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ tags })
            });
            loadList();
        }
    };
    card.appendChild(input);
    input.focus();
}

searchInput.addEventListener('input', renderList);

// ---------- reader / TTS ----------

const readerContent = document.getElementById('readerContent');
const readerTitle = document.getElementById('readerTitle');
const readerByline = document.getElementById('readerByline');
const progressFill = document.getElementById('readerProgressFill');
const playBtn = document.getElementById('playBtn');
const voiceSelect = document.getElementById('voiceSelect');
const speedSelect = document.getElementById('speedSelect');

let current = null;          // article meta
let sentences = [];          // span elements, in reading order
let sentenceIndex = 0;
let playing = false;
let audio = null;
let prefetched = {};         // index -> Promise<blob url>

async function loadVoices() {
    if (voiceSelect.options.length > 0) return;
    try {
        const voices = await fetch(TTS_BASE + '/api/voices').then(r => r.json());
        for (const v of voices) {
            const opt = document.createElement('option');
            opt.value = v.id;
            opt.textContent = v.name;
            voiceSelect.appendChild(opt);
        }
        const saved = localStorage.getItem('readlater-voice');
        if (saved && [...voiceSelect.options].some(o => o.value === saved)) voiceSelect.value = saved;
    } catch {
        voiceSelect.innerHTML = '<option value="">TTS server offline</option>';
    }
}

// Wrap the text of each block element in sentence spans
function sentenceize(container) {
    const blocks = container.querySelectorAll('p, li, h1, h2, h3, h4, h5, h6, blockquote, figcaption, td');
    const spans = [];
    for (const block of blocks) {
        if (block.querySelector('p, li, blockquote')) continue; // only leaf blocks
        const text = block.textContent.replace(/\s+/g, ' ').trim();
        if (!text) continue;
        const parts = text.match(/[^.!?…]+[.!?…]+["'”’)]?\s*|[^.!?…]+$/g) || [text];
        block.innerHTML = '';
        for (const part of parts) {
            if (!part.trim()) continue;
            const span = document.createElement('span');
            span.className = 's';
            span.textContent = part;
            span.addEventListener('click', () => { jumpTo(spans.indexOf(span)); });
            block.appendChild(span);
            spans.push(span);
        }
    }
    return spans;
}

async function openReader(id, autoplay = false) {
    const a = await api('/articles/' + encodeURIComponent(id));
    current = a;
    api('/articles/' + encodeURIComponent(id), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ opened: true })
    }).catch(() => {});

    readerTitle.textContent = a.title;
    readerByline.textContent = [a.siteName, a.byline].filter(Boolean).join(' · ');
    readerContent.innerHTML = a.content || '<p><em>No extracted text was saved for this page — try the raw snapshot from the list.</em></p>';
    sentences = sentenceize(readerContent);
    sentenceIndex = Math.min(a.progress ? a.progress.sentenceIndex : 0, Math.max(0, sentences.length - 1));
    prefetched = {};
    stopAudio();

    history.replaceState(null, '', '#a=' + encodeURIComponent(a.id));
    listView.classList.add('hidden');
    readerView.classList.remove('hidden');
    window.scrollTo(0, 0);
    updateProgressUI();
    await loadVoices();
    highlight(sentenceIndex, sentenceIndex > 0);
    if (autoplay) play();
}

function closeReader() {
    stopAudio();
    history.replaceState(null, '', location.pathname);
    readerView.classList.add('hidden');
    listView.classList.remove('hidden');
    loadList(); // refresh progress bars
}

function updateProgressUI() {
    const pct = sentences.length ? Math.round((sentenceIndex / sentences.length) * 100) : 0;
    progressFill.style.width = pct + '%';
}

let saveTimer = null;
function saveProgress() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
        if (!current) return;
        const percent = sentences.length ? (sentenceIndex / sentences.length) * 100 : 0;
        api('/articles/' + encodeURIComponent(current.id), {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ progress: { sentenceIndex, percent } })
        }).catch(() => {});
    }, 800);
}

function highlight(i, scroll = true) {
    sentences.forEach(s => s.classList.remove('speaking'));
    if (sentences[i]) {
        sentences[i].classList.add('speaking');
        if (scroll) sentences[i].scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
}

function fetchSentenceAudio(i) {
    if (!sentences[i]) return null;
    if (!prefetched[i]) {
        prefetched[i] = fetch(TTS_BASE + '/api/tts', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                text: sentences[i].textContent.trim(),
                voice: voiceSelect.value || undefined,
                speed: parseFloat(speedSelect.value),
                format: 'mp3'
            })
        }).then(r => {
            if (!r.ok) throw new Error('TTS failed');
            return r.blob();
        }).then(b => URL.createObjectURL(b));
    }
    return prefetched[i];
}

function stopAudio() {
    playing = false;
    playBtn.textContent = '▶';
    if (audio) { audio.pause(); audio = null; }
}

async function play() {
    if (!sentences.length || !voiceSelect.value) return;
    playing = true;
    playBtn.textContent = '⏸';
    speakCurrent();
}

async function speakCurrent() {
    if (!playing || !sentences[sentenceIndex]) { stopAudio(); return; }
    highlight(sentenceIndex);
    updateProgressUI();
    saveProgress();
    try {
        const url = await fetchSentenceAudio(sentenceIndex);
        fetchSentenceAudio(sentenceIndex + 1); // prefetch next while speaking
        if (!playing) return;
        audio = new Audio(url);
        audio.onended = () => {
            if (!playing) return;
            if (sentenceIndex < sentences.length - 1) {
                sentenceIndex++;
                speakCurrent();
            } else {
                sentenceIndex = 0;
                stopAudio();
                updateProgressUI();
                saveProgress();
            }
        };
        audio.onerror = () => stopAudio();
        await audio.play();
    } catch (e) {
        console.error('TTS error:', e);
        stopAudio();
    }
}

function jumpTo(i) {
    if (i < 0 || i >= sentences.length) return;
    sentenceIndex = i;
    if (audio) { audio.pause(); audio = null; }
    if (playing) speakCurrent();
    else { highlight(i); updateProgressUI(); saveProgress(); }
}

playBtn.onclick = () => { playing ? stopAudio() : play(); };
document.getElementById('prevBtn').onclick = () => jumpTo(sentenceIndex - 1);
document.getElementById('nextBtn').onclick = () => jumpTo(sentenceIndex + 1);
document.getElementById('backBtn').onclick = closeReader;
voiceSelect.onchange = () => {
    localStorage.setItem('readlater-voice', voiceSelect.value);
    prefetched = {}; // cached audio is voice-specific
    if (audio) { audio.pause(); audio = null; }
    if (playing) speakCurrent();
};
speedSelect.onchange = () => {
    prefetched = {};
    if (audio) { audio.pause(); audio = null; }
    if (playing) speakCurrent();
};
document.addEventListener('keydown', (e) => {
    if (readerView.classList.contains('hidden')) return;
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
    if (e.code === 'Space') { e.preventDefault(); playing ? stopAudio() : play(); }
    if (e.key === 'ArrowLeft') jumpTo(sentenceIndex - 1);
    if (e.key === 'ArrowRight') jumpTo(sentenceIndex + 1);
    if (e.key === 'Escape') closeReader();
});

loadList();

// Deep link: /#a=<id> opens that article directly
const deepLink = location.hash.match(/^#a=(.+)$/);
if (deepLink) openReader(decodeURIComponent(deepLink[1]));
