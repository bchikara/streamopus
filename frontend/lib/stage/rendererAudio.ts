/**
 * What the stream renderer (and the program recording, which uses the same
 * template) may subscribe to: people on stage, and never a producer. Producers
 * are never on stage (the server keeps them off), and their LiveKit metadata
 * says `producer`, so a producer's push-to-talk can never reach viewers or a
 * recording even if the stage list were wrong.
 */

export function roleOfMetadata(metadata: string | undefined): string | null {
  if (!metadata) return null;
  try {
    const parsed: unknown = JSON.parse(metadata);
    return parsed && typeof parsed === 'object' && typeof (parsed as { role?: unknown }).role === 'string' ? (parsed as { role: string }).role : null;
  } catch {
    // Metadata that is not JSON carries no role.
    return null;
  }
}

export function rendererMaySubscribe(stage: readonly string[], identity: string, metadata: string | undefined): boolean {
  return stage.includes(identity) && roleOfMetadata(metadata) !== 'producer';
}
