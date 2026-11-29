import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { HomeView } from '@/components/HomeView';
import { base64ToKey, keyToBase64 } from '@/lib/crypto';
import { clearSession, loadSession, saveSession } from '@/lib/sessionStore';
import { createRoomOnServer, joinRoomOnServer } from '@/lib/realtime';

const Index = () => {
    const router = useRouter();

    // The invitation secret lives in the URL fragment, which browsers do not send
    // in HTTP requests. When the user follows a join link, pre-fill the form so
    // they only need to enter a nickname.
    const [autoJoinParams, setAutoJoinParams] = useState<{ roomId: string; keyBase64: string; expiresAt: string } | null>(null);

    useEffect(() => {
        const checkUrlParams = async () => {
            const params = new URLSearchParams(window.location.search);
            const roomId = params.get('room');
            const keyBase64 = new URLSearchParams(window.location.hash.slice(1)).get('key');
            const expiresAt = params.get('expiresAt');

            if (roomId && keyBase64 && expiresAt) {
                try {
                    // Validate the key is parseable before committing
                    await base64ToKey(keyBase64);
                    setAutoJoinParams({ roomId, keyBase64, expiresAt });
                } catch { setAutoJoinParams(null); }
            }
        };

        checkUrlParams();
    }, []);

    // Recover the prior room after a refresh or a short network interruption.
    useEffect(() => {
        const searchParams = new URLSearchParams(window.location.search);
        const hashParams = new URLSearchParams(window.location.hash.slice(1));
        const hasInvite = searchParams.has('room')
            && searchParams.has('expiresAt')
            && hashParams.has('key');
        if (hasInvite) return;
        let mounted = true;
        void loadSession().then(async saved => {
            if (!saved) return;
            const activeMarker = saved.roomId && sessionStorage.getItem(`phantom_session_${saved.roomId}`) === 'active';
            if (!activeMarker || !saved.roomId || !saved.nickname || !saved.capability || !saved.roomName || saved.expiresAt <= Date.now()) {
                if (saved.roomId) localStorage.removeItem(`phantom_outbox_${saved.roomId}`);
                await clearSession();
                return;
            }
            if (mounted) {
                window.history.replaceState({}, '', `/?room=${saved.roomId}`);
                router.replace('/chat');
            }
        }).catch(() => {
            if (mounted) console.error('Could not restore the locally stored chat session.');
        });
        return () => { mounted = false; };
    }, [router]);

    const persistSession = async (roomId: string, cryptoKey: CryptoKey, nickname: string, expiresAt: number, capability: string, roomName: string, roomCode: string | undefined, isHost: boolean) => {
        const keyBase64 = await keyToBase64(cryptoKey);
        const persistentKey = await base64ToKey(keyBase64, false);
        await saveSession({ roomId, cryptoKey: persistentKey, nickname, expiresAt, capability, roomName, roomCode, isHost });
        sessionStorage.setItem(`phantom_session_${roomId}`, 'active');
        const invite = `${window.location.origin}/?room=${roomId}&expiresAt=${expiresAt}#key=${encodeURIComponent(keyBase64)}`;
        sessionStorage.setItem(`phantom_link_${roomId}`, JSON.stringify({ invite, code: roomCode ?? '' }));
        window.history.replaceState({}, '', `/?room=${roomId}`);
        router.replace('/chat');
    };

    const handleCreateRoom = async (roomId: string, cryptoKey: CryptoKey, nickname: string, expiresAt: number, roomName: string, code: string) => {
        const { capability, isHost } = await createRoomOnServer({ roomId, name: roomName, expiresAt, code });
        await persistSession(roomId, cryptoKey, nickname, expiresAt, capability, roomName, code, isHost);
    };
    const handleJoinRoom = async (roomId: string, cryptoKey: CryptoKey, nickname: string, expiresAt: number, roomName: string, code: string) => {
        const { capability, isHost, roomName: serverRoomName } = await joinRoomOnServer(roomId, expiresAt, code);
        await persistSession(roomId, cryptoKey, nickname, expiresAt, capability, serverRoomName, code, isHost);
    };

    // Build the full join link from auto-detected URL params (if any)
    const autoJoinLink = autoJoinParams
        ? `${window.location.origin}/?room=${autoJoinParams.roomId}&expiresAt=${encodeURIComponent(autoJoinParams.expiresAt)}#key=${encodeURIComponent(autoJoinParams.keyBase64)}`
        : undefined;

    return <HomeView key={autoJoinLink ?? 'home'} onCreateRoom={handleCreateRoom} onJoinRoom={handleJoinRoom} autoJoinLink={autoJoinLink} />;
};

export default Index;
