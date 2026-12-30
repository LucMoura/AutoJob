import pino, { type Logger, type LoggerOptions } from 'pino';

export type { Logger } from 'pino';

export interface CreateLoggerOptions {
  level?: string;
  bindings?: Record<string, unknown>;
  destination?: pino.DestinationStream;
}

const REDACT_PATHS = [
  'req.headers.authorization',
  "req.headers['x-api-token']",
  'req.headers.cookie',
  '*.authorization',
  '*.cookie',
  '*.token',
  '*.password',
  '*.secret',
  '*.file',
  '*.buffer',
  '*.parsedResume',
  '*.parsedData',
  '*.parsed_data',
  '*.rawExcerpt',
  '*.raw_excerpt',
  '*.extractedText',
  '*.rawText',
  '*.raw_text',
  '*.text',
  '*.email',
  '*.phone',
  '*.fullName',
  '*.links',
  '*.name',
  '*.location',
  '*.headline',
  'headers.authorization',
  'headers["x-api-token"]',
  'headers.cookie',
];

export function createLogger(
  component: string,
  bindings?: Record<string, unknown>,
  options: CreateLoggerOptions = {},
): Logger {
  const level =
    options.level ?? process.env.LOG_LEVEL ?? (process.env.NODE_ENV === 'test' ? 'silent' : 'info');
  const pinoOptions: LoggerOptions = {
    name: component,
    level,
    redact: {
      paths: REDACT_PATHS,
      censor: '[REDACTED]',
    },
    base: { component, ...bindings },
    timestamp: pino.stdTimeFunctions.isoTime,
  };
  return options.destination ? pino(pinoOptions, options.destination) : pino(pinoOptions);
}
