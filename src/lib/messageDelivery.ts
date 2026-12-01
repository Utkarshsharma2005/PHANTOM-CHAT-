export const MESSAGE_SEND_INTERVAL_MS = 400;
export const MAX_SOCKET_BUFFERED_BYTES = 256 * 1024;

export function messageRetryDelay(attempt: number, random = Math.random): number {
    const exponentialDelay = Math.min(15_000, 1_000 * 2 ** Math.min(Math.max(attempt, 0), 4));
    return Math.round(exponentialDelay * (0.8 + random() * 0.4));
}

export function nextQueuedMessage<T extends { id: string }>(queue: T[], inFlightId: string | null): T | undefined {
    const next = queue[0];
    return next && next.id !== inFlightId ? next : undefined;
}
