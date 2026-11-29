export interface Message {
    id: string;
    ciphertext: string;
    iv: string;
    sender: string;
    timestamp: number;
    replyTo?: string;
    decryptedContent?: string;
}

export interface RoomAction {
    kind: 'reaction' | 'pin';
    messageId: string;
    emoji?: string;
    actor: string;
    active: boolean;
    updatedAt: number;
}
