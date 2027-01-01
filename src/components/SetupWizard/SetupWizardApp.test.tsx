import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { SetupWizardApp } from './SetupWizardApp';
import { createProvider } from '@/providers';
import { createApiError } from '@/providers/base';
import { useAppConfigStore } from '@/stores/config-v2';

vi.mock('@/providers', () => ({
  createProvider: vi.fn(),
}));

vi.mock('./sample-page', () => ({
  getSamplePageUrl: () => '/sample/sample-page.jpg',
  loadSamplePageDataUrl: vi.fn(async () => 'data:image/jpeg;base64,AAAA'),
}));

const VALID_KEY = ['sk', 'wizard', 'test', '0123456789abcdef'].join('-');

function resetStore() {
  useAppConfigStore.setState({
    enabled: false,
    provider: 'openai-compatible',
    onboardingCompleted: false,
    openaiCompatible: {
      apiKey: '',
      baseUrl: 'https://api.minimaxi.com/v1',
      model: 'MiniMax-M3',
    },
    ollama: { apiKey: '', baseUrl: 'http://localhost:11434', model: 'llava' },
    lmStudio: { apiKey: '', baseUrl: 'http://localhost:1234/v1', model: '' },
    providers: {
      'openai-compatible': {
        apiKey: '',
        baseUrl: 'https://api.minimaxi.com/v1',
        model: 'MiniMax-M3',
      },
      ollama: { apiKey: '', baseUrl: 'http://localhost:11434', model: 'llava' },
      'lm-studio': {
        apiKey: '',
        baseUrl: 'http://localhost:1234/v1',
        model: '',
      },
    },
  } as never);
}

function mockProvider(analyzeAndTranslate: ReturnType<typeof vi.fn>) {
  vi.mocked(createProvider).mockResolvedValue({
    analyzeAndTranslate,
  } as never);
}

describe('SetupWizardApp', () => {
  beforeEach(() => {
    resetStore();
    vi.mocked(createProvider).mockReset();
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: vi.fn(async () => undefined) },
    });
  });

  it('renders nothing when closed', () => {
    const { container } = render(
      <SetupWizardApp open={false} onClose={() => undefined} />
    );
    expect(container.querySelector('[role="dialog"]')).toBeNull();
  });

  it('shows the five provider presets on the first step', () => {
    render(<SetupWizardApp open onClose={() => undefined} />);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    const radios = screen.getAllByRole('radio');
    expect(radios).toHaveLength(5);
    expect(screen.getByRole('radio', { name: /MiniMax/ })).toBeChecked();
    expect(
      screen.getByRole('radio', { name: /SiliconFlow/ })
    ).toBeInTheDocument();
  });

  it('points a budget-conscious user at services with a free tier', async () => {
    const user = userEvent.setup();
    render(<SetupWizardApp open onClose={() => undefined} />);

    // MiniMax has no free tier listed, so the hint says it is metered.
    expect(screen.getByText(/所选服务商按量付费/)).toBeInTheDocument();

    await user.click(screen.getByRole('radio', { name: /SiliconFlow/ }));
    expect(screen.getByText(/SiliconFlow · 有赠送额度/)).toBeInTheDocument();
    expect(screen.getByText(/以官网为准/)).toBeInTheDocument();

    await user.click(screen.getByRole('radio', { name: /Gemini/ }));
    expect(
      screen.getByText(/Google AI Studio 的 API 有免费层/)
    ).toBeInTheDocument();

    await user.click(screen.getByRole('radio', { name: /OpenRouter/ }));
    expect(screen.getByText(/有带 :free 后缀的免费模型/)).toBeInTheDocument();
  });

  it('moves to the key step for the chosen provider with its key link', async () => {
    const user = userEvent.setup();
    render(<SetupWizardApp open onClose={() => undefined} />);

    await user.click(screen.getByRole('radio', { name: /SiliconFlow/ }));
    await user.click(
      screen.getByRole('button', { name: /下一步：填 API Key/ })
    );

    expect(
      screen.getByRole('heading', {
        name: /把 SiliconFlow 的 API Key 粘贴进来/,
      })
    ).toBeInTheDocument();
    const link = screen.getByRole('link', {
      name: /去 SiliconFlow 获取 API Key/,
    });
    expect(link).toHaveAttribute(
      'href',
      'https://cloud.siliconflow.cn/account/ak'
    );
    expect(screen.getByRole('img', { name: /示例漫画/ })).toBeInTheDocument();
  });

  it('refuses an empty or short key without calling the provider', async () => {
    const user = userEvent.setup();
    mockProvider(vi.fn());
    render(<SetupWizardApp open onClose={() => undefined} />);

    await user.click(
      screen.getByRole('button', { name: /下一步：填 API Key/ })
    );
    await user.click(screen.getByRole('button', { name: /开始试翻/ }));
    expect(screen.getByRole('alert')).toHaveTextContent(/请先填上 API Key/);

    await user.type(screen.getByLabelText('API Key'), 'too-short');
    await user.click(screen.getByRole('button', { name: /开始试翻/ }));
    expect(screen.getByRole('alert')).toHaveTextContent(/太短/);
    expect(createProvider).not.toHaveBeenCalled();
  });

  it('saves the preset and key, translates the sample, and finishes enabled', async () => {
    const user = userEvent.setup();
    const analyzeAndTranslate = vi.fn(async () => ({
      textAreas: [
        {
          x: 0.7,
          y: 0.05,
          width: 0.1,
          height: 0.15,
          originalText: '待って！',
          translatedText: '等等！',
        },
      ],
    }));
    mockProvider(analyzeAndTranslate);
    const onClose = vi.fn();

    render(<SetupWizardApp open onClose={onClose} />);

    await user.click(screen.getByRole('radio', { name: /Gemini/ }));
    await user.click(
      screen.getByRole('button', { name: /下一步：填 API Key/ })
    );
    await user.type(screen.getByLabelText('API Key'), VALID_KEY);
    await user.click(screen.getByRole('button', { name: /开始试翻/ }));

    expect(
      await screen.findByRole('heading', { name: '通了，翻译成功！' })
    ).toBeInTheDocument();
    expect(screen.getByText('待って！')).toBeInTheDocument();
    expect(screen.getByText('等等！')).toBeInTheDocument();
    expect(screen.getByText(/1 处文字/)).toBeInTheDocument();

    expect(analyzeAndTranslate).toHaveBeenCalledTimes(1);
    const [imageData] = analyzeAndTranslate.mock.calls[0] as unknown[];
    expect(imageData).toBe('data:image/jpeg;base64,AAAA');

    const saved = useAppConfigStore.getState();
    expect(saved.provider).toBe('openai-compatible');
    expect(saved.providers['openai-compatible']).toEqual({
      apiKey: VALID_KEY,
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
      model: 'gemini-2.5-flash',
    });

    await user.click(screen.getByRole('button', { name: /完成，开始翻译/ }));
    expect(useAppConfigStore.getState().enabled).toBe(true);
    expect(useAppConfigStore.getState().onboardingCompleted).toBe(true);
    expect(onClose).toHaveBeenCalled();
  });

  it('explains an invalid key, lets the user retry, and copies a redacted report', async () => {
    const user = userEvent.setup();
    const analyzeAndTranslate = vi
      .fn()
      .mockRejectedValueOnce(
        createApiError('invalid api key', 'OpenAI-Compatible', 401)
      )
      .mockRejectedValueOnce(
        createApiError('model not found', 'OpenAI-Compatible', 404)
      );
    mockProvider(analyzeAndTranslate);

    render(<SetupWizardApp open onClose={() => undefined} />);

    await user.click(
      screen.getByRole('button', { name: /下一步：填 API Key/ })
    );
    await user.type(screen.getByLabelText('API Key'), VALID_KEY);
    await user.click(screen.getByRole('button', { name: /开始试翻/ }));

    expect(
      await screen.findByRole('heading', { name: /不认这把 API Key/ })
    ).toBeInTheDocument();
    expect(screen.getByText(/卡在这一步：API Key 无效/)).toBeInTheDocument();
    expect(screen.getByText('怎么修')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: '改 API Key' })
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /复制诊断信息/ }));
    const report = await waitFor(async () => {
      const text = await navigator.clipboard.readText();
      expect(text).toContain('API Key 无效');
      return text;
    });
    expect(report).not.toContain(VALID_KEY);
    expect(report).not.toContain('https://');

    await user.click(screen.getByRole('button', { name: /重试一次/ }));
    expect(
      await screen.findByRole('heading', { name: /找不到模型/ })
    ).toBeInTheDocument();
    expect(screen.getByText(/卡在这一步：模型不可用/)).toBeInTheDocument();
    expect(analyzeAndTranslate).toHaveBeenCalledTimes(2);
  });

  it('does not call a response with zero text areas a success', async () => {
    const user = userEvent.setup();
    mockProvider(vi.fn(async () => ({ textAreas: [] })));
    render(<SetupWizardApp open onClose={() => undefined} />);

    await user.click(
      screen.getByRole('button', { name: /下一步：填 API Key/ })
    );
    await user.type(screen.getByLabelText('API Key'), VALID_KEY);
    await user.click(screen.getByRole('button', { name: /开始试翻/ }));

    expect(
      await screen.findByRole('heading', { name: /没在这页示例漫画上认出/ })
    ).toBeInTheDocument();
    expect(
      screen.getByText(/卡在这一步：模型没有认出文字/)
    ).toBeInTheDocument();
  });

  it('closes on Escape and on the close button', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<SetupWizardApp open onClose={onClose} />);

    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: '关闭配置向导' }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('prefills the current preset and key when reopened', async () => {
    useAppConfigStore.setState({
      providers: {
        ...useAppConfigStore.getState().providers,
        'openai-compatible': {
          apiKey: VALID_KEY,
          baseUrl: 'https://api.openai.com/v1',
          model: 'gpt-4o-mini',
        },
      },
    } as never);
    const user = userEvent.setup();
    render(<SetupWizardApp open onClose={() => undefined} />);

    expect(screen.getByRole('radio', { name: /^OpenAI / })).toBeChecked();
    await user.click(
      screen.getByRole('button', { name: /下一步：填 API Key/ })
    );
    expect(screen.getByLabelText('API Key')).toHaveValue(VALID_KEY);
  });
});
