'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ChatRoom } from '@/components/ChatRoom';
import { clearSession, loadSession, type StoredSession } from '@/lib/sessionStore';

export default function ChatRoute() {
    const router = useRouter();
    const [session, setSession] = useState<StoredSession | null>(null);
    const [isLoading, setIsLoading] = useState(true);

    useEffect(() => {
        let mounted = true;
        void loadSession().then(async saved => {
            const activeMarker = saved?.roomId && sessionStorage.getItem(`phantom_session_${saved.roomId}`) === 'active';
            if (!activeMarker || !saved || !saved.roomId || !saved.nickname || !saved.capability || !saved.roomName || saved.expiresAt <= Date.now()) {
                if (saved?.roomId) localStorage.removeItem(`phantom_outbox_${saved.roomId}`);
                await clearSession();
                if (mounted) router.replace('/#start');
                return;
            }
            if (mounted) setSession(saved);
        }).catch(() => {
            if (mounted) router.replace('/#start');
        }).finally(() => {
            if (mounted) setIsLoading(false);
        });
        return () => { mounted = false; };
    }, [router]);

    const handleLeave = () => {
        const currentSession = session;
        setSession(null);
        void clearSession();
        if (currentSession) {
            sessionStorage.removeItem(`phantom_session_${currentSession.roomId}`);
            localStorage.removeItem(`phantom_outbox_${currentSession.roomId}`);
            sessionStorage.removeItem(`phantom_link_${currentSession.roomId}`);
        }
        router.replace('/');
    };

    if (isLoading || !session) {
        return (
            <main className="chat-loading" role="status" aria-live="polite">
                <span className="brand-symbol" aria-hidden="true">S</span>
                <span className="small-label">Opening private room</span>
            </main>
        );
    }

    return (
        <ChatRoom
            roomId={session.roomId}
            nickname={session.nickname}
            cryptoKey={session.cryptoKey}
            expiresAt={session.expiresAt}
            capability={session.capability}
            roomName={session.roomName}
            roomCode={session.roomCode}
            isHost={session.isHost}
            onLeave={handleLeave}
        />
    );
}
