import { Link } from 'react-router-dom';

export default function NotFoundPage() {
    return (
        <div className="container">
            <header className="header">
                <h1>Not found</h1>
                <p className="tagline">That page isn&rsquo;t part of this app.</p>
            </header>
            <p className="empty-message">
                <Link to="/">Go home</Link> or open <Link to="/library">your library</Link>.
            </p>
        </div>
    );
}
