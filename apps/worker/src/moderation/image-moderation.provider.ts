import { Logger, type Provider } from '@nestjs/common';
import {
  DetectModerationLabelsCommand,
  type ModerationLabel,
  RekognitionClient,
} from '@aws-sdk/client-rekognition';
import type { StoredModerationLabel } from '@bholtav/db';
import { ENV, type Env } from '../config/env.js';

/** What an image check found. Moderators only: never shown to the seller or buyers. */
export interface ImageModerationResult {
  /** Highest confidence (0–100, rounded) of an explicit nudity / sexual content label. */
  readonly nsfwConfidence: number;
  /** The top labels with their confidence (no image data). */
  readonly labels: readonly StoredModerationLabel[];
}

/**
 * Checks one image for explicit content (Step 19, user decision: AWS Rekognition behind this
 * interface so the provider can be switched). `image` is a JPEG (Rekognition accepts JPEG and PNG
 * only; our stored sizes are WebP).
 */
export interface ImageModerationProvider {
  readonly name: string;
  moderate(image: Buffer): Promise<ImageModerationResult>;
}

/**
 * Injection token: the configured provider, or null when image checks are off
 * (`IMAGE_MODERATION_PROVIDER=none`, refused in production).
 */
export const IMAGE_MODERATION_PROVIDER = Symbol('IMAGE_MODERATION_PROVIDER');

/** Labels kept for moderators. */
export const MAX_STORED_LABELS = 5;
/** Lowest label confidence Rekognition returns to us. */
const MIN_LABEL_CONFIDENCE = 50;

/**
 * Rekognition moderation labels (taxonomy v6 and v7) that mean nudity or sexual content. A label
 * counts when its own name or its parent's is listed, so the second- and third-level labels under
 * "Explicit" / "Explicit Nudity" count too. Swimwear, suggestive poses, kissing, violence, drugs
 * and the like are kept as labels for moderators but do not raise the NSFW confidence.
 */
const EXPLICIT_LABELS: ReadonlySet<string> = new Set([
  'Explicit',
  'Explicit Nudity',
  'Explicit Sexual Activity',
  'Sexual Activity',
  'Sex Toys',
  'Nudity',
  'Graphic Male Nudity',
  'Graphic Female Nudity',
  'Illustrated Explicit Nudity',
  'Exposed Male Genitalia',
  'Exposed Female Genitalia',
  'Exposed Buttocks or Anus',
  'Exposed Female Nipple',
]);

/** The NSFW confidence and the top labels of a Rekognition answer. Pure. */
export function summarizeModerationLabels(
  labels: readonly Pick<ModerationLabel, 'Name' | 'ParentName' | 'Confidence'>[],
): ImageModerationResult {
  let nsfw = 0;
  const named: StoredModerationLabel[] = [];
  for (const label of labels) {
    const name = label.Name;
    const confidence = Math.max(0, Math.min(100, label.Confidence ?? 0));
    if (name === undefined || name === '') continue;
    named.push({ name, confidence: Math.round(confidence * 10) / 10 });
    if (EXPLICIT_LABELS.has(name) || EXPLICIT_LABELS.has(label.ParentName ?? '')) {
      nsfw = Math.max(nsfw, confidence);
    }
  }
  named.sort((a, b) => b.confidence - a.confidence || a.name.localeCompare(b.name));
  return { nsfwConfidence: Math.round(nsfw), labels: named.slice(0, MAX_STORED_LABELS) };
}

/**
 * AWS Rekognition DetectModerationLabels. Credentials come from the default AWS chain (the ECS task
 * role in production, a local profile or variables in development): never from code or config.
 */
export class RekognitionImageModerationProvider implements ImageModerationProvider {
  readonly name = 'rekognition';
  private readonly client: RekognitionClient;

  constructor(region: string) {
    this.client = new RekognitionClient({ region, maxAttempts: 3 });
  }

  async moderate(image: Buffer): Promise<ImageModerationResult> {
    const response = await this.client.send(
      new DetectModerationLabelsCommand({
        Image: { Bytes: image },
        MinConfidence: MIN_LABEL_CONFIDENCE,
      }),
    );
    return summarizeModerationLabels(response.ModerationLabels ?? []);
  }

  destroy(): void {
    this.client.destroy();
  }
}

/** The provider from the environment (null: checks skipped; never in production). */
export const imageModerationProvider: Provider = {
  provide: IMAGE_MODERATION_PROVIDER,
  inject: [ENV],
  useFactory: (env: Env): ImageModerationProvider | null => {
    if (env.IMAGE_MODERATION_PROVIDER === 'rekognition') {
      return new RekognitionImageModerationProvider(env.AWS_REKOGNITION_REGION);
    }
    // The environment check refuses this already; kept so a wrong config can never slip through.
    if (env.NODE_ENV === 'production') {
      throw new Error('Production needs an image moderation provider (IMAGE_MODERATION_PROVIDER)');
    }
    new Logger('ImageModeration').warn(
      'IMAGE_MODERATION_PROVIDER=none: NSFW checks of listing photos are skipped',
    );
    return null;
  },
};
