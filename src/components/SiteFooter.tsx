import { ArrowUpRight } from 'lucide-react';

export function SiteFooter() {
    return (
        <footer className="site-footer">
            <a className="brand-lockup site-footer-brand" href="/" aria-label="Phantom home">
                <span className="brand-symbol" aria-hidden="true">S</span>
                <span>phantom<span className="brand-period">.</span></span>
            </a>
            <p>Private rooms. No account required.</p>
            <nav aria-label="Footer navigation">
                <a href="/privacy">Privacy <ArrowUpRight size={14} /></a>
                <a href="/#how-it-works">How it works</a>
                <a href="/#start">Create or join</a>
            </nav>
        </footer>
    );
}
