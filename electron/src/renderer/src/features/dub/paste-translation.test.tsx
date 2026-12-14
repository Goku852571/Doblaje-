import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { PasteTranslation } from './paste-translation';
import { exportScriptJson } from './script-json';
import { saveLocalFile } from '@/lib/local-export';
import { toast } from 'sonner';
import { readTextFile } from '@shared/utils/readTextFile';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/lib/local-export', () => ({
  saveLocalFile: vi.fn().mockResolvedValue({ canceled: false }),
}));
vi.mock('@/lib/api/client', () => ({ apiJson: vi.fn() }));
vi.mock('@shared/utils/readTextFile', () => ({ readTextFile: vi.fn() }));

const segments = [{ id: 'a', start: 0, end: 1, text_original: 'Hello', text: 'Hello' }];
function setup() {
  const onApply = vi.fn();
  render(
    <PasteTranslation
      segments={segments}
      sourceLanguage="en"
      targetLanguage="es"
      onApply={onApply}
      onClose={vi.fn()}
    />,
  );
  return onApply;
}
it('exports original JSON and previews a translation before applying it', async () => {
  const onApply = setup();
  fireEvent.click(screen.getByText('dub.script_json_export'));
  await waitFor(() =>
    expect(saveLocalFile).toHaveBeenCalledWith(expect.any(Blob), 'voicestudio-script.json'),
  );
  const script = JSON.parse(exportScriptJson(segments, 'en', 'es'));
  script.segments[0].translation = 'Hola';
  fireEvent.change(screen.getByRole('textbox'), { target: { value: JSON.stringify(script) } });
  expect(screen.getByText('Hola')).toBeInTheDocument();
  expect(onApply).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('dub.paste_translation_apply'));
  expect(onApply).toHaveBeenCalledWith([expect.objectContaining({ id: 'a', after: 'Hola' })]);
});
it('previews and applies a simplified script JSON with only id and translation', () => {
  const onApply = setup();
  const script = {
    format: 'voicestudio-dub-script',
    version: 1,
    sourceLanguage: 'en',
    targetLanguage: 'es',
    segments: [{ id: 'a', translation: 'Hola simplificado' }],
  };
  fireEvent.change(screen.getByRole('textbox'), { target: { value: JSON.stringify(script) } });
  expect(screen.getByText('Hola simplificado')).toBeInTheDocument();
  expect(onApply).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('dub.paste_translation_apply'));
  expect(onApply).toHaveBeenCalledWith([
    expect.objectContaining({ id: 'a', after: 'Hola simplificado' }),
  ]);
});

it('blocks malformed JSON instead of treating it as plain dialogue', () => {
  setup();
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '{bad json' } });
  expect(screen.getByRole('alert')).toHaveTextContent('dub.script_json_invalid');
  expect(screen.getByText('dub.paste_translation_apply')).toBeDisabled();
});

it('loads a translated JSON file and blocks malformed files even without an opening brace', async () => {
  setup();
  const input = document.querySelector('input[type="file"]')!;
  const script = JSON.parse(exportScriptJson(segments, 'en', 'es'));
  script.segments[0].translation = 'Hola';
  vi.mocked(readTextFile).mockResolvedValueOnce(JSON.stringify(script));
  fireEvent.change(input, { target: { files: [new File([''], 'translated.json')] } });
  await screen.findByText('Hola');
  vi.mocked(readTextFile).mockResolvedValueOnce('broken JSON');
  fireEvent.change(input, { target: { files: [new File([''], 'broken.json')] } });
  await screen.findByText('dub.script_json_invalid');
  expect(screen.getByText('dub.paste_translation_apply')).toBeDisabled();
});

it('still accepts plain dialogue with speaker labels', () => {
  setup();
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '[speaker] Hola' } });
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expect(screen.getByText('dub.paste_translation_apply')).toBeEnabled();
});


it('copies exactly the exported script JSON', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  setup();
  fireEvent.click(screen.getByText('dub.script_json_copy'));
  await waitFor(() => expect(writeText).toHaveBeenCalledWith(exportScriptJson(segments, 'en', 'es')));
});

it('shows success after copying the script', async () => {
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: vi.fn().mockResolvedValue(undefined) }, configurable: true,
  });
  vi.mocked(toast.success).mockClear();
  setup();
  fireEvent.click(screen.getByText('dub.script_json_copy'));
  await waitFor(() => expect(toast.success).toHaveBeenCalledWith('dub.script_json_copied'));
});

it('shows an error when copying the script fails', async () => {
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: vi.fn().mockRejectedValue(new Error('Clipboard denied')) }, configurable: true,
  });
  vi.mocked(toast.error).mockClear();
  setup();
  fireEvent.click(screen.getByText('dub.script_json_copy'));
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith('dub.script_json_copy_failed'));
});
