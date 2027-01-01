import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Loader2,
  RefreshCw,
  X,
} from 'lucide-react';

import { createProvider } from '@/providers';
import type { VisionResponse } from '@/providers/base';
import { useAppConfigStore } from '@/stores/config-v2';
import {
  PROVIDER_PRESETS,
  findMatchingPreset,
} from '@/shared/provider-presets';
import type { ProviderPreset } from '@/shared/provider-presets';
import {
  diagnoseEmptyTranslation,
  diagnoseSetupFailure,
  formatSetupFailureReport,
  type SetupFailureDiagnosis,
} from '@/shared/setup-diagnostics';
import { getTargetLanguageLabel } from '@/shared/target-languages';
import { cn } from '@/lib/utils';
import { getSamplePageUrl, loadSamplePageDataUrl } from './sample-page';

/**
 * The 3-minute setup wizard.
 *
 * Picking a provider, finding an API key and checking that it works used to
 * mean reading the settings page's four sections and pressing a 「测试配置」
 * button whose success message only proved `/models` answered. This wizard
 * does the whole path in one modal: choose one of the presets, paste the key,
 * translate one built-in sample page, and either see the translation or a
 * plain-language explanation of which step failed and how to fix it.
 */

const STEP_LABELS = ['选择服务商', '填写 Key', '试翻一页'] as const;

type WizardStep = 'provider' | 'key' | 'testing' | 'success' | 'failure';

const STEP_INDEX: Record<WizardStep, number> = {
  provider: 0,
  key: 1,
  testing: 2,
  success: 2,
  failure: 2,
};

/** The provider's own `validateConfig` refuses keys shorter than this. */
const MIN_KEY_LENGTH = 20;

const PRIMARY_BUTTON =
  'inline-flex min-h-[44px] items-center justify-center gap-2 border border-ink bg-ink px-4 py-2 text-sm font-semibold text-paper transition hover:bg-paper hover:text-ink disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vermilion focus-visible:ring-offset-2 focus-visible:ring-offset-paper';

const SECONDARY_BUTTON =
  'inline-flex min-h-[44px] items-center justify-center gap-2 border border-ink bg-paper px-4 py-2 text-sm text-ink transition hover:bg-ink hover:text-paper disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vermilion focus-visible:ring-offset-2 focus-visible:ring-offset-paper';

const GHOST_BUTTON =
  'inline-flex min-h-[44px] items-center justify-center gap-1.5 px-2 text-xs text-ink-muted underline-offset-4 transition hover:text-ink hover:underline disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vermilion';

const FIELD_CLASS =
  'mt-1 block min-h-[44px] w-full border border-rule bg-paper px-3 py-2 text-sm text-ink placeholder:text-ink-muted focus:border-ink focus:outline-none focus:ring-1 focus:ring-ink';

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

export interface SetupWizardAppProps {
  open: boolean;
  onClose: () => void;
}

export const SetupWizardApp: React.FC<SetupWizardAppProps> = ({
  open,
  onClose,
}) => {
  const [step, setStep] = useState<WizardStep>('provider');
  const [presetId, setPresetId] = useState<string>(
    PROVIDER_PRESETS[0]?.id ?? ''
  );
  const [apiKey, setApiKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [keyError, setKeyError] = useState<string | null>(null);
  const [result, setResult] = useState<VisionResponse | null>(null);
  const [resultLanguage, setResultLanguage] = useState('');
  const [diagnosis, setDiagnosis] = useState<SetupFailureDiagnosis | null>(
    null
  );
  const [copied, setCopied] = useState<'idle' | 'copied' | 'failed'>('idle');

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const previouslyFocused = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  /**
   * Identifies the latest test run. Closing the wizard or starting another
   * test bumps it, so a slow answer from an abandoned request cannot flip
   * the screen to success or failure after the fact.
   */
  const runIdRef = useRef(0);

  useEffect(() => {
    onCloseRef.current = onClose;
  });

  const selectedPreset: ProviderPreset | undefined =
    PROVIDER_PRESETS.find(preset => preset.id === presetId) ??
    PROVIDER_PRESETS[0];

  const close = useCallback(() => {
    runIdRef.current += 1;
    onCloseRef.current();
  }, []);

  // Reset to the first step each time the wizard is opened, prefilled with
  // the user's current preset and key when they have already configured one.
  useEffect(() => {
    if (!open) {
      return;
    }
    const current = useAppConfigStore.getState().providers['openai-compatible'];
    const matched = findMatchingPreset({
      baseUrl: current?.baseUrl ?? '',
      model: current?.model ?? '',
    });
    setPresetId(matched?.id ?? PROVIDER_PRESETS[0]?.id ?? '');
    setApiKey(matched ? (current?.apiKey ?? '') : '');
    setShowKey(false);
    setKeyError(null);
    setResult(null);
    setDiagnosis(null);
    setCopied('idle');
    setStep('provider');
    runIdRef.current += 1;
  }, [open]);

  // Escape closes; Tab stays inside the dialog. Same contract as the
  // onboarding modal, so the keyboard behaves the same in both.
  useEffect(() => {
    if (!open) {
      return;
    }
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        close();
        return;
      }
      if (e.key !== 'Tab') {
        return;
      }
      const dialog = dialogRef.current;
      if (!dialog) {
        return;
      }
      const focusable = Array.from(
        dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
      ).filter(
        element =>
          element.offsetParent !== null || element === document.activeElement
      );
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first || !last) {
        return;
      }
      const active = document.activeElement;
      if (e.shiftKey && (active === first || !dialog.contains(active))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (active === last || !dialog.contains(active))) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [close, open]);

  // Give the keyboard back to whoever opened the wizard.
  useEffect(() => {
    if (!open) {
      const target = previouslyFocused.current;
      previouslyFocused.current = null;
      if (target?.isConnected) {
        target.focus();
      }
      return;
    }
    previouslyFocused.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
  }, [open]);

  // Put focus on the primary action of each step.
  useEffect(() => {
    if (!open) {
      return;
    }
    const primary = dialogRef.current?.querySelector<HTMLElement>(
      '[data-wizard-primary]'
    );
    primary?.focus();
  }, [open, step]);

  const runSampleTranslation = useCallback(async () => {
    if (!selectedPreset) {
      return;
    }
    const trimmedKey = apiKey.trim();
    if (trimmedKey.length < MIN_KEY_LENGTH) {
      setKeyError(
        trimmedKey.length === 0
          ? '请先填上 API Key。'
          : '这串 API Key 看起来太短了，请确认复制完整（通常是几十个字符）。'
      );
      setStep('key');
      return;
    }

    const runId = runIdRef.current + 1;
    runIdRef.current = runId;
    setKeyError(null);
    setDiagnosis(null);
    setResult(null);
    setCopied('idle');
    setStep('testing');

    // Save the chosen preset and key before the request so nothing the user
    // typed is lost if the request fails or they close the wizard.
    const store = useAppConfigStore.getState();
    store.updateProviderSettings('openai-compatible', {
      baseUrl: selectedPreset.baseUrl,
      model: selectedPreset.model,
      apiKey: trimmedKey,
    });
    store.setProvider('openai-compatible');

    try {
      const [dataUrl, provider] = await Promise.all([
        loadSamplePageDataUrl(),
        createProvider('openai-compatible', {
          apiKey: trimmedKey,
          baseUrl: selectedPreset.baseUrl,
          model: selectedPreset.model,
        }),
      ]);
      const { targetLanguage, translationStylePreset } =
        useAppConfigStore.getState();
      const response = await provider.analyzeAndTranslate(
        dataUrl,
        targetLanguage,
        translationStylePreset
      );
      if (runIdRef.current !== runId) {
        return;
      }
      if (response.textAreas.length === 0) {
        setDiagnosis(
          diagnoseEmptyTranslation({
            providerLabel: selectedPreset.label,
            model: selectedPreset.model,
          })
        );
        setStep('failure');
        return;
      }
      setResult(response);
      setResultLanguage(getTargetLanguageLabel(targetLanguage));
      setStep('success');
    } catch (error) {
      if (runIdRef.current !== runId) {
        return;
      }
      setDiagnosis(
        diagnoseSetupFailure(error, {
          providerLabel: selectedPreset.label,
          model: selectedPreset.model,
        })
      );
      setStep('failure');
    }
  }, [apiKey, selectedPreset]);

  const handleKeySubmit = useCallback(
    (event: React.FormEvent) => {
      event.preventDefault();
      const trimmedKey = apiKey.trim();
      if (trimmedKey.length < MIN_KEY_LENGTH) {
        setKeyError(
          trimmedKey.length === 0
            ? '请先填上 API Key。'
            : '这串 API Key 看起来太短了，请确认复制完整（通常是几十个字符）。'
        );
        return;
      }
      void runSampleTranslation();
    },
    [apiKey, runSampleTranslation]
  );

  const copyReport = useCallback(async () => {
    if (!diagnosis || !selectedPreset) {
      return;
    }
    const text = formatSetupFailureReport(diagnosis, {
      providerLabel: selectedPreset.label,
      model: selectedPreset.model,
    });
    try {
      await navigator.clipboard.writeText(text);
      setCopied('copied');
    } catch {
      setCopied('failed');
    }
  }, [diagnosis, selectedPreset]);

  const finish = useCallback(() => {
    const store = useAppConfigStore.getState();
    store.setOnboardingCompleted(true);
    store.setEnabled(true);
    close();
  }, [close]);

  if (!open || !selectedPreset) {
    return null;
  }

  const sampleUrl = getSamplePageUrl();
  const stepIndex = STEP_INDEX[step];
  const translatedEntries = (result?.textAreas ?? [])
    .filter(area => area.translatedText.trim().length > 0)
    .slice(0, 4);

  return (
    <div
      className='fixed inset-0 z-50 flex items-center justify-center bg-ink/45 p-4'
      role='presentation'
    >
      <div
        role='dialog'
        aria-modal='true'
        aria-labelledby='setup-wizard-title'
        ref={dialogRef}
        className='relative max-h-[calc(100vh-2rem)] w-full max-w-[560px] overflow-y-auto border border-ink bg-paper p-6 shadow-[8px_8px_0_0_#161616] sm:p-8'
      >
        <button
          type='button'
          onClick={close}
          className='absolute right-4 top-4 flex h-11 w-11 items-center justify-center text-ink-muted transition hover:bg-ink hover:text-paper focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vermilion'
          aria-label='关闭配置向导'
        >
          <X className='h-4 w-4' />
        </button>

        <div className='flex items-center justify-between gap-4 pr-14'>
          <p className='font-mono text-[11px] uppercase tracking-[0.18em] text-ink-muted'>
            配置向导 / 约 3 分钟
          </p>
          <ol className='flex items-center gap-1.5' aria-label='配置步骤'>
            {STEP_LABELS.map((label, index) => (
              <li key={label} className='flex items-center gap-1.5'>
                <span
                  aria-current={index === stepIndex ? 'step' : undefined}
                  className={cn(
                    'flex h-5 w-5 items-center justify-center border font-mono text-[10px]',
                    index < stepIndex && 'border-ink bg-ink text-paper',
                    index === stepIndex && 'border-vermilion text-ink',
                    index > stepIndex && 'border-rule text-ink-muted'
                  )}
                >
                  {index < stepIndex ? '✓' : index + 1}
                </span>
                {index < STEP_LABELS.length - 1 && (
                  <span aria-hidden='true' className='h-[1px] w-3 bg-rule' />
                )}
              </li>
            ))}
          </ol>
        </div>

        {step === 'provider' && (
          <section className='space-y-5'>
            <div className='pt-4'>
              <h2
                id='setup-wizard-title'
                className='font-display text-[26px] leading-tight text-ink'
              >
                先选一个服务商
              </h2>
              <p className='mt-2 text-sm leading-relaxed text-ink-muted'>
                漫画翻译需要调用一家 AI
                服务。下面五家任选一家都行，不确定就保持默认。
                选好后，下一步教你去哪里拿 API Key。 想先不花钱试试？带
                <span className='mx-0.5 inline-block border border-rule px-1 font-mono text-[10px] text-ink'>
                  有赠送额度
                </span>
                等标记的服务商有免费额度或免费模型可用。
              </p>
            </div>

            <div
              role='radiogroup'
              aria-label='服务商'
              className='border border-ink'
            >
              {PROVIDER_PRESETS.map((preset, index) => {
                const selected = preset.id === selectedPreset.id;
                return (
                  <label
                    key={preset.id}
                    className={cn(
                      'flex cursor-pointer items-start gap-3 border-b border-rule-soft px-3 py-3 transition last:border-b-0 hover:bg-ink/[0.05]',
                      selected && 'bg-ink/[0.04]',
                      index === 0 && 'border-t-0'
                    )}
                  >
                    <input
                      type='radio'
                      name='setup-provider'
                      value={preset.id}
                      checked={selected}
                      onChange={() => setPresetId(preset.id)}
                      className='mt-1 h-4 w-4 shrink-0 accent-ink'
                    />
                    <span className='min-w-0 flex-1'>
                      <span className='flex flex-wrap items-baseline gap-x-2 gap-y-0.5'>
                        <span className='text-sm font-medium text-ink'>
                          {preset.label}
                        </span>
                        <span className='font-mono text-[11px] text-ink-muted'>
                          {preset.model}
                        </span>
                        {preset.freeTier && (
                          <span className='inline-block whitespace-nowrap border border-blueprint px-1 font-mono text-[10px] leading-normal text-blueprint'>
                            {preset.freeTier.badge}
                          </span>
                        )}
                      </span>
                      <span className='mt-0.5 block text-xs leading-relaxed text-ink-muted'>
                        {preset.note}
                      </span>
                    </span>
                  </label>
                );
              })}
            </div>

            {selectedPreset.freeTier ? (
              <div className='border-l-2 border-blueprint py-1 pl-3 text-xs leading-relaxed text-ink-muted'>
                <span className='font-medium text-ink'>
                  {selectedPreset.label} · {selectedPreset.freeTier.badge}：
                </span>
                {selectedPreset.freeTier.detail}
                <span className='block'>
                  免费额度政策会变，具体以服务商官网为准。
                </span>
              </div>
            ) : (
              <p className='border-l-2 border-rule-soft py-1 pl-3 text-xs leading-relaxed text-ink-muted'>
                所选服务商按量付费，没有免费额度；想先免费试，可以选带标记的那几家。
              </p>
            )}

            <p className='text-xs leading-relaxed text-ink-muted'>
              需要自定义接口地址或模型？关闭向导后，在设置页「翻译后端」里可以手动填写。
            </p>

            <div className='flex items-center justify-between gap-3 border-t border-rule-soft pt-4'>
              <button type='button' onClick={close} className={GHOST_BUTTON}>
                稍后再配
              </button>
              <button
                type='button'
                data-wizard-primary='true'
                onClick={() => {
                  setKeyError(null);
                  setStep('key');
                }}
                className={PRIMARY_BUTTON}
              >
                下一步：填 API Key
                <ArrowRight aria-hidden='true' className='h-4 w-4' />
              </button>
            </div>
          </section>
        )}

        {step === 'key' && (
          <form className='space-y-5' onSubmit={handleKeySubmit}>
            <div className='pt-4'>
              <h2
                id='setup-wizard-title'
                className='font-display text-[26px] leading-tight text-ink'
              >
                把 {selectedPreset.label} 的 API Key 粘贴进来
              </h2>
              <p className='mt-2 text-sm leading-relaxed text-ink-muted'>
                还没有 Key？点下面这个按钮打开 {selectedPreset.label}{' '}
                的官网，注册或登录后新建一个 API Key 并复制，然后回来粘贴。
              </p>
              <a
                href={selectedPreset.keyUrl}
                target='_blank'
                rel='noreferrer'
                className='mt-3 inline-flex min-h-[44px] items-center gap-1.5 border-b border-ink text-sm text-blueprint underline underline-offset-4 transition hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vermilion'
              >
                去 {selectedPreset.label} 获取 API Key
                <ExternalLink aria-hidden='true' className='h-3.5 w-3.5' />
              </a>
              {selectedPreset.freeTier && (
                <p className='mt-2 text-xs leading-relaxed text-ink-muted'>
                  <span className='font-medium text-ink'>
                    {selectedPreset.freeTier.badge}：
                  </span>
                  {selectedPreset.freeTier.detail}
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor='setup-wizard-api-key'
                className='block text-xs font-medium text-ink-muted'
              >
                API Key
              </label>
              <div className='relative'>
                <input
                  id='setup-wizard-api-key'
                  type={showKey ? 'text' : 'password'}
                  value={apiKey}
                  placeholder='粘贴 API Key（一般是一长串字母和数字）'
                  autoComplete='off'
                  spellCheck={false}
                  aria-invalid={keyError ? true : undefined}
                  aria-describedby={
                    keyError ? 'setup-wizard-key-error' : undefined
                  }
                  onChange={event => {
                    setApiKey(event.target.value);
                    if (keyError) {
                      setKeyError(null);
                    }
                  }}
                  className={`${FIELD_CLASS} pr-12 font-mono`}
                />
                <button
                  type='button'
                  onClick={() => setShowKey(current => !current)}
                  className='absolute right-0 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center text-ink-muted transition hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vermilion'
                  aria-label={showKey ? '隐藏 API Key' : '显示 API Key'}
                >
                  {showKey ? (
                    <EyeOff aria-hidden='true' className='h-4 w-4' />
                  ) : (
                    <Eye aria-hidden='true' className='h-4 w-4' />
                  )}
                </button>
              </div>
              {keyError && (
                <p
                  id='setup-wizard-key-error'
                  role='alert'
                  className='mt-1.5 text-xs leading-relaxed text-vermilion'
                >
                  {keyError}
                </p>
              )}
              <p className='mt-2 text-xs leading-relaxed text-ink-muted'>
                API Key 只保存在这台电脑的浏览器里，不会上传到别处。 当前预设：
                <span className='font-mono'>{selectedPreset.baseUrl}</span> ·
                模型 <span className='font-mono'>{selectedPreset.model}</span>
              </p>
            </div>

            <div className='flex items-start gap-4 border border-rule-soft p-3'>
              <img
                src={sampleUrl}
                alt='试翻用的示例漫画页'
                className='h-32 w-auto shrink-0 border border-rule-soft object-cover'
              />
              <div className='min-w-0 text-xs leading-relaxed text-ink-muted'>
                <p className='font-medium text-ink'>下一步会试翻这页示例漫画</p>
                <p className='mt-1'>
                  扩展会把这页图发给 {selectedPreset.label}{' '}
                  一次，请你选的服务商翻译这一页。会产生 1
                  次请求的费用，通常不到几分钱。
                </p>
                <p className='mt-1'>
                  试翻成功才需要点「完成」启用翻译；失败不会影响现在的设置。
                </p>
              </div>
            </div>

            <div className='flex flex-wrap items-center justify-between gap-3 border-t border-rule-soft pt-4'>
              <button
                type='button'
                onClick={() => {
                  setKeyError(null);
                  setStep('provider');
                }}
                className={SECONDARY_BUTTON}
              >
                <ArrowLeft aria-hidden='true' className='h-4 w-4' />
                上一步
              </button>
              <button
                type='submit'
                data-wizard-primary='true'
                className={PRIMARY_BUTTON}
              >
                开始试翻
                <ArrowRight aria-hidden='true' className='h-4 w-4' />
              </button>
            </div>
          </form>
        )}

        {step === 'testing' && (
          <section className='space-y-5' aria-busy='true'>
            <div className='pt-6 text-center'>
              <Loader2
                aria-hidden='true'
                className='mx-auto h-8 w-8 animate-spin text-ink'
              />
              <h2
                id='setup-wizard-title'
                className='mt-4 font-display text-[26px] leading-tight text-ink'
              >
                正在试翻这一页…
              </h2>
              <p className='mx-auto mt-2 max-w-[420px] text-sm leading-relaxed text-ink-muted'>
                已经把示例漫画发给 {selectedPreset.label}（
                <span className='font-mono text-xs'>
                  {selectedPreset.model}
                </span>
                ）。模型认出文字并翻译通常需要 5–30 秒，第一次可能更久，请稍等。
              </p>
            </div>
            <img
              src={sampleUrl}
              alt='正在翻译的示例漫画页'
              className='mx-auto max-h-[300px] w-auto border border-rule-soft'
            />
            <p className='text-center text-xs text-ink-muted'>
              正在等服务商回复，这期间请不要关闭这个窗口。
            </p>
          </section>
        )}

        {step === 'success' && result && (
          <section className='space-y-5'>
            <div className='pt-6 text-center'>
              <CheckCircle2
                aria-hidden='true'
                className='mx-auto h-10 w-10 text-ink'
              />
              <h2
                id='setup-wizard-title'
                className='mt-3 font-display text-[28px] leading-tight text-ink'
              >
                通了，翻译成功！
              </h2>
              <p className='mt-2 text-sm leading-relaxed text-ink-muted'>
                {selectedPreset.label}（
                <span className='font-mono text-xs'>
                  {selectedPreset.model}
                </span>
                ）工作正常：它在这页示例漫画上认出{' '}
                <span className='font-medium text-ink'>
                  {result.textAreas.length} 处文字
                </span>
                ，并翻成了{resultLanguage}。
              </p>
            </div>

            {translatedEntries.length > 0 && (
              <ul className='space-y-2 border border-ink p-3'>
                {translatedEntries.map((area, index) => (
                  <li
                    key={`${area.originalText}-${index}`}
                    className='border-b border-rule-soft pb-2 text-sm last:border-b-0 last:pb-0'
                  >
                    <div className='text-xs text-ink-muted'>
                      {area.originalText.trim() || '（未识别到原文）'}
                    </div>
                    <div className='mt-0.5 text-ink'>
                      {area.translatedText.trim()}
                    </div>
                  </li>
                ))}
              </ul>
            )}

            <div className='border-l-2 border-blueprint py-1 pl-4 text-sm leading-relaxed text-ink'>
              <p className='font-medium text-ink'>接下来怎么用</p>
              <p className='mt-1 text-ink-muted'>
                打开任意有漫画图片的网页，点浏览器右上角的扩展图标，再点
                「翻译当前页面」。译文会直接盖在原文气泡上。
              </p>
            </div>

            <div className='flex flex-wrap items-center justify-between gap-3 border-t border-rule-soft pt-4'>
              <button
                type='button'
                onClick={() => setStep('key')}
                className={GHOST_BUTTON}
              >
                换个 Key 再测一次
              </button>
              <button
                type='button'
                data-wizard-primary='true'
                onClick={finish}
                className={PRIMARY_BUTTON}
              >
                完成，开始翻译
                <Check aria-hidden='true' className='h-4 w-4' />
              </button>
            </div>
          </section>
        )}

        {step === 'failure' && diagnosis && (
          <section className='space-y-4'>
            <div className='pt-5'>
              <div className='flex items-center gap-2'>
                <AlertCircle
                  aria-hidden='true'
                  className='h-5 w-5 shrink-0 text-vermilion'
                />
                <p className='font-mono text-[11px] tracking-[0.14em] text-ink-muted'>
                  卡在这一步：{diagnosis.stageLabel}
                </p>
              </div>
              <h2
                id='setup-wizard-title'
                className='mt-2 font-display text-[24px] leading-tight text-ink'
              >
                {diagnosis.headline}
              </h2>
              <p className='mt-2 text-sm leading-relaxed text-ink-muted'>
                {diagnosis.explanation}
              </p>
            </div>

            <div className='border-l-2 border-ink py-1 pl-4'>
              <p className='text-sm font-medium text-ink'>怎么修</p>
              <ol className='mt-1.5 list-decimal space-y-1.5 pl-4 text-sm leading-relaxed text-ink-muted'>
                {diagnosis.fixes.map(fix => (
                  <li key={fix}>{fix}</li>
                ))}
              </ol>
            </div>

            <div className='flex flex-wrap items-center gap-2 border-t border-rule-soft pt-4'>
              {diagnosis.stage === 'key' ? (
                <>
                  <button
                    type='button'
                    data-wizard-primary='true'
                    onClick={() => {
                      setKeyError(null);
                      setStep('key');
                    }}
                    className={PRIMARY_BUTTON}
                  >
                    改 API Key
                  </button>
                  <button
                    type='button'
                    onClick={() => void runSampleTranslation()}
                    className={SECONDARY_BUTTON}
                  >
                    <RefreshCw aria-hidden='true' className='h-4 w-4' />
                    重试一次
                  </button>
                  <button
                    type='button'
                    onClick={() => setStep('provider')}
                    className={GHOST_BUTTON}
                  >
                    换一个服务商
                  </button>
                </>
              ) : (
                <>
                  <button
                    type='button'
                    data-wizard-primary='true'
                    onClick={() => void runSampleTranslation()}
                    className={PRIMARY_BUTTON}
                  >
                    <RefreshCw aria-hidden='true' className='h-4 w-4' />
                    重试一次
                  </button>
                  <button
                    type='button'
                    onClick={() => {
                      setKeyError(null);
                      setStep('key');
                    }}
                    className={SECONDARY_BUTTON}
                  >
                    改 API Key
                  </button>
                  <button
                    type='button'
                    onClick={() => setStep('provider')}
                    className={GHOST_BUTTON}
                  >
                    换一个服务商
                  </button>
                </>
              )}
            </div>

            <details className='border border-rule-soft p-3 text-xs'>
              <summary className='cursor-pointer text-ink-muted hover:text-ink'>
                技术详情（反馈问题时用）
              </summary>
              <div className='mt-2 space-y-1.5'>
                <p className='break-words font-mono text-[11px] leading-relaxed text-ink-muted'>
                  {diagnosis.status !== null
                    ? `HTTP ${diagnosis.status} · `
                    : ''}
                  {diagnosis.detail ?? '服务商没有返回更多文字'}
                </p>
                <button
                  type='button'
                  onClick={() => void copyReport()}
                  disabled={copied === 'copied'}
                  className={GHOST_BUTTON}
                >
                  {copied === 'copied' ? (
                    <Check aria-hidden='true' className='h-3.5 w-3.5' />
                  ) : (
                    <Copy aria-hidden='true' className='h-3.5 w-3.5' />
                  )}
                  {copied === 'copied'
                    ? '已复制到剪贴板'
                    : copied === 'failed'
                      ? '复制失败，请手动选择上面的文字'
                      : '复制诊断信息'}
                </button>
              </div>
            </details>
          </section>
        )}
      </div>
    </div>
  );
};

export default SetupWizardApp;
