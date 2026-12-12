import { useEffect } from 'react';
import { createCampaignSave, type Mission } from '@/lib/campaign';

export const campaignSave = createCampaignSave(() => window.localStorage);

export function useCampaignWin(
  mission: Mission,
  campaign: boolean,
  status: string,
) {
  useEffect(() => {
    if (campaign && status === 'won') campaignSave.win(mission);
  }, [campaign, mission, status]);
}
