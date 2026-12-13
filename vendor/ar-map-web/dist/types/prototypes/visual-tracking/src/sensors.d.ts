import type { ImuSample } from './imu.ts';
export type ImuApi = 'generic-sensor' | 'devicemotion' | 'none';
export interface ImuSourceInfo {
    api: ImuApi;
    requestedHz: number;
    /** Why the preferred API was not used / why there is no IMU. */
    notes: string[];
}
export interface ImuSource {
    info: ImuSourceInfo;
    stop(): void;
}
/** Start the best available IMU source; `none` when the phone/browser has none or permission is refused. */
export declare function startImu(onSample: (s: ImuSample) => void, hz?: number): Promise<ImuSource>;
/** Rate tracker for the UI. */
export declare class RateMeter {
    private times;
    add(t: number): void;
    get hz(): number;
}
