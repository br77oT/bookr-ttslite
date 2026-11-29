/**
 * Deploy a built export to a remote target.
 *
 * Credentials are passed per call and never persisted — they live only for the
 * duration of the child process. The *reader* of a published book needs no
 * login; only the person publishing supplies credentials here.
 *
 *  - GitHub: pushes the export to a repo and enables GitHub Pages, so the book
 *    is served at https://<user>.github.io/<repo>/. Needs a personal access
 *    token with "repo" scope (classic) or contents+pages+administration
 *    (fine-grained). Password-protected exports still decrypt on Pages because
 *    Pages is https.
 *  - VPS: rsync over SSH to a host:path the user controls, using their existing
 *    SSH key (no password prompt). They point a web server at that path.
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

function run(cmd, args, opts = {}) {
    return execFileSync(cmd, args, {
        encoding: 'utf-8',
        stdio: ['ignore', 'pipe', 'pipe'],
        ...opts
    });
}

async function ghApi(token, method, url, body) {
    const res = await fetch(`https://api.github.com${url}`, {
        method,
        headers: {
            'Authorization': `Bearer ${token}`,
            'Accept': 'application/vnd.github+json',
            'X-GitHub-Api-Version': '2022-11-28',
            'User-Agent': 'bkr2-book-share',
            ...(body ? { 'Content-Type': 'application/json' } : {})
        },
        body: body ? JSON.stringify(body) : undefined
    });
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* non-JSON error */ }
    return { ok: res.ok, status: res.status, json, text };
}

/**
 * @param {Object} opts
 * @param {string} opts.dir    - built export directory
 * @param {string} opts.token  - GitHub personal access token
 * @param {string} opts.repo   - repository name to create/use
 * @param {boolean} [opts.privateRepo=false]
 * @returns {Object} { pagesUrl, repoUrl }
 */
async function deployToGitHub({ dir, token, repo, privateRepo = false }) {
    if (!token) throw new Error('A GitHub token is required');
    if (!/^[\w.-]{1,100}$/.test(repo || '')) {
        throw new Error('Repository name may only contain letters, numbers, dot, dash, underscore');
    }

    // Who the token belongs to
    const me = await ghApi(token, 'GET', '/user');
    if (!me.ok) {
        throw new Error(me.status === 401
            ? 'GitHub rejected the token (check it has "repo" scope)'
            : `GitHub /user failed (${me.status})`);
    }
    const owner = me.json.login;

    // Create the repo, tolerating "already exists"
    const created = await ghApi(token, 'POST', '/user/repos', {
        name: repo,
        private: !!privateRepo,
        auto_init: false,
        description: 'Shared book (Bkr2 standalone reader)'
    });
    if (!created.ok && created.status !== 422) {
        const msg = created.json?.message || created.text || created.status;
        throw new Error(`Could not create the repo: ${msg}`);
    }

    // Push the export as a fresh single-commit history on main
    const remote = `https://${owner}:${token}@github.com/${owner}/${repo}.git`;
    const git = (...args) => run('git', args, { cwd: dir });
    const gitClean = () => { try { fs.rmSync(path.join(dir, '.git'), { recursive: true, force: true }); } catch {} };
    try {
        gitClean();
        git('init', '-q');
        git('checkout', '-q', '-B', 'main');
        // A .nojekyll file stops Pages' Jekyll step from dropping files that
        // start with an underscore and skips an unnecessary build.
        fs.writeFileSync(path.join(dir, '.nojekyll'), '');
        git('add', '-A');
        run('git', ['-c', 'user.email=book@bkr2.local', '-c', 'user.name=Bkr2',
            'commit', '-q', '-m', 'Publish book'], { cwd: dir });
        git('push', '-q', '--force', remote, 'main');
    } catch (err) {
        gitClean();
        // Never surface the token if git echoed the remote URL in its error
        throw new Error(scrub(err.message || String(err), token));
    }
    gitClean();

    // Turn on Pages from main / root. 409 = already enabled.
    const pages = await ghApi(token, 'POST', `/repos/${owner}/${repo}/pages`, {
        source: { branch: 'main', path: '/' }
    });
    if (!pages.ok && pages.status !== 409) {
        // Non-fatal: the push succeeded, Pages can be turned on by hand
        console.warn('Enable Pages failed:', pages.status, pages.json?.message);
    }

    return {
        repoUrl: `https://github.com/${owner}/${repo}`,
        pagesUrl: `https://${owner}.github.io/${repo}/`
    };
}

/**
 * @param {Object} opts
 * @param {string} opts.dir    - built export directory
 * @param {string} opts.host   - ssh host (optionally user@host)
 * @param {string} opts.user   - ssh user (if not baked into host)
 * @param {string} opts.remotePath - directory on the server to sync into
 * @param {number} [opts.port=22]
 * @param {string} [opts.baseUrl] - public URL that maps to remotePath, for the result link
 * @returns {Object} { target, url }
 */
function deployToVps({ dir, host, user, remotePath, port = 22, baseUrl = '' }) {
    if (!host) throw new Error('A server host is required');
    if (!remotePath) throw new Error('A destination path on the server is required');
    if (/[;&|`$(){}<>\\]/.test(host + user + remotePath)) {
        throw new Error('Host, user and path may not contain shell metacharacters');
    }

    const dest = user ? `${user}@${host}` : host;
    const sshArgs = [
        '-p', String(port),
        '-o', 'BatchMode=yes',            // fail rather than prompt for a password
        '-o', 'StrictHostKeyChecking=accept-new',
        '-o', 'ConnectTimeout=12'
    ];

    // Make sure the target directory exists, then mirror the export into it.
    // A trailing slash on the source copies the contents, not the folder.
    try {
        run('ssh', [...sshArgs, dest, `mkdir -p ${shellQuote(remotePath)}`]);
        run('rsync', [
            '-az', '--delete',
            '-e', `ssh ${sshArgs.join(' ')}`,
            dir.replace(/\/?$/, '/'),
            `${dest}:${remotePath.replace(/\/?$/, '/')}`
        ]);
    } catch (err) {
        throw new Error(vpsError(err));
    }

    return {
        target: `${dest}:${remotePath}`,
        url: baseUrl ? baseUrl.replace(/\/?$/, '/') : ''
    };
}

function shellQuote(s) {
    return `'${String(s).replace(/'/g, `'\\''`)}'`;
}

function scrub(msg, secret) {
    return secret ? msg.split(secret).join('***') : msg;
}

function vpsError(err) {
    const out = `${err.stderr || ''}${err.message || ''}`;
    if (/Permission denied|publickey/i.test(out)) {
        return 'SSH refused the connection — the server must accept your SSH key (no password prompt).';
    }
    if (/Could not resolve|Connection timed out|Connection refused/i.test(out)) {
        return 'Could not reach the server (check host and port).';
    }
    if (/rsync: not found|command not found/i.test(out)) {
        return 'rsync is not installed on the server.';
    }
    return out.trim().split('\n').slice(-3).join(' ') || 'Deploy failed';
}

module.exports = { deployToGitHub, deployToVps };
