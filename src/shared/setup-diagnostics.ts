/**
 * Turn a failed setup test into something a non-technical reader can act on.
 *
 * The wizard sends one sample page to the service the user chose and shows
 * whatever comes back. A raw provider error ("[HTTP 401] OpenAI-Compatible:
 * invalid api key") answers none of the three questions the reader actually
 * has: which step failed, is it my key / my network / the model, and what do
 * I do next. This module answers those three questions in plain Chinese and
 * keeps the provider's own words in a collapsible technical detail.
 *
 * Nothing here touches the network or reads configuration. The API key is
 * never passed in, and the detail is stripped of endpoints and anything that
 * looks like a credential before it is returned, because the wizard offers a
 * 「复制诊断信息」 button and that text is meant to be pasted into a chat.
 */

import {
  extractErrorStatus,
  parseHttpStatusFromMessage,
  redactEndpointAddresses,
  stripHttpStatusMarker,
} from '@/utils/error-handler';
import { getErrorMessage } from '@/utils/error-message';
import { looksLikeSecret } from './diagnostics';

/**
 * Which part of the chain failed.
 *
 * Deliberately coarse: the label the reader sees is the fine part
 * (`stageLabel`), and the code only cares about the place to look.
 */
export type SetupFailureStage =
  | 'key'
  | 'quota'
  | 'network'
  | 'model'
  | 'service'
  | 'unknown';

export interface SetupFailureContext {
  /** The service name the user picked from the presets. Never a secret. */
  providerLabel?: string;
  /** The model the preset filled in. */
  model?: string;
}

export interface SetupFailureDiagnosis {
  stage: SetupFailureStage;
  /** Short name of the step that failed, e.g. 「API Key 无效」. */
  stageLabel: string;
  /** One plain sentence: what happened. */
  headline: string;
  /** Why it happened, in words that do not assume HTTP knowledge. */
  explanation: string;
  /** Ordered things the reader can try, most likely fix first. */
  fixes: string[];
  /** The provider's own message, redacted and truncated; null when empty. */
  detail: string | null;
  /** HTTP status behind the failure, when there was one. */
  status: number | null;
}

const MAX_DETAIL_LENGTH = 240;

function normalizeError(error: unknown): {
  message: string;
  status: number | null;
} {
  const raw =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : getErrorMessage(error);
  const status = extractErrorStatus(error) ?? parseHttpStatusFromMessage(raw);
  return {
    message: stripHttpStatusMarker(raw).trim(),
    status: typeof status === 'number' ? status : null,
  };
}

/**
 * The provider's words, safe to show and copy.
 *
 * Endpoints are replaced because the user may paste this report somewhere
 * public, and a credential-shaped string is dropped entirely rather than
 * passed through a filter that might miss a format.
 */
function sanitizeDetail(message: string): string | null {
  const redacted = redactEndpointAddresses(message).trim();
  if (!redacted) {
    return null;
  }
  if (looksLikeSecret(redacted)) {
    return '（原始信息看起来含有密钥或网址，已省略）';
  }
  return redacted.slice(0, MAX_DETAIL_LENGTH);
}

function looksLikeQuotaExhausted(text: string): boolean {
  return (
    text.includes('insufficient_quota') ||
    text.includes('insufficient quota') ||
    text.includes('quota exceeded') ||
    text.includes('exceeded your current quota') ||
    text.includes('billing') ||
    text.includes('余额不足') ||
    text.includes('余额已用完') ||
    text.includes('额度已用完') ||
    text.includes('额度用完') ||
    text.includes('额度或余额') ||
    text.includes('账户额度') ||
    text.includes('欠费')
  );
}

function looksLikeAuthMessage(text: string): boolean {
  return (
    text.includes('invalid api key') ||
    text.includes('invalid_api_key') ||
    text.includes('incorrect api key') ||
    text.includes('api key not valid') ||
    text.includes('api_key_invalid') ||
    text.includes('unauthorized') ||
    text.includes('authentication') ||
    text.includes('invalid x-api-key') ||
    text.includes('permission denied')
  );
}

function looksLikeMissingKeyMessage(text: string): boolean {
  return (
    text.includes('api key is required') ||
    text.includes('请配置') ||
    text.includes('密钥格式无效') ||
    text.includes('api key格式无效') ||
    text.includes('api key 格式无效')
  );
}

function looksLikeModelMissing(text: string): boolean {
  return (
    text.includes('model not found') ||
    text.includes('model_not_found') ||
    text.includes('does not exist') ||
    text.includes('no such model') ||
    text.includes('模型不存在') ||
    text.includes('模型未找到') ||
    text.includes('unknown model')
  );
}

function looksLikeNetwork(text: string): boolean {
  return (
    text.includes('timeout') ||
    text.includes('timed out') ||
    text.includes('超时') ||
    text.includes('econnrefused') ||
    text.includes('enotfound') ||
    text.includes('econnreset') ||
    text.includes('etimedout') ||
    text.includes('eai_again') ||
    text.includes('getaddrinfo') ||
    text.includes('failed to fetch') ||
    text.includes('fetch failed') ||
    text.includes('networkerror') ||
    text.includes('network request failed') ||
    text.includes('load failed') ||
    text.includes('无法连接') ||
    text.includes('网络错误') ||
    text.includes('certificate') ||
    text.includes('ssl') ||
    text.includes('tls')
  );
}

function looksLikeParseFailure(text: string): boolean {
  return (
    text.includes('解析失败') ||
    text.includes('unexpected token') ||
    text.includes('not valid json') ||
    text.includes('invalid json') ||
    text.includes('json.parse') ||
    text.includes('textareas') ||
    text.includes('empty response') ||
    text.includes('returned no data') ||
    text.includes('parse')
  );
}

function looksLikeVisionRejection(text: string): boolean {
  return (
    text.includes('image') ||
    text.includes('vision') ||
    text.includes('multimodal') ||
    text.includes('不支持') ||
    text.includes('unsupported') ||
    text.includes('invalid_content')
  );
}

/**
 * Classify a failed sample translation.
 *
 * The order matters: a 401 whose body happens to mention "model" is still a
 * key problem, and a timeout message that quotes a URL is still a network
 * problem. Status codes are checked before keywords because they are the
 * provider's own verdict.
 */
export function diagnoseSetupFailure(
  error: unknown,
  context: SetupFailureContext = {}
): SetupFailureDiagnosis {
  const provider = context.providerLabel?.trim() || '服务商';
  const model = context.model?.trim() || '当前模型';
  const { message, status } = normalizeError(error);
  const lower = message.toLowerCase();
  const detail = sanitizeDetail(message);

  const make = (
    stage: SetupFailureStage,
    stageLabel: string,
    headline: string,
    explanation: string,
    fixes: string[]
  ): SetupFailureDiagnosis => ({
    stage,
    stageLabel,
    headline,
    explanation,
    fixes,
    detail,
    status,
  });

  if (looksLikeMissingKeyMessage(lower)) {
    return make(
      'key',
      '还没填 API Key',
      '还没有可用的 API Key，请求没有发出去。',
      '配置里没有填 Key，或者填的 Key 太短，不像是一串完整的密钥。',
      [
        '回到上一步，把服务商给你的 API Key 完整复制并粘贴进来',
        '注意前后不要带空格或换行',
      ]
    );
  }

  if (
    (status === 401 || status === 403 || looksLikeAuthMessage(lower)) &&
    !looksLikeQuotaExhausted(lower)
  ) {
    return make(
      'key',
      'API Key 无效',
      `${provider} 不认这把 API Key${status ? `（HTTP ${status}）` : ''}。`,
      status === 403
        ? '请求已经送到服务商，但对方拒绝了：可能是 Key 已被删除或停用，也可能是这把 Key 没有调用这个模型的权限。'
        : '请求已经送到服务商，但对方拒绝了这把 Key：可能是复制时少了几位、Key 已经被删除或重新生成过，或者账户还没有开通这个服务。',
      [
        `回到上一步，点「去 ${provider} 获取 API Key」重新复制一次，确认中间没有断开`,
        '去服务商后台确认这把 Key 还处于启用状态；如果重新生成过，旧 Key 会立刻失效',
        '确认账户已完成验证，或者已经开通了按量计费',
        '还是不行就换一个服务商试试',
      ]
    );
  }

  if (
    status === 402 ||
    (looksLikeQuotaExhausted(lower) &&
      (status === 429 || status === 402 || status === null))
  ) {
    return make(
      'quota',
      '账户额度用完',
      `${provider} 提示账户余额或额度不足。`,
      'Key 本身是有效的，但这个账户的免费额度或余额已经用完。这不是网络问题，等一会儿也不会恢复。',
      [
        '去服务商后台看看余额或免费额度，充值或开通按量计费',
        '或者换一个服务商：很多服务商给新账号送免费额度',
        '有另一把 Key 的话，回到上一步换一把再试',
      ]
    );
  }

  if (status === 429) {
    return make(
      'service',
      '请求太频繁',
      `${provider} 现在请求太频繁（HTTP 429）。`,
      'Key 没问题，是服务商在限流：可能同一时间请求太多，或者新账号、免费额度有每分钟次数限制。',
      [
        '等 30 秒左右，点「重试一次」',
        '如果一直这样，换一个服务商或者过一会儿再试',
      ]
    );
  }

  if (status === 404 || looksLikeModelMissing(lower)) {
    return make(
      'model',
      '模型不可用',
      `${provider} 找不到模型「${model}」${status ? `（HTTP ${status}）` : ''}。`,
      '地址是通的，但对方说没有这个模型：可能这个账号或地区还没开放它，也可能模型名已经变了。',
      [
        '点「换一个服务商」，选别的预设再试',
        `如果坚持用 ${provider}，去它的控制台确认「${model}」是否可用`,
      ]
    );
  }

  if (status === 422) {
    return make(
      'service',
      '示例页被内容审核拦下',
      `${provider} 拒绝处理这张示例图（HTTP 422）。`,
      '服务商的内容审核把这张图拦下来了。这种情况很少见，换一张图或换一家服务商通常就好了。',
      ['点「重试一次」', '如果还是不行，换一个服务商']
    );
  }

  if (status !== null && status >= 500 && status <= 599) {
    return make(
      'service',
      '服务商暂时故障',
      `${provider} 的服务器出错了（HTTP ${status}）。`,
      '这不是你的网络或 Key 的问题，是服务商那边暂时不可用。',
      ['等一两分钟，点「重试一次」', '如果一直这样，换一个服务商']
    );
  }

  if (status === 408 || status === 0 || looksLikeNetwork(lower)) {
    return make(
      'network',
      '连不上服务商',
      `没能连上 ${provider}${status === 408 ? '（请求超时）' : ''}。`,
      '浏览器没有收到服务商的回应：可能是网络不通、被代理或公司网络拦住、证书有问题，或者请求太慢超时了。这时候还没验证到 Key 对不对。',
      [
        `确认这台电脑能正常打开 ${provider} 的网站`,
        '如果开着代理或 VPN，换一个节点或关掉再点「重试一次」',
        '公司或校园网可能会拦截这个地址，换一个网络试试',
        '等一会儿再试；一直连不上就换一个服务商',
      ]
    );
  }

  if (status === 400 || looksLikeVisionRejection(lower)) {
    return make(
      'model',
      '模型不接受这张图',
      `${provider} 拒绝了这次请求${status ? `（HTTP ${status}）` : ''}。`,
      '请求已经送到服务商，Key 也是有效的，但对方不接受这次请求：最常见的原因是当前模型不支持看图，或者请求里的参数不被这个模型支持。',
      [
        '用预设里填好的模型，不要手动改模型名',
        '点「换一个服务商」，选别的视觉模型预设再试',
      ]
    );
  }

  if (looksLikeParseFailure(lower)) {
    return make(
      'model',
      '模型回答的格式不对',
      `${provider} 有回应，但回答不是我们要的格式。`,
      'Key 和网络都没问题。可能是这个模型不能看图，或者它没有按漫画翻译要求的格式回答（比如选到了纯文本模型）。',
      [
        '确认用的是预设里填的视觉模型',
        '点「换一个服务商」再试',
        '也可以点「重试一次」，偶尔是模型一时没按格式回答',
      ]
    );
  }

  return make(
    'unknown',
    '没能自动判断原因',
    '试翻没有成功，但原因没能自动识别。',
    '请求发出去了，但服务商返回了一个我们不认识的错误。Key 或网络可能有一样不对。',
    [
      '点「重试一次」看看是不是偶发问题',
      '点「换一个服务商」换一家再试',
      '如果还是失败，复制下面的诊断信息反馈给开发者',
    ]
  );
}

/**
 * The request succeeded, but the model found no text on the sample page.
 *
 * That is not a network or key failure, and calling it a success would
 * hand the user an enabled extension that does nothing. The most common
 * cause is a text-only model behind a preset-looking name.
 */
export function diagnoseEmptyTranslation(
  context: SetupFailureContext = {}
): SetupFailureDiagnosis {
  const provider = context.providerLabel?.trim() || '服务商';
  return {
    stage: 'model',
    stageLabel: '模型没有认出文字',
    headline: `${provider} 有回应，但没在这页示例漫画上认出任何文字。`,
    explanation:
      '请求是通的，Key 和网络都没问题，只是模型返回了 0 段文字。最常见的原因是它不能看图，或者这次看漏了。',
    fixes: [
      '点「换一个服务商」再试（预设里的模型都能看图）',
      '也可以点「重试一次」，看看是不是偶发漏认',
    ],
    detail: null,
    status: null,
  };
}

/**
 * The plain-text report behind the 「复制诊断信息」 button.
 *
 * Contains no API key, no endpoint address and no page URL: the reader is
 * expected to paste this into a chat where the developer can read it.
 */
export function formatSetupFailureReport(
  diagnosis: SetupFailureDiagnosis,
  context: SetupFailureContext = {}
): string {
  const provider = context.providerLabel?.trim() || '未记录';
  const model = context.model?.trim() || '未记录';
  const lines = [
    '漫画翻译助手 · 配置向导诊断',
    `服务商：${provider}`,
    `模型：${model}`,
    `卡在：${diagnosis.stageLabel}`,
    `现象：${diagnosis.headline}`,
    `说明：${diagnosis.explanation}`,
    diagnosis.status !== null ? `HTTP 状态：${diagnosis.status}` : null,
    `技术详情：${diagnosis.detail ?? '无'}`,
  ].filter((line): line is string => line !== null);
  return lines.join('\n');
}
