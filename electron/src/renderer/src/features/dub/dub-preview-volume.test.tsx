import { useLayoutEffect, useRef } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  player: null as any,
  aec: false,
  reference: [] as any[],
  publish: vi.fn(),
  nodes: [] as any[],
  sources: [] as string[],
  request: vi.fn(async () => new Response(null, { status: 200 })),
}));
vi.mock('@/lib/store/dictation-settings', () => ({ useAecEnabled: () => mocks.aec }));
vi.mock('@shared/utils/aec/farEndBus', () => ({ publishFarEnd: mocks.publish }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (k: string, o?: any) => (o?.code ? `${k} ${o.code}` : k),
    i18n: { language: 'en' },
  }),
}));
vi.mock('@tanstack/react-router', () => ({ Link: () => null, useNavigate: () => vi.fn() }));
vi.mock('@tanstack/react-query', async (load) => ({
  ...(await load<object>()),
  useQuery: () => ({}),
}));
vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: () => ({ measure() {}, getVirtualItems: () => [], getTotalSize: () => 0 }),
}));
vi.mock('@/hooks/use-profiles', () => ({ useProfiles: () => ({ data: [] }) }));
vi.mock('@/hooks/use-tts-readiness', () => ({ useTtsReadiness: () => null }));
vi.mock('@/hooks/use-review-mode', () => ({ useReviewMode: () => false }));
vi.mock('@/features/settings/translation-settings', () => ({ useTranslationEngines: () => ({}) }));
vi.mock('@/features/settings/llm-skills', () => ({
  useLlmSkills: () => ({}),
  agentFitSkillsReady: () => false,
}));
vi.mock('@/features/settings/model-catalogue-query', () => ({ useModelCatalogue: () => ({}) }));
vi.mock('./use-dub-onsets', () => ({ useDubOnsets: () => ({}) }));
vi.mock('./use-dub-live-preview', () => ({ useDubLivePreview: () => ({}) }));
vi.mock('@/lib/api/client', async (load) => ({
  ...(await load<object>()),
  apiFetch: mocks.request,
}));
vi.mock('@/components/engine-notice', () => ({ EngineNotice: () => null }));
vi.mock('@/components/bridge', () => ({ getBridge: () => null }));
vi.mock('@/components/workspace-sidebar', () => ({
  SecondarySidebar: ({ children }: any) => <aside>{children}</aside>,
}));
vi.mock('@/components/app-shell/workspace-header', () => ({ WorkspaceHeader: () => null }));
vi.mock('./dub-export-panel', () => ({ DubExportPanel: () => null }));
vi.mock('./dub-timeline', () => ({ DubTimeline: () => null }));
vi.mock('./casting-board', () => ({ CastingBoard: () => null }));
vi.mock('./dubbing-demo', () => ({ DubbingDemo: () => null }));
vi.mock('./paste-translation', () => ({ PasteTranslation: () => null }));
vi.mock('./glossary-panel', () => ({ GlossaryPanel: () => null }));
vi.mock('@/features/clone/language-picker', () => ({
  LanguagePicker: () => null,
  MultiLanguagePicker: () => null,
}));
vi.mock('@/features/clone/engine-language-picker', () => ({ EngineLanguagePicker: () => null }));

function Player({ src, playerRef, onCanPlay }: any) {
  const ref = useRef<HTMLAudioElement>(null);
  const url = typeof src === 'string' ? src : src.src;
  useLayoutEffect(() => {
    const media = ref.current!;
    const player = {
      provider: { media },
      currentTime: 0,
      duration: 60,
      paused: true,
      get volume() {
        return media.volume;
      },
      set volume(n: number) {
        media.volume = n;
      },
      get muted() {
        return media.muted;
      },
      set muted(b: boolean) {
        media.muted = b;
      },
      play: vi.fn(async () => {}),
      pause: vi.fn(async () => {}),
    };
    playerRef.current = player;
    mocks.player = player;
    mocks.sources.push(url);
    onCanPlay?.({});
    return () => {
      playerRef.current = null;
    };
  }, [url]);
  return <audio data-testid="preview-player" ref={ref} src={url} />;
}
vi.mock('@/components/waveform-player', () => ({ WaveformPlayer: (p: any) => <Player {...p} /> }));
vi.mock('@/components/video-player', () => ({ VideoPlayer: (p: any) => <Player {...p} /> }));

import { DubPage } from './dub-page';
import { dubSession } from './dub-session';
const initial = dubSession.state;
class Context {
  sampleRate = 16000;
  audioWorklet = { addModule: vi.fn(async () => {}) };
  state = 'running';
  destination = {};
  currentTime = 0;
  resume = vi.fn(async () => {});
  close = vi.fn(async () => {});
  elements = new WeakSet<HTMLMediaElement>();
  createMediaElementSource(element: HTMLMediaElement) {
    if (this.elements.has(element)) throw new Error('A media element can only have one source');
    this.elements.add(element);
    return { connect() {}, disconnect() {} };
  }
  createGain() {
    const n = { gain: { value: 1 }, connect() {}, disconnect() {} };
    mocks.nodes.push(n);
    return n;
  }
}
beforeEach(() => {
  localStorage.clear();
  mocks.aec = false;
  mocks.reference.length = 0;
  mocks.publish.mockClear();
  vi.stubGlobal(
    'AudioWorkletNode',
    class {
      port = { onmessage: null as any };
      connect() {}
      disconnect() {}
      constructor() {
        mocks.reference.push(this);
      }
    },
  );
  mocks.nodes.length = 0;
  mocks.sources.length = 0;
  vi.stubGlobal('AudioContext', Context);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    width: 240,
    height: 20,
    left: 0,
    top: 0,
    right: 240,
    bottom: 20,
    x: 0,
    y: 0,
    toJSON() {},
  });
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  dubSession.setState(() => ({
    ...initial,
    jobId: 'job1',
    phase: 'done',
    inputType: 'audio',
    tracks: ['es'],
    filename: 'test.wav',
    segments: [],
  }));
});
afterEach(() => {
  cleanup();
  dubSession.setState(() => initial);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it.each(['audio', 'video'] as const)(
  'changes independent live %s gains and persists across tracks',
  async (inputType) => {
    dubSession.setState((s) => ({ ...s, inputType }));
    render(<DubPage />);
    const voice = await screen.findByRole('slider', { name: 'dub.preview_voices' });
    const bed = screen.getByRole('slider', { name: 'dub.preview_background' });
    expect(voice).toHaveAttribute('aria-valuenow', '100');
    fireEvent.click(screen.getByRole('button', { name: 'dub.dubbed_audio es' }));
    await waitFor(() => expect(mocks.nodes.length).toBeGreaterThan(0));
    const sources = [...mocks.sources];
    const requests = mocks.request.mock.calls.length;
    fireEvent.keyDown(voice, { key: 'End' });
    expect(voice).toHaveAttribute('aria-valuenow', '200');
    expect(mocks.player.volume).toBe(1); // Native volume caps at 1; Web Audio supplies the boost.
    expect(mocks.nodes.some((n) => n.gain.value === 2)).toBe(true);
    fireEvent.keyDown(voice, { key: 'Home' });
    fireEvent.keyDown(voice, { key: 'ArrowRight' });
    expect(mocks.player.volume).toBe(0.01);
    fireEvent.keyDown(bed, { key: 'End' });
    expect(mocks.sources).toEqual(sources);
    expect(mocks.request.mock.calls).toHaveLength(requests);
    expect(JSON.parse(localStorage.getItem('voicestudio.dubPreviewVolumes')!)).toEqual({
      voices: 1,
      background: 200,
    });
    mocks.player.muted = true;
    fireEvent.keyDown(voice, { key: 'End' });
    expect(mocks.player.muted).toBe(true);
    expect(mocks.nodes.some((n) => n.gain.value === 0)).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'dub.original_audio' }));
    fireEvent.click(screen.getByRole('button', { name: 'dub.dubbed_audio es' }));
    expect(voice).toHaveAttribute('aria-valuenow', '200');
    expect(bed).toHaveAttribute('aria-valuenow', '200');
  },
);

it('restores localStorage on remount and defaults corrupt values to 100', async () => {
  localStorage.setItem(
    'voicestudio.dubPreviewVolumes',
    JSON.stringify({ voices: 43, background: 180 }),
  );
  const view = render(<DubPage />);
  expect(await screen.findByRole('slider', { name: 'dub.preview_voices' })).toHaveAttribute(
    'aria-valuenow',
    '43',
  );
  act(() => dubSession.setState((s) => ({ ...s, inputType: 'video' })));
  fireEvent.click(screen.getByRole('button', { name: 'dub.dubbed_audio es' }));
  await waitFor(() => expect(mocks.player.volume).toBe(0.43));
  view.unmount();
  localStorage.setItem('voicestudio.dubPreviewVolumes', '{invalid');
  render(<DubPage />);
  expect(await screen.findByRole('slider', { name: 'dub.preview_voices' })).toHaveAttribute(
    'aria-valuenow',
    '100',
  );
});

it('hides the preview without jobId and disables sliders during busy/recovery', async () => {
  render(<DubPage />);
  await screen.findByRole('slider', { name: 'dub.preview_voices' });
  act(() => dubSession.setState((s) => ({ ...s, phase: 'generating' })));
  expect(screen.getByRole('slider', { name: 'dub.preview_voices' })).toBeDisabled();
  act(() => dubSession.setState((s) => ({ ...s, phase: 'done', recovery: {} as any })));
  expect(screen.getByRole('slider', { name: 'dub.preview_background' })).toBeDisabled();
  act(() => dubSession.setState((s) => ({ ...s, jobId: null, recovery: null })));
  expect(screen.queryByText('dub.preview')).not.toBeInTheDocument();
});

it('synchronizes background playback, seeking, speed, mute and buffering', async () => {
  render(<DubPage />);
  await screen.findByRole('slider', { name: 'dub.preview_voices' });
  fireEvent.click(screen.getByRole('button', { name: 'dub.dubbed_audio es' }));
  const media = screen.getByTestId('preview-player') as HTMLAudioElement;
  const bed = document.querySelector('audio[hidden]') as HTMLAudioElement;
  await waitFor(() => expect(mocks.nodes.length).toBeGreaterThan(1));
  Object.defineProperty(media, 'paused', { configurable: true, value: false });
  media.currentTime = 1.25;
  media.playbackRate = 1.5;
  fireEvent.play(media);
  expect(bed.play).toHaveBeenCalled();
  expect(bed.currentTime).toBe(1.25);
  expect(bed.playbackRate).toBe(1.5);
  media.currentTime = 2.5;
  fireEvent.seeking(media);
  expect(bed.pause).toHaveBeenCalled();
  fireEvent.seeked(media);
  expect(bed.currentTime).toBe(2.5);
  media.muted = true;
  fireEvent.volumeChange(media);
  expect(mocks.nodes.at(-1).gain.value).toBe(0);
  const pause = vi.spyOn(media, 'pause');
  const play = vi.spyOn(media, 'play');
  fireEvent.waiting(bed);
  expect(pause).toHaveBeenCalled();
  fireEvent.canPlay(bed);
  expect(play).toHaveBeenCalled();
});

it.each([null, {}, { voices: -1, background: 201 }, { voices: '50', background: 1.5 }])(
  'defaults invalid saved levels to 100: %j',
  async (saved) => {
    localStorage.setItem('voicestudio.dubPreviewVolumes', JSON.stringify(saved));
    render(<DubPage />);
    expect(await screen.findByRole('slider', { name: 'dub.preview_voices' })).toHaveAttribute(
      'aria-valuenow',
      '100',
    );
    expect(screen.getByRole('slider', { name: 'dub.preview_background' })).toHaveAttribute(
      'aria-valuenow',
      '100',
    );
  },
);

it('keeps the opt-in AEC reference on the mixed graph without claiming media twice', async () => {
  mocks.aec = true;
  render(<DubPage />);
  await screen.findByRole('slider', { name: 'dub.preview_voices' });
  fireEvent.click(screen.getByRole('button', { name: 'dub.dubbed_audio es' }));
  await waitFor(() => expect(mocks.reference.at(-1)?.port.onmessage).toBeTypeOf('function'));
  const frame = new Float32Array([0.1, 0.2]);
  mocks.reference.at(-1).port.onmessage({ data: frame });
  expect(mocks.publish).toHaveBeenCalledWith(frame);
});
