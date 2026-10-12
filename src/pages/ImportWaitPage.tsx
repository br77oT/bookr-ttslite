import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { FilesApi, JobsApi } from '../lib/apiPages';
import { usePageClass } from '../hooks/usePageClass';

/**
 * Opened as a background tab by Ctrl+Alt+click on the browse page (and by
 * double-clicking a file on the Arrange board). Starts (or joins) the import
 * of ?path= and moves itself to the reader as soon as the job exposes a
 * readable book — before the tail of the conversion finishes.
 */
export default function ImportWaitPage() {
    usePageClass('import-wait');
    const [params] = useSearchParams();
    const navigate = useNavigate();
    const path = params.get('path') || '';
    const name = path ? path.split('/').pop() || '' : '';
    const [step, setStep] = useState('');
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        document.title = name ? `Importing ${name}…` : 'Importing…';
    }, [name]);

    useEffect(() => {
        let alive = true;
        const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
        const go = (book: { id: string; slug?: string }) => navigate(`/reader/${book.slug || encodeURIComponent(book.id)}`, { replace: true });

        async function follow(jobId: string) {
            for (;;) {
                if (!alive) return;
                const job = await JobsApi.get(jobId);
                if (job.book) return go(job.book);
                if (job.status === 'failed' || job.status === 'timeout' || job.status === 'cancelled') {
                    throw new Error(job.error || job.status);
                }
                setStep(
                    job.status === 'queued'
                        ? job.queuePosition && job.queuePosition > 1
                            ? `Queued (#${job.queuePosition})`
                            : 'Queued…'
                        : job.step || 'Converting…',
                );
                await sleep(1500);
            }
        }

        (async () => {
            if (!path) {
                setError('no file given');
                return;
            }
            try {
                const data = await FilesApi.importPath(path);
                if (data.jobId) return await follow(data.jobId);
                if (data.book) return go(data.book); // already in the library
                throw new Error('unexpected server reply');
            } catch (err) {
                if (alive) setError((err as Error).message);
            }
        })();
        return () => {
            alive = false;
        };
    }, [path, navigate]);

    useEffect(() => {
        if (error) document.title = 'Import failed';
    }, [error]);

    return (
        <div>
            {error ? (
                <div id="main" className="err">
                    Import failed: {error}
                </div>
            ) : (
                <div id="main">
                    <span className="spinner" />
                    Importing <b id="name">{name}</b>…
                </div>
            )}
            <div id="step" className="step">
                {error ? '' : step}
            </div>
        </div>
    );
}
