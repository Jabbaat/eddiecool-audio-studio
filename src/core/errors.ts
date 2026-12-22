export type StudioErrorCode =
  | 'NOT_A_VIDEO'
  | 'NOT_AN_AUDIO'
  | 'EMPTY_FILE'
  | 'TOO_BIG'
  | 'OUTPUT_TOO_BIG'
  | 'NO_AUDIO'
  | 'INVALID_MEDIA'
  | 'ENGINE_LOAD'
  | 'OUT_OF_MEMORY'
  | 'CONVERT_FAILED'
  | 'CANCELLED'
  | 'QUOTA_EXCEEDED'
  | 'SAVE_FAILED'
  | 'SHARE_FAILED'
  | 'UNKNOWN';

interface ErrorCopy {
  title: string;
  message: string;
}

const COPY: Record<StudioErrorCode, ErrorCopy> = {
  NOT_A_VIDEO: {
    title: 'Geen videobestand',
    message: 'Kies een geldig videobestand zoals MP4, MOV, MKV, WebM of 3GP.',
  },
  NOT_AN_AUDIO: {
    title: 'Geen audiobestand',
    message: 'Kies een ondersteund audiobestand zoals MP3, WAV, M4A, OGG of FLAC.',
  },
  EMPTY_FILE: {
    title: 'Leeg bestand',
    message: 'Dit bestand bevat 0 bytes en kan niet worden verwerkt.',
  },
  TOO_BIG: {
    title: 'Bestand te groot',
    message: 'Dit bestand overschrijdt de veilige groottegrens voor lokale verwerking.',
  },
  OUTPUT_TOO_BIG: {
    title: 'Uitvoer te groot voor geheugen',
    message: 'De geschatte uitvoer is groter dan 1,2 GB. Kies MP3, M4A of OGG in plaats van WAV/FLAC.',
  },
  NO_AUDIO: {
    title: 'Geen geluidsspoor gevonden',
    message: 'Deze video bevat geen audiospoor om te extraheren.',
  },
  INVALID_MEDIA: {
    title: 'Onleesbaar mediabestand',
    message: 'Het bestand is beschadigd of gebruikt een codec die niet kan worden gelezen.',
  },
  ENGINE_LOAD: {
    title: 'Audio-engine kon niet laden',
    message: 'De lokale FFmpeg-engine startte niet. Herlaad de app en probeer het opnieuw.',
  },
  OUT_OF_MEMORY: {
    title: 'Werkgeheugen vol',
    message: 'Het bestand kost te veel geheugen in deze browser. Kies een korter fragment of MP3/M4A.',
  },
  CONVERT_FAILED: {
    title: 'Verwerking mislukt',
    message: 'Het omzetten of knippen van de audio is niet gelukt. Bekijk de details voor meer info.',
  },
  CANCELLED: {
    title: 'Geannuleerd',
    message: 'De bewerking is gestopt.',
  },
  QUOTA_EXCEEDED: {
    title: 'Opslagruimte vol',
    message: 'De lokale browser-opslag is bijna vol. Verwijder eerst een paar nummers uit je bibliotheek.',
  },
  SAVE_FAILED: {
    title: 'Opslaan mislukt',
    message: 'Het bestand kon niet op het toestel worden opgeslagen.',
  },
  SHARE_FAILED: {
    title: 'Delen mislukt',
    message: 'Het bestand kon niet worden gedeeld. Probeer het eerst op te slaan.',
  },
  UNKNOWN: {
    title: 'Onverwachte fout',
    message: 'Er ging iets mis. Probeer het nog een keer.',
  },
};

export class StudioError extends Error {
  readonly code: StudioErrorCode;
  readonly title: string;
  readonly details?: string;

  constructor(code: StudioErrorCode, customMessage?: string, details?: string) {
    const info = COPY[code] ?? COPY.UNKNOWN;
    super(customMessage || info.message);
    this.name = 'StudioError';
    this.code = code;
    this.title = info.title;
    this.details = details ? details.slice(0, 1500) : undefined;
  }
}

export function toStudioError(err: unknown, fallbackCode: StudioErrorCode = 'UNKNOWN'): StudioError {
  if (err instanceof StudioError) return err;

  const raw = err instanceof Error ? `${err.name}: ${err.message}` : String(err ?? '');
  const lower = raw.toLowerCase();

  if (lower.includes('quotaexceeded') || lower.includes('storagequota')) {
    return new StudioError('QUOTA_EXCEEDED', undefined, raw);
  }
  if (lower.includes('abort') || lower.includes('cancel') || lower.includes('terminated')) {
    return new StudioError('CANCELLED', undefined, raw);
  }
  if (lower.includes('out of memory') || lower.includes('oom') || lower.includes('cannot enlarge memory')) {
    return new StudioError('OUT_OF_MEMORY', undefined, raw);
  }
  if (lower.includes('does not contain any stream') || lower.includes('matches no streams')) {
    return new StudioError('NO_AUDIO', undefined, raw);
  }
  if (lower.includes('moov atom not found') || lower.includes('invalid data found') || lower.includes('ebml')) {
    return new StudioError('INVALID_MEDIA', undefined, raw);
  }

  return new StudioError(fallbackCode, undefined, raw || undefined);
}
