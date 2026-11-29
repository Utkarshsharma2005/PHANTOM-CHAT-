import Link from 'next/link';

export default function NotFound() {
    return (
        <main className="not-found-page">
            <span className="brand-symbol" aria-hidden="true">S</span>
            <span className="small-label">Error 404</span>
            <h1>This room does not exist.</h1>
            <p>The link may be incomplete, expired, or mistyped.</p>
            <Link href="/" className="primary-button">Return home</Link>
        </main>
    );
}
