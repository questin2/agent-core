import Schema from '@deepseek-ai/schemastery';
import { Context } from '@deepseek-ai/cordis';

declare const name = "example-hello";
interface Config {
    greeting: string;
    maxRetries: number;
}
declare const Config: Schema<Config>;
declare const capabilities: {
    name: string;
    summary: string;
    triggers: string[];
    tags: string[];
    parameters: ({
        name: string;
        type: "string";
        required: boolean;
        description: string;
        default?: undefined;
    } | {
        name: string;
        type: "number";
        required: boolean;
        default: number;
        description: string;
    })[];
    handler(input: Record<string, unknown>, context: {
        logger: (message: string, data?: unknown) => void;
    }): {
        greeting: string;
        times: number;
    };
}[];
declare function apply(ctx: Context, config: Config): void;

export { Config, apply, capabilities, name };
