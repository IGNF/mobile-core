import { describe, expect, it } from 'vitest';

import { mapApiUserToUser } from '@/auth/mapper';
import type { ApiUserResponse } from '@/auth/mapper';

function apiUserWith(values: Partial<ApiUserResponse>): ApiUserResponse {
  return {
    id: 42,
    email: 'jeanne.dupont@example.test',
    firstName: 'Jeanne',
    lastName: 'Dupont',
    username: 'jdupont',
    ...values,
  };
}

describe('mapApiUserToUser', () => {
  it('keeps the identity, the profile and the communities of the API user', () => {
    const communities = [{ id: 5, name: 'BDUni' }];
    const members = [{ id: 1, community_id: 5, community_name: 'BDUni', profile: 'admin' }];

    const user = mapApiUserToUser(apiUserWith({
      avatar: 'https://api.example.test/avatar.png',
      description: 'Contributrice',
      communities,
      communities_member: members,
    }));

    expect(user).toEqual({
      id: 42,
      email: 'jeanne.dupont@example.test',
      firstName: 'Jeanne',
      lastName: 'Dupont',
      username: 'jdupont',
      avatar: 'https://api.example.test/avatar.png',
      description: 'Contributrice',
      communities,
      communities_member: members,
    });
  });

  it('gives empty lists of communities when the API sends none', () => {
    const user = mapApiUserToUser(apiUserWith({}));

    expect(user.communities).toEqual([]);
    expect(user.communities_member).toEqual([]);
  });

  it('leaves out the fields of the API that the user does not have', () => {
    const user = mapApiUserToUser({ ...apiUserWith({}), password: 'secret' } as ApiUserResponse);

    expect(user).not.toHaveProperty('password');
  });
});
