import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  campaignReducer,
  createCampaignSave,
  INITIAL_CAMPAIGN,
  type Mission,
} from './campaign';

void test('campaign crosses all six missions in order, then ends', () => {
  let state = campaignReducer(INITIAL_CAMPAIGN, {
    type: 'begin',
    mission: 'naval',
    campaign: true,
  });
  const visited: Mission[] = [state.mission];
  for (let i = 0; i < 5; i++) {
    state = campaignReducer(state, { type: 'advance' });
    assert.equal(state.campaign, true);
    visited.push(state.mission);
  }
  assert.deepEqual(visited, [
    'naval',
    'flak',
    'air',
    'beach',
    'bunker',
    'tank',
  ]);
  assert.deepEqual(
    campaignReducer(state, { type: 'advance' }),
    INITIAL_CAMPAIGN,
  );
});

void test('direct selection opens the chosen mission without campaign continuation', () => {
  for (const mission of [
    'naval',
    'flak',
    'air',
    'beach',
    'bunker',
    'tank',
  ] as const) {
    const state = campaignReducer(
      { mission: 'air', campaign: true },
      { type: 'begin', mission, campaign: false },
    );
    assert.deepEqual(state, { mission, campaign: false });
    assert.deepEqual(
      campaignReducer(state, { type: 'advance' }),
      INITIAL_CAMPAIGN,
    );
  }
});

void test('menu return clears campaign progression from every mission', () => {
  for (const mission of [
    'naval',
    'flak',
    'air',
    'beach',
    'bunker',
    'tank',
  ] as const) {
    const menu = campaignReducer({ mission, campaign: true }, { type: 'menu' });
    assert.deepEqual(menu, INITIAL_CAMPAIGN);
    assert.deepEqual(
      campaignReducer(menu, {
        type: 'begin',
        mission: 'naval',
        campaign: true,
      }),
      { mission: 'naval', campaign: true },
    );
  }
});

void test('a checkpoint survives reload, replay and a skipped mission', () => {
  let saved = 'corrupt';
  const storage = () => ({
    getItem: () => saved,
    setItem: (_key: string, value: string) => {
      saved = value;
    },
  });
  const run = createCampaignSave(storage);
  assert.equal(run.read(), 0);
  run.win('naval');
  run.win('flak');
  run.win('naval');
  run.win('tank');
  assert.equal(createCampaignSave(storage).read(), 2);
  saved = '99';
  assert.equal(createCampaignSave(storage).read(), 0);
});

void test('blocked storage still allows mission checkpoints for this visit', () => {
  const run = createCampaignSave(() => {
    throw new Error('blocked');
  });
  run.win('naval');
  assert.equal(run.read(), 1);
});
