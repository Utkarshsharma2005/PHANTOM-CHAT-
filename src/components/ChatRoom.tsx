import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Fragment } from 'react';
import type { ChangeEvent } from 'react';
import {
    Clock3,
    Copy,
    FileText,
    Hash,
    LockKeyhole,
    LogOut,
    MessageCircle,
    Paperclip,
    Search,
    Send,
    Settings,
    Smile,
    Users,
    Wifi,
    WifiOff,
} from 'lucide-react';
import { Textarea } from '@/components/ui/textarea';
import { MessageBubble } from './MessageBubble';
import { CountdownTimer } from './CountdownTimer';
import { useCountdown } from '../hooks/useCountdown';
import type { Message, RoomAction } from '../types/chat';
import { decryptMessage, decryptRoomFile, encryptMessage, encryptRoomFile, generateJoinCode, messageAdditionalData } from '../lib/crypto';
import { backendConfigured, downloadRoomFile, loadRoomMessages, openRoomSocket, rotateRoomCode, updateRoomName, uploadRoomFile, type ConnectionState, type HistoryCursor, type RoomFile } from '../lib/realtime';
import { loadSession, saveSession } from '../lib/sessionStore';
import { MAX_SOCKET_BUFFERED_BYTES, MESSAGE_SEND_INTERVAL_MS, messageRetryDelay, nextQueuedMessage } from '../lib/messageDelivery';
import { toast } from 'sonner';

interface ChatRoomProps {
    roomId: string;
    nickname: string;
    cryptoKey: CryptoKey;
    expiresAt: number;
    capability: string;
    roomName: string;
    roomCode?: string;
    isHost: boolean;
    onLeave: () => void;
}

interface RoomParticipant { id: string; name: string; lastSeen: number; }

const queueKey = (roomId: string) => `phantom_outbox_${roomId}`;
const MAX_PENDING_MESSAGES = 200;
const MAX_RECOVERY_PAGES = 100;

function sameLocalDay(leftTimestamp: number, rightTimestamp: number) {
    const left = new Date(leftTimestamp);
    const right = new Date(rightTimestamp);
    return left.getFullYear() === right.getFullYear()
        && left.getMonth() === right.getMonth()
        && left.getDate() === right.getDate();
}

function messageDateLabel(timestamp: number) {
    const date = new Date(timestamp);
    const now = new Date();
    if (sameLocalDay(timestamp, now.getTime())) return 'Today';
    return new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium' }).format(date);
}

function readQueue(roomId: string): Message[] {
    try {
        const queue = JSON.parse(localStorage.getItem(queueKey(roomId)) ?? '[]') as Message[];
        return Array.isArray(queue) ? queue.filter(item =>
            item
            && typeof item.id === 'string'
            && typeof item.ciphertext === 'string'
            && typeof item.iv === 'string'
            && typeof item.sender === 'string'
            && Number.isSafeInteger(item.timestamp))
            .map(({ id, ciphertext, iv, sender, timestamp, replyTo }) => ({ id, ciphertext, iv, sender, timestamp, ...(typeof replyTo === 'string' ? { replyTo } : {}) }))
            .slice(-MAX_PENDING_MESSAGES) : [];
    } catch {
        return [];
    }
}

function saveQueue(roomId: string, queue: Message[]) {
    const encryptedOnly = queue.map(({ id, ciphertext, iv, sender, timestamp, replyTo }) => ({ id, ciphertext, iv, sender, timestamp, ...(replyTo ? { replyTo } : {}) }));
    localStorage.setItem(queueKey(roomId), JSON.stringify(encryptedOnly));
}

export function ChatRoom({ roomId, nickname, cryptoKey, expiresAt, capability, roomName, roomCode, isHost, onLeave }: ChatRoomProps) {
    const [mobileTab, setMobileTab] = useState<'rooms' | 'chat' | 'members'>('chat');
    const [messages, setMessages] = useState<Message[]>([]);
    const [inputValue, setInputValue] = useState('');
    const [searchValue, setSearchValue] = useState('');
    const [historySearchStatus, setHistorySearchStatus] = useState('');
    const [roomActions, setRoomActions] = useState<RoomAction[]>([]);
    const [replyingTo, setReplyingTo] = useState<Message | null>(null);
    const [showEmojiPicker, setShowEmojiPicker] = useState(false);
    const [showSettings, setShowSettings] = useState(false);
    const [currentRoomName, setCurrentRoomName] = useState(roomName);
    const [editedRoomName, setEditedRoomName] = useState(roomName);
    const [currentRoomCode, setCurrentRoomCode] = useState(roomCode ?? '');
    const [isUpdatingSettings, setIsUpdatingSettings] = useState(false);
    const [participants, setParticipants] = useState<RoomParticipant[]>([]);
    const [sharedFiles, setSharedFiles] = useState<RoomFile[]>([]);
    const [isUploadingFile, setIsUploadingFile] = useState(false);
    const [downloadingFileId, setDownloadingFileId] = useState<string | null>(null);
    const [presenceNotice, setPresenceNotice] = useState('');
    const [connectionMessage, setConnectionMessage] = useState('');
    const [connection, setConnection] = useState<ConnectionState>(backendConfigured ? 'connecting' : 'offline');
    const [isSending, setIsSending] = useState(false);
    const [roomUnavailable, setRoomUnavailable] = useState(false);
    const messagesEndRef = useRef<HTMLDivElement>(null);
    const messageScrollRef = useRef<HTMLElement | null>(null);
    const searchRef = useRef<HTMLInputElement>(null);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const historyCursorRef = useRef<HistoryCursor | null>(null);
    const loadingOlderRef = useRef(false);
    const atBottomRef = useRef(true);
    const scrollAnchorRef = useRef<{ height: number; top: number } | null>(null);
    const socketRef = useRef<WebSocket | null>(null);
    const roomSocketReadyRef = useRef(false);
    const retryRef = useRef<number | undefined>(undefined);
    const retryCountRef = useRef(0);
    const stableConnectionRef = useRef<number | undefined>(undefined);
    const connectTimeoutRef = useRef<number | undefined>(undefined);
    const sendTimerRef = useRef<number | undefined>(undefined);
    const acknowledgementTimerRef = useRef<number | undefined>(undefined);
    const inFlightMessageRef = useRef<string | null>(null);
    const retryAttemptsRef = useRef(new Map<string, number>());
    const lastMessageSendAtRef = useRef(0);
    const hasCompletedInitialSyncRef = useRef(false);
    const unavailableRef = useRef(false);
    const queueRef = useRef<Message[]>(readQueue(roomId));
    const knownMessageIdsRef = useRef(new Set(queueRef.current.map(message => message.id)));
    const { formattedTime, isExpired, timeLeft } = useCountdown(expiresAt);

    useEffect(() => {
        setCurrentRoomName(roomName);
        setEditedRoomName(roomName);
    }, [roomName]);

    const filteredMessages = useMemo(() => {
        const query = searchValue.trim().toLocaleLowerCase();
        if (!query) return messages;
        return messages.filter(message =>
            message.decryptedContent?.toLocaleLowerCase().includes(query)
            || message.sender.toLocaleLowerCase().includes(query),
        );
    }, [messages, searchValue]);

    useEffect(() => {
        const handleShortcut = (event: KeyboardEvent) => {
            if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
                event.preventDefault();
                setMobileTab('rooms');
                searchRef.current?.focus();
            }
        };
        window.addEventListener('keydown', handleShortcut);
        return () => window.removeEventListener('keydown', handleShortcut);
    }, []);

    const participantsAvailable = connection === 'connected' && !roomUnavailable;
    const visibleParticipants = participantsAvailable ? participants : [];
    const memberCount = visibleParticipants.length;

    const lastMessage = messages.at(-1);
    const lastMessageTime = lastMessage
        ? new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' }).format(lastMessage.timestamp)
        : 'now';

    useEffect(() => {
        try { saveQueue(roomId, queueRef.current); } catch { /* Sending reports storage failures to the user. */ }
    }, [roomId]);

    const addMessage = useCallback(async (message: Message) => {
        knownMessageIdsRef.current.add(message.id);
        try {
            const aad = messageAdditionalData(roomId, message.id, message.sender, message.timestamp, message.replyTo);
            const decryptedContent = await decryptMessage(message.ciphertext, message.iv, cryptoKey, aad);
            setMessages(previous => previous.some(item => item.id === message.id)
                ? previous.map(item => item.id === message.id ? { ...item, decryptedContent } : item)
                : [...previous, { ...message, decryptedContent }].sort((left, right) => left.timestamp - right.timestamp));
        } catch {
            setMessages(previous => previous.some(item => item.id === message.id)
                ? previous
                : [...previous, { ...message, decryptedContent: '[Unable to decrypt this message]' }].sort((left, right) => left.timestamp - right.timestamp));
        }
    }, [cryptoKey, roomId]);

    const sendQueued = useCallback(() => {
        const socket = socketRef.current;
        if (!socket || socket.readyState !== WebSocket.OPEN || !roomSocketReadyRef.current || sendTimerRef.current !== undefined) return;
        const message = nextQueuedMessage(queueRef.current, inFlightMessageRef.current);
        if (!message) return;
        const waitForPacing = Math.max(0, MESSAGE_SEND_INTERVAL_MS - (Date.now() - lastMessageSendAtRef.current));
        const waitForBuffer = socket.bufferedAmount > MAX_SOCKET_BUFFERED_BYTES ? 250 : 0;
        const wait = Math.max(waitForPacing, waitForBuffer);
        if (wait > 0) {
            sendTimerRef.current = window.setTimeout(() => {
                sendTimerRef.current = undefined;
                sendQueued();
            }, wait);
            return;
        }
        try {
            socket.send(JSON.stringify({ type: 'send', message: {
                id: message.id, ciphertext: message.ciphertext, iv: message.iv,
                sender: message.sender, timestamp: message.timestamp, ...(message.replyTo ? { replyTo: message.replyTo } : {}),
            } }));
            lastMessageSendAtRef.current = Date.now();
            inFlightMessageRef.current = message.id;
            const attempt = retryAttemptsRef.current.get(message.id) ?? 0;
            retryAttemptsRef.current.set(message.id, attempt + 1);
            acknowledgementTimerRef.current = window.setTimeout(() => {
                acknowledgementTimerRef.current = undefined;
                if (inFlightMessageRef.current !== message.id) return;
                inFlightMessageRef.current = null;
                sendQueued();
            }, messageRetryDelay(attempt));
        } catch {
            socket.close();
        }
    }, []);

    const markRoomUnavailable = useCallback(() => {
        unavailableRef.current = true;
        setRoomUnavailable(true);
        setConnection('offline');
        socketRef.current?.close(1000, 'room unavailable');
    }, []);

    const loadOlderMessages = useCallback(async () => {
        const cursor = historyCursorRef.current;
        const scrollElement = messageScrollRef.current;
        if (!cursor || !scrollElement || loadingOlderRef.current || roomUnavailable) return;
        loadingOlderRef.current = true;
        const previousHeight = scrollElement.scrollHeight;
        const previousTop = scrollElement.scrollTop;
        try {
            const page = await loadRoomMessages(roomId, expiresAt, capability, cursor);
            historyCursorRef.current = page.nextCursor;
            if (page.messages.length === 0) return;
            const older = await Promise.all(page.messages.map(async message => {
                try {
                    const aad = messageAdditionalData(roomId, message.id, message.sender, message.timestamp, message.replyTo);
                    const decryptedContent = await decryptMessage(message.ciphertext, message.iv, cryptoKey, aad);
                    return { ...message, decryptedContent };
                } catch {
                    return { ...message, decryptedContent: '[Unable to decrypt this message]' };
                }
            }));
            scrollAnchorRef.current = { height: previousHeight, top: previousTop };
            setMessages(previous => {
                const known = new Set(previous.map(message => message.id));
                return [...older.filter(message => !known.has(message.id)), ...previous]
                    .sort((left, right) => left.timestamp - right.timestamp);
            });
        } catch (error) {
            if (error instanceof Error && error.message === 'ROOM_EXPIRED') {
                markRoomUnavailable();
                return;
            }
            toast.error('Earlier messages could not be loaded. Try again when you are online.');
        } finally {
            loadingOlderRef.current = false;
        }
    }, [capability, cryptoKey, expiresAt, markRoomUnavailable, roomId, roomUnavailable]);

    const searchOlderHistory = useCallback(async () => {
        const query = searchValue.trim();
        let cursor = historyCursorRef.current;
        if (!query || !cursor || loadingOlderRef.current || roomUnavailable) {
            if (!cursor && query) setHistorySearchStatus('All retained room history is loaded.');
            return;
        }
        loadingOlderRef.current = true;
        setHistorySearchStatus('Searching older encrypted messages…');
        let pages = 0;
        try {
            while (cursor && pages < 100 && !roomUnavailable) {
                const page = await loadRoomMessages(roomId, expiresAt, capability, cursor);
                cursor = page.nextCursor;
                historyCursorRef.current = cursor;
                const olderMessages = await Promise.all(page.messages.map(async message => {
                    try {
                        const aad = messageAdditionalData(roomId, message.id, message.sender, message.timestamp, message.replyTo);
                        return { ...message, decryptedContent: await decryptMessage(message.ciphertext, message.iv, cryptoKey, aad) };
                    } catch {
                        return { ...message, decryptedContent: '[Unable to decrypt this message]' };
                    }
                }));
                setMessages(previous => {
                    const known = new Set(previous.map(message => message.id));
                    return [...previous, ...olderMessages.filter(message => !known.has(message.id))]
                        .sort((left, right) => left.timestamp - right.timestamp);
                });
                pages += 1;
                if (cursor) await new Promise(resolve => window.setTimeout(resolve, 350));
            }
            setHistorySearchStatus(cursor
                ? `Loaded ${pages * 100} older messages. Press Enter to continue searching further back.`
                : `Search includes all retained room history (${pages} additional pages loaded).`);
        } catch (error) {
            if (error instanceof Error && error.message === 'ROOM_EXPIRED') markRoomUnavailable();
            else setHistorySearchStatus('Could not search older messages. Reconnect and try again.');
        } finally {
            loadingOlderRef.current = false;
        }
    }, [capability, cryptoKey, expiresAt, markRoomUnavailable, roomId, roomUnavailable, searchValue]);

    const handleMessageScroll = () => {
        const element = messageScrollRef.current;
        if (!element) return;
        atBottomRef.current = element.scrollHeight - element.scrollTop - element.clientHeight < 80;
        if (element.scrollTop < 50) void loadOlderMessages();
    };

    useEffect(() => {
        let stopped = false;
        unavailableRef.current = false;
        setRoomUnavailable(false);
        if (!backendConfigured) {
            for (const message of queueRef.current) void addMessage(message);
            return () => { stopped = true; };
        }
        const refreshHistory = async () => {
            let cursor: HistoryCursor | undefined;
            let pages = 0;
            let foundKnownMessage = false;
            const isInitialSync = !hasCompletedInitialSyncRef.current;
            try {
                do {
                    const page = await loadRoomMessages(roomId, expiresAt, capability, cursor);
                    if (stopped) return;
                    foundKnownMessage = page.messages.some(message => knownMessageIdsRef.current.has(message.id));
                    historyCursorRef.current = page.nextCursor;
                    for (const message of page.messages) void addMessage(message);
                    cursor = page.nextCursor ?? undefined;
                    pages += 1;
                } while (cursor && !foundKnownMessage && !isInitialSync && pages < MAX_RECOVERY_PAGES);
                hasCompletedInitialSyncRef.current = true;
            } catch (error) {
                if (stopped) return;
                if (error instanceof Error && error.message === 'ROOM_EXPIRED') {
                    markRoomUnavailable();
                } else {
                    toast.error('Message history could not be restored. Pending messages remain saved on this device.');
                }
            }
        };
        const connect = () => {
            if (stopped || unavailableRef.current) return;
            if (retryRef.current !== undefined) {
                window.clearTimeout(retryRef.current);
                retryRef.current = undefined;
            }
            setConnection(retryCountRef.current ? 'reconnecting' : 'connecting');
            const socket = openRoomSocket(roomId, expiresAt, capability);
            socketRef.current = socket;
            roomSocketReadyRef.current = false;
            connectTimeoutRef.current = window.setTimeout(() => {
                if (socketRef.current === socket && socket.readyState === WebSocket.CONNECTING) socket.close();
            }, 15_000);
            socket.onopen = () => {
                if (stopped) return socket.close();
                if (connectTimeoutRef.current !== undefined) window.clearTimeout(connectTimeoutRef.current);
                connectTimeoutRef.current = undefined;
                setConnectionMessage('');
                setConnection('connected');
                if (stableConnectionRef.current !== undefined) window.clearTimeout(stableConnectionRef.current);
                stableConnectionRef.current = window.setTimeout(() => {
                    retryCountRef.current = 0;
                    stableConnectionRef.current = undefined;
                }, 30_000);
            };
            socket.onmessage = event => {
                try {
                    const packet = JSON.parse(String(event.data)) as { type: string; message?: Message; action?: RoomAction; actions?: RoomAction[]; files?: RoomFile[]; file?: RoomFile; members?: RoomParticipant[]; member?: RoomParticipant; event?: string; name?: string; id?: string; code?: string; mimeType?: string; size?: number; sender?: string; timestamp?: number; retryAfterMs?: number };
                    if (packet.type === 'ready') {
                        roomSocketReadyRef.current = true;
                        setRoomActions(packet.actions ?? []);
                        setSharedFiles(packet.files ?? []);
                        socket.send(JSON.stringify({ type: 'hello', name: nickname }));
                        void refreshHistory().finally(() => {
                            if (!stopped && !unavailableRef.current && socketRef.current === socket) sendQueued();
                        });
                    }
                    if (packet.type === 'file' && packet.id && packet.name && packet.mimeType && packet.size && packet.sender && packet.timestamp) {
                        const incomingFile: RoomFile = packet.file ?? { id: packet.id, name: packet.name, mimeType: packet.mimeType, size: packet.size, sender: packet.sender, timestamp: packet.timestamp };
                        setSharedFiles(previous => previous.some(file => file.id === incomingFile.id)
                            ? previous
                            : [incomingFile, ...previous].sort((left, right) => right.timestamp - left.timestamp));
                    }
                    if (packet.type === 'members') setParticipants(packet.members ?? []);
                    if (packet.type === 'room' && packet.name) {
                        setCurrentRoomName(packet.name);
                        setEditedRoomName(packet.name);
                        void loadSession().then(session => session && saveSession({ ...session, roomName: packet.name! })).catch(() => {});
                    }
                    if (packet.type === 'presence' && packet.member) {
                        setParticipants(previous => packet.event === 'joined'
                            ? [...previous.filter(member => member.id !== packet.member?.id), packet.member!]
                            : previous.filter(member => member.id !== packet.member?.id));
                        setPresenceNotice(packet.event === 'joined' ? `${packet.member.name} joined` : `${packet.member.name} left`);
                        window.setTimeout(() => setPresenceNotice(''), 3000);
                    }
                    if (packet.type === 'message' && packet.message) void addMessage(packet.message);
                    if (packet.type === 'action' && packet.action) {
                        const receivedAction = packet.action;
                        setRoomActions(previous => [...previous.filter(item => {
                            if (item.kind !== receivedAction.kind || item.messageId !== receivedAction.messageId) return true;
                            if (item.kind === 'pin') return false;
                            return item.actor !== receivedAction.actor || item.emoji !== receivedAction.emoji;
                        }), receivedAction]);
                    }
                    if (packet.type === 'ack' && packet.id) {
                        if (inFlightMessageRef.current === packet.id) {
                            inFlightMessageRef.current = null;
                            if (acknowledgementTimerRef.current !== undefined) window.clearTimeout(acknowledgementTimerRef.current);
                            acknowledgementTimerRef.current = undefined;
                        }
                        retryAttemptsRef.current.delete(packet.id);
                        queueRef.current = queueRef.current.filter(item => item.id !== packet.id);
                        try { saveQueue(roomId, queueRef.current); } catch { /* The server acknowledged delivery. */ }
                        sendQueued();
                    }
                    if (packet.type === 'error' && packet.code === 'rate_limited') {
                        if (packet.id && packet.id === inFlightMessageRef.current) {
                            inFlightMessageRef.current = null;
                            if (acknowledgementTimerRef.current !== undefined) window.clearTimeout(acknowledgementTimerRef.current);
                            acknowledgementTimerRef.current = undefined;
                            if (sendTimerRef.current !== undefined) window.clearTimeout(sendTimerRef.current);
                            sendTimerRef.current = window.setTimeout(() => {
                                sendTimerRef.current = undefined;
                                sendQueued();
                            }, Math.max(1_000, packet.retryAfterMs ?? 10_000));
                            toast.error('Messages are temporarily rate limited. They will retry automatically.');
                        } else if (!packet.id) toast.error('You are performing actions too quickly. Wait a few seconds and retry.');
                    }
                } catch { /* Ignore invalid frames; server payloads are untrusted. */ }
            };
            socket.onclose = event => {
                if (socketRef.current === socket) socketRef.current = null;
                roomSocketReadyRef.current = false;
                if (connectTimeoutRef.current !== undefined) window.clearTimeout(connectTimeoutRef.current);
                connectTimeoutRef.current = undefined;
                if (stableConnectionRef.current !== undefined) window.clearTimeout(stableConnectionRef.current);
                stableConnectionRef.current = undefined;
                if (acknowledgementTimerRef.current !== undefined) window.clearTimeout(acknowledgementTimerRef.current);
                acknowledgementTimerRef.current = undefined;
                inFlightMessageRef.current = null;
                if (sendTimerRef.current !== undefined) window.clearTimeout(sendTimerRef.current);
                sendTimerRef.current = undefined;
                setParticipants([]);
                if (stopped || unavailableRef.current) return;
                if (event.code === 1008 && event.reason === 'room expired') {
                    markRoomUnavailable();
                    return;
                }
                retryCountRef.current += 1;
                setConnection(navigator.onLine ? 'reconnecting' : 'offline');
                setConnectionMessage(navigator.onLine
                    ? event.code === 1006 || event.code === 1011
                        ? 'The chat server is unreachable or restarting. Check the server address and service health; Phantom will retry.'
                        : 'The connection was interrupted. Phantom will retry automatically.'
                    : 'Your device is offline. Phantom will reconnect when the network returns.');
                const delay = Math.min(30_000, 500 * 2 ** Math.min(retryCountRef.current, 6)) * (0.8 + Math.random() * 0.4);
                retryRef.current = window.setTimeout(connect, delay);
            };
            socket.onerror = () => socket.close();
        };

        for (const message of queueRef.current) void addMessage(message);
        connect();
        const online = () => {
            const state = socketRef.current?.readyState;
            if (state !== WebSocket.OPEN && state !== WebSocket.CONNECTING) connect();
        };
        window.addEventListener('online', online);
        return () => {
            stopped = true;
            window.removeEventListener('online', online);
            if (retryRef.current) window.clearTimeout(retryRef.current);
            if (connectTimeoutRef.current !== undefined) window.clearTimeout(connectTimeoutRef.current);
            if (stableConnectionRef.current !== undefined) window.clearTimeout(stableConnectionRef.current);
            if (sendTimerRef.current !== undefined) window.clearTimeout(sendTimerRef.current);
            if (acknowledgementTimerRef.current !== undefined) window.clearTimeout(acknowledgementTimerRef.current);
            socketRef.current?.close(1000, 'leaving room');
        };
    }, [addMessage, capability, expiresAt, markRoomUnavailable, nickname, roomId, sendQueued]);

    useLayoutEffect(() => {
        const element = messageScrollRef.current;
        const anchor = scrollAnchorRef.current;
        if (element && anchor) {
            element.scrollTop = element.scrollHeight - anchor.height + anchor.top;
            scrollAnchorRef.current = null;
        } else if (atBottomRef.current && !searchValue) {
            messagesEndRef.current?.scrollIntoView({ block: 'end' });
        }
    }, [messages, searchValue]);

    useEffect(() => {
        if (!isExpired) return;
        socketRef.current?.close(1000, 'room expired');
        localStorage.removeItem(queueKey(roomId));
        queueRef.current = [];
        onLeave();
    }, [isExpired, onLeave, roomId]);

    const handleSendMessage = async () => {
        const content = inputValue.trim();
        if (!content || isExpired || isSending || roomUnavailable) return;
        if (queueRef.current.length >= MAX_PENDING_MESSAGES) {
            toast.error('Your offline message queue is full. Reconnect to send pending messages first.');
            return;
        }
        setIsSending(true);
        try {
            const id = crypto.randomUUID();
            const timestamp = Date.now();
            const replyTo = replyingTo?.id;
            const aad = messageAdditionalData(roomId, id, nickname, timestamp, replyTo);
            const { ciphertext, iv } = await encryptMessage(content, cryptoKey, aad);
            const message: Message = { id, ciphertext, iv, sender: nickname, timestamp, ...(replyTo ? { replyTo } : {}), decryptedContent: content };
            const nextQueue = [...queueRef.current, message];
            saveQueue(roomId, nextQueue);
            queueRef.current = nextQueue;
            knownMessageIdsRef.current.add(message.id);
            setMessages(previous => [...previous, message]);
            setInputValue('');
            setReplyingTo(null);
            sendQueued();
        } catch {
            toast.error('Message could not be saved securely on this device. Nothing was sent.');
        } finally {
            setIsSending(false);
        }
    };

    const sendRoomAction = (action: { kind: 'reaction'; messageId: string; emoji: string } | { kind: 'pin'; messageId: string }) => {
        const socket = socketRef.current;
        if (!socket || socket.readyState !== WebSocket.OPEN) {
            toast.error('Reconnect to update this message.');
            return;
        }
        socket.send(JSON.stringify({ type: 'action', action }));
    };

    const handleFileSelected = async (event: ChangeEvent<HTMLInputElement>) => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (!file) return;
        if (file.size > 2 * 1024 * 1024) {
            toast.error('Files must be 2 MB or smaller.');
            return;
        }
        if (isExpired || roomUnavailable || isUploadingFile) return;
        setIsUploadingFile(true);
        const id = crypto.randomUUID();
        const timestamp = Date.now();
        const aad = `${roomId}:file:${id}:${nickname}:${timestamp}`;
        try {
            const encrypted = await encryptRoomFile(file, cryptoKey, aad);
            const saved = await uploadRoomFile(roomId, capability, {
                id, name: file.name, mimeType: file.type || 'application/octet-stream',
                size: file.size, sender: nickname, timestamp, ...encrypted,
            });
            setSharedFiles(previous => previous.some(item => item.id === saved.id) ? previous : [...previous, saved].sort((a, b) => b.timestamp - a.timestamp));
            toast.success('Encrypted file shared with this room.');
        } catch (error) {
            const code = error instanceof Error ? error.message : '';
            toast.error(code === 'ROOM_FILE_LIMIT'
                ? 'This room has reached its shared file limit.'
                : code === 'FILE_TOO_LARGE'
                    ? 'Files must be 2 MB or smaller.'
                    : 'The file could not be shared. Check your connection and try again.');
        } finally { setIsUploadingFile(false); }
    };

    const handleFileDownload = async (fileId: string) => {
        const item = sharedFiles.find(file => file.id === fileId);
        if (!item || downloadingFileId) return;
        setDownloadingFileId(fileId);
        try {
            const envelope = await downloadRoomFile(roomId, capability, fileId);
            const aad = `${roomId}:file:${envelope.file.id}:${envelope.file.sender}:${envelope.file.timestamp}`;
            const blob = await decryptRoomFile(envelope.ciphertext, envelope.iv, cryptoKey, aad, envelope.file.mimeType);
            const url = URL.createObjectURL(blob);
            const anchor = document.createElement('a');
            anchor.href = url;
            anchor.download = envelope.file.name;
            document.body.append(anchor);
            anchor.click();
            anchor.remove();
            window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
        } catch {
            toast.error('The file could not be decrypted or downloaded.');
        } finally { setDownloadingFileId(null); }
    };

    const copyInvite = async () => {
        const savedInvite = sessionStorage.getItem(`phantom_link_${roomId}`);
        if (!savedInvite) {
            toast.error('This invite is no longer available in this tab. Create a new room to share another link.');
            return;
        }
        let inviteUrl: URL;
        try {
            const parsed = JSON.parse(savedInvite) as { invite: string };
            inviteUrl = new URL(parsed.invite);
        } catch {
            toast.error('The saved invite is invalid. Ask for a fresh invite.');
            return;
        }
        const inviteKey = new URLSearchParams(inviteUrl.hash.slice(1)).get('key');
        if (inviteUrl.origin !== window.location.origin
            || inviteUrl.pathname !== '/'
            || inviteUrl.searchParams.get('room') !== roomId
            || inviteUrl.searchParams.get('expiresAt') !== String(expiresAt)
            || !inviteKey) {
            toast.error('This saved invite does not match the current room. Ask for a fresh invite.');
            return;
        }
        try {
            await navigator.clipboard.writeText(inviteUrl.href);
            toast.success('Invite link copied. Share the separate six-character code with intended guests.');
        } catch {
            toast.error('Clipboard access is unavailable in this browser.');
        }
    };

    const copyRoomCode = async () => {
        if (!currentRoomCode) return;
        try {
            await navigator.clipboard.writeText(currentRoomCode);
            toast.success('Room code copied. Share it separately from the invite link.');
        } catch {
            toast.error('Clipboard access is unavailable in this browser.');
        }
    };

    const saveRoomName = async () => {
        const name = editedRoomName.trim();
        if (!name || !/^[\p{L}\p{N} _.-]{1,48}$/u.test(name)) {
            toast.error('Use 1–48 letters, numbers, spaces, periods, underscores, or hyphens.');
            return;
        }
        setIsUpdatingSettings(true);
        try {
            await updateRoomName(roomId, capability, name);
            setCurrentRoomName(name);
            const session = await loadSession();
            if (session) await saveSession({ ...session, roomName: name });
            toast.success('Room name updated for everyone.');
        } catch {
            toast.error('Room name could not be updated. Check your connection and try again.');
        } finally { setIsUpdatingSettings(false); }
    };

    const rotateJoinCode = async () => {
        if (!isHost) return;
        const nextCode = generateJoinCode();
        setIsUpdatingSettings(true);
        try {
            await rotateRoomCode(roomId, capability, nextCode);
            setCurrentRoomCode(nextCode);
            const session = await loadSession();
            if (session) await saveSession({ ...session, roomCode: nextCode });
            const savedInvite = sessionStorage.getItem(`phantom_link_${roomId}`);
            if (savedInvite) {
                try { sessionStorage.setItem(`phantom_link_${roomId}`, JSON.stringify({ ...(JSON.parse(savedInvite) as { invite: string }), code: nextCode })); }
                catch { /* The visible invite link remains usable with the new code. */ }
            }
            toast.success(`New join code: ${nextCode}. Existing members remain connected.`);
        } catch {
            toast.error('The join code could not be rotated. Try again when connected.');
        } finally { setIsUpdatingSettings(false); }
    };

    const statusText = roomUnavailable
        ? 'Invite expired'
        : connection === 'connected'
            ? 'Connected'
            : connection === 'offline'
                ? 'Offline · saved on this device'
                : connection === 'reconnecting'
                    ? 'Reconnecting…'
                    : 'Connecting…';
    const presenceText = participantsAvailable
        ? `${memberCount} online`
        : 'Presence unavailable';
    const toggleSettings = () => {
        setShowSettings(value => !value);
        if (window.matchMedia('(max-width: 760px)').matches) setMobileTab('members');
    };
    const closeSettings = () => {
        setShowSettings(false);
        if (window.matchMedia('(max-width: 760px)').matches) setMobileTab('chat');
    };

    const pinnedMessages = roomActions.filter(action => action.kind === 'pin' && action.active)
        .map(action => messages.find(message => message.id === action.messageId))
        .filter((message): message is Message => Boolean(message));

    return (
        <div className={`chat-shell mobile-tab-${mobileTab}`}>
                <aside className="chat-sidebar" aria-label="Rooms and direct messages">
                    <div className="workspace-switch">
                        <span className="brand-s" aria-hidden="true">S</span>
                        <span>phantom.</span>
                        <span className="workspace-chevron" aria-hidden="true">⌄</span>
                    </div>

                    <label className="room-search">
                        <Search size={16} aria-hidden="true" />
                        <input
                            ref={searchRef}
                            value={searchValue}
                            onChange={event => setSearchValue(event.target.value)}
                            onKeyDown={event => { if (event.key === 'Enter') void searchOlderHistory(); }}
                            placeholder="Search this room"
                            aria-label="Search messages in this room; press Enter to search older history"
                            aria-keyshortcuts="Meta+K Control+K"
                        />
                        <kbd>⌘K</kbd>
                    </label>
                    {historySearchStatus && <p className="history-search-status" role="status">{historySearchStatus}</p>}

                    <div className="sidebar-section">
                        <div className="sidebar-label">Rooms</div>
                        <div className="channel-row active">
                            <Hash size={18} aria-hidden="true" />
                            <span className="channel-copy">
                                <strong>{currentRoomName}</strong>
                                <small>{lastMessage?.decryptedContent ?? 'Private room is ready'}</small>
                            </span>
                            <time>{lastMessageTime}</time>
                            <i className="unread-dot" aria-label="Active room" />
                        </div>
                        <div className="room-note">Room {roomId.slice(0, 8)}</div>

                    </div>

                    <div className="sidebar-bottom">
                        <div className="user-card">
                            <div className="user-avatar">{nickname.slice(0, 1).toUpperCase()}</div>
                            <div className="user-meta">
                                <strong>{nickname}</strong>
                                <span className={connection === 'connected' && !roomUnavailable ? 'status-connected' : ''}>{statusText}</span>
                            </div>
                        </div>
                    </div>
                </aside>

                <main className="chat-main">
                    <header className="chat-topbar">
                        <div className="chat-title">
                            <Hash size={20} aria-hidden="true" />
                            <strong>{currentRoomName}</strong>
                            <span className="topbar-divider" />
                            <Users size={15} aria-hidden="true" />
                                <span className={connection === 'connected' && !roomUnavailable ? 'presence-online' : ''}>{presenceText}</span>
                        </div>
                        <div className="chat-actions">
                            <div className={`connection-pill ${roomUnavailable ? 'offline' : connection}`} role="status">
                                {connection === 'connected' && !roomUnavailable ? <Wifi size={14} /> : <WifiOff size={14} />}
                                <span>{statusText}</span>
                            </div>
                            <CountdownTimer formattedTime={formattedTime} isExpired={isExpired} timeLeft={timeLeft} />
                            <button type="button" title="Copy the private invite link" onClick={() => void copyInvite()} className="copy-invite-action">
                                <Copy size={14} /><span>Copy invite</span>
                            </button>
                            <button type="button" title="Room settings" onClick={toggleSettings} className="icon-button header-action" aria-label="Open room settings" aria-expanded={showSettings} aria-controls="room-settings-panel">
                                <Settings size={17} />
                            </button>
                            <button type="button" title="Leave this room" aria-label="Leave this room" onClick={onLeave} className="icon-button leave-button">
                                <LogOut size={18} />
                            </button>
                        </div>
                    </header>

                    <section ref={messageScrollRef} onScroll={handleMessageScroll} className="message-scroll" aria-label="Messages">
                        {roomUnavailable ? (
                            <div className="room-expired-state" role="status">
                                <div className="intro-icon"><Clock3 size={25} /></div>
                                <h1>This invite expired.</h1>
                                <p>Ask the room creator for a new invite to start another conversation.</p>
                                <button type="button" className="primary-button" onClick={onLeave}>Back to Phantom</button>
                            </div>
                        ) : (
                            <>
                                {messages.length === 0 && (
                                    <div className="channel-intro">
                                        <div className="intro-icon"><LockKeyhole size={23} /></div>
                                        <h1>{currentRoomName}</h1>
                                        <p>Messages are encrypted in your browser before the relay receives them.</p>
                                        <p className="invite-reminder">Invite guests with the private link and share the six-character room code separately.</p>
                                    </div>
                                )}

                                {connection !== 'connected' && (
                                    <div className="connection-help" role="status">
                                        {connectionMessage
                                            ? connectionMessage
                                            : !backendConfigured
                                            ? 'The chat service is not configured for this deployment. Messages will stay on this device until a service is available.'
                                            : connection === 'offline'
                                                ? 'You are offline. Encrypted messages stay on this device and will send when you reconnect.'
                                                : 'The chat server is reconnecting. Encrypted messages stay on this device while Phantom tries again.'}
                                    </div>
                                )}

                                <div className="system-message">You joined {currentRoomName}</div>
                                {presenceNotice && <div className="system-message" role="status">{presenceNotice}</div>}
                                <div className="message-list" aria-live="polite">
                                    {filteredMessages.map((message, index) => {
                                        const previous = filteredMessages[index - 1];
                                        const grouped = Boolean(previous
                                            && previous.sender === message.sender
                                            && message.timestamp - previous.timestamp < 5 * 60 * 1000
                                            && sameLocalDay(previous.timestamp, message.timestamp));
                                        return (
                                            <Fragment key={message.id}>
                                                {(!previous || !sameLocalDay(previous.timestamp, message.timestamp)) && (
                                                    <div className="date-divider"><span>{messageDateLabel(message.timestamp)}</span></div>
                                                )}
                                                <MessageBubble
                                                    message={message}
                                                    isOwn={message.sender === nickname}
                                                    isGrouped={grouped}
                                                    actions={roomActions.filter(action => action.messageId === message.id)}
                                                    replyTarget={message.replyTo ? messages.find(item => item.id === message.replyTo) : undefined}
                                                    onReply={setReplyingTo}
                                                    onReact={(messageId, emoji) => sendRoomAction({ kind: 'reaction', messageId, emoji })}
                                                    onPin={messageId => sendRoomAction({ kind: 'pin', messageId })}
                                                />
                                            </Fragment>
                                        );
                                    })}
                                    {searchValue && filteredMessages.length === 0 && (
                                        <p className="search-empty">No loaded messages match “{searchValue}”.</p>
                                    )}
                                    <div ref={messagesEndRef} />
                                </div>
                            </>
                        )}
                    </section>

                    <footer className="composer-area">
                        {isExpired || roomUnavailable ? (
                            <div className="expired-note"><LockKeyhole size={16} />This room is no longer accepting messages.</div>
                        ) : (
                            <>
                            {replyingTo && <div className="reply-composer-preview"><span>Replying to <strong>{replyingTo.sender}</strong>: {(replyingTo.decryptedContent ?? '').slice(0, 100)}</span><button type="button" onClick={() => setReplyingTo(null)} aria-label="Cancel reply">×</button></div>}
                            <form className="message-composer" onSubmit={event => { event.preventDefault(); void handleSendMessage(); }}>
                                <Textarea
                                    value={inputValue}
                                    onChange={event => setInputValue(event.target.value)}
                                    onKeyDown={event => {
                                        if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                                            event.preventDefault();
                                            void handleSendMessage();
                                        }
                                    }}
                                    placeholder="Write a message..."
                                    disabled={isSending}
                                    maxLength={4000}
                                    aria-label="Write a message"
                                    rows={1}
                                />
                                <div className="composer-buttons">
                                    <input ref={fileInputRef} type="file" hidden onChange={event => void handleFileSelected(event)} aria-label="Choose a file to share" />
                                    <button type="button" onClick={() => fileInputRef.current?.click()} className="icon-button" title={isUploadingFile ? 'Uploading encrypted file' : 'Attach a file'} aria-label="Attach a file" disabled={isUploadingFile || isExpired || roomUnavailable}>
                                        <Paperclip size={17} />
                                    </button>
                                    <button type="button" onClick={() => setShowEmojiPicker(value => !value)} className="icon-button" title="Add emoji" aria-label="Add emoji" aria-expanded={showEmojiPicker}>
                                        <Smile size={17} />
                                    </button>
                                    <button type="submit" className="composer-send" disabled={!inputValue.trim() || isSending} aria-label="Send message">
                                        <Send size={17} />
                                    </button>
                                </div>
                            </form>
                            {isUploadingFile && <p className="file-upload-status" role="status">Encrypting and sharing file…</p>}
                            {showEmojiPicker && <div className="composer-emoji-picker" role="group" aria-label="Choose emoji">{['😀', '😂', '🥰', '👍', '❤️', '🎉', '🤔', '🙏', '🔥', '😢', '👀', '✨'].map(emoji => <button type="button" key={emoji} onClick={() => { setInputValue(value => `${value}${emoji}`); setShowEmojiPicker(false); }}>{emoji}</button>)}</div>}
                            </>
                        )}
                        <p className="chat-trust-note"><LockKeyhole size={12} />Encrypted in your browser · retained in this room until expiry.</p>
                    </footer>
                </main>

                <aside className="details-sidebar" aria-label="Room details">
                    <section className="details-card members-card">
                        <h2>Members <span>{participantsAvailable ? memberCount : '—'}</span></h2>
                        <div className="member-group">Connected now</div>
                        {visibleParticipants.map(member => (
                            <div className="member-row" key={member.id}>
                                <i className="mini-avatar avatar-neutral">{member.name.slice(0, 1).toUpperCase()}</i>
                                <span>{member.name}</span>
                                {member.name === nickname && <b>You</b>}
                                <i className="online-dot" aria-label="Online" />
                            </div>
                        ))}
                        {!participantsAvailable
                            ? <p className="files-empty">Presence will return when the room connection is restored.</p>
                            : visibleParticipants.length === 0 && <p className="files-empty">No connected participants are reporting yet.</p>}
                    </section>

                    <section className="details-card security-card">
                        <div className="call-icon"><LockKeyhole size={17} /></div>
                        <h3>Private room access</h3>
                        <p>Guests need the invite and separate code. Display names are not verified. Encrypted room data is retained until the room expires.</p>
                        <button type="button" className="details-copy-button" onClick={() => void copyInvite()}><Copy size={15} />Copy room invite</button>
                        {currentRoomCode && <div className="room-access-code"><span>Room code: <strong>{currentRoomCode}</strong></span><button type="button" className="details-copy-button" onClick={() => void copyRoomCode()}><Copy size={14} />Copy code</button></div>}
                    </section>

                    {showSettings && <section id="room-settings-panel" className="details-card room-settings-card">
                        <div className="settings-heading"><h2>Room settings</h2><button type="button" onClick={closeSettings} aria-label="Close room settings">×</button></div>
                        {isHost ? <>
                            <label htmlFor="settings-room-name">Room name</label>
                            <input id="settings-room-name" value={editedRoomName} maxLength={48} onChange={event => setEditedRoomName(event.target.value)} />
                            <button type="button" className="details-copy-button" onClick={() => void saveRoomName()} disabled={isUpdatingSettings}>Save room name</button>
                            <p className="files-empty">A new code blocks future joins using the old code. Current members stay connected.</p>
                            <button type="button" className="details-copy-button" onClick={() => void rotateJoinCode()} disabled={isUpdatingSettings}>Rotate join code</button>
                        </> : <p className="files-empty">Only the room host can change settings. Ask them to rename the room or rotate its join code.</p>}
                    </section>}

                    <section className="details-card pinned-card">
                        <h2>Pinned messages <span>{pinnedMessages.length}</span></h2>
                        {pinnedMessages.length === 0 ? <p className="files-empty">Pin a message to keep it easy to find during this room.</p> : pinnedMessages.map(message => <button key={message.id} className="pinned-message-link" type="button" onClick={() => document.getElementById(`message-${message.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })}>{message.sender}: {(message.decryptedContent ?? '').slice(0, 72)}</button>)}
                    </section>

                    <section className="details-card files-card">
                        <div className="files-heading">
                            <h2>Shared files</h2>
                            <span>{sharedFiles.length} {sharedFiles.length === 1 ? 'item' : 'items'}</span>
                        </div>
                        {sharedFiles.length === 0
                            ? <p className="files-empty">No files shared yet. Attach a file to share it encrypted with this room.</p>
                            : <div className="shared-file-list">{sharedFiles.map(file => <div className="shared-file-row" key={file.id}>
                                <FileText size={17} aria-hidden="true" />
                                <div className="shared-file-meta"><strong title={file.name}>{file.name}</strong><span>{file.sender} · {file.size < 1024 * 1024 ? `${Math.max(1, Math.round(file.size / 1024))} KB` : `${(file.size / (1024 * 1024)).toFixed(1)} MB`}</span></div>
                                <button type="button" className="shared-file-download" onClick={() => void handleFileDownload(file.id)} disabled={downloadingFileId !== null || roomUnavailable} aria-label={`Download ${file.name}`} title="Download and decrypt">
                                    {downloadingFileId === file.id ? '…' : '↓'}
                                </button>
                            </div>)}</div>}
                    </section>
                </aside>

                <nav className="mobile-chat-tabs" aria-label="Chat sections">
                    <button type="button" className={mobileTab === 'rooms' ? 'selected' : ''} onClick={() => setMobileTab('rooms')}>
                        <Hash size={16} />Rooms
                    </button>
                    <button type="button" className={mobileTab === 'chat' ? 'selected' : ''} onClick={() => setMobileTab('chat')}>
                        <MessageCircle size={16} />Chat
                    </button>
                    <button type="button" className={mobileTab === 'members' ? 'selected' : ''} onClick={() => setMobileTab('members')}>
                        <Users size={16} />Members
                    </button>
                </nav>
        </div>
    );
}
