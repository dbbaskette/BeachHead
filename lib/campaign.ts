export const missions = [
  { id: 'naval', title: 'Naval battle' },
  { id: 'flak', title: 'Hold the skies' },
  { id: 'air', title: 'Air assault' },
  { id: 'beach', title: 'Hold the beach' },
  { id: 'bunker', title: 'Beneath the guns' },
  { id: 'tank', title: 'Breakout' },
] as const;
export type Mission = (typeof missions)[number]['id'];
export type CampaignState = { mission: Mission; campaign: boolean };
export type CampaignAction =
  | { type: 'begin'; mission: Mission; campaign: boolean }
  | { type: 'advance' }
  | { type: 'menu' };

export const INITIAL_CAMPAIGN: CampaignState = {
  mission: 'naval',
  campaign: false,
};

export function campaignReducer(
  state: CampaignState,
  action: CampaignAction,
): CampaignState {
  if (action.type === 'begin')
    return { mission: action.mission, campaign: action.campaign };
  if (action.type === 'menu' || !state.campaign) return INITIAL_CAMPAIGN;
  const next = missions[missions.findIndex((m) => m.id === state.mission) + 1];
  return next ? { mission: next.id, campaign: true } : INITIAL_CAMPAIGN;
}

// Save only completed missions. Replays and practice cannot erase a longer run.
export function createCampaignSave(
  storage: () => Pick<Storage, 'getItem' | 'setItem'>,
) {
  const key = 'beach-head:campaign';
  let completed = 0;
  function read() {
    try {
      const count = Number(storage().getItem(key));
      if (
        Number.isInteger(count) &&
        count > completed &&
        count <= missions.length
      )
        completed = count;
    } catch {
      // Keep progress in memory if storage is unavailable.
    }
    return completed;
  }
  function win(mission: Mission) {
    const index = missions.findIndex((m) => m.id === mission);
    if (read() !== index) return;
    completed = index + 1;
    try {
      storage().setItem(key, String(completed));
    } catch {
      // Private browsing may allow reads but reject writes.
    }
  }
  return { read, win };
}
