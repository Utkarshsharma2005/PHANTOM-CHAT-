import { useEffect, useState } from 'react';
import {
    ArrowRight,
    ArrowUpRight,
    Clock3,
    Link2,
    LockKeyhole,
    MessageCircle,
    Send,
    ShieldCheck,
    UserRound,
    Users,
} from 'lucide-react';
import { Input } from '@/components/ui/input';
import { ChatAppShowcase } from '@/components/chat/ChatAppShowcase';
import { generateKey, keyToBase64, generateRoomId, generateJoinCode, base64ToKey } from '../lib/crypto';
import { toast } from 'sonner';

interface HomeViewProps {
    onCreateRoom: (roomId: string, key: CryptoKey, nickname: string, expiresAt: number, roomName: string, code: string) => void | Promise<void>;
    onJoinRoom: (roomId: string, key: CryptoKey, nickname: string, expiresAt: number, roomName: string, code: string) => void | Promise<void>;
    autoJoinLink?: string;
}

const DURATION_OPTIONS = [
    { label: '05m', value: 5 },
    { label: '15m', value: 15 },
    { label: '30m', value: 30 },
    { label: '01h', value: 60 },
];

const STEPS = [
    {
        number: '01',
        title: 'Choose name',
        description: 'Pick a display name and decide how long the room should stay open.',
        icon: UserRound,
    },
    {
        number: '02',
        title: 'Create and invite',
        description: 'Create a private room and share the invite with people you trust.',
        icon: Send,
    },
    {
        number: '03',
        title: 'Talk',
        description: 'Messages are encrypted in your browser before they are sent.',
        icon: MessageCircle,
    },
    {
        number: '04',
        title: 'Room closes',
        description: 'The room expires automatically when its timer ends. Leave earlier any time.',
        icon: LockKeyhole,
    },
];

export function HomeView({ onCreateRoom, onJoinRoom, autoJoinLink }: HomeViewProps) {
    const [nickname, setNickname] = useState('');
    const [roomName, setRoomName] = useState('Private room');
    const [joinCode, setJoinCode] = useState('');
    const [duration, setDuration] = useState(15);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [joinLink, setJoinLink] = useState(autoJoinLink ?? '');

    useEffect(() => {
        if (autoJoinLink) setJoinLink(autoJoinLink);
    }, [autoJoinLink]);

    const validateName = () => {
        const displayName = nickname.trim();
        if (!displayName) {
            toast.error('Add a name before entering a room.');
            return null;
        }
        if (!/^[\p{L}\p{N} _.-]{1,32}$/u.test(displayName)) {
            toast.error('Use up to 32 letters, numbers, spaces, periods, underscores, or hyphens.');
            return null;
        }
        return displayName;
    };

    const handleCreateRoom = async () => {
        const displayName = validateName();
        if (!displayName) return;
        setIsSubmitting(true);
        try {
            const key = await generateKey();
            const keyBase64 = await keyToBase64(key);
            const roomId = generateRoomId();
            const expiresAt = Date.now() + duration * 60 * 1000;
            const code = generateJoinCode();
            const invite = `${window.location.origin}/?room=${roomId}&expiresAt=${expiresAt}#key=${encodeURIComponent(keyBase64)}`;

            sessionStorage.setItem(`phantom_link_${roomId}`, JSON.stringify({ invite, code }));
            await onCreateRoom(roomId, key, displayName, expiresAt, roomName.trim() || 'Private room', code);
            try {
                await navigator.clipboard.writeText(invite);
                toast.success(`Invite copied. Share the separate join code: ${code}`);
            } catch {
                toast.info('Room created. Use Copy invite in the room to share the private link.');
            }
        } catch (error) {
            toast.error(error instanceof Error && error.message === 'ROOM_CREATE_RATE_LIMITED'
                ? 'Too many rooms were created from this connection. Wait a few seconds and try again.'
                : error instanceof Error && error.message === 'CHAT_SERVICE_UNAVAILABLE'
                    ? 'The chat service is offline or unreachable. Your room was not created.'
                    : 'The room could not be created. Please try again.');
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleJoinRoom = async () => {
        const displayName = validateName();
        if (!displayName) return;
        if (!joinLink.trim()) {
            toast.error('Paste a room invite to continue.');
            return;
        }
        setIsSubmitting(true);
        try {
            const url = new URL(joinLink.trim(), window.location.origin);
            const roomId = url.searchParams.get('room');
            const keyBase64 = new URLSearchParams(url.hash.slice(1)).get('key');
            const expiryParam = url.searchParams.get('expiresAt');
            const requestedExpiry = Number(expiryParam);
            if (url.origin !== window.location.origin || url.pathname !== '/'
                || !roomId || !/^[0-9a-f-]{36}$/i.test(roomId) || !keyBase64 || expiryParam === null) {
                toast.error('This invite is incomplete. Ask the room creator for a new link.');
                return;
            }
            if (!Number.isSafeInteger(requestedExpiry) || requestedExpiry <= Date.now()) {
                toast.error('This invite expired. Ask the room creator for a new one.');
                return;
            }

            const key = await base64ToKey(keyBase64);
            const expiresAt = requestedExpiry;
            if (!/^[A-Z0-9]{6}$/.test(joinCode.trim().toUpperCase())) {
                toast.error('Enter the six-character room code shared separately by the host.');
                return;
            }
            await onJoinRoom(roomId, key, displayName, expiresAt, '', joinCode.trim().toUpperCase());
            window.history.replaceState({}, '', `/?room=${roomId}`);
        } catch (error) {
            const code = error instanceof Error ? error.message : '';
            toast.error(code === 'INVALID_CODE'
                ? 'That room code is incorrect. Check the six-character code with the room creator.'
                : code === 'ROOM_EXPIRED'
                    ? 'This invite has expired. Ask the host to create a new room.'
                    : code === 'JOIN_RATE_LIMITED'
                        ? 'Too many join attempts. Wait a few seconds and try again.'
                        : code === 'CHAT_SERVICE_UNAVAILABLE'
                            ? 'The chat service is offline or unreachable. Try again when it is available.'
                            : 'This invite could not be opened. Check that it is complete and belongs to this website.');
        } finally {
            setIsSubmitting(false);
        }
    };

    return (
        <main className="landing-page">
            <header className="landing-nav">
                <a className="brand-lockup" href="/" aria-label="Phantom home">
                    <span className="brand-symbol" aria-hidden="true">S</span>
                    <span>phantom<span className="brand-period">.</span></span>
                </a>
                <nav className="landing-links" aria-label="Main navigation">
                    <a href="#how-it-works">How it works</a>
                    <a href="/chat">Open app</a>
                    <a href="#privacy">Privacy</a>
                </nav>
                <a className="nav-cta" href="#start">Start a room <ArrowUpRight size={16} /></a>
            </header>

            <section className="landing-hero">
                <div className="hero-copy">
                    <div className="hero-kicker"><span>Private conversations</span><i />No account required</div>
                    <h1 className="hero-title">A quieter place to talk.</h1>
                    <p className="hero-description">
                        Invite-only rooms for real-time conversations. Messages are encrypted in your browser, and every room closes when its timer ends.
                    </p>
                    <div className="hero-actions">
                        <a href="#start" className="primary-button">Start a private room <ArrowRight size={17} /></a>
                        <a href="/chat" className="secondary-link">Explore the app <ArrowUpRight size={16} /></a>
                    </div>
                    <div className="hero-proof">
                        <span><ShieldCheck size={16} />Encrypted before sending</span>
                        <span><Clock3 size={16} />Rooms from 5–60 minutes</span>
                    </div>
                </div>

                <div className="hero-visual" aria-label="Preview of a Phantom chat room">
                    <div className="preview-window">
                        <div className="preview-chrome" aria-hidden="true">
                            <span /><span /><span />
                            <b>phantom.chat / ICC chat</b>
                        </div>
                        <ChatAppShowcase preview />
                    </div>
                    <div className="preview-caption">
                        <span>One focused room</span>
                        <span>Three clear columns</span>
                    </div>
                </div>
            </section>

            <section id="how-it-works" className="how-section">
                <div className="section-heading">
                    <div>
                        <span className="section-index">How it works</span>
                        <h2>From invite to conversation.</h2>
                    </div>
                    <p>No account, contacts list, or public profile to set up.</p>
                </div>

                <ol className="how-timeline">
                    {STEPS.map(step => {
                        const Icon = step.icon;
                        return (
                            <li key={step.number}>
                                <div className="timeline-icon"><Icon size={21} /></div>
                                <span className="timeline-number">{step.number}</span>
                                <h3>{step.title}</h3>
                                <p>{step.description}</p>
                            </li>
                        );
                    })}
                </ol>
            </section>

            <section id="start" className="start-section">
                <div className="section-heading start-heading">
                    <div>
                        <span className="section-index">Create or join</span>
                        <h2>Make it a private room.</h2>
                    </div>
                    <p>Choose a name, then create a timed room or open an invite.</p>
                </div>

                <div className="room-name-field">
                    <label htmlFor="display-name">Your name</label>
                    <Input
                        id="display-name"
                        placeholder="What should we call you?"
                        value={nickname}
                        onChange={event => setNickname(event.target.value)}
                        maxLength={32}
                        autoComplete="nickname"
                    />
                    <p className="field-hint">Your name is only visible to people in the room.</p>
                    <label htmlFor="room-name">Room name</label>
                    <Input id="room-name" value={roomName} onChange={event => setRoomName(event.target.value)} maxLength={48} placeholder="Private room" />
                </div>

                <div className="room-actions">
                    <article className="room-action-card">
                        <div className="card-topline"><span>01</span><span>Start something</span></div>
                        <h3>Create a room</h3>
                        <p>Set the pace. Share one private link. The room closes when its timer runs out.</p>
                        <div className="duration-control" aria-label="Room duration">
                            {DURATION_OPTIONS.map(option => (
                                <button
                                    type="button"
                                    key={option.value}
                                    aria-pressed={duration === option.value}
                                    onClick={() => setDuration(option.value)}
                                >
                                    {option.label}
                                </button>
                            ))}
                        </div>
                        <button type="button" className="room-submit" onClick={() => void handleCreateRoom()} disabled={isSubmitting || !nickname.trim()}>
                            {isSubmitting ? 'Making your room…' : 'Create private room'} <ArrowRight size={17} />
                        </button>
                        <div className="card-footnote"><Clock3 size={14} />Expires after {DURATION_OPTIONS.find(item => item.value === duration)?.label}</div>
                    </article>

                    <article className="room-action-card">
                        <div className="card-topline"><span>02</span><span>You have an invite</span></div>
                        <h3>Join a room</h3>
                        <p>Paste the private invite you received. The room key stays with the people inside.</p>
                        <div className="invite-input-wrap">
                            <Link2 size={17} aria-hidden="true" />
                            <Input
                                aria-label="Room invite"
                                placeholder="Paste your private invite"
                                value={joinLink}
                                onChange={event => setJoinLink(event.target.value)}
                                autoComplete="url"
                                inputMode="url"
                            />
                        </div>
                        <label className="field-label" htmlFor="room-code">Six-character room code</label>
                        <Input id="room-code" aria-label="Six-character room code" placeholder="ABC234" value={joinCode} onChange={event => setJoinCode(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6))} maxLength={6} autoComplete="one-time-code" />
                        <button type="button" className="room-submit" onClick={() => void handleJoinRoom()} disabled={isSubmitting || !nickname.trim() || !joinLink.trim()}>
                            {isSubmitting ? 'Joining room…' : 'Join conversation'} <ArrowRight size={17} />
                        </button>
                        <div className="card-footnote"><Users size={14} />Invite link and room code are both required</div>
                    </article>
                </div>
            </section>

            <section id="privacy" className="privacy-strip">
                <div><LockKeyhole size={18} /><span>Your room key never leaves the people who hold the invite.</span></div>
                <a href="/chat">See the full interface <ArrowUpRight size={15} /></a>
            </section>

            <footer className="landing-footer">
                <a className="brand-lockup footer-brand" href="/" aria-label="Phantom home">
                    <span className="brand-symbol" aria-hidden="true">S</span>
                    <span>phantom<span className="brand-period">.</span></span>
                </a>
                <span>Less noise. More meaning.</span>
                <span>Private by design.</span>
            </footer>
        </main>
    );
}
