// @vitest-environment jsdom
import type { Media } from '@bholtav/api-client';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState, useSyncExternalStore } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/lib/i18n/I18nProvider';
import { UploadList, type Uploader } from '@/lib/sell/upload-list';
import type { VideoMeta } from '@/lib/sell/uploaders';
import { makeVideo } from '@/test-utils/listings';
import { VideoStep } from './VideoStep';

function Harness({
  upload,
  duration,
  readOnly = false,
}: {
  upload: Uploader<VideoMeta>;
  duration: number | null;
  readOnly?: boolean;
}) {
  const [list] = useState(() => new UploadList<VideoMeta>({ upload, concurrency: 1 }));
  const items = useSyncExternalStore(list.subscribe, list.getSnapshot, list.getSnapshot);
  return (
    <VideoStep
      list={list}
      items={items}
      errors={{}}
      readOnly={readOnly}
      readDuration={() => Promise.resolve(duration)}
    />
  );
}

function renderStep(duration: number | null, upload: Uploader<VideoMeta>, readOnly = false) {
  return render(
    <I18nProvider initialLanguage="en" initialSaved={false} onLanguageChange={vi.fn()}>
      <Harness upload={upload} duration={duration} readOnly={readOnly} />
    </I18nProvider>,
  );
}

function pick(file: File) {
  fireEvent.change(screen.getByLabelText('Choose video'), { target: { files: [file] } });
}

const VIDEO = new File([new Uint8Array(2048)], 'clip.mp4', { type: 'video/mp4' });

beforeEach(() => {
  URL.createObjectURL = vi.fn(() => 'blob:video');
  URL.revokeObjectURL = vi.fn();
});

afterEach(cleanup);

describe('VideoStep', () => {
  it('trims a long video to a 5–10 s clip and uploads it with the clip', async () => {
    const upload = vi.fn<Uploader<VideoMeta>>(() => new Promise<Media>(() => undefined));
    renderStep(30, upload);
    pick(VIDEO);

    const start = await screen.findByLabelText(/^Start/);
    expect(screen.getByText('Choose the best 5–10 seconds')).toBeTruthy();
    fireEvent.change(start, { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Use this clip' }));

    await waitFor(() => {
      expect(upload).toHaveBeenCalledTimes(1);
    });
    expect(upload.mock.calls[0]?.[0]).toBe(VIDEO);
    expect(upload.mock.calls[0]?.[1]).toEqual({ clip: { startSeconds: 5, endSeconds: 15 } });
    expect(screen.getByRole('progressbar')).toBeTruthy();
  });

  it('uploads a video that is already 5–10 s long without a clip', async () => {
    const upload = vi.fn<Uploader<VideoMeta>>(() => Promise.resolve(makeVideo()));
    renderStep(8, upload);
    pick(VIDEO);
    fireEvent.click(await screen.findByRole('button', { name: 'Use this clip' }));

    expect(await screen.findByText('Your video is ready.')).toBeTruthy();
    expect(upload.mock.calls[0]?.[1]).toEqual({ clip: null });
    expect(screen.getByRole('img', { name: 'Video thumbnail' })).toBeTruthy();
    expect(screen.getByLabelText('Choose another video')).toBeTruthy();
  });

  it('refuses a video shorter than 5 seconds', async () => {
    const upload = vi.fn<Uploader<VideoMeta>>();
    renderStep(3, upload);
    pick(VIDEO);
    expect(await screen.findByText('The video must be at least 5 seconds long.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Use this clip' })).toBeNull();
    expect(upload).not.toHaveBeenCalled();
  });

  it('refuses a video it cannot read', async () => {
    renderStep(null, vi.fn<Uploader<VideoMeta>>());
    pick(VIDEO);
    expect(await screen.findByText('Could not read this video. Try another one.')).toBeTruthy();
  });

  it('refuses a file that is not a video type the API accepts', async () => {
    renderStep(8, vi.fn<Uploader<VideoMeta>>());
    pick(new File(['x'], 'clip.avi', { type: 'video/x-msvideo' }));
    expect(await screen.findByText('This file type is not supported.')).toBeTruthy();
    expect(screen.queryByText('Choose the best 5–10 seconds')).toBeNull();
  });

  it('shows the failure and retries the upload', async () => {
    let attempts = 0;
    const upload = vi.fn<Uploader<VideoMeta>>(() => {
      attempts += 1;
      return attempts === 1
        ? Promise.reject(new TypeError('offline'))
        : Promise.resolve(makeVideo());
    });
    renderStep(8, upload);
    pick(VIDEO);
    fireEvent.click(await screen.findByRole('button', { name: 'Use this clip' }));

    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Your video is ready.')).toBeTruthy();
    expect(upload).toHaveBeenCalledTimes(2);
  });

  it('has no pickers when read-only', () => {
    renderStep(8, vi.fn<Uploader<VideoMeta>>(), true);
    expect(screen.queryByLabelText('Choose video')).toBeNull();
    expect(screen.queryByLabelText('Record video')).toBeNull();
  });
});
