import { describe, expect, it } from 'vitest';

import {
  base64urlEncode,
  generateCodeChallenge,
  generateCodeChallengeFromVerifier,
  generateCodeVerifier,
  sha256,
} from '@/auth/helper';

// The example of the PKCE specification (RFC 7636, appendix B): 32 random bytes, the code verifier they give,
// and the code challenge of that verifier.
const RFC_RANDOM_BYTES = [
  116, 24, 223, 180, 151, 153, 224, 37, 79, 250, 96, 125, 216, 173, 187, 186,
  22, 212, 37, 77, 105, 214, 191, 240, 91, 88, 5, 88, 83, 132, 141, 121,
];
const RFC_CODE_VERIFIER = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
const RFC_CODE_CHALLENGE = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';

// Base64url without padding: the characters a code verifier or a code challenge may hold.
const BASE64URL = /^[A-Za-z0-9_-]+$/;

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

describe('base64urlEncode', () => {
  it('encodes the bytes in base64url without padding', () => {
    expect(base64urlEncode(new Uint8Array(RFC_RANDOM_BYTES))).toBe(RFC_CODE_VERIFIER);
  });

  it('replaces the characters of base64 that are not allowed in a URL', () => {
    // In base64, these bytes are '+/8='.
    expect(base64urlEncode(new Uint8Array([251, 255]))).toBe('-_8');
  });
});

describe('generateCodeVerifier', () => {
  it('returns 32 random bytes in base64url, that is 43 characters', () => {
    const codeVerifier = generateCodeVerifier();

    expect(codeVerifier).toHaveLength(43);
    expect(codeVerifier).toMatch(BASE64URL);
  });

  it('returns a new value each time', () => {
    expect(generateCodeVerifier()).not.toBe(generateCodeVerifier());
  });
});

describe('sha256', () => {
  it('hashes the text in SHA-256', async () => {
    const hash = await sha256('abc');

    expect(toHex(hash)).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});

describe('generateCodeChallengeFromVerifier', () => {
  it('returns the SHA-256 hash of the verifier in base64url, as the PKCE specification does', async () => {
    expect(await generateCodeChallengeFromVerifier(RFC_CODE_VERIFIER)).toBe(RFC_CODE_CHALLENGE);
  });
});

describe('generateCodeChallenge', () => {
  it('returns the challenge of a new verifier each time', async () => {
    const first = await generateCodeChallenge();
    const second = await generateCodeChallenge();

    expect(first).toHaveLength(43);
    expect(first).toMatch(BASE64URL);
    expect(first).not.toBe(second);
  });
});
