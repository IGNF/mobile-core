import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HttpResponse } from '@capacitor/core';
import type { ApiResponse } from 'collaboratif-client-api';

import { AuthManager } from '@/auth/AuthManager';
import { AUTH_ERROR_CODES } from '@/auth/ErrorCodes';
import { generateCodeChallengeFromVerifier } from '@/auth/helper';
import { ACCESS_TOKEN_EXPIRES_AT_KEY, REFRESH_TOKEN_EXPIRES_AT_KEY, TEMP_CODE_VERIFIER_KEY } from '@/auth/Values';
import {
  Browser,
  CapacitorHttp,
  Device,
  activeListeners,
  closeBrowser,
  openAppUrl,
  resetCapacitor,
  waitForBrowser,
} from '../../helpers/capacitor';

// The Capacitor packages are replaced by the fake phone of tests/helpers/capacitor.ts.
vi.mock('@capacitor/app', () => import('../../helpers/capacitor'));
vi.mock('@capacitor/browser', () => import('../../helpers/capacitor'));
vi.mock('@capacitor/core', () => import('../../helpers/capacitor'));
vi.mock('@capacitor/device', () => import('../../helpers/capacitor'));

const CONFIG = {
  apiBaseUrl: 'https://api.example.test/gcms/api',
  oAuthBaseUrl: 'https://sso.example.test/realms/demo/protocol/openid-connect',
  oAuthClientId: 'espaceco',
};

const REDIRECT_URI = 'fr.ign.espaceco://auth/callback';

const API_USER = {
  id: 42,
  email: 'jeanne.dupont@example.test',
  firstName: 'Jeanne',
  lastName: 'Dupont',
  username: 'jdupont',
  communities_member: [{ id: 1, community_id: 5, community_name: 'BDUni' }],
};

const USER = {
  id: 42,
  email: 'jeanne.dupont@example.test',
  firstName: 'Jeanne',
  lastName: 'Dupont',
  username: 'jdupont',
  communities: [],
  communities_member: [{ id: 1, community_id: 5, community_name: 'BDUni' }],
};

const TOKEN_DATA = {
  access_token: 'access-token',
  refresh_token: 'refresh-token',
  id_token: 'id-token',
  expires_in: 300,
  refresh_expires_in: 1800,
  token_type: 'Bearer',
};

const TOKENS = {
  accessToken: 'access-token',
  refreshToken: 'refresh-token',
  idToken: 'id-token',
  expiresIn: 300,
  refreshExpiresIn: 1800,
};

/** localStorage does not exist in Node: the tests use this one, kept in memory. */
function createLocalStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() {
      return values.size;
    },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => Array.from(values.keys())[index] ?? null,
    removeItem: (key) => {
      values.delete(key);
    },
    setItem: (key, value) => {
      values.set(key, value);
    },
  };
}

function createManager() {
  const manager = new AuthManager(CONFIG);
  // The API client would ask the server for the user: it answers with API_USER instead.
  const getUser = vi.spyOn(manager.apiClient.user, 'get').mockResolvedValue({ data: API_USER } as ApiResponse);
  // The real setCredentials cannot encrypt the password in Node: the API client imports crypto-js in a way
  // that only works once bundled by Vite. It keeps the username, as the real one does.
  const setCredentials = vi.spyOn(manager.apiClient, 'setCredentials').mockImplementation((username) => {
    manager.apiClient.username = username;
    manager.apiClient.password = 'encrypted-password';
  });
  return { manager, getUser, setCredentials };
}

function tokenResponse(data: Record<string, unknown> = TOKEN_DATA, status = 200): HttpResponse {
  return { status, data, headers: {}, url: '' };
}

/** The parameters of a URL or of a form, as an object. */
function paramsOf(params: URLSearchParams): Record<string, string> {
  const values: Record<string, string> = {};
  params.forEach((value, key) => {
    values[key] = value;
  });
  return values;
}

/** The form sent to the SSO by the request number `index`, as an object. */
function sentForm(index = 0): Record<string, string> {
  return paramsOf(new URLSearchParams(CapacitorHttp.post.mock.calls[index][0].data));
}

beforeEach(() => {
  vi.stubGlobal('localStorage', createLocalStorage());
  resetCapacitor();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('AuthManager', () => {
  describe('constructor', () => {
    it('creates an API client for the API and the SSO of the configuration', () => {
      const manager = new AuthManager(CONFIG);

      expect(manager.config).toBe(CONFIG);
      expect(manager.apiClient.getBaseUrl()).toBe(CONFIG.apiBaseUrl);
      expect(manager.apiClient.clientAuth?.clientId).toBe('espaceco');
    });
  });

  describe('loginWithPassword', () => {
    it('returns the user of the API when the credentials are right', async () => {
      const { manager, getUser, setCredentials } = createManager();

      const result = await manager.loginWithPassword('jdupont', 'secret');

      expect(result).toEqual({ success: true, user: USER });
      expect(setCredentials).toHaveBeenCalledWith('jdupont', 'secret');
      expect(getUser).toHaveBeenCalledWith('me');
    });

    it('disconnects and returns UNAUTHORIZED when the API refuses the credentials', async () => {
      const { manager, getUser } = createManager();
      getUser.mockRejectedValueOnce({ response: { status: 401 } });
      const disconnect = vi.spyOn(manager.apiClient, 'disconnect').mockImplementation(() => {});

      const result = await manager.loginWithPassword('jdupont', 'wrong');

      expect(result).toEqual({ success: false, user: null, error: new Error(AUTH_ERROR_CODES.UNAUTHORIZED) });
      expect(disconnect).toHaveBeenCalled();
    });

    it('returns LOGIN_FAILED for any other error of the API', async () => {
      const { manager, getUser } = createManager();
      getUser.mockRejectedValueOnce(new Error('Network down'));

      const result = await manager.loginWithPassword('jdupont', 'secret');

      expect(result).toEqual({ success: false, user: null, error: new Error(AUTH_ERROR_CODES.LOGIN_FAILED) });
    });

    it('throws FAILED_TO_DISCONNECT when the API client cannot disconnect after a failure', async () => {
      const { manager, getUser } = createManager();
      getUser.mockRejectedValueOnce(new Error('Network down'));
      vi.spyOn(manager.apiClient, 'disconnect').mockImplementation(() => {
        throw new Error('Disconnection failed');
      });

      await expect(manager.loginWithPassword('jdupont', 'secret')).rejects.toThrow(AUTH_ERROR_CODES.FAILED_TO_DISCONNECT);
    });
  });

  describe('loginWithOAuth', () => {
    describe('on a phone', () => {
      it('opens the SSO in the in-app browser with a PKCE code challenge', async () => {
        const { manager } = createManager();

        const login = manager.loginWithOAuth(REDIRECT_URI);
        const authUrl = new URL(await waitForBrowser());

        const codeVerifier = localStorage.getItem(TEMP_CODE_VERIFIER_KEY);
        expect(codeVerifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
        expect(`${authUrl.origin}${authUrl.pathname}`).toBe(`${CONFIG.oAuthBaseUrl}/auth`);
        expect(paramsOf(authUrl.searchParams)).toMatchObject({
          client_id: 'espaceco',
          redirect_uri: REDIRECT_URI,
          response_type: 'code',
          scope: 'openid profile email',
          code_challenge: await generateCodeChallengeFromVerifier(codeVerifier!),
          code_challenge_method: 'S256',
        });

        await closeBrowser();
        await login;
      });

      it('logs the user in with the code the SSO sends back to the app', async () => {
        const { manager } = createManager();
        CapacitorHttp.post.mockResolvedValue(tokenResponse());

        const login = manager.loginWithOAuth(REDIRECT_URI);
        await waitForBrowser();
        const codeVerifier = localStorage.getItem(TEMP_CODE_VERIFIER_KEY);
        await openAppUrl(`${REDIRECT_URI}?session_state=abc&code=the-code`);

        expect(await login).toEqual({ success: true, user: USER, tokens: TOKENS });
        expect(sentForm()).toMatchObject({ code: 'the-code', code_verifier: codeVerifier });
        expect(localStorage.getItem(TEMP_CODE_VERIFIER_KEY)).toBeNull();
        expect(activeListeners()).toEqual([]);
      });

      it('ignores the links that do not go to the redirect URI', async () => {
        const { manager } = createManager();
        CapacitorHttp.post.mockResolvedValue(tokenResponse());

        const login = manager.loginWithOAuth(REDIRECT_URI);
        await waitForBrowser();
        await openAppUrl('fr.ign.other://auth/callback?code=other-code');

        expect(CapacitorHttp.post).not.toHaveBeenCalled();

        await openAppUrl(`${REDIRECT_URI}?code=the-code`);
        expect((await login).success).toBe(true);
        expect(sentForm().code).toBe('the-code');
      });

      it('fails with OAUTH_CALLBACK_FAILED when the SSO sends back an error', async () => {
        const { manager } = createManager();

        const login = manager.loginWithOAuth(REDIRECT_URI);
        await waitForBrowser();
        await openAppUrl(`${REDIRECT_URI}?error=access_denied`);

        expect(await login).toEqual({ success: false, user: null, error: new Error(AUTH_ERROR_CODES.OAUTH_CALLBACK_FAILED) });
        expect(CapacitorHttp.post).not.toHaveBeenCalled();
        expect(localStorage.getItem(TEMP_CODE_VERIFIER_KEY)).toBeNull();
      });

      it('fails with NO_AUTHORIZATION_CODE when the SSO sends back no code', async () => {
        const { manager } = createManager();

        const login = manager.loginWithOAuth(REDIRECT_URI);
        await waitForBrowser();
        await openAppUrl(REDIRECT_URI);

        expect(await login).toEqual({ success: false, user: null, error: new Error(AUTH_ERROR_CODES.NO_AUTHORIZATION_CODE) });
        expect(localStorage.getItem(TEMP_CODE_VERIFIER_KEY)).toBeNull();
      });

      it('fails with OAUTH_CALLBACK_FAILED when the user closes the browser', async () => {
        const { manager } = createManager();

        const login = manager.loginWithOAuth(REDIRECT_URI);
        await waitForBrowser();
        await closeBrowser();

        expect(await login).toEqual({ success: false, user: null, error: new Error(AUTH_ERROR_CODES.OAUTH_CALLBACK_FAILED) });
        expect(localStorage.getItem(TEMP_CODE_VERIFIER_KEY)).toBeNull();
        expect(activeListeners()).toEqual([]);
      });

      it('keeps waiting for the tokens when the browser closes after the redirect', async () => {
        const { manager } = createManager();
        // The SSO answers only when the test calls answerTokenRequest, so that the browser closes in the meantime.
        let answerTokenRequest: (response: HttpResponse) => void = () => {};
        CapacitorHttp.post.mockReturnValue(new Promise((resolve) => {
          answerTokenRequest = resolve;
        }));

        const login = manager.loginWithOAuth(REDIRECT_URI);
        await waitForBrowser();
        const redirect = openAppUrl(`${REDIRECT_URI}?code=the-code`);
        await closeBrowser();
        answerTokenRequest(tokenResponse());
        await redirect;

        expect(await login).toEqual({ success: true, user: USER, tokens: TOKENS });
      });

      it('fails with OAUTH_CALLBACK_FAILED when the browser cannot open', async () => {
        const { manager } = createManager();
        Browser.open.mockRejectedValueOnce(new Error('No browser'));

        const result = await manager.loginWithOAuth(REDIRECT_URI);

        expect(result).toEqual({ success: false, user: null, error: new Error(AUTH_ERROR_CODES.OAUTH_CALLBACK_FAILED) });
        expect(localStorage.getItem(TEMP_CODE_VERIFIER_KEY)).toBeNull();
        expect(activeListeners()).toEqual([]);
      });

      it('fails with OAUTH_CALLBACK_FAILED when the platform cannot be read', async () => {
        const { manager } = createManager();
        Device.getInfo.mockRejectedValueOnce(new Error('No device'));

        const result = await manager.loginWithOAuth(REDIRECT_URI);

        expect(result).toEqual({ success: false, user: null, error: new Error(AUTH_ERROR_CODES.OAUTH_CALLBACK_FAILED) });
        expect(Browser.open).not.toHaveBeenCalled();
      });
    });

    describe('on the web', () => {
      it('sends the page to the SSO and returns OAUTH_REDIRECT, keeping the code verifier for the callback page', async () => {
        const { manager } = createManager();
        Device.getInfo.mockResolvedValue({ platform: 'web' });
        vi.stubGlobal('window', { location: { href: 'https://app.example.test/login' } });

        const result = await manager.loginWithOAuth('https://app.example.test/auth/callback');

        expect(result).toEqual({ success: false, user: null, error: new Error(AUTH_ERROR_CODES.OAUTH_REDIRECT) });
        const authUrl = new URL(window.location.href);
        expect(`${authUrl.origin}${authUrl.pathname}`).toBe(`${CONFIG.oAuthBaseUrl}/auth`);
        expect(authUrl.searchParams.get('redirect_uri')).toBe('https://app.example.test/auth/callback');
        const codeVerifier = localStorage.getItem(TEMP_CODE_VERIFIER_KEY);
        expect(authUrl.searchParams.get('code_challenge')).toBe(await generateCodeChallengeFromVerifier(codeVerifier!));
        expect(Browser.open).not.toHaveBeenCalled();
      });
    });
  });

  describe('completeOAuthCallback', () => {
    beforeEach(() => {
      localStorage.setItem(TEMP_CODE_VERIFIER_KEY, 'the-code-verifier');
    });

    it('exchanges the code and the stored code verifier for tokens, then returns the user and the tokens', async () => {
      const { manager } = createManager();
      CapacitorHttp.post.mockResolvedValue(tokenResponse());

      const result = await manager.completeOAuthCallback('the-code', REDIRECT_URI);

      expect(result).toEqual({ success: true, user: USER, tokens: TOKENS });
      expect(CapacitorHttp.post).toHaveBeenCalledWith(expect.objectContaining({
        url: `${CONFIG.oAuthBaseUrl}/token`,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      }));
      expect(sentForm()).toEqual({
        grant_type: 'authorization_code',
        client_id: 'espaceco',
        code: 'the-code',
        redirect_uri: REDIRECT_URI,
        code_verifier: 'the-code-verifier',
      });
    });

    it('gives the tokens to the API client before asking for the user', async () => {
      const { manager } = createManager();
      CapacitorHttp.post.mockResolvedValue(tokenResponse());
      const setExternalToken = vi.spyOn(manager.apiClient, 'setExternalToken');

      await manager.completeOAuthCallback('the-code', REDIRECT_URI);

      expect(setExternalToken).toHaveBeenCalledWith('access-token', 'refresh-token', 300, 1800);
      expect(manager.apiClient.clientAuth?.token).toBe('access-token');
    });

    it('stores when the tokens expire and forgets the code verifier', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-03-02T10:00:00Z'));
      const { manager } = createManager();
      CapacitorHttp.post.mockResolvedValue(tokenResponse());

      await manager.completeOAuthCallback('the-code', REDIRECT_URI);

      expect(localStorage.getItem(ACCESS_TOKEN_EXPIRES_AT_KEY)).toBe(String(Date.parse('2026-03-02T10:05:00Z')));
      expect(localStorage.getItem(REFRESH_TOKEN_EXPIRES_AT_KEY)).toBe(String(Date.parse('2026-03-02T10:30:00Z')));
      expect(localStorage.getItem(TEMP_CODE_VERIFIER_KEY)).toBeNull();
    });

    it('stores no refresh expiry when the SSO gives none', async () => {
      const { manager } = createManager();
      localStorage.setItem(REFRESH_TOKEN_EXPIRES_AT_KEY, '1000');
      CapacitorHttp.post.mockResolvedValue(tokenResponse({ ...TOKEN_DATA, refresh_expires_in: 0 }));

      await manager.completeOAuthCallback('the-code', REDIRECT_URI);

      expect(localStorage.getItem(REFRESH_TOKEN_EXPIRES_AT_KEY)).toBeNull();
      expect(localStorage.getItem(ACCESS_TOKEN_EXPIRES_AT_KEY)).not.toBeNull();
    });

    it('fails with CODE_VERIFIER_MISSING when no login was started', async () => {
      const { manager } = createManager();
      localStorage.removeItem(TEMP_CODE_VERIFIER_KEY);

      const result = await manager.completeOAuthCallback('the-code', REDIRECT_URI);

      expect(result).toEqual({ success: false, user: null, error: new Error(AUTH_ERROR_CODES.CODE_VERIFIER_MISSING) });
      expect(CapacitorHttp.post).not.toHaveBeenCalled();
    });

    it('fails with TOKEN_EXCHANGE_FAILED when the SSO refuses the code', async () => {
      const { manager, getUser } = createManager();
      CapacitorHttp.post.mockResolvedValue(tokenResponse({ error: 'invalid_grant' }, 400));

      const result = await manager.completeOAuthCallback('the-code', REDIRECT_URI);

      expect(result).toEqual({ success: false, user: null, error: new Error(AUTH_ERROR_CODES.TOKEN_EXCHANGE_FAILED) });
      expect(getUser).not.toHaveBeenCalled();
    });

    it('fails with TOKEN_EXCHANGE_FAILED and forgets the code verifier when the SSO cannot be reached', async () => {
      const { manager } = createManager();
      CapacitorHttp.post.mockRejectedValue(new Error('Network down'));

      const result = await manager.completeOAuthCallback('the-code', REDIRECT_URI);

      expect(result).toEqual({ success: false, user: null, error: new Error(AUTH_ERROR_CODES.TOKEN_EXCHANGE_FAILED) });
      expect(localStorage.getItem(TEMP_CODE_VERIFIER_KEY)).toBeNull();
    });

    it('fails with OAUTH_CALLBACK_FAILED when the user cannot be read', async () => {
      const { manager, getUser } = createManager();
      CapacitorHttp.post.mockResolvedValue(tokenResponse());
      getUser.mockRejectedValueOnce(new Error('Network down'));

      const result = await manager.completeOAuthCallback('the-code', REDIRECT_URI);

      expect(result).toEqual({ success: false, user: null, error: new Error(AUTH_ERROR_CODES.OAUTH_CALLBACK_FAILED) });
    });
  });

  describe('refreshAccessToken', () => {
    it('asks the SSO for new tokens with the refresh token', async () => {
      const { manager } = createManager();
      CapacitorHttp.post.mockResolvedValue(tokenResponse());

      const result = await manager.refreshAccessToken('old-refresh-token');

      expect(result).toEqual({ success: true, tokens: TOKENS });
      expect(CapacitorHttp.post.mock.calls[0][0].url).toBe(`${CONFIG.oAuthBaseUrl}/token`);
      expect(sentForm()).toEqual({
        grant_type: 'refresh_token',
        client_id: 'espaceco',
        refresh_token: 'old-refresh-token',
      });
    });

    it('stores when the new tokens expire', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-03-02T10:00:00Z'));
      const { manager } = createManager();
      CapacitorHttp.post.mockResolvedValue(tokenResponse());

      await manager.refreshAccessToken('old-refresh-token');

      expect(localStorage.getItem(ACCESS_TOKEN_EXPIRES_AT_KEY)).toBe(String(Date.parse('2026-03-02T10:05:00Z')));
      expect(localStorage.getItem(REFRESH_TOKEN_EXPIRES_AT_KEY)).toBe(String(Date.parse('2026-03-02T10:30:00Z')));
    });

    it('fails with REFRESH_TOKEN_MISSING without a refresh token', async () => {
      const { manager } = createManager();

      const result = await manager.refreshAccessToken('');

      expect(result).toEqual({ success: false, error: new Error(AUTH_ERROR_CODES.REFRESH_TOKEN_MISSING) });
      expect(CapacitorHttp.post).not.toHaveBeenCalled();
    });

    it('fails with REFRESH_TOKEN_EXPIRED once the refresh token has expired, without asking the SSO', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-03-02T10:30:00Z'));
      const { manager } = createManager();
      localStorage.setItem(REFRESH_TOKEN_EXPIRES_AT_KEY, String(Date.parse('2026-03-02T10:30:00Z')));

      const result = await manager.refreshAccessToken('old-refresh-token');

      expect(result).toEqual({ success: false, error: new Error(AUTH_ERROR_CODES.REFRESH_TOKEN_EXPIRED) });
      expect(CapacitorHttp.post).not.toHaveBeenCalled();
    });

    it('still refreshes the tokens just before the refresh token expires', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-03-02T10:29:59Z'));
      const { manager } = createManager();
      localStorage.setItem(REFRESH_TOKEN_EXPIRES_AT_KEY, String(Date.parse('2026-03-02T10:30:00Z')));
      CapacitorHttp.post.mockResolvedValue(tokenResponse());

      const result = await manager.refreshAccessToken('old-refresh-token');

      expect(result.success).toBe(true);
    });

    it('fails with REFRESH_TOKEN_FAILED when the SSO refuses the refresh token', async () => {
      const { manager } = createManager();
      CapacitorHttp.post.mockResolvedValue(tokenResponse({ error: 'invalid_grant' }, 400));

      const result = await manager.refreshAccessToken('old-refresh-token');

      expect(result).toEqual({ success: false, error: new Error(AUTH_ERROR_CODES.REFRESH_TOKEN_FAILED) });
    });

    it('fails with REFRESH_TOKEN_FAILED when the SSO cannot be reached', async () => {
      const { manager } = createManager();
      CapacitorHttp.post.mockRejectedValue(new Error('Network down'));

      const result = await manager.refreshAccessToken('old-refresh-token');

      expect(result).toEqual({ success: false, error: new Error(AUTH_ERROR_CODES.REFRESH_TOKEN_FAILED) });
    });
  });

  describe('isAccessTokenExpired', () => {
    it('considers the token expired when no expiry is stored', async () => {
      const { manager } = createManager();

      expect(await manager.isAccessTokenExpired()).toBe(true);
    });

    it('considers the token of a login valid until one minute before it expires', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-03-02T10:00:00Z'));
      const { manager } = createManager();
      localStorage.setItem(TEMP_CODE_VERIFIER_KEY, 'the-code-verifier');
      CapacitorHttp.post.mockResolvedValue(tokenResponse());
      await manager.completeOAuthCallback('the-code', REDIRECT_URI);

      vi.setSystemTime(new Date('2026-03-02T10:03:59Z'));
      expect(await manager.isAccessTokenExpired()).toBe(false);

      vi.setSystemTime(new Date('2026-03-02T10:04:00Z'));
      expect(await manager.isAccessTokenExpired()).toBe(true);
    });

    it('takes the margin given in seconds', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-03-02T10:00:00Z'));
      const { manager } = createManager();
      localStorage.setItem(ACCESS_TOKEN_EXPIRES_AT_KEY, String(Date.parse('2026-03-02T10:05:00Z')));

      expect(await manager.isAccessTokenExpired(299)).toBe(false);
      expect(await manager.isAccessTokenExpired(300)).toBe(true);
    });

    it('considers the token expired when the storage cannot be read', async () => {
      const { manager } = createManager();
      vi.spyOn(localStorage, 'getItem').mockImplementation(() => {
        throw new Error('Storage unavailable');
      });
      vi.spyOn(console, 'error').mockImplementation(() => {});

      expect(await manager.isAccessTokenExpired()).toBe(true);
    });
  });

  describe('logout', () => {
    it('clears the session of the API client and the stored expiry dates', async () => {
      const { manager } = createManager();
      localStorage.setItem(TEMP_CODE_VERIFIER_KEY, 'the-code-verifier');
      CapacitorHttp.post.mockResolvedValue(tokenResponse());
      await manager.completeOAuthCallback('the-code', REDIRECT_URI);
      localStorage.setItem(TEMP_CODE_VERIFIER_KEY, 'another-code-verifier');

      const result = await manager.logout('access-token', 'refresh-token');

      expect(result).toEqual({ success: true });
      expect(manager.apiClient.clientAuth).toMatchObject({
        started: false,
        usesExternalToken: false,
        token: null,
        refreshToken: null,
        expirationDate: null,
        refreshExpirationDate: null,
      });
      expect(manager.apiClient.username).toBeNull();
      expect(manager.apiClient.password).toBeNull();
      expect(localStorage.length).toBe(0);
    });

    it('forgets the credentials of a login with a password', async () => {
      const { manager } = createManager();
      await manager.loginWithPassword('jdupont', 'secret');

      await manager.logout('', '');

      expect(manager.apiClient.username).toBeNull();
      expect(manager.apiClient.password).toBeNull();
    });

    it('asks the SSO to revoke the access token and the refresh token', async () => {
      const { manager } = createManager();

      await manager.logout('access-token', 'refresh-token');

      expect(CapacitorHttp.post).toHaveBeenCalledTimes(2);
      expect(sentForm(0)).toEqual({ client_id: 'espaceco', token: 'access-token' });
      expect(sentForm(1)).toEqual({ client_id: 'espaceco', token: 'refresh-token' });
    });

    it('ends without waiting for the SSO to revoke the tokens', async () => {
      const { manager } = createManager();
      // The SSO never answers.
      CapacitorHttp.post.mockReturnValue(new Promise(() => {}));

      expect(await manager.logout('access-token', 'refresh-token')).toEqual({ success: true });
    });

    it('returns UNKNOWN_ERROR when the session cannot be cleared', async () => {
      const { manager } = createManager();
      vi.spyOn(localStorage, 'removeItem').mockImplementation(() => {
        throw new Error('Storage unavailable');
      });

      const result = await manager.logout('access-token', 'refresh-token');

      expect(result).toEqual({ success: false, error: new Error(AUTH_ERROR_CODES.UNKNOWN_ERROR) });
    });
  });

  describe('revokeToken', () => {
    it('asks the SSO to revoke the token', async () => {
      const { manager } = createManager();

      const result = await manager.revokeToken('refresh-token');

      expect(result).toEqual({ success: true });
      expect(CapacitorHttp.post).toHaveBeenCalledWith(expect.objectContaining({
        url: `${CONFIG.oAuthBaseUrl}/revoke`,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      }));
      expect(sentForm()).toEqual({ client_id: 'espaceco', token: 'refresh-token' });
    });

    it('fails with TOKEN_MISSING without a token', async () => {
      const { manager } = createManager();

      const result = await manager.revokeToken('');

      expect(result).toEqual({ success: false, error: new Error(AUTH_ERROR_CODES.TOKEN_MISSING) });
      expect(CapacitorHttp.post).not.toHaveBeenCalled();
    });

    it('fails with UNKNOWN_ERROR when the SSO cannot be reached', async () => {
      const { manager } = createManager();
      CapacitorHttp.post.mockRejectedValue(new Error('Network down'));
      vi.spyOn(console, 'error').mockImplementation(() => {});

      const result = await manager.revokeToken('refresh-token');

      expect(result).toEqual({ success: false, error: new Error(AUTH_ERROR_CODES.UNKNOWN_ERROR) });
    });
  });
});
