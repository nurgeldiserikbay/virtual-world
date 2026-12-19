/** Correlated worker RPCs have a bounded lifetime; late replies are ignored. */
export declare class PendingVoRequests<T> {
    private readonly timeoutMs;
    private readonly report;
    private readonly waiting;
    constructor(timeoutMs: number, report: (message: string) => void);
    request(id: number, send: () => void): Promise<T | null>;
    complete(id: number, value: T | null, error?: string): void;
    cancelAll(): void;
}
