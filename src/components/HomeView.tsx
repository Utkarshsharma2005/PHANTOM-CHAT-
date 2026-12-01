import { useEffect, useState } from 'react';
import {
    ArrowRight,
    ArrowUpRight,
    ClipboardPaste,
    Clock3,
    Link2,
    LockKeyhole,
    ShieldCheck,
    Users,
} from 'lucide-react';
import { Input } from '@/components/ui/input';
import { SiteFooter } from '@/components/SiteFooter';
import { generateKey, keyToBase64, generateRoomId, base64ToKey } from '../lib/crypto';
import { toast } from 'sonner';

interface HomeViewProps {
    onCreateRoom: (roomId: string, key: CryptoKey, nickname: string, expiresAt: number, roomName: string) => Promise<string>;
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
        title: 'Set up a room',
        description: 'Choose your display name and set a room timer from 5 to 60 minutes.',
    },
    {
        number: '02',
        title: 'Share access',
        description: 'Get a private invite link and a separate six-character join code.',
    },
    {
        number: '03',
        title: 'Talk privately',
        description: 'Messages are encrypted in your browser before the relay receives them.',
    },
    {
        number: '04',
        title: 'Room expires',
        description: 'The room and its retained data expire when the selected timer ends.',
    },
];

export function HomeView({ onCreateRoom, onJoinRoom, autoJoinLink }: HomeViewProps) {
    const [nickname, setNickname] = useState('');
    const [roomName, setRoomName] = useState('Private room');
    const [joinCode, setJoinCode] = useState('');
    const [joinCodeTouched, setJoinCodeTouched] = useState(false);
    const [duration, setDuration] = useState(15);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [joinLink, setJoinLink] = useState(autoJoinLink ?? '');
    const selectedDuration = DURATION_OPTIONS.find(item => item.value === duration)?.label ?? '15m';
    const joinCodeIsValid = /^[A-Z0-9]{6}$/.test(joinCode);
    const showJoinCodeError = joinCodeTouched && !joinCodeIsValid;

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
            const invite = `${window.location.origin}/?room=${roomId}&expiresAt=${expiresAt}#key=${encodeURIComponent(keyBase64)}`;

            const code = await onCreateRoom(roomId, key, displayName, expiresAt, roomName.trim() || 'Private room');
            sessionStorage.setItem(`phantom_link_${roomId}`, JSON.stringify({ invite, code }));
            try {
                await navigator.clipboard.writeText(invite);
                toast.success('Invite copied. Share the separate room code too.', {
                    description: `Room code: ${code}`,
                    duration: 7000,
                    action: {
                        label: 'Copy code',
                        onClick: () => {
                            void navigator.clipboard.writeText(code)
                                .then(() => toast.success('Room code copied.'))
                                .catch(() => toast.error('Could not copy the room code.'));
                        },
                    },
                });
            } catch {
                toast.info('Room created. Copy the private invite in the room, then share this separate code.', {
                    description: `Room code: ${code}`,
                    duration: 7000,
                });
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
                setJoinCodeTouched(true);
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

    const pasteInvite = async () => {
        try {
            const pastedInvite = await navigator.clipboard.readText();
            if (!pastedInvite.trim()) {
                toast.info('Your clipboard does not contain an invite link.');
                return;
            }
            setJoinLink(pastedInvite.trim());
            toast.success('Invite link pasted.');
        } catch {
            toast.error('Clipboard access is unavailable. Paste the invite into the field.');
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
                    <a href="/privacy">Privacy</a>
                </nav>
                <a className="nav-cta" href="#start">Start a room <ArrowRight size={16} /></a>
            </header>

            <section className="landing-hero">
                <div className="hero-copy">
                    <div className="hero-kicker">Private <span aria-hidden="true">·</span> No account <span aria-hidden="true">·</span> Timed rooms</div>
                    <h1 className="hero-title">A quieter place to talk.</h1>
                    <p className="hero-description">
                        Invite-only rooms. Messages are encrypted in your browser. The room closes when its timer ends.
                    </p>
                    <div className="hero-actions">
                        <a href="#start" className="primary-button">Start a private room <ArrowRight size={17} /></a>
                        <a href="#how-it-works" className="secondary-link">See how it works <ArrowRight size={16} /></a>
                    </div>
                    <div className="hero-proof">
                        <span><ShieldCheck size={16} />Encrypted before sending</span>
                        <span><Clock3 size={16} />Rooms from 5–60 minutes</span>
                        <span><LockKeyhole size={16} />Room closes on its timer</span>
                    </div>
                </div>

                <section className="hero-visual" aria-labelledby="room-preview-title">
                    <div className="room-preview-card">
                        <div className="room-preview-heading">
                            <span className="room-preview-label">Room setup</span>
                            <span className="room-preview-status" role="status" aria-live="polite"><i /> {isSubmitting ? 'Creating room' : 'Ready to create'}</span>
                        </div>
                        <h2 id="room-preview-title">Your room, on your terms.</h2>
                        <p className="room-preview-description">These settings are connected to the room form below.</p>

                        <div className="room-preview-details">
                            <div>
                                <span>Room name</span>
                                <strong>{roomName.trim() || 'Private room'}</strong>
                            </div>
                            <div>
                                <span>Room duration</span>
                                <strong>{selectedDuration}</strong>
                            </div>
                        </div>

                        <div className="room-preview-durations" aria-label="Choose room duration">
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

                        <div className="room-preview-note">
                            <LockKeyhole size={16} />
                            <span>The countdown starts after the room is created. The invite key stays in the link fragment.</span>
                        </div>
                        <a href="#start" className="room-preview-link">Set your name and create <ArrowRight size={16} /></a>
                    </div>
                </section>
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
                        return (
                            <li key={step.number}>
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
                    {!nickname.trim() && <p className="form-guidance" role="status">Add your name to continue.</p>}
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
                            <button type="button" className="paste-invite" onClick={() => void pasteInvite()} aria-label="Paste invite from clipboard">
                                <ClipboardPaste size={14} /> Paste
                            </button>
                        </div>
                        <label className="field-label" htmlFor="room-code">Six-character room code</label>
                        <Input id="room-code" className="room-code-field" aria-label="Six-character room code" aria-invalid={showJoinCodeError} aria-describedby={showJoinCodeError ? 'room-code-error' : undefined} placeholder="ABC234" value={joinCode} onChange={event => {
                            const normalized = event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
                            setJoinCode(normalized);
                            setJoinCodeTouched(normalized.length > 0 || joinCodeTouched);
                        }} maxLength={6} autoComplete="one-time-code" />
                        {showJoinCodeError && <p id="room-code-error" className="field-error" role="alert">Code is 6 characters.</p>}
                        <button type="button" className="room-submit room-submit--secondary" onClick={() => void handleJoinRoom()} disabled={isSubmitting || !nickname.trim() || !joinLink.trim() || !joinCodeIsValid}>
                            {isSubmitting ? 'Joining room…' : 'Join conversation'} <ArrowRight size={17} />
                        </button>
                        <div className="card-footnote"><Users size={14} />Invite link and room code are both required</div>
                    </article>
                </div>
            </section>

            <section id="privacy" className="privacy-strip">
                <div><LockKeyhole size={18} /><span>The room key stays in the invite link and is not sent to the chat server.</span></div>
                <a href="/privacy">Read how privacy works <ArrowUpRight size={15} /></a>
            </section>

            <SiteFooter />
        </main>
    );
}
