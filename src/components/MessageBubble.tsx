import { LockKeyhole, Pin, Reply, SmilePlus } from 'lucide-react';
import { useState } from 'react';
import type { Message, RoomAction } from '@/types/chat';

interface MessageBubbleProps {
    message: Message;
    isOwn: boolean;
    isGrouped?: boolean;
    actions: RoomAction[];
    replyTarget?: Message;
    onReply: (message: Message) => void;
    onReact: (messageId: string, emoji: string) => void;
    onPin: (messageId: string) => void;
}

function avatarTone(name: string) {
    const total = Array.from(name).reduce((sum, character) => sum + character.charCodeAt(0), 0);
    return ['avatar-secondary', 'avatar-success', 'avatar-danger', 'avatar-neutral'][total % 4];
}

export function MessageBubble({ message, isOwn, isGrouped = false, actions, replyTarget, onReply, onReact, onPin }: MessageBubbleProps) {
    const [showReactions, setShowReactions] = useState(false);
    const time = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' }).format(message.timestamp);
    const pinned = actions.some(action => action.kind === 'pin' && action.active);
    const reactionCounts = new Map<string, number>();
    for (const action of actions) if (action.kind === 'reaction' && action.active && action.emoji) {
        reactionCounts.set(action.emoji, (reactionCounts.get(action.emoji) ?? 0) + 1);
    }

    return (
        <article id={`message-${message.id}`} className={`chat-message${isOwn ? ' own-message' : ''}${isGrouped ? ' grouped-message' : ''}`}>
            {!isGrouped && <div className={`message-avatar ${isOwn ? 'avatar-neutral' : avatarTone(message.sender)}`} aria-hidden="true">
                {message.sender.slice(0, 1).toUpperCase()}
            </div>}
            <div className="message-content">
                {!isGrouped && <div className="message-heading">
                    <strong>{message.sender}</strong>
                    <time dateTime={new Date(message.timestamp).toISOString()}>{time}</time>
                    <LockKeyhole size={12} aria-label="Encrypted message" />
                </div>}
                {message.replyTo && <button type="button" className="reply-reference" onClick={() => replyTarget && document.getElementById(`message-${replyTarget.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })}>
                    Replying to {replyTarget ? `${replyTarget.sender}: ${replyTarget.decryptedContent ?? ''}` : 'an earlier message'}
                </button>}
                <p>{message.decryptedContent ?? 'Decrypting message…'}</p>
                {reactionCounts.size > 0 && <div className="message-reactions" aria-label="Message reactions">{[...reactionCounts].map(([emoji, count]) => <span key={emoji}>{emoji} {count}</span>)}</div>}
            </div>
            <div className="message-hover-actions" aria-label="Message actions">
                <button
                    type="button"
                    title="React to message"
                    aria-label={`React to ${message.sender}'s message`}
                    onClick={() => setShowReactions(value => !value)}
                >
                    <SmilePlus size={16} />
                </button>
                <button type="button" title={pinned ? 'Unpin message' : 'Pin message'} aria-label={pinned ? 'Unpin message' : 'Pin message'} onClick={() => onPin(message.id)}>
                    <Pin size={16} />
                </button>
                <button
                    type="button"
                    title="Reply to message"
                    aria-label={`Reply to ${message.sender}'s message`}
                    onClick={() => onReply(message)}
                >
                    <Reply size={16} />
                </button>
            </div>
            {showReactions && <div className="reaction-picker" role="group" aria-label="Choose a reaction">{['👍', '❤️', '😂', '🎉', '😮', '😢'].map(emoji => <button key={emoji} type="button" aria-label={`React ${emoji}`} onClick={() => { onReact(message.id, emoji); setShowReactions(false); }}>{emoji}</button>)}</div>}
        </article>
    );
}
