// GigleAI/cavil-loop#903 — a person in the table is the avatar alone, so the avatar has to be the right one.
// A GitHub App's name comes without `[bot]` from GraphQL and with it from REST; the avatar host answers the
// bare name with one picture for every unknown name (measured: dependabot, github-actions, a made-up name).
// Checked: the address, and that every reader of an item says when its author is an App — the fake GitHub
// answers the author's type only to a read that asks for it, as GitHub does.

import { afterEach, beforeEach, expect, it } from 'vitest';
import { GitHubClient } from '../../src/data/github';
import { fetchProject } from '../../src/data/fetchSources';
import { applyFreshItem, fetchItem } from '../../src/data/itemRefresh';
import { avatarUrl } from '../../src/shared/avatar';
import { parseSource } from '../../src/shared/sources';
import type { SourceConfig } from '../../src/shared/types';
import { startFakeGitHub, type FakeGitHub } from '../fake-github/server';
import { FAKE_TOKEN } from './helpers';

it('an App has its own address, whichever way it is named; a person never gets [bot]', () => {
  const app = 'https://avatars.githubusercontent.com/dependabot%5Bbot%5D?s=40';
  expect(avatarUrl('dependabot', 20, true)).toBe(app);
  expect(avatarUrl('dependabot[bot]', 20, true)).toBe(app);
  expect(avatarUrl('dependabot[bot]', 20)).toBe(app);
  expect(avatarUrl('alice', 20)).toBe('https://avatars.githubusercontent.com/alice?s=40');
});

let fake: FakeGitHub;
beforeEach(async () => {
  fake = await startFakeGitHub();
});
afterEach(async () => {
  await fake.close();
});

it('the board read and the one-item re-read both say which author is an App', async () => {
  const contents = fake.state.projects.get('org/gigleai/11')!.flatMap((p) => p.items.nodes.map((n: any) => n.content));
  const pick = (type: string) => contents.filter((c: any) => c?.__typename === type && c.repository.nameWithOwner === 'GigleAI/cavil-loop');
  const [appIssue, person] = pick('Issue');
  const [appPr] = pick('PullRequest');
  appIssue.author = { __typename: 'Bot', login: 'loop-app' };
  appPr.author = { __typename: 'Bot', login: 'dependabot' };
  person.author = { __typename: 'User', login: 'alice' };
  const client = new GitHubClient({ api: fake.api, web: fake.web }, FAKE_TOKEN);
  const board = await fetchProject(client, parseSource('https://github.com/orgs/GigleAI/projects/11') as Extract<SourceConfig, { kind: 'project' }>, 1);
  for (const [c, login, bot] of [[appIssue, 'loop-app', true], [appPr, 'dependabot', true], [person, 'alice', undefined]] as const) {
    const key = `gigleai/cavil-loop#${c.number}`;
    const read = board.items.find((i) => i.key === key)!;
    expect([read.author, read.authorBot], `board ${key}`).toEqual([login, bot]);
    const again = applyFreshItem([board], await fetchItem(client, 'GigleAI/cavil-loop', c.number, 2))[0].items.find((i) => i.key === key)!;
    expect([again.author, again.authorBot], `re-read ${key}`).toEqual([login, bot]);
  }
});
