import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AuthApi, type LocalSignInInfo } from '../lib/apiPages';
import { lib } from '../lib/config';
import { usePageClass } from '../hooks/usePageClass';

// Sign-in page. Port of public/login.html. Talks to the /api/auth/* routes
// that utils/auth.js mounts on the library backend.
//
// Every successful sign-in leaves the page with a full `location.href`
// navigation rather than a router push: the backend has just set the bkr_uid
// cookie, and src/lib/storage.ts reads that cookie once at module load to
// pick the per-account localStorage prefix — only a reload makes the new
// account's positions, settings and theme take effect.

type Mode = 'login' | 'register';

/** Where to go after sign-in: ?next=/path, single leading slash only (so "//evil.com" is never an open redirect). */
function nextTarget(): string {
    const next = new URLSearchParams(location.search).get('next');
    return next && /^\/[^/\\]/.test(next) ? next : '/';
}

export default function LoginPage() {
    usePageClass('login');
    const [mode, setMode] = useState<Mode>('login');
    const [username, setUsername] = useState('');
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);

    // The one-click Local account, offered on this machine and its network
    const [local, setLocal] = useState<LocalSignInInfo | null>(null);
    const [pinOpen, setPinOpen] = useState(false);
    const [pin, setPin] = useState('');
    const [localBusy, setLocalBusy] = useState(false);
    const pinRef = useRef<HTMLInputElement>(null);
    const userRef = useRef<HTMLInputElement>(null);

    useEffect(() => {
        document.title = 'Sign in - Bkr2';
        userRef.current?.focus();
        AuthApi.local()
            .then((info) => {
                if (info.available) setLocal(info);
            })
            .catch(() => {});
    }, []);

    useEffect(() => {
        if (pinOpen) pinRef.current?.focus();
    }, [pinOpen]);

    const switchMode = (m: Mode) => {
        setMode(m);
        setError('');
    };

    const goNext = () => {
        location.href = nextTarget();
    };

    const submit = async (e: FormEvent) => {
        e.preventDefault();
        setError('');
        setBusy(true);
        try {
            if (mode === 'login') await AuthApi.login(username, email, password);
            else await AuthApi.register(username, email, password);
            goNext();
        } catch (err) {
            setError((err as Error).message || 'Something went wrong');
            setBusy(false);
        }
    };

    // Without a PIN the button signs in directly; with one it opens the keypad
    // field first, so the shortcut still takes a single tap to reach.
    const localClick = () => {
        if (!local?.pinRequired) return void localSignIn();
        setPinOpen(true);
    };

    const localSignIn = async () => {
        setError('');
        setLocalBusy(true);
        try {
            await AuthApi.localSignIn(pin);
            goNext();
        } catch (err) {
            setError((err as Error).message || 'Something went wrong');
            setPin('');
            pinRef.current?.focus();
        } finally {
            setLocalBusy(false);
        }
    };

    return (
        <form className="card" id="form" onSubmit={submit}>
            <div className="logo">
                <svg className="logo-mark" viewBox="0 0 64 64" aria-hidden="true">
                    <g transform="translate(-4 -1)">
                        <path fill="currentColor" d="M25.5 23.2 C19.5 20 13 20.3 9 22.7 L9 40.3 C13 38 19.5 38.3 25.5 41.8 Z" />
                        <path fill="currentColor" d="M27.5 23.2 C33.5 20 40 20.3 44 22.7 L44 40.3 C40 38 33.5 38.3 27.5 41.8 Z" />
                        <path fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" d="M48.7 26.3 A8 8 0 0 1 48.7 37.7" />
                        <path fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" d="M51.5 23.5 A12 12 0 0 1 51.5 40.5" />
                    </g>
                </svg>
            </div>
            <h1 id="heading">{mode === 'login' ? 'Sign in to Bkr2' : 'Create your account'}</h1>
            <label htmlFor="username">{mode === 'login' ? 'Username or email' : 'Username'}</label>
            <input id="username" ref={userRef} autoComplete="username" autoFocus value={username} onChange={(e) => setUsername(e.target.value)} />
            <div id="emailRow" className={mode === 'register' ? '' : 'hidden'}>
                <label htmlFor="email">Email</label>
                <input id="email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
            <label htmlFor="password">Password</label>
            <input
                id="password"
                type="password"
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
            />
            <button id="submitBtn" type="submit" disabled={busy}>
                {mode === 'login' ? 'Sign in' : 'Create account'}
            </button>
            <div id="error">{error}</div>
            <div className="or">
                <span>or</span>
            </div>
            <div id="localBlock" className={local ? '' : 'hidden'}>
                <button type="button" className={`demo-btn${pinOpen ? ' hidden' : ''}`} id="localBtn" disabled={localBusy} onClick={localClick}>
                    Continue as {local?.user.username || 'Local'} →
                </button>
                <div id="localPinRow" className={pinOpen ? '' : 'hidden'}>
                    <label htmlFor="localPin">Network PIN</label>
                    <input
                        id="localPin"
                        ref={pinRef}
                        inputMode="numeric"
                        pattern="[0-9]*"
                        maxLength={8}
                        autoComplete="off"
                        placeholder="••••"
                        value={pin}
                        onChange={(e) => setPin(e.target.value)}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                                e.preventDefault();
                                void localSignIn();
                            }
                        }}
                    />
                    <button type="button" className="demo-btn pin-go" id="localPinBtn" disabled={localBusy} onClick={() => void localSignIn()}>
                        Continue →
                    </button>
                </div>
                <p className="demo-note" id="localNote">
                    {local?.pinRequired ? 'On this network — enter the shared PIN.' : 'No password needed on this network.'}
                </p>
            </div>
            {/* /demo is a backend route: it creates the demo session and redirects, so it stays a plain link */}
            <a className="demo-btn" href={lib('/demo')}>
                Try the demo →
            </a>
            <p className="demo-note">A few sample books, nothing to sign up for.</p>
            <div className={`swap${mode === 'login' ? '' : ' hidden'}`} id="swapToRegister">
                New here? <a onClick={() => switchMode('register')}>Create an account</a>
            </div>
            <div className={`swap${mode === 'register' ? '' : ' hidden'}`} id="swapToLogin">
                Have an account? <a onClick={() => switchMode('login')}>Sign in</a>
            </div>
        </form>
    );
}
