import { settings, useSettings, type TouchResponse } from '@/lib/settings';
import { SlidersHorizontal } from 'lucide-react';

export function TouchResponsePicker() {
  const { response = 'Normal' } = useSettings();
  return (
    <label className="touch-response">
      <SlidersHorizontal size={15} aria-hidden="true" />
      <span>Touch</span>
      <select
        aria-label="Touch sensitivity"
        value={response}
        onChange={(e) =>
          settings.set({ response: e.target.value as TouchResponse })
        }
      >
        <option>Fine</option>
        <option>Normal</option>
        <option>Quick</option>
      </select>
    </label>
  );
}
