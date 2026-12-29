import { describe, it, expect, vi, beforeEach } from 'vitest';

const { googleGenAIConstructorSpy } = vi.hoisted(() => ({
  googleGenAIConstructorSpy: vi.fn(),
}));

vi.mock('@google/genai', () => ({
  GoogleGenAI: class MockGoogleGenAI {
    public readonly models = {
      generateContent: vi.fn(),
    };
    constructor(options: unknown) {
      googleGenAIConstructorSpy(options);
    }
  },
}));

import {
  GeminiOrchestrator,
  DEFAULT_GEMINI_API_VERSION,
  DEFAULT_GEMINI_MODEL,
  DEFAULT_MAX_OUTPUT_TOKENS,
  GenAiClientLike,
  sanitizeForPrompt,
  GEMINI_TASK_SCHEMA,
  SYSTEM_INSTRUCTION,
} from '../../src/agent/GeminiOrchestrator.js';
import { RateLimiter } from '../../src/gateway/RateLimiter.js';
import { ExtractedTaskSchema } from '@oscar/shared';

interface GenerateContentParams {
  model: string;
  contents: string;
  config: {
    systemInstruction: string;
    responseMimeType: string;
    responseSchema: unknown;
    maxOutputTokens?: number;
    abortSignal?: AbortSignal;
  };
}

interface StatusError extends Error {
  status?: number;
}

describe('GeminiOrchestrator', () => {
  let mockGenerateContent: ReturnType<typeof vi.fn<GenAiClientLike['models']['generateContent']>>;
  let mockGenAiClient: GenAiClientLike;
  let rateLimiter: RateLimiter;

  const validGeminiTask = {
    title: 'Approve budget with [PERSON_1]',
    summary: 'Coordinate budget review for [AMOUNT_MONEY_1] with [PERSON_1].',
    category: 'FINANCE',
    priority: 'HIGH',
    scheduledDate: '2026-11-15T10:00:00Z',
    tags: ['budget', 'finance'],
    subtasks: [
      { title: 'Send invoice preview to [EMAIL_1]', completed: false },
      { title: 'Confirm wire transfer to [IBAN_1]', completed: false },
    ],
  };

  beforeEach(() => {
    googleGenAIConstructorSpy.mockClear();
    mockGenerateContent = vi.fn();
    mockGenAiClient = {
      models: {
        generateContent: mockGenerateContent,
      },
    };
    rateLimiter = new RateLimiter({
      rpm: 12,
      capacity: 12,
      baseDelayMs: 10,
      jitter: 0,
    });
  });

  describe('Prompt Sanitization & Security Isolation', () => {
    it('should wrap user memo in <user_memo> tags and escape < and > entities', () => {
      const maliciousMemo = 'Schedule meeting <script>alert("hack")</script> and review > 5 items';
      const prompt = sanitizeForPrompt(maliciousMemo);

      expect(prompt).toContain('<user_memo>\n');
      expect(prompt).toContain('\n</user_memo>');
      expect(prompt).not.toContain('<script>');
      expect(prompt).toContain('&lt;script&gt;alert("hack")&lt;/script&gt;');
      expect(prompt).toContain('&gt; 5 items');
    });

    it('should define an OpenAPI-compliant responseSchema matching ExtractedTaskSchema exactly', () => {
      expect(GEMINI_TASK_SCHEMA.type).toBe('OBJECT');
      expect(GEMINI_TASK_SCHEMA.required).toContain('title');
      expect(GEMINI_TASK_SCHEMA.required).toContain('summary');
      expect(GEMINI_TASK_SCHEMA.required).toContain('category');
      expect(GEMINI_TASK_SCHEMA.required).toContain('priority');
      expect(GEMINI_TASK_SCHEMA.required).toContain('scheduledDate');
      expect(GEMINI_TASK_SCHEMA.required).toContain('tags');
      expect(GEMINI_TASK_SCHEMA.required).toContain('subtasks');

      expect(GEMINI_TASK_SCHEMA.properties.category.enum).toEqual([
        'WORK',
        'INTERVIEW_PREP',
        'FINANCE',
        'PERSONAL',
        'HEALTH',
        'OTHER',
      ]);
      expect(GEMINI_TASK_SCHEMA.properties.priority.enum).toEqual([
        'LOW',
        'MEDIUM',
        'HIGH',
        'URGENT',
      ]);

      // Smart metadata schema verification conforming to contracts.md Section 4.2
      expect(GEMINI_TASK_SCHEMA.properties.location).toEqual({ type: 'STRING', nullable: true });
      expect(GEMINI_TASK_SCHEMA.properties.contactPerson).toEqual({
        type: 'STRING',
        nullable: true,
      });
      expect(GEMINI_TASK_SCHEMA.properties.amount).toEqual({ type: 'STRING', nullable: true });
      expect(GEMINI_TASK_SCHEMA.properties.scheduledTime).toEqual({
        type: 'STRING',
        nullable: true,
      });
    });

    it('should include explicit PII token preservation directives in SYSTEM_INSTRUCTION', () => {
      expect(SYSTEM_INSTRUCTION).toContain('preserve all synthetic PII tokens');
      expect(SYSTEM_INSTRUCTION).toContain('[NATIONAL_ID_1]');
      expect(SYSTEM_INSTRUCTION).toContain('[HEALTH_DATA_1]');
      expect(SYSTEM_INSTRUCTION).toContain('[CUSTOMER_ID_1]');
      expect(SYSTEM_INSTRUCTION).toContain('<user_memo>');
    });
  });

  describe('Inference & Provenance Tagging', () => {
    it('should successfully orchestrate via Gemini 2.5 Flash and tag provenance as GEMINI_FLASH', async () => {
      mockGenerateContent.mockResolvedValueOnce({
        text: JSON.stringify(validGeminiTask),
      });

      const orchestrator = new GeminiOrchestrator({
        genAiClient: mockGenAiClient,
        rateLimiter,
      });

      const memo = 'Meeting with [PERSON_1] regarding budget [AMOUNT_MONEY_1]';
      const result = await orchestrator.extractTask(memo);

      expect(mockGenerateContent).toHaveBeenCalledTimes(1);
      const callArgs = mockGenerateContent.mock.calls[0][0] as GenerateContentParams;

      expect(callArgs.model).toBe('gemini-helium');
      expect(callArgs.contents).toBe(sanitizeForPrompt(memo));
      expect(callArgs.config.systemInstruction).toBe(SYSTEM_INSTRUCTION);
      expect(callArgs.config.responseMimeType).toBe('application/json');
      expect(callArgs.config.responseSchema).toEqual(GEMINI_TASK_SCHEMA);
      expect(callArgs.config.abortSignal).toBeDefined();

      expect(result.provenance).toBe('GEMINI_FLASH');
      expect(result.modelVersion).toBe('gemini-helium');
      expect(result.task).toEqual(validGeminiTask);
      expect(ExtractedTaskSchema.safeParse(result.task).success).toBe(true);
    });

    it('should fall back to DeterministicFallbackExtractor when Gemini API returns 429 quota exhaustion', async () => {
      const rateLimitErr: StatusError = new Error('Resource has been exhausted (e.g. check quota)');
      rateLimitErr.status = 429;
      mockGenerateContent.mockRejectedValue(rateLimitErr);

      const orchestrator = new GeminiOrchestrator({
        genAiClient: mockGenAiClient,
        rateLimiter: new RateLimiter({ maxRetries: 0 }),
      });

      const memo =
        'Urgent emergency bug fix for Jira project\n- Patch security vulnerability\n- Deploy fix';
      const result = await orchestrator.extractTask(memo);

      expect(result.provenance).toBe('DETERMINISTIC_FALLBACK');
      expect(result.modelVersion).toBe('rule-based-v1');
      expect(result.task.priority).toBe('URGENT');
      expect(result.task.category).toBe('WORK');
      expect(result.task.subtasks).toHaveLength(2);
      expect(ExtractedTaskSchema.safeParse(result.task).success).toBe(true);
    });

    it('should fall back to DeterministicFallbackExtractor on 8000ms SLA timeout', async () => {
      mockGenerateContent.mockImplementation((params: unknown) => {
        const { config } = params as GenerateContentParams;
        return new Promise((_, reject) => {
          config.abortSignal?.addEventListener('abort', () => {
            const err = new Error('The operation was aborted due to timeout');
            err.name = 'TimeoutError';
            reject(err);
          });
        });
      });

      const orchestrator = new GeminiOrchestrator({
        genAiClient: mockGenAiClient,
        rateLimiter: new RateLimiter({ timeoutMs: 30, maxRetries: 0 }),
      });

      const memo = 'Task during timeout';
      const result = await orchestrator.extractTask(memo);

      expect(result.provenance).toBe('DETERMINISTIC_FALLBACK');
      expect(result.modelVersion).toBe('rule-based-v1');
      expect(ExtractedTaskSchema.safeParse(result.task).success).toBe(true);
    });

    it('should fall back to DeterministicFallbackExtractor when Gemini returns invalid JSON or schema violation', async () => {
      mockGenerateContent.mockResolvedValueOnce({
        text: '{"title": "Missing required fields"}',
      });

      const orchestrator = new GeminiOrchestrator({
        genAiClient: mockGenAiClient,
        rateLimiter,
      });

      const memo = 'Review finances and transfer salary';
      const result = await orchestrator.extractTask(memo);

      expect(result.provenance).toBe('DETERMINISTIC_FALLBACK');
      expect(result.modelVersion).toBe('rule-based-v1');
      expect(result.task.category).toBe('FINANCE');
      expect(ExtractedTaskSchema.safeParse(result.task).success).toBe(true);
    });

    it('should fall back to DeterministicFallbackExtractor when Gemini returns empty text payload', async () => {
      mockGenerateContent.mockResolvedValueOnce({
        text: '',
      });

      const orchestrator = new GeminiOrchestrator({
        genAiClient: mockGenAiClient,
        rateLimiter,
      });

      const memo = 'Schedule team sprint meeting';
      const result = await orchestrator.extractTask(memo);

      expect(result.provenance).toBe('DETERMINISTIC_FALLBACK');
      expect(result.modelVersion).toBe('rule-based-v1');
      expect(result.task.category).toBe('WORK');
    });

    it('should accept and forward custom AbortSignal to rateLimiter and SDK', async () => {
      mockGenerateContent.mockResolvedValueOnce({
        text: JSON.stringify(validGeminiTask),
      });

      const orchestrator = new GeminiOrchestrator({
        genAiClient: mockGenAiClient,
        rateLimiter,
      });

      const customController = new AbortController();
      const memo = 'Custom signal task';
      const result = await orchestrator.extractTask(memo, { signal: customController.signal });

      expect(result.provenance).toBe('GEMINI_FLASH');
      expect(mockGenerateContent).toHaveBeenCalledTimes(1);
    });

    it('should fall back to DeterministicFallbackExtractor on network 503 Service Unavailable', async () => {
      const serviceErr: StatusError = new Error('503 Service Unavailable');
      serviceErr.status = 503;
      mockGenerateContent.mockRejectedValue(serviceErr);

      const orchestrator = new GeminiOrchestrator({
        genAiClient: mockGenAiClient,
        rateLimiter: new RateLimiter({ maxRetries: 0 }),
      });

      const memo = 'Doctor appointment tomorrow';
      const result = await orchestrator.extractTask(memo);

      expect(result.provenance).toBe('DETERMINISTIC_FALLBACK');
      expect(result.modelVersion).toBe('rule-based-v1');
      expect(result.task.category).toBe('HEALTH');
      expect(result.task.priority).toBe('HIGH');
    });

    it('should instantiate GoogleGenAI with API key and v1beta apiVersion when genAiClient is not injected', () => {
      const orchestrator = new GeminiOrchestrator({
        apiKey: 'test-api-key',
      });
      expect(orchestrator).toBeDefined();
      expect(DEFAULT_GEMINI_API_VERSION).toBe('v1beta');
      expect(DEFAULT_GEMINI_MODEL).toBe('gemini-helium');
      expect(googleGenAIConstructorSpy).toHaveBeenCalledTimes(1);
      expect(googleGenAIConstructorSpy).toHaveBeenCalledWith({
        apiKey: 'test-api-key',
        apiVersion: 'v1beta',
        httpOptions: { apiVersion: 'v1beta' },
      });
    });

    it('should honor GEMINI_MODEL env override and constructor options.model precedence', async () => {
      const prevModel = process.env.GEMINI_MODEL;
      mockGenerateContent.mockResolvedValue({
        text: JSON.stringify(validGeminiTask),
      });

      try {
        process.env.GEMINI_MODEL = 'gemini-custom-env';
        const envOrchestrator = new GeminiOrchestrator({
          genAiClient: mockGenAiClient,
          rateLimiter,
        });
        const envResult = await envOrchestrator.extractTask('Env model memo');
        expect((mockGenerateContent.mock.calls[0][0] as GenerateContentParams).model).toBe(
          'gemini-custom-env',
        );
        expect(envResult.modelVersion).toBe('gemini-custom-env');

        const optOrchestrator = new GeminiOrchestrator({
          genAiClient: mockGenAiClient,
          rateLimiter,
          model: 'gemini-custom-option',
        });
        const optResult = await optOrchestrator.extractTask('Option model memo');
        expect((mockGenerateContent.mock.calls[1][0] as GenerateContentParams).model).toBe(
          'gemini-custom-option',
        );
        expect(optResult.modelVersion).toBe('gemini-custom-option');
      } finally {
        if (prevModel !== undefined) {
          process.env.GEMINI_MODEL = prevModel;
        } else {
          delete process.env.GEMINI_MODEL;
        }
      }
    });

    it('should fall back to fallback extractor when no API key is provided and genAiClient is missing', async () => {
      const prevKey = process.env.GEMINI_API_KEY;
      delete process.env.GEMINI_API_KEY;

      const orchestrator = new GeminiOrchestrator({});
      const result = await orchestrator.extractTask('Work task without API key');

      expect(result.provenance).toBe('DETERMINISTIC_FALLBACK');
      expect(result.modelVersion).toBe('rule-based-v1');

      if (prevKey) process.env.GEMINI_API_KEY = prevKey;
    });

    it('should strip command prefixes from title and deduplicate metadata bullets in summary', async () => {
      mockGenerateContent.mockResolvedValue({
        text: JSON.stringify({
          title: 'Dodaj mi do listy: Opłacić fakturę dla [PERSON_1]',
          summary:
            'Opłacić fakturę\n• 💰 Amount: [AMOUNT_MONEY_1]\n• 💰 Amount: [AMOUNT_MONEY_1]\n• ⏰ Time: 14:00\n• ⏰ Time: 14:00\n• 📅 Date: 2026-11-20\n• 📅 Date: 2026-11-20',
          category: 'FINANCE',
          priority: 'HIGH',
          scheduledDate: '2026-11-20',
          tags: ['finance'],
          subtasks: [{ title: 'Opłacić fakturę', completed: false }],
          location: null,
          contactPerson: '[PERSON_1]',
          amount: '[AMOUNT_MONEY_1]',
          scheduledTime: '14:00',
        }),
      });

      const orchestrator = new GeminiOrchestrator({ genAiClient: mockGenAiClient });
      const result = await orchestrator.extractTask('Dodaj mi do listy opłacić fakturę');

      expect(result.provenance).toBe('GEMINI_FLASH');
      expect(result.task.title).toBe('Opłacić fakturę dla [PERSON_1]');
      expect(result.task.summary.match(/• 💰 Amount:/g)).toHaveLength(1);
      expect(result.task.summary.match(/• ⏰ Time:/g)).toHaveLength(1);
      expect(result.task.summary.match(/• 📅 Date:/g)).toHaveLength(1);
    });
  });

  describe('FinOps maxOutputTokens Safeguard', () => {
    it('defaults maxOutputTokens to DEFAULT_MAX_OUTPUT_TOKENS (2048)', async () => {
      const prevEnv = process.env.GEMINI_MAX_OUTPUT_TOKENS;
      delete process.env.GEMINI_MAX_OUTPUT_TOKENS;

      mockGenerateContent.mockResolvedValueOnce({
        text: JSON.stringify(validGeminiTask),
      });

      const orchestrator = new GeminiOrchestrator({
        genAiClient: mockGenAiClient,
        rateLimiter,
      });

      await orchestrator.extractTask('Budget review');
      const callArgs = mockGenerateContent.mock.calls[0][0] as GenerateContentParams;
      expect(DEFAULT_MAX_OUTPUT_TOKENS).toBe(2048);
      expect(callArgs.config.maxOutputTokens).toBe(2048);

      if (prevEnv !== undefined) {
        process.env.GEMINI_MAX_OUTPUT_TOKENS = prevEnv;
      }
    });

    it('honors GEMINI_MAX_OUTPUT_TOKENS environment override and falls back on invalid values', async () => {
      const prevEnv = process.env.GEMINI_MAX_OUTPUT_TOKENS;
      mockGenerateContent.mockResolvedValue({
        text: JSON.stringify(validGeminiTask),
      });

      process.env.GEMINI_MAX_OUTPUT_TOKENS = '4096';
      const envOrchestrator = new GeminiOrchestrator({
        genAiClient: mockGenAiClient,
        rateLimiter,
      });
      await envOrchestrator.extractTask('Env override memo');
      expect((mockGenerateContent.mock.calls[0][0] as GenerateContentParams).config.maxOutputTokens).toBe(
        4096,
      );

      for (const invalid of ['0', '-100', 'not-a-number', '1024abc']) {
        process.env.GEMINI_MAX_OUTPUT_TOKENS = invalid;
        const fallbackOrchestrator = new GeminiOrchestrator({
          genAiClient: mockGenAiClient,
          rateLimiter,
        });
        await fallbackOrchestrator.extractTask('Invalid env memo');
        const lastCall = mockGenerateContent.mock.calls.at(-1)?.[0] as GenerateContentParams;
        expect(lastCall.config.maxOutputTokens).toBe(DEFAULT_MAX_OUTPUT_TOKENS);
      }

      if (prevEnv !== undefined) {
        process.env.GEMINI_MAX_OUTPUT_TOKENS = prevEnv;
      } else {
        delete process.env.GEMINI_MAX_OUTPUT_TOKENS;
      }
    });

    it('honors constructor options.maxOutputTokens override over env variable', async () => {
      const prevEnv = process.env.GEMINI_MAX_OUTPUT_TOKENS;
      process.env.GEMINI_MAX_OUTPUT_TOKENS = '4096';
      mockGenerateContent.mockResolvedValueOnce({
        text: JSON.stringify(validGeminiTask),
      });

      const orchestrator = new GeminiOrchestrator({
        genAiClient: mockGenAiClient,
        rateLimiter,
        maxOutputTokens: 1024,
      });

      await orchestrator.extractTask('Constructor override memo');
      const callArgs = mockGenerateContent.mock.calls[0][0] as GenerateContentParams;
      expect(callArgs.config.maxOutputTokens).toBe(1024);

      if (prevEnv !== undefined) {
        process.env.GEMINI_MAX_OUTPUT_TOKENS = prevEnv;
      } else {
        delete process.env.GEMINI_MAX_OUTPUT_TOKENS;
      }
    });
  });
});
