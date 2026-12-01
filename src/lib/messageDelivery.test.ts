import { describe, expect, it } from 'vitest';
import { MAX_SOCKET_BUFFERED_BYTES, MESSAGE_SEND_INTERVAL_MS, messageRetryDelay, nextQueuedMessage } from './messageDelivery';

describe('message delivery policy', () => {
    it('paces messages below the server burst limit', () => {
        expect(MESSAGE_SEND_INTERVAL_MS).toBeGreaterThanOrEqual(334);
        expect(MAX_SOCKET_BUFFERED_BYTES).toBeLessThan(1024 * 1024);
    });

    it('retries the oldest pending message before later messages', () => {
        const queue = [{ id: 'first' }, { id: 'second' }];
        expect(nextQueuedMessage(queue, null)?.id).toBe('first');
        expect(nextQueuedMessage(queue, 'first')).toBeUndefined();
    });

    it('uses capped exponential retry delay with jitter', () => {
        expect(messageRetryDelay(0, () => 0)).toBe(800);
        expect(messageRetryDelay(2, () => 0.5)).toBe(4_000);
        expect(messageRetryDelay(20, () => 1)).toBe(18_000);
    });
});
