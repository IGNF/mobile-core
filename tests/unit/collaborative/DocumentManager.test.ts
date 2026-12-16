import { describe, expect, it } from 'vitest';

import { DocumentManager, isCollaborativeDocumentDraft } from '@/collaborative/DocumentManager';
import type { CollaborativeDocumentDraft } from '@/collaborative/DocumentManager';
import { asApiClient, createCollabClient } from '../../helpers/collabClient';

const PHOTO = { name: 'photo.jpg', mimeType: 'image/jpeg', contentBase64: btoa('jpeg bytes') };

function createManager() {
  const client = createCollabClient();
  const manager = new DocumentManager(asApiClient(client));
  return { manager, client };
}

function documentDraft(values: Partial<CollaborativeDocumentDraft>): CollaborativeDocumentDraft {
  return { kind: 'document', documentId: null, file: null, removed: false, ...values };
}

describe('isCollaborativeDocumentDraft', () => {
  it('recognises a document draft', () => {
    expect(isCollaborativeDocumentDraft(documentDraft({ documentId: '12' }))).toBe(true);
  });

  it.each([
    ['nothing', null],
    ['a document identifier', '12'],
    ['an object of another kind', { kind: 'photo' }],
  ])('does not take %s for a document draft', (_name, value) => {
    expect(isCollaborativeDocumentDraft(value)).toBe(false);
  });
});

describe('DocumentManager', () => {
  describe('uploadDocument', () => {
    it('posts the file and its metadata as a form, and returns the address of the document', async () => {
      const { manager, client } = createManager();
      client.doRequest.mockResolvedValueOnce({ data: { url: 'https://espacecollaboratif.ign.fr/document/12' } });

      const url = await manager.uploadDocument(
        '/document/add',
        new Blob(['jpeg bytes'], { type: 'image/jpeg' }),
        'photo.jpg',
        { comment: 'Pont effondré', size: 10 },
      );

      const [uri, method, body, params, contentType] = client.doRequest.mock.calls[0];
      const form = body as FormData;
      expect([uri, method, params, contentType]).toEqual(['/document/add', 'post', null, 'multipart/form-data']);
      expect((form.get('file') as File).name).toBe('photo.jpg');
      expect(form.get('comment')).toBe('Pont effondré');
      expect(form.get('size')).toBe('10');
      expect(url).toBe('https://espacecollaboratif.ign.fr/document/12');
    });

    it('returns the path of the document when the API gives no address', async () => {
      const { manager, client } = createManager();
      client.doRequest.mockResolvedValueOnce({ data: { path: '/documents/12/photo.jpg' } });

      const path = await manager.uploadDocument('/document/add', new Blob(['jpeg bytes']), 'photo.jpg');

      expect(path).toBe('/documents/12/photo.jpg');
    });
  });

  describe('addCollaborativeDocument', () => {
    it('uploads the decoded file and returns the identifier of the document as text', async () => {
      const { manager, client } = createManager();
      client.doRequest.mockResolvedValueOnce({ data: { id: 42 } });

      const documentId = await manager.addCollaborativeDocument(PHOTO);

      const [uri, method, body, params, contentType] = client.doRequest.mock.calls[0];
      const document = (body as { document: Blob }).document;
      expect([uri, method, params, contentType]).toEqual(['/../../document/add', 'post', null, 'multipart/form-data']);
      expect(document.type).toBe('image/jpeg');
      expect(await document.text()).toBe('jpeg bytes');
      expect(documentId).toBe('42');
    });

    it('sends a file without type as binary data', async () => {
      const { manager, client } = createManager();
      client.doRequest.mockResolvedValueOnce({ data: { id: 42 } });

      await manager.addCollaborativeDocument({ ...PHOTO, mimeType: null });

      const document = (client.doRequest.mock.calls[0][2] as { document: Blob }).document;
      expect(document.type).toBe('application/octet-stream');
    });

    it.each([
      ['an empty answer', {}],
      ['no identifier', { data: {} }],
      ['a null identifier', { data: { id: null } }],
      ['an empty identifier', { data: { id: '' } }],
    ])('fails when the API answers with %s', async (_name, answer) => {
      const { manager, client } = createManager();
      client.doRequest.mockResolvedValueOnce(answer);

      await expect(manager.addCollaborativeDocument(PHOTO)).rejects.toThrow('Document upload did not return a document id');
    });

    it('refuses a client that cannot send requests', async () => {
      const client = { ...createCollabClient(), doRequest: undefined };
      const manager = new DocumentManager(client as any);

      await expect(manager.addCollaborativeDocument(PHOTO)).rejects.toThrow('Collaborative client does not support document upload');
    });
  });

  describe('resolveCollaborativeDocumentValue', () => {
    it.each([
      ['a document identifier', '12'],
      ['nothing', null],
      ['an object of another kind', { kind: 'photo' }],
    ])('returns %s as it is', async (_name, value) => {
      const { manager } = createManager();

      expect(await manager.resolveCollaborativeDocumentValue(value)).toBe(value);
    });

    it('uploads the new file of a draft and returns the identifier of the document', async () => {
      const { manager, client } = createManager();
      client.doRequest.mockResolvedValueOnce({ data: { id: 42 } });

      expect(await manager.resolveCollaborativeDocumentValue(documentDraft({ file: PHOTO }))).toBe('42');
    });

    it('returns the identifier of a kept document, and null for a removed one', async () => {
      const { manager, client } = createManager();

      expect(await manager.resolveCollaborativeDocumentValue(documentDraft({ documentId: '12' }))).toBe('12');
      expect(await manager.resolveCollaborativeDocumentValue(documentDraft({ documentId: '12', removed: true }))).toBeNull();
      expect(client.doRequest).not.toHaveBeenCalled();
    });
  });

  describe('deleteDocument', () => {
    it('deletes the document at the address of the API', async () => {
      const { manager, client } = createManager();

      await manager.deleteDocument(12);

      expect(client.doRequest).toHaveBeenCalledWith('https://espacecollaboratif.ign.fr/gcms/api/document/12', 'delete');
    });
  });

  describe('getDocumentUrl', () => {
    it('gives the address of the document on the API', () => {
      const { manager } = createManager();

      expect(manager.getDocumentUrl(12)).toBe('https://espacecollaboratif.ign.fr/gcms/api/document/12');
    });
  });
});
