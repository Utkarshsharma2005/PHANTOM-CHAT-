import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { AppProviders } from '@/components/providers/AppProviders';
import '@/index.css';

// The proxy attaches a per-response CSP nonce to Next's bootstrap scripts.
// Dynamic rendering is required for Next.js to include that nonce in the HTML.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
    title: 'Phantom — private rooms',
    description: 'Invite-only, time-limited chat rooms with message encryption in your browser.',
    robots: { index: true, follow: true },
};

export const viewport: Viewport = {
    themeColor: '#0A0A0B',
    colorScheme: 'dark',
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
    return (
        <html lang="en">
            <body>
                <AppProviders>{children}</AppProviders>
            </body>
        </html>
    );
}
