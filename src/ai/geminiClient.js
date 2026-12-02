import { GoogleGenAI } from '@google/genai';
import { withRetry } from '../utils/retry.js';

/**
 * Classifies Gemini API errors into actionable categories without leaking credentials.
 * @param {any} error
 * @returns {{ code: string, retryable: boolean, tryFallback: boolean, userMessage: string }}
 */
export function classifyGeminiError(error) {
  const status = Number(error?.status ?? error?.httpStatus ?? error?.code);
  const msg = String(error?.message || '').toLowerCase();

  if (status === 401 || status === 403 || msg.includes('api key not valid')) {
    return {
      code: 'INVALID_API_KEY',
      retryable: false,
      tryFallback: false,
      userMessage:
        'My Gemini API key appears invalid or lacks permission. Please verify GEMINI_API_KEY in `.env`.',
    };
  }

  if (status === 404 || msg.includes('is not found') || msg.includes('not supported for generatecontent')) {
    return {
      code: 'MODEL_NOT_FOUND',
      retryable: false,
      tryFallback: true,
      userMessage: 'The configured Gemini model is unavailable for this API key.',
    };
  }

  if (status === 429 || msg.includes('quota') || msg.includes('resource_exhausted') || msg.includes('rate limit')) {
    return {
      code: 'RATE_LIMIT',
      retryable: true,
      tryFallback: true,
      userMessage:
        'Gemini API rate limit or free-tier quota was reached. Please wait a moment and try again.',
    };
  }

  if (status >= 500 || msg.includes('unavailable') || msg.includes('timeout')) {
    return {
      code: 'SERVICE_UNAVAILABLE',
      retryable: true,
      tryFallback: true,
      userMessage: 'Gemini API is temporarily unavailable. Please try again in a moment.',
    };
  }

  return {
    code: 'UNKNOWN_AI_ERROR',
    retryable: false,
    tryFallback: false,
    userMessage: 'I ran into an unexpected AI service error while understanding your request.',
  };
}

/**
 * Wrapper around @google/genai providing model fallback, retry with backoff, and safe error handling.
 */
export class GeminiClient {
  /**
   * @param {{
   *   apiKey: string,
   *   model: string,
   *   fallbackModels?: string[],
   *   logger?: { warn: Function, debug: Function, error: Function }
   * }} options
   */
  constructor(options) {
    this.ai = new GoogleGenAI({ apiKey: options.apiKey });
    this.models = Array.from(
      new Set([options.model, ...(options.fallbackModels || [])].filter(Boolean))
    );
    this.unavailableModels = new Set();
    this.logger = options.logger;
  }

  /**
   * Calls Gemini generateContent with automatic retry and fallback across configured models.
   *
   * @param {{
   *   contents: Array<object>,
   *   systemInstruction: string,
   *   functionDeclarations: Array<object>
   * }} params
   * @returns {Promise<{ response: any, modelUsed: string }>}
   */
  async generateWithTools({ contents, systemInstruction, functionDeclarations }) {
    const errors = [];
    const candidates = this.models.filter((m) => !this.unavailableModels.has(m));
    const orderedModels = candidates.length > 0 ? candidates : this.models;

    for (let i = 0; i < orderedModels.length; i++) {
      const model = orderedModels[i];
      try {
        const response = await withRetry(
          () =>
            this.ai.models.generateContent({
              model,
              contents,
              config: {
                systemInstruction,
                temperature: 0.2,
                tools:
                  functionDeclarations.length > 0
                    ? [{ functionDeclarations }]
                    : undefined,
              },
            }),
          {
            maxRetries: 1,
            baseDelayMs: 900,
            shouldRetry: (err) => classifyGeminiError(err).retryable,
            onRetry: (err, attempt, delayMs) => {
              this.logger?.warn(
                `Gemini transient error on ${model} (attempt ${attempt}, retrying in ${delayMs}ms): ${err.message}`
              );
            },
          }
        );

        return { response, modelUsed: model };
      } catch (err) {
        const info = classifyGeminiError(err);
        errors.push({ err, info });
        if (info.code === 'MODEL_NOT_FOUND') {
          this.unavailableModels.add(model);
        }
        this.logger?.warn(`Gemini model "${model}" failed (${info.code}): ${err.message}`);
        if (!info.tryFallback || i === orderedModels.length - 1) {
          break;
        }
      }
    }

    // Prefer surfacing quota/service/auth errors over 404 fallback noise
    const priority = ['INVALID_API_KEY', 'RATE_LIMIT', 'SERVICE_UNAVAILABLE', 'UNKNOWN_AI_ERROR', 'MODEL_NOT_FOUND'];
    for (const code of priority) {
      const match = errors.find((e) => e.info.code === code);
      if (match) throw match.err;
    }
    throw errors[errors.length - 1]?.err;
  }

  /**
   * Lists available Gemini models for diagnostics/verification.
   * @returns {Promise<string[]>}
   */
  async listAvailableModels() {
    const pager = await this.ai.models.list();
    const names = [];
    for await (const model of pager) {
      if (model?.name) {
        names.push(model.name.replace(/^models\//, ''));
      }
    }
    return names;
  }
}
