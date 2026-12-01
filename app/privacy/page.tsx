import type { Metadata } from 'next';
import { ArrowLeft, LockKeyhole } from 'lucide-react';
import { SiteFooter } from '@/components/SiteFooter';

export const metadata: Metadata = {
    title: 'Privacy — Phantom Chat',
    description: 'What Phantom Chat processes, where active room data lives, and what its privacy protections do and do not guarantee.',
};

export default function PrivacyPage() {
    return (
        <main className="privacy-page">
            <header className="landing-nav privacy-nav">
                <a className="brand-lockup" href="/" aria-label="Phantom home">
                    <span className="brand-symbol" aria-hidden="true">S</span>
                    <span>phantom<span className="brand-period">.</span></span>
                </a>
                <nav className="landing-links" aria-label="Main navigation">
                    <a href="/#how-it-works">How it works</a>
                    <a href="/#start">Create or join</a>
                </nav>
                <a className="nav-cta" href="/#start">Start a room</a>
            </header>

            <article className="privacy-content">
                <span className="privacy-eyebrow">Privacy overview · Updated 30 November 2026</span>
                <h1>Privacy, with the details included.</h1>
                <p className="privacy-lede">
                    Phantom Chat does not ask you to create an account. It encrypts message and file contents in your browser, while processing limited room and connection data to make an active conversation work.
                </p>

                <div className="privacy-notice">
                    <LockKeyhole size={18} aria-hidden="true" />
                    <span>This page describes the current application behavior. Room data is temporarily stored while a room is active; “nothing is ever stored” would not accurately describe the system.</span>
                </div>

                <div className="privacy-contents">
                    <section id="data">
                        <h2>What the app processes</h2>
                        <p>When you create or join a room, Phantom processes the display name you choose, the room name, room expiry time, a verifier for the separate join code, and temporary access capabilities. Names are not verified identities.</p>
                        <p>Message and shared-file contents are encrypted in your browser before upload. The relay handles encrypted envelopes and file ciphertext, but it can still observe operational details such as connection and message timing, sender labels, file sizes, and network metadata.</p>
                    </section>

                    <section id="storage">
                        <h2>Where data lives and when it expires</h2>
                        <p>In production, active room metadata, encrypted messages, reactions, pins, and encrypted files are held in Redis with expiry bounded by the room timer. Rooms can be set from 5 to 60 minutes. Development mode may use process memory instead.</p>
                        <p>Expiry removes active room data through Redis time-to-live behavior. Cleanup can lag the displayed deadline, and Redis persistence, replicas, provider backups, or snapshots can affect physical deletion. The timer is not a guarantee that every copy is immediately erased.</p>
                    </section>

                    <section id="browser-storage">
                        <h2>Data kept in your browser</h2>
                        <p>The browser keeps room session material in IndexedDB to support recovery during the active tab session. It also uses session storage for the active-tab marker and invite copy data, and local storage for encrypted messages waiting to be delivered. The pending outbox is removed after acknowledgement or room expiry.</p>
                        <p>Anyone with access to your unlocked browser profile, browser extensions, malware, or compromised same-origin code may be able to access browser-held data. Clearing site data can remove your ability to recover an active session.</p>
                    </section>

                    <section id="invite-security">
                        <h2>Invite links and room codes</h2>
                        <p>The invite link contains the room encryption key in its URL fragment. Browsers do not send URL fragments in HTTP requests. The six-character room code is a separate access check; it is not the encryption key. Share the link and code only with the people you intend to invite. Anyone who obtains the invite key can decrypt that room’s messages.</p>
                    </section>

                    <section id="limits">
                        <h2>Privacy and security limits</h2>
                        <ul>
                            <li>Phantom does not provide accounts, verified identities, or protection against someone impersonating a display name.</li>
                            <li>The current encryption is shared-key AES-GCM, not the Signal Protocol. It does not provide forward secrecy, key verification, or recovery after a key compromise.</li>
                            <li>The relay can see IP and connection metadata. Short-lived rate-limit counters use network addresses; hosting and infrastructure providers may process additional operational data under their own settings.</li>
                            <li>People in a room can copy or capture information they can see. The app cannot remotely erase screenshots, copied text, or data saved outside the room.</li>
                        </ul>
                    </section>

                    <section id="changes">
                        <h2>Changes to this page</h2>
                        <p>This overview should be updated when the app’s data flows or hosting configuration change. Before public launch, the site operator should publish their identity, a privacy contact, and any hosting-provider disclosures required for the service’s launch regions.</p>
                    </section>
                </div>

                <a className="privacy-back-link" href="/">
                    <ArrowLeft size={16} /> Back to Phantom
                </a>
            </article>

            <SiteFooter />
        </main>
    );
}
