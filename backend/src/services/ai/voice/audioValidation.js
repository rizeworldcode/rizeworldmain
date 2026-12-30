const MAX_VOICE_AUDIO_BYTES = 10 * 1024 * 1024; // 10 MB
const MIN_VOICE_AUDIO_BYTES = 32;

const MIME_NORMALIZATION_MAP = Object.freeze({
  'audio/webm': 'audio/webm',
  'audio/ogg': 'audio/ogg',
  'audio/mp4': 'audio/mp4',
  'audio/m4a': 'audio/mp4',
  'audio/x-m4a': 'audio/mp4',
  'audio/wav': 'audio/wav',
  'audio/wave': 'audio/wav',
  'audio/x-wav': 'audio/wav',
  'audio/mpeg': 'audio/mp3',
  'audio/mp3': 'audio/mp3',
});

function normalizeAudioMimeType(rawMime) {
  const base = String(rawMime || '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  return MIME_NORMALIZATION_MAP[base] || '';
}

function validateAudioSignature(buffer, normalizedMime) {
  if (!Buffer.isBuffer(buffer) || buffer.length < MIN_VOICE_AUDIO_BYTES) {
    return false;
  }

  switch (normalizedMime) {
    case 'audio/webm':
      // EBML header: 1A 45 DF A3
      return buffer[0] === 0x1a && buffer[1] === 0x45 && buffer[2] === 0xdf && buffer[3] === 0xa3;

    case 'audio/ogg':
      // "OggS"
      return buffer.subarray(0, 4).toString('ascii') === 'OggS';

    case 'audio/wav':
      // "RIFF....WAVE"
      return (
        buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
        buffer.subarray(8, 12).toString('ascii') === 'WAVE'
      );

    case 'audio/mp4':
      // ISO BMFF box: ....ftyp
      return buffer.subarray(4, 8).toString('ascii') === 'ftyp';

    case 'audio/mp3': {
      // ID3v2 tag or MPEG audio frame sync (0xFF 0xE0+)
      const isId3 = buffer.subarray(0, 3).toString('ascii') === 'ID3';
      const isFrameSync = buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0;
      return isId3 || isFrameSync;
    }

    default:
      return false;
  }
}

function validateUploadedAudioFile(file) {
  if (!file || !file.buffer) {
    return { valid: false, statusCode: 400, code: 'MISSING_AUDIO', message: 'Audio recording file is required.' };
  }

  if (!Buffer.isBuffer(file.buffer) || file.buffer.length === 0) {
    return { valid: false, statusCode: 400, code: 'EMPTY_AUDIO', message: 'Audio recording cannot be empty.' };
  }

  if (file.buffer.length > MAX_VOICE_AUDIO_BYTES) {
    return {
      valid: false,
      statusCode: 413,
      code: 'AUDIO_TOO_LARGE',
      message: 'Audio recording exceeds the 10 MB maximum size limit.',
    };
  }

  const normalizedMime = normalizeAudioMimeType(file.mimetype);
  if (!normalizedMime) {
    return {
      valid: false,
      statusCode: 400,
      code: 'UNSUPPORTED_AUDIO_FORMAT',
      message: 'Unsupported audio format. Allowed formats: WebM, OGG, MP4/M4A, WAV, MP3.',
    };
  }

  if (file.buffer.length < MIN_VOICE_AUDIO_BYTES || !validateAudioSignature(file.buffer, normalizedMime)) {
    return {
      valid: false,
      statusCode: 400,
      code: 'MALFORMED_AUDIO',
      message: 'Invalid or corrupted audio file signature.',
    };
  }

  return {
    valid: true,
    normalizedMime,
    sizeBytes: file.buffer.length,
  };
}

module.exports = {
  MAX_VOICE_AUDIO_BYTES,
  MIN_VOICE_AUDIO_BYTES,
  normalizeAudioMimeType,
  validateAudioSignature,
  validateUploadedAudioFile,
};
