import { describe, expect, it } from 'vitest';

import {
  diagnoseEmptyTranslation,
  diagnoseSetupFailure,
  formatSetupFailureReport,
} from './setup-diagnostics';
import { createApiError } from '@/providers/base';
import { formatHttpStatusMessage } from '@/utils/error-handler';

const ctx = { providerLabel: 'Gemini', model: 'gemini-2.5-flash' };

function httpError(status: number, body: string): Error {
  const error = createApiError(body, 'OpenAI-Compatible', status);
  return error;
}

describe('diagnoseSetupFailure', () => {
  it('treats HTTP 401 as an invalid key and says how to fix it', () => {
    const d = diagnoseSetupFailure(
      httpError(401, 'Incorrect API key provided'),
      ctx
    );
    expect(d.stage).toBe('key');
    expect(d.stageLabel).toBe('API Key 无效');
    expect(d.status).toBe(401);
    expect(d.headline).toContain('Gemini');
    expect(d.fixes.join(' ')).toContain('重新复制');
  });

  it('treats HTTP 403 as a key/permission failure', () => {
    const d = diagnoseSetupFailure(httpError(403, 'Forbidden'), ctx);
    expect(d.stage).toBe('key');
    expect(d.explanation).toContain('权限');
  });

  it('treats a missing key as not sent', () => {
    const d = diagnoseSetupFailure(
      new Error('请配置 OpenAI-Compatible API 密钥'),
      ctx
    );
    expect(d.stage).toBe('key');
    expect(d.stageLabel).toBe('还没填 API Key');
  });

  it('treats a 429 with insufficient_quota as quota, not rate limit', () => {
    const d = diagnoseSetupFailure(
      httpError(429, 'insufficient_quota: exceeded your current quota'),
      ctx
    );
    expect(d.stage).toBe('quota');
    expect(d.fixes.join(' ')).toContain('余额');
  });

  it('treats a plain 429 as rate limiting and tells the user to retry', () => {
    const d = diagnoseSetupFailure(httpError(429, 'rate limit exceeded'), ctx);
    expect(d.stage).toBe('service');
    expect(d.stageLabel).toBe('请求太频繁');
    expect(d.fixes[0]).toContain('重试');
  });

  it('treats HTTP 404 as the wrong model', () => {
    const d = diagnoseSetupFailure(
      httpError(404, 'model not found: gemini-2.5-flash'),
      ctx
    );
    expect(d.stage).toBe('model');
    expect(d.stageLabel).toBe('模型不可用');
    expect(d.headline).toContain('gemini-2.5-flash');
  });

  it('treats timeouts and DNS failures as network problems', () => {
    const timeout = diagnoseSetupFailure(
      new Error(formatHttpStatusMessage(408, 'request timed out')),
      ctx
    );
    expect(timeout.stage).toBe('network');
    expect(timeout.stageLabel).toBe('连不上服务商');

    const dns = diagnoseSetupFailure(
      new Error(
        '无法连接 https://generativelanguage.googleapis.com：getaddrinfo ENOTFOUND'
      ),
      ctx
    );
    expect(dns.stage).toBe('network');
    // The endpoint is stripped from the technical detail.
    expect(dns.detail ?? '').not.toContain('https://');
  });

  it('treats a 5xx as the provider being down', () => {
    const d = diagnoseSetupFailure(httpError(503, 'upstream busy'), ctx);
    expect(d.stage).toBe('service');
    expect(d.stageLabel).toBe('服务商暂时故障');
  });

  it('treats a 400 mentioning images as the model not accepting images', () => {
    const d = diagnoseSetupFailure(
      httpError(400, 'model does not support image input'),
      ctx
    );
    expect(d.stage).toBe('model');
    expect(d.fixes.join(' ')).toContain('预设');
  });

  it('treats a schema failure as the model answering in the wrong format', () => {
    const d = diagnoseSetupFailure(
      new Error('翻译结果解析失败: unexpected token'),
      ctx
    );
    expect(d.stage).toBe('model');
    expect(d.stageLabel).toBe('模型回答的格式不对');
  });

  it('falls back to an unknown diagnosis that still gives next steps', () => {
    const d = diagnoseSetupFailure(new Error('weird gateway answer'), ctx);
    expect(d.stage).toBe('unknown');
    expect(d.fixes.length).toBeGreaterThan(0);
  });

  it('describes an empty translation result as a model problem', () => {
    const d = diagnoseEmptyTranslation(ctx);
    expect(d.stage).toBe('model');
    expect(d.stageLabel).toBe('模型没有认出文字');
    expect(d.explanation).toContain('Key 和网络都没问题');
  });
});

describe('formatSetupFailureReport', () => {
  it('contains the diagnosis but never a credential or endpoint', () => {
    const secret = ['sk', 'test', '1234567890abcdef'].join('-');
    const d = diagnoseSetupFailure(
      httpError(401, `Incorrect API key provided: ${secret}`),
      ctx
    );
    const report = formatSetupFailureReport(d, ctx);
    expect(report).toContain('API Key 无效');
    expect(report).toContain('Gemini');
    expect(report).not.toContain(secret);
    expect(report).not.toContain('http');
  });
});
