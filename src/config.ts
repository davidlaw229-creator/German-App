/** All tunable constants live here. Change the model in ONE place: MODEL. */

/** Gemini Live native-audio model. Docs: https://ai.google.dev/gemini-api/docs/live-guide */
export const MODEL = 'gemini-3.8-live';

export const API_HOST = 'generativelanguage.googleapis.com';
/** Ephemeral tokens are a v1alpha feature. */
export const API_VERSION = 'v1alpha';
export const TOKEN_URL = `https://${API_HOST}/${API_VERSION}/auth_tokens`;
export const LIVE_WS_URL = `wss://${API_HOST}/ws/google.ai.generativelanguage.${API_VERSION}.GenerativeService.BidiGenerateContentConstrained`;

export const INPUT_SAMPLE_RATE = 16000;
export const OUTPUT_SAMPLE_RATE = 24000;

/** Context window compression: compress before the native-audio window fills. */
export const COMPRESSION_TRIGGER_TOKENS = 25600;
export const COMPRESSION_TARGET_TOKENS = 12800;

export const DEFAULT_SILENCE_MS = 800;
export const MAX_RECONNECT_ATTEMPTS = 5;
export const BACKUP_REMINDER_DAYS = 7;
export const STUDENT_NAME = 'David';
